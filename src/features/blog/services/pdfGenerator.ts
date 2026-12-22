/**
 * PDF generator for Conozca articles — APA 7th Edition formatting.
 * Font: Times New Roman 12pt | Margins: 1in | Double-spaced | First-line indent 0.5in
 */
import { jsPDF } from 'jspdf';
import { generateAllCitations, type CitationData } from './citationService';

export interface PdfArticleData {
  title: string;
  authorName: string | null;
  publishedAt: string | null;
  slug: string;
  content: string;
  categoryName?: string | null;
  /** Idioma del texto: los títulos fijos, fechas y citas del PDF se escriben en ese idioma. */
  locale?: string;
  /** URL pública del artículo en ese idioma (para las citas). */
  url?: string;
  /** Si el texto es una traducción automática, el idioma del original. */
  machineTranslatedFrom?: string | null;
}

// ─── Textos fijos del PDF por idioma ──────────────────────────────
interface PdfLabels {
  magazineHeader: string;
  magazine: string;
  legalNotice: string;
  attribution: string;
  howToCite: string;
  apa: string;
  chicago: string;
  turabian: string;
  translationNote: (sourceLanguage: string) => string;
  languages: Record<string, string>;
}

const PDF_LABELS: Record<string, PdfLabels> = {
  es: {
    magazineHeader: 'REVISTA CONOZCA',
    magazine: 'Revista Conozca',
    legalNotice: 'AVISO LEGAL',
    attribution: 'Este artículo es propiedad intelectual de Revista Conozca, publicación oficial del Servicio de Educación Cristiana de las Asambleas de Dios en América Latina.',
    howToCite: 'CÓMO CITAR ESTE ARTÍCULO',
    apa: 'APA (7ª ed.)',
    chicago: 'Chicago (17ª ed.)',
    turabian: 'Turabian',
    translationNote: (src) => `Traducción automática del original en ${src}. El texto original puede diferir en matices.`,
    languages: { es: 'español', en: 'inglés', fr: 'francés', pt: 'portugués' },
  },
  en: {
    magazineHeader: 'CONOZCA MAGAZINE',
    magazine: 'Revista Conozca',
    legalNotice: 'LEGAL NOTICE',
    attribution: 'This article is the intellectual property of Revista Conozca, the official publication of the Christian Education Service of the Assemblies of God in Latin America.',
    howToCite: 'HOW TO CITE THIS ARTICLE',
    apa: 'APA (7th ed.)',
    chicago: 'Chicago (17th ed.)',
    turabian: 'Turabian',
    translationNote: (src) => `Machine translation of the original in ${src}. The original text may differ in nuance.`,
    languages: { es: 'Spanish', en: 'English', fr: 'French', pt: 'Portuguese' },
  },
  fr: {
    magazineHeader: 'REVUE CONOZCA',
    magazine: 'Revista Conozca',
    legalNotice: 'MENTIONS LÉGALES',
    attribution: 'Cet article est la propriété intellectuelle de la Revista Conozca, publication officielle du Service d’éducation chrétienne des Assemblées de Dieu en Amérique latine.',
    howToCite: 'COMMENT CITER CET ARTICLE',
    apa: 'APA (7e éd.)',
    chicago: 'Chicago (17e éd.)',
    turabian: 'Turabian',
    translationNote: (src) => `Traduction automatique de l’original en ${src}. Le texte original peut différer par ses nuances.`,
    languages: { es: 'espagnol', en: 'anglais', fr: 'français', pt: 'portugais' },
  },
  pt: {
    magazineHeader: 'REVISTA CONOZCA',
    magazine: 'Revista Conozca',
    legalNotice: 'AVISO LEGAL',
    attribution: 'Este artigo é propriedade intelectual da Revista Conozca, publicação oficial do Serviço de Educação Cristã das Assembleias de Deus na América Latina.',
    howToCite: 'COMO CITAR ESTE ARTIGO',
    apa: 'APA (7ª ed.)',
    chicago: 'Chicago (17ª ed.)',
    turabian: 'Turabian',
    translationNote: (src) => `Tradução automática do original em ${src}. O texto original pode diferir em nuances.`,
    languages: { es: 'espanhol', en: 'inglês', fr: 'francês', pt: 'português' },
  },
};

