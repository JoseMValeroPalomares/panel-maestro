// Extracción de campos XMP relevantes sin depender de DOMParser
// (los Web Workers no tienen DOMParser). Soporta forma de atributo y de elemento.

/** Campos XMP que mostramos: [etiqueta, grupo, texto, sensible] */
const XMP_FIELDS = [
  ['dc:creator', 'autoria', 'Autor (XMP)', true],
  ['dc:rights', 'autoria', 'Derechos (XMP)', true],
  ['xmpRights:Owner', 'autoria', 'Propietario (XMP)', true],
  ['photoshop:AuthorsPosition', 'autoria', 'Cargo del autor', true],
  ['photoshop:Credit', 'autoria', 'Crédito', true],
  ['Iptc4xmpCore:CiEmailWork', 'autoria', 'Email de contacto', true],
  ['Iptc4xmpCore:CiTelWork', 'autoria', 'Teléfono de contacto', true],
  ['Iptc4xmpCore:CiAdrExtadr', 'autoria', 'Dirección de contacto', true],
  ['Iptc4xmpCore:CiUrlWork', 'autoria', 'Web de contacto', true],
  ['dc:title', 'descripcion', 'Título (XMP)', false],
  ['dc:description', 'descripcion', 'Descripción (XMP)', false],
  ['dc:subject', 'descripcion', 'Palabras clave (XMP)', false],
  ['photoshop:Headline', 'descripcion', 'Titular', false],
  ['xmp:Label', 'descripcion', 'Etiqueta', false],
  ['xmp:Rating', 'descripcion', 'Valoración', false],
  ['xmp:CreatorTool', 'software', 'Herramienta de creación', false],
  ['pdf:Producer', 'software', 'Productor PDF (XMP)', false],
  ['pdf:Keywords', 'descripcion', 'Palabras clave PDF (XMP)', false],
  ['xmp:CreateDate', 'fechas', 'Creación (XMP)', false],
  ['xmp:ModifyDate', 'fechas', 'Modificación (XMP)', false],
  ['xmp:MetadataDate', 'fechas', 'Fecha de metadatos', false],
  ['photoshop:DateCreated', 'fechas', 'Fecha de creación (Photoshop)', false],
  ['exif:DateTimeOriginal', 'fechas', 'Fecha original (XMP)', false],
  ['photoshop:City', 'ubicacion', 'Ciudad', true],
  ['photoshop:State', 'ubicacion', 'Provincia/Estado', true],
  ['photoshop:Country', 'ubicacion', 'País', true],
  ['Iptc4xmpCore:Location', 'ubicacion', 'Lugar', true],
  ['exif:GPSLatitude', 'ubicacion', 'Latitud (XMP)', true],
  ['exif:GPSLongitude', 'ubicacion', 'Longitud (XMP)', true],
  ['tiff:Make', 'camara', 'Fabricante (XMP)', false],
  ['tiff:Model', 'camara', 'Modelo (XMP)', false],
  ['aux:SerialNumber', 'camara', 'Nº de serie (XMP)', true],
  ['exifEX:BodySerialNumber', 'camara', 'Nº de serie del cuerpo (XMP)', true],
  ['aux:Lens', 'camara', 'Objetivo (XMP)', false],
  ['aux:OwnerName', 'autoria', 'Propietario de la cámara', true],
  ['xmpMM:DocumentID', 'identificadores', 'ID de documento', false],
  ['xmpMM:OriginalDocumentID', 'identificadores', 'ID de documento original', false],
  ['xmpMM:InstanceID', 'identificadores', 'ID de instancia', false],
  ['Iptc4xmpExt:DigitalSourceType', 'ia', 'Tipo de origen digital (IPTC)', false],
  ['plus:DataMining', 'descripcion', 'Permiso de minería de datos', false],
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const decodeEntities = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

/** Devuelve el valor de una propiedad XMP (atributo, elemento simple o lista rdf). */
export function getXmpValue(xmp, tag) {
  const t = escapeRe(tag);
  const attr = new RegExp(`\\s${t}="([^"]*)"`).exec(xmp);
  if (attr) return decodeEntities(attr[1]);
  const el = new RegExp(`<${t}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${t}>)`).exec(xmp);
  if (!el) return null;
  const inner = el[1] ?? '';
  // rdf:resource="..." (p. ej. DigitalSourceType)
  const res = /rdf:resource="([^"]*)"/.exec(el[0]);
  if (res) return decodeEntities(res[1]);
  const lis = [...inner.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
  const text = lis.length ? lis.filter(Boolean).join(', ') : inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? decodeEntities(text) : null;
}

/** "40,25.008N" → 40.4168 */
export function xmpGpsToDecimal(v) {
  const m = /^(\d+),(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?([NSEW])$/i.exec(String(v).trim());
  if (!m) return null;
  let d = Number(m[1]) + Number(m[2]) / 60 + (m[3] ? Number(m[3]) / 3600 : 0);
  if (/[SW]/i.test(m[4])) d = -d;
  return d;
}

/**
 * Convierte un paquete XMP en elementos de metadatos normalizados.
 * @returns {{items: Array, history: number, gps: {lat:number, lon:number}|null}}
 */
export function parseXmp(xmp) {
  const items = [];
  if (!xmp) return { items, history: 0, gps: null };
  for (const [tag, group, label, sensitive] of XMP_FIELDS) {
    const v = getXmpValue(xmp, tag);
    if (v) items.push({ group, label, value: v, sensitive, source: 'XMP', key: tag });
  }
  // Historial de edición (cada guardado en Photoshop/Lightroom añade un evento)
  const history = (xmp.match(/stEvt:action/g) || []).length;
  if (history) items.push({ group: 'software', label: 'Historial de edición (XMP)', value: `${history} eventos`, sensitive: false, source: 'XMP' });
  const crs = (xmp.match(/\scrs:\w+=/g) || []).length;
  if (crs) items.push({ group: 'otros', label: 'Ajustes de revelado (Camera Raw)', value: `${crs} parámetros`, sensitive: false, source: 'XMP' });
  let gps = null;
  const lat = getXmpValue(xmp, 'exif:GPSLatitude');
  const lon = getXmpValue(xmp, 'exif:GPSLongitude');
  if (lat && lon) {
    const la = xmpGpsToDecimal(lat);
    const lo = xmpGpsToDecimal(lon);
    if (la != null && lo != null) gps = { lat: la, lon: lo };
  }
  return { items, history, gps };
}
