/**
 * Preprocesa un .docx antes de pasarlo a mammoth, para que la importación respete
 * lo que mammoth no entiende por sí solo:
 *
 *  - Esquemas (SmartArt, formas y grupos de formas, lienzos de dibujo): se extraen a un
 *    DrawingModel y en su lugar queda un marcador ⟦D:n⟧. El navegador los dibuja y los
 *    sube como imágenes.
 *  - Tablas: el sombreado de cada celda (propio o heredado del estilo de tabla de Word,
 *    con fila de encabezado, bandas, etc.), el color y la negrita del texto, y la
 *    alineación vertical viajan en un marcador ⟦C:...⟧ al inicio de la celda.
 *  - Alineación centrada o derecha de los párrafos: marcador ⟦A:center|right⟧.
 *  - Gráficos de Word (que no traen imagen): marcador ⟦W:chart⟧ para avisar al editor.
 *
 * Los marcadores son texto común dentro del documento, así que mammoth los deja en el HTML
 * exactamente en la celda o párrafo donde van; el importador los resuelve con el DOM.
 */
import JSZip from 'jszip'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import type { Element as XElement, Document as XDocument, Node as XNode } from '@xmldom/xmldom'
import type {
    CustomPath, DrawingElement, DrawingModel, DrawingParagraph, DrawingRun, DrawingShape, DrawingText, PathCommand,
} from './drawingModel'
import { MARK_CLOSE, MARK_OPEN } from './drawingModel'

type El = XElement

const EMU_PER_PX = 9525
const URI_PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
const URI_DIAGRAM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram'
const URI_CHART = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const URI_WPS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape'
const URI_WPG = 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup'
const URI_WPC = 'http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas'
const MAX_DRAWINGS = 60
const MAX_EMBED_IMAGE_BYTES = 8 * 1024 * 1024

// ─── Helpers XML ──────────────────────────────────────────────────

function kids(el: El | null | undefined, name?: string): El[] {
    if (!el) return []
    const out: El[] = []
    for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && (!name || n.nodeName === name)) out.push(n as El)
    }
    return out
}
function kid(el: El | null | undefined, name: string): El | null {
    if (!el) return null
    for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && n.nodeName === name) return n as El
    }
    return null
}
/** Ruta de hijos directos: path(el, 'a:xfrm', 'a:off') */
function path(el: El | null | undefined, ...names: string[]): El | null {
    let cur: El | null | undefined = el
    for (const n of names) {
        cur = kid(cur, n)
        if (!cur) return null
    }
    return cur ?? null
}
function all(el: El | XDocument, name: string): El[] {
    return Array.from(el.getElementsByTagName(name) as unknown as ArrayLike<El>)
}
function attr(el: El | null | undefined, name: string): string | null {
    if (!el) return null
    const v = el.getAttribute(name)
    return v === '' || v === null ? null : v
}
function num(el: El | null | undefined, name: string, fallback = 0): number {
    const v = attr(el, name)
    if (v === null) return fallback
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
}
/** Valor booleano de WordprocessingML (<w:b/>, <w:b w:val="0"/>, …) */
function onOff(el: El | null): boolean | undefined {
    if (!el) return undefined
    const v = attr(el, 'w:val')
    return !(v === '0' || v === 'false' || v === 'off' || v === 'none')
}
function closest(el: XNode | null, name: string): El | null {
    let cur = el?.parentNode ?? null
    while (cur) {
        if (cur.nodeType === 1 && cur.nodeName === name) return cur as El
        cur = cur.parentNode
    }
    return null
}

function resolvePath(base: string, target: string): string {
    if (target.startsWith('/')) return target.slice(1)
    const parts = base.split('/')
    parts.pop()
    for (const seg of target.split('/')) {
        if (seg === '..') parts.pop()
        else if (seg && seg !== '.') parts.push(seg)
    }
    return parts.join('/')
}

// ─── Colores ──────────────────────────────────────────────────────

type Theme = Record<string, string>

const PRESET_COLORS: Record<string, string> = {
    black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00',
    gray: '808080', grey: '808080', darkGray: 'A9A9A9', lightGray: 'D3D3D3', orange: 'FFA500', navy: '000080',
}
const HIGHLIGHT_ALIASES: Record<string, string> = { tx1: 'dk1', tx2: 'dk2', bg1: 'lt1', bg2: 'lt2' }

function hexToRgb(hex: string): [number, number, number] {
    const h = hex.replace('#', '')
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}
function rgbToHex([r, g, b]: [number, number, number]): string {
    const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
    return `#${c(r)}${c(g)}${c(b)}`.toUpperCase()
}
function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
    r /= 255; g /= 255; b /= 255
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    const l = (max + min) / 2
    if (max === min) return [0, 0, l]
    const d = max - min
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h /= 6
    return [h, s, l]
}
function hslToRgb([h, s, l]: [number, number, number]): [number, number, number] {
    if (s === 0) return [l * 255, l * 255, l * 255]
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    const f = (t: number) => {
        if (t < 0) t += 1
        if (t > 1) t -= 1
        if (t < 1 / 6) return p + (q - p) * 6 * t
        if (t < 1 / 2) return q
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
        return p
    }
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]
}

