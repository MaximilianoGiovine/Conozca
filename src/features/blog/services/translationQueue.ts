// Cola de traducciones para el worker local (scripts/translation-worker).
//
// Lo pendiente se deduce de la base (artículos publicados sin versión en un idioma),
// así que acá solo se guarda en memoria lo pasajero: qué pidieron los lectores, qué
// está traduciendo el worker y cuándo se lo vio. Si el servidor se reinicia no se
// pierde trabajo.

const ONLINE_MS = 2 * 60 * 1000
const LEASE_MS = 5 * 60 * 1000
const FAILURE_COOLDOWN_MS = 6 * 60 * 60 * 1000

interface QueueState {
    lastSeen: number
    /** Pedidos de lectores, en orden de llegada. */
    requested: Set<string>
    /** Traducciones en curso → vencimiento. */
    leases: Map<string, number>
    failures: Map<string, number>
}

// En globalThis: cada ruta de Next puede tener su propia copia de este módulo.
const store = globalThis as typeof globalThis & { __translationQueue?: QueueState }
const state = (store.__translationQueue ??= {
    lastSeen: 0,
    requested: new Set(),
    leases: new Map(),
    failures: new Map(),
})

const keyOf = (articleId: string, locale: string) => `${articleId}:${locale}`

export function isWorkerConfigured(): boolean {
    return (process.env.TRANSLATION_WORKER_TOKEN ?? '').length >= 32
}

/** ¿Este pedido va al worker? Si hay DeepL, cubre cuando el worker está apagado o falló. */
export function shouldUseWorker(articleId: string, locale: string): boolean {
    if (!isWorkerConfigured()) return false
    if (!process.env.DEEPL_API_KEY) return true
    return Date.now() - state.lastSeen < ONLINE_MS && !workerRecentlyFailed(articleId, locale)
}

export function workerRecentlyFailed(articleId: string, locale: string): boolean {
    const at = state.failures.get(keyOf(articleId, locale))
    return at !== undefined && Date.now() - at < FAILURE_COOLDOWN_MS
}

export function requestFromWorker(articleId: string, locale: string) {
    state.requested.add(keyOf(articleId, locale))
}

export function requestedKeys(): string[] {
    return [...state.requested]
}

export function markWorkerSeen() {
    state.lastSeen = Date.now()
}

/** Disponible: nadie la está traduciendo ni falló hace poco. */
export function isClaimable(articleId: string, locale: string): boolean {
    return (state.leases.get(keyOf(articleId, locale)) ?? 0) < Date.now()
        && !workerRecentlyFailed(articleId, locale)
}

export function holdLease(articleId: string, locale: string) {
    state.leases.set(keyOf(articleId, locale), Date.now() + LEASE_MS)
}

/** La traducción se guardó, ya no hace falta o falló: sale de la cola. */
export function settle(articleId: string, locale: string, failed = false) {
    const key = keyOf(articleId, locale)
    state.leases.delete(key)
    state.requested.delete(key)
    if (failed) state.failures.set(key, Date.now())
    else state.failures.delete(key)
}

/** Libera el trabajo sin darlo por hecho (p. ej. cambió el original). */
export function releaseLease(articleId: string, locale: string) {
    state.leases.delete(keyOf(articleId, locale))
}
