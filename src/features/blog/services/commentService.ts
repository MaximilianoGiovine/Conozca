import { createServiceClient } from '@/lib/supabase/server'

export interface PublicComment {
    id: string
    author_name: string
    content: string
    created_at: string
}

export interface ReactionCounts {
    like: number
    love: number
    insightful: number
    blessed: number
}

export const REACTIONS = ['like', 'love', 'insightful', 'blessed'] as const
export type ReactionType = typeof REACTIONS[number]

export const emptyReactionCounts = (): ReactionCounts => ({ like: 0, love: 0, insightful: 0, blessed: 0 })

/** Comentarios aprobados de un artículo, del más viejo al más nuevo (solo campos públicos). */
export async function getApprovedComments(articleId: string, limit = 200): Promise<PublicComment[]> {
    try {
        const supabase = createServiceClient()
        const { data, error } = await supabase
            .from('comments')
            .select('id, author_name, content, created_at, user:users(full_name)')
            .eq('article_id', articleId)
            .eq('is_approved', true)
            .eq('is_spam', false)
            .order('created_at', { ascending: true })
            .limit(limit)
        if (error) throw error
        return (data ?? []).map((c: any) => ({
            id: c.id,
            author_name: c.author_name || c.user?.full_name || 'Lector',
            content: c.content,
            created_at: c.created_at,
        }))
    } catch (e) {
        console.error('[commentService.getApprovedComments]', e)
        return []
    }
}

export async function getReactionCounts(articleId: string): Promise<ReactionCounts> {
    const counts = emptyReactionCounts()
    try {
        const supabase = createServiceClient()
        const { data, error } = await supabase.rpc('article_reaction_counts', { p_article_id: articleId })
        if (error) throw error
        for (const row of (data ?? []) as Array<{ reaction: string; total: number }>) {
            if ((REACTIONS as readonly string[]).includes(row.reaction)) counts[row.reaction as ReactionType] = Number(row.total)
        }
    } catch (e) {
        console.error('[commentService.getReactionCounts]', e)
    }
    return counts
}
