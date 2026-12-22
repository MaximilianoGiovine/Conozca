import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { NextRequest } from 'next/server'

/**
 * Secreto del servidor para los hashes de IP/visitante y la firma de formularios.
 * Configurar COMMENTS_SECRET (cualquier cadena larga y aleatoria) en producción.
 */
function secret(): string {
    return process.env.COMMENTS_SECRET
        || process.env.SUPABASE_JWT_SECRET
        || process.env.SUPABASE_SERVICE_ROLE_KEY
        || 'conozca-dev-secret-change-me'
}

/**
 * IP del cliente, para los límites antispam y el bloqueo de remitentes.
 *
 * Solo se usan encabezados que el lector NO puede falsificar:
 *  - X-Real-IP: lo pone nginx con la IP real de la conexión (reemplaza cualquier valor
 *    que mande el navegador).
 *  - El ÚLTIMO valor de X-Forwarded-For: el que agregó el proxy más cercano. El primero
 *    lo puede inventar cualquiera, y con eso esquivaría los límites por IP.
 *  - CF-Connecting-IP solo si el sitio está detrás de Cloudflare (TRUST_CLOUDFLARE=true);
 *    si no, cualquiera podría mandarlo.
 */
export function getClientIp(request: NextRequest): string {
    if (process.env.TRUST_CLOUDFLARE === 'true') {
        const cf = request.headers.get('cf-connecting-ip')
        if (cf) return cf.trim()
    }
    const real = request.headers.get('x-real-ip')
    if (real) return real.trim()
    const forwarded = request.headers.get('x-forwarded-for')
    if (forwarded) return forwarded.split(',').map(s => s.trim()).filter(Boolean).pop() ?? 'unknown'
    return 'unknown'
}

/** Hash irreversible con sal del servidor (no se guardan IPs en claro). */
export function hashWithSecret(value: string, scope: string): string {
    return createHash('sha256').update(`${scope}:${secret()}:${value}`).digest('hex')
}

/**
 * Rechaza envíos desde otros sitios: si el navegador manda Origin, su dominio debe ser
 * el del sitio. Se compara el nombre de host sin puerto, porque nginx reenvía
 * `Host: $host` sin el puerto (p. ej. al entrar por :8080) y eso no es otro sitio.
 */
export function isSameOrigin(request: NextRequest): boolean {
    const origin = request.headers.get('origin')
    if (!origin) return true
    let originHost: string
    try {
        originHost = new URL(origin).hostname.toLowerCase()
    } catch {
        return false
    }
    const hostname = (value: string | null) => value?.split(',')[0].trim().replace(/:\d+$/, '').toLowerCase()
    return [request.headers.get('x-forwarded-host'), request.headers.get('host')]
        .some(h => hostname(h) === originHost)
}

/** Token firmado con la hora en que se mostró el formulario (detecta bots que envían al instante). */
export function createFormToken(scope: string, now = Date.now()): string {
    const ts = String(now)
    const sig = createHmac('sha256', secret()).update(`${scope}:${ts}`).digest('hex').slice(0, 32)
    return `${ts}.${sig}`
}

/** Devuelve los milisegundos desde que se emitió el token, o null si es inválido. */
export function verifyFormToken(token: unknown, scope: string, now = Date.now()): number | null {
    if (typeof token !== 'string') return null
    const [ts, sig] = token.split('.')
    if (!ts || !sig || !/^\d{10,16}$/.test(ts)) return null
    const expected = createHmac('sha256', secret()).update(`${scope}:${ts}`).digest('hex').slice(0, 32)
    const a = Buffer.from(sig), b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const age = now - Number(ts)
    return age >= 0 ? age : null
}

// ─── Límite de ráfagas en memoria ─────────────────────────────────
// Primera barrera, antes de consultar la base: corta inundaciones desde una misma IP.
// (Por proceso; los límites persistentes por IP se controlan además en la base de datos.)
const buckets = new Map<string, number[]>()
let lastSweep = Date.now()

export function burstLimited(key: string, max: number, windowMs: number, now = Date.now()): boolean {
    if (now - lastSweep > 60_000) {
        for (const [k, times] of buckets) if (!times.length || now - times[times.length - 1] > windowMs * 2) buckets.delete(k)
        lastSweep = now
    }
    const times = (buckets.get(key) ?? []).filter(t => now - t < windowMs)
    if (times.length >= max) {
        buckets.set(key, times)
        return true
    }
    times.push(now)
    buckets.set(key, times)
    return false
}
