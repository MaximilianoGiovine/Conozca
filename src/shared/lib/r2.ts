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

function getClient(): S3Client {
    if (!client) {
        client = new S3Client({
            region: 'auto',
            endpoint: `https://${env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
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
    await getClient().send(new PutObjectCommand({
        Bucket: env('R2_BUCKET'),
        Key: key,
        Body: body,
        ContentType: contentType,
        // El nombre lleva un UUID y nunca se sobrescribe: caché de un año en navegador y CDN
        CacheControl: 'public, max-age=31536000, immutable',
    }))
    return `${env('R2_PUBLIC_URL').replace(/\/+$/, '')}/${key}`
}
