/* ==========================================================================
   escritura.js — leer lo escrito a mano (window.Escritura). Todo ocurre en este equipo: ningún trazo sale del navegador.

     Escritura.preparar()               → descarga el modelo (una vez; luego sale de la caché)
     Escritura.leer(trazos, { px })     → Promise<{ texto, conf: 0…1, lineas } | null>    null = no es escritura
         trazos = [[[x, y], …], …] en coordenadas del tablero y en el orden en que se dibujaron; px = zoom

   El mismo archivo es la página y el worker: en la página solo pasa mensajes; en el worker corre la red, así que leer una
   frase nunca frena el lápiz.

   Cómo lee: cada línea se convierte en una secuencia de rasgos (dirección, altura, saltos del lápiz, tildes encima…),
   una red pequeña (2 convoluciones + 2 GRU en los dos sentidos, ~330 000 pesos de 8 bits) da la probabilidad de cada
   letra en cada tramo (CTC) y un decodificador elige el texto con ayuda de un diccionario de palabras frecuentes.
   Modelo: static/modelos/escritura.bin (cómo se entrena: docs/lapiz-perfecto.md). `rasgos` es espejo exacto del
   entrenamiento: si cambia una cosa, hay que volver a entrenar.
   ========================================================================== */
(function () {
  'use strict';

  const D = 0.055, CANALES = 9, BLANCO = 0, ESPACIO = 1, NO_ES = 2;
  const hip = (x, y) => Math.sqrt(x * x + y * y);

  /* ---------- Rasgos de una línea ---------- */
  function rasgos(trazos, minimo = 14) {
    let x0 = Infinity, y0 = Infinity, y1 = -Infinity;
    for (const t of trazos) for (const [x, y] of t) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const H = Math.max(y1 - y0, minimo), oy = (H - (y1 - y0)) / 2;
    const S = trazos.map((t, i) => {
      const p = t.map(([x, y]) => [(x - x0) / H, (y - y0 + oy) / H]);
      let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
      for (const [x, y] of p) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); d = Math.max(d, y); }
      return { cx: (a + b) / 2, cy: (c + d) / 2, w: b - a, h: d - c, p, i };
    }).sort((a, b) => a.cx - b.cx || a.i - b.i);
    const marcas = S.filter((s) => s.h < 0.4 && s.w < 0.6);
    const filas = [];
    let fin = null;
    for (const s of S) {
      const { p } = s, cum = [0];
      for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + hip(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
      const L = cum[cum.length - 1], n = Math.max(2, Math.floor(L / D + 0.5) + 1), q = [];
      for (let k = 0, j = 0; k < n; k++) {
        if (!L) { q.push(p[0]); continue; }
        const u = k === n - 1 ? L : (L * k) / (n - 1);
        while (j < p.length - 2 && cum[j + 1] < u) j++;
        const d = cum[j + 1] - cum[j], f = d > 0 ? Math.min(1, Math.max(0, (u - cum[j]) / d)) : 0;
        q.push([p[j][0] + (p[j + 1][0] - p[j][0]) * f, p[j][1] + (p[j + 1][1] - p[j][1]) * f]);
      }
      const corta = (v) => Math.min(2, Math.max(-2, v));
      q.forEach(([x, y], k) => {
        const f = new Float32Array(CANALES);
        if (k) { f[0] = (x - q[k - 1][0]) / D; f[1] = (y - q[k - 1][1]) / D; }
        else { f[3] = 1; if (fin) { f[4] = corta(x - fin[0]); f[5] = corta(y - fin[1]); } }
        f[2] = y - 0.5;
        if (marcas.some((m) => m !== s && Math.abs(x - m.cx) < 0.15 && y - m.cy > 0.08)) f[6] = 1;
        f[7] = Math.min(s.w, 3); f[8] = s.h;
        filas.push(f);
      });
      fin = q[q.length - 1];
    }
    return filas;
  }

  /* ---------- La red ---------- */
  // Archivo: uint32 con el largo de la cabecera, cabecera JSON { letras, tensores: [[nombre, filas, columnas]] } y, por
  // tensor, una escala float32 por fila y los pesos int8
  function abrirModelo(buf) {
    const n = new DataView(buf).getUint32(0, true), cab = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
    const M = { letras: [...cab.letras], T: {} };
    let o = 4 + n;
    for (const [nombre, f, c] of cab.tensores) {
      const esc = new Float32Array(buf.slice(o, o + f * 4)); o += f * 4;
      const q = new Int8Array(buf, o, f * c); o += f * c;
      const w = new Float32Array(f * c);
      for (let i = 0; i < f; i++) for (let j = 0; j < c; j++) w[i * c + j] = q[i * c + j] * esc[i];
      M.T[nombre] = { f, c, w };
    }
    return M;
  }
  function conv(X, T, nombre, salto) {                       // núcleo de 5, relleno de 2
    const W = T[`${nombre}.weight`], b = T[`${nombre}.bias`].w, ent = X[0].length, sal = W.f, out = [];
    for (let t = 0; t < X.length; t += salto) {
      const y = new Float32Array(sal);
      for (let s = 0; s < sal; s++) {
        let v = b[s];
        for (let k = -2; k <= 2; k++) {
          const x = X[t + k];
          if (!x) continue;
          for (let e = 0, j = s * W.c + k + 2; e < ent; e++, j += 5) v += x[e] * W.w[j];
        }
        y[s] = v > 0 ? v : 0;
      }
      out.push(y);
    }
    return out;
  }
  function gru(X, T, nombre, suf, alReves) {
    const I = T[`${nombre}.weight_ih_l0${suf}`], R = T[`${nombre}.weight_hh_l0${suf}`], bi = T[`${nombre}.bias_ih_l0${suf}`].w, bh = T[`${nombre}.bias_hh_l0${suf}`].w;
    const h = R.c, n = X.length, out = new Array(n), a = new Float32Array(3 * h), b = new Float32Array(3 * h);
    let est = new Float32Array(h);
    const prod = (W, x, sesgo, y) => {
      const c = W.c, w = W.w;
      for (let i = 0, j = 0; i < W.f; i++) { let v = sesgo[i]; for (let k = 0; k < c; k++, j++) v += w[j] * x[k]; y[i] = v; }
    };
    for (let s = 0; s < n; s++) {
      const t = alReves ? n - 1 - s : s, sig = new Float32Array(h);
      prod(I, X[t], bi, a); prod(R, est, bh, b);
      for (let i = 0; i < h; i++) {
        const r = 1 / (1 + Math.exp(-a[i] - b[i])), z = 1 / (1 + Math.exp(-a[h + i] - b[h + i]));
        sig[i] = (1 - z) * Math.tanh(a[2 * h + i] + r * b[2 * h + i]) + z * est[i];
      }
      out[t] = est = sig;
    }
    return out;
  }
  function pasar(M, filas) {                                 // → log-probabilidad de cada letra en cada tramo
    let X = conv(conv(filas, M.T, 'c1', 1), M.T, 'c2', 2);
    for (const g of ['g1', 'g2']) {
      const a = gru(X, M.T, g, '', false), b = gru(X, M.T, g, '_reverse', true);
      X = a.map((v, t) => { const u = new Float32Array(v.length * 2); u.set(v); u.set(b[t], v.length); return u; });
    }
    const W = M.T['o.weight'], b = M.T['o.bias'].w;
    return X.map((x) => {
      const y = new Float32Array(W.f);
      let m = -Infinity, s = 0;
      for (let i = 0, j = 0; i < W.f; i++) { let v = b[i]; for (let k = 0; k < W.c; k++, j++) v += W.w[j] * x[k]; y[i] = v; if (v > m) m = v; }
      for (let i = 0; i < y.length; i++) s += Math.exp(y[i] - m);
      s = m + Math.log(s);
      for (let i = 0; i < y.length; i++) y[i] -= s;
      return y;
    });
  }

  /* ---------- Decodificar ---------- */
  const suma = (a, b) => (a === -Infinity ? b : b === -Infinity ? a : a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b)));
  // Haz de prefijos: los textos más probables según la red
  function haz(P, ancho = 14) {
    let B = new Map([['', { c: [], b: 0, n: -Infinity }]]);
    for (const y of P) {
      const cand = [];
      for (let c = 1; c < y.length; c++) if (y[c] > -7) cand.push(c);
      const N = new Map();
      const pon = (c, b, n) => { const k = c.join(); const e = N.get(k); if (e) { e.b = suma(e.b, b); e.n = suma(e.n, n); } else N.set(k, { c, b, n }); };
      for (const { c, b, n } of B.values()) {
        const t = suma(b, n), u = c[c.length - 1];
        pon(c, t + y[BLANCO], u === undefined ? -Infinity : n + y[u]);
        for (const l of cand) pon([...c, l], -Infinity, (l === u ? b : t) + y[l]);
      }
      B = new Map([...N].sort((p, q) => suma(q[1].b, q[1].n) - suma(p[1].b, p[1].n)).slice(0, ancho));
    }
    return [...B.values()].map((e) => e.c);
  }
  // Probabilidad exacta de que la línea diga `c`
  function verosimil(P, c) {
    const n = 2 * c.length + 1, L = (i) => (i % 2 ? c[(i - 1) / 2] : BLANCO);
    let a = new Float64Array(n).fill(-Infinity);
    a[0] = P[0][BLANCO]; if (n > 1) a[1] = P[0][c[0]];
    for (let t = 1; t < P.length; t++) {
      const s = new Float64Array(n).fill(-Infinity);
      for (let i = Math.max(0, n - 2 * (P.length - t)); i < Math.min(n, 2 * t + 2); i++) {
        let v = a[i];
        if (i) v = suma(v, a[i - 1]);
        if (i > 1 && i % 2 && L(i) !== L(i - 2)) v = suma(v, a[i - 2]);
        s[i] = v + P[t][L(i)];
      }
      a = s;
    }
    return n > 1 ? suma(a[n - 1], a[n - 2]) : a[0];
  }

  const LETRA = /[a-zñáéíóúü]/i, sinMarcas = (s) => s.normalize('NFD').replace(/[̀́̈]/g, '');
  const titulo = (w) => w[0].toUpperCase() + w.slice(1);
  function partir(t) { const m = t.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u); return m ? [m[1], m[2], m[3]] : ['', t, '']; }
  // Lo que se espera de un texto: palabras conocidas, mayúsculas con sentido, sin cifras dentro de una palabra
  function esperado(D0, texto) {
    let s = 0;
    for (const trozo of texto.split(' ')) {
      const [a, w, z] = partir(trozo);
      s -= 0.9 * [...a].filter((c) => !'¿¡("-#<$'.includes(c)).length + 0.5 * [...z].filter((c) => !'.,;:?!)"%€ºª'.includes(c)).length;
      if (!w) { s -= trozo.length > 1 ? 1 : 0.3; continue; }
      const letras = [...w].filter((c) => LETRA.test(c)).length, cifras = [...w].filter((c) => c >= '0' && c <= '9').length;
      if (!letras) { s -= 0.6; continue; }
      if (cifras) s -= 2.2;
      const baja = w.toLowerCase();
      s -= w === baja ? 0 : w === titulo(baja) ? 0.7 : w === w.toUpperCase() ? 1.0 : 4;
      if (w.length === 1) { s -= 'aeyou'.includes(baja) ? 0.8 : 2; continue; }
      const r = D0.orden.get(baja);
      s -= r !== undefined ? 1.2 + 0.28 * Math.log(1 + r) : 4 + 0.75 * Math.min(w.length, 8);
    }
    return s;
  }
  function cerca(a, b, max) {                                // distancia de edición, cortando pronto
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let p = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const q = [i];
      let m = i;
      for (let j = 1; j <= b.length; j++) { q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (q[j] < m) m = q[j]; }
      if (m > max) return max + 1;
      p = q;
    }
    return p[b.length];
  }
  const A_LETRA = { 0: 'o', 1: 'l', 5: 's', 6: 'b', 9: 'g', 2: 'z', '/': 'l', '¡': 'i', '!': 'l' }, A_CIFRA = { o: '0', O: '0', l: '1', I: '1', i: '1', s: '5', S: '5', z: '2', Z: '2', g: '9', q: '9', b: '6', B: '8', D: '0' };
  function variantes(D0, w) {                                // otras lecturas de una palabra
    const out = new Set(), baja = w.toLowerCase();
    if (!baja) return out;
    for (const v of [baja, titulo(baja), w.toUpperCase()]) out.add(v);
    if (/\d/.test(w)) { const l = [...w].map((c) => A_LETRA[c] ?? c).join('').toLowerCase(); out.add(l); out.add(titulo(l)); }
    if (/^[\doOlIiszSZgqbBD.,:/]+$/.test(w)) out.add([...w].map((c) => A_CIFRA[c] ?? c).join(''));
    const l = [...baja].map((c) => A_LETRA[c] ?? c).join('');
    if (l.length > 1 && !D0.orden.has(l)) {
      const max = l.length < 4 ? 1 : l.length < 8 ? 2 : 3, s = sinMarcas(l), v = [];
      for (const p of D0.palabras) {
        if (Math.abs(p.length - l.length) > max) continue;
        const d = cerca(l, p, max);
        if (d <= max) v.push([d - (sinMarcas(p) === s ? 0.8 : 0) + D0.orden.get(p) / 60000, p]);
      }
      v.sort((a, b) => a[0] - b[0]);
      const forma = w === w.toUpperCase() && w.length > 1 ? (x) => x.toUpperCase() : w[0] !== baja[0] ? titulo : (x) => x;
      v.slice(0, 14).forEach(([, p]) => { out.add(forma(p)); });
      v.slice(0, 3).forEach(([, p]) => { out.add(p); out.add(titulo(p)); out.add(p.toUpperCase()); });
    } else if (D0.orden.has(l)) {                            // «que» y «qué», «esta» y «está»: las dos existen
      for (const p of D0.hermanas.get(sinMarcas(l)) || []) out.add(w[0] !== baja[0] ? titulo(p) : p);
    }
    return out;
  }
  function leerLinea(M, D0, trazos) {
    const filas = rasgos(trazos);
    if (filas.length < 2 || filas.length > 4000) return null;
    const P = pasar(M, filas), aIds = (t) => { const v = [...t].map((c) => (c === ' ' ? ESPACIO : M.ids.get(c))); return v.includes(undefined) ? null : v; };
    const hechos = new Map();
    const probar = (t) => {
      t = t.replace(/ +/g, ' ').trim();
      if (!t || hechos.has(t)) return;
      const c = aIds(t);
      if (!c || c.length > P.length) return;
      const v = verosimil(P, c);
      if (v > -Infinity) hechos.set(t, { t, v, s: v + PESO * esperado(D0, t), n: c.length });
    };
    const B = haz(P);
    if (!B.length || !B[0].length) return null;
    const noEs = verosimil(P, [NO_ES]);
    B.filter((c) => !c.includes(NO_ES)).forEach((c) => probar(c.map((i) => (i === ESPACIO ? ' ' : M.letras[i - 3])).join('')));
    const orden = () => [...hechos.values()].sort((a, b) => b.s - a.s);
    if (!hechos.size) return null;
    // Palabra a palabra se prueban sus otras lecturas y se queda con la que mejor explica el trazo
    for (const base of orden().slice(0, 3).map((h) => h.t)) {
      let t = base;
      const k = t.split(' ').length;
      for (let i = 0; i < Math.min(k, 12); i++) {
        const trozos = t.split(' '), [a, w, z] = partir(trozos[i]);
        const antes = hechos.get(t);
        let mejor = antes;
        for (const v of variantes(D0, w)) { const u = [...trozos.slice(0, i), a + v + z, ...trozos.slice(i + 1)].join(' '); probar(u); const h = hechos.get(u); if (h && (!mejor || h.s > mejor.s)) mejor = h; }
        if (a || z) for (const v of variantes(D0, trozos[i])) { const u = [...trozos.slice(0, i), v, ...trozos.slice(i + 1)].join(' '); probar(u); const h = hechos.get(u); if (h && (!mejor || h.s > mejor.s)) mejor = h; }
        if (mejor && mejor.t.split(' ').length === k) t = mejor.t;
      }
    }
    const R = orden(), m = R[0], plano = (t) => sinMarcas(t.toLowerCase()).replace(/ñ/g, 'n');
    const otro = R.find((h) => plano(h.t) !== plano(m.t));
    return { texto: m.t, v: m.v, n: m.n, margen: otro ? m.s - otro.s : 12, noEs: noEs - m.v, conocidas: conocidas(D0, m.t) };
  }
  function conocidas(D0, t) {
    const w = t.split(' ').map((x) => partir(x)[1].toLowerCase()).filter(Boolean);
    return w.length ? w.filter((x) => D0.orden.has(x) || /^\d[\d.,:/]*$/.test(x)).length / w.length : 0;
  }

  /* ---------- Confianza ----------
     Regresión sobre frases de personas que la red no vio al entrenar: probabilidad de que la lectura sea la correcta.
     Ajustado con 4 personas y medido con otras 4 (docs/lapiz-perfecto.md): no lo retoques con las de la medida. */
  const PESO = 1.1;
  const CONF = [-0.984, 1.31, 0.69, 0.349, -0.166];
  function confianza(r) {
    if (r.noEs > -2) return 0;
    const z = CONF[0] + CONF[1] * Math.max(r.v / r.n, -4) + CONF[2] * Math.min(r.margen, 8) + CONF[3] * r.conocidas + CONF[4] * Math.max(r.v, -15);
    return 1 / (1 + Math.exp(-z));
  }

  // Varias líneas: se empieza otra cuando el lápiz baja y vuelve a la izquierda
  function enLineas(trazos) {
    const L = [];
    for (const t of trazos) {
      let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
      for (const [x, y] of t) { x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y); }
      const cy = (y1 + y2) / 2, u = L[L.length - 1];
      const alto = u ? u.y2 - u.y1 : 0;
      if (u && cy > u.y2 + 0.1 * alto && x1 < u.fin - 0.6 * alto) L.push({ t: [t], x1, x2, y1, y2, fin: x2 });
      else if (u) {
        const l = L.findLast((v) => cy >= v.y1 - 0.5 * (v.y2 - v.y1) && cy <= v.y2 + 0.15 * (v.y2 - v.y1)) || u;
        l.t.push(t); l.x1 = Math.min(l.x1, x1); l.x2 = Math.max(l.x2, x2); l.y1 = Math.min(l.y1, y1); l.y2 = Math.max(l.y2, y2); l.fin = Math.max(l.fin, x2);
      } else L.push({ t: [t], x1, x2, y1, y2, fin: x2 });
    }
    return L;
  }
  function leerTodo(M, D0, trazos) {
    const L = enLineas(trazos), out = [];
    for (const l of L) {
      const r = leerLinea(M, D0, l.t);
      if (!r) return null;
      out.push({ texto: r.texto, conf: confianza(r), x: l.x1, y: l.y1, w: l.x2 - l.x1, h: l.y2 - l.y1, detalle: r });
    }
    return out.length ? { texto: out.map((l) => l.texto).join('\n'), conf: Math.min(...out.map((l) => l.conf)), lineas: out } : null;
  }
  function diccionario(txt) {
    const palabras = txt.split('\n').filter(Boolean), orden = new Map(palabras.map((p, i) => [p, i])), hermanas = new Map();
    for (const p of palabras) { const k = sinMarcas(p); if (!hermanas.has(k)) hermanas.set(k, []); hermanas.get(k).push(p); }
    return { palabras, orden, hermanas };
  }
  function montar(buf, txt) {
    const M = abrirModelo(buf);
    M.ids = new Map(M.letras.map((c, i) => [c, i + 3]));
    const D0 = diccionario(txt);
    return { leer: (trazos) => leerTodo(M, D0, trazos), linea: (trazos) => leerLinea(M, D0, trazos), red: (trazos) => pasar(M, rasgos(trazos)) };
  }

  /* ---------- Worker ---------- */
  if (typeof document === 'undefined') {
    if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
      let motor = null;
      self.onmessage = async ({ data }) => {
        try {
          if (data.modelo) {
            motor = Promise.all([fetch(data.modelo), fetch(data.palabras)])
              .then(async ([a, b]) => { if (!a.ok || !b.ok) throw new Error('No se pudo descargar el modelo'); return montar(await a.arrayBuffer(), await b.text()); });
            await motor;
            self.postMessage({ listo: true });
            return;
          }
          const m = await motor;
          self.postMessage({ id: data.id, r: m.leer(data.trazos) });
        } catch (e) { self.postMessage({ id: data.id, error: String(e?.message || e) }); }
      };
    } else window.EscrituraMotor = { montar, rasgos, enLineas };   // tests en Node
    return;
  }

  /* ---------- Página ---------- */
  const yo = document.currentScript, pendientes = new Map();
  let worker = null, n = 0, listo = null;
  function preparar() {
    listo ||= new Promise((ok, mal) => {
      worker = new Worker(yo.src);
      const falla = (e) => { mal(e); listo = null; worker?.terminate(); worker = null; pendientes.forEach(({ ko }) => ko(e)); pendientes.clear(); };
      worker.onmessage = ({ data }) => {
        if (data.listo) { ok(); return; }
        if (data.id === undefined) { falla(new Error(data.error)); return; }
        const p = pendientes.get(data.id);
        pendientes.delete(data.id);
        if (p) { if (data.error) p.ko(new Error(data.error)); else p.ok(data.r); }
      };
      worker.onerror = () => falla(new Error('No se pudo abrir el lector de escritura'));
      worker.postMessage({ modelo: new URL(yo.dataset.modelo, location.href).href, palabras: new URL(yo.dataset.palabras, location.href).href });
    });
    return listo;
  }
  async function leer(trazos, { px = 1 } = {}) {
    await preparar();
    const id = ++n;
    return new Promise((ok, ko) => {
      pendientes.set(id, { ok, ko });
      worker.postMessage({ id, trazos: trazos.map((t) => t.map(([x, y]) => [x * px, y * px])) });   // la red aprendió en píxeles
    });
  }
  window.Escritura = { preparar, leer };
})();
