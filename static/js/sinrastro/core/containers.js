// Parseo y limpieza binaria de contenedores de imagen.
// Permite: (1) listar qué bloques de metadatos hay y cuánto ocupan,
//          (2) extraer su contenido para analizarlo (EXIF, XMP, texto PNG, C2PA…),
//          (3) eliminarlos SIN re-comprimir la imagen (modo "sin pérdida").

import { CleanError, ErrorCode } from './errors.js';
import {
  bytesToLatin1, concatBytes, decodeUtf8, inflate, readCString, u16be, u32be, u32le,
} from './utils.js';

const corrupt = (msg) => new CleanError(ErrorCode.CORRUPT, msg);

/* ======================================================================
 * JPEG
 * ==================================================================== */

const JPEG_NAMES = {
  0xc0: 'SOF0', 0xc1: 'SOF1', 0xc2: 'SOF2', 0xc4: 'DHT', 0xdb: 'DQT', 0xdd: 'DRI', 0xda: 'SOS',
  0xd9: 'EOI', 0xfe: 'COM',
};

/**
 * Recorre todos los segmentos JPEG, incluidos los datos comprimidos tras cada SOS,
 * hasta el marcador EOI. Lo que haya después de EOI (imágenes MPF, tráileres de
 * fabricantes…) se devuelve aparte como "trailing".
 */
export function parseJpeg(u8) {
  if (u8[0] !== 0xff || u8[1] !== 0xd8) throw corrupt('No es un JPEG válido (falta SOI).');
  const segments = [];
  let i = 2;
  while (i < u8.length) {
    if (u8[i] !== 0xff) throw corrupt(`JPEG dañado: se esperaba un marcador en el byte ${i}.`);
    while (u8[i + 1] === 0xff) i++; // bytes de relleno
    const marker = u8[i + 1];
    if (marker === 0xd9) {
      segments.push({ marker, offset: i, end: i + 2 });
      return { segments, end: i + 2, trailing: u8.length - (i + 2) };
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      segments.push({ marker, offset: i, end: i + 2 });
      i += 2;
      continue;
    }
    if (i + 4 > u8.length) break;
    const len = u16be(u8, i + 2);
    if (len < 2 || i + 2 + len > u8.length) throw corrupt('JPEG dañado: longitud de segmento inválida.');
    const seg = { marker, offset: i, dataStart: i + 4, dataEnd: i + 2 + len, end: i + 2 + len };
    if (marker >= 0xe0 && marker <= 0xef) seg.id = readCString(u8, seg.dataStart, 40);
    segments.push(seg);
    i = seg.end;
    if (marker === 0xda) {
      // Datos de entropía: avanzar hasta el siguiente marcador real
      let j = i;
      while (j < u8.length - 1) {
        if (u8[j] === 0xff) {
          const n = u8[j + 1];
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) { j += 2; continue; }
          if (n === 0xff) { j += 1; continue; }
          break;
        }
        j++;
      }
      seg.end = j;
      i = j;
    }
  }
  // Sin EOI: archivo truncado. Lo toleramos (muchos visores también).
  return { segments, end: u8.length, trailing: 0, truncated: true };
}

