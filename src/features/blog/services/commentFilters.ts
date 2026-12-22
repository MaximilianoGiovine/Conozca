/**
 * Filtros de contenido para los comentarios de lectores.
 *
 * - `validateComment` RECHAZA lo que no se admite nunca: enlaces, direcciones web, correos,
 *   imágenes, HTML/Markdown/BBCode, nombres inválidos, textos vacíos o demasiado largos.
 * - `spamScore` PUNTÚA señales típicas de spam; por encima del umbral el comentario se
 *   guarda marcado como spam (no se publica, queda para revisión en la moderación).
 *
 * Funciones puras: se usan en el servidor y también en el navegador para avisar antes de enviar.
 */

export const COMMENT_LIMITS = {
    nameMin: 2,
    nameMax: 60,
    contentMin: 3,
    contentMax: 2000,
    maxLines: 40,
} as const

export const SPAM_THRESHOLD = 5

export type CommentRejection =
    | 'name_required' | 'name_invalid' | 'content_too_short' | 'content_too_long'
    | 'too_many_lines' | 'links_not_allowed' | 'markup_not_allowed'

// Caracteres invisibles usados para camuflar enlaces o palabras prohibidas
const INVISIBLE = /[­͏؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯ㅤ﻿ﾠ]/g

/** Normaliza: Unicode NFKC (convierte letras "raras" a su forma básica), sin invisibles, espacios colapsados. */
export function normalizeCommentText(value: string): string {
    return value
        .normalize('NFKC')
        .replace(INVISIBLE, '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t\f\v]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .split('\n').map(l => l.trim()).join('\n')
        .trim()
}

export function normalizeName(value: string): string {
    return value.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()
}

// TLD que no son palabras comunes: alcanza con "algo.com" para considerarlo un enlace
const STRONG_TLDS = [
    'com', 'net', 'org', 'info', 'biz', 'io', 'xyz', 'top', 'icu', 'ru', 'su', 'ua', 'cn', 'tk', 'ml', 'ga', 'cf', 'gq',
    'pw', 'ly', 'gl', 'gd', 'vip', 'bet', 'casino', 'loan', 'buzz', 'mobi', 'asia', 'xxx', 'porn', 'sex', 'online',
    'site', 'website', 'store', 'shop', 'link', 'click', 'club', 'html', 'php', 'aspx',
]
// TLD que coinciden con palabras (es, me, to, la, no, de…): solo cuentan seguidos de "/"
// para no confundir "amor.Es verdad" (falta un espacio) con un dominio
const WEAK_TLDS = [
    'es', 'me', 'to', 'is', 'la', 'no', 'be', 'in', 'do', 'am', 'at', 'it', 'co', 'se', 'de', 'us', 'uk', 'eu', 'pe',
    'uy', 'py', 'bo', 've', 'ec', 'ar', 'mx', 'br', 'cl', 'fr', 'pt', 'ca', 'au', 'gt', 'hn', 'sv', 'cr', 'pa', 'cu',
    'pr', 'ch', 'nl', 'pl', 'one', 'page', 'name', 'st', 'im', 'sh', 'fm', 'fun', 'pro', 'news', 'blog', 'world', 'today',
    'space', 'host', 'cloud', 'tech', 'live', 'win', 'work', 'app', 'dev', 'ai', 'gg', 'cc', 'tv', 'ws',
]
// Punto "camuflado": [.]  (.)  [dot]  (punto)  " dot "  " punto "
const OBFUSCATED_DOT = '(?:\\[\\s*(?:\\.|dot|punto)\\s*\\]|\\(\\s*(?:\\.|dot|punto)\\s*\\)|\\s(?:dot|punto)\\s)'

// El TLD de un dominio se escribe todo en minúsculas o todo en mayúsculas, nunca
// "Su" o "Info": así ". Su amor…" o "reflexión.Su enfoque…" no cuentan como enlace.
const tldAlternation = (list: string[]) => list.flatMap(t => [t, t.toUpperCase()]).join('|')
const LABEL = '[\\p{L}\\p{N}-]{2,}'
const END = '(?![\\p{L}\\p{N}])'

const LINK_PATTERNS: RegExp[] = [
    // Esquemas: http://, https://, ftp://, javascript:, data:, file:, mailto:, tel:, ...
    /\b(?:https?|ftps?|sftp|file|data|javascript|vbscript|mailto|tel|sms|whatsapp|tg|magnet|ipfs)\s*:/i,
    /\bh\s*[tx]\s*t\s*p\s*s?\s*:\s*\/\s*\//i,
    /:\/\//,
    /\bw\s*w\s*w\s*(?:\.|\[\s*\.\s*\]|\(\s*\.\s*\)|\bdot\b|\bpunto\b)/i,
    // dominio.tld (punto pegado), dominio [.] tld / dominio punto com (punto camuflado)
    new RegExp(`${LABEL}(?:\\.|\\s*${OBFUSCATED_DOT}\\s*)(?:${tldAlternation(STRONG_TLDS)})${END}`, 'u'),
    // "dominio . com" (punto suelto entre espacios), solo con TLD que no son palabras
    new RegExp(`${LABEL}\\s+\\.\\s+(?:${tldAlternation(['com', 'net', 'org', 'ru', 'xyz', 'io', 'info', 'biz'])})${END}`, 'u'),
    // TLD que también son palabras: solo si siguen con una ruta ("sitio.es/…")
    new RegExp(`${LABEL}(?:\\.|\\s*${OBFUSCATED_DOT}\\s*)(?:${WEAK_TLDS.join('|')})\\s*\\/`, 'iu'),
    // Correos electrónicos (también "arroba")
    /[\p{L}\p{N}._%+-]+\s*(?:@|\(at\)|\[at\]|\sarroba\s)\s*[\p{L}\p{N}-]+\s*\.\s*\p{L}{2,}/iu,
    // Direcciones IP
    /\b\d{1,3}(?:\.\d{1,3}){3}\b/,
    // Acortadores conocidos aunque estén escritos sin TLD claro
    /\b(?:bit\.ly|t\.co|goo\.gl|tinyurl|wa\.me|t\.me|is\.gd|cutt\.ly|rb\.gy|shorturl)\b/i,
]

const MARKUP_PATTERNS: RegExp[] = [
    /<\s*\/?\s*[a-z!?][^>]*>/i,           // etiquetas HTML (<img>, <a>, <script>, <!-- -->)
    /&(?:#\d+|#x[0-9a-f]+|[a-z]{2,8});/i,  // entidades HTML
    /!\s*\[[^\]]*\]\s*\(/,                 // imagen Markdown ![alt](...)
    /\[[^\]]+\]\([^)]*\)/,                 // enlace Markdown [texto](...)
    /\[\s*\/?\s*(?:url|img|link|a|image)\b[^\]]*\]/i, // BBCode
    /\bdata\s*:\s*image\//i,
]

