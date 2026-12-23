// Servicio de traducción de artículos con DeepL (sirve el plan gratuito, API Free).
//
// El SDK oficial elige el servidor según la clave (las gratuitas terminan en ":fx"),
// la envía en el encabezado Authorization y reintenta los errores temporales.
import * as deepl from 'deepl-node'
import type { TranslationLanguage } from '../types/cms'

export interface ArticleFields {
    title: string
    content: string
    excerpt: string
}

/** Se guarda en article_translations.translation_engine. */
export type TranslationEngine = 'deepl' | 'translategemma'

/** Motor que traduce en este servidor, o null si no hay (el worker local va por translationQueue). */
export function activeTranslationEngine(): TranslationEngine | null {
    return process.env.DEEPL_API_KEY ? 'deepl' : null
}

const TARGET_CODES: Record<TranslationLanguage, deepl.TargetLanguageCode> = {
    es: 'es',
    en: 'en-US',
    fr: 'fr',
    pt: 'pt-BR',
}

/**
 * Tamaño máximo (caracteres de HTML) de cada parte. DeepL acepta 128 KiB por
 * petición, y el HTML crece bastante al codificarse para el envío.
 */
const MAX_CHUNK_CHARS = 30_000

/** Texto de referencia que DeepL usa para elegir términos; no consume cupo. */
const MAX_CONTEXT_CHARS = 2_000

let client: deepl.Translator | null = null
function getClient(): deepl.Translator {
    const key = process.env.DEEPL_API_KEY
    if (!key) throw new Error('Falta configurar DEEPL_API_KEY.')
    client ??= new deepl.Translator(key)
    return client
}

/** Divide el HTML en bloques sin cortar tablas, listas ni otros contenedores. */
function splitHtml(html: string): string[] {
    if (html.length <= MAX_CHUNK_CHARS) return [html]
    const boundary = /<\/(?:p|h[1-6]|ul|ol|table|blockquote|figure|div|pre)>\s*/gi
    const chunks: string[] = []
    let start = 0
    let lastCut = 0
    for (let m = boundary.exec(html); m; m = boundary.exec(html)) {
        const end = m.index + m[0].length
        const segment = html.slice(start, end)
        const open = count(segment, /<(table|ul|ol|blockquote|figure|div)\b/gi)
        const close = count(segment, /<\/(table|ul|ol|blockquote|figure|div)>/gi)
        if (open !== close) continue
        // Si este bloque haría pasar el límite, se corta en el anterior.
        if (end - start > MAX_CHUNK_CHARS && lastCut > start) {
            chunks.push(html.slice(start, lastCut))
            start = lastCut
        }
        lastCut = end
    }
    if (html.length - start > MAX_CHUNK_CHARS && lastCut > start) {
        chunks.push(html.slice(start, lastCut))
        start = lastCut
    }
    if (start < html.length) chunks.push(html.slice(start))
    return chunks.filter(c => c.trim())
}

function count(html: string, re: RegExp): number {
    return (html.match(re) ?? []).length
}

/** Rechaza traducciones que perdieron imágenes, cuadros o celdas. */
export function assertSameStructure(source: string, translated: string) {
    for (const re of [/<img\b/gi, /<table\b/gi, /<t[dh]\b/gi, /<h[1-6]\b/gi]) {
        if (count(source, re) !== count(translated, re)) {
            throw new Error(`La traducción alteró la estructura del artículo (${re.source})`)
        }
    }
}

function plainText(html: string): string {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Errores de DeepL en palabras que le sirvan al equipo editorial. */
function toFriendlyError(e: unknown): unknown {
    if (e instanceof deepl.QuotaExceededError) {
        return new Error('Se agotó el cupo mensual de DeepL. Se renueva con el próximo período.', { cause: e })
    }
    if (e instanceof deepl.AuthorizationError) {
        return new Error('DeepL rechazó la clave. Revisá DEEPL_API_KEY.', { cause: e })
    }
    return e
}

/** Traduce un artículo (título, HTML y resumen) a UN idioma. */
export async function translateArticleTo(
    target: TranslationLanguage,
    fields: ArticleFields,
    sourceLang: TranslationLanguage,
): Promise<ArticleFields> {
    const translator = getClient()
    const options: deepl.TranslateTextOptions = {
        // Registro formal donde el idioma lo distingue; en los demás no tiene efecto.
        formality: 'prefer_more',
        // Tema del artículo, para que los términos sean los mismos en todas las partes.
        context: [fields.title, fields.excerpt, plainText(fields.content)]
            .filter(Boolean)
            .join('\n')
            .slice(0, MAX_CONTEXT_CHARS),
    }
    const translate = async (text: string, extra?: deepl.TranslateTextOptions) => {
        if (!text.trim()) return ''
        const result = await translator.translateText(text, sourceLang, TARGET_CODES[target], { ...options, ...extra })
        return result.text
    }

    try {
        const title = await translate(fields.title)
        const excerpt = await translate(fields.excerpt)
        const parts: string[] = []
        for (const chunk of splitHtml(fields.content)) {
            const part = await translate(chunk, { tagHandling: 'html' })
            assertSameStructure(chunk, part)
            parts.push(part)
        }
        return { title, content: parts.join('\n'), excerpt }
    } catch (e) {
        throw toFriendlyError(e)
    }
}

/** Devuelve el artículo en los 4 idiomas; el de origen queda tal cual (no gasta cupo). */
export async function translateArticleToAllLanguages(
    fields: ArticleFields,
    sourceLang: TranslationLanguage,
): Promise<Record<TranslationLanguage, ArticleFields>> {
    const version = (lang: TranslationLanguage) =>
        lang === sourceLang ? Promise.resolve(fields) : translateArticleTo(lang, fields, sourceLang)
    const [es, en, fr, pt] = await Promise.all([version('es'), version('en'), version('fr'), version('pt')])
    return { es, en, fr, pt }
}
