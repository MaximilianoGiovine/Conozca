'use client'
/**
 * Dibuja en un canvas un esquema de Word (DrawingModel) y lo devuelve como PNG.
 * Cubre las formas preestablecidas más usadas en SmartArt y diagramas (rectángulos,
 * elipses, flechas, chevrones, conectores, arcos…), geometrías personalizadas y texto
 * con ajuste de línea. Lo que no se reconoce se dibuja como su caja de texto.
 */
import type { DrawingModel, DrawingShape, DrawingText, CustomPath, DrawingRun } from './drawingModel'

const PAD = 6
const MAX_OUTPUT_WIDTH = 2400

type Ctx2D = CanvasRenderingContext2D

const a = (shape: DrawingShape, name: string, def: number) => (shape.adj[name] ?? def) / 100000
const deg = (v: number) => (v / 60000) * (Math.PI / 180)

/** Traza la geometría en coordenadas locales (0,0)-(w,h). Devuelve false si no la conoce. */
function tracePreset(ctx: Ctx2D, s: DrawingShape, w: number, h: number): { ok: boolean; open?: boolean } {
    const ss = Math.min(w, h)
    const g = s.geom
    ctx.beginPath()
    const poly = (pts: number[][]) => {
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
        ctx.closePath()
    }
    switch (g) {
        case 'rect': case 'flowChartProcess': case 'flowChartPredefinedProcess': case 'flowChartInternalStorage':
        case 'snip1Rect': case 'snip2SameRect': case 'wedgeRectCallout': case 'frame': case 'cube': case 'bevel':
        case 'flowChartDocument': case 'flowChartMultidocument': case 'plaque': case 'foldedCorner': case 'textBox':
            ctx.rect(0, 0, w, h); return { ok: true }
        case 'roundRect': case 'flowChartAlternateProcess': case 'round1Rect': case 'round2SameRect':
        case 'wedgeRoundRectCallout': case 'snipRoundRect': {
            const r = Math.min(ss / 2, a(s, 'adj', 16667) * ss)
            ctx.roundRect(0, 0, w, h, r); return { ok: true }
        }
        case 'flowChartTerminator':
            ctx.roundRect(0, 0, w, h, ss / 2); return { ok: true }
        case 'ellipse': case 'flowChartConnector': case 'cloud': case 'wedgeEllipseCallout': case 'flowChartOr':
        case 'flowChartSummingJunction': case 'cloudCallout':
            ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); return { ok: true }
        case 'donut': {
            const t = a(s, 'adj', 25000) * ss
            ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
            ctx.moveTo(w / 2 + w / 2 - t, h / 2)
            ctx.ellipse(w / 2, h / 2, Math.max(1, w / 2 - t), Math.max(1, h / 2 - t), 0, 0, Math.PI * 2, true)
            return { ok: true }
        }
        case 'triangle': case 'flowChartExtract': { const x = a(s, 'adj', 50000) * w; poly([[x, 0], [w, h], [0, h]]); return { ok: true } }
        case 'flowChartMerge': poly([[0, 0], [w, 0], [w / 2, h]]); return { ok: true }
        case 'rtTriangle': poly([[0, 0], [w, h], [0, h]]); return { ok: true }
        case 'diamond': case 'flowChartDecision': poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]); return { ok: true }
        case 'parallelogram': case 'flowChartInputOutput': {
            const o = g === 'flowChartInputOutput' ? w / 5 : Math.min(w, a(s, 'adj', 25000) * ss)
            poly([[o, 0], [w, 0], [w - o, h], [0, h]]); return { ok: true }
        }
        case 'trapezoid': case 'flowChartManualOperation': {
            const o = g === 'flowChartManualOperation' ? w / 5 : Math.min(w / 2, a(s, 'adj', 25000) * ss)
            poly(g === 'trapezoid' ? [[o, 0], [w - o, 0], [w, h], [0, h]] : [[0, 0], [w, 0], [w - o, h], [o, h]]); return { ok: true }
        }
        case 'pentagon':
            poly([[w / 2, 0], [w, h * 0.38], [w * 0.81, h], [w * 0.19, h], [0, h * 0.38]]); return { ok: true }
        case 'hexagon': case 'flowChartPreparation': {
            const o = Math.min(w / 2, a(s, 'adj', 25000) * ss)
            poly([[o, 0], [w - o, 0], [w, h / 2], [w - o, h], [o, h], [0, h / 2]]); return { ok: true }
        }
        case 'octagon': {
            const o = Math.min(ss / 2, a(s, 'adj', 29289) * ss)
            poly([[o, 0], [w - o, 0], [w, o], [w, h - o], [w - o, h], [o, h], [0, h - o], [0, o]]); return { ok: true }
        }
        case 'homePlate': case 'flowChartOffpageConnector': {
            const d = Math.min(w, a(s, 'adj', 50000) * ss)
            poly([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h]]); return { ok: true }
        }
        case 'chevron': {
            const d = Math.min(w, a(s, 'adj', 50000) * ss)
            poly([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]]); return { ok: true }
        }
        case 'rightArrow': case 'notchedRightArrow': case 'stripedRightArrow': {
            const t = a(s, 'adj1', 50000) * h, hl = Math.min(w, a(s, 'adj2', 50000) * ss)
            const y1 = (h - t) / 2, y2 = (h + t) / 2
            poly([[0, y1], [w - hl, y1], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, y2], [0, y2]]); return { ok: true }
        }
        case 'leftArrow': {
            const t = a(s, 'adj1', 50000) * h, hl = Math.min(w, a(s, 'adj2', 50000) * ss)
            const y1 = (h - t) / 2, y2 = (h + t) / 2
            poly([[w, y1], [hl, y1], [hl, 0], [0, h / 2], [hl, h], [hl, y2], [w, y2]]); return { ok: true }
        }
        case 'downArrow': {
            const t = a(s, 'adj1', 50000) * w, hl = Math.min(h, a(s, 'adj2', 50000) * ss)
            const x1 = (w - t) / 2, x2 = (w + t) / 2
            poly([[x1, 0], [x2, 0], [x2, h - hl], [w, h - hl], [w / 2, h], [0, h - hl], [x1, h - hl]]); return { ok: true }
        }
        case 'upArrow': {
            const t = a(s, 'adj1', 50000) * w, hl = Math.min(h, a(s, 'adj2', 50000) * ss)
            const x1 = (w - t) / 2, x2 = (w + t) / 2
            poly([[x1, h], [x2, h], [x2, hl], [w, hl], [w / 2, 0], [0, hl], [x1, hl]]); return { ok: true }
        }
        case 'leftRightArrow': {
            const t = a(s, 'adj1', 50000) * h, hl = Math.min(w / 2, a(s, 'adj2', 50000) * ss)
            const y1 = (h - t) / 2, y2 = (h + t) / 2
            poly([[0, h / 2], [hl, 0], [hl, y1], [w - hl, y1], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, y2], [hl, y2], [hl, h]]); return { ok: true }
        }
        case 'upDownArrow': {
            const t = a(s, 'adj1', 50000) * w, hl = Math.min(h / 2, a(s, 'adj2', 50000) * ss)
            const x1 = (w - t) / 2, x2 = (w + t) / 2
            poly([[w / 2, 0], [w, hl], [x2, hl], [x2, h - hl], [w, h - hl], [w / 2, h], [0, h - hl], [x1, h - hl], [x1, hl], [0, hl]]); return { ok: true }
        }
        case 'plus': case 'mathPlus': {
            const o = a(s, 'adj', 25000) * ss
            poly([[o, 0], [w - o, 0], [w - o, o], [w, o], [w, h - o], [w - o, h - o], [w - o, h], [o, h], [o, h - o], [0, h - o], [0, o], [o, o]]); return { ok: true }
        }
        case 'star5': {
            const pts: number[][] = []
            for (let i = 0; i < 10; i++) {
                const r = i % 2 ? 0.38 : 1
                const ang = -Math.PI / 2 + (i * Math.PI) / 5
                pts.push([w / 2 + (Math.cos(ang) * r * w) / 2, h / 2 + (Math.sin(ang) * r * h) / 2])
            }
            poly(pts); return { ok: true }
        }
        case 'can': case 'flowChartMagneticDisk': {
            const ry = Math.min(h / 2, a(s, 'adj', 25000) * ss / 2)
            ctx.moveTo(0, ry)
            ctx.ellipse(w / 2, ry, w / 2, ry, 0, Math.PI, 0)
            ctx.lineTo(w, h - ry)
            ctx.ellipse(w / 2, h - ry, w / 2, ry, 0, 0, Math.PI)
            ctx.closePath()
            return { ok: true }
        }
        case 'arc': {
            const st = deg(s.adj.adj1 ?? 16200000), en = deg(s.adj.adj2 ?? 0)
            ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, st, en <= st ? en + Math.PI * 2 : en)
            return { ok: true, open: true }
        }
        case 'blockArc': {
            const st = deg(s.adj.adj1 ?? 10800000), en0 = deg(s.adj.adj2 ?? 0)
            const en = en0 <= st ? en0 + Math.PI * 2 : en0
            const t = a(s, 'adj3', 25000) * ss
            ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, st, en)
            ctx.ellipse(w / 2, h / 2, Math.max(1, w / 2 - t), Math.max(1, h / 2 - t), 0, en, st, true)
            ctx.closePath()
            return { ok: true }
        }
        case 'circularArrow': case 'leftCircularArrow': {
            const t = a(s, 'adj1', 12500) * ss
            const st = deg(s.adj.adj4 ?? 10800000)
            const en0 = deg(s.adj.adj3 ?? 20457681)
            const en = en0 <= st ? en0 + Math.PI * 2 : en0
            const head = deg(s.adj.adj2 ?? 1142319)
            const rx = w / 2 - t, ry = h / 2 - t
            const bodyEnd = en - head * 0.6
            ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, st, bodyEnd)
            const tip = [w / 2 + Math.cos(en) * (rx + t / 2), h / 2 + Math.sin(en) * (ry + t / 2)]
            const outer = [w / 2 + Math.cos(bodyEnd) * (w / 2 + t / 2), h / 2 + Math.sin(bodyEnd) * (h / 2 + t / 2)]
            const inner = [w / 2 + Math.cos(bodyEnd) * (rx - t / 2), h / 2 + Math.sin(bodyEnd) * (ry - t / 2)]
            ctx.lineTo(outer[0], outer[1]); ctx.lineTo(tip[0], tip[1]); ctx.lineTo(inner[0], inner[1])
            ctx.ellipse(w / 2, h / 2, Math.max(1, rx), Math.max(1, ry), 0, bodyEnd, st, true)
            ctx.closePath()
            return { ok: true }
        }
        case 'leftBracket': ctx.moveTo(w, 0); ctx.quadraticCurveTo(0, 0, 0, h * 0.1); ctx.lineTo(0, h * 0.9); ctx.quadraticCurveTo(0, h, w, h); return { ok: true, open: true }
        case 'rightBracket': ctx.moveTo(0, 0); ctx.quadraticCurveTo(w, 0, w, h * 0.1); ctx.lineTo(w, h * 0.9); ctx.quadraticCurveTo(w, h, 0, h); return { ok: true, open: true }
        case 'leftBrace':
            ctx.moveTo(w, 0); ctx.quadraticCurveTo(w / 2, 0, w / 2, h * 0.15); ctx.lineTo(w / 2, h * 0.4)
            ctx.quadraticCurveTo(w / 2, h / 2, 0, h / 2); ctx.quadraticCurveTo(w / 2, h / 2, w / 2, h * 0.6)
            ctx.lineTo(w / 2, h * 0.85); ctx.quadraticCurveTo(w / 2, h, w, h); return { ok: true, open: true }
        case 'rightBrace':
            ctx.moveTo(0, 0); ctx.quadraticCurveTo(w / 2, 0, w / 2, h * 0.15); ctx.lineTo(w / 2, h * 0.4)
            ctx.quadraticCurveTo(w / 2, h / 2, w, h / 2); ctx.quadraticCurveTo(w / 2, h / 2, w / 2, h * 0.6)
            ctx.lineTo(w / 2, h * 0.85); ctx.quadraticCurveTo(w / 2, h, 0, h); return { ok: true, open: true }
        case 'line': case 'straightConnector1': case 'lineInv':
            if (g === 'lineInv') { ctx.moveTo(0, h); ctx.lineTo(w, 0) } else { ctx.moveTo(0, 0); ctx.lineTo(w, h) }
            return { ok: true, open: true }
        case 'bentConnector2': ctx.moveTo(0, 0); ctx.lineTo(w, 0); ctx.lineTo(w, h); return { ok: true, open: true }
        case 'bentConnector3': case 'bentConnector4': case 'bentConnector5': {
            const x = a(s, 'adj1', 50000) * w
            ctx.moveTo(0, 0); ctx.lineTo(x, 0); ctx.lineTo(x, h); ctx.lineTo(w, h); return { ok: true, open: true }
        }
        case 'curvedConnector2': case 'curvedConnector3': case 'curvedConnector4': case 'curvedConnector5': {
            const x = a(s, 'adj1', 50000) * w
            ctx.moveTo(0, 0); ctx.bezierCurveTo(x, 0, x, h, w, h); return { ok: true, open: true }
        }
    }
    return { ok: false }
}

