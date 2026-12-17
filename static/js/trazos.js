/* ==========================================================================
   trazos.js — de un dibujo a mano a una figura geométrica (window.Trazos). Sin DOM ni dependencias: se prueba en Node.

     Trazos.figura(trazos, { px })   → qué es el dibujo, o null si no está claro (entonces se queda como se dibujó)
         { tipo: 'ellipse' | 'rect' | 'diamond', x, y, w, h, conf }
         { tipo: 'triangle', x, y, w, h, dir: 'n'|'e'|'s'|'w', apex: 0…1, conf }      (dir: hacia dónde apunta)
         { tipo: 'linea', p1, p2, ini, fin, recta, eje: [[x, y]…], conf }             (ini/fin: lleva punta)
     Trazos.punta(trazo, a, b, { px }) → ¿el trazo es una punta de flecha en el extremo b de la línea a→b?
     Trazos.contorno(figura, n)        → n puntos del contorno (para la transformación animada)
     Trazos.puntosTriangulo(w, h, dir, apex) → los tres vértices, en coordenadas de la figura

   trazos = [[[x, y], …], …] en coordenadas del tablero; px = píxeles de pantalla por unidad del tablero (el zoom).

   Cómo decide: se ajusta el dibujo a cada figura (caja, inclinación y proporción) y se mide lo que se separa, en los dos
   sentidos; además se cuentan las esquinas. Solo vale si la mejor figura encaja bien y las esquinas son las suyas: un
   pentágono, una estrella o una nube no se parecen «lo bastante» a nada y se quedan como están.
   ========================================================================== */
