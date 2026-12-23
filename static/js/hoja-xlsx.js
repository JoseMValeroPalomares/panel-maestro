/* ==========================================================================
   hoja-xlsx.js — Excel (.xlsx) de ida y vuelta para las hojas (window.HojaXlsx), sin librerías: el zip se hace y se
   lee aquí con CompressionStream / DecompressionStream («deflate-raw») del navegador, y el XML con expresiones.

     const blob = await HojaXlsx.exportar(doc, nombre)   la hoja con fórmulas (en inglés), valores calculados, anchos,
                                                        negrita/cursiva y formatos (fecha, %, €, decimales)
     const { doc, avisos } = await HojaXlsx.importar(arrayBuffer)   la primera hoja del libro

   Lo que no cabe en una hoja del panel (más de 2000 filas o 104 columnas) se corta y se avisa. Probado en
   tests/js/hoja-xlsx.test.mjs (ida y vuelta).
   ========================================================================== */
(function () {
  'use strict';
  const M = window.HojaMotor;
  const MAX_FILAS = 2000, MAX_COLS = 104;

  /* ---------- Zip ---------- */
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  async function porStream(datos, stream) {
    const s = new Blob([datos]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  const enc = new TextEncoder(), dec = new TextDecoder();

  async function zip(archivos) {  // [{ nombre, texto }] → Blob
    const partes = [], central = [];
    let offset = 0;
    const comprimir = typeof CompressionStream === 'function';
    for (const a of archivos) {
      const nombre = enc.encode(a.nombre);
      const datos = enc.encode(a.texto);
      const crc = crc32(datos);
      const comp = comprimir ? await porStream(datos, new CompressionStream('deflate-raw')) : datos;
      const metodo = comprimir ? 8 : 0;
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
      local.setUint16(8, metodo, true); local.setUint16(10, 0, true); local.setUint16(12, 0x21, true);
      local.setUint32(14, crc, true); local.setUint32(18, comp.length, true); local.setUint32(22, datos.length, true);
      local.setUint16(26, nombre.length, true); local.setUint16(28, 0, true);
      partes.push(new Uint8Array(local.buffer), nombre, comp);
      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
      cd.setUint16(10, metodo, true); cd.setUint16(12, 0, true); cd.setUint16(14, 0x21, true);
      cd.setUint32(16, crc, true); cd.setUint32(20, comp.length, true); cd.setUint32(24, datos.length, true);
      cd.setUint16(28, nombre.length, true); cd.setUint32(42, offset, true);
      central.push(new Uint8Array(cd.buffer), nombre);
      offset += 30 + nombre.length + comp.length;
    }
    const tamCentral = central.reduce((s, b) => s + b.length, 0);
    const fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, archivos.length, true); fin.setUint16(10, archivos.length, true);
    fin.setUint32(12, tamCentral, true); fin.setUint32(16, offset, true);
    return new Blob([...partes, ...central, new Uint8Array(fin.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  async function unzip(buffer) {  // → Map(nombre → texto)
    const b = new Uint8Array(buffer), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let fin = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
    if (fin < 0) throw new Error('No es un archivo .xlsx (ni un zip)');
    const n = v.getUint16(fin + 10, true);
    let p = v.getUint32(fin + 16, true);
    const out = new Map();
    for (let k = 0; k < n; k++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error('El .xlsx está dañado');
      const metodo = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
      const lnom = v.getUint16(p + 28, true), lext = v.getUint16(p + 30, true), lcom = v.getUint16(p + 32, true);
      const local = v.getUint32(p + 42, true);
      const nombre = dec.decode(b.subarray(p + 46, p + 46 + lnom));
      p += 46 + lnom + lext + lcom;
      if (!/\.(xml|rels)$/i.test(nombre)) continue;
      const ini = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const datos = b.subarray(ini, ini + csize);
      let crudo;
      if (metodo === 0) crudo = datos;
      else if (metodo === 8) crudo = await porStream(datos, new DecompressionStream('deflate-raw'));
      else continue;
      out.set(nombre, dec.decode(crudo));
    }
    return out;
  }

  /* ---------- XML ---------- */
  const xesc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const xdes = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');
  const attr = (tag, nombre) => { const m = new RegExp(`\\s${nombre}="([^"]*)"`).exec(tag); return m ? xdes(m[1]) : null; };
  const textoDe = (xml) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => xdes(m[1])).join('');

  /* ---------- Exportar ---------- */
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  function formatoNum(f) {
    const d = Number.isInteger(f.dec) ? f.dec : null;
    const ceros = (n) => (n > 0 ? '.' + '0'.repeat(n) : '');
    switch (f.tipo) {
      case 'fecha': return 14;
      case 'porcentaje': return d === null || d === 0 ? 9 : d === 2 ? 10 : `0${ceros(d)}%`;
      case 'moneda': return `#,##0${ceros(d ?? 2)}\\ "€"`;
      case 'numero': return d === null ? 0 : d === 2 ? 4 : d === 0 ? 3 : `#,##0${ceros(d)}`;
      default: return d === null ? 0 : `0${ceros(d)}`;
    }
  }
  async function exportar(doc, nombre = 'Hoja') {
    const libro = M.libro(doc);
    const celdas = doc.celdas || {}, cols = doc.cols || {}, estilos = doc.estilos || {};
    const cab = doc.cabecera !== false;
    const fmts = new Map();  // formato propio → id (desde 164)
    const xfs = new Map([['0|0|0', 0]]);  // «numFmt|negrita|cursiva» → índice
    const xf = (num, b, i) => {
      let id = num;
      if (typeof num === 'string') { if (!fmts.has(num)) fmts.set(num, 164 + fmts.size); id = fmts.get(num); }
      const k = `${id}|${b ? 1 : 0}|${i ? 1 : 0}`;
      if (!xfs.has(k)) xfs.set(k, xfs.size);
      return xfs.get(k);
    };
    const filas = new Map();
    for (const [k, raw] of Object.entries(celdas)) {
      const p = M.parseRef(k);
      if (!p) continue;
      if (!filas.has(p.r)) filas.set(p.r, []);
      const e = estilos[k] || {};
      const f = { ...(cols[M.colLetras(p.c)] || {}) };
      if (e.tipo) f.tipo = e.tipo;
      if (Number.isInteger(e.dec)) f.dec = e.dec;
      const v = libro.valor(k);
      const esFecha = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw);
      const s = xf(esFecha && f.tipo !== 'fecha' ? 14 : formatoNum(f), e.b || (cab && p.r === 1), e.i);
      const sa = s ? ` s="${s}"` : '';
      let x;
      if (typeof raw === 'string' && raw.startsWith('=')) {
        const fx = `<f>${xesc(M.aIngles(raw).slice(1))}</f>`;
        if (M.esErr(v)) x = `<c r="${k}"${sa} t="e">${fx}<v>${xesc({ '#NOMBRE?': '#NAME?', '#VALOR!': '#VALUE!', '#CICLO!': '#REF!' }[v.error] || v.error)}</v></c>`;
        else if (typeof v === 'number') x = `<c r="${k}"${sa}>${fx}<v>${v}</v></c>`;
        else if (typeof v === 'boolean') x = `<c r="${k}"${sa} t="b">${fx}<v>${v ? 1 : 0}</v></c>`;
        else x = `<c r="${k}"${sa} t="str">${fx}<v>${xesc(v ?? '')}</v></c>`;
      } else if (typeof raw === 'boolean') x = `<c r="${k}"${sa} t="b"><v>${raw ? 1 : 0}</v></c>`;
      else if (typeof raw === 'number') x = `<c r="${k}"${sa}><v>${raw}</v></c>`;
      else if (esFecha) x = `<c r="${k}"${sa}><v>${v}</v></c>`;
      // «'=hola» o «'007» son texto tal cual: a Excel va sin el apóstrofo (una cadena nunca es fórmula allí)
      else x = `<c r="${k}"${sa} t="inlineStr"><is><t xml:space="preserve">${xesc(raw.startsWith("'") ? raw.slice(1) : raw)}</t></is></c>`;
      filas.get(p.r).push([p.c, x]);
    }
    const sheetData = [...filas.keys()].sort((a, b) => a - b)
      .map((r) => `<row r="${r}">${filas.get(r).sort((a, b) => a[0] - b[0]).map(([, x]) => x).join('')}</row>`).join('');
    const anchos = Object.entries(cols).filter(([, c]) => c.ancho).map(([l, c]) => [M.colNum(l), c.ancho]).sort((a, b) => a[0] - b[0]);
    const colsXml = anchos.length ? `<cols>${anchos.map(([n, w]) => `<col min="${n}" max="${n}" width="${(w / 7).toFixed(2)}" customWidth="1"/>`).join('')}</cols>` : '';
    const congelar = cab ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
    const hoja = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}">${congelar}${colsXml}<sheetData>${sheetData}</sheetData></worksheet>`;
    const fuentes = '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="11"/><name val="Calibri"/></font><font><b/><i/><sz val="11"/><name val="Calibri"/></font></fonts>';
    const xfsXml = [...xfs.keys()].map((k) => {
      const [num, b, i] = k.split('|').map(Number);
      const fuente = (b ? 1 : 0) + (i ? 2 : 0);
      return `<xf numFmtId="${num}" fontId="${fuente}" fillId="0" borderId="0" xfId="0"${num ? ' applyNumberFormat="1"' : ''}${fuente ? ' applyFont="1"' : ''}/>`;
    }).join('');
    const estilosXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${NS}">${fmts.size ? `<numFmts count="${fmts.size}">${[...fmts].map(([c, id]) => `<numFmt numFmtId="${id}" formatCode="${xesc(c)}"/>`).join('')}</numFmts>` : ''}${fuentes}<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.size}">${xfsXml}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    const titulo = xesc(String(nombre).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Hoja');
    return zip([
      { nombre: '[Content_Types].xml', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { nombre: '_rels/.rels', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { nombre: 'xl/workbook.xml', texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${titulo}" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
      { nombre: 'xl/_rels/workbook.xml.rels', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { nombre: 'xl/worksheets/sheet1.xml', texto: hoja },
      { nombre: 'xl/styles.xml', texto: estilosXml },
    ]);
  }

  /* ---------- Importar ---------- */
  // Qué es cada estilo de celda: fecha, porcentaje, moneda o nada (y sus decimales), y si va en negrita o cursiva
  function leerEstilos(xml) {
    if (!xml) return [];
    const propios = new Map([...xml.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g)].map((m) => [Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode') || '']));
    const fuentes = [...(/<(?:\w+:)?fonts[^>]*>([\s\S]*?)<\/(?:\w+:)?fonts>/.exec(xml)?.[1] || '').matchAll(/<(?:\w+:)?font\b[\s\S]*?(?:<\/(?:\w+:)?font>|\/>)/g)]
      .map((m) => ({ b: /<(?:\w+:)?b(?:\s+val="(?:1|true)")?\s*\/>/.test(m[0]), i: /<(?:\w+:)?i(?:\s+val="(?:1|true)")?\s*\/>/.test(m[0]) }));
    const bloque = /<(?:\w+:)?cellXfs[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(xml)?.[1] || '';
    return [...bloque.matchAll(/<(?:\w+:)?xf\s[^>]*?(?:\/>|>)/g)].map((m) => {
      const id = Number(attr(m[0], 'numFmtId') || 0);
      const codigo = propios.get(id) || '';
      const limpio = codigo.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
      const fuente = fuentes[Number(attr(m[0], 'fontId') || 0)] || {};
      let tipo = null;
      if ((id >= 14 && id <= 17) || id === 22 || (/[dy]/i.test(limpio) && !/^[hms:\s.0AP/]*$/i.test(limpio))) tipo = 'fecha';
      else if (id === 9 || id === 10 || limpio.includes('%')) tipo = 'porcentaje';
      else if ((id >= 5 && id <= 8) || /[€$£]/.test(codigo)) tipo = 'moneda';
      const decs = /0\.(0+)/.exec(limpio)?.[1].length ?? (id === 10 || id === 4 || id === 2 ? 2 : null);
      return { tipo, dec: decs, b: fuente.b, i: fuente.i };
    });
  }

  async function importar(buffer) {
    const archivos = await unzip(buffer);
    const avisos = [];
    // La primera hoja del libro (por su relación), o la primera que haya
    let ruta = 'xl/worksheets/sheet1.xml';
    const wb = archivos.get('xl/workbook.xml');
    const rels = archivos.get('xl/_rels/workbook.xml.rels');
    const primera = wb && /<(?:\w+:)?sheet\s[^>]*>/.exec(wb)?.[0];
    const rid = primera && (attr(primera, 'r:id') || /\sr:id="([^"]+)"|\s\w+:id="([^"]+)"/.exec(primera)?.slice(1).find(Boolean));
    if (rid && rels) {
      const rel = [...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => attr(r, 'Id') === rid);
      const target = rel && attr(rel, 'Target');
      if (target) ruta = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    }
    if (!archivos.has(ruta)) ruta = [...archivos.keys()].filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort()[0];
    const hoja = ruta && archivos.get(ruta);
    if (!hoja) throw new Error('El libro no tiene ninguna hoja');
    const nHojas = wb ? (wb.match(/<(?:\w+:)?sheet\s/g) || []).length : 1;
    if (nHojas > 1) avisos.push(`El libro tiene ${nHojas} hojas: se carga solo la primera`);
    const compartidos = [...(archivos.get('xl/sharedStrings.xml') || '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)]
      .map((m) => textoDe(m[1].replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '')));
    const estilosXf = leerEstilos(archivos.get('xl/styles.xml'));

    const doc = { celdas: {}, cols: {}, estilos: {}, filas: 40, ncols: 8, cabecera: true };
    const maestras = new Map();  // fórmulas compartidas: si → { formula, c, r }
    let maxR = 0, maxC = 0, cortadas = 0;
    for (const m of hoja.matchAll(/<(?:\w+:)?c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const tag = ` ${m[1]}`, dentro = m[2] || '';
      const ref = attr(tag, 'r');
      const p = ref && M.parseRef(ref);
      if (!p) continue;
      if (p.r > MAX_FILAS || p.c > MAX_COLS) { cortadas++; continue; }
      const t = attr(tag, 't') || 'n';
      const st = estilosXf[Number(attr(tag, 's') || 0)] || {};
      const fTag = /<(?:\w+:)?f(\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?f>)/.exec(dentro);
      const vTxt = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(dentro)?.[1];
      let valor = null;
      if (fTag) {
        let f = fTag[2] !== undefined ? xdes(fTag[2]) : null;
        const si = fTag[1] && attr(fTag[1], 'si');
        if (fTag[1] && attr(fTag[1], 't') === 'shared' && si !== null) {
          if (f) maestras.set(si, { formula: `=${f}`, c: p.c, r: p.r });
          else if (maestras.has(si)) { const ms = maestras.get(si); f = M.desplazar(ms.formula, p.c - ms.c, p.r - ms.r).slice(1); }
        }
        if (f) valor = `=${f.replace(/_xlfn\.|_xlws\./g, '')}`;
      }
      if (valor === null) {
        if (t === 's') valor = compartidos[Number(vTxt)] ?? null;
        else if (t === 'inlineStr') valor = textoDe(dentro);
        else if (t === 'str') valor = vTxt !== undefined ? xdes(vTxt) : null;
        else if (t === 'b') valor = vTxt === '1';
        else if (t === 'e') valor = null;
        else if (vTxt !== undefined && vTxt !== '') {
          const n = Number(vTxt);
          valor = st.tipo === 'fecha' && Number.isFinite(n) ? (() => { const d = M.deSerie(n); return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`; })() : n;
        }
        if (typeof valor === 'string' && valor.startsWith('=')) valor = `'${valor}`;  // texto que empieza por «=»: no es fórmula
      }
      if (valor === null || valor === '') continue;
      doc.celdas[ref.replace(/\$/g, '').toUpperCase()] = valor;
      const e = {};
      if (st.tipo && st.tipo !== 'fecha') e.tipo = st.tipo;
      if (st.tipo && Number.isInteger(st.dec)) e.dec = st.dec;
      if (st.b && p.r > 1) e.b = 1;
      if (st.i) e.i = 1;
      if (Object.keys(e).length) doc.estilos[ref.toUpperCase()] = e;
      maxR = Math.max(maxR, p.r);
      maxC = Math.max(maxC, p.c);
    }
    // Un formato que tiene toda la columna pasa a ser el tipo de la columna
    const porCol = new Map();
    for (const [k, e] of Object.entries(doc.estilos)) {
      const p = M.parseRef(k);
      if (!e.tipo || p.r === 1) continue;
      const l = M.colLetras(p.c);
      if (!porCol.has(l)) porCol.set(l, new Map());
      const clave = `${e.tipo}|${e.dec ?? ''}`;
      porCol.get(l).set(clave, (porCol.get(l).get(clave) || 0) + 1);
    }
    for (const [l, cuentas] of porCol) {
      const llenas = Object.keys(doc.celdas).filter((k) => k.replace(/\d+/g, '') === l && M.parseRef(k).r > 1).length;
      const [clave, n] = [...cuentas].sort((a, b) => b[1] - a[1])[0];
      if (n < llenas) continue;
      const [tipo, d] = clave.split('|');
      doc.cols[l] = { tipo, ...(d !== '' ? { dec: Number(d) } : {}) };
      for (const k of Object.keys(doc.estilos)) {
        if (k.replace(/\d+/g, '') !== l) continue;
        const e = doc.estilos[k];
        delete e.tipo; delete e.dec;
        if (!Object.keys(e).length) delete doc.estilos[k];
      }
    }
    for (const m of hoja.matchAll(/<(?:\w+:)?col\s[^>]*>/g)) {
      const a = Number(attr(m[0], 'min')), b = Math.min(Number(attr(m[0], 'max')), MAX_COLS), w = Number(attr(m[0], 'width'));
      if (!a || !w || b - a > 30) continue;
      for (let c = a; c <= b; c++) {
        const l = M.colLetras(c);
        doc.cols[l] = { ...(doc.cols[l] || {}), ancho: Math.max(40, Math.min(800, Math.round(w * 7))) };
      }
    }
    if (cortadas) avisos.push(`${cortadas} celdas quedaban fuera (más de ${MAX_FILAS} filas o ${MAX_COLS} columnas)`);
    doc.filas = Math.min(MAX_FILAS, Math.max(40, maxR + 10));
    doc.ncols = Math.min(MAX_COLS, Math.max(8, maxC));
    return { doc, avisos };
  }

  window.HojaXlsx = { exportar, importar, zip, unzip };
})();
