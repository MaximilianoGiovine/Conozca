'use client'
import { compressImage } from './compressImage'

// El artículo se muestra con un ancho máximo de 896px (max-w-4xl)
export const IMAGE_SIZES = '(max-width: 896px) 100vw, 896px'

export interface UploadedImage {
    src: string
    srcset: string | null
    width: number
    height: number
}

/** Comprime la imagen en el navegador y la sube a R2 a través de /api/cms/images. */
export async function uploadArticleImage(file: File) {
    const { large, small, mime } = await compressImage(file)
    const ext = mime === 'image/webp' ? 'webp' : 'jpg'
    const form = new FormData()
    form.append('large', large.blob, `large.${ext}`)
    form.append('large_width', String(large.width))
    form.append('large_height', String(large.height))
    if (small) {
        form.append('small', small.blob, `small.${ext}`)
        form.append('small_width', String(small.width))
        form.append('small_height', String(small.height))
    }
    const res = await fetch('/api/cms/images', { method: 'POST', body: form })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error ?? 'Error al subir la imagen')
    return {
        data: data as UploadedImage,
        originalBytes: file.size,
        finalBytes: large.blob.size + (small?.blob.size ?? 0),
    }
}