/** Lee el color de un nodo que contiene a:srgbClr / a:schemeClr / … con sus modificadores. */
function readColor(container: El | null, theme: Theme, phClr?: string | null): string | null {
    if (!container) return null
    for (const c of kids(container)) {
        let base: string | null = null
        if (c.nodeName === 'a:srgbClr') base = attr(c, 'val')
        else if (c.nodeName === 'a:sysClr') base = attr(c, 'lastClr') ?? (attr(c, 'val') === 'window' ? 'FFFFFF' : '000000')
        else if (c.nodeName === 'a:prstClr') base = PRESET_COLORS[attr(c, 'val') ?? ''] ?? null
        else if (c.nodeName === 'a:scrgbClr') {
            base = rgbToHex([num(c, 'r') / 100000 * 255, num(c, 'g') / 100000 * 255, num(c, 'b') / 100000 * 255]).slice(1)
        } else if (c.nodeName === 'a:schemeClr') {
            const v = attr(c, 'val') ?? ''
            base = v === 'phClr' ? (phClr?.replace('#', '') ?? null) : theme[HIGHLIGHT_ALIASES[v] ?? v] ?? null
        } else continue
        if (!base || !/^[0-9a-f]{6}$/i.test(base)) return null
        return applyColorMods(base, c)
    }
    return null
}

function applyColorMods(hex: string, el: El): string {
    let rgb = hexToRgb(hex)
    let alpha = 1
    for (const m of kids(el)) {
        const v = num(m, 'val', 100000) / 100000
        switch (m.nodeName) {
            case 'a:lumMod': { const [h, s, l] = rgbToHsl(rgb); rgb = hslToRgb([h, s, Math.min(1, l * v)]); break }
            case 'a:lumOff': { const [h, s, l] = rgbToHsl(rgb); rgb = hslToRgb([h, s, Math.min(1, Math.max(0, l + v))]); break }
            case 'a:satMod': { const [h, s, l] = rgbToHsl(rgb); rgb = hslToRgb([h, Math.min(1, s * v), l]); break }
            case 'a:tint': rgb = rgb.map(c => 255 - (255 - c) * v) as [number, number, number]; break
            case 'a:shade': rgb = rgb.map(c => c * v) as [number, number, number]; break
            case 'a:alpha': alpha = v; break
        }
    }
    if (alpha < 0.999) return `rgba(${rgb.map(Math.round).join(',')},${alpha.toFixed(2)})`
    return rgbToHex(rgb)
}

/** Color de sombreado de WordprocessingML (w:shd): w:fill o el color del tema con tinte/sombra. */
function readShading(shd: El | null, theme: Theme): string | null {
    if (!shd) return null
    const fill = attr(shd, 'w:fill')
    if (fill && /^[0-9a-f]{6}$/i.test(fill)) return `#${fill.toUpperCase()}`
    const themeFill = attr(shd, 'w:themeFill')
    if (themeFill) {
        const key = themeFill.replace(/^(text|background)(\d)$/, (_, k, n) => (k === 'text' ? 'dk' : 'lt') + n)
            .replace(/^accent(\d)$/, 'accent$1')
        const base = theme[key] ?? theme[themeFill]
        if (!base) return null
        let rgb = hexToRgb(base)
        const tint = attr(shd, 'w:themeFillTint')
        const shade = attr(shd, 'w:themeFillShade')
        if (tint) { const t = parseInt(tint, 16) / 255; rgb = rgb.map(c => 255 - (255 - c) * t) as typeof rgb }
        if (shade) { const s = parseInt(shade, 16) / 255; rgb = rgb.map(c => c * s) as typeof rgb }
        return rgbToHex(rgb)
    }
    return null
}

function readTheme(xml: string | null): Theme {
    const theme: Theme = {
        dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6',
        accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47',
        hlink: '0563C1', folHlink: '954F72',
    }
    if (!xml) return theme
    const doc = new DOMParser().parseFromString(xml, 'text/xml')
    const scheme = all(doc, 'a:clrScheme')[0]
    for (const c of kids(scheme)) {
        const name = c.nodeName.replace(/^a:/, '')
        const srgb = kid(c, 'a:srgbClr')
        const sys = kid(c, 'a:sysClr')
        const v = attr(srgb, 'val') ?? attr(sys, 'lastClr')
        if (v) theme[name] = v.toUpperCase()
    }
    return theme
}

// ─── Contexto del documento ───────────────────────────────────────

interface Ctx {
    zip: JSZip
    theme: Theme
    docRels: Map<string, { target: string; type: string }>
    /** Tamaño de letra por defecto del documento, en px */
    defaultFontPx: number
    warnings: string[]
}

async function readRels(zip: JSZip, partPath: string): Promise<Map<string, { target: string; type: string }>> {
    const parts = partPath.split('/')
    const file = parts.pop()!
    const relsPath = [...parts, '_rels', `${file}.rels`].join('/')
    const xml = await zip.file(relsPath)?.async('string')
    const map = new Map<string, { target: string; type: string }>()
    if (!xml) return map
    const doc = new DOMParser().parseFromString(xml, 'text/xml')
    for (const r of all(doc, 'Relationship')) {
        const id = attr(r, 'Id'), target = attr(r, 'Target')
        if (!id || !target || attr(r, 'TargetMode') === 'External') continue
        map.set(id, { target: resolvePath(partPath, target), type: attr(r, 'Type') ?? '' })
    }
    return map
}