/** Nombre legible de un segmento JPEG y si es un bloque de metadatos. */
export function describeJpegSegment(seg) {
  const m = seg.marker;
  const id = seg.id || '';
  if (m === 0xe0 && id === 'JFIF') return { name: 'JFIF (cabecera)', meta: false };
  if (m === 0xe0 && id === 'JFXX') return { name: 'JFXX (miniatura)', meta: true };
  if (m === 0xe1 && id.startsWith('Exif')) return { name: 'EXIF', meta: true, kind: 'exif' };
  if (m === 0xe1 && id === 'http://ns.adobe.com/xap/1.0/') return { name: 'XMP', meta: true, kind: 'xmp' };
  if (m === 0xe1 && id === 'http://ns.adobe.com/xmp/extension/') return { name: 'XMP extendido', meta: true, kind: 'xmpext' };
  if (m === 0xe2 && id === 'ICC_PROFILE') return { name: 'Perfil ICC', meta: true, kind: 'icc' };
  if (m === 0xe2 && id === 'MPF') return { name: 'MPF (imágenes múltiples)', meta: true };
  if (m === 0xe2 && id.startsWith('FPXR')) return { name: 'FlashPix', meta: true };
  if (m === 0xeb) return { name: 'JUMBF / C2PA', meta: true, kind: 'jumbf' };
  if (m === 0xec && id === 'Ducky') return { name: 'Ducky (Photoshop)', meta: true };
  if (m === 0xed) return { name: 'IPTC / Photoshop', meta: true, kind: 'iptc' };
  if (m === 0xee && id.startsWith('Adobe')) return { name: 'Adobe (color)', meta: false };
  if (m >= 0xe0 && m <= 0xef) return { name: `APP${m - 0xe0}${id ? ` (${id.slice(0, 20)})` : ''}`, meta: true };
  if (m === 0xfe) return { name: 'Comentario', meta: true, kind: 'comment' };
  return { name: JPEG_NAMES[m] || `0x${m.toString(16)}`, meta: false };
}

/** Segmento APP1 mínimo que solo contiene la etiqueta Orientation (big-endian). */
export function buildOrientationApp1(orientation) {
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // cabecera TIFF "MM", offset IFD0 = 8
    0x00, 0x01, // 1 entrada
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation & 0xff, 0x00, 0x00, // Orientation SHORT
    0x00, 0x00, 0x00, 0x00, // sin IFD siguiente
  ];
  const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff]; // "Exif\0\0"
  const len = payload.length + 2;
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
}

/**
 * Elimina todos los APPn/COM salvo JFIF, Adobe (necesario para el color en CMYK) e ICC opcional.
 * Corta todo lo que haya tras EOI.
 */
export function stripJpeg(u8, { keepIcc = false, orientation = 1 } = {}) {
  const { segments } = parseJpeg(u8);
  const out = [new Uint8Array([0xff, 0xd8])];
  let wroteExif = false;
  const writeExif = () => {
    if (!wroteExif && orientation > 1 && orientation <= 8) out.push(buildOrientationApp1(orientation));
    wroteExif = true;
  };
  for (const seg of segments) {
    const m = seg.marker;
    const d = describeJpegSegment(seg);
    if (m === 0xe0 && seg.id === 'JFIF') {
      // Re-escribimos la cabecera JFIF sin miniatura
      const s = seg.dataStart + 5;
      const jfif = new Uint8Array([
        0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
        u8[s], u8[s + 1], u8[s + 2], u8[s + 3], u8[s + 4], u8[s + 5], u8[s + 6], 0x00, 0x00,
      ]);
      out.push(jfif);
      writeExif();
      continue;
    }
    if (m >= 0xe0 && m <= 0xef) {
      const keep = (m === 0xee && seg.id.startsWith('Adobe')) || (keepIcc && d.kind === 'icc');
      if (keep) out.push(u8.subarray(seg.offset, seg.end));
      continue;
    }
    if (m === 0xfe) continue; // comentarios
    writeExif(); // si no había JFIF, el EXIF de orientación va antes del primer segmento técnico
    out.push(u8.subarray(seg.offset, seg.end));
  }
  return concatBytes(out);
}

