'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Share2, Link2, Mail, Check, Facebook, Linkedin } from 'lucide-react'

interface Props {
    url: string
    title: string
    /** "compact": solo ícono + texto corto, para la barra superior */
    variant?: 'default' | 'compact'
}

function WhatsAppIcon(props: React.SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
            <path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.75-.72 2-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35zM12.04 21.5h-.01a9.45 9.45 0 01-4.82-1.32l-.35-.2-3.58.94.96-3.49-.23-.36a9.43 9.43 0 01-1.45-5.04c0-5.22 4.25-9.47 9.48-9.47 2.53 0 4.9.99 6.7 2.78a9.4 9.4 0 012.77 6.7c0 5.22-4.25 9.46-9.47 9.46zm8.06-17.53A11.33 11.33 0 0012.04.63C5.76.63.65 5.74.65 12.02c0 2 .52 3.96 1.52 5.69L.55 23.6l6.04-1.58a11.36 11.36 0 005.44 1.38h.01c6.28 0 11.39-5.11 11.39-11.39 0-3.04-1.18-5.9-3.33-8.05z" />
        </svg>
    )
}
function XIcon(props: React.SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
            <path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.67l7.73-8.84L1.25 2.25h6.83l4.71 6.23 5.45-6.23zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64z" />
        </svg>
    )
}
function TelegramIcon(props: React.SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
            <path d="M9.78 15.27l-.4 5.6c.57 0 .82-.25 1.11-.54l2.67-2.55 5.53 4.05c1.01.56 1.73.27 2-.93l3.63-17.01c.32-1.5-.54-2.09-1.53-1.72L1.43 10.3c-1.46.57-1.44 1.38-.25 1.75l5.46 1.7L19.31 5.8c.6-.39 1.14-.18.69.21" />
        </svg>
    )
}

export function ShareButton({ url, title, variant = 'default' }: Props) {
    const t = useTranslations('Article')
    const [open, setOpen] = useState(false)
    const [copied, setCopied] = useState(false)
    const ref = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!open) return
        const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
        document.addEventListener('mousedown', onDoc)
        document.addEventListener('keydown', onKey)
        return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
    }, [open])

    const text = `${t('shareText')} ${title}`
    const enc = encodeURIComponent
    const links = [
        { key: 'whatsapp', label: 'WhatsApp', href: `https://wa.me/?text=${enc(`${text} ${url}`)}`, Icon: WhatsAppIcon, color: 'text-green-600' },
        { key: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`, Icon: Facebook, color: 'text-blue-600' },
        { key: 'x', label: 'X (Twitter)', href: `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`, Icon: XIcon, color: 'text-gray-900' },
        { key: 'telegram', label: 'Telegram', href: `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`, Icon: TelegramIcon, color: 'text-sky-500' },
        { key: 'linkedin', label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}`, Icon: Linkedin, color: 'text-blue-700' },
        { key: 'email', label: t('shareEmail'), href: `mailto:?subject=${enc(title)}&body=${enc(`${text}\n\n${url}`)}`, Icon: Mail, color: 'text-gray-600' },
    ]

    async function handleClick() {
        // En celulares, el menú nativo de compartir del sistema
        const nav = typeof navigator !== 'undefined' ? navigator : null
        const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
        if (nav?.share && isTouch) {
            try {
                await nav.share({ title, text, url })
                return
            } catch (e: any) {
                if (e?.name === 'AbortError') return
            }
        }
        setOpen(v => !v)
    }

    async function copy() {
        try {
            await navigator.clipboard.writeText(url)
        } catch {
            const input = document.createElement('input')
            input.value = url
            document.body.appendChild(input)
            input.select()
            document.execCommand('copy')
            input.remove()
        }
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
    }

    return (
        <div className="relative" ref={ref}>
            <button
                type="button"
                onClick={handleClick}
                aria-haspopup="menu"
                aria-expanded={open}
                className={variant === 'compact'
                    ? 'inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2'
                    : 'inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:border-gray-300 hover:bg-gray-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2'}
            >
                <Share2 className="h-4 w-4" aria-hidden />
                <span className={variant === 'compact' ? 'hidden sm:inline' : ''}>{t('share')}</span>
            </button>

            {open && (
                <div
                    role="menu"
                    aria-label={t('shareTitle')}
                    className={`absolute z-50 mt-2 w-60 rounded-xl border border-gray-200 bg-white p-1.5 shadow-xl ${variant === 'compact' ? 'right-0' : 'left-0 sm:left-auto sm:right-0'}`}
                >
                    <p className="px-3 pt-1.5 pb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">{t('shareTitle')}</p>
                    {links.map(({ key, label, href, Icon, color }) => (
                        <a
                            key={key}
                            role="menuitem"
                            href={href}
                            target={key === 'email' ? undefined : '_blank'}
                            rel="noopener noreferrer"
                            onClick={() => setOpen(false)}
                            className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100"
                        >
                            <Icon className={`h-4 w-4 ${color}`} />
                            {label}
                        </a>
                    ))}
                    <button
                        type="button"
                        role="menuitem"
                        onClick={copy}
                        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100"
                    >
                        {copied ? <Check className="h-4 w-4 text-green-600" /> : <Link2 className="h-4 w-4 text-gray-600" />}
                        {copied ? t('linkCopied') : t('copyLink')}
                    </button>
                </div>
            )}
        </div>
    )
}
