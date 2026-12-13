import path from 'node:path'

/** Carpeta en disco donde se guardan los archivos subidos (volumen Docker en producción). */
export const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), '.uploads'))

/** Prefijo público de URL. En producción nginx lo sirve directo desde el volumen. */
export const UPLOADS_PUBLIC_PATH = '/uploads'

export const UPLOAD_CONTENT_TYPES: Record<string, string> = {
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
}

/** Resuelve una ruta relativa dentro de UPLOADS_DIR, o null si intenta salir de ella. */
export function resolveUploadPath(relative: string): string | null {
    const full = path.resolve(UPLOADS_DIR, relative)
    return full.startsWith(UPLOADS_DIR + path.sep) ? full : null
}
