// Imágenes: análisis de metadatos y limpieza.
//  - Modo "canvas" (por defecto): decodifica y vuelve a codificar los píxeles. Ningún
//    metadato sobrevive porque se crea un archivo nuevo desde cero. Después se aplica
//    además una pasada binaria de seguridad.
//  - Modo "lossless": elimina los bloques de metadatos sin tocar los datos comprimidos.
// Funciona tanto en un Web Worker (OffscreenCanvas) como en el hilo principal.

import exifr from '../../../vendor/exifr/exifr.mjs';
import {
  extractGif, extractJpeg, extractPng, extractWebp, findXmpPacket, scanBmff,
  stripGif, stripJpeg, stripPng, stripWebp,
} from '../core/containers.js';
import { CleanError, ErrorCode } from '../core/errors.js';
import { computeFlags, normalizeExifr } from '../core/metadata.js';
import { parseXmp } from '../core/xmp.js';
import { truncate } from '../core/utils.js';
import { detectAI, looksLikeC2pa } from './ai.js';

const EXIFR_OPTS = {
  tiff: true, ifd0: true, ifd1: true, exif: true, gps: true, interop: false,
  xmp: false, iptc: true, icc: true, jfif: false, ihdr: false,
  makerNote: false, userComment: true, mergeOutput: false,
  sanitize: true, reviveValues: true, translateKeys: true, translateValues: false,
};

async function readExif(input) {
  try {
    return (await exifr.parse(input, EXIFR_OPTS)) || null;
  } catch {
    return null; // sin EXIF o EXIF ilegible: no es un error del archivo
  }
}

/**
 * Analiza una imagen.
 * @param {Uint8Array} u8
 * @param {{format:string}} fmt
 */
export async function analyzeImage(u8, fmt) {
  let ex = { blocks: [] };
  let exifInput = null;
  const c2pa = [];
  const comments = [];
  let pngText = [];
  switch (fmt.format) {
    case 'jpeg':
      ex = extractJpeg(u8);
      exifInput = u8;
      ex.jumbf.forEach((b) => c2pa.push({ where: 'JPEG APP11 (JUMBF)', bytes: b }));
      comments.push(...ex.comments);
      break;
    case 'png':
      ex = await extractPng(u8);
      exifInput = ex.exif ? u8 : null;
      ex.caBX.forEach((b) => c2pa.push({ where: 'PNG caBX', bytes: b }));
      pngText = ex.texts;
      break;
    case 'webp':
      ex = extractWebp(u8);
      exifInput = ex.exif;
      ex.c2pa.forEach((b) => c2pa.push({ where: 'WebP C2PA', bytes: b }));
      break;
    case 'gif':
      ex = extractGif(u8);
      ex.c2pa.forEach((b) => c2pa.push({ where: 'GIF C2PA', bytes: b }));
      comments.push(...ex.comments);
      break;
    default: {
      // TIFF, HEIC, AVIF, BMP: exifr lee el EXIF; buscamos XMP y C2PA en bruto
      exifInput = u8;
      ex.xmp = findXmpPacket(u8);
      if (fmt.format === 'heic' || fmt.format === 'avif') {
        for (const box of scanBmff(u8)) {
          if (box.c2pa) c2pa.push({ where: `${fmt.label} caja uuid C2PA`, bytes: u8.subarray(box.offset, box.offset + box.size) });
        }
        // En HEIC el EXIF/XMP vive dentro de "meta"; los mostramos como un bloque
        ex.blocks.push({ name: 'Metadatos HEIF (caja meta)', size: 0, kind: 'meta' });
      }
    }
  }

  const exif = exifInput ? await readExif(exifInput) : null;
  const norm = normalizeExifr(exif);
  const xmp = parseXmp(ex.xmp);
  const items = [...norm.items, ...xmp.items];

  // Textos PNG (incluye prompts de IA): se muestran como campos de descripción
  for (const t of pngText) {
    items.push({ group: 'descripcion', label: `Texto PNG «${t.keyword}»`, value: truncate(t.text, 300), sensitive: /author|copyright|owner/i.test(t.keyword), source: 'PNG' });
  }
  for (const raw of comments) {
    const c = raw.replace(/\0+$/g, '');
    if (c.trim()) items.push({ group: 'descripcion', label: 'Comentario incrustado', value: truncate(c, 300), sensitive: false, source: 'Comentario' });
  }
  if (ex.blocks.some((b) => b.kind === 'xmp') && !xmp.items.length) {
    items.push({ group: 'otros', label: 'Paquete XMP', value: 'Presente', sensitive: false, source: 'XMP' });
  }

  const ai = detectAI({
    pngText, exifFields: norm.exifFields, xmp: ex.xmp, c2pa, comments,
    rawMarkers: !c2pa.length && ex.blocks.some((b) => b.kind === 'meta') && looksLikeC2pa(u8)
      ? [{ where: fmt.label, note: 'Se encontraron las firmas «jumb» y «c2pa» en el archivo.' }] : [],
  });

  // HEIC/AVIF sin bloques reales si no hay nada
  const blocks = ex.blocks.filter((b) => b.size > 0 || items.length);

  return {
    kind: 'image', format: fmt.format, label: fmt.label,
    info: { width: ex.width || exif?.ifd0?.ImageWidth || 0, height: ex.height || exif?.ifd0?.ImageHeight || 0, animated: !!ex.animated },
    items, blocks, ai, gps: norm.gps || xmp.gps,
    orientation: norm.orientation || 1,
    flags: computeFlags(items, { ai: ai.length > 0 }),
  };
}

