// Documentos Office Open XML (DOCX, XLSX, PPTX y variantes) con JSZip.
// Todo se hace con expresiones regulares sobre el XML porque los Web Workers no tienen
// DOMParser. Las sustituciones son conservadoras para no romper el documento.

import exifr from '../../../vendor/exifr/exifr.mjs';
import JSZip from '../../../vendor/jszip/jszip.mjs';
import { stripJpeg, stripPng } from '../core/containers.js';
import { CleanError, ErrorCode } from '../core/errors.js';
import { computeFlags } from '../core/metadata.js';
import { formatDate, truncate } from '../core/utils.js';
import { detectAI } from './ai.js';

// Fecha fija para las entradas del ZIP: las fechas originales delatan cuándo se editó
// (JSZip usa UTC: mediodía UTC evita caer en 1979 en zonas horarias positivas)
export const ZIP_DATE = new Date(Date.UTC(1980, 0, 1, 12, 0, 0));

const CORE_EMPTY = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>';
const APP_EMPTY = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>';

const CORE_FIELDS = [
  ['dc:title', 'descripcion', 'Título', false],
  ['dc:subject', 'descripcion', 'Asunto', false],
  ['dc:creator', 'autoria', 'Autor', true],
  ['cp:lastModifiedBy', 'autoria', 'Modificado por', true],
  ['cp:keywords', 'descripcion', 'Palabras clave', false],
  ['dc:description', 'descripcion', 'Comentarios', false],
  ['cp:category', 'descripcion', 'Categoría', false],
  ['cp:contentStatus', 'descripcion', 'Estado', false],
  ['cp:revision', 'tecnico', 'Número de revisión', false],
  ['dcterms:created', 'fechas', 'Fecha de creación', false],
  ['dcterms:modified', 'fechas', 'Fecha de modificación', false],
  ['cp:lastPrinted', 'fechas', 'Última impresión', false],
  ['dc:identifier', 'identificadores', 'Identificador', false],
  ['dc:language', 'tecnico', 'Idioma', false],
];
const APP_FIELDS = [
  ['Application', 'software', 'Aplicación', false],
  ['AppVersion', 'software', 'Versión de la aplicación', false],
  ['Company', 'autoria', 'Empresa', true],
  ['Manager', 'autoria', 'Responsable', true],
  ['Template', 'software', 'Plantilla', false],
  ['TotalTime', 'tecnico', 'Tiempo total de edición (min)', false],
  ['HyperlinkBase', 'otros', 'Base de hipervínculos', true],
];

const xmlText = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
const tag = (xml, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? xmlText(m[1]) : null;
};
const unique = (arr) => [...new Set(arr.filter(Boolean))];
// Nombres que nosotros mismos ponemos al anonimizar: no son datos personales
const realAuthors = (arr) => unique(arr).filter((a) => a !== 'Autor');
const attrValues = (xml, attr) => unique([...xml.matchAll(new RegExp(`\\s${attr}="([^"]*)"`, 'g'))].map((m) => xmlText(m[1])));

async function open(u8) {
  let zip;
  try {
    zip = await JSZip.loadAsync(u8);
  } catch (e) {
    throw new CleanError(ErrorCode.CORRUPT, `No es un documento Office válido (${e.message}).`);
  }
  if (!zip.file('[Content_Types].xml')) {
    if (zip.file('EncryptionInfo')) throw new CleanError(ErrorCode.ENCRYPTED, 'El documento está protegido con contraseña.');
    throw new CleanError(ErrorCode.CORRUPT, 'El ZIP no contiene [Content_Types].xml: no es un documento Office.');
  }
  return zip;
}

const read = async (zip, path) => (zip.file(path) ? zip.file(path).async('string') : null);
const files = (zip, re) => Object.keys(zip.files).filter((p) => re.test(p) && !zip.files[p].dir);

