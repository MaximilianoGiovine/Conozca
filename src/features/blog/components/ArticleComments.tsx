'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { MessageCircle, Send, CheckCircle2, Loader2 } from 'lucide-react'
import type { PublicComment } from '../services/commentService'
import { COMMENT_LIMITS, validateComment } from '../services/commentFilters'

interface Props {
    articleId: string
    initialComments: PublicComment[]
    /** Token firmado del servidor con la hora en que se mostró el formulario */
    formToken: string
    locale: string
}

function initials(name: string) {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('')
}

export function ArticleComments({ articleId, initialComments, formToken, locale }: Props) {
    const t = useTranslations('Article')
    const [name, setName] = useState('')
    const [content, setContent] = useState('')
    const [website, setWebsite] = useState('') // honeypot
    const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle')
    const [error, setError] = useState<string | null>(null)

    const remaining = COMMENT_LIMITS.contentMax - content.length

    async function submit(e: React.FormEvent) {
        e.preventDefault()
        setError(null)
        // Misma validación que el servidor, para avisar antes de enviar
        const check = validateComment(name, content)
        if (!check.ok) {
            setError(t(`error_${check.reason}`))
            return
        }
        setStatus('sending')
        try {
            const res = await fetch(`/api/articles/${articleId}/comments`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: check.name, content: check.content, website, token: formToken }),
            })
            if (!res.ok) {
                const data = await res.json().catch(() => ({}))
                const code = typeof data.error === 'string' ? data.error : 'generic'
                const key = `error_${code}`
                setError(t.has(key) ? t(key) : t('error_generic'))
                setStatus('idle')
                return
            }
            setStatus('sent')
            setContent('')
        } catch {
            setError(t('error_generic'))
            setStatus('idle')
        }
    }

    const dateFmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' })

    return (
        <section id="comentarios" className="scroll-mt-24" aria-labelledby="comments-title">
            <h2 id="comments-title" className="flex items-center gap-2 text-2xl font-bold text-gray-900 mb-1" style={{ fontFamily: "'Playfair Display', Georgia, serif" }}>
                <MessageCircle className="h-6 w-6 text-amber-600" aria-hidden />
                {t('commentsTitle')}
            </h2>
            <p className="text-sm text-gray-500 mb-8">{t('commentsCount', { count: initialComments.length })}</p>

            {initialComments.length === 0 ? (
                <p className="text-gray-500 italic mb-10">{t('noComments')}</p>
            ) : (
                <ol className="space-y-6 mb-12">
                    {initialComments.map(c => (
                        <li key={c.id} className="flex gap-4">
                            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-amber-100 text-sm font-bold text-amber-800" aria-hidden>
                                {initials(c.author_name) || '·'}
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-baseline gap-x-3">
                                    <span className="font-semibold text-gray-900">{c.author_name}</span>
                                    <time dateTime={c.created_at} className="text-xs text-gray-500">{dateFmt.format(new Date(c.created_at))}</time>
                                </div>
                                {/* Texto plano: React escapa todo, y además el servidor rechaza enlaces/HTML */}
                                <p className="mt-1 whitespace-pre-line break-words text-gray-700 leading-relaxed">{c.content}</p>
                            </div>
                        </li>
                    ))}
                </ol>
            )}

            <div className="rounded-2xl border border-gray-200 bg-gray-50 p-6">
                <h3 className="text-lg font-semibold text-gray-900 mb-4">{t('leaveComment')}</h3>

                {status === 'sent' ? (
                    <div className="flex items-start gap-3 rounded-xl bg-green-50 border border-green-200 p-4 text-green-800" role="status">
                        <CheckCircle2 className="h-5 w-5 flex-shrink-0 mt-0.5" aria-hidden />
                        <p className="text-sm">{t('commentPending')}</p>
                    </div>
                ) : (
                    <form onSubmit={submit} noValidate className="space-y-4">
                        <div>
                            <label htmlFor="comment-name" className="block text-sm font-medium text-gray-700 mb-1">{t('nameLabel')}</label>
                            <input
                                id="comment-name"
                                name="name"
                                type="text"
                                autoComplete="name"
                                required
                                minLength={COMMENT_LIMITS.nameMin}
                                maxLength={COMMENT_LIMITS.nameMax}
                                value={name}
                                onChange={e => setName(e.target.value)}
                                placeholder={t('namePlaceholder')}
                                className="w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-gray-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                            />
                        </div>

                        {/* Campo trampa para bots: oculto para personas y lectores de pantalla */}
                        <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
                            <label htmlFor="comment-website">Website</label>
                            <input id="comment-website" name="website" type="text" tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} />
                        </div>

                        <div>
                            <label htmlFor="comment-content" className="block text-sm font-medium text-gray-700 mb-1">{t('commentLabel')}</label>
                            <textarea
                                id="comment-content"
                                name="content"
                                required
                                rows={5}
                                maxLength={COMMENT_LIMITS.contentMax}
                                value={content}
                                onChange={e => setContent(e.target.value)}
                                onPaste={e => {
                                    // Solo texto: se ignoran imágenes y archivos pegados
                                    if (Array.from(e.clipboardData.items).some(i => i.kind === 'file')) e.preventDefault()
                                }}
                                onDrop={e => e.preventDefault()}
                                placeholder={t('commentPlaceholder')}
                                className="w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 resize-y"
                            />
                            <div className="mt-1 flex justify-between gap-4 text-xs text-gray-500">
                                <span>{t('commentRules')}</span>
                                <span className={`flex-shrink-0 tabular-nums ${remaining < 100 ? 'text-amber-700' : ''}`}>{t('charsLeft', { count: remaining })}</span>
                            </div>
                        </div>

                        {error && <p className="rounded-lg bg-red-50 border border-red-200 px-4 py-2 text-sm text-red-700" role="alert">{error}</p>}

                        <button
                            type="submit"
                            disabled={status === 'sending'}
                            className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-700 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2"
                        >
                            {status === 'sending' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                            {status === 'sending' ? t('sendingComment') : t('submitComment')}
                        </button>
                    </form>
                )}
            </div>
        </section>
    )
}
