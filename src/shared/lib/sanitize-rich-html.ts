import sanitizeHtml from 'sanitize-html';

// ─── Estilos en línea permitidos ──────────────────────────────────
// sanitize-html solo puede filtrar estilos con postcss (pesado en el navegador), así que
// se filtran acá a mano: cada propiedad se acepta solo si el valor completo coincide con
// su patrón (sin url(), expression(), etc.). Todo lo demás se descarta.
const COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
const ALIGN = /^(left|right|center|justify)$/i;
const VALIGN = /^(top|middle|bottom)$/i;
const LENGTH = /^\d{1,5}(\.\d+)?(px|%)$/i;

const STYLE_RULES: Record<string, Record<string, RegExp>> = {
  p: { 'text-align': ALIGN },
  h1: { 'text-align': ALIGN }, h2: { 'text-align': ALIGN }, h3: { 'text-align': ALIGN },
  h4: { 'text-align': ALIGN }, h5: { 'text-align': ALIGN }, h6: { 'text-align': ALIGN },
  li: { 'text-align': ALIGN },
  td: { 'background-color': COLOR, color: COLOR, 'text-align': ALIGN, 'vertical-align': VALIGN },
  th: { 'background-color': COLOR, color: COLOR, 'text-align': ALIGN, 'vertical-align': VALIGN },
  table: { width: LENGTH, 'min-width': LENGTH },
  col: { width: LENGTH, 'min-width': LENGTH },
};

function filterStyle(tagName: string, style: string | undefined): string | undefined {
  const rules = STYLE_RULES[tagName];
  if (!rules || !style) return undefined;
  const kept: string[] = [];
  for (const decl of style.split(';')) {
    const idx = decl.indexOf(':');
    if (idx < 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    const rule = rules[prop];
    if (rule && rule.test(value)) kept.push(`${prop}: ${value}`);
  }
  return kept.length ? kept.join('; ') : undefined;
}

/** Aplica el filtro de estilos y conserva el resto de los atributos. */
function withSafeStyle(tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Attributes {
  const { style, ...rest } = attribs;
  const safe = filterStyle(tagName, style);
  return safe ? { ...rest, style: safe } : rest;
}

const styled = (tagName: string, attribs: sanitizeHtml.Attributes) => ({ tagName, attribs: withSafeStyle(tagName, attribs) });

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'br',
    'strong', 'em', 'u', 's',
    'blockquote',
    'ul', 'ol', 'li',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'a', 'img',
    'hr', 'code', 'pre',
    'span',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col', 'caption',
  ],
  allowedAttributes: {
    a: ['href', 'name', 'target', 'rel'],
    img: ['src', 'srcset', 'sizes', 'alt', 'title', 'width', 'height', 'loading', 'decoding'],
    td: ['colspan', 'rowspan', 'colwidth', 'style'],
    th: ['colspan', 'rowspan', 'colwidth', 'style', 'scope'],
    col: ['span', 'style'],
    table: ['style'],
    p: ['style'], li: ['style'],
    h1: ['style'], h2: ['style'], h3: ['style'], h4: ['style'], h5: ['style'], h6: ['style'],
  },
  // Convertir <div> a <p> para normalizar artículos migrados de WordPress
  transformTags: {
    div: 'p',
    // Estilos en línea: solo alineación y colores de celda (ver STYLE_RULES)
    p: styled, li: styled, td: styled, th: styled, table: styled, col: styled,
    h1: styled, h2: styled, h3: styled, h4: styled, h5: styled, h6: styled,
    // Carga diferida de imágenes por defecto, para no frenar la carga inicial del artículo
    img: (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, loading: attribs.loading || 'lazy', decoding: attribs.decoding || 'async' },
    }),
  },
  // Descartar imágenes cuyo src fue eliminado por no ser seguro
  exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
  disallowedTagsMode: 'discard',
  selfClosing: [...sanitizeHtml.defaults.selfClosing, 'col'],
  parseStyleAttributes: false,
};

/** Normaliza HTML para garantizar párrafos visibles en todos los artículos */
function normalizeHtml(html: string): string {
  // 1. Convertir dobles <br> (separadores de párrafo de WordPress) en </p><p>
  let result = html.replace(/(<br\s*\/?>\s*){2,}/gi, '</p><p>');

  // 2. Si no hay elementos de bloque, el contenido es texto plano o solo <br> simples
  const hasBlock = /<(p|h[1-6]|blockquote|ul|ol|li|table|img)\b/i.test(result);

  if (!hasBlock) {
    // Dividir por saltos de línea dobles y envolver en <p>
    const paragraphs = result
      .split(/\n\s*\n|\r\n\s*\r\n/)
      .map(chunk => chunk.replace(/\n/g, ' ').trim())
      .filter(Boolean);

    if (paragraphs.length > 1) {
      result = paragraphs.map(p => `<p>${p}</p>`).join('');
    } else if (result.trim()) {
      // Todo el contenido en un solo bloque: envolver completo
      result = `<p>${result.replace(/\n/g, ' ').trim()}</p>`;
    }
  }

  return result;
}

export function sanitizeRichHtml(unsafeHtml: string): string {
  const sanitized = sanitizeHtml(unsafeHtml, SANITIZE_OPTIONS);
  return normalizeHtml(sanitized);
}