/** Prefijo de la parte principal según el tipo de documento. */
const mainDir = (format) => (format.startsWith('xl') ? 'xl' : format.startsWith('p') ? 'ppt' : 'word');

/* ------------------------------------------------------------------ */
/* Análisis                                                           */
/* ------------------------------------------------------------------ */

export async function analyzeOffice(u8, fmt) {
  const zip = await open(u8);
  const items = [];
  const docFields = [];
  const dir = mainDir(fmt.format);

  const core = await read(zip, 'docProps/core.xml');
  if (core) {
    for (const [t, group, label, sensitive] of CORE_FIELDS) {
      let v = tag(core, t);
      if (!v) continue;
      if (/created|modified|lastPrinted/.test(t)) v = formatDate(v);
      items.push({ group, label, value: truncate(v, 300), sensitive, source: 'core.xml', key: t });
      if (t === 'dc:creator' || t === 'cp:lastModifiedBy') docFields.push({ label, value: v, where: `docProps/core.xml ${t}` });
    }
  }
  const app = await read(zip, 'docProps/app.xml');
  if (app) {
    for (const [t, group, label, sensitive] of APP_FIELDS) {
      const v = tag(app, t);
      if (!v || (t === 'TotalTime' && v === '0')) continue;
      items.push({ group, label, value: truncate(v, 300), sensitive, source: 'app.xml', key: t });
      if (t === 'Application' || t === 'Company') docFields.push({ label, value: v, where: `docProps/app.xml ${t}` });
    }
  }
  const custom = await read(zip, 'docProps/custom.xml');
  if (custom) {
    for (const m of custom.matchAll(/<property\b[^>]*\bname="([^"]*)"[^>]*>([\s\S]*?)<\/property>/g)) {
      const value = xmlText(m[2]);
      items.push({ group: 'otros', label: `Propiedad personalizada «${xmlText(m[1])}»`, value: truncate(value, 200), sensitive: true, source: 'custom.xml' });
      docFields.push({ label: `Propiedad «${m[1]}»`, value, where: 'docProps/custom.xml' });
    }
  }
  if (files(zip, /^docProps\/thumbnail\./i).length) {
    items.push({ group: 'otros', label: 'Miniatura del documento', value: 'Sí (vista previa de la primera página)', sensitive: true, source: 'docProps' });
  }

  // Comentarios y sus autores
  const commentAuthors = [];
  let commentCount = 0;
  for (const p of files(zip, /(^word\/comments\.xml$|^xl\/comments\d*\.xml$|^ppt\/comments\/.*\.xml$|^xl\/threadedComments\/.*\.xml$)/)) {
    const xml = await read(zip, p);
    commentCount += (xml.match(/<(w:comment|comment|p:cm|p188:cm|threadedComment)\b/g) || []).length;
    commentAuthors.push(...attrValues(xml, 'w:author'));
    commentAuthors.push(...[...xml.matchAll(/<author>([^<]*)<\/author>/g)].map((m) => xmlText(m[1])));
  }
  for (const p of ['word/people.xml', 'ppt/commentAuthors.xml', 'ppt/authors.xml', 'xl/persons/person.xml']) {
    const xml = await read(zip, p);
    if (xml) commentAuthors.push(...attrValues(xml, 'w15:author'), ...attrValues(xml, 'name'), ...attrValues(xml, 'displayName'));
  }
  if (commentCount || commentAuthors.length) {
    const a = realAuthors(commentAuthors);
    items.push({ group: 'autoria', label: 'Comentarios', value: `${commentCount}${a.length ? ` · autores: ${a.join(', ')}` : ' · autor anonimizado'}`, sensitive: a.length > 0, source: 'Comentarios' });
  }

  // Control de cambios (Word) y rsid
  if (dir === 'word') {
    let ins = 0;
    let del = 0;
    const authors = [];
    let rsids = 0;
    for (const p of files(zip, /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/)) {
      const xml = await read(zip, p);
      ins += (xml.match(/<w:ins\b/g) || []).length;
      del += (xml.match(/<w:del\b/g) || []).length;
      authors.push(...[...xml.matchAll(/<w:(?:ins|del|moveFrom|moveTo|rPrChange|pPrChange)\b[^>]*\sw:author="([^"]*)"/g)].map((m) => xmlText(m[1])));
      rsids += (xml.match(/\sw:rsid\w*="/g) || []).length;
    }
    const real = realAuthors(authors);
    if (ins || del) items.push({ group: 'autoria', label: 'Cambios con seguimiento', value: `${ins} inserciones, ${del} eliminaciones${real.length ? ` · autores: ${real.join(', ')}` : ' · autor anonimizado'}`, sensitive: real.length > 0, source: 'document.xml' });
    if (rsids) items.push({ group: 'identificadores', label: 'Identificadores de sesión de edición (rsid)', value: `${rsids} marcas (permiten relacionar documentos editados en el mismo equipo)`, sensitive: false, source: 'document.xml' });
    const settingsRels = await read(zip, 'word/_rels/settings.xml.rels');
    const tpl = settingsRels && /Target="(file:[^"]+)"/.exec(settingsRels);
    if (tpl) items.push({ group: 'autoria', label: 'Ruta de la plantilla adjunta', value: decodeURIComponent(tpl[1]), sensitive: true, source: 'settings.xml.rels' });
  }
  if (dir === 'xl') {
    const wb = await read(zip, 'xl/workbook.xml');
    const abs = wb && /absPath\b[^>]*\surl="([^"]*)"/.exec(wb);
    if (abs) items.push({ group: 'autoria', label: 'Ruta local del archivo', value: abs[1], sensitive: true, source: 'workbook.xml' });
  }

  const printers = files(zip, /printerSettings/i);
  if (printers.length) items.push({ group: 'otros', label: 'Configuración de impresora', value: `${printers.length} archivo(s) (pueden incluir el nombre de la impresora)`, sensitive: false, source: 'printerSettings' });

  // Imágenes incrustadas con EXIF/GPS (análisis rápido sin pérdida)
  const media = files(zip, new RegExp(`^${dir}/media/.*\\.(jpe?g|png)$`, 'i'));
  let withMeta = 0;
  for (const p of media) {
    const b = await zip.file(p).async('uint8array');
    try {
      const stripped = /png$/i.test(p) ? stripPng(b, { keepIcc: true }) : stripJpeg(b, { keepIcc: true });
      if (b.length - stripped.length > 64) withMeta++;
    } catch { /* imagen no estándar: se ignora */ }
  }
  if (withMeta) items.push({ group: 'otros', label: 'Imágenes incrustadas con metadatos', value: `${withMeta} de ${media.length} (pueden incluir EXIF/GPS)`, sensitive: true, source: 'media' });

  const ai = detectAI({ docFields });
  return {
    kind: 'office', format: fmt.format, label: fmt.label,
    info: { parts: Object.keys(zip.files).length },
    items, blocks: [], ai, gps: null,
    flags: computeFlags(items, { ai: ai.length > 0 }),
  };
}

