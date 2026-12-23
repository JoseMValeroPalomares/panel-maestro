// Normaliza la salida de exifr (EXIF/GPS/IPTC/ICC) a una lista de campos agrupados.
// Cada campo: { group, label, value, sensitive, source, key }

import { dmsToDecimal, valueToText } from './utils.js';

/** Grupos que se muestran en la interfaz, en este orden. */
export const GROUPS = {
  ubicacion: 'Ubicación',
  autoria: 'Autoría y datos personales',
  camara: 'Cámara y dispositivo',
  software: 'Software',
  fechas: 'Fechas',
  descripcion: 'Descripción y texto',
  identificadores: 'Identificadores únicos',
  ia: 'Inteligencia artificial',
  tecnico: 'Datos técnicos',
  otros: 'Otros',
};

// [clave exifr, grupo, etiqueta, sensible]
const EXIF_MAP = [
  ['Make', 'camara', 'Fabricante', false],
  ['Model', 'camara', 'Modelo', false],
  ['LensMake', 'camara', 'Fabricante del objetivo', false],
  ['LensModel', 'camara', 'Objetivo', false],
  ['BodySerialNumber', 'camara', 'Nº de serie de la cámara', true],
  ['SerialNumber', 'camara', 'Nº de serie', true],
  ['LensSerialNumber', 'camara', 'Nº de serie del objetivo', true],
  ['InternalSerialNumber', 'camara', 'Nº de serie interno', true],
  ['CameraOwnerName', 'autoria', 'Propietario de la cámara', true],
  ['OwnerName', 'autoria', 'Propietario', true],
  ['Artist', 'autoria', 'Autor', true],
  ['Copyright', 'autoria', 'Copyright', true],
  ['XPAuthor', 'autoria', 'Autor (Windows)', true],
  ['HostComputer', 'autoria', 'Nombre del equipo', true],
  ['Software', 'software', 'Software', false],
  ['ProcessingSoftware', 'software', 'Software de procesado', false],
  ['DateTimeOriginal', 'fechas', 'Fecha de captura', false],
  ['CreateDate', 'fechas', 'Fecha de digitalización', false],
  ['DateTimeDigitized', 'fechas', 'Fecha de digitalización', false],
  ['ModifyDate', 'fechas', 'Fecha de modificación', false],
  ['DateTime', 'fechas', 'Fecha', false],
  ['OffsetTimeOriginal', 'fechas', 'Zona horaria', false],
  ['ImageDescription', 'descripcion', 'Descripción', false],
  ['UserComment', 'descripcion', 'Comentario de usuario', false],
  ['XPComment', 'descripcion', 'Comentario (Windows)', false],
  ['XPTitle', 'descripcion', 'Título (Windows)', false],
  ['XPSubject', 'descripcion', 'Asunto (Windows)', false],
  ['XPKeywords', 'descripcion', 'Palabras clave (Windows)', false],
  ['ImageUniqueID', 'identificadores', 'ID único de imagen', false],
  ['FNumber', 'tecnico', 'Apertura (f/)', false],
  ['ExposureTime', 'tecnico', 'Exposición (s)', false],
  ['ISO', 'tecnico', 'ISO', false],
  ['FocalLength', 'tecnico', 'Distancia focal (mm)', false],
  ['Orientation', 'tecnico', 'Orientación', false],
];

const SKIP = new Set(['MakerNote', 'thumbnail', 'ThumbnailOffset', 'ThumbnailLength']);

/** IPTC suele venir en UTF-8 sin declararlo y se lee como Latin-1 ("EspaÃ±a"): lo reparamos. */
function fixMojibake(s) {
  if (typeof s !== 'string' || !/[\u00c2-\u00f4][\u0080-\u00bf]/.test(s)) return s;
  try {
    const bytes = Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return s;
  }
}

function decodeUserComment(v) {
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) {
    // Cabecera de 8 bytes: "ASCII\0\0\0", "UNICODE\0"…
    const head = String.fromCharCode(...v.subarray(0, 8));
    const body = v.subarray(8);
    if (head.startsWith('UNICODE')) {
      // A1111 lo guarda en UTF-16 big-endian
      const be = body[0] === 0 && body.length > 1;
      return new TextDecoder(be ? 'utf-16be' : 'utf-16le').decode(body).replace(/\0+$/, '');
    }
    return new TextDecoder().decode(body).replace(/\0+$/, '');
  }
  return valueToText(v);
}

/**
 * @param {object} out salida de exifr.parse con mergeOutput:false
 * @returns {{items: Array, gps: {lat:number, lon:number, alt?:number}|null, exifFields: Array<{tag:string,value:string}>, orientation:number}}
 */
