// Traducción automática de artículos para el lector.
//
// Cuando alguien abre un artículo en un idioma que no tiene versión propia, la
// página muestra el original y pide la traducción en segundo plano (ver
// TranslationPending + /api/articles/[id]/translation).
//
// La traducción es PERMANENTE: se hace una sola vez por artículo e idioma y queda
// guardada en `article_translations` (is_machine_translated = true). Nunca se
// vuelve a traducir sola, aunque cambie el original o el motor: los artículos son
// fijos y su traducción no debe variar. Solo un editor puede cambiarla desde el CMS.

import { createServiceClient } from '@/lib/supabase/server'
import {
    activeTranslationEngine,
    translateArticleTo,
} from '@/features/cms/services/translationService'
import type { TranslationLanguage } from '@/features/cms/types/cms'

const SUPPORTED: readonly TranslationLanguage[] = ['es', 'en', 'fr', 'pt']

export interface ReaderTranslation {
    language_code: string
    title: string
    content: string
    excerpt: string | null
    is_machine_translated: boolean
    source_language_code: string | null
}

export interface TranslationRow extends ReaderTranslation {
    translation_engine?: string | null
}

export type TranslationStatus = 'ready' | 'pending' | 'unavailable'

const COLUMNS = 'language_code, title, content, excerpt, is_machine_translated, source_language_code, translation_engine'

/** El original del que se traduce: el español; si no hay, cualquier versión escrita por un editor. */
function pickSource(rows: TranslationRow[]): TranslationRow | undefined {
    return rows.find(r => r.language_code === 'es' && !r.is_machine_translated)
        ?? rows.find(r => !r.is_machine_translated)
}

/** Solo se traduce lo que falta: una versión guardada (de un editor o automática) es definitiva. */
function isMissing(existing: TranslationRow | undefined): boolean {
    return !existing
}

async function loadRows(articleId: string): Promise<TranslationRow[]> {
    const { data, error } = await createServiceClient()
        .from('article_translations')
        .select(COLUMNS)
        .eq('article_id', articleId)
    if (error) throw error
    return (data ?? []) as TranslationRow[]
}

/**
 * Estado de la versión `locale` a partir de las filas de `article_translations`
 * del artículo, sin traducir nada. 'pending' significa que falta (o está
 * desactualizada) y se puede pedir a /api/articles/[id]/translation.
 */
export function computeTranslationStatus(
    articleId: string,
    rows: TranslationRow[],
    locale: string,
): TranslationStatus {
    if (!SUPPORTED.includes(locale as TranslationLanguage)) return 'unavailable'
    const source = pickSource(rows)
    const existing = rows.find(r => r.language_code === locale)
    if (!isMissing(existing)) return 'ready'
    if (!source || source.language_code === locale) return 'unavailable'
    if (inFlight.has(`${articleId}:${locale}`)) return 'pending'
    return activeTranslationEngine() ? 'pending' : 'unavailable'
}

export async function getTranslationStatus(articleId: string, locale: string): Promise<TranslationStatus> {
    return computeTranslationStatus(articleId, await loadRows(articleId), locale)
}

// Evita traducir dos veces el mismo artículo e idioma a la vez en este servidor.
const inFlight = new Map<string, Promise<ReaderTranslation | null>>()

// Si una traducción falla, no se reintenta enseguida (cada intento cuesta).
const FAILURE_COOLDOWN_MS = 10 * 60 * 1000
const failures = new Map<string, number>()

export function translationRecentlyFailed(articleId: string, locale: string): boolean {
    const at = failures.get(`${articleId}:${locale}`)
    return at !== undefined && Date.now() - at < FAILURE_COOLDOWN_MS
}

/**
 * Devuelve la versión `locale` del artículo, traduciéndola y guardándola si falta. Puede tardar minutos en artículos largos: no se
 * llama durante el render de la página, sino desde la ruta de API.
 */
export async function ensureArticleTranslation(
    articleId: string,
    targetLocale: string,
): Promise<ReaderTranslation | null> {
    if (!SUPPORTED.includes(targetLocale as TranslationLanguage)) return null

    const key = `${articleId}:${targetLocale}`
    const running = inFlight.get(key)
    if (running) return running

    const task = translateAndCache(articleId, targetLocale)
    inFlight.set(key, task)
    try {
        const result = await task
        failures.delete(key)
        return result
    } catch (e) {
        failures.set(key, Date.now())
        throw e
    } finally {
        inFlight.delete(key)
    }
}

async function translateAndCache(
    articleId: string,
    targetLocale: string,
): Promise<ReaderTranslation | null> {
    const rows = await loadRows(articleId)
    const existing = rows.find(r => r.language_code === targetLocale)
    if (!isMissing(existing)) return existing!
    const source = pickSource(rows)
    if (!source || source.language_code === targetLocale) return null

    const engine = activeTranslationEngine()
    if (!engine) return null

    const translated = await translateArticleTo(
        targetLocale as TranslationLanguage,
        { title: source.title, content: source.content, excerpt: source.excerpt ?? '' },
        source.language_code,
    )

    // translateText() de DeepL devuelve el texto sin tocar si falla: nunca guardar eso.
    if (translated.title === source.title && translated.content === source.content) {
        throw new Error('El motor de traducción devolvió el texto sin traducir')
    }

    const row = {
        article_id: articleId,
        language_code: targetLocale,
        title: translated.title,
        content: translated.content,
        excerpt: translated.excerpt || null,
        is_machine_translated: true,
        source_language_code: source.language_code,
        translation_engine: engine,
        translated_at: new Date().toISOString(),
    }

    // Se inserta solo si todavía no existe: si otro proceso (u otro servidor) o un
    // editor guardó una versión mientras traducíamos, gana la que ya está guardada.
    const supabase = createServiceClient()
    const { error: writeError } = await supabase
        .from('article_translations')
        .upsert(row, { onConflict: 'article_id,language_code', ignoreDuplicates: true })
    if (writeError) {
        // Nunca mostrar una traducción que no quedó guardada: la próxima podría ser distinta.
        throw new Error(`No se pudo guardar la traducción: ${writeError.message}`)
    }

    // Se devuelve lo que quedó guardado (la nuestra o la que ya estaba).
    const stored = (await loadRows(articleId)).find(r => r.language_code === targetLocale)
    if (!stored) throw new Error('La traducción no quedó guardada')
    return stored
}
