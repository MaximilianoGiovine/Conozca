// Reacciones a un artículo ("me gusta", "me encanta", …). Una por lector y artículo:
// elegir otra la reemplaza y repetir la misma la quita.
// El lector se identifica con una cookie aleatoria (sin cuenta); en la base solo queda su hash.
import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { createServiceClient } from '@/lib/supabase/server'
import { burstLimited, getClientIp, hashWithSecret, isSameOrigin } from '@/shared/lib/request-security'
import { getReactionCounts, REACTIONS, type ReactionType } from '@/features/blog/services/commentService'

type Params = { params: Promise<{ id: string }> }

const COOKIE = 'cz_vid'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Tope de lectores distintos por IP y artículo en un día (evita inflar contadores borrando cookies)
const MAX_VISITORS_PER_IP_DAY = 25

function visitorId(request: NextRequest): { id: string; isNew: boolean } {
    const current = request.cookies.get(COOKIE)?.value
    if (current && UUID_RE.test(current)) return { id: current, isNew: false }
    return { id: randomUUID(), isNew: true }
}

function withCookie(res: NextResponse, id: string, isNew: boolean) {
    if (isNew) {
        res.cookies.set(COOKIE, id, {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
            maxAge: 60 * 60 * 24 * 365 * 2,
            path: '/',
        })
    }
    return res
}

export async function GET(request: NextRequest, { params }: Params) {
    const { id: articleId } = await params
    if (!UUID_RE.test(articleId)) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    const visitor = request.cookies.get(COOKIE)?.value
    const counts = await getReactionCounts(articleId)
    let mine: ReactionType | null = null
    if (visitor && UUID_RE.test(visitor)) {
        const supabase = createServiceClient()
        const { data } = await supabase
            .from('article_reactions')
            .select('reaction')
            .eq('article_id', articleId)
            .eq('visitor_hash', hashWithSecret(visitor, 'visitor'))
            .maybeSingle()
        mine = (data?.reaction as ReactionType) ?? null
    }
    return NextResponse.json({ counts, mine }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: NextRequest, { params }: Params) {
    const { id: articleId } = await params
    if (!UUID_RE.test(articleId)) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    if (!isSameOrigin(request)) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

    const ipHash = hashWithSecret(getClientIp(request), 'ip')
    if (burstLimited(`reaction:${ipHash}`, 20, 60_000)) {
        return NextResponse.json({ error: 'rate_limited' }, { status: 429 })
    }

    let reaction: ReactionType | null
    try {
        const body = await request.json()
        reaction = body?.reaction === null ? null : body?.reaction
        if (reaction !== null && !(REACTIONS as readonly string[]).includes(reaction as string)) throw new Error()
    } catch {
        return NextResponse.json({ error: 'invalid' }, { status: 400 })
    }

    const supabase = createServiceClient()
    const { data: article } = await supabase.from('articles').select('id, published_at').eq('id', articleId).maybeSingle()
    if (!article?.published_at || new Date(article.published_at) > new Date()) {
        return NextResponse.json({ error: 'not_found' }, { status: 404 })
    }

    const visitor = visitorId(request)
    const visitorHash = hashWithSecret(visitor.id, 'visitor')

    if (reaction === null) {
        await supabase.from('article_reactions').delete().eq('article_id', articleId).eq('visitor_hash', visitorHash)
    } else {
        const { data: existing } = await supabase
            .from('article_reactions')
            .select('id')
            .eq('article_id', articleId)
            .eq('visitor_hash', visitorHash)
            .maybeSingle()
        if (!existing) {
            const { count } = await supabase
                .from('article_reactions')
                .select('id', { count: 'exact', head: true })
                .eq('article_id', articleId)
                .eq('ip_hash', ipHash)
                .gte('created_at', new Date(Date.now() - 24 * 60 * 60_000).toISOString())
            if ((count ?? 0) >= MAX_VISITORS_PER_IP_DAY) {
                return NextResponse.json({ error: 'rate_limited' }, { status: 429 })
            }
        }
        const { error } = await supabase.from('article_reactions').upsert(
            { article_id: articleId, visitor_hash: visitorHash, reaction, ip_hash: ipHash },
            { onConflict: 'article_id,visitor_hash' },
        )
        if (error) {
            console.error('[POST /api/articles/[id]/reactions]', error)
            return NextResponse.json({ error: 'server_error' }, { status: 500 })
        }
    }

    const counts = await getReactionCounts(articleId)
    return withCookie(NextResponse.json({ counts, mine: reaction }), visitor.id, visitor.isNew)
}