(function () {
  'use strict';

  const N = 96;                                   // puntos con los que se compara un contorno
  const hip = (x, y) => Math.sqrt(x * x + y * y);   // Math.hypot es decenas de veces más lento y aquí se llama mucho
  const dist = (a, b) => hip(a[0] - b[0], a[1] - b[1]);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const media = (v) => v.reduce((a, b) => a + b, 0) / (v.length || 1);
  function largo(p) { let l = 0; for (let i = 1; i < p.length; i++) l += dist(p[i - 1], p[i]); return l; }
  function caja(p) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const [x, y] of p) { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); }
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  // n puntos a la misma distancia a lo largo del trazo
  function repartir(p, n) {
    const total = largo(p);
    if (!total) return Array.from({ length: n }, () => [...p[0]]);
    const paso = total / (n - 1), out = [[...p[0]]];
    let i = 1, a = p[0], falta = paso;
    while (out.length < n - 1 && i < p.length) {
      const d = dist(a, p[i]);
      if (d >= falta && d > 0) { const k = falta / d; a = [a[0] + (p[i][0] - a[0]) * k, a[1] + (p[i][1] - a[1]) * k]; out.push(a); falta = paso; }
      else { falta -= d; a = p[i++]; }
    }
    while (out.length < n) out.push([...p[p.length - 1]]);
    return out;
  }
  function suavizar(p, veces = 1, cerrado = false) {
    for (let v = 0; v < veces; v++) {
      const n = p.length;
      p = p.map((q, i) => {
        if (!cerrado && (i === 0 || i === n - 1)) return q;
        const a = p[(i - 1 + n) % n], b = p[(i + 1) % n];
        return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4];
      });
    }
    return p;
  }
  function aSegmento(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1) : 0;
    return hip(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
  }

  /* ---------- Varios trazos → un solo recorrido ----------
     Los lados de una figura dibujada por partes se encadenan por sus extremos más cercanos. Si alguno queda lejos, no es
     un contorno. */
  function encadenar(trazos, tol) {
    const libres = trazos.map((t) => t.slice());
    libres.sort((a, b) => largo(b) - largo(a));
    let c = libres.shift();
    while (libres.length) {
      let mejor = null;
      libres.forEach((t, i) => {
        const a = t[0], b = t[t.length - 1], ini = c[0], fin = c[c.length - 1];
        for (const [d, modo] of [[dist(fin, a), 0], [dist(fin, b), 1], [dist(ini, b), 2], [dist(ini, a), 3]]) if (!mejor || d < mejor.d) mejor = { d, i, modo };
      });
      if (mejor.d > tol) return null;
      const t = libres.splice(mejor.i, 1)[0];
      if (mejor.modo === 1 || mejor.modo === 3) t.reverse();
      c = mejor.modo < 2 ? c.concat(t) : t.concat(c);
    }
    return c;
  }

  /* ---------- Contornos de referencia ---------- */
  function puntosTriangulo(w, h, dir = 'n', apex = 0.5) {
    if (dir === 's') return [[0, 0], [w, 0], [w * apex, h]];
    if (dir === 'e') return [[0, 0], [w, h * apex], [0, h]];
    if (dir === 'w') return [[w, 0], [w, h], [0, h * apex]];
    return [[w * apex, 0], [w, h], [0, h]];
  }
  function vertices(f) {
    const { x, y, w, h } = f;
    if (f.tipo === 'diamond') return [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
    if (f.tipo === 'triangle') return puntosTriangulo(w, h, f.dir, f.apex).map(([a, b]) => [x + a, y + b]);
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  }
  function contorno(f, n = N) {
    if (f.tipo === 'ellipse') return Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [f.x + f.w / 2 + Math.cos(a) * f.w / 2, f.y + f.h / 2 + Math.sin(a) * f.h / 2]; });
    const v = vertices(f);
    return repartir([...v, v[0]], n + 1).slice(0, n);
  }
  // Distancia media de los puntos a la figura
  function separacion(p, f) {
    if (f.tipo === 'ellipse') {
      const cx = f.x + f.w / 2, cy = f.y + f.h / 2, rx = f.w / 2 || 1e-6, ry = f.h / 2 || 1e-6;
      return media(p.map(([x, y]) => { const r = hip((x - cx) / rx, (y - cy) / ry) || 1e-6; return hip(x - cx, y - cy) * Math.abs(1 - 1 / r); }));
    }
    const v = vertices(f);
    return media(p.map((q) => { let m = Infinity; for (let i = 0; i < v.length; i++) m = Math.min(m, aSegmento(q, v[i], v[(i + 1) % v.length])); return m; }));
  }
  function girar(p, ang, c) {
    const s = Math.sin(ang), k = Math.cos(ang);
    return p.map(([x, y]) => [c[0] + (x - c[0]) * k - (y - c[1]) * s, c[1] + (x - c[0]) * s + (y - c[1]) * k]);
  }
  // Lo mismo sin reservar memoria, para el ajuste (se llama miles de veces): l = [x1, y1, x2, y2]
  function separacionCaja(p, tipo, l) {
    const cx = (l[0] + l[2]) / 2, cy = (l[1] + l[3]) / 2, rx = Math.max((l[2] - l[0]) / 2, 1e-6), ry = Math.max((l[3] - l[1]) / 2, 1e-6);
    const k = (rx * ry) / hip(rx, ry);
    let t = 0;
    for (let i = 0; i < p.length; i++) {
      const dx = Math.abs(p[i][0] - cx), dy = Math.abs(p[i][1] - cy);
      if (tipo === 'ellipse') { const r = hip(dx / rx, dy / ry) || 1e-6; t += hip(dx, dy) * Math.abs(1 - 1 / r); }
      else if (tipo === 'diamond') t += Math.abs(dx / rx + dy / ry - 1) * k;
      else { const u = dx - rx, v = dy - ry; t += u <= 0 && v <= 0 ? Math.min(-u, -v) : hip(Math.max(u, 0), Math.max(v, 0)); }
    }
    return t / p.length;
  }
  // La caja que mejor encaja: los lados se ajustan uno a uno (un pico suelto no agranda la figura)
  function ajustar(p, tipo, fino = true) {
    const b = caja(p), lado = Math.max(b.w, b.h), L = [b.x, b.y, b.x + b.w, b.y + b.h];
    let e = separacionCaja(p, tipo, L);
    for (let paso = lado * 0.06; paso > lado * (fino ? 0.005 : 0.025); paso /= 2) {
      for (let v = 0, cambia = true; cambia && v < 5; v++) {
        cambia = false;
        for (let k = 0; k < 4; k++) for (const s of [paso, -paso]) {
          L[k] += s;
          const d = separacionCaja(p, tipo, L);
          if (d < e - 1e-9) { e = d; cambia = true; } else L[k] -= s;
        }
      }
    }
    return { tipo, x: L[0], y: L[1], w: L[2] - L[0], h: L[3] - L[1], e };
  }

  /* ---------- Esquinas ----------
     En un círculo el giro se reparte; en un polígono se junta en los vértices. Se mide con la caja llevada a un cuadrado,
     para que una elipse alargada cuente como un círculo. */
  function esquinas(p, cerrado = true) {
    const b = caja(p), kx = cerrado ? b.w || 1 : 1, ky = cerrado ? b.h || 1 : 1, q = suavizar(p.map(([x, y]) => [(x - b.x) / kx, (y - b.y) / ky]), 3, cerrado), n = q.length;
    const v = Math.round(n * 0.07);
    const giro = q.map((_, i) => {
      if (!cerrado && (i < v || i >= n - v)) return 0;   // los cabos de una línea no son esquinas
      const a = q[(i - v + n) % n], c = q[i], d = q[(i + v) % n];
      const u = Math.atan2(c[1] - a[1], c[0] - a[0]), w = Math.atan2(d[1] - c[1], d[0] - c[0]);
      return Math.abs(Math.atan2(Math.sin(w - u), Math.cos(w - u)));
    });
    // Los picos, de mayor a menor y sin dos seguidos en la misma esquina
    const out = [], lejos = (i, j) => { const d = Math.abs(i - j); return (cerrado ? Math.min(d, n - d) : d) > v * 1.3; };
    giro.map((g, i) => [g, i]).filter(([g]) => g > 0.8).sort((x, y) => y[0] - x[0])   // 0,8 rad ≈ 46°; en un círculo son unos 25°
      .forEach(([, i]) => { if (out.every((j) => lejos(i, j))) out.push(i); });
    return out;
  }

  /* ---------- Contorno cerrado ---------- */
  function cerrada(c, px) {
    let p = repartir(c, 160);
    // Lo que se pasa al cerrar (los dos extremos cruzados o un rabillo) se recorta por donde más se acercan
    const m = 24;
    let mejor = { d: dist(p[0], p[159]) * 0.9, i: 0, j: 159 };
    for (let i = 0; i < m; i++) for (let j = 159; j > 159 - m; j--) { const d = dist(p[i], p[j]) + (i + 159 - j) * 1e-3; if (d < mejor.d) mejor = { d, i, j }; }
    p = p.slice(mejor.i, mejor.j + 1);
    const b = caja(p), lado = Math.max(b.w, b.h), per = largo(p);
    const hueco = dist(p[0], p[p.length - 1]);
    if (Math.min(b.w, b.h) * px < 12 || Math.min(b.w, b.h) < lado * 0.12) return null;
    if (hueco > Math.max(0.12 * per, 0) || hueco > 0.42 * lado) return null;
    p = suavizar(repartir([...p, p[0]], N + 1).slice(0, N), 1, true);

    const centro = [b.x + b.w / 2, b.y + b.h / 2], radio = (b.w + b.h) / 4, perimetro = per + hueco;
    const cand = [], medio = p.filter((_, i) => i % 2 === 0);
    for (const tipo of ['ellipse', 'rect', 'diamond']) {
      const recto = (g) => (g ? girar(medio, (-g * Math.PI) / 180, centro) : medio);
      let mejorG = 0, e0 = Infinity;
      for (const g of [0, -5, 5, -10, 10, -15, 15]) {                       // torcido al dibujar: se endereza
        if (tipo === 'ellipse' && g && Math.abs(b.w - b.h) < 0.2 * lado) continue;  // casi un círculo: girar no dice nada
        const e = ajustar(recto(g), tipo, false).e + Math.abs(g) * 0.0006 * radio;
        if (e < e0) { e0 = e; mejorG = g; }
      }
      const f = { ...ajustar(recto(mejorG), tipo), g: mejorG };
      cand.push(f);
    }
    const t = triangulo(p, radio);
    if (t) cand.push(t);

    // Y al revés: ningún trozo de la figura puede quedar sin dibujar
    cand.forEach((f) => {
      const q = f.g ? girar(p, (-f.g * Math.PI) / 180, centro) : p;
      f.vuelta = media(contorno(f, 48).map((v) => { let d = Infinity; for (const w of q) d = Math.min(d, dist(v, w)); return d; }));
      f.err = (f.e + f.vuelta) / 2 / radio;
      f.razon = perimetro / largo([...contorno(f, N), contorno(f, N)[0]]);
    });
    const esq = esquinas(p).length;
    const vale = {
      ellipse: (f) => f.err < (esq <= 1 ? 0.1 : esq <= 3 ? 0.07 : 0.03) && f.razon < 2.4,
      rect: (f) => f.err < (esq === 4 ? 0.075 : esq === 3 || esq === 5 ? 0.07 : 0.05) && f.razon < 1.3,
      diamond: (f) => f.err < (esq === 4 ? 0.1 : 0.065) && esq >= 3 && esq <= 5 && f.razon < 1.3,
      triangle: (f) => f.err < (esq === 3 ? 0.1 : 0.065) && esq >= 2 && esq <= 4 && f.razon < 1.3,
    };
    cand.sort((a, c2) => a.err - c2.err);
    const f = cand.find((x) => vale[x.tipo](x));
    if (!f || f.razon < 0.75) return null;
    if (f.err > cand[0].err * 1.35 && f !== cand[0]) return null;           // otra figura encaja bastante mejor, pero no cumple lo suyo
    const out = { tipo: f.tipo, x: f.x, y: f.y, w: f.w, h: f.h, conf: clamp(1.15 - f.err * 4.5, 0, 1) };
    if (f.tipo === 'triangle') { out.dir = f.dir; out.apex = f.apex; return out; }
    // Casi igual de ancho que de alto: cuadrado o círculo (en pantalla y en el tablero es lo mismo)
    if (Math.abs(out.w - out.h) < 0.12 * Math.max(out.w, out.h)) {
      const l = (out.w + out.h) / 2, cx = out.x + out.w / 2, cy = out.y + out.h / 2;
      Object.assign(out, { x: cx - l / 2, y: cy - l / 2, w: l, h: l });
    }
    return out;
  }

  // El mayor triángulo que cabe en el dibujo da los vértices; debe tener un lado casi recto con los ejes
  function triangulo(p, radio) {
    const q = p.filter((_, i) => i % 3 === 0), n = q.length;
    let mejor = 0, V = null;
    const area = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) { const a = area(q[i], q[j], q[k]); if (a > mejor) { mejor = a; V = [q[i], q[j], q[k]]; } }
    if (!V) return null;
    const e = media(p.map((r) => Math.min(aSegmento(r, V[0], V[1]), aSegmento(r, V[1], V[2]), aSegmento(r, V[2], V[0]))));
    if (e / radio > 0.1) return null;
    let base = null;
    for (let i = 0; i < 3; i++) {
      const a = V[i], b = V[(i + 1) % 3], c = V[(i + 2) % 3];
      const ang = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0])), dH = Math.min(ang, Math.PI - ang), dV = Math.abs(ang - Math.PI / 2);
      const d = Math.min(dH, dV);
      if (d < 0.27 && (!base || d < base.d - 0.04)) base = { d, a, b, c, hor: dH < dV };
    }
    if (!base) return null;                                                 // un triángulo girado: no hay figura para él
    const { a, b, c, hor } = base, k = hor ? 0 : 1, o = 1 - k;
    const ini = Math.min(a[k], b[k]), fin = Math.max(a[k], b[k]), nivel = (a[o] + b[o]) / 2;
    let apex = (c[k] - ini) / ((fin - ini) || 1);
    if (apex < -0.15 || apex > 1.15) return null;                           // la punta cae fuera de la base
    apex = Math.abs(apex - 0.5) < 0.16 ? 0.5 : apex < 0.14 ? 0 : apex > 0.86 ? 1 : Math.round(apex * 20) / 20;
    const alto = Math.abs(c[o] - nivel), menor = Math.min(c[o], nivel);
    const f = hor ? { x: ini, y: menor, w: fin - ini, h: alto, dir: c[1] < nivel ? 'n' : 's' } : { x: menor, y: ini, w: alto, h: fin - ini, dir: c[0] > nivel ? 'e' : 'w' };
    // Los vértices del dibujo van algo romos: la caja se ajusta como en las demás figuras
    const m = p.filter((_, i) => i % 2 === 0), g = { tipo: 'triangle', ...f, apex }, medir = () => separacion(m, g);
    let em = medir();
    for (let paso = radio * 0.08; paso > radio * 0.01; paso /= 2) for (let v = 0; v < 3; v++) for (const [k1, k2] of [['x', 'w'], ['y', 'h'], [null, 'w'], [null, 'h']]) for (const d of [paso, -paso]) {
      const antes = [g.x, g.y, g.w, g.h];
      if (k1) { g[k1] += d; g[k2] -= d; } else g[k2] += d;
      const n = medir();
      if (n < em - 1e-9 && g.w > 0 && g.h > 0) em = n; else [g.x, g.y, g.w, g.h] = antes;
    }
    return { ...g, e: em };
  }

  /* ---------- Líneas y flechas ---------- */
  // ¿Es `t` una punta en `b`, para una línea que llega desde `a`? Dos barbas hacia atrás, una a cada lado
  function punta(t, a, b, { px = 1, total = 0, cola = false } = {}) {
    const L = Math.max(dist(a, b), total), b0 = caja(t);
    const tam = hip(b0.w, b0.h);
    if (t.length < 3 || tam * px < 6 || tam > Math.max(0.85 * L, 26 / px)) return false;
    const q = suavizar(repartir(t, 32), 1);
    const d0 = dist(a, b) || 1, ux = (b[0] - a[0]) / d0, uy = (b[1] - a[1]) / d0;
    const cerca = Math.max(16 / px, 0.14 * L, 0.45 * tam);
    // Adelante y a los lados de la línea. El vértice es el punto más adelantado: puede no caer justo en el final de la línea
    const S = q.map(([x, y]) => [(x - b[0]) * ux + (y - b[1]) * uy, (x - b[0]) * -uy + (y - b[1]) * ux]);
    const v = S.reduce((m, p) => (p[0] > m[0] ? p : m)), atras = Math.min(...S.map((p) => p[0]));
    const izq = Math.min(...S.map((p) => p[1])) - v[1], der = Math.max(...S.map((p) => p[1])) - v[1], ancho = der - izq;
    if (Math.min(...q.map((p) => dist(p, b))) > cerca || v[0] > cerca || Math.abs(v[1]) > cerca) return false;
    if (ancho * px < 5 || -izq < 0.14 * ancho || der < 0.14 * ancho) return false;      // una barba a cada lado
    const fondo = v[0] - Math.max(...(cola ? [S[31]] : [S[0], S[31]]).map((p) => p[0]));  // los extremos quedan atrás
    return !cola && dist(q[0], q[31]) < 0.3 * largo(q) ? v[0] - atras > 0.4 * ancho : fondo > 0.16 * ancho;
  }
  // Dos barbas en trazos sueltos: se unen por sus extremos más cercanos a la punta
  function barbas(t1, t2, b) {
    const hacia = (t) => (dist(t[0], b) < dist(t[t.length - 1], b) ? t.slice().reverse() : t.slice());
    return [...hacia(t1), ...hacia(t2).reverse()];
  }
  // Flecha de un solo trazo: línea y, sin levantar, la punta
  function cortarPunta(t, px) {
    const p = repartir(t, 128), total = largo(p);
    // La punta es la primera llegada a lo más lejano: al dibujar las barbas se vuelve a pasar por ella
    const lejos = p.map((q) => dist(p[0], q)), d = Math.max(...lejos);
    let i = lejos.findIndex((e, k) => k >= 40 && e > d - Math.max(5 / px, 0.04 * d));
    while (i > 0 && i < 127 && lejos[i + 1] > lejos[i]) i++;
    if (i < 40 || i > 124) return null;
    const eje = p.slice(0, i + 1), cola = p.slice(i), lc = largo(cola);
    if (lc < 0.045 * total || lc * px < 10) return null;
    if (dist(p[127], p[0]) < 0.75 * dist(p[127], p[i])) return null;         // vuelve al principio: es un contorno, no una flecha
    const a = eje[Math.max(0, i - 40)], b = p[i];
    // La cola puede volver por el eje (barba, vuelta, barba) o ir de una a otra
    return punta(cola, a, b, { px, total: largo(eje), cola: true }) ? { eje, b } : null;
  }
  function linea(trazos, px) {
    const orden = trazos.slice().sort((a, b) => largo(b) - largo(a));
    let eje = orden[0], resto = orden.slice(1), ini = false, fin = false;
    if (largo(eje) * px < 18) return null;
    if (resto.length) {
      const dentro = (b, otro) => {                                          // trazos pequeños en ese extremo
        const r = Math.max(22 / px, 0.5 * largo(eje));
        return resto.filter((t) => { const d = Math.min(...t.map((q) => dist(q, b))); return d < r && d < Math.min(...t.map((q) => dist(q, otro))); });
      };
      const a = eje[0], b = eje[eje.length - 1], A = dentro(a, b), B = dentro(b, a);
      if (A.length + B.length !== resto.length || A.length > 2 || B.length > 2) return null;
      const p = repartir(eje, 48);
      if (A.length) { ini = punta(A.length === 2 ? barbas(A[0], A[1], a) : A[0], p[16], a, { px, total: largo(eje) }); if (!ini) return null; }
      if (B.length) { fin = punta(B.length === 2 ? barbas(B[0], B[1], b) : B[0], p[31], b, { px, total: largo(eje) }); if (!fin) return null; }
    } else {
      const c = cortarPunta(eje, px) || (() => { const r = cortarPunta(eje.slice().reverse(), px); return r && { eje: r.eje.slice().reverse(), alReves: true }; })();
      if (c) { eje = c.eje; if (c.alReves) ini = true; else fin = true; }
    }
    const p = repartir(eje, 64), a = p[0], b = p[63], L = dist(a, b), total = largo(p);
    const flecha = ini || fin;
    if (L * px < 14) return null;
    const desvio = Math.max(...p.map((q) => aSegmento(q, a, b)));
    const recta = L / total > 0.9 && desvio < Math.max(0.085 * L, 4 / px);
    const doble = cruza(p);
    if (!recta && (doble || total > (flecha ? 2.2 : 3.2) * L)) return null;                   // un garabato no es una línea
    return { tipo: 'linea', p1: [...a], p2: [...b], ini, fin, recta, eje: p, conf: recta ? (flecha ? 0.95 : clamp(1.1 - desvio / L * 2, 0.5, 1)) : 0.5 };
  }
  function cruza(p) {
    const q = repartir(p, 40), lado = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    for (let i = 0; i < 38; i++) for (let j = i + 2; j < 39; j++) if (lado(q[i], q[i + 1], q[j]) !== lado(q[i], q[i + 1], q[j + 1]) && lado(q[j], q[j + 1], q[i]) !== lado(q[j], q[j + 1], q[i + 1])) return true;
    return false;
  }
  // Codos de una línea: giros de casi 90° que ocurren de golpe (una curva gira poco a poco)
  const codos = (p) => esquinas(repartir(p, 96), false).length;
  // Una línea casi horizontal, vertical o a 45° queda exacta
  function enderezar(a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], ang = Math.atan2(dy, dx), paso = Math.PI / 4, k = Math.round(ang / paso) * paso;
    const tol = Math.abs(Math.sin(2 * k)) < 0.1 ? 0.14 : 0.07;               // 8° con los ejes, 4° con las diagonales
    if (Math.abs(ang - k) > tol) return [a, b];
    const L = hip(dx, dy) / 2, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], c = Math.cos(k), s = Math.sin(k);
    const r = (v) => Math.round(v * 10) / 10;
    return [[r(m[0] - c * L), r(m[1] - s * L)], [r(m[0] + c * L), r(m[1] + s * L)]];
  }

  function figura(trazos, { px = 1 } = {}) {
    const t = trazos.filter((q) => q.length > 1 && largo(q) * px > 5);
    if (!t.length || t.length > 6 || t.length < trazos.length) return null;
    const b = caja(t.flat());
    if (hip(b.w, b.h) * px < 20) return null;
    const c = t.length === 1 ? t[0] : encadenar(t, Math.max(0.2 * Math.max(b.w, b.h), 10 / px));
    const f = c && cerrada(c, px);
    if (f) return f;
    return t.length <= 5 ? linea(t, px) : null;
  }

  window.Trazos = { figura, punta, contorno, puntosTriangulo, enderezar, codos, repartir, caja, largo, separacion };
})();
