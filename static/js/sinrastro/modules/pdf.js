// PDF: análisis y limpieza con pdf-lib.
// Qué se elimina:
//  - Diccionario Info completo (Title, Author, Subject, Keywords, Creator, Producer, fechas y
//    cualquier clave personalizada). Eliminarlo es más limpio que dejar campos vacíos.
//  - Todos los streams XMP (/Metadata) del catálogo, páginas, imágenes y fuentes.
//  - /PieceInfo (datos privados de Illustrator/Acrobat) y /LastModified.
//  - Autor (/T) y fechas (/M, /CreationDate) de las anotaciones/comentarios.
//  - Objetos huérfanos de revisiones anteriores (actualizaciones incrementales).
//  - Identificador /ID del documento (se regenera aleatoriamente).

import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString,
  decodePDFRawStream,
} from '../../../vendor/pdf-lib/pdf-lib.mjs';
import { CleanError, ErrorCode } from '../core/errors.js';
import { computeFlags } from '../core/metadata.js';
import { parseXmp } from '../core/xmp.js';
import { bytesToLatin1, decodeUtf8, truncate } from '../core/utils.js';
import { detectAI } from './ai.js';

const N = (s) => PDFName.of(s);

const INFO_LABELS = {
  Title: ['descripcion', 'Título', false],
  Author: ['autoria', 'Autor', true],
  Subject: ['descripcion', 'Asunto', false],
  Keywords: ['descripcion', 'Palabras clave', false],
  Creator: ['software', 'Aplicación de origen (Creator)', false],
  Producer: ['software', 'Productor PDF (Producer)', false],
  CreationDate: ['fechas', 'Fecha de creación', false],
  ModDate: ['fechas', 'Fecha de modificación', false],
  Trapped: ['tecnico', 'Trapped', false],
};

// Anotaciones de marcado: su /T es el AUTOR del comentario (en widgets /T es el nombre del campo)
const MARKUP = new Set(['Text', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Stamp', 'Caret', 'Ink', 'FileAttachment', 'Sound', 'Redact', 'Popup']);

/** "D:20240131120000+01'00'" → Date legible */
function pdfDate(s) {
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?/.exec(s);
  if (!m) return s;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00', tz, th = '00', tm = '00'] = m;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${se}${tz && tz !== 'Z' && tz !== 'z' ? `${tz}${th}:${tm}` : 'Z'}`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? s : date.toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
}

function pdfValueToText(v) {
  if (!v) return '';
  if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
  if (v instanceof PDFName) return v.decodeText();
  return v.toString();
}

async function load(u8, forClean) {
  try {
    return await PDFDocument.load(u8, { ignoreEncryption: !forClean, updateMetadata: false, throwOnInvalidObject: false });
  } catch (e) {
    if (/encrypted/i.test(e.message)) throw new CleanError(ErrorCode.ENCRYPTED, 'El PDF está cifrado o protegido con contraseña. Quita la protección antes de limpiarlo.');
    throw new CleanError(ErrorCode.CORRUPT, `No se pudo leer el PDF: ${e.message}`);
  }
}

function getXmpText(stream) {
  try {
    const bytes = stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents();
    return decodeUtf8(bytes);
  } catch {
    return null;
  }
}

/** Recorre todos los objetos indirectos con su diccionario (los streams tienen .dict). */
function* dicts(ctx) {
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict) yield [ref, obj, obj];
    else if (obj instanceof PDFStream) yield [ref, obj.dict, obj];
  }
}

