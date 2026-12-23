// Traduce HTML enviándole al modelo solo texto: las etiquetas nunca pasan por él,
// salvo las de formato dentro de una frase, que viajan como marcadores [1]…[/1].
// Sin dependencias, para poder copiar el worker fuera del repositorio.

const TAG = /<!--[\s\S]*?-->|<\/?[a-zA-Z](?:[^>"']|"[^"]*"|'[^']*')*>/g
const INLINE = new Set(['a', 'strong', 'b', 'em', 'i', 'u', 's', 'sup', 'sub', 'code', 'mark', 'small'])
/** A partir de estos títulos vienen obras citadas, que se dejan en su idioma. */
const REFERENCES = /^(bibliograf[ií]a|referencias|obras citadas|notas y referencias|bibliography|references|works cited|bibliographie|r[ée]f[ée]rences|refer[êe]ncias)( .{0,25})?[:.]?$/i

const ENTITIES = {
    nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", laquo: '«', raquo: '»', ldquo: '“', rdquo: '”',
    lsquo: '‘', rsquo: '’', ndash: '–', mdash: '—', hellip: '…', iexcl: '¡', iquest: '¿', deg: '°', ordf: 'ª', ordm: 'º',
    aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
    Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü',
}
const decode = s => s
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (m, n) => {
        const code = /^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n)
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    })
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n] ?? m)
    .replace(/\u00a0/g, ' ')
const encode = s => s.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const tagName = tag => /^<\/?([a-zA-Z][\w-]*)/.exec(tag)?.[1].toLowerCase() ?? ''
const isClose = tag => tag.startsWith('</')
const isBareTag = tag => /^<\w+\s*>$/.test(tag)

/** ¿Hay algo que traducir? (no solo números, signos, griego/hebreo o una URL) */
export function translatable(text) {
    const t = text.trim()
    return /\p{Script=Latin}{2}/u.test(t) && !/^(https?:\/\/|www\.)\S+$/i.test(t)
}

function tokenize(html) {
    const tokens = []
    let last = 0
    for (const m of html.matchAll(TAG)) {
        if (m.index > last) tokens.push({ text: html.slice(last, m.index) })
        tokens.push({ tag: m[0], name: tagName(m[0]) })
        last = m.index + m[0].length
    }
    if (last < html.length) tokens.push({ text: html.slice(last) })
    return tokens
}

/** Empareja aperturas y cierres; null si el formato está mal anidado. */
function pairs(tokens) {
    const match = new Map()
    const stack = []
    for (let i = 0; i < tokens.length; i++) {
        const { tag, name } = tokens[i]
        if (!tag) continue
        if (!isClose(tag)) { stack.push(i); continue }
        const open = stack.pop()
        if (open === undefined || tokens[open].name !== name) return null
        match.set(open, i)
    }
    return stack.length ? null : match
}

/** Quita formato que no aporta nada: <b></b> vacío y </b><b> contiguos. */
function tidy(tokens) {
    const out = []
    for (const token of tokens) {
        const prev = out.at(-1)
        if (token.tag && prev?.tag && prev.name === token.name) {
            const empty = isBareTag(prev.tag) && isClose(token.tag)
            const joined = isClose(prev.tag) && isBareTag(token.tag)
            if (empty || joined) { out.pop(); continue }
        }
        out.push(token)
    }
    return out
}

/** Vuelve a poner las etiquetas en lugar de los marcadores; null si el modelo los alteró. */
function restore(output, tags) {
    const seen = new Set()
    const stack = []
    let html = ''
    let last = 0
    for (const m of output.matchAll(/\[(\/?)(\d+)\]/g)) {
        const id = Number(m[2])
        if (!tags.has(id)) continue
        const key = m[1] + id
        if (seen.has(key)) return null
        seen.add(key)
        if (m[1]) { if (stack.pop() !== id) return null } else stack.push(id)
        html += encode(output.slice(last, m.index)) + tags.get(id)[m[1] ? 1 : 0]
        last = m.index + m[0].length
    }
    if (seen.size !== tags.size * 2) return null
    return html + encode(output.slice(last))
}

