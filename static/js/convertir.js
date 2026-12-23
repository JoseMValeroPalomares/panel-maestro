/* ==========================================================================
   convertir.js — Herramientas → Convertidor (window.Convertir). Suelta archivos, elige a qué pasarlos y descárgalos
   (uno a uno o en ZIP). Qué hace cada cosa:
     · imágenes (también SVG y HEIC si el equipo sabe), audio y vídeo → servidor (app/convertir.py: Pillow, ffmpeg)
     · varias imágenes → un PDF (en el orden de la lista) → servidor
     · PDF → imágenes por página o texto → pdf.js en el navegador (static/vendor/pdfjs)
     · tablas CSV, TSV, JSON y XLSX entre sí y a Markdown → aquí (XLSX con hoja-xlsx.js y hoja-motor.js)
     · Markdown → HTML (marked + DOMPurify, saneado) → aquí
   Lo de arriba (leer y escribir CSV, JSON, Markdown, saber qué es un archivo) es puro y se prueba en
   tests/js/convertir.test.mjs. Nada se guarda: el servidor usa un temporal que borra al responder.
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- Tipos ---------- */
  const TIPOS = {
    imagen: { nombre: 'Imágenes', icono: 'image', servidor: true },
    svg: { nombre: 'SVG', icono: 'shapes', servidor: true },
    heic: { nombre: 'HEIC', icono: 'image', servidor: true },
    audio: { nombre: 'Audio', icono: 'music', servidor: true },
    video: { nombre: 'Vídeo', icono: 'film', servidor: true },
    pdf: { nombre: 'PDF', icono: 'file-text' },
    tabla: { nombre: 'Tablas', icono: 'sheet' },
    markdown: { nombre: 'Markdown', icono: 'file-code' },
  };
  const ETIQUETA = {
    jpg: 'JPG', png: 'PNG', webp: 'WebP', avif: 'AVIF', gif: 'GIF', bmp: 'BMP', tiff: 'TIFF', ico: 'ICO (icono)', pdf: 'PDF',
    mp3: 'MP3', m4a: 'M4A (AAC)', ogg: 'OGG (Vorbis)', opus: 'Opus', flac: 'FLAC', wav: 'WAV', mp4: 'MP4 (H.264)',
    webm: 'WebM (VP9)', mkv: 'MKV', txt: 'Texto (.txt)', csv: 'CSV', tsv: 'TSV', json: 'JSON', xlsx: 'Excel (.xlsx)',
    md: 'Tabla Markdown', html: 'HTML',
  };
  const DESTINO_INICIAL = { imagen: 'jpg', svg: 'png', heic: 'jpg', audio: 'mp3', video: 'mp4', pdf: 'png', tabla: 'xlsx', markdown: 'html' };
  const ALTERNATIVA = { jpg: 'png', png: 'jpg', gif: 'webp', webp: 'png', mp3: 'm4a', mp4: 'webm', xlsx: 'csv', csv: 'xlsx' };
  const EXT_AUDIO = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav']);

  const ext = (nombre) => (/\.([a-z0-9]{1,6})$/i.exec(nombre || '')?.[1] || '').toLowerCase();
  const raiz = (nombre) => String(nombre || 'archivo').replace(/\.[a-z0-9]{1,6}$/i, '') || 'archivo';
  const ascii = (b, i, n) => String.fromCharCode(...b.slice(i, i + n));

  // Qué es un archivo por su firma (y la extensión cuando la firma no basta) → { tipo, formato } o null
  function detectar(cabeza, nombre) {
    const b = cabeza, e = ext(nombre);
    const empieza = (...xs) => xs.every((x, i) => b[i] === x);
    if (ascii(b, 0, 5) === '%PDF-') return { tipo: 'pdf', formato: 'pdf' };
    if (empieza(0x89, 0x50, 0x4e, 0x47)) return { tipo: 'imagen', formato: 'png' };
    if (empieza(0xff, 0xd8, 0xff)) return { tipo: 'imagen', formato: 'jpg' };
    if (ascii(b, 0, 4) === 'GIF8') return { tipo: 'imagen', formato: 'gif' };
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { tipo: 'imagen', formato: 'webp' };
    if (ascii(b, 0, 2) === 'BM') return { tipo: 'imagen', formato: 'bmp' };
    if (empieza(0x49, 0x49, 0x2a, 0) || empieza(0x4d, 0x4d, 0, 0x2a)) return { tipo: 'imagen', formato: 'tiff' };
    if (empieza(0, 0, 1, 0)) return { tipo: 'imagen', formato: 'ico' };
    if (ascii(b, 4, 4) === 'ftyp') {
      const marca = ascii(b, 8, 4);
      if (['avif', 'avis'].includes(marca)) return { tipo: 'imagen', formato: 'avif' };
      if (['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'].includes(marca)) return { tipo: 'heic', formato: 'heic' };
      if (/^M4[AB] $/.test(marca) || e === 'm4a') return { tipo: 'audio', formato: 'm4a' };
      return { tipo: 'video', formato: marca === 'qt  ' ? 'mov' : 'mp4' };
    }
    if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && e === 'mp3')) return { tipo: 'audio', formato: 'mp3' };
    if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return { tipo: 'audio', formato: 'aac' };
    if (ascii(b, 0, 4) === 'fLaC') return { tipo: 'audio', formato: 'flac' };
    if (ascii(b, 0, 4) === 'OggS') return { tipo: e === 'ogv' ? 'video' : 'audio', formato: e === 'opus' ? 'opus' : 'ogg' };
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return { tipo: 'audio', formato: 'wav' };
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'AVI ') return { tipo: 'video', formato: 'avi' };
    if (empieza(0x1a, 0x45, 0xdf, 0xa3)) return { tipo: EXT_AUDIO.has(e) || e === 'mka' ? 'audio' : 'video', formato: e === 'webm' ? 'webm' : 'mkv' };
    if (ascii(b, 0, 2) === 'PK') return e === 'xlsx' ? { tipo: 'tabla', formato: 'xlsx' } : null;
    // Texto: SVG por su contenido; tablas y Markdown por la extensión
    const texto = new TextDecoder().decode(b).replace(/^\ufeff/, '').trimStart().toLowerCase();
    if (texto.startsWith('<svg') || (texto.startsWith('<?xml') && texto.includes('<svg')) || (e === 'svg' && texto.startsWith('<'))) return { tipo: 'svg', formato: 'svg' };
    if (['csv', 'tsv', 'json'].includes(e)) return { tipo: 'tabla', formato: e };
    if (['md', 'markdown', 'mdown'].includes(e)) return { tipo: 'markdown', formato: 'md' };
    return null;
  }

  // A qué puede pasar cada tipo en este equipo (`caps` = GET /api/convertir/formatos)
  function destinos(tipo, formato, caps) {
    const c = caps || {};
    switch (tipo) {
      case 'imagen': return c.imagen || [];
      case 'svg': return c.svg ? (c.imagen || []) : [];
      case 'heic': return c.heic ? (c.imagen || []) : [];
      case 'audio': return c.audio || [];
      case 'video': return c.video || [];
      case 'pdf': return ['png', 'jpg', 'webp', 'txt'];
      case 'tabla': return ['xlsx', 'csv', 'tsv', 'json', 'md'].filter((f) => f !== formato);
      case 'markdown': return ['html'];
      default: return [];
    }
  }
  function destinoPara(tipo, formato, lista, preferido) {
    for (const f of [preferido, ALTERNATIVA[formato], DESTINO_INICIAL[tipo]]) if (f && f !== formato && lista.includes(f)) return f;
    return lista.find((f) => f !== formato) || lista[0] || null;
  }

  /* ---------- CSV ---------- */
  function separador(texto) {
    const linea = [];
    let dentro = false;
    for (const ch of texto.slice(0, 4000)) {
      if (ch === '"') dentro = !dentro;
      else if (!dentro && (ch === '\n' || ch === '\r')) { if (linea.length || ch === '\n') break; }
      else if (!dentro) linea.push(ch);
    }
    const cuenta = (s) => linea.filter((c) => c === s).length;
    const [mejor, veces] = ['\t', ';', ',', '|'].map((c) => [c, cuenta(c)]).sort((a, b) => b[1] - a[1])[0];
    return veces ? mejor : ',';
  }
  function csvLeer(texto, sep) {
    const s = String(texto).replace(/^\ufeff/, '');
    sep = sep || separador(s);
    const filas = [];
    let fila = [], campo = '', dentro = false, i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (dentro) {
        if (ch === '"') {
          if (s[i + 1] === '"') { campo += '"'; i += 2; continue; }
          dentro = false; i++; continue;
        }
        campo += ch; i++; continue;
      }
      if (ch === '"' && campo === '') { dentro = true; i++; continue; }
      if (ch === sep) { fila.push(campo); campo = ''; i++; continue; }
      if (ch === '\r' || ch === '\n') {
        fila.push(campo); filas.push(fila); fila = []; campo = '';
        i += ch === '\r' && s[i + 1] === '\n' ? 2 : 1;
        continue;
      }
      campo += ch; i++;
    }
    if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila); }
    // Sin filas vacías al final
    while (filas.length && filas[filas.length - 1].every((c) => c === '')) filas.pop();
    return { filas, sep };
  }
  function csvEscribir(filas, sep = ',') {
    const celda = (v) => {
      const t = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      return new RegExp(`["\\r\\n${sep === '\t' ? '\\t' : sep.replace(/[|\\]/g, '\\$&')}]`).test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    return filas.map((f) => f.map(celda).join(sep)).join('\r\n') + '\r\n';
  }

  // «12», «-3.5» y, si el separador no es la coma, «3,5» son números; «007» o «1.000.000» se quedan como texto
  function numero(t, sep) {
    if (typeof t !== 'string') return t;
    const s = t.trim();
    if (/^-?(0|[1-9]\d*)(\.\d+)?(e[+-]?\d+)?$/i.test(s)) return Number(s);
    if (sep !== ',' && /^-?(0|[1-9]\d*),\d+$/.test(s)) return Number(s.replace(',', '.'));
    return t;
  }
  function pareceCabecera(fila) {
    if (!fila || !fila.length) return false;
    const vistos = new Set();
    return fila.every((c) => {
      const t = String(c ?? '').trim();
      if (!t || vistos.has(t)) return false;
      vistos.add(t);
      return true;
    }) && fila.some((c) => typeof numero(String(c), ';') !== 'number');
  }

  /* ---------- JSON ---------- */
  // Filas → JSON: lista de objetos si la primera fila es una cabecera; si no, lista de listas
  function filasAJson(filas, sep) {
    const tipar = (v) => numero(v, sep);
    if (filas.length > 1 && pareceCabecera(filas[0])) {
      const cab = filas[0].map(String);
      return filas.slice(1).map((f) => Object.fromEntries(cab.map((k, i) => [k, tipar(f[i] ?? '')])));
    }
    return filas.map((f) => f.map(tipar));
  }
  function jsonAFilas(texto) {
    let d = JSON.parse(String(texto).replace(/^\ufeff/, ''));
    if (d && !Array.isArray(d) && typeof d === 'object') {
      const listas = Object.values(d).filter(Array.isArray);
      d = listas.length === 1 ? listas[0] : [d];
    }
    if (!Array.isArray(d)) d = [d];
    const plano = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : v);
    if (d.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
      const cab = [];
      for (const o of d) for (const k of Object.keys(o)) if (!cab.includes(k)) cab.push(k);
      return [cab, ...d.map((o) => cab.map((k) => plano(o[k])))];
    }
    return d.map((x) => (Array.isArray(x) ? x.map(plano) : [plano(x)]));
  }

  /* ---------- Markdown ---------- */
  function filasAMd(filas) {
    if (!filas.length) return '';
    const ancho = Math.max(...filas.map((f) => f.length));
    const celda = (v) => String(v ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
    const linea = (f) => `| ${Array.from({ length: ancho }, (_, i) => celda(f[i])).join(' | ')} |`;
    const cab = linea(filas[0]);
    const sep = `| ${Array.from({ length: ancho }, (_, i) => (typeof filas[1]?.[i] === 'number' ? '---:' : '---')).join(' | ')} |`;
    return [cab, sep, ...filas.slice(1).map(linea)].join('\n') + '\n';
  }
  function documentoHtml(titulo, cuerpo) {
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<style>
:root { color-scheme: light dark; }
body { max-width: 46rem; margin: 2.5rem auto; padding: 0 1.25rem; font: 17px/1.6 system-ui, sans-serif; }
h1, h2, h3 { line-height: 1.25; text-wrap: balance; }
pre { overflow: auto; padding: .8rem 1rem; border-radius: 8px; background: color-mix(in srgb, currentColor 7%, transparent); }
code { font: .9em ui-monospace, monospace; }
table { border-collapse: collapse; }
th, td { padding: .35rem .7rem; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); }
blockquote { margin-left: 0; padding-left: 1rem; border-left: 3px solid color-mix(in srgb, currentColor 30%, transparent); }
img { max-width: 100%; }
</style>
</head>
<body>
${cuerpo}
</body>
</html>
`;
  }
  const tituloMd = (md, alt) => /^#\s+(.+)$/m.exec(md)?.[1].trim() || alt;

  const publico = { detectar, destinos, destinoPara, csvLeer, csvEscribir, numero, filasAJson, jsonAFilas, filasAMd, documentoHtml, tituloMd, ETIQUETA, TIPOS };
  window.Convertir = publico;
  if (!window.Herramientas || typeof document === 'undefined') return;

  /* ====================================================================== Página */
  const PREFS = { destinos: 'convertir.destinos', calidad: 'convertir.calidad', lado: 'convertir.lado' };
  const LADOS = [[0, 'Tamaño original'], [3840, 'Hasta 3840 px'], [2560, 'Hasta 2560 px'], [1920, 'Hasta 1920 px'], [1280, 'Hasta 1280 px'], [800, 'Hasta 800 px'], [400, 'Hasta 400 px']];
  const VISTA_PREVIA = new Set(['png', 'jpg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
  const MIME = {
    png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', txt: 'text/plain;charset=utf-8', csv: 'text/csv;charset=utf-8',
    tsv: 'text/tab-separated-values;charset=utf-8', json: 'application/json', md: 'text/markdown;charset=utf-8', html: 'text/html;charset=utf-8',
  };
  const MAX_TEXTO = 60 * 1024 * 1024;
  const MAX_PAGINAS = 300;

  const bytes = (n) => {
    if (!Number.isFinite(n)) return '';
    if (n < 1024) return `${n} B`;
    const u = ['KB', 'MB', 'GB'];
    let v = n / 1024, i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v.toLocaleString('es-ES', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${u[i]}`;
  };
  const delta = (a, b) => {
    if (!a || !b) return '';
    const p = Math.round((b / a - 1) * 100);
    return p === 0 ? '' : `${p > 0 ? '+' : '−'}${Math.abs(p)} %`;
  };

  /* ---------- Cargas perezosas ---------- */
  let pdfjs = null, jszip = null, md = null;
  function cargarPdf() {
    pdfjs ??= import('/static/vendor/pdfjs/pdf.min.mjs').then((m) => { m.GlobalWorkerOptions.workerSrc = '/static/vendor/pdfjs/pdf.worker.min.mjs'; return m; });
    pdfjs.catch(() => { pdfjs = null; });
    return pdfjs;
  }
  function cargarZip() {
    jszip ??= import('/static/vendor/jszip/jszip.mjs').then((m) => m.default);
    jszip.catch(() => { jszip = null; });
    return jszip;
  }
  function script(src) {
    return new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => mal(new Error(`No se pudo cargar ${src}`));
      document.head.append(s);
    });
  }
  function cargarMarkdown() {
    md ??= Promise.all([window.marked ? null : script('/static/vendor/marked/marked.min.js'), window.DOMPurify ? null : script('/static/vendor/dompurify/purify.min.js')]);
    md.catch(() => { md = null; });
    return md;
  }

  /* ---------- Envío al servidor con progreso ---------- */
  function enviar(url, campos, onProgreso) {
    return new Promise((ok, mal) => {
      const fd = new FormData();
      for (const [k, v] of campos) fd.append(k, ...(Array.isArray(v) ? v : [v]));
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.responseType = 'blob';
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgreso?.(0.6 * (e.loaded / e.total), 'Subiendo'); };
      xhr.upload.onload = () => onProgreso?.(0.6, 'Convirtiendo');
      xhr.onprogress = (e) => { if (e.lengthComputable && e.total) onProgreso?.(0.6 + 0.4 * (e.loaded / e.total), 'Recibiendo'); };
      xhr.onerror = () => mal(new Error('Sin conexión con el panel'));
      xhr.onload = async () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const nombre = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(xhr.getResponseHeader('Content-Disposition') || '')?.[1];
          ok({ blob: xhr.response, nombre: nombre ? decodeURIComponent(nombre) : null });
          return;
        }
        let msg = `Error ${xhr.status}`;
        try { msg = JSON.parse(await xhr.response.text()).detail || msg; } catch { /* sin JSON */ }
        if (xhr.status === 413 && !/MB|píxeles|imágenes/.test(msg)) msg = 'El archivo es demasiado grande';
        mal(Object.assign(new Error(msg), { status: xhr.status }));
      };
      xhr.send(fd);
    });
  }

  /* ---------- Conversiones en el navegador ---------- */
  async function leerFilas(entrada) {
    const { formato, file } = entrada;
    if (formato === 'xlsx') {
      const { doc, avisos } = await HojaXlsx.importar(await file.arrayBuffer());
      const L = HojaMotor.libro(doc);
      let maxR = 0, maxC = 0;
      const pos = [];
      for (const k of Object.keys(doc.celdas || {})) {
        const p = HojaMotor.parseRef(k);
        if (!p) continue;
        pos.push([k, p]);
        maxR = Math.max(maxR, p.r); maxC = Math.max(maxC, p.c);
      }
      const filas = Array.from({ length: maxR }, () => Array(maxC).fill(''));
      for (const [k, p] of pos) {
        const raw = doc.celdas[k];
        let v = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : L.valor(k);
        if (v && typeof v === 'object' && v.error) v = v.error;
        filas[p.r - 1][p.c - 1] = v ?? '';
      }
      return { filas, sep: ';', avisos };
    }
    if (file.size > MAX_TEXTO) throw new Error(`Ocupa ${bytes(file.size)}: las tablas de texto van hasta ${bytes(MAX_TEXTO)}`);
    const texto = await file.text();
    if (formato === 'json') return { filas: jsonAFilas(texto), sep: ',' };
    const { filas, sep } = csvLeer(texto, formato === 'tsv' ? '\t' : undefined);
    return { filas, sep };
  }
  async function convertirTabla(entrada, destino) {
    const { filas, sep, avisos } = await leerFilas(entrada);
    if (!filas.length) throw new Error('La tabla está vacía');
    const base = raiz(entrada.file.name);
    let blob;
    if (destino === 'xlsx') {
      const celdas = {};
      filas.forEach((f, r) => f.forEach((v, c) => {
        if (v === '' || v === null || v === undefined) return;
        let x = numero(v, sep);
        if (typeof x === 'string' && /^[=+\-@']/.test(x) && typeof numero(x, sep) !== 'number') x = `'${x}`;  // texto, nunca fórmula
        celdas[HojaMotor.ref(c + 1, r + 1)] = x;
      }));
      blob = await HojaXlsx.exportar({ celdas, cols: {}, estilos: {}, cabecera: pareceCabecera(filas[0]), filas: filas.length, ncols: Math.max(...filas.map((f) => f.length)) }, base);
    } else if (destino === 'json') {
      blob = new Blob([JSON.stringify(filasAJson(filas, sep), null, 2) + '\n'], { type: MIME.json });
    } else if (destino === 'md') {
      blob = new Blob([filasAMd(filas)], { type: MIME.md });
    } else {
      // CSV con «;» si los números llevan coma decimal (lo que abre bien Excel en español); si no, con «,»
      const s = destino === 'tsv' ? '\t' : sep === ';' ? ';' : ',';
      blob = new Blob(['\ufeff' + csvEscribir(filas, s)], { type: MIME[destino] });
    }
    return { archivos: [{ nombre: `${base}.${destino}`, blob }], notas: avisos || [] };
  }
  async function convertirMarkdown(entrada) {
    await cargarMarkdown();
    const texto = await entrada.file.text();
    const cuerpo = renderMarkdown(texto, { breaks: false });  // el saneado común (ui.js), ya con marked y DOMPurify cargados
    const html = documentoHtml(tituloMd(texto, raiz(entrada.file.name)), cuerpo);
    return { archivos: [{ nombre: `${raiz(entrada.file.name)}.html`, blob: new Blob([html], { type: MIME.html }) }] };
  }
  async function convertirPdf(entrada, destino, opciones, progreso) {
    const lib = await cargarPdf();
    const tarea = lib.getDocument({
      data: new Uint8Array(await entrada.file.arrayBuffer()), isEvalSupported: false, enableXfa: false, useWasm: false,
      cMapUrl: '/static/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/static/vendor/pdfjs/standard_fonts/',
    });
    let pdf;
    try { pdf = await tarea.promise; } catch (e) {
      throw new Error(e?.name === 'PasswordException' ? 'El PDF tiene contraseña: quítala antes de convertirlo' : 'No se pudo abrir el PDF');
    }
    const base = raiz(entrada.file.name);
    const n = Math.min(pdf.numPages, MAX_PAGINAS);
    const notas = pdf.numPages > n ? [`Solo las ${n} primeras páginas de ${pdf.numPages}`] : [];
    try {
      if (destino === 'txt') {
        const partes = [];
        for (let i = 1; i <= n; i++) {
          const pag = await pdf.getPage(i);
          const tc = await pag.getTextContent();
          partes.push(tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('').trim());
          pag.cleanup();
          progreso(i / n);
        }
        const texto = partes.join('\n\n\f\n\n');
        if (!texto.replace(/\s/g, '')) notas.push('El PDF no tiene texto (¿es un escaneo?): el .txt sale vacío');
        return { archivos: [{ nombre: `${base}.txt`, blob: new Blob([texto + '\n'], { type: MIME.txt }) }], notas };
      }
      const archivos = [];
      const dig = String(n).length;
      for (let i = 1; i <= n; i++) {
        const pag = await pdf.getPage(i);
        const v1 = pag.getViewport({ scale: 1 });
        // 150 ppp de base, o el lado máximo pedido; nunca más de 16 Mpx
        let escala = opciones.lado ? opciones.lado / Math.max(v1.width, v1.height) : 150 / 72;
        escala = Math.min(escala, Math.sqrt(16e6 / (v1.width * v1.height)));
        const vp = pag.getViewport({ scale: escala });
        const lienzo = document.createElement('canvas');
        lienzo.width = Math.ceil(vp.width); lienzo.height = Math.ceil(vp.height);
        const ctx = lienzo.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, lienzo.width, lienzo.height);
        await pag.render({ canvasContext: ctx, viewport: vp }).promise;
        const blob = await new Promise((ok) => lienzo.toBlob(ok, MIME[destino], opciones.calidad / 100));
        if (!blob) throw new Error('El navegador no pudo crear la imagen');
        archivos.push({ nombre: n === 1 ? `${base}.${destino}` : `${base}-${String(i).padStart(dig, '0')}.${destino}`, blob });
        lienzo.width = lienzo.height = 0;
        pag.cleanup();
        progreso(i / n);
      }
      return { archivos, notas };
    } finally {
      tarea.destroy();
    }
  }

  /* ---------- Montaje ---------- */
  Herramientas.registrar('convertir', {
    async montar(root) {
      const S = {
        caps: null, entradas: new Map(), seq: 0,
        destinos: { ...(Prefs.get(PREFS.destinos, {}) || {}) },
        calidad: Number(Prefs.get(PREFS.calidad, 85)) || 85,
        lado: Number(Prefs.get(PREFS.lado, 0)) || 0,
      };
      root.innerHTML = `
        <div class="cv">
          <div class="cv-drop" id="cvDrop">
            <span class="cv-drop-ic" aria-hidden="true">${icon('arrow-right-left', 'icon')}</span>
            <div class="cv-drop-txt">
              <p class="cv-drop-t">Suelta aquí lo que quieras convertir</p>
              <p class="small muted">Imágenes, SVG, audio, vídeo, PDF, tablas (CSV, JSON, Excel) y Markdown. Se convierte en este equipo y no se guarda nada.</p>
            </div>
            <button type="button" class="btn btn-primary" id="cvElegir">${icon('plus')}Elegir archivos</button>
            <input type="file" id="cvInput" multiple hidden>
          </div>
          <div class="cv-barra" id="cvBarra" hidden>
            <div class="cv-opc">
              <label class="cv-campo"><span class="field-label">Calidad</span>
                <input type="range" id="cvCalidad" min="10" max="100" step="5" value="${S.calidad}" aria-describedby="cvCalidadV">
                <output id="cvCalidadV" class="tabular">${S.calidad} %</output></label>
              <label class="cv-campo"><span class="field-label">Tamaño</span>
                <select class="select input-sm" id="cvLado">${LADOS.map(([v, t]) => `<option value="${v}"${v === S.lado ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
              <div class="cv-todos" id="cvTodos"></div>
            </div>
            <div class="cv-acc-g">
              <p class="small muted tabular cv-resumen" id="cvResumen" aria-live="polite"></p>
              <button type="button" class="btn btn-primary btn-sm" id="cvTodo">${icon('arrow-right-left')}Convertir todo</button>
              <button type="button" class="btn btn-sm" id="cvPdf" hidden>${icon('files')}Unir en un PDF</button>
              <button type="button" class="btn btn-sm" id="cvZip">${icon('download')}Descargar todo (ZIP)</button>
              <button type="button" class="btn btn-ghost btn-sm" id="cvVaciar">Vaciar</button>
            </div>
          </div>
          <ul class="cv-lista" id="cvLista" aria-label="Archivos para convertir"></ul>
          <p class="cv-pie small muted">${icon('shield-check', 'icon-sm')}<span>Imágenes, audio y vídeo pasan por el servidor del panel (Pillow y ffmpeg) y se borran al devolver el resultado; PDF, tablas y Markdown se convierten en este navegador. Los metadatos (GPS, autor) no pasan a la copia.</span></p>
        </div>
        <div class="cv-velo" id="cvVelo" hidden aria-hidden="true"><p>${icon('upload', 'icon')}<span>Suelta para convertir</span></p></div>`;
      const $ = (id) => root.querySelector(`#${id}`);
      const lista = $('cvLista');
      const input = $('cvInput');
      Herramientas.titulo('Convertidor');

      // Sin esperar aquí: la página escucha desde el principio y un archivo soltado mientras tanto no se pierde (anadir)
      const caps = api('/api/convertir/formatos', { quiet: true }).catch(() => ({ imagen: [], audio: [], video: [] }));

      /* ----- Pintar ----- */
      const tipoTxt = (e) => (e.formato === 'md' ? 'Markdown' : e.formato ? (ETIQUETA[e.formato] || e.formato.toUpperCase()).replace(/ \(.*\)$/, '') : 'Archivo');
      function opcionesDe(e) {
        return e.lista.map((f) => `<option value="${f}"${f === e.destino ? ' selected' : ''}>${escapeHtml(ETIQUETA[f] || f.toUpperCase())}</option>`).join('');
      }
      function fila(e) {
        const t = TIPOS[e.tipo];
        const salida = e.res ? e.res.archivos.reduce((s, a) => s + a.blob.size, 0) : 0;
        const prog = e.estado === 'trabajando';
        const pct = Math.round((e.progreso || 0) * 100);
        const meta = e.res
          ? `${escapeHtml(tipoTxt(e))} · ${bytes(e.file.size)} → <span class="cv-despues">${escapeHtml((ETIQUETA[e.destino] || e.destino).replace(/ \(.*\)$/, ''))} · ${bytes(salida)}</span>${e.res.archivos.length > 1 ? ` · ${e.res.archivos.length} archivos` : ''}${TIPOS[e.tipo]?.servidor && delta(e.file.size, salida) ? ` (${delta(e.file.size, salida)})` : ''}`
          : `${escapeHtml(tipoTxt(e))} · ${bytes(e.file.size)}`;
        const estado = { pendiente: '', trabajando: e.fase ? `${e.fase}${pct ? ` ${pct} %` : '…'}` : 'Convirtiendo…', hecho: 'Listo', error: 'Error', nada: 'No se puede convertir' }[e.estado];
        const thumb = e.vista ? `<img src="${e.vista}" alt="" width="44" height="44" loading="lazy" decoding="async">` : icon(t?.icono || 'file-x', 'icon');
        return `<li class="cv-fila is-${e.estado}" data-id="${e.id}">
          <div class="cv-thumb">${thumb}</div>
          <div class="cv-info">
            <p class="cv-nombre" title="${escapeHtml(e.file.name)}">${escapeHtml(e.file.name)}</p>
            <p class="cv-meta small muted tabular">${meta}</p>
            ${e.error ? `<p class="cv-error small" role="${e.estado === 'error' ? 'alert' : 'note'}">${escapeHtml(e.error)}</p>` : ''}
            ${e.notas?.length ? `<p class="cv-nota small muted">${escapeHtml(e.notas.join(' · '))}</p>` : ''}
          </div>
          ${e.lista.length ? `<label class="cv-a">${icon('arrow-right', 'icon-sm')}<span class="sr-only">Convertir ${escapeHtml(e.file.name)} a</span>
            <select class="select input-sm" data-a ${prog ? 'disabled' : ''}>${opcionesDe(e)}</select></label>` : '<span></span>'}
          <span class="cv-estado is-${e.estado}">${estado ? `<span class="cv-punto" aria-hidden="true"></span>${escapeHtml(estado)}` : ''}</span>
          <div class="cv-acc">
            ${e.estado === 'pendiente' || e.estado === 'error' ? (e.lista.length ? `<button type="button" class="btn btn-sm" data-accion="convertir">${e.estado === 'error' ? 'Reintentar' : 'Convertir'}</button>` : '') : ''}
            ${e.res ? `<button type="button" class="btn btn-primary btn-sm" data-accion="bajar" aria-label="Descargar ${escapeHtml(e.res.archivos.length > 1 ? `${raiz(e.file.name)} (ZIP)` : e.res.archivos[0].nombre)}">${icon('download')}Descargar</button>` : ''}
            <button type="button" class="btn btn-ghost btn-icon btn-sm" data-accion="quitar" aria-label="Quitar ${escapeHtml(e.file.name)}" title="Quitar de la lista" ${prog ? 'disabled' : ''}>${icon('trash-2')}</button>
          </div>
          ${prog ? `<div class="cv-progreso${pct ? '' : ' is-indet'}" role="progressbar" aria-label="Progreso de ${escapeHtml(e.file.name)}" aria-valuemin="0" aria-valuemax="100"${pct ? ` aria-valuenow="${pct}"` : ''}><span style="transform:scaleX(${pct / 100})"></span></div>` : ''}
        </li>`;
      }
      function pintar(e) {
        const vieja = lista.querySelector(`[data-id="${e.id}"]`);
        const foco = vieja?.contains(document.activeElement) ? (document.activeElement.dataset.accion || (document.activeElement.matches('[data-a]') ? 'a' : null)) : null;
        const t = document.createElement('template');
        t.innerHTML = fila(e).trim();
        const nueva = t.content.firstElementChild;
        if (vieja) vieja.replaceWith(nueva); else lista.append(nueva);
        if (foco) (nueva.querySelector(foco === 'a' ? '[data-a]' : `[data-accion="${foco}"]`) || nueva.querySelector('[data-accion="bajar"]') || nueva.querySelector('[data-accion="quitar"]'))?.focus();
        barra();
      }
      function barra() {
        const todas = [...S.entradas.values()];
        $('cvBarra').hidden = !todas.length;
        $('cvDrop').classList.toggle('is-compacta', todas.length > 0);
        const n = (s) => todas.filter((e) => e.estado === s).length;
        const partes = [`${todas.length} ${todas.length === 1 ? 'archivo' : 'archivos'}`];
        if (n('trabajando')) partes.push(`${n('trabajando')} en curso`);
        if (n('hecho')) partes.push(`${n('hecho')} ${n('hecho') === 1 ? 'listo' : 'listos'}`);
        if (n('error')) partes.push(`${n('error')} con error`);
        $('cvResumen').textContent = partes.join(' · ');
        $('cvTodo').disabled = !todas.some((e) => (e.estado === 'pendiente' || e.estado === 'error') && e.lista.length);
        $('cvZip').disabled = !n('hecho');
        const imgs = todas.filter((e) => ['imagen', 'svg', 'heic'].includes(e.tipo) && e.lista.length);
        $('cvPdf').hidden = imgs.length < 2;
        // «Todas las imágenes a…»: un selector por tipo cuando hay dos o más
        const porTipo = {};
        for (const e of todas) if (e.lista.length) (porTipo[e.tipo] ||= []).push(e);
        const sel = Object.entries(porTipo).filter(([, es]) => es.length > 1);
        const caja = $('cvTodos');
        const firma = sel.map(([t, es]) => `${t}:${es[0].lista.join(',')}`).join('|');
        if (caja.dataset.firma !== firma) {
          caja.dataset.firma = firma;
          caja.innerHTML = sel.map(([t, es]) => `<label class="cv-campo"><span class="field-label">${escapeHtml(TIPOS[t].nombre)} a</span>
            <select class="select input-sm" data-todos="${t}">${es[0].lista.map((f) => `<option value="${f}"${f === (S.destinos[t] || es[0].destino) ? ' selected' : ''}>${escapeHtml(ETIQUETA[f] || f)}</option>`).join('')}</select></label>`).join('');
        }
      }

      /* ----- Añadir ----- */
      async function anadir(files) {
        S.caps ||= await caps;
        const nuevas = [];
        for (const file of files) {
          if (!file.size && !file.type && !ext(file.name)) continue;  // carpetas
          const e = { id: `c${++S.seq}`, file, estado: 'pendiente', lista: [], destino: null, res: null, error: null, notas: null, progreso: 0 };
          const det = detectar(new Uint8Array(await file.slice(0, 512).arrayBuffer()), file.name);
          e.tipo = det?.tipo || null;
          e.formato = det?.formato || ext(file.name) || null;
          e.lista = det ? destinos(det.tipo, det.formato, S.caps) : [];
          if (!det) { e.estado = 'nada'; e.error = 'Este tipo de archivo no se puede convertir aquí'; }
          else if (!e.lista.length) {
            e.estado = 'nada';
            e.error = det.tipo === 'heic' ? 'Este equipo no sabe abrir HEIC: instala libheif para ImageMagick (o pásalas a JPG en el móvil)'
              : det.tipo === 'svg' ? 'Para SVG hace falta rsvg-convert (librsvg) en el equipo'
                : ['audio', 'video'].includes(det.tipo) ? 'Para audio y vídeo hace falta ffmpeg en el equipo' : 'No hay a qué convertirlo';
          }
          e.destino = destinoPara(e.tipo, e.formato, e.lista, S.destinos[e.tipo]);
          const max = TIPOS[e.tipo]?.servidor ? (['audio', 'video'].includes(e.tipo) ? S.caps.max_media : S.caps.max_imagen) : null;
          if (max && file.size > max) { e.estado = 'nada'; e.error = `Ocupa ${bytes(file.size)} y el límite es ${bytes(max)}`; }
          if (VISTA_PREVIA.has(e.formato) && file.size < 30e6) e.vista = URL.createObjectURL(file);
          S.entradas.set(e.id, e);
          nuevas.push(e);
          pintar(e);
        }
        if (nuevas.length) announce(`${nuevas.length} ${nuevas.length === 1 ? 'archivo añadido' : 'archivos añadidos'}`);
      }
      const anuncio = document.createElement('p');
      anuncio.className = 'sr-only';
      anuncio.setAttribute('aria-live', 'polite');
      root.append(anuncio);
      function announce(t) { anuncio.textContent = ''; setTimeout(() => { anuncio.textContent = t; }, 40); }

      /* ----- Convertir ----- */
      async function convertir(e) {
        if (e.estado === 'trabajando' || !e.destino) return;
        e.estado = 'trabajando'; e.error = null; e.notas = null; e.res = null; e.progreso = 0; e.fase = null;
        pintar(e);
        let ultimo = 0;
        const progreso = (p, fase) => {
          e.progreso = p; if (fase) e.fase = fase;
          if (p - ultimo > 0.04 || p >= 1) { ultimo = p; pintar(e); }
        };
        const opciones = { calidad: S.calidad, lado: S.lado };
        try {
          let res;
          if (TIPOS[e.tipo].servidor) {
            const r = await enviar('/api/convertir/archivo', [['archivo', [e.file, e.file.name]], ['a', e.destino], ['calidad', String(S.calidad)], ['lado', String(S.lado)]], progreso);
            res = { archivos: [{ nombre: r.nombre || `${raiz(e.file.name)}.${e.destino}`, blob: r.blob }] };
          } else if (e.tipo === 'pdf') {
            e.fase = 'Página';
            res = await convertirPdf(e, e.destino, opciones, (p) => progreso(p));
          } else if (e.tipo === 'tabla') res = await convertirTabla(e, e.destino);
          else res = await convertirMarkdown(e);
          e.res = res;
          e.notas = res.notas?.length ? res.notas : null;
          e.estado = 'hecho';
          announce(`${e.file.name}: listo`);
        } catch (err) {
          e.estado = 'error';
          e.error = err instanceof SyntaxError ? `No es un JSON válido: ${err.message}` : err.message || String(err);
          announce(`${e.file.name}: ${e.error}`);
        }
        e.progreso = 0; e.fase = null;
        if (S.entradas.has(e.id)) pintar(e);
      }
      async function enCola(es) {
        // De dos en dos: el servidor no se atasca con veinte vídeos a la vez
        const cola = [...es];
        const obrero = async () => { while (cola.length) await convertir(cola.shift()); };
        await Promise.all([obrero(), obrero()]);
      }
      async function unirPdf(boton) {
        const imgs = [...S.entradas.values()].filter((e) => ['imagen', 'svg', 'heic'].includes(e.tipo) && e.lista.length);
        if (imgs.length < 2) return;
        boton.disabled = true;
        const t = toast(`Uniendo ${imgs.length} imágenes en un PDF…`, { duration: 60000 });
        try {
          const nombre = `${raiz(imgs[0].file.name)}-y-${imgs.length - 1}-mas.pdf`;
          const r = await enviar('/api/convertir/pdf', [...imgs.map((e) => ['archivos', [e.file, e.file.name]]), ['calidad', String(S.calidad)], ['lado', String(S.lado)], ['nombre', nombre]]);
          descargar(r.blob, r.nombre || nombre);
          t?.();
          toast(`PDF con ${imgs.length} páginas, en el orden de la lista`);
        } catch (err) {
          t?.();
          toast(`No se pudo hacer el PDF: ${err.message}`, { type: 'error' });
        } finally { boton.disabled = false; }
      }

      /* ----- Descargas ----- */
      function descargar(blob, nombre) {
        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
      async function zipDe(archivos) {
        const JSZip = await cargarZip();
        const z = new JSZip();
        const usados = new Map();
        for (const a of archivos) {
          let n = a.nombre;
          const k = n.toLowerCase();
          const veces = usados.get(k) || 0;
          usados.set(k, veces + 1);
          if (veces) n = n.replace(/(\.[^.]*)?$/, ` (${veces + 1})$1`);
          z.file(n, a.blob, { binary: true });
        }
        return z.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      }
      async function bajar(e) {
        if (e.res.archivos.length === 1) return descargar(e.res.archivos[0].blob, e.res.archivos[0].nombre);
        descargar(await zipDe(e.res.archivos), `${raiz(e.file.name)}-${e.destino}.zip`);
      }

      /* ----- Eventos ----- */
      $('cvElegir').addEventListener('click', () => input.click());
      input.addEventListener('change', () => { anadir([...input.files]); input.value = ''; });
      $('cvCalidad').addEventListener('input', (ev) => { S.calidad = Number(ev.target.value); $('cvCalidadV').textContent = `${S.calidad} %`; });
      $('cvCalidad').addEventListener('change', () => Prefs.set(PREFS.calidad, S.calidad));
      $('cvLado').addEventListener('change', (ev) => { S.lado = Number(ev.target.value); Prefs.set(PREFS.lado, S.lado); });
      $('cvTodos').addEventListener('change', (ev) => {
        const sel = ev.target.closest('[data-todos]');
        if (!sel) return;
        const t = sel.dataset.todos;
        S.destinos[t] = sel.value;
        Prefs.set(PREFS.destinos, S.destinos);
        for (const e of S.entradas.values()) {
          if (e.tipo !== t || e.estado === 'trabajando' || !e.lista.includes(sel.value) || e.destino === sel.value) continue;
          e.destino = sel.value;
          if (e.res || e.estado === 'error') { e.res = null; e.estado = 'pendiente'; e.error = null; e.notas = null; }
          pintar(e);
        }
      });
      $('cvTodo').addEventListener('click', () => enCola([...S.entradas.values()].filter((e) => (e.estado === 'pendiente' || e.estado === 'error') && e.lista.length)));
      $('cvPdf').addEventListener('click', (ev) => unirPdf(ev.currentTarget));
      $('cvZip').addEventListener('click', async (ev) => {
        const b = ev.currentTarget;
        const archivos = [...S.entradas.values()].filter((e) => e.res).flatMap((e) => e.res.archivos);
        if (!archivos.length) return;
        b.disabled = true;
        try { descargar(await zipDe(archivos), 'convertidos.zip'); } catch (err) { toast(`No se pudo hacer el ZIP: ${err.message}`, { type: 'error' }); }
        barra();
      });
      $('cvVaciar').addEventListener('click', async () => {
        const hechas = [...S.entradas.values()].filter((e) => e.res).length;
        if (hechas && !(await uiConfirm('¿Vaciar la lista?', `Hay ${hechas} ${hechas === 1 ? 'archivo convertido' : 'archivos convertidos'}. Si no los has descargado, tendrás que convertirlos otra vez.`, { confirmLabel: 'Vaciar' }))) return;
        for (const e of [...S.entradas.values()]) if (e.estado !== 'trabajando') quitar(e);
        $('cvElegir').focus();
      });
      function quitar(e) {
        if (e.vista) URL.revokeObjectURL(e.vista);
        S.entradas.delete(e.id);
        lista.querySelector(`[data-id="${e.id}"]`)?.remove();
        barra();
      }
      lista.addEventListener('change', (ev) => {
        const sel = ev.target.closest('[data-a]');
        const e = sel && S.entradas.get(sel.closest('[data-id]').dataset.id);
        if (!e) return;
        e.destino = sel.value;
        if (e.res || e.estado === 'error') { e.res = null; e.estado = 'pendiente'; e.error = null; e.notas = null; }
        pintar(e);
      });
      lista.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-accion]');
        const li = b?.closest('[data-id]');
        const e = li && S.entradas.get(li.dataset.id);
        if (!e) return;
        if (b.dataset.accion === 'convertir') convertir(e);
        else if (b.dataset.accion === 'bajar') bajar(e).catch((err) => toast(err.message, { type: 'error' }));
        else if (b.dataset.accion === 'quitar') {
          const sig = li.nextElementSibling || li.previousElementSibling;
          quitar(e);
          (sig?.querySelector('[data-accion="quitar"]') || $('cvElegir')).focus();
        }
      });

      // Soltar en toda la página
      const velo = $('cvVelo');
      let prof = 0;
      const conArchivos = (ev) => [...(ev.dataTransfer?.types || [])].includes('Files');
      const fuera = [];
      const on = (obj, tipo, fn) => { obj.addEventListener(tipo, fn); fuera.push(() => obj.removeEventListener(tipo, fn)); };
      on(window, 'dragenter', (ev) => { if (!conArchivos(ev) || !root.isConnected) return; ev.preventDefault(); prof++; velo.hidden = false; });
      on(window, 'dragover', (ev) => { if (conArchivos(ev)) ev.preventDefault(); });
      on(window, 'dragleave', () => { prof = Math.max(0, prof - 1); if (!prof) velo.hidden = true; });
      on(window, 'drop', (ev) => {
        if (!conArchivos(ev) || !root.isConnected) return;
        ev.preventDefault(); prof = 0; velo.hidden = true;
        anadir([...ev.dataTransfer.files]);
      });
      on(window, 'paste', (ev) => {
        const files = [...(ev.clipboardData?.files || [])];
        if (files.length && !ev.target.closest?.('input, textarea, [contenteditable]')) { ev.preventDefault(); anadir(files); }
      });
      on(window, 'beforeunload', (ev) => { if ([...S.entradas.values()].some((e) => e.estado === 'trabajando')) ev.preventDefault(); });
    },
  });
})();
