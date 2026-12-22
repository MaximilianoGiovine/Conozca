import { NextRequest, NextResponse } from 'next/server'
import mammoth from 'mammoth'
import { createClient } from '@/lib/supabase/server'
import { preprocessDocx } from '@/features/cms/lib/docx/docxPreprocess'
import { MARK_RE } from '@/features/cms/lib/docx/drawingModel'
import type { DrawingModel } from '@/features/cms/lib/docx/drawingModel'

export const runtime = 'nodejs'

const MAX_FILE_BYTES = 40 * 1024 * 1024

function stripMarkers(text: string) {
    return text.replace(MARK_RE, '')
}

export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
        if (!roleData || !['superadmin', 'admin', 'editor'].includes(roleData.role)) {
            return NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 })
        }

        const formData = await request.formData()
        const file = formData.get('file') as File | null

        if (!file) {
            return NextResponse.json({ error: 'No file provided' }, { status: 400 })
        }
        if (file.size > MAX_FILE_BYTES) {
            return NextResponse.json({ error: 'El archivo supera los 40 MB' }, { status: 400 })
        }

        const filename = file.name.toLowerCase()
        const bytes = await file.arrayBuffer()
        const buffer = Buffer.from(bytes)

        let html = ''
        let drawings: DrawingModel[] = []
        const warnings: string[] = []

        if (filename.endsWith('.docx')) {
            // Tablas, esquemas (SmartArt/formas) y alineación: ver docxPreprocess.ts
            let source: Buffer = buffer
            try {
                const pre = await preprocessDocx(buffer)
                source = pre.buffer
                drawings = pre.drawings
                warnings.push(...pre.warnings)
            } catch (e) {
                console.error('[/api/cms/parse-doc] preprocess', e)
                warnings.push('No se pudieron leer los esquemas ni el formato de las tablas: se importó solo el contenido.')
            }
            // Las imágenes quedan como data URI: el navegador las comprime y las sube a R2
            const result = await mammoth.convertToHtml({ buffer: source })
            html = result.value
        } else if (filename.endsWith('.doc')) {
            return NextResponse.json({
                error: 'El formato .doc (Word 97-2003) no se puede importar. Abrilo en Word y guardalo como .docx.',
            }, { status: 400 })
        } else if (filename.endsWith('.txt')) {
            // Plain text — wrap in paragraphs
            const plainText = buffer.toString('utf-8')
            html = plainText
                .split('\n\n')
                .filter(p => p.trim())
                .map(p => `<p>${p.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br/>')}</p>`)
                .join('')
        } else if (filename.endsWith('.pdf')) {
            return NextResponse.json({
                error: 'PDF parsing is not supported server-side. Please convert to .docx or .txt first.',
            }, { status: 400 })
        } else {
            return NextResponse.json({ error: 'Unsupported file format. Use .docx or .txt' }, { status: 400 })
        }

        // Título: primer encabezado del documento
        const titleMatch = html.match(/<h[1-3][^>]*>(.*?)<\/h[1-3]>/i)
        const plainText = stripMarkers(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
        const title = titleMatch
            ? stripMarkers(titleMatch[1].replace(/<[^>]*>/g, '')).trim()
            : plainText.substring(0, 100).trim()

        // Remove title from body if found
        const body = titleMatch ? html.replace(titleMatch[0], '').trim() : html

        const bodyText = stripMarkers(body.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
        const excerpt = bodyText.substring(0, 200).trim()

        return NextResponse.json({ title, html: body, excerpt, drawings, warnings })
    } catch (error: any) {
        console.error('[/api/cms/parse-doc]', error)
        return NextResponse.json({ error: error.message ?? 'Parse failed' }, { status: 500 })
    }
}