const edges = s => /^(\s*)([\s\S]*?)(\s*)$/.exec(s).slice(1)

async function translateRaw(raw, translate) {
    const [before, core, after] = edges(raw.replace(/&nbsp;|\u00a0/g, ' '))
    const text = decode(core).replace(/\s+/g, ' ')
    if (!translatable(text)) return raw
    return before + encode(await translate(text)) + after
}

async function translateInline(tokens, translate) {
    if (tokens.every(t => t.tag || !translatable(decode(t.text)))) return tokens.map(t => t.tag ?? t.text).join('')

    // Formato que envuelve toda la frase (o espacios en los bordes): queda afuera.
    const match = pairs(tokens)
    if (match) {
        const first = tokens[0], last = tokens.at(-1)
        if (first.tag && match.get(0) === tokens.length - 1) {
            return first.tag + await translateInline(tokens.slice(1, -1), translate) + last.tag
        }
        if (!first.tag && !first.text.trim()) return first.text + await translateInline(tokens.slice(1), translate)
        if (!last.tag && !last.text.trim()) return await translateInline(tokens.slice(0, -1), translate) + last.text
    }
    if (tokens.length === 1) return translateRaw(tokens[0].text, translate)

    if (match) {
        // Los números arrancan después de los que ya haya en el texto (citas "[3]").
        const used = tokens.flatMap(t => t.text ? [...t.text.matchAll(/\[\/?(\d+)\]/g)].map(m => Number(m[1])) : [])
        let id = Math.max(0, ...used)
        const tags = new Map()
        const label = new Map()
        for (const [open, close] of [...match].sort((a, b) => a[0] - b[0])) {
            tags.set(++id, [tokens[open].tag, tokens[close].tag])
            label.set(open, `[${id}]`).set(close, `[/${id}]`)
        }
        const marked = tokens.map((t, i) => label.get(i) ?? decode(t.text)).join('')
        const [before, core, after] = edges(marked)
        // Con textos enormes no se arriesga: van por tramos.
        if (core.length <= 3500) {
            const output = await translate(core.replace(/\s+/g, ' '), { marked: true }).catch(e => {
                if (e.name === 'BadOutput') return null
                throw e
            })
            const html = output && restore(output, tags)
            if (html) return before + html + after
        }
    }
    // El modelo alteró los marcadores: se traduce cada tramo entre etiquetas por separado.
    const out = []
    for (const t of tokens) out.push(t.tag ?? await translateRaw(t.text, translate))
    return out.join('')
}

/** `translate(texto, { marked })` traduce texto plano. El resto del HTML vuelve intacto. */
export async function translateHtml(html, translate) {
    // Los <span> no llevan atributos al publicarse (sanitize-rich-html): solo parten frases.
    const tokens = tokenize(html.replace(/<\/?span(?:[^>"']|"[^"]*"|'[^']*')*>/gi, ''))
    const out = []
    let run = []
    let heading = false
    let inReferences = false

    const flush = async () => {
        if (!run.length) return
        const segment = run
        run = []
        const plain = decode(segment.map(t => t.text ?? '').join('')).replace(/\s+/g, ' ').trim()
        const isReferencesTitle = REFERENCES.test(plain)
        if (heading && plain) inReferences = false
        if (inReferences) out.push(segment.map(t => t.tag ?? t.text).join(''))
        else out.push(await translateInline(tidy(segment), translate))
        if (isReferencesTitle) inReferences = true
    }

    for (const token of tokens) {
        if (token.tag && !INLINE.has(token.name)) {
            await flush()
            out.push(token.tag)
            if (/^h[1-6]$/.test(token.name)) heading = !isClose(token.tag)
        } else if (token.text) {
            // Artículos en texto plano: una línea en blanco separa párrafos.
            for (const part of token.text.split(/(\r?\n[ \t]*\r?\n\s*)/)) {
                if (!part) continue
                if (/^\r?\n[ \t]*\r?\n\s*$/.test(part)) { await flush(); out.push(part) }
                else run.push({ text: part })
            }
        } else run.push(token)
    }
    await flush()
    return out.join('')
}
