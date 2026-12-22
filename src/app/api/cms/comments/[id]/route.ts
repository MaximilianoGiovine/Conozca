import { NextRequest, NextResponse } from 'next/server'
import { cmsService } from '@/features/cms/services/cmsService'
import { requireCmsRole } from '@/features/cms/services/cmsAuth'

type Params = { params: Promise<{ id: string }> }

const ACTIONS = ['approve', 'unapprove', 'spam', 'not_spam', 'block'] as const
type Action = typeof ACTIONS[number]

export async function PATCH(request: NextRequest, { params }: Params) {
    const auth = await requireCmsRole()
    if (auth.error) return auth.error
    const { id } = await params
    const body = await request.json().catch(() => ({}))
    const action = body?.action as Action
    if (!ACTIONS.includes(action)) return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })

    try {
        const result = await cmsService.moderateComment(id, action)
        return NextResponse.json({ success: true, ...result })
    } catch (e: any) {
        return NextResponse.json({ error: e.message }, { status: 500 })
    }
}

export async function DELETE(_: NextRequest, { params }: Params) {
    const auth = await requireCmsRole()
    if (auth.error) return auth.error
    const { id } = await params
    try {
        await cmsService.deleteComment(id)
        return NextResponse.json({ success: true })
    } catch (e: any) {
        return NextResponse.json({ error: e.message }, { status: 500 })
    }
}
