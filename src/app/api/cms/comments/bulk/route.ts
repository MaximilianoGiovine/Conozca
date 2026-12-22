import { NextRequest, NextResponse } from 'next/server'
import { cmsService } from '@/features/cms/services/cmsService'
import { requireCmsRole } from '@/features/cms/services/cmsAuth'

/** Acciones masivas de moderación: { action: 'delete_spam' } o { action: 'approve' | 'spam' | 'delete', ids: [...] } */
export async function POST(request: NextRequest) {
    const auth = await requireCmsRole()
    if (auth.error) return auth.error
    const body = await request.json().catch(() => ({}))
    const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === 'string').slice(0, 500) : []
    try {
        switch (body?.action) {
            case 'delete_spam':
                return NextResponse.json({ success: true, deleted: await cmsService.deleteAllSpam() })
            case 'approve':
            case 'spam':
            case 'delete':
                if (!ids.length) return NextResponse.json({ error: 'Sin comentarios seleccionados' }, { status: 400 })
                await cmsService.bulkModerate(ids, body.action)
                return NextResponse.json({ success: true })
            default:
                return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
        }
    } catch (e: any) {
        return NextResponse.json({ error: e.message }, { status: 500 })
    }
}