async function embedImage(ctx: Ctx, rels: Map<string, { target: string }>, rId: string | null): Promise<string | null> {
    if (!rId) return null
    const rel = rels.get(rId)
    if (!rel) return null
    const ext = rel.target.split('.').pop()?.toLowerCase() ?? ''
    const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : null
    if (!mime) {
        ctx.warnings.push(`Una imagen dentro de un esquema está en formato .${ext}, que los navegadores no pueden mostrar: se omitió.`)
        return null
    }
    const file = ctx.zip.file(rel.target)
    if (!file) return null
    const data = await file.async('base64')
    if (data.length * 0.75 > MAX_EMBED_IMAGE_BYTES) return null
    return `data:${mime};base64,${data}`
}

// ─── Transformaciones de grupo ────────────────────────────────────

interface Xfrm { x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean }
type Transform = (x: Xfrm) => Xfrm

function readXfrm(xfrm: El | null): Xfrm | null {
    if (!xfrm) return null
    const off = kid(xfrm, 'a:off'), ext = kid(xfrm, 'a:ext')
    return {
        x: num(off, 'x'), y: num(off, 'y'),
        w: num(ext, 'cx'), h: num(ext, 'cy'),
        rot: num(xfrm, 'rot') / 60000,
        flipH: attr(xfrm, 'flipH') === '1', flipV: attr(xfrm, 'flipV') === '1',
    }
}

/** Transformación de un grupo: lleva coordenadas hijas (chOff/chExt) al espacio del padre. */
function groupTransform(grpXfrm: El | null, parent: Transform): Transform {
    if (!grpXfrm) return parent
    const off = kid(grpXfrm, 'a:off'), ext = kid(grpXfrm, 'a:ext')
    const chOff = kid(grpXfrm, 'a:chOff'), chExt = kid(grpXfrm, 'a:chExt')
    const ox = num(off, 'x'), oy = num(off, 'y'), cx = num(ext, 'cx'), cy = num(ext, 'cy')
    const chx = num(chOff, 'x'), chy = num(chOff, 'y')
    const chcx = num(chExt, 'cx', cx) || cx || 1, chcy = num(chExt, 'cy', cy) || cy || 1
    const sx = cx ? cx / chcx : 1, sy = cy ? cy / chcy : 1
    return (c) => parent({
        ...c,
        x: ox + (c.x - chx) * sx,
        y: oy + (c.y - chy) * sy,
        w: c.w * sx,
        h: c.h * sy,
    })
}

// ─── Formas ───────────────────────────────────────────────────────

const LINE_WIDTH_BY_IDX = [0, 9525, 25400, 38100]

interface StyleRefs { fill: string | null; line: string | null; lineIdx: number; fillIdx: number; font: string | null }

function readStyleRefs(style: El | null, theme: Theme): StyleRefs {
    const lnRef = kid(style, 'a:lnRef'), fillRef = kid(style, 'a:fillRef'), fontRef = kid(style, 'a:fontRef')
    return {
        line: readColor(lnRef, theme), lineIdx: num(lnRef, 'idx'),
        fill: readColor(fillRef, theme), fillIdx: num(fillRef, 'idx'),
        font: readColor(fontRef, theme),
    }
}

function readFill(spPr: El | null, refs: StyleRefs, theme: Theme): string | null {
    if (kid(spPr, 'a:noFill')) return null
    const solid = kid(spPr, 'a:solidFill')
    if (solid) return readColor(solid, theme, refs.fill)
    const grad = kid(spPr, 'a:gradFill')
    if (grad) {
        // Aproximación: color del primer punto del degradé
        const gs = all(grad, 'a:gs')[0]
        return readColor(gs ?? null, theme, refs.fill)
    }
    const patt = kid(spPr, 'a:pattFill')
    if (patt) return readColor(kid(patt, 'a:fgClr'), theme, refs.fill)
    if (kid(spPr, 'a:blipFill')) return '#DDDDDD'
    return refs.fillIdx > 0 ? refs.fill : null
}

function readLine(spPr: El | null, refs: StyleRefs, theme: Theme) {
    const ln = kid(spPr, 'a:ln')
    let stroke: string | null = refs.lineIdx > 0 ? refs.line : null
    let width = LINE_WIDTH_BY_IDX[Math.min(refs.lineIdx, 3)] ?? 9525
    let dash = false, headEnd = false, tailEnd = false
    if (ln) {
        if (kid(ln, 'a:noFill')) stroke = null
        const solid = kid(ln, 'a:solidFill')
        if (solid) stroke = readColor(solid, theme, refs.line)
        const grad = kid(ln, 'a:gradFill')
        if (grad) stroke = readColor(all(grad, 'a:gs')[0] ?? null, theme, refs.line)
        if (attr(ln, 'w')) width = num(ln, 'w')
        const prstDash = attr(kid(ln, 'a:prstDash'), 'val')
        dash = !!prstDash && prstDash !== 'solid'
        headEnd = !!attr(kid(ln, 'a:headEnd'), 'type') && attr(kid(ln, 'a:headEnd'), 'type') !== 'none'
        tailEnd = !!attr(kid(ln, 'a:tailEnd'), 'type') && attr(kid(ln, 'a:tailEnd'), 'type') !== 'none'
    }
    return { stroke, strokeWidth: Math.max(0.75, width / EMU_PER_PX), dash, headEnd, tailEnd }
}

