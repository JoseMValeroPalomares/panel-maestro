// Despacho de "analizar" y "limpiar" según el tipo de archivo.
// Se ejecuta normalmente dentro del Web Worker, pero también funciona en el hilo principal
// (reintento cuando el worker no puede decodificar una imagen).

import { CleanError, ErrorCode } from './errors.js';
import { detectFormat } from './formats.js';
import { cleanName } from './utils.js';
import { analyzeImage, cleanImage, cleanImageForAI } from '../modules/image.js';
import { analyzePdf, cleanPdf } from '../modules/pdf.js';
import { analyzeOffice, cleanOffice } from '../modules/office.js';

async function readBytes(file) {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch (e) {
    throw new CleanError(ErrorCode.CORRUPT, `No se pudo leer el archivo (${e.message}).`);
  }
}

function checkSize(file, opts) {
  const limit = (opts.maxSizeMB || 250) * 1024 * 1024;
  if (file.size > limit) {
    throw new CleanError(ErrorCode.TOO_LARGE, `Supera el límite configurado de ${opts.maxSizeMB} MB.`);
  }
}

async function analyzeBytes(u8, fmt) {
  switch (fmt.kind) {
    case 'image': return analyzeImage(u8, fmt);
    case 'pdf': return analyzePdf(u8);
    case 'office': return analyzeOffice(u8, fmt);
    default:
      throw new CleanError(ErrorCode.UNSUPPORTED, `Formato no soportado: ${fmt.label}.`);
  }
}

/** Analiza un File/Blob y devuelve { fmt, analysis }. */
export async function analyze(file, opts = {}) {
  checkSize(file, opts);
  const u8 = await readBytes(file);
  if (!u8.length) throw new CleanError(ErrorCode.CORRUPT, 'El archivo está vacío.');
  const fmt = detectFormat(u8.subarray(0, 64), file.name);
  if (fmt.kind === 'unsupported') {
    const hint = fmt.format === 'ole' ? ' Ábrelo y guárdalo como .docx/.xlsx/.pptx.' : '';
    throw new CleanError(ErrorCode.UNSUPPORTED, `Formato no soportado: ${fmt.label}.${hint}`);
  }
  if (fmt.kind === 'media') return { fmt, analysis: null }; // lo gestiona media.js en el hilo principal
  return { fmt, analysis: await analyzeBytes(u8, fmt) };
}

/**
 * Limpia un archivo.
 * @param {File} file
 * @param {object} opts opciones de la interfaz
 * @param {'general'|'ai'} mode
 * @param {object} [before] análisis previo (orientación, animación…)
 */
export async function clean(file, opts, mode = 'general', before = null) {
  checkSize(file, opts);
  const u8 = await readBytes(file);
  const fmt = detectFormat(u8.subarray(0, 64), file.name);
  let res;
  switch (fmt.kind) {
    case 'image': {
      const imgOpts = { method: opts.imageMethod, quality: opts.quality, respectOrientation: opts.respectOrientation, keepIcc: opts.keepIcc };
      res = mode === 'ai' ? await cleanImageForAI(u8, fmt, imgOpts, before) : await cleanImage(u8, fmt, imgOpts, before);
      break;
    }
    case 'pdf':
      res = await cleanPdf(u8, opts, before);
      break;
    case 'office':
      res = await cleanOffice(u8, fmt, { removeComments: opts.removeComments, acceptRevisions: opts.acceptRevisions, cleanImages: opts.cleanEmbeddedImages });
      break;
    default:
      throw new CleanError(ErrorCode.UNSUPPORTED, `Formato no soportado: ${fmt.label}.`);
  }
  // Verificación: volvemos a analizar el resultado para la comparativa antes/después
  const outFmt = detectFormat(res.bytes.subarray(0, 64), cleanName(file.name, res.ext));
  let after;
  try {
    after = await analyzeBytes(res.bytes, outFmt);
  } catch (e) {
    throw new CleanError(ErrorCode.INTERNAL, `El archivo limpio no supera la verificación (${e.message}).`);
  }
  return {
    bytes: res.bytes, mime: res.mime, name: cleanName(file.name, res.ext),
    notes: res.notes, method: res.method, after,
  };
}