export function containsLink(text: string): boolean {
    return LINK_PATTERNS.some(re => re.test(text))
}

export function containsMarkup(text: string): boolean {
    return MARKUP_PATTERNS.some(re => re.test(text))
}

// Nombre: letras (de cualquier idioma), espacios, punto, apóstrofo y guion
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u

export function validateComment(rawName: string, rawContent: string):
    { ok: true; name: string; content: string } | { ok: false; reason: CommentRejection } {
    const name = normalizeName(rawName ?? '')
    const content = normalizeCommentText(rawContent ?? '')

    if (!name) return { ok: false, reason: 'name_required' }
    if (name.length < COMMENT_LIMITS.nameMin || name.length > COMMENT_LIMITS.nameMax || !NAME_RE.test(name)) {
        return { ok: false, reason: 'name_invalid' }
    }
    if (containsLink(name) || containsMarkup(name)) return { ok: false, reason: 'name_invalid' }

    if (content.length < COMMENT_LIMITS.contentMin) return { ok: false, reason: 'content_too_short' }
    if (content.length > COMMENT_LIMITS.contentMax) return { ok: false, reason: 'content_too_long' }
    if (content.split('\n').length > COMMENT_LIMITS.maxLines) return { ok: false, reason: 'too_many_lines' }
    if (containsMarkup(content)) return { ok: false, reason: 'markup_not_allowed' }
    if (containsLink(content)) return { ok: false, reason: 'links_not_allowed' }

    return { ok: true, name, content }
}

