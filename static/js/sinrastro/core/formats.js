// Detección del tipo de archivo por "magic bytes" (la extensión solo desempata).
// Nunca confiamos solo en la extensión: un .jpg puede ser realmente un PNG.

import { bytesToLatin1, splitName } from './utils.js';

/**
 * @typedef {Object} FormatInfo
 * @property {'image'|'pdf'|'office'|'media'|'unsupported'} kind
 * @property {string} format  identificador interno (jpeg, png, docx, mp4…)
 * @property {string} label   texto para la interfaz
 * @property {string} mime
 */

const OFFICE = {
  docx: ['Word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  docm: ['Word (macros)', 'application/vnd.ms-word.document.macroEnabled.12'],
  dotx: ['Plantilla Word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.template'],
  xlsx: ['Excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  xlsm: ['Excel (macros)', 'application/vnd.ms-excel.sheet.macroEnabled.12'],
  pptx: ['PowerPoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  pptm: ['PowerPoint (macros)', 'application/vnd.ms-powerpoint.presentation.macroEnabled.12'],
  ppsx: ['PowerPoint (presentación)', 'application/vnd.openxmlformats-officedocument.presentationml.slideshow'],
};

const MEDIA_EXT = {
  mp3: ['MP3', 'audio/mpeg'],
  m4a: ['M4A', 'audio/mp4'],
  aac: ['AAC', 'audio/aac'],
  flac: ['FLAC', 'audio/flac'],
  wav: ['WAV', 'audio/wav'],
  ogg: ['OGG', 'audio/ogg'],
  opus: ['Opus', 'audio/ogg'],
  mp4: ['MP4', 'video/mp4'],
  m4v: ['M4V', 'video/mp4'],
  mov: ['MOV', 'video/quicktime'],
  mkv: ['MKV', 'video/x-matroska'],
  webm: ['WebM', 'video/webm'],
  avi: ['AVI', 'video/x-msvideo'],
  '3gp': ['3GP', 'video/3gpp'],
};

const img = (format, label, mime) => ({ kind: 'image', format, label, mime });
const media = (format) => ({ kind: 'media', format, label: MEDIA_EXT[format][0], mime: MEDIA_EXT[format][1] });

/**
 * @param {Uint8Array} head primeros bytes del archivo (≥ 64)
 * @param {string} name nombre del archivo
 * @returns {FormatInfo}
 */
export function detectFormat(head, name = '') {
  const ext = splitName(name).ext.toLowerCase();
  const s = bytesToLatin1(head, 0, Math.min(head.length, 64));
  const b = head;

  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return img('jpeg', 'JPEG', 'image/jpeg');
  if (s.startsWith('\x89PNG\r\n\x1a\n')) return img('png', 'PNG', 'image/png');
  if (s.startsWith('GIF87a') || s.startsWith('GIF89a')) return img('gif', 'GIF', 'image/gif');
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return img('webp', 'WebP', 'image/webp');
  if (s.startsWith('II*\0') || s.startsWith('MM\0*')) return img('tiff', 'TIFF', 'image/tiff');
  if (s.startsWith('BM') && ext === 'bmp') return img('bmp', 'BMP', 'image/bmp');
  if (s.startsWith('%PDF-')) return { kind: 'pdf', format: 'pdf', label: 'PDF', mime: 'application/pdf' };

  // Contenedores ISO-BMFF (HEIC, AVIF, MP4, MOV, M4A…)
  if (s.slice(4, 8) === 'ftyp') {
    const brands = s.slice(8, 64);
    const major = s.slice(8, 12);
    if (/avif|avis/.test(major) || (/mif1|msf1/.test(major) && /avif/.test(brands)))
      return img('avif', 'AVIF', 'image/avif');
    if (/heic|heix|hevc|hevx|heim|heis|mif1|msf1/.test(major)) return img('heic', 'HEIC', 'image/heic');
    if (major === 'qt  ') return media('mov');
    if (/M4A |M4B /.test(major)) return media('m4a');
    if (major.startsWith('3g')) return media('3gp');
    return media(ext === 'm4v' ? 'm4v' : ext === 'mov' ? 'mov' : ext === 'm4a' ? 'm4a' : 'mp4');
  }

  // ZIP → solo aceptamos Office Open XML
  if (s.startsWith('PK\x03\x04')) {
    if (OFFICE[ext]) return { kind: 'office', format: ext, label: OFFICE[ext][0], mime: OFFICE[ext][1] };
    return { kind: 'unsupported', format: 'zip', label: 'ZIP', mime: 'application/zip' };
  }

  if (s.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && ext === 'mp3')) return media('mp3');
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return media('aac');
  if (s.startsWith('fLaC')) return media('flac');
  if (s.startsWith('OggS')) return media(ext === 'opus' ? 'opus' : 'ogg');
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WAVE') return media('wav');
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'AVI ') return media('avi');
  if (s.startsWith('\x1a\x45\xdf\xa3')) return media(ext === 'webm' ? 'webm' : 'mkv');

  if (s.startsWith('\xd0\xcf\x11\xe0'))
    return { kind: 'unsupported', format: 'ole', label: 'Office antiguo (.doc/.xls)', mime: '' };

  return { kind: 'unsupported', format: ext || 'desconocido', label: ext ? ext.toUpperCase() : 'Desconocido', mime: '' };
}

/** Extensiones aceptadas por el selector de archivos (orientativo; la detección real es por contenido). */
export const ACCEPT = [
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.avif', '.tif', '.tiff',
  '.pdf', ...Object.keys(OFFICE).map((e) => `.${e}`), ...Object.keys(MEDIA_EXT).map((e) => `.${e}`),
].join(',');