/* ------------------------------------------------------------------ */
/* Limpieza                                                           */
/* ------------------------------------------------------------------ */

/** Resuelve el destino de una relación respecto al archivo .rels que la contiene. */
function resolveTarget(relsPath, target) {
  if (target.startsWith('/')) return target.slice(1);
  const base = relsPath.replace(/_rels\/[^/]*\.rels$/, '');
  const parts = (base + target).split('/');
  const out = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p && p !== '.') out.push(p);
  }
  return out.join('/');
}

/** Borra partes del paquete y todas las referencias a ellas (.rels y [Content_Types].xml). */
async function removeParts(zip, paths) {
  const set = new Set(paths.filter((p) => zip.file(p)));
  if (!set.size) return 0;
  for (const p of set) zip.remove(p);
  for (const relsPath of files(zip, /\.rels$/)) {
    let xml = await read(zip, relsPath);
    const before = xml.length;
    xml = xml.replace(/<Relationship\b[^>]*?\/>/g, (rel) => {
      const target = /\sTarget="([^"]*)"/.exec(rel)?.[1];
      if (!target || /TargetMode="External"/.test(rel)) return rel;
      return set.has(resolveTarget(relsPath, decodeURIComponent(target))) ? '' : rel;
    });
    if (xml.length !== before) zip.file(relsPath, xml, { date: ZIP_DATE });
  }
  let ct = await read(zip, '[Content_Types].xml');
  ct = ct.replace(/<Override\b[^>]*?\/>/g, (o) => {
    const part = /PartName="\/?([^"]*)"/.exec(o)?.[1];
    return part && set.has(decodeURIComponent(part)) ? '' : o;
  });
  zip.file('[Content_Types].xml', ct, { date: ZIP_DATE });
  return set.size;
}

