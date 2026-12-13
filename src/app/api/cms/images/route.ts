// Subida de imágenes para el contenido de los artículos.
// El navegador ya las envía comprimidas (WebP/JPEG); acá solo se valida y se guarda en disco.
import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createClient } from '@/lib/supabase/server'
import { UPLOADS_DIR, UPLOADS_PUBLIC_PATH } from '@/shared/lib/uploads'

const MAX_VARIANT_BYTES = 2 * 1024 * 1024
const MAX_DIMENSION = 4000

type Kind = 'webp' | 'jpg'

function detectKind(buf: Buffer): Kind | null {
    if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
    return null
}

function parseDimension(value: FormDataEntryValue | null): number | null {
    const n = Number(value)
    return Number.isInteger(n) && n > 0 && n <= MAX_DIMENSION ? n : null
}

async function readVariant(form: FormData, field: string, widthField: string, heightField: string) {
    const file = form.get(field)
    if (!(file instanceof File)) return null
    if (file.size === 0 || file.size > MAX_VARIANT_BYTES) throw new Error('Imagen demasiado grande (máx. 2 MB ya comprimida)')
    const buf = Buffer.from(await file.arrayBuffer())
    const kind = detectKind(buf)
    if (!kind) throw new Error('Formato no permitido: solo WebP o JPEG')
    const width = parseDimension(form.get(widthField))
    const height = parseDimension(form.get(heightField))
    if (!width || !height) throw new Error('Dimensiones de imagen inválidas')
    return { buf, kind, width, height }
}

export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

        const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).single()
        if (!roleData || !['superadmin', 'admin', 'editor'].includes(roleData.role)) {
            return NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 })
        }

        const form = await request.formData()
        let large, small
        try {
            large = await readVariant(form, 'large', 'large_width', 'large_height')
            small = await readVariant(form, 'small', 'small_width', 'small_height')
        } catch (e: any) {
            return NextResponse.json({ error: e.message }, { status: 400 })
        }
        if (!large) return NextResponse.json({ error: 'No se envió ninguna imagen' }, { status: 400 })

        const now = new Date()
        const relDir = path.posix.join('articulos', String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'))
        const absDir = path.join(UPLOADS_DIR, relDir)
        await mkdir(absDir, { recursive: true })

        const id = randomUUID()
        const save = async (v: NonNullable<typeof large>) => {
            const name = `${id}-${v.width}.${v.kind}`
            await writeFile(path.join(absDir, name), v.buf, { flag: 'wx' })
            return `${UPLOADS_PUBLIC_PATH}/${relDir}/${name}`
        }

        const src = await save(large)
        const srcset = small ? `${await save(small)} ${small.width}w, ${src} ${large.width}w` : null

        return NextResponse.json({ src, srcset, width: large.width, height: large.height }, { status: 201 })
    } catch (e: any) {
        console.error('[/api/cms/images]', e)
        return NextResponse.json({ error: 'No se pudo guardar la imagen' }, { status: 500 })
    }
}