function traceCustom(ctx: Ctx2D, paths: CustomPath[], w: number, h: number) {
    ctx.beginPath()
    for (const p of paths) {
        const sx = p.w ? w / p.w : 1, sy = p.h ? h / p.h : 1
        let cx = 0, cy = 0
        for (const c of p.commands) {
            const q = c.pts
            if (c.op === 'M') { cx = q[0] * sx; cy = q[1] * sy; ctx.moveTo(cx, cy) }
            else if (c.op === 'L') { cx = q[0] * sx; cy = q[1] * sy; ctx.lineTo(cx, cy) }
            else if (c.op === 'C') { ctx.bezierCurveTo(q[0] * sx, q[1] * sy, q[2] * sx, q[3] * sy, q[4] * sx, q[5] * sy); cx = q[4] * sx; cy = q[5] * sy }
            else if (c.op === 'Q') { ctx.quadraticCurveTo(q[0] * sx, q[1] * sy, q[2] * sx, q[3] * sy); cx = q[2] * sx; cy = q[3] * sy }
            else if (c.op === 'Z') ctx.closePath()
            else if (c.op === 'A') {
                const rx = q[0] * sx, ry = q[1] * sy, st = deg(q[2]), sw = deg(q[3])
                const ox = cx - rx * Math.cos(st), oy = cy - ry * Math.sin(st)
                if (rx > 0 && ry > 0) ctx.ellipse(ox, oy, rx, ry, 0, st, st + sw, sw < 0)
                cx = ox + rx * Math.cos(st + sw); cy = oy + ry * Math.sin(st + sw)
            }
        }
    }
}