function readGeometry(spPr: El | null): { geom: string; adj: Record<string, number>; custom: CustomPath[] | null } {
    const prst = kid(spPr, 'a:prstGeom')
    const adj: Record<string, number> = {}
    if (prst) {
        for (const gd of all(prst, 'a:gd')) {
            const m = /^val\s+(-?\d+)/.exec(attr(gd, 'fmla') ?? '')
            if (m) adj[attr(gd, 'name') ?? ''] = Number(m[1])
        }
        return { geom: attr(prst, 'prst') ?? 'rect', adj, custom: null }
    }
    const cust = kid(spPr, 'a:custGeom')
    if (cust) {
        const paths: CustomPath[] = []
        for (const p of all(cust, 'a:path')) {
            const commands: PathCommand[] = []
            let ok = true
            for (const c of kids(p)) {
                const pts = kids(c, 'a:pt').flatMap(pt => [Number(attr(pt, 'x')), Number(attr(pt, 'y'))])
                if (pts.some(v => !Number.isFinite(v))) { ok = false; break }
                if (c.nodeName === 'a:moveTo') commands.push({ op: 'M', pts })
                else if (c.nodeName === 'a:lnTo') commands.push({ op: 'L', pts })
                else if (c.nodeName === 'a:cubicBezTo') commands.push({ op: 'C', pts })
                else if (c.nodeName === 'a:quadBezTo') commands.push({ op: 'Q', pts })
                else if (c.nodeName === 'a:close') commands.push({ op: 'Z', pts: [] })
                else if (c.nodeName === 'a:arcTo') {
                    const vals = ['wR', 'hR', 'stAng', 'swAng'].map(k => Number(attr(c, k)))
                    if (vals.some(v => !Number.isFinite(v))) { ok = false; break }
                    commands.push({ op: 'A', pts: vals })
                }
            }
            if (!ok || !commands.length) continue
            paths.push({
                w: num(p, 'w'), h: num(p, 'h'),
                commands,
                fill: attr(p, 'fill') !== 'none',
                stroke: attr(p, 'stroke') !== '0' && attr(p, 'stroke') !== 'false',
            })
        }
        return { geom: 'custom', adj, custom: paths.length ? paths : null }
    }
    return { geom: 'rect', adj, custom: null }
}

const EMU = (v: number) => v / EMU_PER_PX

function bodyProps(bodyPr: El | null): Pick<DrawingText, 'anchor' | 'insets' | 'vertical'> {
    const a = attr(bodyPr, 'anchor')
    const vert = attr(bodyPr, 'vert')
    return {
        anchor: a === 'ctr' ? 'middle' : a === 'b' ? 'bottom' : 'top',
        insets: [
            EMU(num(bodyPr, 'lIns', 91440)), EMU(num(bodyPr, 'tIns', 45720)),
            EMU(num(bodyPr, 'rIns', 91440)), EMU(num(bodyPr, 'bIns', 45720)),
        ],
        vertical: vert === 'vert' || vert === 'eaVert' ? 'vert' : vert === 'vert270' ? 'vert270' : null,
    }
}

const ALIGN: Record<string, DrawingParagraph['align']> = {
    l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify',
    left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify',
}

/** Texto DrawingML (a:p) — usado por SmartArt */
function readDrawingMLText(txBody: El | null, ctx: Ctx, defaultColor: string | null): DrawingParagraph[] {
    const out: DrawingParagraph[] = []
    for (const p of kids(txBody, 'a:p')) {
        const runs: DrawingRun[] = []
        const endSz = num(kid(p, 'a:endParaRPr'), 'sz', 0)
        for (const r of kids(p)) {
            if (r.nodeName === 'a:br') { runs.push({ text: '\n' }); continue }
            if (r.nodeName !== 'a:r' && r.nodeName !== 'a:fld') continue
            const rPr = kid(r, 'a:rPr')
            const sz = num(rPr, 'sz', endSz)
            runs.push({
                text: kid(r, 'a:t')?.textContent ?? '',
                bold: attr(rPr, 'b') === '1',
                italic: attr(rPr, 'i') === '1',
                underline: !!attr(rPr, 'u') && attr(rPr, 'u') !== 'none',
                color: readColor(kid(rPr, 'a:solidFill'), ctx.theme) ?? defaultColor,
                size: sz ? (sz / 100) * (96 / 72) : ctx.defaultFontPx,
                font: attr(kid(rPr, 'a:latin'), 'typeface'),
            })
        }
        out.push({ runs, align: ALIGN[attr(kid(p, 'a:pPr'), 'algn') ?? 'l'] ?? 'left' })
    }
    return out
}

