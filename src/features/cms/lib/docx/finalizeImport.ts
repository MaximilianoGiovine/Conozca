'use client'
/**
 * Termina en el navegador la importación de un Word:
 *  - resuelve los marcadores que dejó docxPreprocess (alineación, formato de celdas, esquemas, gráficos),
 *  - dibuja cada esquema y lo sube como imagen,
 *  - comprime y sube a R2 las imágenes que mammoth dejó embebidas como data URI.
 */
import { MARK_RE, type DrawingModel } from './drawingModel'
import { renderDrawing } from './renderDrawing'
import { uploadArticleImage, IMAGE_SIZES, type UploadedImage } from '../uploadArticleImage'

export interface FinalizeProgress { done: number; total: number }

const BLOCK_SELECTOR = 'p,h1,h2,h3,h4,h5,h6,li,blockquote'

function isDark(hex: string) {
    const n = parseInt(hex, 16)
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
    return r * 0.299 + g * 0.587 + b * 0.114 < 140
}

function applyCellFormat(cell: HTMLTableCellElement, payload: string) {
    const opts = Object.fromEntries(payload.split(';').map(p => p.split('=') as [string, string]))
    const hex = /^[0-9A-Fa-f]{6}$/
    if (opts.bg && hex.test(opts.bg)) cell.style.backgroundColor = `#${opts.bg}`
    if (opts.fg && hex.test(opts.fg)) cell.style.color = `#${opts.fg}`
    else if (opts.bg && hex.test(opts.bg) && isDark(opts.bg)) cell.style.color = '#FFFFFF'
    if (opts.va === 'middle' || opts.va === 'bottom') cell.style.verticalAlign = opts.va
    if (opts.b === '1') {
        for (const p of Array.from(cell.querySelectorAll('p'))) {
            if (p.textContent?.trim() && !(p.children.length === 1 && p.firstElementChild?.tagName === 'STRONG' && p.firstElementChild.textContent === p.textContent)) {
                const strong = p.ownerDocument.createElement('strong')
                while (p.firstChild) strong.appendChild(p.firstChild)
                p.appendChild(strong)
            }
        }
    }
}

function dataUrlToFile(dataUrl: string, name: string): File | null {
    const m = /^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(dataUrl)
    if (!m) return null
    const mime = m[1]
    const bytes = m[2] ? Uint8Array.from(atob(m[3]), c => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[3]))
    return new File([bytes], name, { type: mime })
}

function setImageAttrs(img: HTMLImageElement, data: UploadedImage) {
    img.setAttribute('src', data.src)
    if (data.srcset) {
        img.setAttribute('srcset', data.srcset)
        img.setAttribute('sizes', IMAGE_SIZES)
    }
    img.setAttribute('width', String(data.width))
    img.setAttribute('height', String(data.height))
    img.setAttribute('loading', 'lazy')
    img.setAttribute('decoding', 'async')
}

async function runLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
    let i = 0
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (i < items.length) await fn(items[i++])
    })
    await Promise.all(workers)
}

export async function finalizeImportedHtml(
    html: string,
    drawings: DrawingModel[],
    onProgress?: (p: FinalizeProgress) => void,
): Promise<{ html: string; warnings: string[] }> {
    const warnings: string[] = []
    const doc = new DOMParser().parseFromString(`<!DOCTYPE html><html><body>${html}</body></html>`, 'text/html')
    const body = doc.body
    const pendingDrawings: Array<{ img: HTMLImageElement; model: DrawingModel }> = []

    // 1. Marcadores
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
    const textNodes: Text[] = []
    while (walker.nextNode()) {
        const n = walker.currentNode as Text
        if (n.data.includes('⟦')) textNodes.push(n)
    }
    for (const node of textNodes) {
        const parent = node.parentElement
        const matches = Array.from(node.data.matchAll(MARK_RE))
        let rest = node.data
        const after: Node[] = []
        for (const m of matches) {
            const [full, letter, payload] = m
            rest = rest.replace(full, '')
            if (letter === 'A') {
                const block = parent?.closest(BLOCK_SELECTOR) as HTMLElement | null
                if (block && (payload === 'center' || payload === 'right')) block.style.textAlign = payload
            } else if (letter === 'C') {
                const cell = parent?.closest('td,th') as HTMLTableCellElement | null
                if (cell) applyCellFormat(cell, payload)
            } else if (letter === 'D') {
                const model = drawings.find(d => String(d.id) === payload)
                if (model) {
                    const img = doc.createElement('img')
                    img.setAttribute('alt', model.title || `Esquema ${model.id + 1}`)
                    pendingDrawings.push({ img, model })
                    after.push(img)
                }
            } else if (letter === 'W') {
                const em = doc.createElement('em')
                em.textContent = '[Gráfico de Word no importado: insertalo como imagen]'
                after.push(em)
            }
        }
        node.data = rest
        for (const n of after.reverse()) node.parentNode?.insertBefore(n, node.nextSibling)
        if (!node.data) node.remove()
    }
    // Los esquemas ocupan su propio párrafo centrado
    for (const { img } of pendingDrawings) {
        const p = img.closest('p') as HTMLElement | null
        if (p && p.textContent?.trim() === '') p.style.textAlign = 'center'
    }

    // 2. Imágenes embebidas (data URI)
    const embedded = Array.from(body.querySelectorAll('img')).filter(img => img.getAttribute('src')?.startsWith('data:'))
    const total = embedded.length + pendingDrawings.length
    let done = 0
    const tick = () => onProgress?.({ done: ++done, total })
    onProgress?.({ done: 0, total })

    let unsupported = 0, failed = 0
    let lastError = ''
    await runLimited(embedded, 3, async (img) => {
        const src = img.getAttribute('src')!
        const mime = /^data:([^;,]+)/.exec(src)?.[1] ?? ''
        try {
            if (!/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(mime)) {
                unsupported++
                img.remove()
                return
            }
            const file = dataUrlToFile(src, `imagen.${mime.split('/')[1]}`)
            if (!file) throw new Error('Imagen dañada')
            const { data } = await uploadArticleImage(file)
            setImageAttrs(img, data)
        } catch (e: any) {
            failed++
            lastError = e?.message ?? ''
            img.remove()
        } finally {
            tick()
        }
    })

    // 3. Esquemas
    await runLimited(pendingDrawings, 2, async ({ img, model }) => {
        try {
            const file = await renderDrawing(model)
            const { data } = await uploadArticleImage(file)
            setImageAttrs(img, data)
            // El esquema se dibuja al doble de resolución: se muestra al tamaño que tenía en Word
            const displayW = Math.min(data.width, Math.round(model.width + 12))
            img.setAttribute('width', String(displayW))
            img.setAttribute('height', String(Math.round((displayW * data.height) / data.width)))
        } catch (e: any) {
            failed++
            lastError = e?.message ?? ''
            img.remove()
        } finally {
            tick()
        }
    })

    if (unsupported) warnings.push(`${unsupported} imagen(es) están en un formato que los navegadores no muestran (EMF/WMF/TIFF): se omitieron. En Word, guardalas como PNG o JPG y volvé a insertarlas.`)
    if (failed) warnings.push(`${failed} imagen(es) o esquema(s) no se pudieron subir${lastError ? `: ${lastError}` : ''}.`)

    // Párrafos que quedaron vacíos tras quitar marcadores (fuera de tablas)
    for (const p of Array.from(body.querySelectorAll('p'))) {
        if (!p.textContent?.trim() && !p.querySelector('img') && !p.closest('td,th')) p.remove()
    }

    return { html: body.innerHTML, warnings }
}
