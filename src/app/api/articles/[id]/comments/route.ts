// Comentarios de lectores (sin cuenta): nombre + texto. Todo comentario entra a moderación.
//
// Capas antispam, en orden:
//  1. Origen del envío (mismo sitio) y tamaño máximo del cuerpo.
//  2. Límite de ráfagas por IP en memoria.
//  3. Campo trampa (honeypot) y tiempo mínimo de llenado con token firmado.
//  4. Remitentes bloqueados desde la moderación.
//  5. Validación de contenido: sin enlaces, correos, imágenes ni HTML (solo texto).
//  6. Límites por IP en la base (por 10 minutos y por día) y freno global ante avalanchas.
//  7. Mensajes duplicados.
//  8. Puntaje de spam: si lo supera, se guarda marcado como spam (no se publica).
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { burstLimited, getClientIp, hashWithSecret, isSameOrigin, verifyFormToken } from '@/shared/lib/request-security'
import { contentFingerprint, spamScore, SPAM_THRESHOLD, validateComment } from '@/features/blog/services/commentFilters'

type Params = { params: Promise<{ id: string }> }

const MAX_BODY_BYTES = 8 * 1024
const MIN_FILL_MS = 4_000
const MAX_TOKEN_AGE_MS = 24 * 60 * 60 * 1000
const PER_IP_10MIN = 3
const PER_IP_DAY = 15
const GLOBAL_5MIN = 60
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Respuesta idéntica a la de un envío válido: a un bot no se le dice que fue descartado
const silentlyAccepted = () => NextResponse.json({ status: 'pending' }, { status: 201 })
const fail = (status: number, code: string) => NextResponse.json({ error: code }, { status })

export async function POST(request: NextRequest, { params }: Params) {
    const { id: articleId } = await params
    if (!UUID_RE.test(articleId)) return fail(404, 'not_found')
    if (!isSameOrigin(request)) return fail(403, 'forbidden')

    const length = Number(request.headers.get('content-length') ?? 0)
    if (length > MAX_BODY_BYTES) return fail(413, 'too_large')

    const ip = getClientIp(request)
    const ipHash = hashWithSecret(ip, 'ip')
    if (burstLimited(`comment:${ipHash}`, 6, 60_000)) return fail(429, 'rate_limited')

    let body: Record<string, unknown>
    try {
        const raw = await request.text()
        if (raw.length > MAX_BODY_BYTES) return fail(413, 'too_large')
        body = JSON.parse(raw)
    } catch {
        return fail(400, 'invalid')
    }

    // Honeypot: campo oculto que una persona nunca completa
    if (typeof body.website === 'string' && body.website.trim()) return silentlyAccepted()

    const age = verifyFormToken(body.token, `comment:${articleId}`)
    if (age === null || age > MAX_TOKEN_AGE_MS) return fail(400, 'expired')
    if (age < MIN_FILL_MS) return silentlyAccepted()

    const validation = validateComment(String(body.name ?? ''), String(body.content ?? ''))
    if (!validation.ok) return fail(422, validation.reason)
    const { name, content } = validation

    const supabase = createServiceClient()

    // Artículo existente y publicado
    const { data: article } = await supabase
        .from('articles')
        .select('id, published_at')
        .eq('id', articleId)
        .maybeSingle()
    if (!article || !article.published_at || new Date(article.published_at) > new Date()) return fail(404, 'not_found')

    const { data: blocked } = await supabase
        .from('comment_blocked_senders')
        .select('ip_hash')
        .eq('ip_hash', ipHash)
        .maybeSingle()
    if (blocked) return silentlyAccepted()

    const since = (ms: number) => new Date(Date.now() - ms).toISOString()
    const countSince = async (ms: number, filter?: { column: string; value: string }) => {
        let q = supabase.from('comments').select('id', { count: 'exact', head: true }).gte('created_at', since(ms))
        if (filter) q = q.eq(filter.column, filter.value)
        const { count } = await q
        return count ?? 0
    }

    const contentHash = await contentFingerprint(content)
    const [last10, lastDay, global5, duplicates] = await Promise.all([
        countSince(10 * 60_000, { column: 'ip_hash', value: ipHash }),
        countSince(24 * 60 * 60_000, { column: 'ip_hash', value: ipHash }),
        countSince(5 * 60_000),
        countSince(7 * 24 * 60 * 60_000, { column: 'content_hash', value: contentHash }),
    ])
    if (last10 >= PER_IP_10MIN || lastDay >= PER_IP_DAY) return fail(429, 'rate_limited')
    if (global5 >= GLOBAL_5MIN) return fail(429, 'busy')
    if (duplicates > 0) return fail(409, 'duplicate')

    const spam = spamScore(name, content)
    const isSpam = spam.score >= SPAM_THRESHOLD

    const { error } = await supabase.from('comments').insert({
        article_id: articleId,
        user_id: null,
        author_name: name,
        content,
        is_approved: false,
        is_spam: isSpam,
        spam_reason: spam.reasons.length ? spam.reasons.join('; ').slice(0, 300) : null,
        ip_hash: ipHash,
        user_agent: (request.headers.get('user-agent') ?? '').slice(0, 200) || null,
        content_hash: contentHash,
    })
    if (error) {
        console.error('[POST /api/articles/[id]/comments]', error)
        return fail(500, 'server_error')
    }

    return NextResponse.json({ status: 'pending' }, { status: 201 })
}