/** Texto WordprocessingML (w:txbxContent) — usado por formas de Word */
function readWordText(txbxContent: El | null, ctx: Ctx, defaultColor: string | null): DrawingParagraph[] {
    const out: DrawingParagraph[] = []
    if (!txbxContent) return out
    for (const p of all(txbxContent, 'w:p')) {
        const runs: DrawingRun[] = []
        const pPr = kid(p, 'w:pPr')
        const pRPr = kid(pPr, 'w:rPr')
        for (const r of all(p, 'w:r')) {
            const rPr = kid(r, 'w:rPr')
            const color = attr(kid(rPr, 'w:color'), 'w:val')
            const sz = num(kid(rPr, 'w:sz'), 'w:val', num(kid(pRPr, 'w:sz'), 'w:val', 0))
            const style: Omit<DrawingRun, 'text'> = {
                bold: onOff(kid(rPr, 'w:b')) ?? onOff(kid(pRPr, 'w:b')),
                italic: onOff(kid(rPr, 'w:i')) ?? onOff(kid(pRPr, 'w:i')),
                underline: !!kid(rPr, 'w:u') && attr(kid(rPr, 'w:u'), 'w:val') !== 'none',
                color: color && color !== 'auto' ? `#${color}` : defaultColor,
                size: sz ? (sz / 2) * (96 / 72) : ctx.defaultFontPx,
                font: attr(kid(rPr, 'w:rFonts'), 'w:ascii'),
            }
            for (const c of kids(r)) {
                if (c.nodeName === 'w:t') runs.push({ ...style, text: c.textContent ?? '' })
                else if (c.nodeName === 'w:tab') runs.push({ ...style, text: '    ' })
                else if (c.nodeName === 'w:br' || c.nodeName === 'w:cr') runs.push({ ...style, text: '\n' })
            }
        }
        out.push({ runs, align: ALIGN[attr(kid(pPr, 'w:jc'), 'w:val') ?? 'left'] ?? 'left' })
    }
    return out
}

function hasText(paras: DrawingParagraph[]): boolean {
    return paras.some(p => p.runs.some(r => r.text.trim()))
}

function toPx(x: Xfrm): Xfrm {
    return { ...x, x: EMU(x.x), y: EMU(x.y), w: EMU(x.w), h: EMU(x.h) }
}

/** Forma de Word (wps:wsp) */
function readWps(wsp: El, transform: Transform, fallback: Xfrm, ctx: Ctx): DrawingShape | null {
    const spPr = kid(wsp, 'wps:spPr')
    const local = readXfrm(kid(spPr, 'a:xfrm')) ?? fallback
    const box = toPx(transform(local.w || local.h ? local : { ...local, w: fallback.w, h: fallback.h }))
    const refs = readStyleRefs(kid(wsp, 'wps:style'), ctx.theme)
    const { geom, adj, custom } = readGeometry(spPr)
    const line = readLine(spPr, refs, ctx.theme)
    const paragraphs = readWordText(path(wsp, 'wps:txbx', 'w:txbxContent'), ctx, refs.font)
    return {
        kind: 'shape', ...box, geom, adj, custom,
        fill: readFill(spPr, refs, ctx.theme), ...line,
        text: hasText(paragraphs) ? { paragraphs, ...bodyProps(kid(wsp, 'wps:bodyPr')) } : null,
    }
}

async function readPic(pic: El, transform: Transform, rels: Map<string, { target: string }>, ctx: Ctx): Promise<DrawingElement | null> {
    const x = readXfrm(path(pic, 'pic:spPr', 'a:xfrm'))
    if (!x) return null
    const src = await embedImage(ctx, rels, attr(path(pic, 'pic:blipFill', 'a:blip'), 'r:embed'))
    if (!src) return null
    const box = toPx(transform(x))
    return { kind: 'image', x: box.x, y: box.y, w: box.w, h: box.h, rot: box.rot, src }
}

/** Recorre un grupo de formas (wpg:wgp / wpg:grpSp) o un lienzo (wpc:wpc). */
async function readGroup(group: El, transform: Transform, ctx: Ctx, out: DrawingElement[]) {
    for (const c of kids(group)) {
        if (c.nodeName === 'wps:wsp') {
            const s = readWps(c, transform, { x: 0, y: 0, w: 0, h: 0, rot: 0, flipH: false, flipV: false }, ctx)
            if (s) out.push(s)
        } else if (c.nodeName === 'wpg:grpSp' || c.nodeName === 'wpg:wgp') {
            await readGroup(c, groupTransform(path(c, 'wpg:grpSpPr', 'a:xfrm'), transform), ctx, out)
        } else if (c.nodeName === 'pic:pic') {
            const p = await readPic(c, transform, ctx.docRels, ctx)
            if (p) out.push(p)
        }
    }
}