function arrowHead(ctx: Ctx2D, fromX: number, fromY: number, toX: number, toY: number, size: number, color: string) {
    const ang = Math.atan2(toY - fromY, toX - fromX)
    ctx.save()
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(toX, toY)
    ctx.lineTo(toX - size * Math.cos(ang - Math.PI / 7), toY - size * Math.sin(ang - Math.PI / 7))
    ctx.lineTo(toX - size * Math.cos(ang + Math.PI / 7), toY - size * Math.sin(ang + Math.PI / 7))
    ctx.closePath()
    ctx.fill()
    ctx.restore()
}

// ─── Texto ────────────────────────────────────────────────────────

function fontFor(run: DrawingRun, scale: number) {
    const family = run.font ? `"${run.font.replace(/"/g, '')}", ` : ''
    return `${run.italic ? 'italic ' : ''}${run.bold ? 'bold ' : ''}${Math.max(4, (run.size ?? 14) * scale)}px ${family}Calibri, Carlito, "Segoe UI", Arial, sans-serif`
}

interface Piece { text: string; run: DrawingRun; width: number }
interface Line { pieces: Piece[]; width: number; height: number; align: string }

function layout(ctx: Ctx2D, text: DrawingText, maxW: number, scale: number): Line[] {
    const lines: Line[] = []
    for (const para of text.paragraphs) {
        let line: Line = { pieces: [], width: 0, height: 0, align: para.align }
        const lineHeightOf = (r: DrawingRun) => (r.size ?? 14) * scale * 1.2
        const push = () => {
            if (!line.height) line.height = lineHeightOf(para.runs[0] ?? {} as DrawingRun)
            lines.push(line)
            line = { pieces: [], width: 0, height: 0, align: para.align }
        }
        for (const run of para.runs) {
            const segments = run.text.split('\n')
            segments.forEach((seg, si) => {
                if (si > 0) push()
                ctx.font = fontFor(run, scale)
                for (const word of seg.split(/(\s+)/)) {
                    if (!word) continue
                    let wWidth = ctx.measureText(word).width
                    if (line.width + wWidth > maxW && line.pieces.length && word.trim()) push()
                    if (!line.pieces.length && !word.trim()) continue
                    // Palabra más ancha que la caja: se corta por caracteres
                    if (wWidth > maxW && word.length > 1) {
                        let chunk = ''
                        for (const ch of word) {
                            if (ctx.measureText(chunk + ch).width > maxW && chunk) {
                                line.pieces.push({ text: chunk, run, width: ctx.measureText(chunk).width })
                                line.width += ctx.measureText(chunk).width
                                line.height = Math.max(line.height, lineHeightOf(run))
                                push()
                                ctx.font = fontFor(run, scale)
                                chunk = ''
                            }
                            chunk += ch
                        }
                        wWidth = ctx.measureText(chunk).width
                        line.pieces.push({ text: chunk, run, width: wWidth })
                    } else {
                        line.pieces.push({ text: word, run, width: wWidth })
                    }
                    line.width += wWidth
                    line.height = Math.max(line.height, lineHeightOf(run))
                }
            })
        }
        push()
    }
    // Quitar espacios finales de cada línea para centrar bien
    for (const l of lines) {
        while (l.pieces.length && !l.pieces[l.pieces.length - 1].text.trim()) l.width -= l.pieces.pop()!.width
    }
    return lines
}

