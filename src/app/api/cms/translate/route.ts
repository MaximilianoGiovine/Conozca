import { NextRequest, NextResponse } from 'next/server'
import { translateArticleToAllLanguages } from '@/features/cms/services/translationService'
import { requireCmsRole } from '@/features/cms/services/cmsAuth'

// Traducir con Claude un artículo largo a tres idiomas puede llevar varios minutos.
export const maxDuration = 600

export async function POST(request: NextRequest) {
    // Cada traducción tiene costo: solo para el equipo editorial.
    const auth = await requireCmsRole(['superadmin', 'admin', 'editor'])
    if (auth.error) return auth.error

    try {
        const { title, content, excerpt, sourceLang } = await request.json()

        if (!title || !content) {
            return NextResponse.json({ error: 'title and content are required' }, { status: 400 })
        }

        const translations = await translateArticleToAllLanguages(title, content, excerpt ?? '', sourceLang)

        return NextResponse.json({ translations })
    } catch (error: any) {
        console.error('[/api/cms/translate]', error)
        return NextResponse.json({ error: error.message ?? 'Translation failed' }, { status: 500 })
    }
}