/** Extrae bloques de interés de un JPEG para analizarlos. */
export function extractJpeg(u8) {
  const parsed = parseJpeg(u8);
  const blocks = [];
  const comments = [];
  let xmp = null;
  const jumbf = [];
  let width = 0;
  let height = 0;
  for (const seg of parsed.segments) {
    const d = describeJpegSegment(seg);
    if ((seg.marker >= 0xc0 && seg.marker <= 0xcf) && ![0xc4, 0xc8, 0xcc].includes(seg.marker) && !width) {
      height = u16be(u8, seg.dataStart + 1);
      width = u16be(u8, seg.dataStart + 3);
    }
    if (!d.meta) continue;
    blocks.push({ name: d.name, size: seg.end - seg.offset, kind: d.kind });
    if (d.kind === 'xmp') xmp = (xmp || '') + decodeUtf8(u8.subarray(seg.dataStart + 29, seg.dataEnd));
    if (d.kind === 'xmpext') xmp = (xmp || '') + decodeUtf8(u8.subarray(seg.dataStart + 75, seg.dataEnd));
    if (d.kind === 'comment') comments.push(decodeUtf8(u8.subarray(seg.dataStart, seg.dataEnd)));
    if (d.kind === 'jumbf') {
      // APP11: "JP" + instancia(2) + secuencia(4) + caja JUMBF
      jumbf.push(u8.subarray(seg.dataStart + 8, seg.dataEnd));
    }
  }
  if (parsed.trailing > 0) blocks.push({ name: 'Datos tras el final de la imagen', size: parsed.trailing, kind: 'trailing' });
  return { blocks, comments, xmp, jumbf, width, height };
}

/* ======================================================================
 * PNG
 * ==================================================================== */

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Chunks que conservamos: críticos, de renderizado y de animación (APNG). Todo lo demás se borra.
const PNG_KEEP = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'bKGD', 'pHYs',
  'acTL', 'fcTL', 'fdAT', 'cICP', 'mDCv', 'cLLi',
]);
const PNG_NAMES = {
  tEXt: 'Texto (tEXt)', zTXt: 'Texto comprimido (zTXt)', iTXt: 'Texto internacional (iTXt)',
  eXIf: 'EXIF', iCCP: 'Perfil ICC', tIME: 'Fecha de modificación', caBX: 'C2PA (caBX)',
  iDOT: 'Apple iDOT', sPLT: 'Paleta sugerida', hIST: 'Histograma',
};

export function parsePng(u8) {
  for (let k = 0; k < 8; k++) if (u8[k] !== PNG_SIG[k]) throw corrupt('No es un PNG válido.');
  const chunks = [];
  let i = 8;
  while (i + 12 <= u8.length) {
    const length = u32be(u8, i);
    const type = bytesToLatin1(u8, i + 4, i + 8);
    const end = i + 12 + length;
    if (end > u8.length) throw corrupt(`PNG dañado: el chunk ${type} excede el archivo.`);
    chunks.push({ type, offset: i, dataStart: i + 8, dataEnd: i + 8 + length, end });
    i = end;
    if (type === 'IEND') break;
  }
  if (!chunks.length || chunks[0].type !== 'IHDR') throw corrupt('PNG dañado: falta IHDR.');
  return { chunks, end: i, trailing: u8.length - i };
}

export function stripPng(u8, { keepIcc = false } = {}) {
  const { chunks } = parsePng(u8);
  const out = [u8.subarray(0, 8)];
  for (const c of chunks) {
    if (PNG_KEEP.has(c.type) || (keepIcc && c.type === 'iCCP')) out.push(u8.subarray(c.offset, c.end));
  }
  return concatBytes(out);
}

/** Lee los chunks de texto (tEXt, zTXt, iTXt), descomprimiendo cuando hace falta. */
export async function readPngText(u8, chunks) {
  const out = [];
  for (const c of chunks) {
    if (!['tEXt', 'zTXt', 'iTXt'].includes(c.type)) continue;
    const data = u8.subarray(c.dataStart, c.dataEnd);
    const nul = data.indexOf(0);
    if (nul < 0) continue;
    const keyword = bytesToLatin1(data, 0, nul);
    try {
      if (c.type === 'tEXt') {
        out.push({ chunk: c.type, keyword, text: bytesToLatin1(data, nul + 1) });
      } else if (c.type === 'zTXt') {
        out.push({ chunk: c.type, keyword, text: bytesToLatin1(await inflate(data.subarray(nul + 2))) });
      } else {
        const compressed = data[nul + 1] === 1;
        let p = nul + 3;
        const langEnd = data.indexOf(0, p);
        const lang = bytesToLatin1(data, p, langEnd);
        p = langEnd + 1;
        const tkEnd = data.indexOf(0, p);
        p = tkEnd + 1;
        const raw = data.subarray(p);
        const text = decodeUtf8(compressed ? await inflate(raw) : raw);
        out.push({ chunk: c.type, keyword, text, lang });
      }
    } catch {
      out.push({ chunk: c.type, keyword, text: '[no se pudo descomprimir]' });
    }
  }
  return out;
}