function drawText(ctx: Ctx2D, text: DrawingText, bx: number, by: number, bw: number, bh: number) {
    const [l, t, r, b] = text.insets
    let w = Math.max(4, bw - l - r), h = Math.max(4, bh - t - b)
    ctx.save()
    ctx.translate(bx + bw / 2, by + bh / 2)
    if (text.vertical) {
        ctx.rotate(text.vertical === 'vert' ? Math.PI / 2 : -Math.PI / 2)
        ;[w, h] = [h, w]
    }
    // Si el texto no entra, se achica (como el "autoajuste" de Word)
    let scale = 1, lines = layout(ctx, text, w, scale)
    const total = () => lines.reduce((s, ln) => s + ln.height, 0)
    while (total() > h && scale > 0.45) {
        scale -= 0.05
        lines = layout(ctx, text, w, scale)
    }
    let y = text.anchor === 'middle' ? -total() / 2 : text.anchor === 'bottom' ? h / 2 - total() : -h / 2
    ctx.textBaseline = 'alphabetic'
    for (const line of lines) {
        let x = line.align === 'center' ? -line.width / 2 : line.align === 'right' ? w / 2 - line.width : -w / 2
        const baseline = y + line.height * 0.8
        for (const p of line.pieces) {
            ctx.font = fontFor(p.run, scale)
            ctx.fillStyle = p.run.color ?? '#000000'
            ctx.fillText(p.text, x, baseline)
            if (p.run.underline && p.text.trim()) {
                ctx.fillRect(x, baseline + 2, p.width, Math.max(1, (p.run.size ?? 14) * scale / 14))
            }
            x += p.width
        }
        y += line.height
    }
    ctx.restore()
}