/** SmartArt: lee la parte "drawing" ya calculada por Word (dsp:spTree). */
async function readSmartArt(graphicData: El, ctx: Ctx, out: DrawingElement[]): Promise<boolean> {
    const relIds = kid(graphicData, 'dgm:relIds')
    const dataRel = ctx.docRels.get(attr(relIds, 'r:dm') ?? '')
    if (!dataRel) return false
    const dataXml = await ctx.zip.file(dataRel.target)?.async('string')
    let drawingPath: string | null = null
    if (dataXml) {
        const m = /dataModelExt[^>]*relId="([^"]+)"/.exec(dataXml)
        if (m) drawingPath = ctx.docRels.get(m[1])?.target ?? null
    }
    if (!drawingPath) {
        // Algunos generadores no enlazan el dataModelExt: probamos el drawingN.xml homónimo
        const n = /data(\d+)\.xml$/.exec(dataRel.target)?.[1]
        drawingPath = n ? dataRel.target.replace(/data\d+\.xml$/, `drawing${n}.xml`) : null
    }
    const drawingXml = drawingPath ? await ctx.zip.file(drawingPath)?.async('string') : null
    if (!drawingXml) return false

    const doc = new DOMParser().parseFromString(drawingXml, 'text/xml')
    const rels = await readRels(ctx.zip, drawingPath!)
    const visit = async (tree: El, transform: Transform) => {
        for (const c of kids(tree)) {
            if (c.nodeName === 'dsp:grpSp') {
                await visit(c, groupTransform(path(c, 'dsp:grpSpPr', 'a:xfrm'), transform))
            } else if (c.nodeName === 'dsp:sp') {
                const spPr = kid(c, 'dsp:spPr')
                const local = readXfrm(kid(spPr, 'a:xfrm'))
                if (!local) continue
                const box = toPx(transform(local))
                const refs = readStyleRefs(kid(c, 'dsp:style'), ctx.theme)
                const { geom, adj, custom } = readGeometry(spPr)
                const blip = path(spPr, 'a:blipFill', 'a:blip')
                if (blip) {
                    const src = await embedImage(ctx, rels, attr(blip, 'r:embed'))
                    if (src) { out.push({ kind: 'image', x: box.x, y: box.y, w: box.w, h: box.h, rot: box.rot, src }); continue }
                }
                const paragraphs = readDrawingMLText(kid(c, 'dsp:txBody'), ctx, refs.font)
                const txX = readXfrm(kid(c, 'dsp:txXfrm'))
                const txBox = txX ? toPx(transform(txX)) : null
                out.push({
                    kind: 'shape', ...box, geom, adj, custom,
                    fill: readFill(spPr, refs, ctx.theme), ...readLine(spPr, refs, ctx.theme),
                    text: hasText(paragraphs)
                        ? { paragraphs, ...bodyProps(path(c, 'dsp:txBody', 'a:bodyPr')), box: txBox ? { x: txBox.x, y: txBox.y, w: txBox.w, h: txBox.h, rot: txBox.rot } : null }
                        : null,
                })
            }
        }
    }
    const spTree = all(doc, 'dsp:spTree')[0]
    if (!spTree) return false
    await visit(spTree, (x) => x)
    return out.length > 0
}

// ─── Estilos de tabla ─────────────────────────────────────────────

interface CellLook { bg: string | null; color: string | null; bold: boolean | undefined }
interface TableStyle { whole: CellLook; regions: Map<string, CellLook> }

function readCellLook(container: El | null, theme: Theme): CellLook {
    const rPr = kid(container, 'w:rPr')
    const color = attr(kid(rPr, 'w:color'), 'w:val')
    return {
        bg: readShading(path(container, 'w:tcPr', 'w:shd'), theme),
        color: color && color !== 'auto' ? `#${color}` : null,
        bold: onOff(kid(rPr, 'w:b')),
    }
}
function mergeLook(base: CellLook, over: CellLook): CellLook {
    return { bg: over.bg ?? base.bg, color: over.color ?? base.color, bold: over.bold ?? base.bold }
}

function readTableStyles(stylesXml: string | null, theme: Theme): Map<string, TableStyle> {
    const result = new Map<string, TableStyle>()
    if (!stylesXml) return result
    const doc = new DOMParser().parseFromString(stylesXml, 'text/xml')
    const byId = new Map<string, El>()
    for (const s of all(doc, 'w:style')) {
        if (attr(s, 'w:type') === 'table') byId.set(attr(s, 'w:styleId') ?? '', s)
    }
    const resolve = (id: string, depth = 0): TableStyle => {
        const cached = result.get(id)
        if (cached) return cached
        const el = byId.get(id)
        const empty: CellLook = { bg: null, color: null, bold: undefined }
        if (!el || depth > 10) return { whole: empty, regions: new Map() }
        const basedOn = attr(kid(el, 'w:basedOn'), 'w:val')
        const base = basedOn ? resolve(basedOn, depth + 1) : { whole: empty, regions: new Map<string, CellLook>() }
        const style: TableStyle = { whole: mergeLook(base.whole, readCellLook(el, theme)), regions: new Map(base.regions) }
        for (const pr of kids(el, 'w:tblStylePr')) {
            const type = attr(pr, 'w:type') ?? ''
            const look = readCellLook(pr, theme)
            style.regions.set(type, type === 'wholeTable' ? mergeLook(style.whole, look) : mergeLook(style.regions.get(type) ?? empty, look))
        }
        if (style.regions.has('wholeTable')) style.whole = style.regions.get('wholeTable')!
        result.set(id, style)
        return style
    }
    for (const id of byId.keys()) resolve(id)
    return result
}

function readTblLook(tblPr: El | null) {
    const look = kid(tblPr, 'w:tblLook')
    const hex = parseInt(attr(look, 'w:val') ?? '04A0', 16)
    const flag = (name: string, bit: number) => {
        const v = attr(look, `w:${name}`)
        return v !== null ? v === '1' || v === 'true' : (hex & bit) !== 0
    }
    return {
        firstRow: flag('firstRow', 0x20), lastRow: flag('lastRow', 0x40),
        firstCol: flag('firstColumn', 0x80), lastCol: flag('lastColumn', 0x100),
        hBand: !flag('noHBand', 0x200), vBand: !flag('noVBand', 0x400),
    }
}

