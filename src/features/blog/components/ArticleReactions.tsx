'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ThumbsUp, Heart, Lightbulb, HandHeart, type LucideIcon } from 'lucide-react'
import type { ReactionCounts, ReactionType } from '../services/commentService'

const OPTIONS: Array<{ key: ReactionType; Icon: LucideIcon; active: string }> = [
    { key: 'like', Icon: ThumbsUp, active: 'text-blue-600 border-blue-300 bg-blue-50' },
    { key: 'love', Icon: Heart, active: 'text-rose-600 border-rose-300 bg-rose-50' },
    { key: 'insightful', Icon: Lightbulb, active: 'text-amber-600 border-amber-300 bg-amber-50' },
    { key: 'blessed', Icon: HandHeart, active: 'text-violet-600 border-violet-300 bg-violet-50' },
]

interface Props {
    articleId: string
    initialCounts: ReactionCounts
}

export function ArticleReactions({ articleId, initialCounts }: Props) {
    const t = useTranslations('Article')
    const [counts, setCounts] = useState(initialCounts)
    const [mine, setMine] = useState<ReactionType | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState(false)

    useEffect(() => {
        let cancelled = false
        fetch(`/api/articles/${articleId}/reactions`, { cache: 'no-store' })
            .then(r => (r.ok ? r.json() : null))
            .then(data => {
                if (cancelled || !data) return
                setCounts(data.counts)
                setMine(data.mine ?? null)
            })
            .catch(() => {})
        return () => { cancelled = true }
    }, [articleId])

    async function react(key: ReactionType) {
        if (pending) return
        const next = mine === key ? null : key
        const prevCounts = counts, prevMine = mine
        // Actualización optimista
        const optimistic = { ...counts }
        if (mine) optimistic[mine] = Math.max(0, optimistic[mine] - 1)
        if (next) optimistic[next] += 1
        setCounts(optimistic)
        setMine(next)
        setPending(true)
        setError(false)
        try {
            const res = await fetch(`/api/articles/${articleId}/reactions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reaction: next }),
            })
            if (!res.ok) throw new Error()
            const data = await res.json()
            setCounts(data.counts)
            setMine(data.mine ?? null)
        } catch {
            setCounts(prevCounts)
            setMine(prevMine)
            setError(true)
        } finally {
            setPending(false)
        }
    }

    return (
        <div>
            <p className="text-sm font-semibold text-gray-700 mb-3">{t('reactionsTitle')}</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('reactionsTitle')}>
                {OPTIONS.map(({ key, Icon, active }) => {
                    const selected = mine === key
                    return (
                        <button
                            key={key}
                            type="button"
                            onClick={() => react(key)}
                            aria-pressed={selected}
                            disabled={pending}
                            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition-all
                                focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 disabled:cursor-wait
                                ${selected ? active : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:bg-gray-50'}`}
                        >
                            <Icon className={`h-4 w-4 transition-transform ${selected ? 'scale-110' : ''}`} fill={selected ? 'currentColor' : 'none'} aria-hidden />
                            <span>{t(`reaction_${key}`)}</span>
                            <span className="tabular-nums text-xs opacity-70">{counts[key] > 0 ? counts[key] : ''}</span>
                        </button>
                    )
                })}
            </div>
            {error && <p className="mt-2 text-xs text-red-600" role="alert">{t('reactionError')}</p>}
        </div>
    )
}
