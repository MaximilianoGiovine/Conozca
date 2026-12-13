'use client'

/**
 * Compresión de imágenes en el navegador antes de subirlas.
 *
 * - Redimensiona a un ancho máximo (el artículo se muestra a ~900px, 1600px cubre pantallas retina).
 * - Genera además una variante chica (800px) para celulares, usada vía srcset.
 * - Codifica en WebP (o JPEG si el navegador no soporta WebP) bajando la calidad
 *   hasta entrar en un presupuesto de peso por variante.
 * - Al redibujar en canvas se descartan los metadatos EXIF (GPS, cámara, etc.).
 */

export interface CompressedVariant {
    blob: Blob
    width: number
    height: number
}

export interface CompressedImage {
    large: CompressedVariant
    small: CompressedVariant | null
    mime: 'image/webp' | 'image/jpeg'
}

const LARGE_WIDTH = 1600
const SMALL_WIDTH = 800
const LARGE_BUDGET = 300 * 1024
const SMALL_BUDGET = 110 * 1024
const QUALITIES = [0.82, 0.74, 0.66, 0.58, 0.5]
export const MAX_INPUT_BYTES = 25 * 1024 * 1024

type Source = ImageBitmap | HTMLImageElement

async function decode(file: File): Promise<Source> {
    if (typeof createImageBitmap === 'function') {
        try {
            return await createImageBitmap(file, { imageOrientation: 'from-image' })
        } catch {
            // Algunos navegadores no aceptan opciones o el formato: probamos con <img>
        }
    }
    const url = URL.createObjectURL(file)
    try {
        const img = new window.Image()
        img.decoding = 'async'
        img.src = url
        await img.decode()
        return img
    } finally {
        URL.revokeObjectURL(url)
    }
}

function sourceSize(src: Source) {
    return src instanceof HTMLImageElement
        ? { w: src.naturalWidth, h: src.naturalHeight }
        : { w: src.width, h: src.height }
}

/** Reduce a la mitad en pasos sucesivos para evitar el aliasing de un único downscale grande. */
function resize(src: Source, targetW: number, targetH: number, opaque: boolean): HTMLCanvasElement {
    let { w, h } = sourceSize(src)
    let current: CanvasImageSource = src

    while (w / 2 >= targetW) {
        const nw = Math.round(w / 2)
        const nh = Math.round(h / 2)
        const step = document.createElement('canvas')
        step.width = nw
        step.height = nh
        const sctx = step.getContext('2d')!
        sctx.imageSmoothingQuality = 'high'
        sctx.drawImage(current, 0, 0, nw, nh)
        current = step
        w = nw
        h = nh
    }

    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')!
    if (opaque) {
        // JPEG no tiene transparencia: fondo blanco en lugar de negro
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, targetW, targetH)
    }
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(current, 0, 0, targetW, targetH)
    return canvas
}

function toBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo codificar la imagen'))), mime, quality)
    })
}

async function encodeWithinBudget(canvas: HTMLCanvasElement, mime: string, budget: number): Promise<Blob> {
    let blob: Blob | null = null
    for (const q of QUALITIES) {
        blob = await toBlob(canvas, mime, q)
        if (blob.size <= budget) break
    }
    return blob!
}

let webpSupport: Promise<boolean> | null = null
function supportsWebp(): Promise<boolean> {
    if (!webpSupport) {
        const c = document.createElement('canvas')
        c.width = c.height = 1
        webpSupport = toBlob(c, 'image/webp', 0.8).then(b => b.type === 'image/webp').catch(() => false)
    }
    return webpSupport
}

async function makeVariant(src: Source, maxW: number, mime: 'image/webp' | 'image/jpeg', budget: number): Promise<CompressedVariant> {
    const { w, h } = sourceSize(src)
    const width = Math.min(w, maxW)
    const height = Math.max(1, Math.round((h * width) / w))
    const canvas = resize(src, width, height, mime === 'image/jpeg')
    const blob = await encodeWithinBudget(canvas, mime, budget)
    return { blob, width, height }
}

export async function compressImage(file: File): Promise<CompressedImage> {
    if (!file.type.startsWith('image/')) throw new Error('El archivo no es una imagen')
    if (file.size > MAX_INPUT_BYTES) throw new Error('La imagen supera los 25 MB')

    let src: Source
    try {
        src = await decode(file)
    } catch {
        throw new Error('Formato de imagen no soportado por este navegador (probá con JPG, PNG o WebP)')
    }

    try {
        const { w } = sourceSize(src)
        if (!w) throw new Error('Imagen vacía o dañada')

        const mime = (await supportsWebp()) ? 'image/webp' : 'image/jpeg'
        const large = await makeVariant(src, LARGE_WIDTH, mime, LARGE_BUDGET)
        const small = w > SMALL_WIDTH * 1.25 ? await makeVariant(src, SMALL_WIDTH, mime, SMALL_BUDGET) : null
        return { large, small, mime }
    } finally {
        if ('close' in src) src.close()
    }
}
