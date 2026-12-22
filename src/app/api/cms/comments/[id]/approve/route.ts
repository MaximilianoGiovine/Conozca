import { NextRequest, NextResponse } from 'next/server'
import { cmsService } from '@/features/cms/services/cmsService'
import { requireCmsRole } from '@/features/cms/services/cmsAuth'

type Params = { params: Promise<{ id: string }> }

export async function POST(_: NextRequest, { params }: Params) {
    const auth = await requireCmsRole()
    if (auth.error) return auth.error
    const { id } = await params
    try {
        await cmsService.moderateComment(id, 'approve')
        return NextResponse.json({ success: true })
    } catch (e: any) {
        return NextResponse.json({ error: e.message }, { status: 500 })
    }
}