// ─── APA Constants ────────────────────────────────────────────────
const PAGE_W = 210;
const PAGE_H = 297;
const ML = 25.4;          // 1 inch left margin
const MR = 25.4;          // 1 inch right margin
const MT = 25.4;          // 1 inch top margin
const MB = 25.4;          // 1 inch bottom margin
const CW = PAGE_W - ML - MR;    // content width
const INDENT = 12.7;      // 0.5 inch first-line indent
const LH = 8.5;           // ~double-spaced 12pt (12pt × 2 × 0.353mm)
const LH_TIGHT = 5.0;     // single-spaced for headers/meta
const FONT_BODY = 12;
const WATERMARK = 'CONOZCA';

// ─── HTML Block Parser ────────────────────────────────────────────
type TextBlockType = 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'blockquote' | 'li';
interface TextBlock { type: TextBlockType; text: string; align?: 'left' | 'center' | 'right' }
interface ImageBlock { type: 'img'; src: string; width: number | null; height: number | null }
interface TableCell {
  text: string;
  colspan: number;
  rowspan: number;
  header: boolean;
  bg: [number, number, number] | null;
  color: [number, number, number] | null;
  bold: boolean;
  align: 'left' | 'center' | 'right';
  valign: 'top' | 'middle' | 'bottom';
}
interface TableBlock { type: 'table'; rows: TableCell[][] }
type Block = TextBlock | ImageBlock | TableBlock;

/** Convierte "rgb(1, 2, 3)", "rgba(...)" o "#abc123" a RGB. Ignora colores transparentes. */
function parseCssColor(value: string | null | undefined): [number, number, number] | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{6})$/.exec(v);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const short = /^#([0-9a-f]{3})$/.exec(v);
  if (short) return short[1].split('').map(c => parseInt(c + c, 16)) as [number, number, number];
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/.exec(v);
  if (rgb) {
    if (rgb[4] !== undefined && Number(rgb[4]) === 0) return null;
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return null;
}

function blockAlign(el: HTMLElement): TextBlock['align'] {
  const a = el.style?.textAlign;
  return a === 'center' || a === 'right' ? a : undefined;
}

/** Texto de un nodo respetando saltos entre párrafos, ítems y <br>. */
function textWithBreaks(el: HTMLElement): string {
  const parts: string[] = [];
  let current = '';
  const flush = () => {
    const t = current.replace(/[ \t\r\n]+/g, ' ').trim();
    if (t) parts.push(t);
    current = '';
  };
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { current += node.textContent ?? ''; return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = (node as HTMLElement).tagName.toLowerCase();
    if (tag === 'br') { flush(); return; }
    const isBlock = /^(p|div|li|h[1-6]|blockquote|tr|ul|ol)$/.test(tag);
    if (isBlock) flush();
    if (tag === 'li') current += '• ';
    for (const c of Array.from(node.childNodes)) visit(c);
    if (isBlock) flush();
  };
  visit(el);
  flush();
  return parts.join('\n');
}

function parseTable(table: HTMLTableElement): TableBlock | null {
  const rows: TableCell[][] = [];
  for (const tr of Array.from(table.rows)) {
    const cells: TableCell[] = [];
    for (const cell of Array.from(tr.cells)) {
      const style = cell.style;
      const firstBlock = cell.querySelector('p,h1,h2,h3,h4,h5,h6') as HTMLElement | null;
      const align = (style.textAlign || firstBlock?.style.textAlign || '') as string;
      const text = textWithBreaks(cell);
      const allBold = !!text && Array.from(cell.querySelectorAll('strong,b'))
        .reduce((n, b) => n + (b.textContent ?? '').replace(/\s+/g, '').length, 0) >= text.replace(/\s+/g, '').replace(/•/g, '').length;
      cells.push({
        text,
        colspan: Math.max(1, cell.colSpan || 1),
        rowspan: Math.max(1, cell.rowSpan || 1),
        header: cell.tagName.toLowerCase() === 'th',
        bg: parseCssColor(style.backgroundColor),
        color: parseCssColor(style.color),
        bold: cell.tagName.toLowerCase() === 'th' || allBold,
        align: align === 'center' || align === 'right' ? align : 'left',
        valign: style.verticalAlign === 'middle' || style.verticalAlign === 'bottom' ? style.verticalAlign : 'top',
      });
    }
    if (cells.length) rows.push(cells);
  }
  return rows.length ? { type: 'table', rows } : null;
}

