// Proxy de imágenes para el PDF de los artículos.
// El PDF se arma en el navegador y necesita leer los bytes de cada imagen; si el bucket de R2
// no tiene CORS configurado, el navegador no puede hacerlo directo. Este endpoint solo sirve
// imágenes del bucket público propio (R2_PUBLIC_URL), nunca de otros dominios.
import { NextRequest, NextResponse } from 'next/server'

const MAX_BYTES = 15 * 1024 * 1024
const TIMEOUT_MS = 10_000

function allowedPrefix(): string | null {
    const raw = process.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, '')
    if (!raw || !/^https:\/\/[^/]+/i.test(raw)) return null
    return `${raw}/`
}

export async function GET(request: NextRequest) {
    const url = request.nextUrl.searchParams.get('url') ?? ''
    const prefix = allowedPrefix()
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return NextResponse.json({ error: 'URL inválida' }, { status: 400 })
    }
    // Se compara la URL normalizada: evita trucos con "..", credenciales o puertos
    if (!prefix || parsed.username || parsed.password || !parsed.href.startsWith(prefix) || parsed.href.includes('/../')) {
        return NextResponse.json({ error: 'Origen no permitido' }, { status: 403 })
    }

    try {
        const res = await fetch(parsed.href, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
        const type = res.headers.get('content-type') ?? ''
        if (!res.ok || !type.startsWith('image/') || type.includes('svg')) {
            return NextResponse.json({ error: 'Imagen no disponible' }, { status: 404 })
        }
        const length = Number(res.headers.get('content-length') ?? 0)
        if (length > MAX_BYTES) return NextResponse.json({ error: 'Imagen demasiado grande' }, { status: 413 })
        const body = await res.arrayBuffer()
        if (body.byteLength > MAX_BYTES) return NextResponse.json({ error: 'Imagen demasiado grande' }, { status: 413 })
        return new NextResponse(body, {
            headers: {
                'Content-Type': type,
                'Cache-Control': 'public, max-age=86400, s-maxage=31536000, immutable',
                'X-Content-Type-Options': 'nosniff',
            },
        })
    } catch {
        return NextResponse.json({ error: 'No se pudo obtener la imagen' }, { status: 502 })
    }
}
