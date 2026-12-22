'use client'
import { useMemo, useState } from 'react'
import type { CommentListItem } from '../../types/cms'
import {
    CheckCircle, Trash2, Clock, MessageSquare, ShieldAlert, ShieldCheck, Ban, Search, Undo2, Loader2, ExternalLink,
} from 'lucide-react'

interface Props { initialComments: CommentListItem[] }

type Filter = 'pending' | 'spam' | 'approved' | 'all'
type Action = 'approve' | 'unapprove' | 'spam' | 'not_spam' | 'block'

const statusOf = (c: CommentListItem): Exclude<Filter, 'all'> =>
    c.is_spam ? 'spam' : c.is_approved ? 'approved' : 'pending'

export function CommentModeration({ initialComments }: Props) {
    const [comments, setComments] = useState(initialComments)
    const [filter, setFilter] = useState<Filter>('pending')
    const [query, setQuery] = useState('')
    const [selected, setSelected] = useState<Set<string>>(new Set())
    const [busy, setBusy] = useState<string | null>(null)
    const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null)

    const counts = useMemo(() => ({
        pending: comments.filter(c => statusOf(c) === 'pending').length,
        spam: comments.filter(c => statusOf(c) === 'spam').length,
        approved: comments.filter(c => statusOf(c) === 'approved').length,
        all: comments.length,
    }), [comments])

    // Cuántos comentarios mandó cada remitente (mismo hash de IP)
    const bySender = useMemo(() => {
        const m = new Map<string, number>()
        for (const c of comments) if (c.ip_hash) m.set(c.ip_hash, (m.get(c.ip_hash) ?? 0) + 1)
        return m
    }, [comments])

    const filtered = comments.filter(c => {
        if (filter !== 'all' && statusOf(c) !== filter) return false
        if (!query.trim()) return true
        const q = query.toLowerCase()
        return c.content.toLowerCase().includes(q)
            || (c.author_name ?? c.user?.full_name ?? '').toLowerCase().includes(q)
            || titleOf(c).toLowerCase().includes(q)
    })

    function flash(type: 'ok' | 'error', text: string) {
        setMessage({ type, text })
        setTimeout(() => setMessage(null), 4000)
    }

    async function moderate(id: string, action: Action) {
        setBusy(id)
        try {
            const res = await fetch(`/api/cms/comments/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data.error ?? 'No se pudo moderar el comentario')
            setComments(prev => {
                const target = prev.find(c => c.id === id)
                return prev.map(c => {
                    if (c.id === id) {
                        if (action === 'approve') return { ...c, is_approved: true, is_spam: false }
                        if (action === 'unapprove') return { ...c, is_approved: false }
                        if (action === 'not_spam') return { ...c, is_spam: false, is_approved: false }
                        return { ...c, is_spam: true, is_approved: false }
                    }
                    if (action === 'block' && target?.ip_hash && c.ip_hash === target.ip_hash && !c.is_approved) {
                        return { ...c, is_spam: true }
                    }
                    return c
                })
            })
            if (action === 'block') flash('ok', 'Remitente bloqueado: sus próximos comentarios se descartarán automáticamente.')
        } catch (e: any) {
            flash('error', e.message)
        } finally {
            setBusy(null)
        }
    }

    async function remove(id: string) {
        if (!confirm('¿Eliminar este comentario definitivamente?')) return
        setBusy(id)
        try {
            const res = await fetch(`/api/cms/comments/${id}`, { method: 'DELETE' })
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'No se pudo eliminar')
            setComments(prev => prev.filter(c => c.id !== id))
            setSelected(prev => { const n = new Set(prev); n.delete(id); return n })
        } catch (e: any) {
            flash('error', e.message)
        } finally {
            setBusy(null)
        }
    }

    async function bulk(action: 'approve' | 'spam' | 'delete' | 'delete_spam') {
        const ids = Array.from(selected)
        if (action === 'delete' && !confirm(`¿Eliminar ${ids.length} comentario(s)?`)) return
        if (action === 'delete_spam' && !confirm(`¿Eliminar los ${counts.spam} comentarios marcados como spam?`)) return
        setBusy('bulk')
        try {
            const res = await fetch('/api/cms/comments/bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(action === 'delete_spam' ? { action } : { action, ids }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data.error ?? 'No se pudo completar la acción')
            setComments(prev => {
                if (action === 'delete_spam') return prev.filter(c => !c.is_spam)
                if (action === 'delete') return prev.filter(c => !selected.has(c.id))
                return prev.map(c => selected.has(c.id)
                    ? action === 'approve' ? { ...c, is_approved: true, is_spam: false } : { ...c, is_spam: true, is_approved: false }
                    : c)
            })
            setSelected(new Set())
            flash('ok', action === 'delete_spam' ? `Se eliminaron ${data.deleted ?? 0} comentarios de spam.` : 'Listo.')
        } catch (e: any) {
            flash('error', e.message)
        } finally {
            setBusy(null)
        }
    }

    const allVisibleSelected = filtered.length > 0 && filtered.every(c => selected.has(c.id))

    const tabs: Array<{ key: Filter; label: string; count: number }> = [
        { key: 'pending', label: 'Pendientes', count: counts.pending },
        { key: 'spam', label: 'Spam', count: counts.spam },
        { key: 'approved', label: 'Aprobados', count: counts.approved },
        { key: 'all', label: 'Todos', count: counts.all },
    ]

    return (
        <div className="space-y-4">
            {/* Filtros */}
            <div className="flex flex-wrap items-center gap-2 border-b border-gray-800 pb-3">
                {tabs.map(t => (
                    <button
                        key={t.key}
                        onClick={() => { setFilter(t.key); setSelected(new Set()) }}
                        className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all ${filter === t.key
                            ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                            : 'text-gray-500 hover:text-gray-300'}`}
                    >
                        {t.label} <span className="opacity-70">({t.count})</span>
                    </button>
                ))}
                <div className="relative ml-auto">
                    <Search className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder="Buscar por texto, nombre o artículo"
                        className="bg-gray-900 border border-gray-800 rounded-lg pl-9 pr-3 py-1.5 text-sm text-gray-300 focus:outline-none focus:border-amber-500 w-64"
                    />
                </div>
            </div>

            {/* Acciones masivas */}
            <div className="flex flex-wrap items-center gap-2 text-sm">
                <label className="flex items-center gap-2 text-gray-400 cursor-pointer select-none">
                    <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={() => setSelected(allVisibleSelected ? new Set() : new Set(filtered.map(c => c.id)))}
                        className="accent-amber-500"
                    />
                    Seleccionar todos
                </label>
                {selected.size > 0 && (
                    <>
                        <span className="text-gray-500">· {selected.size} seleccionado(s)</span>
                        <button onClick={() => bulk('approve')} disabled={busy === 'bulk'} className="px-3 py-1 rounded-lg bg-green-500/10 text-green-400 hover:bg-green-500/20">Aprobar</button>
                        <button onClick={() => bulk('spam')} disabled={busy === 'bulk'} className="px-3 py-1 rounded-lg bg-orange-500/10 text-orange-400 hover:bg-orange-500/20">Marcar spam</button>
                        <button onClick={() => bulk('delete')} disabled={busy === 'bulk'} className="px-3 py-1 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20">Eliminar</button>
                    </>
                )}
                {filter === 'spam' && counts.spam > 0 && (
                    <button onClick={() => bulk('delete_spam')} disabled={busy === 'bulk'} className="ml-auto px-3 py-1 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 flex items-center gap-1.5">
                        {busy === 'bulk' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        Vaciar spam
                    </button>
                )}
            </div>

            {message && (
                <div className={`rounded-lg px-3 py-2 text-sm ${message.type === 'ok' ? 'bg-green-500/10 text-green-400' : 'bg-red-500/10 text-red-400'}`}>
                    {message.text}
                </div>
            )}

            {filtered.length === 0 ? (
                <div className="text-center py-12 text-gray-600">
                    <MessageSquare className="w-10 h-10 mx-auto mb-3 opacity-40" />
                    <p>No hay comentarios {filter === 'pending' ? 'pendientes' : filter === 'spam' ? 'en spam' : filter === 'approved' ? 'aprobados' : ''}</p>
                </div>
            ) : (
                <div className="space-y-3">
                    {filtered.map(comment => {
                        const status = statusOf(comment)
                        const author = comment.author_name ?? comment.user?.full_name ?? comment.user?.email ?? 'Lector'
                        const senderCount = comment.ip_hash ? bySender.get(comment.ip_hash) ?? 0 : 0
                        const isBusy = busy === comment.id
                        return (
                            <div key={comment.id} className={`rounded-xl border p-4 ${status === 'pending' ? 'border-amber-500/20 bg-amber-500/5'
                                : status === 'spam' ? 'border-red-500/20 bg-red-500/5'
                                    : 'border-gray-800 bg-gray-900/50'}`}>
                                <div className="flex items-start gap-3">
                                    <input
                                        type="checkbox"
                                        checked={selected.has(comment.id)}
                                        onChange={() => setSelected(prev => { const n = new Set(prev); if (n.has(comment.id)) n.delete(comment.id); else n.add(comment.id); return n })}
                                        className="mt-1 accent-amber-500"
                                        aria-label="Seleccionar comentario"
                                    />
                                    <div className="flex-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-2 mb-2">
                                            {status === 'pending' && (
                                                <span className="flex items-center gap-1 text-xs text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full">
                                                    <Clock className="w-3 h-3" /> Pendiente
                                                </span>
                                            )}
                                            {status === 'spam' && (
                                                <span className="flex items-center gap-1 text-xs text-red-400 bg-red-500/10 px-2 py-0.5 rounded-full" title={comment.spam_reason ?? undefined}>
                                                    <ShieldAlert className="w-3 h-3" /> Spam{comment.spam_reason ? ` · ${comment.spam_reason}` : ''}
                                                </span>
                                            )}
                                            {status === 'approved' && (
                                                <span className="flex items-center gap-1 text-xs text-green-400 bg-green-500/10 px-2 py-0.5 rounded-full">
                                                    <CheckCircle className="w-3 h-3" /> Publicado
                                                </span>
                                            )}
                                            <span className="text-sm font-semibold text-gray-200">{author}</span>
                                            <span className="text-xs text-gray-500 truncate flex items-center gap-1">
                                                en &quot;{titleOf(comment)}&quot;
                                                {comment.article?.slug && (
                                                    <a href={`/blog/${comment.article.slug}#comentarios`} target="_blank" rel="noopener noreferrer" className="hover:text-amber-400" title="Ver artículo">
                                                        <ExternalLink className="w-3 h-3" />
                                                    </a>
                                                )}
                                            </span>
                                            {senderCount > 1 && (
                                                <span className="text-xs text-gray-500 bg-gray-800 px-2 py-0.5 rounded-full" title="Comentarios enviados desde la misma conexión">
                                                    {senderCount} del mismo remitente
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-gray-300 text-sm leading-relaxed whitespace-pre-line break-words">{comment.content}</p>
                                        <p className="text-gray-600 text-xs mt-2">
                                            {new Date(comment.created_at).toLocaleString('es-AR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                        </p>
                                    </div>
                                    <div className="flex gap-1.5 flex-shrink-0">
                                        {isBusy && <Loader2 className="w-4 h-4 animate-spin text-gray-500 m-2" />}
                                        {status !== 'approved' && (
                                            <IconBtn onClick={() => moderate(comment.id, 'approve')} disabled={isBusy} title="Aprobar y publicar" className="bg-green-500/10 text-green-400 hover:bg-green-500/20">
                                                <CheckCircle className="w-4 h-4" />
                                            </IconBtn>
                                        )}
                                        {status === 'approved' && (
                                            <IconBtn onClick={() => moderate(comment.id, 'unapprove')} disabled={isBusy} title="Despublicar (vuelve a pendientes)" className="bg-gray-500/10 text-gray-300 hover:bg-gray-500/20">
                                                <Undo2 className="w-4 h-4" />
                                            </IconBtn>
                                        )}
                                        {status === 'spam' ? (
                                            <IconBtn onClick={() => moderate(comment.id, 'not_spam')} disabled={isBusy} title="No es spam (vuelve a pendientes y desbloquea al remitente)" className="bg-sky-500/10 text-sky-400 hover:bg-sky-500/20">
                                                <ShieldCheck className="w-4 h-4" />
                                            </IconBtn>
                                        ) : (
                                            <IconBtn onClick={() => moderate(comment.id, 'spam')} disabled={isBusy} title="Marcar como spam" className="bg-orange-500/10 text-orange-400 hover:bg-orange-500/20">
                                                <ShieldAlert className="w-4 h-4" />
                                            </IconBtn>
                                        )}
                                        {comment.ip_hash && (
                                            <IconBtn
                                                onClick={() => { if (confirm('¿Bloquear a este remitente? Sus comentarios pendientes pasarán a spam y los próximos se descartarán.')) moderate(comment.id, 'block') }}
                                                disabled={isBusy}
                                                title="Bloquear remitente"
                                                className="bg-red-500/10 text-red-400 hover:bg-red-500/20"
                                            >
                                                <Ban className="w-4 h-4" />
                                            </IconBtn>
                                        )}
                                        <IconBtn onClick={() => remove(comment.id)} disabled={isBusy} title="Eliminar" className="bg-red-500/10 text-red-400 hover:bg-red-500/20">
                                            <Trash2 className="w-4 h-4" />
                                        </IconBtn>
                                    </div>
                                </div>
                            </div>
                        )
                    })}
                </div>
            )}
        </div>
    )
}

function titleOf(c: CommentListItem) {
    return c.article?.translations?.find(t => t.language_code === 'es')?.title
        ?? c.article?.translations?.[0]?.title
        ?? c.article?.slug ?? 'Artículo'
}

function IconBtn({ onClick, disabled, title, className, children }: {
    onClick: () => void; disabled?: boolean; title: string; className: string; children: React.ReactNode
}) {
    return (
        <button onClick={onClick} disabled={disabled} title={title} aria-label={title} className={`p-2 rounded-lg transition-colors disabled:opacity-50 ${className}`}>
            {children}
        </button>
    )
}