function imageBlock(img: HTMLImageElement): ImageBlock | null {
  const src = img.getAttribute('src');
  if (!src) return null;
  const w = Number(img.getAttribute('width'));
  const h = Number(img.getAttribute('height'));
  return { type: 'img', src, width: w > 0 ? w : null, height: h > 0 ? h : null };
}

function parseBlocks(html: string): Block[] {
  const div = document.createElement('div');
  div.innerHTML = html;
  const blocks: Block[] = [];

  const MAP: Record<string, TextBlockType> = {
    p: 'p', h1: 'h1', h2: 'h2', h3: 'h3',
    h4: 'h4', h5: 'h4', h6: 'h4',
    blockquote: 'blockquote', li: 'li',
  };

  function walk(node: Node, listPrefix?: string) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'table') {
      const t = parseTable(el as HTMLTableElement);
      if (t) blocks.push(t);
      return;
    }
    if (tag === 'img') {
      const b = imageBlock(el as HTMLImageElement);
      if (b) blocks.push(b);
      return;
    }
    if (tag === 'ol' || tag === 'ul') {
      let i = 0;
      for (const child of Array.from(el.children)) {
        if (child.tagName.toLowerCase() === 'li') i++;
        walk(child, tag === 'ol' ? `${i}.` : '•');
      }
      return;
    }

    const type = MAP[tag];
    // Bloques que contienen tablas, imágenes o listas anidadas: se recorren sus hijos
    // para no perder esos elementos dentro de un único bloque de texto.
    if (type && el.querySelector('table, img, ul, ol')) {
      let buffer = '';
      const flushText = () => {
        const t = buffer.replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ type, text: type === 'li' ? `${listPrefix ?? '•'} ${t}` : t, align: blockAlign(el) });
        buffer = '';
      };
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).matches('table, img, ul, ol')) {
          flushText();
          walk(child);
        } else if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).querySelector('table, img')) {
          flushText();
          walk(child);
        } else {
          buffer += child.textContent ?? '';
        }
      }
      flushText();
      return;
    }

    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (type) {
      if (text) blocks.push({ type, text: type === 'li' ? `${listPrefix ?? '•'} ${text}` : text, align: blockAlign(el) });
      return;
    }
    for (const child of Array.from(el.childNodes)) walk(child, listPrefix);
  }

  for (const child of Array.from(div.childNodes)) walk(child);

  // Fallback: if no blocks parsed, split plain text by newlines
  if (blocks.length === 0) {
    const plain = (div.textContent ?? '').trim();
    for (const p of plain.split(/\n\s*\n/).filter(Boolean)) {
      blocks.push({ type: 'p', text: p.replace(/\s+/g, ' ').trim() });
    }
  }
  return blocks;
}

// ─── Imágenes ─────────────────────────────────────────────────────
interface LoadedImage { data: string; width: number; height: number }

const PDF_IMAGE_MAX_PX = 1600;

async function fetchImageBlob(src: string): Promise<Blob | null> {
  const absolute = new URL(src, window.location.href);
  const sameOrigin = absolute.origin === window.location.origin || absolute.protocol === 'data:';
  const attempts = sameOrigin
    ? [absolute.href]
    // Primero directo (si el bucket tiene CORS); si no, a través del proxy propio
    : [absolute.href, `/api/pdf-image?url=${encodeURIComponent(absolute.href)}`];
  for (const url of attempts) {
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) continue;
      const blob = await res.blob();
      if (blob.type.startsWith('image/') || blob.type === '') return blob;
    } catch {
      // probar con la siguiente opción
    }
  }
  return null;
}

