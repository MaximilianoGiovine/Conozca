// Traducción contextual de artículos con Claude.
//
// A diferencia de una traducción palabra por palabra, se le pide al modelo que
// traslade el SENTIDO al idioma del lector: modismos, citas bíblicas en la versión
// habitual de ese idioma, registro académico y terminología teológica coherente.
// El HTML (imágenes, cuadros, estilos) se conserva intacto: solo cambia el texto.

import Anthropic from '@anthropic-ai/sdk'
import type { TranslationLanguage } from '../types/cms'

export interface ArticleFields {
    title: string
    content: string
    excerpt: string
}

const MODEL = process.env.ANTHROPIC_TRANSLATION_MODEL || 'claude-opus-5-6'

/** Por encima de esto (caracteres de HTML) el contenido se traduce por partes. */
const MAX_CHUNK_CHARS = 40_000

const LANGUAGE_NAMES: Record<string, string> = {
    es: 'Spanish (neutral Latin American Spanish)',
    en: 'English',
    fr: 'French',
    pt: 'Portuguese (Brazilian Portuguese)',
}

const BIBLE_VERSIONS: Record<string, string> = {
    es: 'Reina-Valera 1960 (or NVI if the source clearly follows it)',
    en: 'the New King James Version or the NIV (follow the tone of the source)',
    fr: 'Louis Segond (1910 or Segond 21)',
    pt: 'Almeida Revista e Corrigida (or NVI if the source clearly follows it)',
}

let client: Anthropic | null = null
function getClient(): Anthropic {
    // Sin argumentos: toma ANTHROPIC_API_KEY (u otra credencial) del entorno.
    client ??= new Anthropic()
    return client
}

export function isClaudeTranslationConfigured(): boolean {
    return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)
}

function systemPrompt(source: string, target: string): string {
    const from = LANGUAGE_NAMES[source] ?? source
    const to = LANGUAGE_NAMES[target] ?? target
    return `You are the translator of Revista Conozca, the official magazine of the Christian Education Service of the Assemblies of God in Latin America. Its articles are academic and pastoral texts on theology, the Bible, Christian education and church life. You translate them from ${from} into ${to} for readers who will read the translation instead of the original.

Translate the meaning, not the words. The reader should feel the text was written in ${to} by a careful theological writer:
- Rephrase idioms, sayings and culturally specific expressions with natural equivalents. Never produce a literal rendering that sounds foreign or changes the sense; when a sentence only works in the source language, rewrite it so the author's point survives.
- Keep the author's register, tone, argument and emphasis. Do not summarize, add explanations, omit sentences or soften claims.
- Bible quotations: when a passage is quoted, use the wording of ${BIBLE_VERSIONS[target] ?? 'the most widely used Protestant Bible version in the target language'} instead of translating the quoted words yourself. Localize book names and reference formats (e.g. "Juan 3:16" becomes "John 3:16" in English).
- Use the standard evangelical/Pentecostal terminology of the target language (e.g. "santificación", "bautismo en el Espíritu Santo", "dones espirituales" have established equivalents) and keep each term consistent across the whole article.
- Leave unchanged: Greek, Hebrew and Aramaic words and transliterations; personal names; titles of books, journals and works cited in references and bibliographies; URLs; numbers in references.
- Translate the alt attribute of images and the text inside tables and captions as well.
- If a passage is already written in ${to}, keep it as it is.

HTML rules (the content is HTML from a rich-text editor):
- Return exactly the same HTML structure: every tag, attribute, style, class, src and href stays as it is, in the same order. Only translate human-readable text nodes and alt/title attributes.
- Do not wrap the result in markdown code fences and do not add, remove or merge elements.

Output format: reply with only the requested XML-tagged parts, nothing before or after them.`
}

function extractTag(text: string, tag: string): string | null {
    const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)
    return m ? m[1].trim() : null
}

async function ask(system: string, content: Anthropic.Beta.BetaContentBlockParam[]): Promise<string> {
    const stream = getClient().beta.messages.stream({
        model: MODEL,
        max_tokens: 64_000,
        betas: ['server-side-fallback-2026-07-01'],
        // Si el modelo declina por política, la API reintenta con otro modelo adecuado.
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        system,
        messages: [{ role: 'user', content }],
    })
    const message = await stream.finalMessage()
    if (message.stop_reason !== 'end_turn') {
        throw new Error(`La traducción no terminó (stop_reason: ${message.stop_reason})`)
    }
    return message.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
        .map(b => b.text)
        .join('')
}

