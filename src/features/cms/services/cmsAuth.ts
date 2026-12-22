import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/** Verifica sesión y rol; devuelve la respuesta de error si no corresponde. */
export async function requireCmsRole(roles: string[] = ['admin', 'superadmin']) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
    const { data } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    const role = (data?.role ?? '').toLowerCase()
    if (!roles.includes(role)) return { error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
    return { user, role }
}