/** Descarga la imagen y la normaliza a JPEG (jsPDF no admite WebP), con fondo blanco. */
async function loadImageForPdf(src: string): Promise<LoadedImage | null> {
  const blob = await fetchImageBlob(src);
  if (!blob) return null;
  let bitmap: ImageBitmap | HTMLImageElement;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      const img = new window.Image();
      img.src = url;
      await img.decode();
      bitmap = img;
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const natW = bitmap instanceof HTMLImageElement ? bitmap.naturalWidth : bitmap.width;
  const natH = bitmap instanceof HTMLImageElement ? bitmap.naturalHeight : bitmap.height;
  if (!natW || !natH) return null;
  const scale = Math.min(1, PDF_IMAGE_MAX_PX / natW);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(natW * scale);
  canvas.height = Math.round(natH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if ('close' in bitmap) bitmap.close();
  return { data: canvas.toDataURL('image/jpeg', 0.88), width: natW, height: natH };
}

// ─── Helpers ──────────────────────────────────────────────────────
function formatDate(d: string, locale = 'es') {
  return new Date(d).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

// ─── Soporte de griego (koiné) ─────────────────────────────────────
// La fuente "times" embebida en jsPDF es una de las 14 fuentes estándar de PDF
// (codificación WinAnsi/Latin-1) y no tiene glifos griegos: cualquier palabra en
// griego (incluido el griego politónico usado en textos koiné/bíblicos, con
// acentos y espíritus) se pierde o sale en blanco al exportar. "Cardo" es una
// fuente pensada para clasicistas con cobertura completa de griego politónico
// (bloques Unicode 0370–03FF y 1F00–1FFF), así que la usamos como reemplazo
// puntual en cualquier bloque de texto que contenga caracteres griegos.
const GREEK_RE = /[Ͱ-Ͽἀ-῿]/;
function containsGreek(text: string): boolean {
  return GREEK_RE.test(text);
}

const GREEK_FONT = 'Cardo';
// Cardo no tiene variante bold-italic en Google Fonts; la más cercana es bold.
const GREEK_STYLE_MAP: Record<string, 'normal' | 'bold' | 'italic'> = {
  normal: 'normal',
  bold: 'bold',
  italic: 'italic',
  bolditalic: 'bold',
};

let greekFontPromise: Promise<boolean> | null = null;

async function fetchFontAsBase64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo cargar la fuente ${url}`);
  const buffer = await res.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** Registra la fuente Cardo en el documento (una sola vez por sesión). Devuelve false si falla, para poder seguir generando el PDF sin romper la exportación. */
async function ensureGreekFont(doc: jsPDF): Promise<boolean> {
  if (!greekFontPromise) {
    greekFontPromise = (async () => {
      try {
        const [regular, bold, italic] = await Promise.all([
          fetchFontAsBase64('/fonts/Cardo-Regular.ttf'),
          fetchFontAsBase64('/fonts/Cardo-Bold.ttf'),
          fetchFontAsBase64('/fonts/Cardo-Italic.ttf'),
        ]);
        doc.addFileToVFS('Cardo-Regular.ttf', regular);
        doc.addFont('Cardo-Regular.ttf', GREEK_FONT, 'normal');
        doc.addFileToVFS('Cardo-Bold.ttf', bold);
        doc.addFont('Cardo-Bold.ttf', GREEK_FONT, 'bold');
        doc.addFileToVFS('Cardo-Italic.ttf', italic);
        doc.addFont('Cardo-Italic.ttf', GREEK_FONT, 'italic');
        return true;
      } catch (err) {
        console.error('No se pudo cargar la fuente para griego (Cardo):', err);
        return false;
      }
    })();
  }
  return greekFontPromise;
}

// ─── Watermark ────────────────────────────────────────────────────
function addWatermark(doc: jsPDF) {
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.saveGraphicsState();
    // @ts-expect-error jsPDF internal
    doc.setGState(new doc.GState({ opacity: 0.05 }));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(72);
    doc.setTextColor(120, 120, 120);
    for (const y of [PAGE_H * 0.3, PAGE_H * 0.65]) {
      doc.text(WATERMARK, PAGE_W / 2, y, { align: 'center', angle: 45 });
    }
    doc.restoreGraphicsState();
  }
}

// ─── Page Numbers ─────────────────────────────────────────────────
function addPageNumbers(doc: jsPDF, shortTitle: string, greekFontReady: boolean) {
  const total = doc.getNumberOfPages();
  const runningHead = shortTitle.toUpperCase();
  const useGreekFont = greekFontReady && containsGreek(runningHead);
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFont(useGreekFont ? GREEK_FONT : 'times', 'normal');
    doc.setFontSize(12);
    doc.setTextColor(80, 80, 80);
    // Running head (left) + page number (right)
    doc.text(runningHead, ML, 15);
    doc.text(String(i), PAGE_W - MR, 15, { align: 'right' });
  }
}

// ─── Main Generator ───────────────────────────────────────────────
export async function generateArticlePdf(data: PdfArticleData): Promise<void> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = MT;
  const locale = data.locale && PDF_LABELS[data.locale] ? data.locale : 'es';
  const L = PDF_LABELS[locale];
  doc.setLanguage(({ es: 'es', en: 'en-US', fr: 'fr', pt: 'pt-BR' } as const)[locale as 'es' | 'en' | 'fr' | 'pt']);
  doc.setProperties({ title: data.title, author: data.authorName ?? L.magazine, subject: L.magazine });

  // Si el artículo tiene alguna palabra en griego, precargamos Cardo antes de
  // escribir nada: jsPDF necesita la fuente ya registrada en el momento de
  // llamar a setFont/splitTextToSize, no se puede agregar "sobre la marcha".
  const articleHasGreek = containsGreek(data.title)
    || containsGreek(data.content)
    || containsGreek(data.authorName ?? '');
  const greekFontReady = articleHasGreek ? await ensureGreekFont(doc) : false;

  // ── Core write helpers ──
  const checkBreak = (space: number) => {
    if (y + space > PAGE_H - MB) { doc.addPage(); y = MT; }
  };

  /** Elige "times" o, si el texto trae griego y la fuente cargó bien, "Cardo". */
  const resolveFont = (text: string, style: 'normal' | 'bold' | 'italic' | 'bolditalic') => {
    if (greekFontReady && containsGreek(text)) {
      return { family: GREEK_FONT, style: GREEK_STYLE_MAP[style] };
    }
    return { family: 'times', style };
  };

  /** Write left-aligned wrapped text, return final y */
  const write = (
    text: string,
    size: number,
    style: 'normal' | 'bold' | 'italic' | 'bolditalic' = 'normal',
    color: [number, number, number] = [30, 30, 30],
    lh = LH,
    xOffset = 0,
    maxW = CW,
  ) => {
    const font = resolveFont(text, style);
    doc.setFont(font.family, font.style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, maxW) as string[];
    for (const line of lines) {
      checkBreak(lh);
      doc.text(line, ML + xOffset, y);
      y += lh;
    }
  };

  /** Write centered text */
  const writeCenter = (
    text: string,
    size: number,
    style: 'normal' | 'bold' | 'italic' = 'normal',
    color: [number, number, number] = [30, 30, 30],
    lh = LH_TIGHT,
  ) => {
    const font = resolveFont(text, style);
    doc.setFont(font.family, font.style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, CW) as string[];
    for (const line of lines) {
      checkBreak(lh);
      doc.text(line, PAGE_W / 2, y, { align: 'center' });
      y += lh;
    }
  };

  /** APA body paragraph — first-line indent 0.5in, double-spaced */
  const writeParagraph = (text: string) => {
    const font = resolveFont(text, 'normal');
    doc.setFont(font.family, font.style);
    doc.setFontSize(FONT_BODY);
    doc.setTextColor(30, 30, 30);
    const lines = doc.splitTextToSize(text, CW) as string[];
    for (let i = 0; i < lines.length; i++) {
      checkBreak(LH);
      doc.text(lines[i], i === 0 ? ML + INDENT : ML, y);
      y += LH;
    }
    y += LH * 0.5; // half-line gap between paragraphs
  };

  // ══════════════════════════════════════════════════════════════
  // 1. RUNNING HEAD PLACEHOLDER + TITLE BLOCK (APA title page style)
  // ══════════════════════════════════════════════════════════════
  // Magazine header
  doc.setFont('times', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(180, 140, 60);
  doc.text(L.magazineHeader, ML, y);
  doc.setDrawColor(180, 140, 60);
  doc.setLineWidth(0.4);
  doc.line(ML, y + 2, PAGE_W - MR, y + 2);
  y += 12;

  // APA Title — centered, bold, 14pt
  writeCenter(data.title, 14, 'bold', [20, 20, 20], 8);
  y += 4;

  // Author — centered, normal
  if (data.authorName) {
    writeCenter(data.authorName, FONT_BODY, 'normal', [60, 60, 60], LH_TIGHT);
  }

  // Affiliation line — Revista Conozca
  writeCenter(L.magazine, FONT_BODY, 'italic', [100, 100, 100], LH_TIGHT);

  // Date & category
  const meta: string[] = [];
  if (data.publishedAt) meta.push(formatDate(data.publishedAt, locale));
  if (data.categoryName) meta.push(data.categoryName);
  if (meta.length) {
    writeCenter(meta.join('  ·  '), 10, 'normal', [120, 120, 120], LH_TIGHT);
  }
  if (data.machineTranslatedFrom && data.machineTranslatedFrom !== locale) {
    y += 2;
    const src = L.languages[data.machineTranslatedFrom] ?? data.machineTranslatedFrom;
    writeCenter(L.translationNote(src), 9, 'italic', [140, 110, 50], 4.5);
  }
  y += 8;

  // Separator
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.3);
  doc.line(ML, y, PAGE_W - MR, y);
  y += 10;

  // ══════════════════════════════════════════════════════════════
  // 2. BODY CONTENT — APA formatted blocks
  // ══════════════════════════════════════════════════════════════
  const blocks = parseBlocks(data.content);

  // Las imágenes se descargan todas juntas antes de escribir el PDF
  const imageSources = Array.from(new Set(blocks.filter((b): b is ImageBlock => b.type === 'img').map(b => b.src)));
  const loadedImages = new Map<string, LoadedImage | null>(
    await Promise.all(imageSources.map(async src => [src, await loadImageForPdf(src).catch(() => null)] as const)),
  );

  const PX_TO_MM = 25.4 / 96;
  const writeImage = (block: ImageBlock) => {
    const img = loadedImages.get(block.src);
    if (!img) return;
    // Tamaño de presentación: el del HTML (o el natural), sin superar el ancho del texto ni una página
    const displayW = (block.width ?? img.width) * PX_TO_MM;
    let w = Math.min(CW, displayW);
    let h = w * (img.height / img.width);
    const maxH = PAGE_H - MT - MB - 10;
    if (h > maxH) { h = maxH; w = h * (img.width / img.height); }
    y += LH * 0.25;
    checkBreak(h);
    doc.addImage(img.data, 'JPEG', ML + (CW - w) / 2, y, w, h, undefined, 'FAST');
    y += h + LH * 0.5;
  };

  const writeTable = (block: TableBlock) => {
    const FS = 10;
    const TLH = 4.6;
    const PAD = 1.8;

    // 1. Ubicar celdas en una grilla (respetando colspan/rowspan)
    type Placed = { cell: TableCell; row: number; col: number };
    const placed: Placed[] = [];
    const occupied: boolean[][] = [];
    let nCols = 0;
    block.rows.forEach((cells, r) => {
      occupied[r] = occupied[r] ?? [];
      let c = 0;
      for (const cell of cells) {
        while (occupied[r][c]) c++;
        placed.push({ cell, row: r, col: c });
        for (let dr = 0; dr < cell.rowspan; dr++) {
          occupied[r + dr] = occupied[r + dr] ?? [];
          for (let dc = 0; dc < cell.colspan; dc++) occupied[r + dr][c + dc] = true;
        }
        c += cell.colspan;
        nCols = Math.max(nCols, c);
      }
    });
    const nRows = block.rows.length;
    if (!nCols) return;

    const setCellFont = (cell: TableCell) => {
      const f = resolveFont(cell.text, cell.bold ? 'bold' : 'normal');
      doc.setFont(f.family, f.style);
      doc.setFontSize(FS);
    };

    // 2. Anchos de columna: mínimo (palabra más larga) y deseado (texto en una línea)
    const minW = new Array(nCols).fill(6);
    const maxW = new Array(nCols).fill(6);
    for (const { cell, col } of placed) {
      if (cell.colspan !== 1) continue;
      setCellFont(cell);
      const lines = cell.text.split('\n');
      const longestWord = Math.max(0, ...cell.text.split(/\s+/).map(w => doc.getTextWidth(w)));
      const longestLine = Math.max(0, ...lines.map(l => doc.getTextWidth(l)));
      minW[col] = Math.max(minW[col], Math.min(longestWord + 1, CW / 2) + PAD * 2);
      maxW[col] = Math.max(maxW[col], longestLine + 1 + PAD * 2);
    }
    const sumMin = minW.reduce((a, b) => a + b, 0);
    const sumMax = maxW.reduce((a, b) => a + b, 0);
    let widths: number[];
    if (sumMax <= CW) widths = maxW.map(w => (w * CW) / sumMax);
    else if (sumMin >= CW) widths = minW.map(w => (w * CW) / sumMin);
    else {
      const k = (CW - sumMin) / (sumMax - sumMin);
      widths = minW.map((w, i) => w + (maxW[i] - w) * k);
    }
    const colX = widths.reduce<number[]>((acc, w, i) => { acc.push(acc[i] + w); return acc; }, [ML]);

    // 3. Altos de fila
    const cellLines = new Map<Placed, string[]>();
    const rowH = new Array(nRows).fill(TLH + PAD * 2);
    for (const p of placed) {
      setCellFont(p.cell);
      const w = colX[Math.min(nCols, p.col + p.cell.colspan)] - colX[p.col] - PAD * 2;
      const lines = p.cell.text ? (doc.splitTextToSize(p.cell.text, Math.max(2, w)) as string[]) : [];
      cellLines.set(p, lines);
      if (p.cell.rowspan === 1) rowH[p.row] = Math.max(rowH[p.row], lines.length * TLH + PAD * 2);
    }
    for (const p of placed) {
      if (p.cell.rowspan === 1) continue;
      const need = (cellLines.get(p)?.length ?? 0) * TLH + PAD * 2;
      const last = Math.min(nRows - 1, p.row + p.cell.rowspan - 1);
      let have = 0;
      for (let r = p.row; r <= last; r++) have += rowH[r];
      if (need > have) rowH[last] += need - have;
    }

    // 4. Grupos de filas inseparables (unidas por rowspan) y filas de encabezado repetibles
    const groups: Array<[number, number]> = [];
    for (let r = 0; r < nRows;) {
      let end = r;
      for (let i = r; i <= end; i++) {
        for (const p of placed) if (p.row === i) end = Math.max(end, Math.min(nRows - 1, p.row + p.cell.rowspan - 1));
      }
      groups.push([r, end]);
      r = end + 1;
    }
    let headerRows = 0;
    while (headerRows < nRows && block.rows[headerRows].every(c => c.header && c.rowspan === 1)) headerRows++;
    if (headerRows === nRows) headerRows = 0;

    const drawRows = (from: number, to: number, top: number) => {
      const rowTop: number[] = [];
      let acc = top;
      for (let r = from; r <= to; r++) { rowTop[r] = acc; acc += rowH[r]; }
      for (const p of placed) {
        if (p.row < from || p.row > to) continue;
        const x = colX[p.col];
        const w = colX[Math.min(nCols, p.col + p.cell.colspan)] - x;
        const last = Math.min(to, p.row + p.cell.rowspan - 1);
        let h = 0;
        for (let r = p.row; r <= last; r++) h += rowH[r];
        const cy = rowTop[p.row];
        const bg = p.cell.bg ?? (p.cell.header ? [242, 242, 242] as [number, number, number] : null);
        if (bg) { doc.setFillColor(...bg); doc.rect(x, cy, w, h, 'F'); }
        doc.setDrawColor(150, 150, 150);
        doc.setLineWidth(0.2);
        doc.rect(x, cy, w, h, 'S');
        const lines = cellLines.get(p) ?? [];
        setCellFont(p.cell);
        // Texto claro sobre fondo oscuro si la celda no define color
        const dark = bg ? (bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114) < 120 : false;
        doc.setTextColor(...(p.cell.color ?? (dark ? [255, 255, 255] : [30, 30, 30]) as [number, number, number]));
        const textH = lines.length * TLH;
        let ty = cy + PAD + TLH * 0.75;
        if (p.cell.valign === 'middle') ty = cy + (h - textH) / 2 + TLH * 0.75;
        else if (p.cell.valign === 'bottom') ty = cy + h - PAD - textH + TLH * 0.75;
        for (const line of lines) {
          if (p.cell.align === 'center') doc.text(line, x + w / 2, ty, { align: 'center' });
          else if (p.cell.align === 'right') doc.text(line, x + w - PAD, ty, { align: 'right' });
          else doc.text(line, x + PAD, ty);
          ty += TLH;
        }
      }
      return acc;
    };

    const headerH = rowH.slice(0, headerRows).reduce((a, b) => a + b, 0);
    y += LH * 0.25;
    for (const [from, to] of groups) {
      const gh = rowH.slice(from, to + 1).reduce((a, b) => a + b, 0);
      if (y + gh > PAGE_H - MB && y > MT + 1) {
        doc.addPage();
        y = MT;
        if (headerRows && from >= headerRows) y = drawRows(0, headerRows - 1, y);
      }
      // Un grupo más alto que una página se dibuja fila por fila
      if (gh > PAGE_H - MT - MB - headerH) {
        for (let r = from; r <= to; r++) {
          if (y + rowH[r] > PAGE_H - MB && y > MT + 1) { doc.addPage(); y = MT; }
          y = drawRows(r, r, y);
        }
      } else {
        y = drawRows(from, to, y);
      }
    }
    y += LH * 0.75;
  };

  for (const block of blocks) {
    if (block.type === 'img') { writeImage(block); continue; }
    if (block.type === 'table') { writeTable(block); continue; }
    if (block.type === 'p' && block.align) {
      // Párrafo centrado o alineado a la derecha en el original
      const font = resolveFont(block.text, 'normal');
      doc.setFont(font.family, font.style);
      doc.setFontSize(FONT_BODY);
      doc.setTextColor(30, 30, 30);
      for (const line of doc.splitTextToSize(block.text, CW) as string[]) {
        checkBreak(LH);
        if (block.align === 'center') doc.text(line, PAGE_W / 2, y, { align: 'center' });
        else doc.text(line, PAGE_W - MR, y, { align: 'right' });
        y += LH;
      }
      y += LH * 0.5;
      continue;
    }
    switch (block.type) {
      case 'h1':
        // APA Level 1: centered, bold
        checkBreak(LH + 4);
        y += LH * 0.5;
        writeCenter(block.text, FONT_BODY, 'bold', [20, 20, 20], LH_TIGHT);
        y += LH * 0.5;
        break;

      case 'h2':
        // APA Level 2: flush left, bold
        checkBreak(LH + 4);
        y += LH * 0.5;
        write(block.text, FONT_BODY, 'bold', [20, 20, 20], LH_TIGHT);
        y += LH * 0.5;
        break;

      case 'h3':
        // APA Level 3: flush left, bold italic
        checkBreak(LH + 4);
        y += LH * 0.3;
        write(block.text, FONT_BODY, 'bolditalic', [40, 40, 40], LH_TIGHT);
        y += LH * 0.3;
        break;

      case 'h4':
        // APA Level 4: indented, bold, ends naturally
        checkBreak(LH);
        write(block.text, FONT_BODY, 'bold', [40, 40, 40], LH_TIGHT, INDENT, CW - INDENT);
        break;

      case 'blockquote':
        // APA block quote: indented 1 inch both sides, no indent
        checkBreak(LH);
        y += LH * 0.25;
        write(block.text, FONT_BODY, 'normal', [60, 60, 60], LH, INDENT, CW - INDENT * 2);
        y += LH * 0.25;
        break;

      case 'li':
        checkBreak(LH);
        write(block.text, FONT_BODY, 'normal', [30, 30, 30], LH, INDENT * 0.5, CW - INDENT * 0.5);
        break;

      case 'p':
      default:
        writeParagraph(block.text);
        break;
    }
  }

  y += LH;

  // ══════════════════════════════════════════════════════════════
  // 3. LEGAL NOTICE
  // ══════════════════════════════════════════════════════════════
  checkBreak(30);
  doc.setDrawColor(180, 140, 60);
  doc.setLineWidth(0.4);
  doc.line(ML, y, PAGE_W - MR, y);
  y += 6;
  write(L.legalNotice, 9, 'bold', [180, 140, 60], LH_TIGHT);
  y += 2;
  write(L.attribution, 9, 'italic', [100, 100, 100], 4.5);
  y += 8;

  // ══════════════════════════════════════════════════════════════
  // 4. CITATIONS
  // ══════════════════════════════════════════════════════════════
  checkBreak(50);
  const siteUrl = typeof window !== 'undefined' ? window.location.origin : 'https://conozca.org';
  const citationData: CitationData = {
    title: data.title, authorName: data.authorName,
    publishedAt: data.publishedAt, slug: data.slug, siteUrl,
    url: data.url, locale,
  };
  const citations = generateAllCitations(citationData);

  write(L.howToCite, 10, 'bold', [20, 20, 20], LH_TIGHT);
  y += 4;
  for (const { label, text } of [
    { label: L.apa, text: citations.apa },
    { label: L.chicago, text: citations.chicago },
    { label: L.turabian, text: citations.turabian },
  ]) {
    checkBreak(18);
    write(label, 9, 'bold', [80, 80, 80], LH_TIGHT);
    y += 1;
    write(text, 9, 'normal', [60, 60, 60], 4.5);
    y += 5;
  }

  // ══════════════════════════════════════════════════════════════
  // 5. WATERMARK + PAGE NUMBERS
  // ══════════════════════════════════════════════════════════════
  addWatermark(doc);
  const shortTitle = data.title.length > 50 ? data.title.slice(0, 50) : data.title;
  addPageNumbers(doc, shortTitle, greekFontReady);

  const safeSlug = data.slug.replace(/[^a-z0-9-]/gi, '_');
  doc.save(`conozca-${safeSlug}${locale === 'es' ? '' : `-${locale}`}.pdf`);
}
