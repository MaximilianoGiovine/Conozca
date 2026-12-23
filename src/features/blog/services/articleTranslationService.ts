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

import { createHash } from 'node:crypto'
import { createServiceClient } from '@/lib/supabase/server'
import {
    activeTranslationEngine,
    assertSameStructure,
    translateArticleTo,
    type ArticleFields,
    type TranslationEngine,
} from '@/features/cms/services/translationService'
import type { TranslationLanguage } from '@/features/cms/types/cms'
import { holdLease, isClaimable, isWorkerConfigured, releaseLease, requestedKeys, settle } from './translationQueue'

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
    return activeTranslationEngine() || isWorkerConfigured() ? 'pending' : 'unavailable'
}

export async function getTranslationStatus(articleId: string, locale: string): Promise<TranslationStatus> {
    return computeTranslationStatus(articleId, await loadRows(articleId), locale)
}

// Evita traducir dos veces el mismo artículo e idioma a la vez en este servidor.
const inFlight = new Map<string, Promise<ReaderTranslation | null>>()

// Si una traducción falla, no se reintenta enseguida (cada intento gasta cupo).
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
        source.language_code as TranslationLanguage,
    )

    return saveTranslation(articleId, targetLocale, source, translated, engine)
}

/** Guarda una traducción automática; si ya había una versión, gana la existente. */
async function saveTranslation(
    articleId: string,
    targetLocale: string,
    source: TranslationRow,
    translated: ArticleFields,
    engine: TranslationEngine,
): Promise<ReaderTranslation> {
    // Si el motor devolvió el texto sin tocar, nunca guardarlo como traducción.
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

// ─── Worker local ─────────────────────────────────────────────────

/** Sin pedido de un lector, solo se adelantan los artículos publicados hace poco. */
const RECENT_MS = 30 * 24 * 60 * 60 * 1000
/** Orden en que se preparan los idiomas de un artículo. */
const WORKER_ORDER: readonly TranslationLanguage[] = ['en', 'pt', 'fr', 'es']

export interface TranslationJob extends ArticleFields {
    articleId: string
    locale: string
    sourceLocale: string
    sourceHash: string
    /** Lo pidió un lector (no es trabajo adelantado). */
    requested: boolean
}

const hashSource = (s: TranslationRow) =>
    createHash('sha256').update(JSON.stringify([s.language_code, s.title, s.excerpt, s.content])).digest('hex')

/** Próxima traducción para el worker: primero los pedidos de lectores, después lo más nuevo. */
export async function claimTranslationJob(backlog: boolean): Promise<TranslationJob | null> {
    for (const key of requestedKeys()) {
        const [articleId, locale] = key.split(':')
        const job = isClaimable(articleId, locale) ? await takeJob(articleId, locale, true) : null
        if (job) return job
    }

    const now = Date.now()
    let query = createServiceClient()
        .from('articles')
        .select('id, translations:article_translations(language_code, is_machine_translated)')
        .lte('published_at', new Date(now).toISOString())
        .order('published_at', { ascending: false })
    if (!backlog) query = query.gte('published_at', new Date(now - RECENT_MS).toISOString())
    const { data, error } = await query
    if (error) throw error

    for (const article of data ?? []) {
        const rows = article.translations as Pick<TranslationRow, 'language_code' | 'is_machine_translated'>[]
        if (!rows.some(r => !r.is_machine_translated)) continue
        for (const locale of WORKER_ORDER) {
            if (rows.some(r => r.language_code === locale) || !isClaimable(article.id, locale)) continue
            const job = await takeJob(article.id, locale, false)
            if (job) return job
        }
    }
    return null
}

async function takeJob(articleId: string, locale: string, requested: boolean): Promise<TranslationJob | null> {
    holdLease(articleId, locale) // antes de esperar a la base: evita entregarlo dos veces
    try {
        const rows = await loadRows(articleId)
        const source = pickSource(rows)
        const missing = isMissing(rows.find(r => r.language_code === locale))
        if (!missing || !source?.title.trim() || !source.content.trim() || inFlight.has(`${articleId}:${locale}`)) {
            settle(articleId, locale)
            return null
        }
        return {
            articleId,
            locale,
            sourceLocale: source.language_code,
            sourceHash: hashSource(source),
            requested,
            title: source.title,
            excerpt: source.excerpt ?? '',
            content: source.content,
        }
    } catch (e) {
        releaseLease(articleId, locale)
        throw e
    }
}

/** Guarda lo que tradujo el worker, si sigue correspondiendo al original. */
export async function completeTranslationJob(
    job: ArticleFields & { articleId: string; locale: string; sourceHash: string },
): Promise<'saved' | 'source_changed' | 'invalid'> {
    const rows = await loadRows(job.articleId)
    if (!isMissing(rows.find(r => r.language_code === job.locale))) {
        settle(job.articleId, job.locale)
        return 'saved' // ya hay una versión guardada: es la definitiva
    }
    const source = pickSource(rows)
    if (!source || hashSource(source) !== job.sourceHash) {
        releaseLease(job.articleId, job.locale)
        return 'source_changed'
    }
    try {
        assertSameStructure(source.content, job.content)
    } catch (e) {
        console.error('[translation-worker] traducción rechazada:', e)
        return 'invalid'
    }
    const { title, content, excerpt } = job
    await saveTranslation(job.articleId, job.locale, source, { title, content, excerpt }, 'translategemma')
    settle(job.articleId, job.locale)
    return 'saved'
}