export async function analyzePdf(u8) {
  const doc = await load(u8, false);
  const ctx = doc.context;
  const items = [];
  const docFields = [];

  if (doc.isEncrypted) {
    items.push({ group: 'tecnico', label: 'Cifrado', value: 'Sí (no se puede limpiar sin quitar la protección)', sensitive: false, source: 'PDF' });
  }

  const info = ctx.lookup(ctx.trailerInfo.Info);
  if (info instanceof PDFDict) {
    for (const [k, v] of info.entries()) {
      const key = k.decodeText();
      let value = pdfValueToText(ctx.lookup(v) || v);
      if (!value) continue;
      if (/Date$/.test(key)) value = pdfDate(value);
      const [group, label, sensitive] = INFO_LABELS[key] || ['otros', `Campo personalizado «${key}»`, true];
      items.push({ group, label, value: truncate(value, 300), sensitive, source: 'Info', key });
      if (key === 'Producer' || key === 'Creator') docFields.push({ label, value, where: `PDF Info /${key}` });
    }
  }

  // XMP del catálogo y de otros objetos
  let xmp = null;
  let metaStreams = 0;
  let pieceInfo = 0;
  let annotAuthors = new Set();
  let annots = 0;
  let embedded = 0;
  for (const [, dict, obj] of dicts(ctx)) {
    const type = dict.get(N('Type'));
    if (type === N('Metadata') && obj instanceof PDFStream) {
      metaStreams++;
      if (!xmp) xmp = getXmpText(obj);
    }
    if (dict.has(N('PieceInfo'))) pieceInfo++;
    if (type === N('Filespec') || type === N('EmbeddedFile')) embedded++;
    const sub = dict.get(N('Subtype'));
    if (sub instanceof PDFName && MARKUP.has(sub.decodeText())) {
      annots++;
      const t = dict.lookup(N('T'));
      if (t instanceof PDFString || t instanceof PDFHexString) annotAuthors.add(t.decodeText());
    }
  }
  const x = parseXmp(xmp);
  items.push(...x.items);
  if (metaStreams) items.push({ group: 'otros', label: 'Streams XMP', value: `${metaStreams}`, sensitive: false, source: 'XMP' });
  if (pieceInfo) items.push({ group: 'software', label: 'PieceInfo (datos privados de la aplicación)', value: `${pieceInfo} objetos`, sensitive: false, source: 'PDF' });
  if (annots) items.push({ group: 'autoria', label: 'Comentarios / anotaciones', value: `${annots}${annotAuthors.size ? ` · autores: ${[...annotAuthors].join(', ')}` : ''}`, sensitive: annotAuthors.size > 0, source: 'PDF' });
  if (embedded) items.push({ group: 'otros', label: 'Archivos adjuntos', value: `${Math.ceil(embedded / 2)} (no se modifican; pueden tener sus propios metadatos)`, sensitive: false, source: 'PDF' });
  const id = ctx.trailerInfo.ID;
  if (id) items.push({ group: 'identificadores', label: 'Identificador del documento (/ID)', value: truncate(id.toString(), 80), sensitive: false, source: 'Trailer' });

  // Revisiones incrementales: cada una puede guardar metadatos antiguos
  const raw = bytesToLatin1(u8, Math.max(0, u8.length - 64 * 1024 * 1024));
  const revisions = (raw.match(/%%EOF/g) || []).length;
  if (revisions > 1) items.push({ group: 'otros', label: 'Revisiones guardadas', value: `${revisions} (las anteriores pueden conservar metadatos antiguos)`, sensitive: true, source: 'PDF' });
  // (xmp:CreatorTool lo analiza detectAI a partir del propio XMP)

  const rawMarkers = /c2pa/i.test(raw) && /jumb/.test(raw) ? [{ where: 'PDF (archivo asociado)', note: 'El PDF parece contener un manifiesto C2PA incrustado.' }] : [];
  const ai = detectAI({ xmp, docFields, rawMarkers });

  return {
    kind: 'pdf', format: 'pdf', label: 'PDF',
    info: { pages: doc.getPageCount(), encrypted: doc.isEncrypted, pdfa: !!(xmp && /pdfaid:part/.test(xmp)) },
    items, blocks: [], ai, gps: x.gps,
    flags: computeFlags(items, { ai: ai.length > 0 }),
  };
}

/** Elimina objetos no alcanzables desde el catálogo (restos de revisiones previas). */
function collectGarbage(ctx) {
  const seen = new Set();
  const stack = [ctx.trailerInfo.Root];
  if (ctx.trailerInfo.Encrypt) stack.push(ctx.trailerInfo.Encrypt);
  while (stack.length) {
    const o = stack.pop();
    if (!o) continue;
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      stack.push(ctx.lookup(o));
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v);
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) stack.push(o.get(i));
    } else if (o instanceof PDFStream) {
      stack.push(o.dict);
    }
  }
  let removed = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref)) {
      ctx.delete(ref);
      removed++;
    }
  }
  return removed;
}

function randomId() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return PDFHexString.of(Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''));
}

export async function cleanPdf(u8, opts = {}, analysis) {
  const doc = await load(u8, true);
  const ctx = doc.context;
  const notes = [];

  // 1) Info dictionary fuera
  ctx.trailerInfo.Info = undefined;

  // 2) XMP, PieceInfo y autores de anotaciones
  let annots = 0;
  for (const [, dict] of dicts(ctx)) {
    dict.delete(N('Metadata'));
    dict.delete(N('PieceInfo'));
    if (dict.get(N('Type')) === N('Catalog')) dict.delete(N('LastModified'));
    const sub = dict.get(N('Subtype'));
    if (sub instanceof PDFName && MARKUP.has(sub.decodeText())) {
      if (dict.has(N('T'))) annots++;
      dict.delete(N('T'));
      dict.delete(N('M'));
      dict.delete(N('CreationDate'));
      dict.delete(N('NM'));
    }
  }
  // Los propios streams XMP quedan huérfanos y los recoge el GC

  // 3) Recolección de basura y nuevo identificador
  const removed = collectGarbage(ctx);
  const id = randomId();
  ctx.trailerInfo.ID = ctx.obj([id, id]);

  const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });

  notes.push('Diccionario Info eliminado por completo (título, autor, software, fechas…).');
  notes.push('Streams XMP y PieceInfo eliminados.');
  if (annots) notes.push(`Autor y fechas eliminados de ${annots} comentario(s) / anotación(es).`);
  if (removed) notes.push(`${removed} objeto(s) huérfano(s) de revisiones anteriores eliminados.`);
  notes.push('Identificador /ID regenerado aleatoriamente.');
  if (analysis?.info?.pdfa) notes.push('Aviso: el PDF era PDF/A; sin XMP deja de cumplir formalmente la norma PDF/A.');
  return { bytes, mime: 'application/pdf', ext: null, notes };
}
