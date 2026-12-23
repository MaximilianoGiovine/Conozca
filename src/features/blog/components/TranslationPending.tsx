'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'

const POLL_MS = 5000
// En cola del worker local puede tardar horas: se consulta con calma y sin prometer tiempos.
const QUEUED_POLL_MS = 60_000
// Un artículo muy largo puede tardar varios minutos en traducirse.
const GIVE_UP_MS = 10 * 60 * 1000

interface Props {
    articleId: string
    locale: string
    /** Ya se muestra una traducción (vieja) en este idioma: solo se está actualizando. */
    updating?: boolean
}

/**
 * Pide la traducción del artículo al idioma del lector y, cuando está lista,
 * recarga la página (servidor) para mostrarla. Mientras tanto se ve el original.
 */
export function TranslationPending({ articleId, locale, updating = false }: Props) {
    const t = useTranslations('Article')
    const router = useRouter()
    const [failed, setFailed] = useState(false)
    const [queued, setQueued] = useState(false)

    useEffect(() => {
        let cancelled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const startedAt = Date.now()

        const poll = async () => {
            let isQueued = false
            try {
                const res = await fetch(`/api/articles/${articleId}/translation`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ locale }),
                })
                const data = res.ok ? await res.json() : null
                if (cancelled) return
                if (data?.status === 'ready') {
                    router.refresh()
                    return
                }
                isQueued = data?.status === 'queued'
                if (data) setQueued(isQueued)
                if (data?.status === 'failed' || data?.status === 'unavailable' || (!res.ok && res.status !== 429)) {
                    setFailed(true)
                    return
                }
            } catch {
                // Error de red pasajero: se reintenta en el próximo ciclo.
            }
            if (cancelled) return
            if (!isQueued && Date.now() - startedAt > GIVE_UP_MS) {
                setFailed(true)
                return
            }
            timer = setTimeout(poll, isQueued ? QUEUED_POLL_MS : POLL_MS)
        }

        poll()
        return () => {
            cancelled = true
            clearTimeout(timer)
        }
    }, [articleId, locale, router])

    return (
        <div className="max-w-4xl mx-auto px-6 pt-3" role="status" aria-live="polite">
            {failed || queued ? (
                <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                    {t(failed ? 'translationFailed' : 'translationQueued')}
                </p>
            ) : (
                <p className="inline-flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {t(updating ? 'translationUpdating' : 'translating')}
                </p>
            )}
        </div>
    )
}
