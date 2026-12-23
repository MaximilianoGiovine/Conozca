// Traducción de un artículo al idioma del lector, en segundo plano.
//
// La página del artículo, si su versión en el idioma del lector falta o está
// desactualizada, muestra el original y llama a esta ruta cada pocos segundos:
//  - la primera llamada arranca la traducción y responde enseguida ('pending');
//    o la deja en cola para el worker local ('queued', ver translationQueue);
//  - las siguientes informan el estado hasta que queda 'ready' (o 'failed').
// La traducción puede tardar minutos; así no queda una petición abierta tanto
// tiempo (que un proxy podría cortar) y se traduce una sola vez por idioma.
import { NextRequest, NextResponse, after } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { burstLimited, getClientIp, isSameOrigin } from '@/shared/lib/request-security'
import {
    ensureArticleTranslation,
    getTranslationStatus,
    translationRecentlyFailed,
} from '@/features/blog/services/articleTranslationService'
import { requestFromWorker, shouldUseWorker, workerRecentlyFailed } from '@/features/blog/services/translationQueue'

type Params = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LOCALES = new Set(['es', 'en', 'fr', 'pt'])

const json = (body: object, status = 200) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(request: NextRequest, { params }: Params) {
    const { id: articleId } = await params
    if (!UUID_RE.test(articleId)) return json({ error: 'not_found' }, 404)
    if (!isSameOrigin(request)) return json({ error: 'forbidden' }, 403)
    if (burstLimited(`translation:${getClientIp(request)}`, 40, 60_000)) {
        return json({ error: 'rate_limited' }, 429)
    }

    const body = await request.json().catch(() => null)
    const locale = typeof body?.locale === 'string' ? body.locale : ''
    if (!LOCALES.has(locale)) return json({ error: 'invalid_locale' }, 400)

    // Solo artículos publicados.
    const { data: article } = await createServiceClient()
        .from('articles')
        .select('id')
        .eq('id', articleId)
        .not('published_at', 'is', null)
        .lte('published_at', new Date().toISOString())
        .maybeSingle()
    if (!article) return json({ error: 'not_found' }, 404)

    const status = await getTranslationStatus(articleId, locale)
    if (status !== 'pending') return json({ status })

    // Con el worker local la traducción puede tardar horas: queda en cola.
    if (shouldUseWorker(articleId, locale)) {
        if (workerRecentlyFailed(articleId, locale)) return json({ status: 'failed' })
        requestFromWorker(articleId, locale)
        return json({ status: 'queued' }, 202)
    }

    if (translationRecentlyFailed(articleId, locale)) return json({ status: 'failed' })

    // Arranca (o se suma a) la traducción y responde sin esperarla.
    after(
        ensureArticleTranslation(articleId, locale).catch((e) => {
            console.error('[api/articles/translation] falló la traducción:', e)
        }),
    )
    return json({ status: 'pending' }, 202)
}