export async function extractPng(u8) {
  const parsed = parsePng(u8);
  const blocks = [];
  const caBX = [];
  let exif = null;
  let animated = false;
  const ihdr = parsed.chunks[0];
  const width = u32be(u8, ihdr.dataStart);
  const height = u32be(u8, ihdr.dataStart + 4);
  for (const c of parsed.chunks) {
    if (c.type === 'acTL') animated = true;
    if (PNG_KEEP.has(c.type)) continue;
    blocks.push({ name: PNG_NAMES[c.type] || `Chunk ${c.type}`, size: c.end - c.offset, kind: c.type });
    if (c.type === 'eXIf') exif = u8.subarray(c.dataStart, c.dataEnd);
    if (c.type === 'caBX') caBX.push(u8.subarray(c.dataStart, c.dataEnd));
  }
  if (parsed.trailing > 0) blocks.push({ name: 'Datos tras IEND', size: parsed.trailing, kind: 'trailing' });
  const texts = await readPngText(u8, parsed.chunks);
  const xmpChunk = texts.find((t) => t.keyword === 'XML:com.adobe.xmp');
  return {
    blocks, texts: texts.filter((t) => t !== xmpChunk), xmp: xmpChunk ? xmpChunk.text : null,
    exif, caBX, animated, width, height,
  };
}

/* ======================================================================
 * WebP (RIFF)
 * ==================================================================== */

const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF']);
const WEBP_NAMES = { EXIF: 'EXIF', 'XMP ': 'XMP', ICCP: 'Perfil ICC', C2PA: 'C2PA' };

export function parseWebp(u8) {
  if (bytesToLatin1(u8, 0, 4) !== 'RIFF' || bytesToLatin1(u8, 8, 12) !== 'WEBP') throw corrupt('No es un WebP válido.');
  const chunks = [];
  const riffEnd = Math.min(u8.length, 8 + u32le(u8, 4));
  let i = 12;
  while (i + 8 <= riffEnd) {
    const type = bytesToLatin1(u8, i, i + 4);
    const size = u32le(u8, i + 4);
    const dataEnd = i + 8 + size;
    if (dataEnd > u8.length) throw corrupt(`WebP dañado: el chunk ${type} excede el archivo.`);
    const end = dataEnd + (size & 1); // relleno a par
    chunks.push({ type, offset: i, dataStart: i + 8, dataEnd, end: Math.min(end, u8.length) });
    i = end;
  }
  return { chunks };
}

export function stripWebp(u8, { keepIcc = false } = {}) {
  const { chunks } = parseWebp(u8);
  const parts = [];
  for (const c of chunks) {
    if (!(WEBP_KEEP.has(c.type) || (keepIcc && c.type === 'ICCP'))) continue;
    const bytes = u8.slice(c.offset, c.end);
    if (c.type === 'VP8X') {
      // Flags: 0x20 ICC, 0x10 alfa, 0x08 EXIF, 0x04 XMP, 0x02 animación
      let flags = bytes[8] & ~0x0c;
      if (!keepIcc) flags &= ~0x20;
      bytes[8] = flags;
    }
    parts.push(bytes);
  }
  const body = concatBytes(parts);
  const header = new Uint8Array(12);
  header.set([0x52, 0x49, 0x46, 0x46], 0);
  const riffSize = body.length + 4;
  header[4] = riffSize & 0xff;
  header[5] = (riffSize >> 8) & 0xff;
  header[6] = (riffSize >> 16) & 0xff;
  header[7] = (riffSize >>> 24) & 0xff;
  header.set([0x57, 0x45, 0x42, 0x50], 8);
  return concatBytes([header, body]);
}

