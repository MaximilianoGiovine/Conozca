import { NextRequest, NextResponse } from 'next/server'
import { activeTranslationEngine, translateArticleToAllLanguages } from '@/features/cms/services/translationService'
import { requireCmsRole } from '@/features/cms/services/cmsAuth'
import type { TranslationLanguage } from '@/features/cms/types/cms'

const LANGUAGES: readonly TranslationLanguage[] = ['es', 'en', 'fr', 'pt']

// Traducir un artículo largo a tres idiomas puede demorar.
export const maxDuration = 600

export async function POST(request: NextRequest) {
    // Cada traducción gasta cupo de DeepL: solo para el equipo editorial.
    const auth = await requireCmsRole(['superadmin', 'admin', 'editor'])
    if (auth.error) return auth.error

    if (!activeTranslationEngine()) {
        return NextResponse.json({
            error: 'Para traducir desde acá hace falta DEEPL_API_KEY. Si usás el worker local, guardá y publicá el artículo: se traduce solo a los demás idiomas.',
        }, { status: 409 })
    }

    try {
        const { title, content, excerpt, sourceLang = 'es' } = await request.json()

        if (!title || !content) {
            return NextResponse.json({ error: 'title and content are required' }, { status: 400 })
        }

        if (!LANGUAGES.includes(sourceLang)) {
            return NextResponse.json({ error: 'invalid sourceLang' }, { status: 400 })
        }

        const translations = await translateArticleToAllLanguages({ title, content, excerpt: excerpt ?? '' }, sourceLang)

        return NextResponse.json({ translations })
    } catch (error: any) {
        console.error('[/api/cms/translate]', error)
        return NextResponse.json({ error: error.message ?? 'Translation failed' }, { status: 500 })
    }
}
