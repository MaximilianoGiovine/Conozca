// Sirve imágenes subidas desde el disco.
// En producción nginx atiende /uploads/ directamente desde el volumen y esta ruta no se usa;
// queda como respaldo (desarrollo local o acceso directo al contenedor del frontend).
import { NextRequest, NextResponse } from 'next/server'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { resolveUploadPath, UPLOAD_CONTENT_TYPES } from '@/shared/lib/uploads'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const { path: segments } = await params
    const full = resolveUploadPath(segments.join('/'))
    const contentType = full ? UPLOAD_CONTENT_TYPES[path.extname(full).toLowerCase()] : undefined
    if (!full || !contentType) return new NextResponse(null, { status: 404 })

    try {
        const data = await readFile(full)
        return new NextResponse(new Uint8Array(data), {
            headers: {
                'Content-Type': contentType,
                'Content-Length': String(data.length),
                'Cache-Control': 'public, max-age=31536000, immutable',
                'X-Content-Type-Options': 'nosniff',
            },
        })
    } catch {
        return new NextResponse(null, { status: 404 })
    }
}