export function extractWebp(u8) {
  const { chunks } = parseWebp(u8);
  const blocks = [];
  let exif = null;
  let xmp = null;
  const c2pa = [];
  let animated = false;
  let width = 0;
  let height = 0;
  for (const c of chunks) {
    const data = u8.subarray(c.dataStart, c.dataEnd);
    if (c.type === 'VP8X') {
      animated = !!(data[0] & 0x02);
      width = 1 + (data[4] | (data[5] << 8) | (data[6] << 16));
      height = 1 + (data[7] | (data[8] << 8) | (data[9] << 16));
    } else if (c.type === 'VP8 ' && !width) {
      width = (data[6] | (data[7] << 8)) & 0x3fff;
      height = (data[8] | (data[9] << 8)) & 0x3fff;
    } else if (c.type === 'VP8L' && !width) {
      const bits = data[1] | (data[2] << 8) | (data[3] << 16) | (data[4] << 24);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    }
    if (WEBP_KEEP.has(c.type)) continue;
    blocks.push({ name: WEBP_NAMES[c.type] || `Chunk ${c.type.trim()}`, size: c.end - c.offset, kind: c.type });
    if (c.type === 'EXIF') {
      // Algunos codificadores anteponen "Exif\0\0"
      exif = bytesToLatin1(data, 0, 4) === 'Exif' ? data.subarray(6) : data;
    }
    if (c.type === 'XMP ') xmp = decodeUtf8(data);
    if (c.type === 'C2PA') c2pa.push(data);
  }
  return { blocks, exif, xmp, c2pa, animated, width, height };
}

/* ======================================================================
 * GIF
 * ==================================================================== */

/** Avanza sobre una secuencia de sub-bloques GIF (tamaño + datos, terminada en 0). */
function skipSubBlocks(u8, i) {
  while (i < u8.length) {
    const n = u8[i];
    i += 1;
    if (n === 0) return i;
    i += n;
  }
  throw corrupt('GIF dañado: sub-bloques truncados.');
}

function readSubBlocks(u8, i) {
  const parts = [];
  while (i < u8.length && u8[i] !== 0) {
    parts.push(u8.subarray(i + 1, i + 1 + u8[i]));
    i += 1 + u8[i];
  }
  return concatBytes(parts);
}

