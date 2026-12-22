/**
 * Modelo intermedio de un esquema de Word (SmartArt, formas, grupos de formas).
 *
 * El servidor lo extrae del .docx (docxPreprocess.ts) y el navegador lo dibuja en un
 * canvas (renderDrawing.ts) para convertirlo en una imagen que se sube como cualquier otra.
 * Todas las medidas están en píxeles CSS (96 dpi) relativas al esquema completo.
 */

export interface DrawingRun {
    text: string
    bold?: boolean
    italic?: boolean
    underline?: boolean
    color?: string | null
    /** Tamaño en px */
    size?: number
    font?: string | null
}

export interface DrawingParagraph {
    runs: DrawingRun[]
    align: 'left' | 'center' | 'right' | 'justify'
}

export interface DrawingText {
    paragraphs: DrawingParagraph[]
    /** Anclaje vertical del texto dentro de la forma */
    anchor: 'top' | 'middle' | 'bottom'
    /** Márgenes internos en px: izquierda, arriba, derecha, abajo */
    insets: [number, number, number, number]
    /** Rectángulo del texto, si difiere del de la forma (SmartArt usa txXfrm) */
    box?: { x: number; y: number; w: number; h: number; rot: number } | null
    /** Texto rotado verticalmente (vert="vert", "vert270") */
    vertical?: 'vert' | 'vert270' | null
}

export interface PathCommand {
    op: 'M' | 'L' | 'C' | 'Q' | 'Z' | 'A'
    /** Coordenadas en el espacio del path (w × h) */
    pts: number[]
}

export interface CustomPath {
    w: number
    h: number
    commands: PathCommand[]
    fill: boolean
    stroke: boolean
}

export interface DrawingShape {
    kind: 'shape'
    x: number
    y: number
    w: number
    h: number
    rot: number
    flipH: boolean
    flipV: boolean
    geom: string
    /** Ajustes de la geometría preestablecida (a:avLst), normalizados a 0..1 cuando aplica */
    adj: Record<string, number>
    custom?: CustomPath[] | null
    fill: string | null
    stroke: string | null
    strokeWidth: number
    dash?: boolean
    headEnd?: boolean
    tailEnd?: boolean
    text?: DrawingText | null
}

export interface DrawingImage {
    kind: 'image'
    x: number
    y: number
    w: number
    h: number
    rot: number
    src: string
}

export type DrawingElement = DrawingShape | DrawingImage

export interface DrawingModel {
    id: number
    width: number
    height: number
    /** Descripción para el texto alternativo de la imagen */
    title: string
    elements: DrawingElement[]
}

/** Marcadores que el preprocesador inserta como texto en el .docx y el importador resuelve en el navegador. */
export const MARK_OPEN = '⟦'
export const MARK_CLOSE = '⟧'
export const MARK_RE = /⟦([A-Z]):([^⟧]*)⟧/g