/** Divide el HTML en bloques de primer nivel sin cortar ningún elemento. */
function splitHtml(html: string): string[] {
    if (html.length <= MAX_CHUNK_CHARS) return [html]
    // Cortes posibles: justo después del cierre de un bloque de primer nivel.
    const boundary = /<\/(?:p|h[1-6]|ul|ol|table|blockquote|figure|div|pre|hr)>\s*/gi
    const chunks: string[] = []
    let start = 0
    let depthSafeCut = 0
    for (let m = boundary.exec(html); m; m = boundary.exec(html)) {
        const end = m.index + m[0].length
        // Solo cortamos fuera de tablas y listas (que pueden contener <p>).
        const segment = html.slice(start, end)
        const open = (segment.match(/<(table|ul|ol|blockquote)\b/gi) ?? []).length
        const close = (segment.match(/<\/(table|ul|ol|blockquote)>/gi) ?? []).length
        if (open === close) depthSafeCut = end
        if (depthSafeCut - start >= MAX_CHUNK_CHARS * 0.75) {
            chunks.push(html.slice(start, depthSafeCut))
            start = depthSafeCut
        }
    }
    if (start < html.length) chunks.push(html.slice(start))
    return chunks.filter(c => c.trim())
}

const count = (html: string, re: RegExp) => (html.match(re) ?? []).length

/** Rechaza traducciones que perdieron imágenes, cuadros o celdas. */
function assertSameStructure(source: string, translated: string) {
    for (const re of [/<img\b/gi, /<table\b/gi, /<t[dh]\b/gi, /<h[1-6]\b/gi]) {
        if (count(source, re) !== count(translated, re)) {
            throw new Error(`La traducción alteró la estructura del artículo (${re.source})`)
        }
    }
}

export async function translateArticleWithClaude(
    fields: ArticleFields,
    source: string,
    target: TranslationLanguage,
): Promise<ArticleFields> {
    const system = systemPrompt(source, target)
    const chunks = splitHtml(fields.content)

    if (chunks.length === 1) {
        const reply = await ask(system, [{
            type: 'text',
            text: `Translate this article.

<source_title>${fields.title}</source_title>
<source_excerpt>${fields.excerpt}</source_excerpt>
<source_content>
${fields.content}
</source_content>

Reply with <title>…</title>, <excerpt>…</excerpt> (empty if the source excerpt is empty) and <content>…</content>.`,
        }])
        const title = extractTag(reply, 'title')
        const content = extractTag(reply, 'content')
        if (!title || !content) throw new Error('Respuesta de traducción incompleta')
        assertSameStructure(fields.content, content)
        return { title, content, excerpt: extractTag(reply, 'excerpt') ?? '' }
    }

    // Artículo largo: se traduce por partes, pero cada parte ve el artículo completo
    // (en caché) para que la terminología y el tono sean los mismos en todo el texto.
    const fullArticle: Anthropic.Beta.BetaTextBlockParam = {
        type: 'text',
        text: `The full article, for context:

<source_title>${fields.title}</source_title>
<source_excerpt>${fields.excerpt}</source_excerpt>
<source_content>
${fields.content}
</source_content>`,
        cache_control: { type: 'ephemeral' },
    }

    const head = await ask(system, [fullArticle, {
        type: 'text',
        text: 'Translate only the title and the excerpt. Reply with <title>…</title> and <excerpt>…</excerpt> (empty if the source excerpt is empty).',
    }])
    const title = extractTag(head, 'title')
    if (!title) throw new Error('Respuesta de traducción incompleta (título)')

    const parts: string[] = []
    for (let i = 0; i < chunks.length; i++) {
        const reply = await ask(system, [fullArticle, {
            type: 'text',
            text: `The article is translated in ${chunks.length} consecutive parts. Translate only part ${i + 1}, shown below, and reply with <content>…</content>.

<part>
${chunks[i]}
</part>`,
        }])
        const part = extractTag(reply, 'content')
        if (!part) throw new Error(`Respuesta de traducción incompleta (parte ${i + 1})`)
        assertSameStructure(chunks[i], part)
        parts.push(part)
    }

    return { title, content: parts.join('\n'), excerpt: extractTag(head, 'excerpt') ?? '' }
}
