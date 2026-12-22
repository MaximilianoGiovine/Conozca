// Servicio de traducción de artículos.
// Motor principal: Claude (traducción contextual, ver claudeTranslation.ts).
// Respaldo: DeepL, solo si no hay credenciales de Anthropic configuradas.
import type { TranslationLanguage } from '../types/cms'
import { isClaudeTranslationConfigured, translateArticleWithClaude } from './claudeTranslation'

export type TranslationEngine = 'claude' | 'deepl'

/** Motor que se usará para las traducciones nuevas, o null si no hay ninguno. */
export function activeTranslationEngine(): TranslationEngine | null {
    if (isClaudeTranslationConfigured()) return 'claude'
    if (DEEPL_API_KEY.length > 0) return 'deepl'
    return null
}

const DEEPL_TARGET_MAP: Record<TranslationLanguage, string> = {
    es: 'ES',
    en: 'EN-US',
    fr: 'FR',
    pt: 'PT-BR',
}

const DEEPL_API_URL = 'https://api-free.deepl.com/v2/translate'
const DEEPL_API_KEY = process.env.DEEPL_API_KEY ?? ''

export function isTranslationConfigured(): boolean {
    return activeTranslationEngine() !== null
}

export async function translateText(
    text: string,
    targetLanguage: TranslationLanguage,
    sourceLang?: string
): Promise<string> {
    if (!DEEPL_API_KEY) {
        console.warn('DEEPL_API_KEY not set — skipping translation')
        return text
    }

    const params = new URLSearchParams({
        auth_key: DEEPL_API_KEY,
        text,
        target_lang: DEEPL_TARGET_MAP[targetLanguage],
        tag_handling: 'html', // Preserve HTML tags from TipTap output
    })
    if (sourceLang) params.set('source_lang', sourceLang.toUpperCase())

    const response = await fetch(DEEPL_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
    })

    if (!response.ok) {
        const err = await response.text()
        throw new Error(`DeepL error: ${err}`)
    }

    const data = await response.json()
    return data.translations?.[0]?.text ?? text
}

/**
 * Translates a single article (title + HTML content + excerpt) into ONE target
 * language. Used for on-demand translation when a reader opens an article that
 * has no version in their locale yet.
 */
export async function translateArticleTo(
    target: TranslationLanguage,
    fields: { title: string; content: string; excerpt: string },
    sourceLang?: string,
): Promise<{ title: string; content: string; excerpt: string }> {
    if (isClaudeTranslationConfigured()) {
        return translateArticleWithClaude(fields, sourceLang ?? 'es', target)
    }
    const [title, content, excerpt] = await Promise.all([
        translateText(fields.title, target, sourceLang),
        translateText(fields.content, target, sourceLang),
        fields.excerpt ? translateText(fields.excerpt, target, sourceLang) : Promise.resolve(''),
    ])
    return { title, content, excerpt }
}

/**
 * Given HTML content and a title in any source language,
 * returns all 4 translations for es, en, fr, pt.
 */
export async function translateArticleToAllLanguages(
    title: string,
    content: string,
    excerpt: string,
    sourceLang?: string
): Promise<Record<TranslationLanguage, { title: string; content: string; excerpt: string }>> {
    const targets: TranslationLanguage[] = ['es', 'en', 'fr', 'pt']

    const source = sourceLang ?? 'es'
    const results = await Promise.all(
        targets.map(async (lang) => {
            // El idioma de origen no se traduce: se devuelve tal cual.
            if (sourceLang && lang === sourceLang) return { lang, title, content, excerpt }
            const t = await translateArticleTo(lang, { title, content, excerpt }, source)
            return { lang, ...t }
        })
    )

    return results.reduce((acc, { lang, title, content, excerpt }) => {
        acc[lang] = { title, content, excerpt }
        return acc
    }, {} as Record<TranslationLanguage, { title: string; content: string; excerpt: string }>)
}