/** Acepta todos los cambios con seguimiento de Word. */
function acceptRevisions(xml) {
  return xml
    .replace(/<w:(ins|del|moveFrom|moveTo)\b[^>]*\/>/g, '') // marcas de párrafo
    .replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '')
    .replace(/<w:moveFrom\b[^>]*>[\s\S]*?<\/w:moveFrom>/g, '')
    .replace(/<\/?w:(ins|moveTo)\b[^>]*>/g, '')
    .replace(/<w:(moveFromRangeStart|moveFromRangeEnd|moveToRangeStart|moveToRangeEnd)\b[^>]*\/>/g, '')
    .replace(/<w:(rPrChange|pPrChange|sectPrChange|tblPrChange|trPrChange|tcPrChange|tblGridChange|numberingChange)\b[^>]*>[\s\S]*?<\/w:\1>/g, '')
    .replace(/<w:(rPrChange|pPrChange|sectPrChange|tblPrChange|trPrChange|tcPrChange)\b[^>]*\/>/g, '');
}

/**
 * @param {{removeComments:boolean, acceptRevisions:boolean, cleanImages:boolean}} opts
 */
export async function cleanOffice(u8, fmt, opts) {
  const zip = await open(u8);
  const notes = [];
  const dir = mainDir(fmt.format);

  // 1) Propiedades del documento
  if (zip.file('docProps/core.xml')) zip.file('docProps/core.xml', CORE_EMPTY);
  if (zip.file('docProps/app.xml')) zip.file('docProps/app.xml', APP_EMPTY);
  notes.push('docProps/core.xml y docProps/app.xml vaciados (autor, empresa, fechas, aplicación…).');

  const toRemove = ['docProps/custom.xml', ...files(zip, /^docProps\/thumbnail\./i), ...files(zip, /printerSettings/i)];

  // 2) Comentarios
  if (opts.removeComments && dir !== 'xl') {
    if (dir === 'word') {
      toRemove.push('word/comments.xml', 'word/commentsExtended.xml', 'word/commentsIds.xml', 'word/commentsExtensible.xml', 'word/people.xml');
      for (const p of files(zip, /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/)) {
        const xml = (await read(zip, p))
          .replace(/<w:commentRange(Start|End)\b[^>]*\/>/g, '')
          .replace(/<w:commentReference\b[^>]*\/>/g, '');
        zip.file(p, xml);
      }
    } else {
      toRemove.push(...files(zip, /^ppt\/comments\//), 'ppt/commentAuthors.xml', 'ppt/authors.xml');
    }
    notes.push('Comentarios eliminados.');
  }

  const removed = await removeParts(zip, toRemove);
  if (removed) notes.push(`${removed} parte(s) eliminadas: propiedades personalizadas, miniatura, impresora${opts.removeComments && dir !== 'xl' ? ', comentarios' : ''}.`);

  // 3) Anonimizar autores, revisiones y rsid en todas las partes XML del documento
  let anonymized = false;
  for (const p of files(zip, new RegExp(`^${dir}/.*\\.xml$`))) {
    let xml = await read(zip, p);
    const before = xml;
    if (dir === 'word' && opts.acceptRevisions && /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(p)) {
      xml = acceptRevisions(xml);
    }
    xml = xml
      .replace(/\sw:author="[^"]*"/g, ' w:author="Autor"')
      .replace(/\sw:initials="[^"]*"/g, ' w:initials="A"')
      .replace(/\sw:date="[^"]*"/g, '')
      .replace(/\sw:rsid\w*="[^"]*"/g, '')
      .replace(/<w:rsids>[\s\S]*?<\/w:rsids>/g, '')
      .replace(/\sw15:(userId|providerId)="[^"]*"/g, '')
      // Excel: autores de notas, personas de comentarios encadenados y ruta local
      .replace(/<author>[^<]*<\/author>/g, '<author>Autor</author>')
      .replace(/(<person\b[^>]*\sdisplayName=")[^"]*"/g, '$1Autor"')
      .replace(/(<person\b[^>]*\suserId=")[^"]*"/g, '$1"')
      .replace(/<mc:AlternateContent\b[^>]*>(?:(?!<\/mc:AlternateContent>)[\s\S])*?absPath[\s\S]*?<\/mc:AlternateContent>/g, '')
      .replace(/<x15ac:absPath\b[^>]*\/>/g, '')
      .replace(/<xr:revisionPtr\b[^>]*\/>/g, '')
      // PowerPoint: autores de comentarios
      .replace(/(<p:cmAuthor\b[^>]*\sname=")[^"]*"/g, '$1Autor"')
      .replace(/(<p188:author\b[^>]*\sname=")[^"]*"/g, '$1Autor"');
    if (xml !== before) {
      zip.file(p, xml);
      anonymized = true;
    }
  }
  if (dir === 'word' && opts.acceptRevisions) notes.push('Cambios con seguimiento aceptados (el historial de revisiones desaparece).');
  if (anonymized) notes.push('Autores de revisiones y comentarios anonimizados; fechas y marcas rsid eliminadas.');
  if (dir === 'xl' && opts.removeComments) notes.push('XLSX: los comentarios se conservan, pero con el autor anonimizado.');

  // 4) Plantilla adjunta con ruta local (C:\Users\nombre\…)
  const sr = await read(zip, 'word/_rels/settings.xml.rels');
  if (sr && /Target="file:/.test(sr)) {
    zip.file('word/_rels/settings.xml.rels', sr.replace(/Target="file:[^"]*?([^/\\"]+)"/g, 'Target="$1"'));
    notes.push('Ruta local de la plantilla reducida al nombre del archivo.');
  }

  // 5) Imágenes incrustadas: limpieza sin pérdida
  if (opts.cleanImages) {
    let n = 0;
    for (const p of files(zip, new RegExp(`^${dir}/media/.*\\.(jpe?g|png)$`, 'i'))) {
      const b = await zip.file(p).async('uint8array');
      try {
        // Conservamos la orientación para que la imagen no aparezca girada en el documento
        const orientation = /png$/i.test(p) ? 1 : (await exifr.orientation(b).catch(() => 1)) || 1;
        const out = /png$/i.test(p) ? stripPng(b, { keepIcc: true }) : stripJpeg(b, { keepIcc: true, orientation });
        if (out.length !== b.length) {
          zip.file(p, out);
          n++;
        }
      } catch { /* imagen no estándar: se deja intacta */ }
    }
    if (n) notes.push(`${n} imagen(es) incrustada(s) limpiadas de EXIF/GPS sin pérdida.`);
  }

  // 6) Fechas neutras en todas las entradas del ZIP
  for (const f of Object.values(zip.files)) f.date = ZIP_DATE;

  const bytes = await zip.generateAsync({
    type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 }, comment: '',
    mimeType: fmt.mime,
  });
  return { bytes, mime: fmt.mime, ext: null, notes };
}