export function parseGif(u8) {
  const sig = bytesToLatin1(u8, 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') throw corrupt('No es un GIF válido.');
  const width = u8[6] | (u8[7] << 8);
  const height = u8[8] | (u8[9] << 8);
  const packed = u8[10];
  let i = 13;
  if (packed & 0x80) i += 3 * (1 << ((packed & 7) + 1)); // tabla de color global
  const header = { offset: 0, end: i };
  const blocks = [];
  let frames = 0;
  while (i < u8.length) {
    const b = u8[i];
    if (b === 0x3b) { blocks.push({ type: 'trailer', offset: i, end: i + 1 }); i += 1; break; }
    if (b === 0x2c) {
      const p = u8[i + 9];
      let j = i + 10;
      if (p & 0x80) j += 3 * (1 << ((p & 7) + 1));
      j += 1; // tamaño mínimo LZW
      j = skipSubBlocks(u8, j);
      blocks.push({ type: 'image', offset: i, end: j });
      frames++;
      i = j;
      continue;
    }
    if (b === 0x21) {
      const label = u8[i + 1];
      const end = skipSubBlocks(u8, i + 2);
      const blk = { type: 'ext', label, offset: i, end };
      if (label === 0xff && u8[i + 2] === 11) blk.app = bytesToLatin1(u8, i + 3, i + 14);
      blocks.push(blk);
      i = end;
      continue;
    }
    throw corrupt(`GIF dañado: bloque desconocido 0x${b.toString(16)}.`);
  }
  return { header, blocks, width, height, frames, trailing: u8.length - i };
}

const GIF_KEEP_APPS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0']);

export function stripGif(u8, { keepIcc = false } = {}) {
  const { header, blocks } = parseGif(u8);
  const out = [u8.subarray(header.offset, header.end)];
  for (const b of blocks) {
    if (b.type === 'ext') {
      if (b.label === 0xfe) continue; // comentario
      if (b.label === 0xff) {
        const keep = GIF_KEEP_APPS.has(b.app) || (keepIcc && b.app && b.app.startsWith('ICCRGBG1'));
        if (!keep) continue;
      }
    }
    out.push(u8.subarray(b.offset, b.end));
  }
  if (blocks.at(-1)?.type !== 'trailer') out.push(new Uint8Array([0x3b]));
  return concatBytes(out);
}

export function extractGif(u8) {
  const parsed = parseGif(u8);
  const blocks = [];
  const comments = [];
  let xmp = null;
  const c2pa = [];
  for (const b of parsed.blocks) {
    if (b.type !== 'ext') continue;
    if (b.label === 0xfe) {
      blocks.push({ name: 'Comentario', size: b.end - b.offset, kind: 'comment' });
      comments.push(bytesToLatin1(readSubBlocks(u8, b.offset + 2)));
    } else if (b.label === 0xff && !GIF_KEEP_APPS.has(b.app)) {
      const app = b.app || '?';
      if (app.startsWith('XMP Data')) {
        blocks.push({ name: 'XMP', size: b.end - b.offset, kind: 'xmp' });
        // El XMP en GIF se guarda "en crudo" (no como sub-bloques); recortamos el tráiler mágico
        const raw = bytesToLatin1(u8, b.offset + 14, b.end);
        const endIdx = raw.indexOf('<?xpacket end');
        const close = endIdx >= 0 ? raw.indexOf('?>', endIdx) + 2 : raw.length;
        xmp = decodeUtf8(u8.subarray(b.offset + 14, b.offset + 14 + close));
      } else if (app.startsWith('ICCRGBG1')) {
        blocks.push({ name: 'Perfil ICC', size: b.end - b.offset, kind: 'icc' });
      } else if (app.startsWith('C2PA')) {
        blocks.push({ name: 'C2PA', size: b.end - b.offset, kind: 'c2pa' });
        c2pa.push(readSubBlocks(u8, b.offset + 14));
      } else {
        blocks.push({ name: `Extensión de aplicación (${app.trim()})`, size: b.end - b.offset, kind: 'app' });
      }
    }
  }
  if (parsed.trailing > 0) blocks.push({ name: 'Datos tras el final', size: parsed.trailing, kind: 'trailing' });
  return {
    blocks, comments, xmp, c2pa, width: parsed.width, height: parsed.height,
    animated: parsed.frames > 1,
  };
}

/* ======================================================================
 * ISO-BMFF (HEIC, AVIF, MP4…): solo inspección de cajas de primer nivel
 * ==================================================================== */

const C2PA_UUID = 'd8fec3d61b0e483c92975828877ec481';

export function scanBmff(u8) {
  const boxes = [];
  let i = 0;
  while (i + 8 <= u8.length && boxes.length < 2000) {
    let size = u32be(u8, i);
    const type = bytesToLatin1(u8, i + 4, i + 8);
    let header = 8;
    if (size === 1 && i + 16 <= u8.length) {
      size = u32be(u8, i + 8) * 2 ** 32 + u32be(u8, i + 12);
      header = 16;
    } else if (size === 0) size = u8.length - i;
    if (size < header) break;
    const box = { type, offset: i, size };
    if (type === 'uuid' && i + header + 16 <= u8.length) {
      box.uuid = Array.from(u8.subarray(i + header, i + header + 16), (b) => b.toString(16).padStart(2, '0')).join('');
      box.c2pa = box.uuid === C2PA_UUID;
    }
    boxes.push(box);
    i += size;
  }
  return boxes;
}

/* ======================================================================
 * Búsqueda genérica de paquetes XMP en cualquier binario (TIFF, HEIC, PDF…)
 * ==================================================================== */

export function findXmpPacket(u8) {
  const text = bytesToLatin1(u8, 0, Math.min(u8.length, 64 * 1024 * 1024));
  const start = text.indexOf('<x:xmpmeta');
  if (start < 0) return null;
  const end = text.indexOf('</x:xmpmeta>', start);
  if (end < 0) return null;
  return decodeUtf8(u8.subarray(start, end + 12));
}
