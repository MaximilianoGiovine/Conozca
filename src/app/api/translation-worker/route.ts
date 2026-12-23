// API del worker de traducción local (scripts/translation-worker).
// El worker consulta desde afuera; se autentica con TRANSLATION_WORKER_TOKEN.
import { createHash, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
    claimTranslationJob,
    completeTranslationJob,
} from '@/features/blog/services/articleTranslationService'
import { holdLease, isWorkerConfigured, markWorkerSeen, settle } from '@/features/blog/services/translationQueue'

const id = { articleId: z.uuid(), locale: z.enum(['es', 'en', 'fr', 'pt']) }
const bodySchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('claim'), backlog: z.boolean().default(false) }),
    z.object({ action: z.literal('heartbeat'), ...id }),
    z.object({ action: z.literal('fail'), ...id, error: z.string().max(500) }),
    z.object({
        action: z.literal('complete'),
        ...id,
        sourceHash: z.string().max(100),
        title: z.string().trim().min(1).max(2_000),
        excerpt: z.string().max(20_000),
        content: z.string().trim().min(1),
    }),
])

const json = (body: object, status = 200) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

const digest = (value: string) => createHash('sha256').update(value).digest()

function authorized(request: NextRequest): boolean {
    if (!isWorkerConfigured()) return false
    const expected = `Bearer ${process.env.TRANSLATION_WORKER_TOKEN}`
    return timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(expected))
}

export async function POST(request: NextRequest) {
    if (!authorized(request)) return json({ error: 'unauthorized' }, 401)
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return json({ error: 'invalid_body' }, 400)
    const body = parsed.data
    markWorkerSeen()

    try {
        switch (body.action) {
            case 'claim':
                return json({ job: await claimTranslationJob(body.backlog) })
            case 'heartbeat':
                holdLease(body.articleId, body.locale)
                return json({ ok: true })
            case 'fail':
                console.error(`[translation-worker] falló ${body.articleId} (${body.locale}): ${body.error}`)
                settle(body.articleId, body.locale, true)
                return json({ ok: true })
            case 'complete': {
                const result = await completeTranslationJob(body)
                if (result === 'source_changed') return json({ error: result }, 409)
                if (result === 'invalid') return json({ error: result }, 422)
                return json({ ok: true })
            }
        }
    } catch (e) {
        console.error('[translation-worker]', e)
        return json({ error: 'server_error' }, 500)
    }
}