/* ------------------------------------------------------------------ */
/* Limpieza                                                           */
/* ------------------------------------------------------------------ */

const LOSSLESS = { jpeg: stripJpeg, png: stripPng, webp: stripWebp, gif: stripGif };
const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Crea un lienzo en el contexto disponible (worker u hilo principal). */
function createCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    if (c.getContext('2d')) return c;
  }
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  throw new CleanError(ErrorCode.NEEDS_MAIN_THREAD, 'Este navegador no ofrece OffscreenCanvas en workers.');
}

async function canvasToBlob(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob falló'))), type, quality));
}

/** Decodifica la imagen respetando (o no) la orientación EXIF. */
async function decode(u8, mime, respectOrientation) {
  const blob = new Blob([u8], { type: mime });
  const opts = { imageOrientation: respectOrientation ? 'from-image' : 'none' };
  try {
    return await createImageBitmap(blob, opts);
  } catch (e1) {
    try {
      if (e1 instanceof TypeError) return await createImageBitmap(blob); // navegador sin 'none'
    } catch { /* sigue abajo */ }
    if (typeof document !== 'undefined') {
      // Último recurso en el hilo principal: <img> (Safari decodifica HEIC/TIFF así)
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
      } catch {
        /* no decodificable */
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      throw new CleanError(ErrorCode.DECODE, 'Tu navegador no puede decodificar esta imagen.');
    }
    throw new CleanError(ErrorCode.NEEDS_MAIN_THREAD, 'Decodificación no disponible en el worker.');
  }
}

/**
 * @param {Uint8Array} u8
 * @param {{format:string, label:string, mime:string}} fmt
 * @param {{method:'canvas'|'lossless', quality:number, respectOrientation:boolean, keepIcc:boolean}} opts
 * @param {{orientation:number, info:{animated:boolean}}} [analysis]
 */