// ─── Dibujo ───────────────────────────────────────────────────────

function loadImage(src: string): Promise<HTMLImageElement | null> {
    return new Promise(resolve => {
        const img = new window.Image()
        img.onload = () => resolve(img)
        img.onerror = () => resolve(null)
        img.src = src
    })
}

function drawShape(ctx: Ctx2D, s: DrawingShape) {
    const { w, h } = s
    ctx.save()
    ctx.translate(s.x + w / 2, s.y + h / 2)
    if (s.rot) ctx.rotate((s.rot * Math.PI) / 180)
    ctx.save()
    ctx.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1)
    ctx.translate(-w / 2, -h / 2)

    let traced: { ok: boolean; open?: boolean }
    if (s.custom?.length) { traceCustom(ctx, s.custom, w, h); traced = { ok: true, open: s.custom.every(p => !p.fill) } }
    else traced = tracePreset(ctx, s, w, h)

    if (traced.ok) {
        if (s.fill && !traced.open) { ctx.fillStyle = s.fill; ctx.fill('evenodd') }
        if (s.stroke) {
            ctx.strokeStyle = s.stroke
            ctx.lineWidth = s.strokeWidth
            ctx.lineJoin = 'round'
            ctx.setLineDash(s.dash ? [s.strokeWidth * 4, s.strokeWidth * 3] : [])
            ctx.stroke()
            ctx.setLineDash([])
            const isLine = /^(line|straightConnector1|lineInv|bentConnector\d|curvedConnector\d)$/.test(s.geom)
            if (isLine && (s.headEnd || s.tailEnd)) {
                const size = Math.max(6, s.strokeWidth * 4)
                const start = s.geom === 'lineInv' ? [0, h] : [0, 0]
                const end = s.geom === 'lineInv' ? [w, 0] : [w, h]
                // Dirección del último tramo según el tipo de conector
                const before = s.geom.startsWith('bent') ? [s.geom === 'bentConnector2' ? w : a(s, 'adj1', 50000) * w, s.geom === 'bentConnector2' ? 0 : h] : start
                const after = s.geom.startsWith('bent') ? [s.geom === 'bentConnector2' ? w : a(s, 'adj1', 50000) * w, 0] : end
                if (s.tailEnd) arrowHead(ctx, before[0], before[1], end[0], end[1], size, s.stroke)
                if (s.headEnd) arrowHead(ctx, after[0], after[1], start[0], start[1], size, s.stroke)
            }
        }
    }
    ctx.restore()

    if (s.text) {
        if (s.text.box) {
            ctx.restore()
            const tb = s.text.box
            ctx.save()
            ctx.translate(tb.x + tb.w / 2, tb.y + tb.h / 2)
            if (tb.rot) ctx.rotate((tb.rot * Math.PI) / 180)
            drawText(ctx, s.text, -tb.w / 2, -tb.h / 2, tb.w, tb.h)
        } else {
            drawText(ctx, s.text, -w / 2, -h / 2, w, h)
        }
    }
    ctx.restore()
}

/** Dibuja el esquema y lo devuelve como archivo PNG listo para comprimir y subir. */
export async function renderDrawing(model: DrawingModel): Promise<File> {
    const scale = Math.min(2, MAX_OUTPUT_WIDTH / (model.width + PAD * 2))
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil((model.width + PAD * 2) * scale)
    canvas.height = Math.ceil((model.height + PAD * 2) * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('El navegador no permite dibujar el esquema')
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.scale(scale, scale)
    ctx.translate(PAD, PAD)

    const images = await Promise.all(model.elements.map(el => (el.kind === 'image' ? loadImage(el.src) : null)))
    model.elements.forEach((el, i) => {
        if (el.kind === 'image') {
            const img = images[i]
            if (!img) return
            ctx.save()
            ctx.translate(el.x + el.w / 2, el.y + el.h / 2)
            if (el.rot) ctx.rotate((el.rot * Math.PI) / 180)
            ctx.drawImage(img, -el.w / 2, -el.h / 2, el.w, el.h)
            ctx.restore()
        } else {
            drawShape(ctx, el)
        }
    })

    const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo generar la imagen del esquema'))), 'image/png'))
    return new File([blob], `esquema-${model.id + 1}.png`, { type: 'image/png' })
}
