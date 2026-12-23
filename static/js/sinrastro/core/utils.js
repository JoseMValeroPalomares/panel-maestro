// Utilidades de bytes, texto y formato compartidas por todos los módulos.

const nf1 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });

/** 1536 → "1,5 KB" */
export function formatBytes(n) {
  if (n == null || Number.isNaN(n)) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${nf1.format(v)} ${units[i]}`;
}

/** Diferencia porcentual de tamaño: "−12 %" / "+3 %" */
export function formatDelta(before, after) {
  if (!before || after == null) return '';
  const pct = ((after - before) / before) * 100;
  if (Math.abs(pct) < 0.05) return '0 %';
  return `${pct < 0 ? '−' : '+'}${nf1.format(Math.abs(pct))} %`;
}

/** Une varios Uint8Array en uno. */
export function concatBytes(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** Decodifica bytes como Latin-1 exacto (1 byte = 1 carácter), útil para buscar firmas. */
export function bytesToLatin1(u8, start = 0, end = u8.length) {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = start; i < end; i += CHUNK) {
    s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + CHUNK, end)));
  }
  return s;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
export const decodeUtf8 = (u8) => utf8Decoder.decode(u8);
export const encodeUtf8 = (s) => new TextEncoder().encode(s);

export const u16be = (b, o) => (b[o] << 8) | b[o + 1];
export const u32be = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
export const u16le = (b, o) => b[o] | (b[o + 1] << 8);
export const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + ((b[o + 3] << 24) >>> 0);

/** Lee una cadena ASCII terminada en NUL (o hasta max bytes). */
export function readCString(u8, start, max = 64) {
  let s = '';
  for (let i = start; i < Math.min(u8.length, start + max); i++) {
    if (u8[i] === 0) break;
    s += String.fromCharCode(u8[i]);
  }
  return s;
}

/** Busca una secuencia de bytes; devuelve el índice o -1. */
export function indexOfBytes(hay, needle, from = 0) {
  const n0 = needle[0];
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    if (hay[i] !== n0) continue;
    for (let j = 1; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** Descomprime zlib/deflate con la API nativa del navegador (también existe en Node ≥ 18). */
export async function inflate(u8, format = 'deflate') {
  const ds = new DecompressionStream(format);
  const stream = new Blob([u8]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Tabla CRC-32 (PNG la usa en cada chunk). */
let crcTable;
export function crc32(u8) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** "foto.final.JPG" → { base: "foto.final", ext: "JPG" } */
export function splitName(name) {
  const i = name.lastIndexOf('.');
  if (i <= 0) return { base: name, ext: '' };
  return { base: name.slice(0, i), ext: name.slice(i + 1) };
}

/** Añade el sufijo "_limpio" conservando (o cambiando) la extensión. */
export function cleanName(name, newExt) {
  const { base, ext } = splitName(name);
  const e = newExt ?? ext;
  return e ? `${base}_limpio.${e}` : `${base}_limpio`;
}

/** Recorta textos largos para la interfaz. */
export function truncate(s, max = 160) {
  s = String(s ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Convierte grados/minutos/segundos a decimal. */
export function dmsToDecimal(dms, ref) {
  let v;
  if (Array.isArray(dms)) v = (dms[0] || 0) + (dms[1] || 0) / 60 + (dms[2] || 0) / 3600;
  else v = Number(dms);
  if (!Number.isFinite(v)) return null;
  if (ref && /^[SW]/i.test(ref)) v = -Math.abs(v);
  return v;
}

/** Formatea una fecha JS o cadena de forma legible en español. */
export function formatDate(d) {
  if (!d) return '';
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Normaliza cualquier valor de metadato a texto mostrable. */
export function valueToText(v) {
  if (v == null) return '';
  if (v instanceof Date) return formatDate(v);
  if (v instanceof Uint8Array || ArrayBuffer.isView(v)) return `[${v.length} bytes binarios]`;
  if (Array.isArray(v)) return v.map(valueToText).join(', ');
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v).replace(/\0+$/g, '').trim();
}