// ─── Marcadores ───────────────────────────────────────────────────

function makeMarkerRun(doc: XDocument, letter: string, payload: string): El {
    const r = doc.createElement('w:r')
    const t = doc.createElement('w:t')
    t.setAttribute('xml:space', 'preserve')
    t.appendChild(doc.createTextNode(`${MARK_OPEN}${letter}:${payload}${MARK_CLOSE}`))
    r.appendChild(t)
    return r
}

function insertAtParagraphStart(p: El, run: El) {
    const pPr = kid(p, 'w:pPr')
    if (pPr) p.insertBefore(run, pPr.nextSibling)
    else p.insertBefore(run, p.firstChild)
}

function markTables(doc: XDocument, styles: Map<string, TableStyle>, theme: Theme) {
    for (const tbl of all(doc, 'w:tbl')) {
        const tblPr = kid(tbl, 'w:tblPr')
        const style = styles.get(attr(kid(tblPr, 'w:tblStyle'), 'w:val') ?? '')
        const look = readTblLook(tblPr)
        const rows = kids(tbl, 'w:tr')
        const totalCols = kids(kid(tbl, 'w:tblGrid'), 'w:gridCol').length
        const headerRows = look.firstRow ? Math.max(1, rows.filter(r => kid(kid(r, 'w:trPr'), 'w:tblHeader')).length) : 0

        rows.forEach((tr, ri) => {
            let col = 0
            const cells = kids(tr, 'w:tc')
            cells.forEach((tc, ci) => {
                const tcPr = kid(tc, 'w:tcPr')
                const span = Math.max(1, num(kid(tcPr, 'w:gridSpan'), 'w:val', 1))
                const startCol = col
                col += span
                let lookFor: CellLook = style?.whole ?? { bg: null, color: null, bold: undefined }
                if (style) {
                    const region = (name: string) => { const r = style.regions.get(name); if (r) lookFor = mergeLook(lookFor, r) }
                    const isHeader = ri < headerRows
                    const isLastRow = look.lastRow && ri === rows.length - 1
                    if (look.vBand) region(Math.floor(startCol - (look.firstCol ? 1 : 0)) % 2 === 0 ? 'band1Vert' : 'band2Vert')
                    if (look.hBand && !isHeader && !isLastRow) region((ri - headerRows) % 2 === 0 ? 'band1Horz' : 'band2Horz')
                    if (look.firstCol && startCol === 0) region('firstCol')
                    if (look.lastCol && (totalCols ? col >= totalCols : ci === cells.length - 1)) region('lastCol')
                    if (isHeader) region('firstRow')
                    if (isLastRow) region('lastRow')
                }
                const own = readShading(kid(tcPr, 'w:shd'), theme)
                const bg = own ?? lookFor.bg
                const vAlign = attr(kid(tcPr, 'w:vAlign'), 'w:val')
                const parts: string[] = []
                if (bg && bg !== '#FFFFFF') parts.push(`bg=${bg.replace('#', '')}`)
                if (lookFor.color) parts.push(`fg=${lookFor.color.replace('#', '')}`)
                if (lookFor.bold) parts.push('b=1')
                if (vAlign === 'center' || vAlign === 'bottom') parts.push(`va=${vAlign === 'center' ? 'middle' : 'bottom'}`)
                const firstP = kid(tc, 'w:p')
                if (parts.length && firstP) insertAtParagraphStart(firstP, makeMarkerRun(doc, 'C', parts.join(';')))
            })
        })
    }
}

function markAlignment(doc: XDocument) {
    for (const p of all(doc, 'w:p')) {
        const jc = attr(path(p, 'w:pPr', 'w:jc'), 'w:val')
        const align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : null
        if (align) insertAtParagraphStart(p, makeMarkerRun(doc, 'A', align))
    }
}

// ─── Punto de entrada ─────────────────────────────────────────────

export interface PreprocessResult {
    buffer: Buffer
    drawings: DrawingModel[]
    warnings: string[]
}

