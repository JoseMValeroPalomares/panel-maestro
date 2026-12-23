/* ==========================================================================
   grafica.js — Herramientas → Gráficas (window.Grafica). El motor (sin DOM): grafica-motor.js; servidor: app/graficas.py.

   `/herramientas/graficas` = la lista (tarjetas con miniatura); `/herramientas/graficas/<id>` = una gráfica:
   a la izquierda las expresiones (una por línea, con vista previa en KaTeX, deslizadores y valores), a la derecha el
   lienzo (arrastrar, rueda o pellizco para el zoom, clic o toque para trazar; raíces, extremos y cortes de la línea
   elegida). Se guarda solo (PUT con `base_rev`). Exporta PNG y SVG con el mismo dibujo (`dibujar` acepta un
   contexto de canvas o el de SVG de `ctxSvg`).

   datos = { expr: [{ id, texto, color, oculta, grosor, estilo, min, max, paso, rango, tabla, unir }], vista: { cx, cy, ancho } }
   ========================================================================== */
(function () {
  'use strict';
  const G = window.GraficaMotor;
  const esc = escapeHtml;
  const KATEX_JS = '/static/vendor/katex/katex.min.js';
  const KATEX_CSS = '/static/vendor/katex/katex.min.css';

  // Colores del tema (claro/oscuro): se guarda el nombre, no el valor
  const COLORES = [
    ['azul', '--tile-calendario'], ['rojo', '--tile-estudio'], ['verde', '--tile-comidas'], ['morado', '--tile-repaso'],
    ['naranja', '--tile-inbox'], ['turquesa', '--tile-tareas'], ['rosa', '--tile-rutinas'], ['gris', '--text-2'],
  ];
  const NOMBRE_COLOR = { azul: 'Azul', rojo: 'Rojo', verde: 'Verde', morado: 'Morado', naranja: 'Naranja', turquesa: 'Turquesa', rosa: 'Rosa', gris: 'Gris' };
  const VISTA0 = { cx: 0, cy: 0, ancho: 20 };
  const EJEMPLOS = [
    ['y = x^2 - 2x', 'Parábola'], ['y = sen x', 'Seno'], ['x^2 + y^2 = 9', 'Circunferencia'], ['y > |x| - 2', 'Región'],
    ['r = 2 sen 3θ', 'Polar'], ['(3cos t, 2sen t)', 'Paramétrica'], ['y = a x^2 + b', 'Con deslizadores'],
    ['f(x) = x^3 - 3x', 'Función con nombre'], ["y = f'(x)", 'Su derivada'], ['[(1, 2), (2, 3), (4, 1)]', 'Puntos'],
    ['y = √x {x < 4}', 'Con dominio'], ['2^10 + 1', 'Calculadora'],
  ];
  const nuevoId = () => Math.random().toString(36).slice(2, 9);
  // Número para escribir en una línea: coma decimal (la entiende el motor fuera de paréntesis)
  const numTexto = (n) => String(Number(n.toFixed(6))).replace('.', ',');
  const leerNum = (t, def) => {
    const s = String(t ?? '').trim();
    if (!s) return def;
    const e = G.programa([s]).entradas[0];
    return e.tipo === 'valor' && Number.isFinite(e.valor) ? e.valor : def;
  };
  const color = (nombre, el = document.documentElement) => {
    const v = (COLORES.find(([n]) => n === nombre) || COLORES[0])[1];
    return getComputedStyle(el).getPropertyValue(v).trim() || '#888';
  };
  const tokenCss = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  /* ---------- KaTeX (perezoso) ---------- */
  let katexP = null;
  function katex() {
    if (window.katex) return Promise.resolve(window.katex);
    katexP ||= new Promise((res, rej) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = KATEX_CSS;
      document.head.append(l);
      const s = document.createElement('script');
      s.src = KATEX_JS;
      s.onload = () => res(window.katex);
      s.onerror = rej;
      document.head.append(s);
    });
    return katexP;
  }

  // ¿Se dibuja como y = f(x)? (también una función con nombre de x: f(x) = …)
  const esYdeX = (e) => e.tipo === 'explicita' || (e.tipo === 'funcion' && !!e.f);

  /* ---------- Dibujo (canvas o SVG) ---------- */
  // Un contexto que escribe SVG con la parte de la API de canvas que usa `dibujar`
  function ctxSvg(W, H) {
    const partes = [];
    let camino = '', dash = [];
    const pila = [];
    const n = (v) => Math.round(v * 100) / 100;
    const ctx = {
      strokeStyle: '#000', fillStyle: '#000', lineWidth: 1, globalAlpha: 1, font: '12px sans-serif', textAlign: 'left', textBaseline: 'alphabetic',
      lineJoin: 'round', lineCap: 'round',
      save() { pila.push({ ...this, dash }); },
      restore() { const s = pila.pop(); if (s) { Object.assign(this, s); dash = s.dash; } },
      setLineDash(d) { dash = d; },
      beginPath() { camino = ''; },
      moveTo(x, y) { camino += `M${n(x)} ${n(y)}`; },
      lineTo(x, y) { camino += `L${n(x)} ${n(y)}`; },
      closePath() { camino += 'Z'; },
      rect(x, y, w, h) { camino += `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`; },
      arc(x, y, r) { camino += `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0`; },
      stroke() {
        if (!camino) return;
        partes.push(`<path d="${camino}" fill="none" stroke="${this.strokeStyle}" stroke-width="${this.lineWidth}" stroke-linejoin="round" stroke-linecap="round"${dash.length ? ` stroke-dasharray="${dash.join(' ')}"` : ''}${this.globalAlpha < 1 ? ` stroke-opacity="${this.globalAlpha}"` : ''}/>`);
      },
      fill() { if (camino) partes.push(`<path d="${camino}" fill="${this.fillStyle}"${this.globalAlpha < 1 ? ` fill-opacity="${this.globalAlpha}"` : ''}/>`); },
      fillRect(x, y, w, h) { partes.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${this.fillStyle}"${this.globalAlpha < 1 ? ` fill-opacity="${this.globalAlpha}"` : ''}/>`); },
      fillText(t, x, y) {
        const anchor = { left: 'start', center: 'middle', right: 'end' }[this.textAlign] || 'start';
        const base = { top: 'hanging', middle: 'central', bottom: 'text-after-edge' }[this.textBaseline] || 'auto';
        partes.push(`<text x="${n(x)}" y="${n(y)}" fill="${this.fillStyle}" font-size="${parseFloat(this.font) || 12}" font-family="Inter, sans-serif" text-anchor="${anchor}" dominant-baseline="${base}">${esc(t)}</text>`);
      },
      measureText(t) { return { width: String(t).length * (parseFloat(this.font) || 12) * 0.56 }; },
      clip() {}, setTransform() {}, clearRect() {},
      svg: () => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${partes.join('')}</svg>`,
    };
    return ctx;
  }

  // Marco de la vista: de unidades a píxeles y al revés
  function marco(vista, W, H) {
    const k = W / vista.ancho;
    const x0 = vista.cx - vista.ancho / 2, x1 = vista.cx + vista.ancho / 2;
    const alto = H / k;
    const y0 = vista.cy - alto / 2, y1 = vista.cy + alto / 2;
    const lim = (v) => Math.max(-1e5, Math.min(1e5, v));
    return { k, x0, x1, y0, y1, W, H, px: (x) => lim((x - x0) * k), py: (y) => lim((y1 - y) * k), ux: (p) => x0 + p / k, uy: (p) => y1 - p / k };
  }

  function rejilla(ctx, M, { texto, linea, eje, etiquetas = true }) {
    const paso = G.paso(M.x1 - M.x0, Math.max(4, M.W / 110));
    const mant = paso / 10 ** Math.floor(Math.log10(paso));
    const fino = paso / (Math.round(mant) === 2 ? 4 : 5);
    const dec = Math.max(0, -Math.floor(Math.log10(paso) + 1e-9));
    const lineas = (p, alfa, ancho) => {
      ctx.save();
      ctx.globalAlpha = alfa;
      ctx.strokeStyle = linea;
      ctx.lineWidth = ancho;
      ctx.beginPath();
      for (let x = Math.ceil(M.x0 / p) * p; x <= M.x1; x += p) { const X = Math.round(M.px(x)) + 0.5; ctx.moveTo(X, 0); ctx.lineTo(X, M.H); }
      for (let y = Math.ceil(M.y0 / p) * p; y <= M.y1; y += p) { const Y = Math.round(M.py(y)) + 0.5; ctx.moveTo(0, Y); ctx.lineTo(M.W, Y); }
      ctx.stroke();
      ctx.restore();
    };
    if ((M.x1 - M.x0) / fino < 400) lineas(fino, 0.35, 1);
    lineas(paso, 0.9, 1);
    // Ejes
    ctx.save();
    ctx.strokeStyle = eje;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const X0 = M.px(0), Y0 = M.py(0);
    if (X0 >= 0 && X0 <= M.W) { ctx.moveTo(X0, 0); ctx.lineTo(X0, M.H); }
    if (Y0 >= 0 && Y0 <= M.H) { ctx.moveTo(0, Y0); ctx.lineTo(M.W, Y0); }
    ctx.stroke();
    ctx.restore();
    if (!etiquetas) return;
    // Números: pegados al eje, o al borde si el eje no se ve
    ctx.save();
    ctx.fillStyle = texto;
    ctx.font = '11px Inter, system-ui, sans-serif';
    const lx = Math.min(Math.max(Y0 + 4, 4), M.H - 16);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const num = (v) => G.fmt(Number(v.toFixed(dec + 1)), dec);
    for (let x = Math.ceil(M.x0 / paso) * paso; x <= M.x1; x += paso) {
      if (Math.abs(x) < paso / 2) continue;
      const X = M.px(x), t = num(x), w = ctx.measureText(t).width / 2;
      if (X - w < 2 || X + w > M.W - 2) continue;  // cortada en el borde: mejor sin ella
      ctx.fillText(t, X, lx);
    }
    const ly = Math.min(Math.max(X0 - 6, 6), M.W - 6);
    ctx.textAlign = X0 - 6 < 30 ? 'left' : 'right';
    const lyy = X0 - 6 < 30 ? Math.max(ly, 6) : ly;
    ctx.textBaseline = 'middle';
    for (let y = Math.ceil(M.y0 / paso) * paso; y <= M.y1; y += paso) {
      if (Math.abs(y) < paso / 2) continue;
      const Y = M.py(y);
      if (Y < 8 || Y > M.H - 8) continue;
      ctx.fillText(num(y), lyy, Y);
    }
    if (X0 >= 0 && X0 <= M.W && Y0 >= 0 && Y0 <= M.H) { ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('0', X0 - 4, Y0 + 4); }
    ctx.restore();
  }

  function polilineas(ctx, tramos, M, swap = false) {
    ctx.beginPath();
    for (const t of tramos) {
      t.forEach(([a, b], i) => {
        const X = swap ? M.px(b) : M.px(a), Y = swap ? M.py(a) : M.py(b);
        if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
      });
      if (t.length === 1) { const [a, b] = t[0]; const X = swap ? M.px(b) : M.px(a), Y = swap ? M.py(a) : M.py(b); ctx.moveTo(X - 0.5, Y); ctx.lineTo(X + 0.5, Y); }
    }
  }
  const DASH = { discontinua: [9, 6], puntos: [1.5, 5] };

  // Dibuja todo: rejilla y cada línea visible. `calidad` < 1 = menos muestras (mientras se arrastra)
  function dibujar(ctx, prog, filas, vista, W, H, { calidad = 1, fondo = null, etiquetas = true, sombra = null } = {}) {
    const M = marco(vista, W, H);
    const texto = tokenCss('--text-3') || '#888', linea = tokenCss('--separator') || '#444', eje = tokenCss('--text-2') || '#aaa';
    if (fondo) { ctx.fillStyle = fondo; ctx.fillRect(0, 0, W, H); }
    rejilla(ctx, M, { texto, linea, eje, etiquetas });
    const n = Math.max(200, Math.round(W * 1.5 * calidad));
    const alto = M.y1 - M.y0;
    prog.entradas.forEach((e, i) => {
      const f = filas[i];
      if (!f || f.oculta || e.tipo === 'error' || e.tipo === 'vacia') return;
      const c = color(f.color);
      ctx.save();
      ctx.strokeStyle = c;
      ctx.fillStyle = c;
      ctx.lineWidth = (f.grosor || 2.5) + (sombra === f.id ? 1.5 : 0);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash(DASH[f.estilo] || []);
      const rango = (def) => [leerNum(f.rango?.[0], def[0]), leerNum(f.rango?.[1], def[1])];
      try {
        switch (e.tipo) {
          case 'explicita': case 'funcion': if (!e.f) break; polilineas(ctx, G.tramos(e.f, M.x0, M.x1, n, alto * 2), M); ctx.stroke(); break;
          case 'xdey': polilineas(ctx, G.tramos(e.g, M.y0, M.y1, n, (M.x1 - M.x0) * 2), M, true); ctx.stroke(); break;
          case 'region-y': case 'region-x': {
            const vert = e.tipo === 'region-y';
            const tr = vert ? G.tramos(e.f, M.x0, M.x1, n, alto * 2) : G.tramos(e.g, M.y0, M.y1, n, (M.x1 - M.x0) * 2);
            const hacia = vert ? (e.arriba ? M.y1 + alto : M.y0 - alto) : (e.derecha ? M.x1 + (M.x1 - M.x0) : M.x0 - (M.x1 - M.x0));
            ctx.save();
            ctx.globalAlpha = 0.2;
            for (const t of tr) {
              if (t.length < 2) continue;
              ctx.beginPath();
              const P = (a, b) => (vert ? [M.px(a), M.py(b)] : [M.px(b), M.py(a)]);
              ctx.moveTo(...P(t[0][0], hacia));
              for (const [a, b] of t) ctx.lineTo(...P(a, b));
              ctx.lineTo(...P(t[t.length - 1][0], hacia));
              ctx.closePath();
              ctx.fill();
            }
            ctx.restore();
            if (e.estricta) ctx.setLineDash([9, 6]);
            polilineas(ctx, tr, M, !vert);
            ctx.stroke();
            break;
          }
          case 'polar': {
            const [a, b] = rango([0, 2 * Math.PI]);
            polilineas(ctx, G.curva((t) => { const r = e.r(t); return [r * Math.cos(t), r * Math.sin(t)]; }, a, b, Math.round(2400 * calidad), (M.x1 - M.x0) / 2), M);
            ctx.stroke();
            break;
          }
          case 'parametrica': {
            const [a, b] = rango([0, 2 * Math.PI]);
            polilineas(ctx, G.curva(e.p, a, b, Math.round(2400 * calidad), (M.x1 - M.x0) / 2), M);
            ctx.stroke();
            break;
          }
          case 'implicita': case 'region': {
            const paso = calidad < 1 ? 7 : 3;
            if (e.tipo === 'region') {
              const celda = calidad < 1 ? 10 : 5;
              ctx.save();
              ctx.globalAlpha = 0.2;
              ctx.beginPath();
              for (let Y = 0; Y < H; Y += celda) {
                let ini = -1;
                for (let X = 0; X <= W; X += celda) {
                  const v = X < W ? e.F(M.ux(X + celda / 2), M.uy(Y + celda / 2)) : NaN;
                  const dentro = e.positiva ? v > 0 : v < 0;
                  if (dentro && ini < 0) ini = X;
                  if (!dentro && ini >= 0) { ctx.rect(ini, Y, X - ini, celda); ini = -1; }
                }
              }
              ctx.fill();
              ctx.restore();
              if (e.estricta) ctx.setLineDash([9, 6]);
            }
            const segs = G.contorno(e.F, M.x0, M.x1, M.y0, M.y1, Math.ceil(W / paso), Math.ceil(H / paso));
            ctx.beginPath();
            for (const [[ax, ay], [bx, by]] of segs) { ctx.moveTo(M.px(ax), M.py(ay)); ctx.lineTo(M.px(bx), M.py(by)); }
            ctx.stroke();
            break;
          }
          case 'punto': case 'puntos': {
            const pts = (e.puntos || []).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
            if (f.unir && pts.length > 1) { polilineas(ctx, [pts], M); ctx.stroke(); }
            ctx.setLineDash([]);
            for (const [x, y] of pts) { ctx.beginPath(); ctx.arc(M.px(x), M.py(y), 4.5 + (sombra === f.id ? 1 : 0), 0, Math.PI * 2); ctx.fill(); }
            break;
          }
        }
      } catch { /* una línea que falla al dibujar no tumba las demás */ }
      ctx.restore();
    });
    return M;
  }

  /* ---------- Puntos notables de una línea y(x) ---------- */
  function notables(prog, filas, idx, M) {
    const e = prog.entradas[idx];
    if (!e || filas[idx]?.oculta || !esYdeX(e)) return [];
    const out = [];
    const { x0, x1 } = M;
    for (const x of G.raices(e.f, x0, x1, 500)) out.push({ x, y: 0, que: 'Raíz' });
    for (const p of G.extremos(e.f, x0, x1, 500)) out.push({ ...p, que: p.tipo === 'max' ? 'Máximo' : 'Mínimo' });
    const y0 = e.f(0);
    if (Number.isFinite(y0) && x0 < 0 && x1 > 0 && Math.abs(y0) > 1e-12) out.push({ x: 0, y: y0, que: 'Corte con el eje Y' });
    prog.entradas.forEach((o, j) => {
      if (j === idx || !esYdeX(o) || filas[j]?.oculta) return;
      for (const p of G.cortes(e.f, o.f, x0, x1, 400)) out.push({ ...p, que: 'Corte' });
    });
    return out.filter((p) => p.y >= M.y0 && p.y <= M.y1);
  }

  /* ---------- Una gráfica abierta ---------- */
  async function abrir(root, id, { volver, cambiarTitulo } = {}) {
    root.innerHTML = `<div class="gr" data-grafica="${id}">
      <section class="gr-panel" aria-label="Expresiones">
        <div class="gr-panel-cab">
          ${volver ? `<button type="button" class="btn btn-ghost btn-sm btn-icon" data-volver aria-label="Volver a las gráficas" title="Gráficas">${icon('arrow-left')}</button>` : ''}
          <h2 class="gr-nombre"><button type="button" class="gr-renombrar" title="Cambiar el nombre"></button></h2>
          <button type="button" class="btn btn-ghost btn-sm btn-icon" data-mas aria-label="Más opciones" aria-haspopup="menu">${icon('ellipsis')}</button>
        </div>
        <ol class="gr-lista" aria-label="Líneas de la gráfica"></ol>
        <div class="gr-pie">
          <button type="button" class="btn btn-ghost btn-sm" data-nueva>${icon('plus', 'icon-sm')}Añadir línea</button>
          <button type="button" class="btn btn-ghost btn-sm" data-ejemplos aria-expanded="false" aria-controls="grEjemplos">${icon('sparkles', 'icon-sm')}Ejemplos</button>
        </div>
        <div class="gr-ejemplos" id="grEjemplos" hidden>
          <p class="small muted">Escribe como en el cuaderno: <code>2x</code>, <code>sen x</code>, <code>√x</code>, <code>|x|</code>, <code>x²</code>, <code>π</code>. Una letra suelta crea un deslizador.</p>
          <ul>${EJEMPLOS.map(([t, d]) => `<li><button type="button" class="gr-ejemplo" data-ejemplo="${esc(t)}"><code>${esc(t)}</code><span class="small muted">${esc(d)}</span></button></li>`).join('')}</ul>
        </div>
      </section>
      <div class="gr-lienzo">
        <canvas class="gr-canvas" tabindex="0" role="img" aria-label="Gráfica. Arrastra para moverte, rueda o pellizco para el zoom, clic para ver un punto. Flechas, + y − con el teclado."></canvas>
        <div class="gr-zoom" role="toolbar" aria-label="Vista">
          <button type="button" class="btn btn-icon btn-sm" data-zoom="1" aria-label="Acercar" title="Acercar (+)">${icon('zoom-in')}</button>
          <button type="button" class="btn btn-icon btn-sm" data-zoom="-1" aria-label="Alejar" title="Alejar (−)">${icon('zoom-out')}</button>
          <button type="button" class="btn btn-icon btn-sm" data-ajustar aria-label="Ajustar a lo dibujado" title="Ajustar a lo dibujado (F)">${icon('scan')}</button>
          <button type="button" class="btn btn-icon btn-sm" data-inicio aria-label="Volver al origen" title="Volver al origen (0)">${icon('house')}</button>
        </div>
        <div class="gr-globo" hidden></div>
        <p class="sr-only" aria-live="polite" data-anuncio></p>
      </div>
    </div>`;
    const $ = (s) => root.querySelector(s);
    const lista = $('.gr-lista'), canvas = $('.gr-canvas'), globo = $('.gr-globo'), anuncio = $('[data-anuncio]');
    let datos, rev, nombre;
    try {
      const r = await api(`/api/graficas/${id}`);
      datos = r.datos || {};
      rev = r.rev;
      nombre = r.nombre;
    } catch (e) {
      root.innerHTML = emptyState({ iconName: 'chart-spline', title: e.status === 404 ? 'Esta gráfica ya no existe' : 'No se pudo abrir la gráfica', text: e.status === 404 ? 'Puede que esté en la papelera.' : '' });
      return null;
    }
    let filas = (Array.isArray(datos.expr) ? datos.expr : []).filter((f) => f && typeof f === 'object').map((f) => ({ id: f.id || nuevoId(), texto: String(f.texto ?? ''), ...f }));
    if (!filas.length) filas = [{ id: nuevoId(), texto: '', color: 'azul' }];
    let vista = { ...VISTA0, ...(datos.vista || {}) };
    let prog = null;
    let activa = null;  // id de la línea elegida (sus puntos notables se marcan)
    let poi = [];
    let traza = null;  // { x, y, texto } fijada con un clic
    const nombreEl = $('.gr-renombrar');
    const ponNombre = (n) => { nombre = n; nombreEl.textContent = n; cambiarTitulo?.(n); };
    ponNombre(nombre);

    /* --- Guardar --- */
    let tGuardar = null, guardando = null, sucio = false;
    const cuerpo = () => ({ expr: filas.map(({ id: i, texto, color: c, oculta, grosor, estilo, min, max, paso, rango, tabla, unir }) =>
      Object.fromEntries(Object.entries({ id: i, texto, color: c, oculta, grosor, estilo, min, max, paso, rango, tabla, unir }).filter(([, v]) => v !== undefined && v !== null && v !== false))), vista });
    function programarGuardar(ms = 700) { sucio = true; clearTimeout(tGuardar); tGuardar = setTimeout(guardarYa, ms); }
    async function guardarYa({ force = false } = {}) {
      clearTimeout(tGuardar);
      if (!sucio) return;
      if (guardando) { await guardando; if (!sucio) return; }
      sucio = false;
      guardando = (async () => {
        try {
          const r = await api(`/api/graficas/${id}`, { method: 'PUT', body: { datos: cuerpo(), base_rev: rev, force }, quiet: true });
          rev = r.rev;
        } catch (e) {
          if (e.status === 409) {
            const ok = await uiConfirm('Esta gráfica cambió en otro sitio', 'Puedes quedarte con lo que ves aquí (se sobrescribe lo otro) o cargar lo que hay guardado.', { confirmLabel: 'Quedarme con esto' });
            if (ok) { sucio = true; guardando = null; return guardarYa({ force: true }); }
            const cur = e.data?.current;
            if (cur) { rev = cur.rev; filas = (cur.datos?.expr || []).map((f) => ({ id: f.id || nuevoId(), ...f })); vista = { ...VISTA0, ...(cur.datos?.vista || {}) }; pintarLista(); }
          } else { sucio = true; toast('No se pudo guardar la gráfica', { type: 'error' }); }
        } finally { guardando = null; }
      })();
      return guardando;
    }
    const alSalir = () => {
      if (!sucio) return;
      try { fetch(`/api/graficas/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ datos: cuerpo(), base_rev: rev }), keepalive: true }); } catch { /* nada */ }
    };
    window.addEventListener('pagehide', alSalir);

    /* --- Lista de líneas --- */
    const colorLibre = () => {
      const usados = filas.map((f) => f.color);
      return (COLORES.find(([n]) => !usados.includes(n)) || COLORES[filas.length % COLORES.length])[0];
    };
    function filaHTML(f, i) {
      return `<li class="gr-fila" data-id="${f.id}" style="--c:var(${(COLORES.find(([n]) => n === f.color) || COLORES[0])[1]})">
        <span class="gr-num tabular" aria-hidden="true">${i + 1}</span>
        <button type="button" class="gr-color${f.oculta ? ' is-oculta' : ''}" data-color aria-pressed="${!f.oculta}" aria-label="${f.oculta ? 'Mostrar' : 'Ocultar'} la línea ${i + 1}" title="Clic: mostrar u ocultar · Clic derecho: color y trazo"></button>
        <div class="gr-fila-cuerpo">
          <input class="gr-input" value="${esc(f.texto)}" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Línea ${i + 1}" placeholder="${i === 0 && filas.length === 1 ? 'Escribe una función: y = x²' : ''}">
          <div class="gr-tex" aria-hidden="true"></div>
          <div class="gr-extra"></div>
        </div>
        <button type="button" class="btn btn-ghost btn-icon btn-sm gr-fila-mas" data-fila-mas aria-label="Opciones de la línea ${i + 1}" aria-haspopup="menu">${icon('ellipsis-vertical')}</button>
      </li>`;
    }
    function pintarLista(foco = null) {
      lista.innerHTML = filas.map(filaHTML).join('');
      actualizar();
      if (foco) enfocar(foco);
    }
    const filaEl = (fid) => lista.querySelector(`.gr-fila[data-id="${fid}"]`);
    const enfocar = (fid, alFinal = true) => {
      const inp = filaEl(fid)?.querySelector('.gr-input');
      if (!inp) return;
      inp.focus();
      if (alFinal) inp.setSelectionRange(inp.value.length, inp.value.length);
    };
    function anadir(texto = '', tras = null, props = {}) {
      const f = { id: nuevoId(), texto, color: colorLibre(), ...props };
      const i = tras ? filas.findIndex((x) => x.id === tras) + 1 : filas.length;
      filas.splice(i, 0, f);
      pintarLista(f.id);
      programarGuardar();
      return f;
    }
    function quitar(fid, { foco = true } = {}) {
      const i = filas.findIndex((x) => x.id === fid);
      if (i < 0) return;
      const [f] = filas.splice(i, 1);
      if (!filas.length) filas.push({ id: nuevoId(), texto: '', color: 'azul' });
      pintarLista(foco ? filas[Math.max(0, i - 1)].id : null);
      programarGuardar();
      if (f.texto.trim()) toast(`Línea «${f.texto.slice(0, 30)}» quitada`, { type: 'info', action: { label: 'Deshacer', onClick: () => { filas.splice(Math.min(i, filas.length), 0, f); pintarLista(f.id); programarGuardar(); } } });
    }

    /* --- Compilar y pintar el texto de cada línea --- */
    let tError = null;
    const ultimosLatex = new Map();
    function actualizar({ soloValores = false } = {}) {
      if (!soloValores) {
        const valores = {};
        prog = G.programa(filas.map((f) => f.texto), valores);
      }
      const focoId = document.activeElement?.closest?.('.gr-fila')?.dataset.id;
      prog.entradas.forEach((e, i) => {
        const f = filas[i];
        const el = filaEl(f.id);
        if (!el) return;
        el.classList.toggle('is-error', e.tipo === 'error');
        if (!soloValores) pintarTex(el, f, e);
        pintarExtra(el, f, e, focoId === f.id);
      });
      dibujarYa();
    }
    function pintarTex(el, f, e) {
      const caja = el.querySelector('.gr-tex');
      const texto = f.texto.trim();
      if (!texto || e.tipo === 'error') { caja.replaceChildren(); ultimosLatex.delete(f.id); return; }
      const ltx = G.aLatex(texto);
      if (!ltx || ultimosLatex.get(f.id) === ltx) return;
      ultimosLatex.set(f.id, ltx);
      katex().then((K) => {
        try { K.render(ltx, caja, { throwOnError: false, displayMode: false }); } catch { caja.textContent = ''; }
      }).catch(() => { caja.textContent = ''; });
    }
    function pintarExtra(el, f, e, enfocada) {
      const caja = el.querySelector('.gr-extra');
      // Mientras se escribe, el error espera a que pares un momento
      if (e.tipo === 'error') {
        clearTimeout(tError);
        const poner = () => { caja.innerHTML = `<p class="gr-error">${icon('triangle-alert', 'icon-xs')}${esc(e.error)}</p>`; };
        if (enfocada) { caja.replaceChildren(); tError = setTimeout(poner, 900); } else poner();
        return;
      }
      let h = '';
      if (e.tipo === 'valor') h += `<p class="gr-valor tabular">= ${esc(G.fmt(e.valor, 10))}</p>`;
      if (e.tipo === 'valor-lista') h += `<p class="gr-valor tabular">= [${e.valor.map((v) => esc(G.fmt(v, 6))).join('; ')}]</p>`;
      if (e.tipo === 'param' && !e.literal) h += `<p class="gr-valor tabular">= ${esc(G.fmt(e.valor, 8))}</p>`;
      if (e.tipo === 'param' && e.literal) {
        const v = e.valor;
        const min = f.min ?? Math.min(-10, Math.floor(v)), max = f.max ?? Math.max(10, Math.ceil(v)), paso = f.paso ?? 0.1;
        const prev = caja.querySelector('.gr-desliz');
        if (prev && prev.dataset.n === e.nombre) {  // no se rehace: el pulgar seguiría arrastrándose
          const r = prev.querySelector('input[type=range]');
          if (document.activeElement !== r) { r.min = min; r.max = max; r.step = paso; r.value = v; }
          prev.querySelector('[data-min]').value = numTexto(min);
          if (document.activeElement !== prev.querySelector('[data-max]')) prev.querySelector('[data-max]').value = numTexto(max);
          return;
        }
        h += `<div class="gr-desliz" data-n="${esc(e.nombre)}">
          <button type="button" class="btn btn-ghost btn-icon btn-sm gr-play" data-play aria-pressed="${animando.has(f.id)}" aria-label="${animando.has(f.id) ? 'Parar' : 'Animar'} ${esc(e.nombre)}">${icon(animando.has(f.id) ? 'pause' : 'play', 'icon-sm')}</button>
          <input class="gr-lim tabular" data-min value="${numTexto(min)}" aria-label="Mínimo de ${esc(e.nombre)}" inputmode="decimal">
          <input type="range" min="${min}" max="${max}" step="${paso}" value="${v}" aria-label="Valor de ${esc(e.nombre)}">
          <input class="gr-lim tabular" data-max value="${numTexto(max)}" aria-label="Máximo de ${esc(e.nombre)}" inputmode="decimal">
        </div>`;
      }
      if (e.tipo === 'parametrica' || e.tipo === 'polar') {
        const v = e.tipo === 'polar' ? 'θ' : 't';
        const prev = caja.querySelector('.gr-rango');
        if (prev) return;
        h += `<div class="gr-rango small"><span>${v} de</span><input class="gr-lim" data-rango="0" value="${esc(f.rango?.[0] ?? '0')}" aria-label="${v} desde">
          <span>a</span><input class="gr-lim" data-rango="1" value="${esc(f.rango?.[1] ?? '2π')}" aria-label="${v} hasta"></div>`;
      }
      if (e.libres?.length) {
        h += `<p class="gr-libres small">${e.libres.slice(0, 4).map((n) => `<button type="button" class="chip gr-chip" data-desliz="${esc(n)}">${icon('plus', 'icon-xs')}Deslizador ${esc(n)}</button>`).join('')}
          ${e.libres.length > 1 ? `<button type="button" class="chip gr-chip" data-desliz-todos>Todos</button>` : ''}</p>`;
      }
      if (f.tabla && esYdeX(e)) {
        const desde = leerNum(f.tabla.desde, -2), paso = leerNum(f.tabla.paso, 1) || 1;
        const xs = Array.from({ length: 9 }, (_, k) => desde + k * paso);
        h += `<div class="gr-tabla"><div class="gr-tabla-cab small"><label>desde <input class="gr-lim" data-tabla="desde" value="${esc(f.tabla.desde ?? '-2')}"></label><label>paso <input class="gr-lim" data-tabla="paso" value="${esc(f.tabla.paso ?? '1')}"></label></div>
          <table class="tabular"><thead><tr><th scope="col">x</th><th scope="col">y</th></tr></thead><tbody>${xs.map((x) => `<tr><td>${esc(G.fmt(x))}</td><td>${esc(G.fmt(e.f(x)))}</td></tr>`).join('')}</tbody></table></div>`;
      }
      const conservar = caja.querySelector('.gr-rango, .gr-tabla input:focus');
      if (conservar && (e.tipo === 'parametrica' || e.tipo === 'polar')) return;
      caja.innerHTML = h;
    }

    /* --- Lienzo --- */
    const ctx = canvas.getContext('2d');
    let W = 0, H = 0, dpr = 1, M = null, pedido = 0, calidadBaja = false, tCalidad = null, tPoi = null;
    function medir() {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(50, r.width);
      H = Math.max(50, r.height);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      dibujarYa();
    }
    function dibujarYa() {
      if (pedido) return;
      pedido = requestAnimationFrame(() => {
        pedido = 0;
        if (!W || !prog) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);
        M = dibujar(ctx, prog, filas, vista, W, H, { calidad: calidadBaja ? 0.4 : 1, sombra: activa });
        // Puntos notables de la línea elegida (se calculan cuando la vista se queda quieta)
        clearTimeout(tPoi);
        if (calidadBaja) poi = [];
        else tPoi = setTimeout(() => { const i = filas.findIndex((f) => f.id === activa); poi = i >= 0 ? notables(prog, filas, i, M) : []; pintarCapa(); }, 60);
        pintarCapa();
      });
    }
    // Lo que va encima: puntos notables y el punto trazado (sin redibujar las curvas)
    let capa = null;
    function pintarCapa() {
      if (!M) return;
      if (!capa) {
        capa = document.createElement('canvas');
        capa.className = 'gr-capa';
        capa.setAttribute('aria-hidden', 'true');
        canvas.after(capa);
      }
      capa.width = canvas.width;
      capa.height = canvas.height;
      const c = capa.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      const fila = filas.find((f) => f.id === activa);
      const col = fila ? color(fila.color) : tokenCss('--text');
      const fondo = tokenCss('--bg-elev') || '#222';
      for (const p of poi) {
        c.beginPath();
        c.arc(M.px(p.x), M.py(p.y), 4, 0, Math.PI * 2);
        c.fillStyle = fondo;
        c.fill();
        c.lineWidth = 2;
        c.strokeStyle = col;
        c.stroke();
      }
      globo.hidden = !traza;
      if (traza) {
        const X = M.px(traza.x), Y = M.py(traza.y);
        c.beginPath();
        c.arc(X, Y, 5.5, 0, Math.PI * 2);
        c.fillStyle = traza.color || col;
        c.fill();
        c.lineWidth = 2;
        c.strokeStyle = fondo;
        c.stroke();
        globo.innerHTML = `${traza.que ? `<span class="gr-globo-que">${esc(traza.que)}</span>` : ''}<span class="tabular">(${esc(G.fmt(traza.x, 3))}; ${esc(G.fmt(traza.y, 3))})</span>`;
        const gw = globo.offsetWidth, gh = globo.offsetHeight;
        globo.style.transform = `translate(${Math.round(Math.min(Math.max(X - gw / 2, 6), W - gw - 6))}px, ${Math.round(Y - gh - 12 < 6 ? Y + 14 : Y - gh - 12)}px)`;
      }
    }
    // ¿Qué hay bajo el puntero? Primero un punto notable o un punto, luego la curva y(x) más cercana
    function buscar(X, Y) {
      if (!M) return null;
      const cerca = (x, y, r) => Math.hypot(M.px(x) - X, M.py(y) - Y) < r;
      const p = poi.find((q) => cerca(q.x, q.y, 12));
      if (p) return { ...p, color: null };
      let mejor = null;
      prog.entradas.forEach((e, i) => {
        const f = filas[i];
        if (f.oculta || e.tipo === 'error') return;
        if (e.puntos) for (const [x, y] of e.puntos) if (cerca(x, y, 12)) mejor = { x, y, que: '', color: color(f.color), fila: f.id, d: 0 };
        if (esYdeX(e) || e.tipo === 'region-y') {
          const x = M.ux(X), y = e.f(x);
          const d = Math.abs(M.py(y) - Y);
          if (Number.isFinite(y) && d < 22 && (!mejor || d < mejor.d)) mejor = { x, y, que: '', color: color(f.color), fila: f.id, d };
        }
        if (e.tipo === 'xdey' || e.tipo === 'region-x') {
          const y = M.uy(Y), x = e.g(y);
          const d = Math.abs(M.px(x) - X);
          if (Number.isFinite(x) && d < 22 && (!mejor || d < mejor.d)) mejor = { x, y, que: '', color: color(f.color), fila: f.id, d };
        }
      });
      return mejor;
    }

    /* --- Mover y hacer zoom --- */
    const ptrs = new Map();
    let arrastre = null, movido = false;
    const zoomEn = (factor, X = W / 2, Y = H / 2) => {
      const ux = M.ux(X), uy = M.uy(Y);
      const ancho = Math.min(1e7, Math.max(1e-6, vista.ancho * factor));
      const k = W / ancho;
      vista = { cx: ux - (X - W / 2) / k, cy: uy + (Y - H / 2) / k, ancho };
      interaccion();
    };
    function interaccion() {
      calidadBaja = true;
      clearTimeout(tCalidad);
      tCalidad = setTimeout(() => { calidadBaja = false; dibujarYa(); }, 140);
      dibujarYa();
      programarGuardar(1500);
    }
    canvas.addEventListener('pointerdown', (ev) => {
      canvas.setPointerCapture(ev.pointerId);
      ptrs.set(ev.pointerId, { x: ev.offsetX, y: ev.offsetY });
      movido = false;
      if (ptrs.size === 1) arrastre = { x: ev.offsetX, y: ev.offsetY, vista: { ...vista } };
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        arrastre = { pinza: Math.hypot(a.x - b.x, a.y - b.y), vista: { ...vista }, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      }
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!ptrs.has(ev.pointerId)) {
        if (ev.pointerType === 'mouse' && !traza?.fija) {
          const t = buscar(ev.offsetX, ev.offsetY);
          canvas.style.cursor = t ? 'crosshair' : 'grab';
          traza = t ? { ...t, fija: false } : null;
          pintarCapa();
        }
        return;
      }
      ptrs.set(ev.pointerId, { x: ev.offsetX, y: ev.offsetY });
      if (!arrastre) return;
      if (ptrs.size >= 2 && arrastre.pinza) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const v = arrastre.vista;
        const Mv = marco(v, W, H);
        const ux = Mv.ux(arrastre.mx), uy = Mv.uy(arrastre.my);
        const ancho = Math.min(1e7, Math.max(1e-6, v.ancho * (arrastre.pinza / Math.max(10, d))));
        const k = W / ancho;
        vista = { cx: ux - (mx - W / 2) / k, cy: uy + (my - H / 2) / k, ancho };
        movido = true;
        interaccion();
        return;
      }
      const dx = ev.offsetX - arrastre.x, dy = ev.offsetY - arrastre.y;
      if (!movido && Math.hypot(dx, dy) < 4) return;
      movido = true;
      canvas.style.cursor = 'grabbing';
      const k = W / arrastre.vista.ancho;
      vista = { ...arrastre.vista, cx: arrastre.vista.cx - dx / k, cy: arrastre.vista.cy + dy / k };
      if (traza && !traza.fija) traza = null;
      interaccion();
    });
    const soltar = (ev) => {
      if (!ptrs.has(ev.pointerId)) return;
      ptrs.delete(ev.pointerId);
      canvas.style.cursor = '';
      if (ptrs.size === 1) { const [p] = [...ptrs.values()]; arrastre = { x: p.x, y: p.y, vista: { ...vista } }; return; }
      if (ptrs.size) return;
      arrastre = null;
      if (!movido && ev.type === 'pointerup') {
        // Clic o toque: fija el punto bajo el dedo (o lo quita)
        const t = buscar(ev.offsetX, ev.offsetY);
        traza = t ? { ...t, fija: true } : null;
        if (t?.fila && t.fila !== activa) { activa = t.fila; dibujarYa(); }
        if (t) anuncio.textContent = `${t.que ? t.que + ': ' : ''}x ${G.fmt(t.x, 3)}, y ${G.fmt(t.y, 3)}`;
        pintarCapa();
      }
    };
    canvas.addEventListener('pointerup', soltar);
    canvas.addEventListener('pointercancel', soltar);
    canvas.addEventListener('pointerleave', () => { if (!ptrs.size && traza && !traza.fija) { traza = null; pintarCapa(); } });
    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const d = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
      zoomEn(Math.exp(Math.max(-0.5, Math.min(0.5, d * 0.0015))), ev.offsetX, ev.offsetY);
    }, { passive: false });
    canvas.addEventListener('dblclick', (ev) => zoomEn(0.5, ev.offsetX, ev.offsetY));
    canvas.addEventListener('keydown', (ev) => {
      const k = W / vista.ancho, paso = W * 0.1 / k;
      const mov = { ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, paso], ArrowDown: [0, -paso] }[ev.key];
      if (mov) { vista = { ...vista, cx: vista.cx + mov[0], cy: vista.cy + mov[1] }; interaccion(); ev.preventDefault(); return; }
      if (ev.key === '+' || ev.key === '=') { zoomEn(1 / 1.4); ev.preventDefault(); }
      else if (ev.key === '-' || ev.key === '_') { zoomEn(1.4); ev.preventDefault(); }
      else if (ev.key === '0') { inicio(); ev.preventDefault(); }
      else if (ev.key === 'f' || ev.key === 'F') { ajustar(); ev.preventDefault(); }
      else if (ev.key === 'Escape' && traza) { traza = null; pintarCapa(); }
      else return;
      ev.stopPropagation();
    });
    const inicio = () => { vista = { ...VISTA0 }; interaccion(); };
    function ajustar() {
      // Caja de lo que se ve: puntos y curvas cerradas enteros; y(x) en el ancho actual (sin los picos de las asíntotas)
      let xs = [], ys = [];
      const Mv = M || marco(vista, W, H);
      prog.entradas.forEach((e, i) => {
        if (filas[i].oculta || e.tipo === 'error') return;
        if (e.puntos) e.puntos.forEach(([x, y]) => { xs.push(x); ys.push(y); });
        if (esYdeX(e) || e.tipo === 'region-y') {
          for (let k = 0; k <= 200; k++) { const x = Mv.x0 + ((Mv.x1 - Mv.x0) * k) / 200, y = e.f(x); if (Number.isFinite(y)) { xs.push(x); ys.push(y); } }
        }
        if (e.tipo === 'parametrica' || e.tipo === 'polar') {
          const f = filas[i];
          const a = leerNum(f.rango?.[0], 0), b = leerNum(f.rango?.[1], 2 * Math.PI);
          for (let k = 0; k <= 300; k++) {
            const t = a + ((b - a) * k) / 300;
            const [x, y] = e.tipo === 'polar' ? (() => { const r = e.r(t); return [r * Math.cos(t), r * Math.sin(t)]; })() : e.p(t);
            if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); }
          }
        }
        if (e.tipo === 'implicita' || e.tipo === 'region') {
          const amplia = marco({ ...vista, ancho: vista.ancho * 3 }, W, H);
          for (const s of G.contorno(e.F, amplia.x0, amplia.x1, amplia.y0, amplia.y1, 120, 90)) for (const [x, y] of s) { xs.push(x); ys.push(y); }
        }
      });
      if (!xs.length) { inicio(); return; }
      const corta = (v) => { const s = [...v].sort((a, b) => a - b); const q = (p) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; return [q(0.02), q(0.98)]; };
      const [ax, bx] = xs.length > 20 ? corta(xs) : [Math.min(...xs), Math.max(...xs)];
      const [ay, by] = ys.length > 20 ? corta(ys) : [Math.min(...ys), Math.max(...ys)];
      const anchoX = Math.max(bx - ax, 1e-3), altoY = Math.max(by - ay, 1e-3);
      const ancho = Math.max(anchoX, (altoY * W) / H) * 1.25;
      vista = { cx: (ax + bx) / 2, cy: (ay + by) / 2, ancho: Math.max(ancho, 0.5) };
      interaccion();
    }
    root.querySelector('.gr-zoom').addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.zoom) zoomEn(b.dataset.zoom === '1' ? 1 / 1.5 : 1.5);
      else if ('ajustar' in b.dataset) ajustar();
      else if ('inicio' in b.dataset) inicio();
    });

    /* --- Escribir en la lista --- */
    lista.addEventListener('input', (ev) => {
      const fila = ev.target.closest('.gr-fila');
      if (!fila) return;
      const f = filas.find((x) => x.id === fila.dataset.id);
      if (ev.target.classList.contains('gr-input')) {
        f.texto = ev.target.value;
        actualizar();
        programarGuardar();
        return;
      }
      if (ev.target.type === 'range') {
        const e = prog.entradas[filas.indexOf(f)];
        const v = Number(ev.target.value);
        f.texto = `${e.nombre} = ${numTexto(v)}`;
        fila.querySelector('.gr-input').value = f.texto;
        prog.poner(e.nombre, v);
        actualizar({ soloValores: true });
        ultimosLatex.delete(f.id);
        pintarTex(fila, f, e);
        programarGuardar();
      }
    });
    lista.addEventListener('change', (ev) => {
      const fila = ev.target.closest('.gr-fila');
      if (!fila) return;
      const f = filas.find((x) => x.id === fila.dataset.id);
      const t = ev.target;
      if ('min' in t.dataset) f.min = leerNum(t.value, f.min);
      else if ('max' in t.dataset) f.max = leerNum(t.value, f.max);
      else if (t.dataset.rango) { f.rango = [...(f.rango || ['0', '2π'])]; f.rango[Number(t.dataset.rango)] = t.value.trim() || (t.dataset.rango === '0' ? '0' : '2π'); }
      else if (t.dataset.tabla) { f.tabla = { ...(f.tabla || {}), [t.dataset.tabla]: t.value.trim() }; fila.querySelector('.gr-extra').replaceChildren(); }
      else return;
      if (f.min !== undefined && f.max !== undefined && f.min > f.max) [f.min, f.max] = [f.max, f.min];
      actualizar();
      programarGuardar();
    });
    lista.addEventListener('focusin', (ev) => {
      const fila = ev.target.closest('.gr-fila');
      if (!fila || fila.dataset.id === activa) return;
      activa = fila.dataset.id;
      lista.querySelectorAll('.gr-fila').forEach((el) => el.classList.toggle('is-activa', el === fila));
      dibujarYa();
    });
    lista.addEventListener('focusout', (ev) => {
      if (ev.target.classList.contains('gr-input')) {
        const fila = ev.target.closest('.gr-fila');
        const i = filas.findIndex((x) => x.id === fila?.dataset.id);
        if (i >= 0 && prog.entradas[i]?.tipo === 'error') pintarExtra(fila, filas[i], prog.entradas[i], false);
      }
    });
    lista.addEventListener('keydown', (ev) => {
      if (!ev.target.classList.contains('gr-input')) return;
      ev.stopPropagation();  // escribir no dispara atajos de la página
      const fid = ev.target.closest('.gr-fila').dataset.id;
      const i = filas.findIndex((x) => x.id === fid);
      if (ev.key === 'Enter') { ev.preventDefault(); anadir('', fid); }
      else if (ev.key === 'Backspace' && !ev.target.value && filas.length > 1) { ev.preventDefault(); quitar(fid); }
      else if (ev.key === 'ArrowDown' && i < filas.length - 1) { ev.preventDefault(); enfocar(filas[i + 1].id); }
      else if (ev.key === 'ArrowUp' && i > 0) { ev.preventDefault(); enfocar(filas[i - 1].id); }
    });
    lista.addEventListener('click', (ev) => {
      const fila = ev.target.closest('.gr-fila');
      if (!fila) return;
      const f = filas.find((x) => x.id === fila.dataset.id);
      const b = ev.target.closest('button');
      if (!b) return;
      if ('color' in b.dataset) { f.oculta = !f.oculta; pintarLista(); programarGuardar(); return; }
      if ('filaMas' in b.dataset) { menuFila(b, f); return; }
      if ('play' in b.dataset) { animar(f); return; }
      if (b.dataset.desliz) { anadir(`${b.dataset.desliz} = 1`, f.id); return; }
      if ('deslizTodos' in b.dataset) {
        const e = prog.entradas[filas.indexOf(f)];
        let tras = f.id;
        for (const n of e.libres) { const nueva = { id: nuevoId(), texto: `${n} = 1`, color: colorLibre() }; filas.splice(filas.findIndex((x) => x.id === tras) + 1, 0, nueva); tras = nueva.id; }
        pintarLista(f.id);
        programarGuardar();
      }
    });
    lista.addEventListener('contextmenu', (ev) => {
      const b = ev.target.closest('[data-color]');
      if (!b) return;
      ev.preventDefault();
      estilo(b, filas.find((x) => x.id === b.closest('.gr-fila').dataset.id));
    });

    /* --- Animar un deslizador (ida y vuelta) --- */
    const animando = new Map();
    function animar(f) {
      if (animando.has(f.id)) { cancelAnimationFrame(animando.get(f.id).raf); animando.delete(f.id); pintarLista(); programarGuardar(); return; }
      const st = { raf: 0, dir: 1, t: performance.now() };
      animando.set(f.id, st);
      const paso = (ahora) => {
        if (!animando.has(f.id)) return;
        const i = filas.indexOf(f);
        const e = prog.entradas[i];
        if (!e || e.tipo !== 'param') { animando.delete(f.id); return; }
        const min = f.min ?? Math.min(-10, Math.floor(e.valor)), max = f.max ?? Math.max(10, Math.ceil(e.valor));
        const dt = Math.min(0.05, (ahora - st.t) / 1000);
        st.t = ahora;
        let v = e.valor + st.dir * (max - min) * dt / 4;  // 4 s de punta a punta
        if (v > max) { v = max; st.dir = -1; }
        if (v < min) { v = min; st.dir = 1; }
        f.texto = `${e.nombre} = ${numTexto(Math.round(v / (f.paso ?? 0.01)) * (f.paso ?? 0.01))}`;
        const fila = filaEl(f.id);
        if (fila) fila.querySelector('.gr-input').value = f.texto;
        prog.poner(e.nombre, v);
        actualizar({ soloValores: true });
        st.raf = requestAnimationFrame(paso);
      };
      pintarLista();
      st.raf = requestAnimationFrame(paso);
    }

    /* --- Color y trazo --- */
    let pop = null;
    function cerrarPop() { pop?.remove(); pop = null; document.removeEventListener('pointerdown', fueraPop, true); }
    const fueraPop = (ev) => { if (pop && !pop.contains(ev.target)) cerrarPop(); };
    function estilo(ancla, f) {
      cerrarPop();
      pop = document.createElement('div');
      pop.className = 'gr-pop';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Color y trazo');
      pop.innerHTML = `<div class="gr-pop-colores" role="radiogroup" aria-label="Color">${COLORES.map(([n, v]) => `<button type="button" role="radio" aria-checked="${f.color === n}" aria-label="${NOMBRE_COLOR[n]}" data-c="${n}" style="--c:var(${v})"></button>`).join('')}</div>
        <div class="segmented gr-pop-seg" role="radiogroup" aria-label="Grosor">${[[1.5, 'Fino'], [2.5, 'Normal'], [4, 'Grueso']].map(([g, t]) => `<button type="button" role="radio" aria-checked="${(f.grosor || 2.5) === g}" data-g="${g}">${t}</button>`).join('')}</div>
        <div class="segmented gr-pop-seg" role="radiogroup" aria-label="Línea">${[['', 'Continua'], ['discontinua', 'Discontinua'], ['puntos', 'Puntos']].map(([s, t]) => `<button type="button" role="radio" aria-checked="${(f.estilo || '') === s}" data-s="${s}">${t}</button>`).join('')}</div>`;
      document.body.append(pop);
      const r = ancla.getBoundingClientRect();
      pop.style.left = `${Math.min(r.left, innerWidth - pop.offsetWidth - 8)}px`;
      pop.style.top = `${Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8)}px`;
      pop.addEventListener('click', (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        if (b.dataset.c) f.color = b.dataset.c;
        if (b.dataset.g) f.grosor = Number(b.dataset.g) === 2.5 ? undefined : Number(b.dataset.g);
        if (b.dataset.s !== undefined) f.estilo = b.dataset.s || undefined;
        pop.querySelectorAll('[role=radio]').forEach((x) => {
          const on = x.dataset.c ? x.dataset.c === f.color : x.dataset.g ? Number(x.dataset.g) === (f.grosor || 2.5) : (x.dataset.s || '') === (f.estilo || '');
          x.setAttribute('aria-checked', String(on));
        });
        const el = filaEl(f.id);
        el?.style.setProperty('--c', `var(${(COLORES.find(([n]) => n === f.color) || COLORES[0])[1]})`);
        dibujarYa();
        programarGuardar();
      });
      pop.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); cerrarPop(); ancla.focus(); } });
      setTimeout(() => document.addEventListener('pointerdown', fueraPop, true));
      pop.querySelector('[aria-checked=true]')?.focus();
    }
    function menuFila(boton, f) {
      const e = prog.entradas[filas.indexOf(f)];
      const items = [
        { label: f.oculta ? 'Mostrar' : 'Ocultar', icon: f.oculta ? 'eye' : 'eye-off', onClick: () => { f.oculta = !f.oculta; pintarLista(); programarGuardar(); } },
        { label: 'Color y trazo…', icon: 'palette', onClick: () => estilo(filaEl(f.id)?.querySelector('[data-color]') || boton, f) },
      ];
      if (esYdeX(e)) items.push({ label: f.tabla ? 'Quitar la tabla de valores' : 'Tabla de valores', icon: 'table', onClick: () => { f.tabla = f.tabla ? undefined : { desde: '-2', paso: '1' }; filaEl(f.id).querySelector('.gr-extra').replaceChildren(); actualizar(); programarGuardar(); } });
      if (e?.tipo === 'puntos') items.push({ label: f.unir ? 'No unir los puntos' : 'Unir los puntos', icon: 'spline', onClick: () => { f.unir = !f.unir || undefined; dibujarYa(); programarGuardar(); } });
      if (e?.tipo === 'param' && e.literal) items.push({ label: 'Paso del deslizador…', icon: 'sliders-horizontal', onClick: async () => {
        const v = await uiPrompt('Paso del deslizador', { value: numTexto(f.paso ?? 0.1), confirmLabel: 'Guardar' });
        const n = leerNum(v, null);
        if (n && n > 0) { f.paso = n; filaEl(f.id).querySelector('.gr-extra').replaceChildren(); actualizar(); programarGuardar(); }
      } });
      items.push(
        { label: 'Duplicar', icon: 'copy', onClick: () => anadir(f.texto, f.id, { ...f, id: undefined, color: colorLibre() }) },
        { separator: true },
        { label: 'Quitar', icon: 'trash-2', danger: true, onClick: () => quitar(f.id) },
      );
      openMenu(boton, items);
    }

    /* --- Cabecera, ejemplos y exportar --- */
    root.querySelector('[data-volver]')?.addEventListener('click', () => volver());
    root.querySelector('[data-nueva]').addEventListener('click', () => {
      const ult = filas[filas.length - 1];
      if (ult && !ult.texto.trim()) enfocar(ult.id); else anadir();
    });
    const ejemplos = $('#grEjemplos'), btnEj = root.querySelector('[data-ejemplos]');
    btnEj.addEventListener('click', () => { ejemplos.hidden = !ejemplos.hidden; btnEj.setAttribute('aria-expanded', String(!ejemplos.hidden)); });
    ejemplos.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-ejemplo]');
      if (!b) return;
      const t = b.dataset.ejemplo;
      const vacia = filas.find((f) => !f.texto.trim());
      if (vacia) { vacia.texto = t; pintarLista(vacia.id); programarGuardar(); } else anadir(t);
      // «y = f'(x)» necesita a f: si no está, va con ella
      if (/f'\(x\)/.test(t) && !filas.some((f) => /^\s*f\s*\(x\)\s*=/.test(f.texto))) anadir('f(x) = x^3 - 3x', null);
    });
    nombreEl.addEventListener('click', async () => {
      const n = await uiPrompt('Nombre de la gráfica', { value: nombre, confirmLabel: 'Guardar' });
      if (n && n.trim() && n.trim() !== nombre) { await api(`/api/graficas/${id}`, { method: 'PUT', body: { nombre: n.trim() } }); ponNombre(n.trim()); }
    });
    const descargar = (blob, ext) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${(nombre || 'grafica').replace(/[\\/:*?"<>|]+/g, '-')}.${ext}`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    root.querySelector('[data-mas]').addEventListener('click', (ev) => openMenu(ev.currentTarget, [
      { label: 'Descargar imagen (PNG)', icon: 'image', onClick: () => {
        const c = document.createElement('canvas');
        const s = 2;
        c.width = W * s;
        c.height = H * s;
        const x = c.getContext('2d');
        x.setTransform(s, 0, 0, s, 0, 0);
        dibujar(x, prog, filas, vista, W, H, { fondo: tokenCss('--bg-elev') || '#fff' });
        c.toBlob((b) => b && descargar(b, 'png'), 'image/png');
      } },
      { label: 'Descargar vector (SVG)', icon: 'file-image', onClick: () => {
        const x = ctxSvg(Math.round(W), Math.round(H));
        dibujar(x, prog, filas, vista, W, H, { fondo: tokenCss('--bg-elev') || '#fff' });
        descargar(new Blob([x.svg()], { type: 'image/svg+xml' }), 'svg');
      } },
      { label: 'Copiar las líneas', icon: 'copy', onClick: async () => {
        try { await navigator.clipboard.writeText(filas.map((f) => f.texto).filter((t) => t.trim()).join('\n')); toast('Líneas copiadas'); } catch { toast('No se pudo copiar', { type: 'error' }); }
      } },
      { label: 'Pegar líneas…', icon: 'clipboard-paste', onClick: async () => {
        const t = await uiPrompt('Pega una línea por renglón', { value: '', confirmLabel: 'Añadir', multiline: true });
        if (!t) return;
        const nuevas = t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (!nuevas.length) return;
        filas = filas.filter((f) => f.texto.trim());
        for (const s of nuevas) filas.push({ id: nuevoId(), texto: s, color: colorLibre() });
        pintarLista();
        programarGuardar();
      } },
      { separator: true },
      { label: 'Volver al origen', icon: 'house', onClick: inicio },
      { label: 'Ajustar a lo dibujado', icon: 'scan', onClick: ajustar },
    ]));

    // Teclas de la página (fuera de un campo): N = línea nueva, / = ir a la lista
    const teclas = (ev) => {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.target.closest('input, textarea, select, [contenteditable], .modal, .menu')) return;
      if (ev.key === 'n' || ev.key === 'N') { ev.preventDefault(); root.querySelector('[data-nueva]').click(); }
      else if (ev.key === '/') { ev.preventDefault(); enfocar(activa || filas[0].id); }
    };
    document.addEventListener('keydown', teclas);

    const ro = new ResizeObserver(medir);
    ro.observe(canvas.parentElement);
    // Cambio de tema: los colores salen de las variables CSS
    const mo = new MutationObserver(() => dibujarYa());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });

    pintarLista();
    medir();
    if (filas.length === 1 && !filas[0].texto) enfocar(filas[0].id);

    return {
      id,
      get nombre() { return nombre; },
      guardarYa,
      destruir() {
        alSalir();
        clearTimeout(tGuardar);
        for (const st of animando.values()) cancelAnimationFrame(st.raf);
        animando.clear();
        cerrarPop();
        ro.disconnect();
        mo.disconnect();
        document.removeEventListener('keydown', teclas);
        window.removeEventListener('pagehide', alSalir);
      },
    };
  }

  /* ---------- Lista de gráficas ---------- */
  function miniatura(canvas, g) {
    const W = canvas.clientWidth || 260, H = canvas.clientHeight || 130;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const filas = (g.expr || []).map((e, i) => ({ id: String(i), ...e }));
    const prog = G.programa(filas.map((f) => f.texto || ''));
    const v = g.vista || VISTA0;
    dibujar(ctx, prog, filas, { ...VISTA0, ...v, ancho: (v.ancho || 20) * 1.1 }, W, H, { calidad: 0.5, etiquetas: false });
  }

  async function lista(caja, { alAbrir }) {
    caja.innerHTML = `<div class="grl"><div class="grl-cab">
        <p class="small muted">Funciones, curvas y regiones que se dibujan mientras escribes.</p>
        <button type="button" class="btn btn-primary btn-sm" data-nueva-grafica aria-keyshortcuts="N">${icon('plus', 'icon-sm')}Nueva gráfica</button>
      </div><div class="grl-cuerpo">${skeletonRows(3)}</div></div>`;
    const cuerpo = caja.querySelector('.grl-cuerpo');
    const recargar = () => lista(caja, { alAbrir });
    caja.querySelector('[data-nueva-grafica]').addEventListener('click', async () => {
      const usadas = new Set(graficas?.map((g) => g.nombre) || []);
      let n = 1;
      while (usadas.has(n === 1 ? 'Gráfica sin título' : `Gráfica sin título ${n}`)) n++;
      try {
        const r = await api('/api/graficas', { method: 'POST', body: { nombre: n === 1 ? 'Gráfica sin título' : `Gráfica sin título ${n}`, datos: { expr: [{ id: nuevoId(), texto: '', color: 'azul' }], vista: VISTA0 } } });
        alAbrir(r.id);
      } catch { /* el toast ya lo dice */ }
    });
    let graficas;
    try { graficas = (await api('/api/graficas')).graficas; } catch { cuerpo.innerHTML = emptyState({ iconName: 'chart-spline', title: 'No se pudieron cargar las gráficas' }); return; }
    if (!graficas.length) {
      cuerpo.innerHTML = emptyState({ iconName: 'chart-spline', title: 'Sin gráficas todavía', text: 'Crea una y escribe y = x², sen x o x² + y² = 9: se dibuja al momento.' });
      return;
    }
    cuerpo.innerHTML = `<ul class="grl-cards">${graficas.map((g) => `<li class="grl-card" data-grafica="${g.id}">
      <a class="grl-link" href="/herramientas/graficas/${g.id}" data-abrir="${g.id}">
        <canvas class="grl-mini" aria-hidden="true"></canvas>
        <span class="grl-info"><span class="grl-nombre">${esc(g.nombre)}</span>
          <span class="grl-meta small muted">${(g.expr || []).filter((e) => e.texto).slice(0, 2).map((e) => `<code>${esc(e.texto.slice(0, 28))}</code>`).join('<span aria-hidden="true">·</span>') || 'Vacía'}</span></span>
      </a>
      <button type="button" class="btn btn-ghost btn-icon btn-sm grl-mas" data-menu="${g.id}" aria-label="Opciones de ${esc(g.nombre)}" aria-haspopup="menu">${icon('ellipsis')}</button>
    </li>`).join('')}</ul>`;
    cuerpo.querySelectorAll('.grl-card').forEach((li) => {
      const g = graficas.find((x) => x.id === Number(li.dataset.grafica));
      try { miniatura(li.querySelector('canvas'), g); } catch { /* una miniatura rota no tumba la lista */ }
    });
    window.Mov?.stagger?.(cuerpo.querySelectorAll('.grl-card'));
    cuerpo.addEventListener('click', (e) => {
      const a = e.target.closest('[data-abrir]');
      if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); alAbrir(Number(a.dataset.abrir)); return; }
      const m = e.target.closest('[data-menu]');
      if (!m) return;
      const g = graficas.find((x) => x.id === Number(m.dataset.menu));
      openMenu(m, [
        { label: 'Renombrar', icon: 'pencil', onClick: async () => {
          const n = await uiPrompt('Nombre de la gráfica', { value: g.nombre, confirmLabel: 'Guardar' });
          if (n && n.trim() && n.trim() !== g.nombre) { await api(`/api/graficas/${g.id}`, { method: 'PUT', body: { nombre: n.trim() } }); recargar(); }
        } },
        { label: 'Duplicar', icon: 'copy', onClick: async () => { await api(`/api/graficas/${g.id}/duplicar`, { method: 'POST' }); toast('Gráfica duplicada'); recargar(); } },
        { separator: true },
        { label: 'Borrar', icon: 'trash-2', danger: true, onClick: async () => {
          const r = await api(`/api/graficas/${g.id}`, { method: 'DELETE' });
          undoToast(`«${g.nombre}» a la papelera`, r, recargar);
          recargar();
        } },
      ]);
    });
  }

  /* ---------- Herramientas → Gráficas ---------- */
  if (window.Herramientas) {
    let actual = null;
    const teclaN = (ev) => {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || actual) return;
      if (ev.target.closest('input, textarea, select, [contenteditable], .modal, .menu')) return;
      if (ev.key === 'n' || ev.key === 'N') { const b = document.querySelector('[data-nueva-grafica]'); if (b) { ev.preventDefault(); b.click(); } }
    };
    document.addEventListener('keydown', teclaN);
    Herramientas.registrar('graficas', {
      async montar(root, { elemento }) {
        await actual?.guardarYa?.();
        actual?.destruir();
        actual = null;
        Herramientas.acciones();
        if (elemento) {
          document.body.classList.add('grafica-abierta');
          actual = await abrir(root, elemento, {
            volver: () => Herramientas.ir('/herramientas/graficas'),
            cambiarTitulo: (n) => Herramientas.titulo(n),
          });
          return;
        }
        document.body.classList.remove('grafica-abierta');
        Herramientas.titulo('Gráficas');
        lista(root, { alAbrir: (gid) => Herramientas.ir(`/herramientas/graficas/${gid}`) });
      },
    });
  }

  window.Grafica = { abrir, lista, dibujar, ctxSvg, marco, COLORES };
})();