const SPAM_WORDS = [
    'casino', 'viagra', 'cialis', 'porn', 'porno', 'xxx', 'sexo gratis', 'escort', 'onlyfans', 'nude', 'desnud',
    'bitcoin', 'crypto', 'cripto', 'forex', 'binance', 'usdt', 'nft', 'airdrop', 'trading signal', 'inversión garantizada',
    'gana dinero', 'ganar dinero', 'dinero fácil', 'dinero rapido', 'dinero rápido', 'earn money', 'make money', 'work from home',
    'préstamo', 'prestamo', 'loan', 'crédito rápido', 'apuestas', 'apuesta', 'betting', 'slots', 'tragamonedas',
    'click here', 'haz clic', 'hacé clic', 'clic aquí', 'click aquí', 'visit my', 'visita mi', 'check out my', 'subscribe to my',
    'seo services', 'backlink', 'guest post', 'promo code', 'código promocional', 'descuento exclusivo', 'free followers',
    'seguidores gratis', 'whatsapp', 'telegram', 'contáctame', 'contactame', 'escríbeme al', 'escribime al', 'dm me',
    'hechizo', 'amarre', 'brujo', 'brujería', 'spell caster', 'love spell',
]

export interface SpamResult { score: number; reasons: string[] }

export function spamScore(name: string, content: string): SpamResult {
    const reasons: string[] = []
    let score = 0
    const lower = `${name}\n${content}`.toLowerCase()

    const words = SPAM_WORDS.filter(w => lower.includes(w))
    if (words.length) { score += Math.min(6, words.length * 3); reasons.push(`palabras: ${words.slice(0, 4).join(', ')}`) }

    // Teléfonos (8+ dígitos seguidos, con espacios/guiones)
    if (/(?:\+?\d[\s().-]?){9,}/.test(content)) { score += 4; reasons.push('número de teléfono') }

    // Caracteres o palabras repetidos
    if (/(.)\1{7,}/u.test(content)) { score += 2; reasons.push('caracteres repetidos') }
    if (/\b(\p{L}{3,})\b(?:\W+\1\b){4,}/iu.test(content)) { score += 2; reasons.push('palabra repetida') }

    // Gritar: mayoría de mayúsculas
    const letters = content.replace(/[^\p{L}]/gu, '')
    const upper = content.replace(/[^\p{Lu}]/gu, '')
    if (letters.length > 20 && upper.length / letters.length > 0.7) { score += 2; reasons.push('mayúsculas') }

    // Escrituras ajenas al sitio (es/en/fr/pt): cirílico, CJK, árabe, etc. — salvo griego y hebreo (estudios bíblicos)
    const foreign = content.replace(/[^Ѐ-ӿ؀-ۿ฀-๿぀-ヿ㐀-鿿가-힯]/g, '')
    if (letters.length > 0 && foreign.length / letters.length > 0.3) { score += 4; reasons.push('alfabeto ajeno') }

    // Símbolos o emojis en exceso
    const symbols = content.replace(/[\p{L}\p{N}\s.,;:¿?¡!'"()«»“”‘’\-–—…]/gu, '')
    if (content.length > 10 && symbols.length / content.length > 0.3) { score += 2; reasons.push('símbolos') }

    // Muy corto y genérico ("nice post", "great article")
    if (/^(?:nice|great|good|awesome|thanks?|cool)\s+(?:post|article|blog|site|work|info)[.!]*$/i.test(content)) {
        score += 3; reasons.push('mensaje genérico')
    }

    return { score, reasons }
}

export function sha256Hex(value: string): Promise<string> {
    const data = new TextEncoder().encode(value)
    return crypto.subtle.digest('SHA-256', data).then(buf =>
        Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join(''))
}

/** Huella del texto para detectar mensajes duplicados (ignora mayúsculas, signos y espacios). */
export function contentFingerprint(content: string): Promise<string> {
    return sha256Hex(content.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))
}