export async function preprocessDocx(input: Buffer): Promise<PreprocessResult> {
    const zip = await JSZip.loadAsync(input)
    const docPath = 'word/document.xml'
    const docXml = await zip.file(docPath)?.async('string')
    if (!docXml) throw new Error('El archivo no parece un documento de Word válido (.docx)')

    const docRels = await readRels(zip, docPath)
    const themeRel = Array.from(docRels.values()).find(r => r.type.endsWith('/theme'))
    const theme = readTheme(themeRel ? (await zip.file(themeRel.target)?.async('string')) ?? null : null)
    const stylesXml = (await zip.file('word/styles.xml')?.async('string')) ?? null
    const defaultSz = stylesXml ? Number(/<w:rPrDefault>[\s\S]*?<w:sz w:val="(\d+)"/.exec(stylesXml)?.[1] ?? 22) : 22

    const ctx: Ctx = { zip, theme, docRels, defaultFontPx: (defaultSz / 2) * (96 / 72), warnings: [] }
    const doc = new DOMParser().parseFromString(docXml, 'text/xml')
    const drawings: DrawingModel[] = []
    let chartCount = 0

    for (const drawing of all(doc, 'w:drawing')) {
        if (!drawing.parentNode) continue // ya reemplazado junto con un ancestro
        if (closest(drawing, 'w:drawing') || closest(drawing, 'w:txbxContent')) continue
        const container = kid(drawing, 'wp:inline') ?? kid(drawing, 'wp:anchor')
        const graphicData = path(container, 'a:graphic', 'a:graphicData')
        const uri = attr(graphicData, 'uri')
        if (!container || !graphicData || !uri || uri === URI_PIC) continue

        // Lo que se reemplaza: el mc:AlternateContent completo (si existe) o el w:drawing
        const choice = drawing.parentNode as El
        const target = choice.nodeName === 'mc:Choice' && choice.parentNode?.nodeName === 'mc:AlternateContent'
            ? (choice.parentNode as El)
            : drawing
        const replaceWith = (letter: string, payload: string) => {
            const t = doc.createElement('w:t')
            t.setAttribute('xml:space', 'preserve')
            t.appendChild(doc.createTextNode(`${MARK_OPEN}${letter}:${payload}${MARK_CLOSE}`))
            target.parentNode!.replaceChild(t, target)
        }

        if (uri === URI_CHART) {
            chartCount++
            replaceWith('W', 'chart')
            continue
        }
        if (uri !== URI_DIAGRAM && uri !== URI_WPS && uri !== URI_WPG && uri !== URI_WPC) continue
        if (drawings.length >= MAX_DRAWINGS) {
            ctx.warnings.push(`El documento tiene más de ${MAX_DRAWINGS} esquemas: los restantes no se importaron.`)
            break
        }

        const extent = kid(container, 'wp:extent')
        const width = EMU(num(extent, 'cx')), height = EMU(num(extent, 'cy'))
        if (width < 2 || height < 2) continue
        const docPr = kid(container, 'wp:docPr')
        const title = attr(docPr, 'descr') ?? attr(docPr, 'title') ?? ''
        const elements: DrawingElement[] = []

        try {
            if (uri === URI_DIAGRAM) {
                if (!(await readSmartArt(graphicData, ctx, elements))) {
                    ctx.warnings.push('Un SmartArt no trae su dibujo guardado en el archivo: abrilo y guardalo de nuevo con Word para importarlo.')
                    continue
                }
            } else if (uri === URI_WPS) {
                const wsp = kid(graphicData, 'wps:wsp')
                if (!wsp) continue
                const shape = readWps(wsp, (x) => x, { x: 0, y: 0, w: num(extent, 'cx'), h: num(extent, 'cy'), rot: 0, flipH: false, flipV: false }, ctx)
                if (!shape) continue
                // Un cuadro de texto simple (sin relleno ni borde) se deja como texto normal
                if (!shape.fill && !shape.stroke && shape.text && shape.geom === 'rect') continue
                // La forma se ubica en el origen del esquema
                const s = { ...shape, x: 0, y: 0, w: width, h: height }
                elements.push(s)
            } else if (uri === URI_WPG) {
                const wgp = kid(graphicData, 'wpg:wgp')
                if (!wgp) continue
                const xfrm = path(wgp, 'wpg:grpSpPr', 'a:xfrm')
                // El grupo raíz se lleva al rectángulo (0,0)-(width,height) del esquema
                const off = kid(xfrm, 'a:off'), ext = kid(xfrm, 'a:ext')
                const rootW = num(ext, 'cx') || num(extent, 'cx'), rootH = num(ext, 'cy') || num(extent, 'cy')
                const sx = num(extent, 'cx') / (rootW || 1), sy = num(extent, 'cy') / (rootH || 1)
                const root: Transform = (c) => ({ ...c, x: (c.x - num(off, 'x')) * sx, y: (c.y - num(off, 'y')) * sy, w: c.w * sx, h: c.h * sy })
                await readGroup(wgp, groupTransform(xfrm, root), ctx, elements)
            } else if (uri === URI_WPC) {
                const wpc = kid(graphicData, 'wpc:wpc')
                if (!wpc) continue
                const bgFill = readFill(path(wpc, 'wpc:bg'), { fill: null, line: null, fillIdx: 0, lineIdx: 0, font: null }, theme)
                if (bgFill) {
                    elements.push({
                        kind: 'shape', x: 0, y: 0, w: width, h: height, rot: 0, flipH: false, flipV: false,
                        geom: 'rect', adj: {}, fill: bgFill, stroke: null, strokeWidth: 0,
                    })
                }
                await readGroup(wpc, (x) => x, ctx, elements)
            }
        } catch (e) {
            console.error('[docxPreprocess] drawing', e)
            ctx.warnings.push('No se pudo leer uno de los esquemas del documento.')
            continue
        }

        if (!elements.length) continue
        const id = drawings.length
        drawings.push({ id, width, height, title, elements })
        replaceWith('D', String(id))
    }

    if (chartCount) {
        ctx.warnings.push(`El documento tiene ${chartCount} gráfico(s) de Word: no se pueden importar automáticamente. Copialos en Word como imagen (Pegado especial → Imagen) y volvé a importar, o insertalos como imagen en el editor.`)
    }

    markTables(doc, readTableStyles(stylesXml, theme), theme)
    markAlignment(doc)

    zip.file(docPath, new XMLSerializer().serializeToString(doc))
    const buffer = await zip.generateAsync({ type: 'nodebuffer' })
    return { buffer, drawings, warnings: ctx.warnings }
}