export async function cleanImage(u8, fmt, opts, analysis) {
  const notes = [];
  const canLossless = !!LOSSLESS[fmt.format];
  let method = opts.method;

  if (fmt.format === 'gif') {
    method = 'lossless';
    notes.push('GIF: se eliminan los bloques de metadatos sin re-codificar (Canvas no exporta GIF y perdería la animación).');
  } else if (analysis?.info?.animated && canLossless && method === 'canvas') {
    method = 'lossless';
    notes.push('Imagen animada: se usó el modo sin pérdida para conservar la animación.');
  }
  if (method === 'lossless' && !canLossless) {
    method = 'canvas';
    notes.push(`${fmt.label} no admite el modo sin pérdida: se re-codificó con Canvas.`);
  }

  if (method === 'lossless') {
    const orientation = opts.respectOrientation ? analysis?.orientation || 1 : 1;
    const bytes = LOSSLESS[fmt.format](u8, { keepIcc: opts.keepIcc, orientation });
    if (fmt.format === 'jpeg' && orientation > 1) notes.push(`Se conservó solo la etiqueta de orientación (${orientation}) para que la foto no aparezca girada.`);
    const hadIcc = analysis?.blocks?.some((b) => /icc/i.test(b.kind || ''));
    if (opts.keepIcc && hadIcc) notes.push('Se conservó el perfil de color ICC.');
    notes.push('Modo sin pérdida: los píxeles no se han re-comprimido.');
    return { bytes, mime: fmt.mime, ext: null, notes, method };
  }

  // ---- Re-codificación con Canvas ----
  const source = await decode(u8, fmt.mime, opts.respectOrientation);
  const w = source.width || source.naturalWidth;
  const h = source.height || source.naturalHeight;
  if (!w || !h) throw new CleanError(ErrorCode.DECODE, 'No se pudieron leer las dimensiones de la imagen.');
  if (w * h > 268_000_000 || Math.max(w, h) > 32767) {
    if (canLossless) return cleanImage(u8, fmt, { ...opts, method: 'lossless' }, analysis);
    throw new CleanError(ErrorCode.TOO_LARGE, `La imagen (${w}×${h}) supera el tamaño máximo de Canvas.`);
  }
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d', { alpha: fmt.format !== 'jpeg' });
  // Destinos: formatos que el navegador no puede exportar se convierten
  let target = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/jpeg' }[fmt.format] || 'image/png';
  if (target === 'image/jpeg') {
    ctx.fillStyle = '#fff'; // JPEG no tiene transparencia
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(source, 0, 0);
  if (source.close) source.close();

  const quality = target === 'image/png' ? undefined : opts.quality;
  let blob = await canvasToBlob(canvas, target, quality);
  if (blob.type && blob.type !== target) {
    notes.push(`El navegador no exporta ${target.split('/')[1].toUpperCase()}; se generó ${blob.type.split('/')[1].toUpperCase()}.`);
    target = blob.type;
  }
  let bytes = new Uint8Array(await blob.arrayBuffer());
  // Pasada de seguridad: algunos navegadores podrían añadir bloques propios
  const outFmt = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }[target];
  if (outFmt) bytes = LOSSLESS[outFmt](bytes, { keepIcc: false, orientation: 1 });

  if (target !== fmt.mime) notes.push(`${fmt.label} convertido a ${MIME_EXT[target].toUpperCase()} (el navegador no puede escribir ${fmt.label}).`);
  if (target !== 'image/png') notes.push(`Re-codificado con calidad ${Math.round(opts.quality * 100)} %.`);
  else notes.push('Re-codificado en PNG (sin pérdida de calidad).');
  notes.push(opts.respectOrientation ? 'Orientación EXIF aplicada a los píxeles antes de borrarla.' : 'Orientación EXIF ignorada (la imagen se guarda tal como está almacenada).');
  notes.push('Perfil ICC descartado: los colores se convierten a sRGB.');
  return { bytes, mime: target, ext: target !== fmt.mime ? MIME_EXT[target] : null, notes, method: 'canvas' };
}

/** Limpieza para la sección de IA: siempre sin pérdida cuando el formato lo permite. */
export async function cleanImageForAI(u8, fmt, opts, analysis) {
  const canLossless = !!LOSSLESS[fmt.format];
  return cleanImage(u8, fmt, { ...opts, method: canLossless ? 'lossless' : 'canvas', keepIcc: true }, analysis);
}
