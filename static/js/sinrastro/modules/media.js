// Audio y vídeo: lo limpia el servidor del panel con el ffmpeg del equipo (app/sinrastro.py). En el proyecto original
// era ffmpeg.wasm en el navegador; la lectura del log de `ffmpeg -i` (parseFfmpegLog) y el resultado son los mismos.
// Se usa en el hilo principal (no en el worker): sube el archivo con su progreso.

import { CleanError, ErrorCode } from '../core/errors.js';
import { computeFlags } from '../core/metadata.js';
import { cleanName, truncate } from '../core/utils.js';
import { detectAI, looksLikeC2pa } from './ai.js';

// Claves técnicas que no consideramos metadatos personales
const TECH = /^(major_brand|minor_version|compatible_brands|handler_name|vendor_id|language|duration|DURATION|encoder|ENCODER|_STATISTICS.*|NUMBER_OF.*|BPS.*)$/;
const SENSITIVE = /(location|gps|artist|author|album_artist|composer|performer|copyright|comment|description|synopsis|make|model|owner|user|email|phone|software|com\.apple\.quicktime\.(make|model|software|location|author))/i;

/** Extrae las secciones "Metadata:" del log de `ffmpeg -i`. */
export function parseFfmpegLog(log) {
  const items = [];
  let context = 'General';
  let inMeta = false;
  let metaIndent = 0;
  let gps = null;
  let chapters = 0;
  for (const line of log.split('\n')) {
    const indent = line.match(/^\s*/)[0].length;
    const t = line.trim();
    if (/^Input #/.test(t)) { context = 'General'; inMeta = false; continue; }
    const stream = /^Stream #\d+:(\d+)(?:\[[^\]]*\])?(?:\(([^)]*)\))?: (\w+)/.exec(t);
    if (stream) { context = `Pista ${Number(stream[1]) + 1} (${stream[3] === 'Video' ? 'vídeo' : stream[3] === 'Audio' ? 'audio' : stream[3].toLowerCase()})`; inMeta = false; continue; }
    if (/^Chapter #/.test(t)) { chapters++; context = `Capítulo ${chapters}`; inMeta = false; continue; }
    if (t === 'Metadata:') { inMeta = true; metaIndent = indent; continue; }
    if (inMeta) {
      if (indent <= metaIndent) { inMeta = false; continue; }
      const m = /^([^:]+?)\s*:\s?(.*)$/.exec(t);
      if (!m) continue;
      const [, key, value] = m;
      if (TECH.test(key)) continue;
      const isGps = /location|ISO6709/i.test(key);
      if (isGps) {
        const g = /([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(value);
        if (g) gps = { lat: Number(g[1]), lon: Number(g[2]) };
      }
      const group = isGps ? 'ubicacion' : /date|time/i.test(key) ? 'fechas' : /make|model/i.test(key) ? 'camara' : /software|encoder|tool/i.test(key) ? 'software' : SENSITIVE.test(key) ? 'autoria' : 'descripcion';
      items.push({ group, label: context === 'General' ? key : `${key} · ${context}`, value: truncate(value, 300), sensitive: isGps || SENSITIVE.test(key), source: context });
    }
  }
  if (chapters) items.push({ group: 'otros', label: 'Capítulos', value: String(chapters), sensitive: false, source: 'General' });
  return { items, gps };
}

/** Busca firmas C2PA en el principio y el final del archivo (sin leerlo entero). */
async function scanC2pa(blob) {
  const SLICE = 8 * 1024 * 1024;
  const parts = [blob.slice(0, SLICE)];
  if (blob.size > SLICE) parts.push(blob.slice(blob.size - SLICE));
  for (const p of parts) {
    if (looksLikeC2pa(new Uint8Array(await p.arrayBuffer()))) return true;
  }
  return false;
}

/** POST del archivo con progreso de subida (0 → 0,5) y bajada (0,5 → 1). */
function enviar(url, blob, name, { responseType = 'json', onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.responseType = responseType;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(0.5 * (e.loaded / e.total)); };
    xhr.onprogress = (e) => { if (e.lengthComputable) onProgress?.(0.5 + 0.5 * (e.loaded / e.total)); };
    xhr.onerror = () => reject(new CleanError(ErrorCode.INTERNAL, 'Sin conexión con el panel.'));
    xhr.onload = async () => {
      if (xhr.status >= 200 && xhr.status < 300) { resolve(xhr); return; }
      let msg = `Error ${xhr.status}`;
      try {
        const body = responseType === 'json' ? xhr.response : JSON.parse(await xhr.response.text());
        if (body?.detail) msg = typeof body.detail === 'string' ? body.detail : msg;
      } catch { /* sin detalle */ }
      const code = xhr.status === 413 ? ErrorCode.TOO_LARGE : xhr.status === 415 ? ErrorCode.UNSUPPORTED : xhr.status === 422 ? ErrorCode.CORRUPT : ErrorCode.INTERNAL;
      reject(new CleanError(code, msg));
    };
    const fd = new FormData();
    fd.append('archivo', blob, name);
    xhr.send(fd);
  });
}

async function probe(blob, name) {
  const xhr = await enviar('/api/sinrastro/sondear', blob, name);
  const log = xhr.response?.log || '';
  if (/Invalid data found|could not find codec parameters|moov atom not found/i.test(log)) {
    throw new CleanError(ErrorCode.CORRUPT, 'ffmpeg no reconoce el archivo (dañado o formato no válido).');
  }
  return parseFfmpegLog(log);
}

function buildAnalysis(fmt, parsed, aiMarkers) {
  const ai = detectAI({ docFields: parsed.items.map((i) => ({ label: i.label, value: i.value, where: `Etiqueta «${i.label}»` })), rawMarkers: aiMarkers });
  return {
    kind: 'media', format: fmt.format, label: fmt.label, info: {},
    items: parsed.items, blocks: [], ai, gps: parsed.gps,
    flags: computeFlags(parsed.items, { ai: ai.length > 0 }),
  };
}

export const isFFmpegLoaded = () => true;

/** Analiza un archivo de audio/vídeo. */
export async function analyzeMedia(file, fmt) {
  const parsed = await probe(file, file.name);
  const c2pa = await scanC2pa(file);
  return buildAnalysis(fmt, parsed, c2pa ? [{ where: fmt.label, note: 'Se encontraron las firmas «jumb» y «c2pa» (Content Credentials).' }] : []);
}

/** Limpia un archivo de audio/vídeo copiando los flujos sin etiquetas. */
export async function cleanMedia(file, fmt, onProgress) {
  const xhr = await enviar('/api/sinrastro/limpiar', file, file.name, { responseType: 'blob', onProgress });
  const blob = xhr.response;
  const notes = [];
  if (xhr.getResponseHeader('X-Sinrastro-Omitidas') === '1') notes.push('Algunas pistas secundarias (subtítulos o adjuntos) no se pudieron copiar y se omitieron.');
  notes.push('Flujos copiados sin re-codificar (-c copy): la calidad es idéntica.');
  notes.push('Etiquetas globales, de pista y capítulos eliminados (-map_metadata -1).');
  if (fmt.format !== 'mp3') notes.push('Pistas de datos eliminadas (p. ej. telemetría GPS de cámaras de acción).');
  else notes.push('Etiquetas ID3 y carátula eliminadas.');
  notes.push('Modo bitexact: no se añade la firma del codificador ni fechas.');
  notes.push('Se limpió en el servidor del panel con su ffmpeg; no se guarda ninguna copia.');
  const after = await probe(blob, file.name);
  const c2pa = await scanC2pa(blob);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    bytes, mime: fmt.mime, name: cleanName(file.name), notes,
    after: buildAnalysis(fmt, after, c2pa ? [{ where: fmt.label, note: 'Persisten firmas C2PA.' }] : []),
  };
}
