import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'

/**
 * Almacenamiento de archivos en Cloudflare R2 (API compatible con S3).
 *
 * Variables de entorno requeridas:
 *   R2_ACCOUNT_ID         ID de la cuenta de Cloudflare
 *   R2_ACCESS_KEY_ID      Token de API de R2 con permiso "Object Read & Write"
 *   R2_SECRET_ACCESS_KEY
 *   R2_BUCKET             Nombre del bucket
 *   R2_PUBLIC_URL         URL pública del bucket (dominio propio o https://pub-xxxx.r2.dev), sin "/" final
 */

let client: S3Client | null = null

/** Error de configuración (variables de entorno faltantes): no contiene secretos, se puede mostrar al editor. */
export class R2ConfigError extends Error {}

function env(name: string): string {
    const value = process.env[name]
    if (!value) throw new R2ConfigError(`Falta la variable de entorno ${name} en el servidor`)
    return value
}

/**
 * Acepta el ID de cuenta solo (32 caracteres hex) o la URL del endpoint S3 que muestra Cloudflare
 * (https://<id>.r2.cloudflarestorage.com, con o sin el bucket al final), y devuelve el ID.
 */
function accountId(): string {
    const raw = env('R2_ACCOUNT_ID').trim()
    const id = raw.replace(/^https?:\/\//i, '').split(/[./]/)[0].toLowerCase()
    if (!/^[0-9a-f]{32}$/.test(id)) {
        throw new R2ConfigError('R2_ACCOUNT_ID no es válido: debe ser el Account ID de Cloudflare (32 caracteres hexadecimales)')
    }
    return id
}

function publicUrl(): string {
    const url = env('R2_PUBLIC_URL').trim().replace(/\/+$/, '')
    if (!/^https?:\/\/[^/]+/i.test(url)) {
        throw new R2ConfigError('R2_PUBLIC_URL no es válida: debe empezar con https:// (ej. https://pub-xxxx.r2.dev)')
    }
    return url
}

function getClient(): S3Client {
    if (!client) {
        client = new S3Client({
            region: 'auto',
            endpoint: `https://${accountId()}.r2.cloudflarestorage.com`,
            credentials: {
                accessKeyId: env('R2_ACCESS_KEY_ID'),
                secretAccessKey: env('R2_SECRET_ACCESS_KEY'),
            },
        })
    }
    return client
}

/** Sube un objeto inmutable (nombre único) y devuelve su URL pública. */
export async function putPublicObject(key: string, body: Buffer, contentType: string): Promise<string> {
    const base = publicUrl() // se valida antes de subir, para no dejar archivos huérfanos en el bucket
    await getClient().send(new PutObjectCommand({
        Bucket: env('R2_BUCKET').trim(),
        Key: key,
        Body: body,
        ContentType: contentType,
        // El nombre lleva un UUID y nunca se sobrescribe: caché de un año en navegador y CDN
        CacheControl: 'public, max-age=31536000, immutable',
    }))
    return `${base}/${key}`
}