export function normalizeExifr(out) {
  const items = [];
  const exifFields = [];
  let gps = null;
  let orientation = 1;
  if (!out) return { items, gps, exifFields, orientation };

  const merged = { ...(out.ifd0 || {}), ...(out.exif || {}) };
  // exifr devuelve UserComment como bloque propio cuando se activa la opción userComment
  if (out.userComment && merged.UserComment == null) merged.UserComment = out.userComment;
  const used = new Set();
  for (const [key, group, label, sensitive] of EXIF_MAP) {
    if (merged[key] == null || used.has(label)) continue;
    let value = key === 'UserComment' ? decodeUserComment(merged[key]) : valueToText(merged[key]);
    if (key === 'Orientation') orientation = typeof merged[key] === 'number' ? merged[key] : orientation;
    if (!value) continue;
    used.add(label);
    items.push({ group, label, value, sensitive, source: 'EXIF', key });
    exifFields.push({ tag: key, value });
  }
  // Resto de etiquetas EXIF no mapeadas (se muestran agrupadas en "Otros")
  const mapped = new Set(EXIF_MAP.map((m) => m[0]));
  let extra = 0;
  for (const [k, v] of Object.entries(merged)) {
    if (mapped.has(k) || SKIP.has(k) || v == null) continue;
    extra++;
  }
  if (extra) items.push({ group: 'otros', label: 'Otras etiquetas EXIF técnicas', value: `${extra} etiquetas`, sensitive: false, source: 'EXIF' });
  if (out.exif?.MakerNote || out.ifd0?.MakerNote) items.push({ group: 'camara', label: 'MakerNote (datos privados del fabricante)', value: 'Presente', sensitive: true, source: 'EXIF' });

  // Orientación numérica real (exifr puede traducirla a texto)
  if (typeof out.ifd0?.Orientation === 'string') {
    const map = { 'Horizontal (normal)': 1, 'Mirror horizontal': 2, 'Rotate 180': 3, 'Mirror vertical': 4, 'Mirror horizontal and rotate 270 CW': 5, 'Rotate 90 CW': 6, 'Mirror horizontal and rotate 90 CW': 7, 'Rotate 270 CW': 8 };
    orientation = map[out.ifd0.Orientation] || 1;
  }

  // GPS
  const g = out.gps;
  if (g) {
    let lat = typeof g.latitude === 'number' ? g.latitude : dmsToDecimal(g.GPSLatitude, g.GPSLatitudeRef);
    let lon = typeof g.longitude === 'number' ? g.longitude : dmsToDecimal(g.GPSLongitude, g.GPSLongitudeRef);
    if (lat != null && lon != null && !(lat === 0 && lon === 0)) {
      gps = { lat, lon };
      items.push({ group: 'ubicacion', label: 'Coordenadas GPS', value: `${lat.toFixed(6)}, ${lon.toFixed(6)}`, sensitive: true, source: 'EXIF', key: 'GPS' });
    }
    if (g.GPSAltitude != null) {
      gps = gps ? { ...gps, alt: Number(g.GPSAltitude) } : gps;
      items.push({ group: 'ubicacion', label: 'Altitud', value: `${Number(g.GPSAltitude).toFixed(1)} m`, sensitive: true, source: 'EXIF' });
    }
    if (g.GPSDateStamp) items.push({ group: 'ubicacion', label: 'Fecha GPS', value: valueToText(g.GPSDateStamp), sensitive: true, source: 'EXIF' });
    if (g.GPSImgDirection != null) items.push({ group: 'ubicacion', label: 'Dirección de la cámara', value: `${Number(g.GPSImgDirection).toFixed(0)}°`, sensitive: true, source: 'EXIF' });
    const otherGps = Object.keys(g).filter((k) => !/^(latitude|longitude|GPSLatitude|GPSLongitude|GPSLatitudeRef|GPSLongitudeRef|GPSAltitude|GPSDateStamp|GPSImgDirection)$/.test(k));
    if (otherGps.length && !gps) items.push({ group: 'ubicacion', label: 'Etiquetas GPS', value: `${otherGps.length} etiquetas`, sensitive: true, source: 'EXIF' });
  }

  // Miniatura incrustada (IFD1)
  if (out.ifd1 && Object.keys(out.ifd1).length) {
    items.push({ group: 'otros', label: 'Miniatura incrustada', value: 'Sí (puede conservar la imagen original sin recortar)', sensitive: true, source: 'EXIF' });
  }

  // IPTC (IIM)
  if (out.iptc) {
    for (const [k, v] of Object.entries(out.iptc)) {
      const value = fixMojibake(valueToText(v));
      if (!value) continue;
      const personal = /byline|writer|contact|copyright|credit|city|country|state|sublocation|source|owner/i.test(k);
      const group = /city|country|state|sublocation|location/i.test(k) ? 'ubicacion' : personal ? 'autoria' : /date|time/i.test(k) ? 'fechas' : 'descripcion';
      items.push({ group, label: `${k} (IPTC)`, value, sensitive: personal, source: 'IPTC', key: k });
      exifFields.push({ tag: `IPTC:${k}`, value });
    }
  }

  // Perfil ICC: solo la descripción, es información técnica
  if (out.icc) {
    const desc = out.icc.ProfileDescription || out.icc.ProfileDescriptionML || out.icc.ProfileCreator;
    if (desc) items.push({ group: 'tecnico', label: 'Perfil de color ICC', value: valueToText(desc), sensitive: false, source: 'ICC' });
  }

  return { items, gps, exifFields, orientation };
}

/** Calcula indicadores para avisos visuales. */
export function computeFlags(items, extra = {}) {
  return {
    gps: items.some((i) => i.group === 'ubicacion' && i.sensitive),
    personal: items.some((i) => i.sensitive && i.group !== 'ubicacion'),
    ai: !!extra.ai,
    count: items.length,
  };
}
