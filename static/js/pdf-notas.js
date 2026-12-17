/* =====================================================================
   pdf-notas.js — anotar en el lector de PDF de Universidad (window.PdfNotas): resaltar/subrayar, lápiz, texto y goma.
   Lo usa pdf-visor.js (solo con PDFs de Universidad; las facturas no se anotan).

   Cada página lleva encima un <svg class="pdf-ink"> con viewBox en puntos del PDF: lo dibujado se escala solo con el
   zoom y no hay que repintarlo. Lo anotado se guarda aparte (app/uni_anotaciones.py, el PDF es de solo lectura) y por
   página: PUT /api/uni/archivos/{id}/anotaciones {pagina, items}, ~0,7 s después del último cambio y al cerrar.

   Herramientas (barra «Anotar»): Leer (V), Lápiz (L), Resaltar (H: casi horizontal o con Mayús = subrayado recto),
   Texto (T: clic donde escribir o sobre un texto para cambiarlo; Ctrl+Intro o salir del campo lo guarda) y Goma (E:
   borra lo que toca). Ctrl+Z / Ctrl+Mayús+Z. Esc con una herramienta vuelve a Leer; otra vez, cierra el lector.
   Con un lápiz digital, el dedo desplaza y el lápiz escribe; sin él, el dedo escribe.
   ===================================================================== */
(function () {
  'use strict';

  const PREF = 'pdf.anotar';
  const PALETAS = {
    lapiz: [['#1f2937', 'Negro'], ['#2563eb', 'Azul'], ['#dc2626', 'Rojo'], ['#16a34a', 'Verde'], ['#f8fafc', 'Blanco (para fondos oscuros)']],
    resalte: [['#fde047', 'Amarillo'], ['#86efac', 'Verde'], ['#f9a8d4', 'Rosa'], ['#93c5fd', 'Azul']],
  };
  PALETAS.texto = PALETAS.lapiz;
  const HERRAMIENTAS = [
    ['leer', 'Leer', 'mouse-pointer-2', 'V'], ['lapiz', 'Lápiz', 'pencil', 'L'], ['resalte', 'Resaltar o subrayar', 'highlighter', 'H'],
    ['texto', 'Texto', 'type', 'T'], ['goma', 'Goma', 'eraser', 'E'],
  ];
  const ANCHO = { lapiz: 1.4, resalte: 11 };  // puntos del PDF
  const TEXTO_PT = 11;
  const GUARDAR_MS = 700;
  const r1 = (n) => Math.round(n * 10) / 10;
  const escTxt = (s) => escapeHtml(String(s ?? ''));

  /* ---------- Geometría (en puntos del PDF) ---------- */
  function trazoD(p) {
    if (p.length === 1) return `M${p[0][0]} ${p[0][1]}l0.01 0`;
    if (p.length === 2) return `M${p[0][0]} ${p[0][1]}L${p[1][0]} ${p[1][1]}`;
    let d = `M${p[0][0]} ${p[0][1]}`;
    for (let i = 1; i < p.length - 1; i++) {  // curvas por los puntos medios: suave sin pasar de largo
      const mx = r1((p[i][0] + p[i + 1][0]) / 2), my = r1((p[i][1] + p[i + 1][1]) / 2);
      d += `Q${p[i][0]} ${p[i][1]} ${mx} ${my}`;
    }
    const z = p[p.length - 1];
    return `${d}L${z[0]} ${z[1]}`;
  }
  // Ramer–Douglas–Peucker: menos puntos con la misma forma (lo que se guarda pesa menos)
  function simplificar(p, tol) {
    if (p.length < 3) return p;
    const dist = (q, a, b) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
      if (!l) return Math.hypot(q[0] - a[0], q[1] - a[1]);
      const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l));
      return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy);
    };
    const keep = new Uint8Array(p.length);
    keep[0] = keep[p.length - 1] = 1;
    const pila = [[0, p.length - 1]];
    while (pila.length) {
      const [i, j] = pila.pop();
      let max = 0, k = -1;
      for (let m = i + 1; m < j; m++) { const dd = dist(p[m], p[i], p[j]); if (dd > max) { max = dd; k = m; } }
      if (k >= 0 && max > tol) { keep[k] = 1; pila.push([i, k], [k, j]); }
    }
    return p.filter((_, i) => keep[i]);
  }
  function segDist(q, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l)) : 0;
    return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy);
  }
  const lineas = (v) => String(v).split('\n');
  const claro = (hex) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 180; };
  function cajaTexto(a) {
    const ls = lineas(a.v);
    return { x: a.x, y: a.y, w: Math.max(...ls.map((l) => l.length), 1) * a.s * 0.56, h: ls.length * a.s * 1.25 };
  }
  // ¿Qué anotación hay en q? (la de más arriba primero)
  function tocada(items, q, tol) {
    for (let i = items.length - 1; i >= 0; i--) {
      const a = items[i];
      if (a.t === 'texto') {
        const c = cajaTexto(a);
        if (q[0] >= c.x - tol && q[0] <= c.x + c.w + tol && q[1] >= c.y - tol && q[1] <= c.y + c.h + tol) return i;
      } else {
        const t = tol + a.w / 2;
        if (a.p.length === 1 && Math.hypot(q[0] - a.p[0][0], q[1] - a.p[0][1]) <= t) return i;
        for (let k = 1; k < a.p.length; k++) if (segDist(q, a.p[k - 1], a.p[k]) <= t) return i;
      }
    }
    return -1;
  }

  function svgDe(a, i) {
    if (a.t === 'texto') {
      const ls = lineas(a.v);
      return `<text data-i="${i}" x="${a.x}" y="${a.y}" font-size="${a.s}" fill="${a.c}" dominant-baseline="hanging">${ls.map((l, k) => `<tspan x="${a.x}" ${k ? `dy="${a.s * 1.25}"` : ''}>${escTxt(l) || '\u00a0'}</tspan>`).join('')}</text>`;
    }
    return `<path data-i="${i}" class="${a.t === 'resalte' ? 'pdf-ink-rs' : 'pdf-ink-tr'}" d="${trazoD(a.p)}" stroke="${a.c}" stroke-width="${a.w}"/>`;
  }

  function montar({ dlg, id, paginas, anunciar = () => {} }) {
    const prefs = () => ({ lapiz: PALETAS.lapiz[0][0], resalte: PALETAS.resalte[0][0], texto: PALETAS.texto[2][0], ...(Prefs.get(PREF) || {}) });
    let herramienta = 'leer', lapizVisto = false, cargado = false, cerrado = false;
    const datos = new Map();      // página → anotaciones
    const sucias = new Set();     // páginas por guardar
    const atras = [], adelante = [];
    let tGuardar = 0, editor = null;

    /* ---------- Barra ---------- */
    const barra = document.createElement('div');
    barra.className = 'pdf-tools';
    barra.setAttribute('role', 'toolbar');
    barra.setAttribute('aria-label', 'Anotar');
    barra.innerHTML = `
      <div class="segmented pdf-tool-seg" role="group" aria-label="Herramienta">${HERRAMIENTAS.map(([k, l, ic, t]) => `<button type="button" data-tool="${k}" aria-pressed="${k === 'leer'}" aria-label="${l}" title="${l} (${t})" aria-keyshortcuts="${t}">${icon(ic, 'icon-sm')}</button>`).join('')}</div>
      <div class="pdf-colors" role="group" aria-label="Color" data-colors hidden></div>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-undo disabled aria-label="Deshacer" title="Deshacer (Ctrl + Z)" aria-keyshortcuts="Control+Z">${icon('undo-2', 'icon-sm')}</button>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-redo disabled aria-label="Rehacer" title="Rehacer (Ctrl + Mayús + Z)" aria-keyshortcuts="Control+Shift+Z">${icon('redo-2', 'icon-sm')}</button>`;
    dlg.querySelector('.pdf-zoom').before(barra);
    const $b = (s) => barra.querySelector(s);

    function pintarBarra() {
      barra.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === herramienta)));
      const pal = PALETAS[herramienta], cols = $b('[data-colors]');
      cols.hidden = !pal;
      if (pal) {
        const cur = prefs()[herramienta];
        cols.innerHTML = pal.map(([c, n]) => `<button type="button" class="pdf-color" data-color="${c}" aria-pressed="${c === cur}" aria-label="${n}" title="${n}"><span style="background:${c}"></span></button>`).join('');
      }
      $b('[data-undo]').disabled = !atras.length;
      $b('[data-redo]').disabled = !adelante.length;
      dlg.classList.toggle('is-anotando', herramienta !== 'leer');
      dlg.dataset.herramienta = herramienta;
      paginas().forEach((p) => p.ink && ponerTactil(p.ink));
    }
    function usar(h) {
      if (h === herramienta) return;
      cerrarEditor(true);
      herramienta = h;
      pintarBarra();
      anunciar(h === 'leer' ? 'Leer' : `${HERRAMIENTAS.find(([k]) => k === h)[1]}: ${h === 'texto' ? 'pulsa donde quieras escribir' : 'dibuja sobre la página'}`);
    }
    barra.addEventListener('click', (e) => {
      const t = e.target.closest('[data-tool]');
      if (t) { usar(t.dataset.tool); return; }
      const c = e.target.closest('[data-color]');
      if (c) { Prefs.set(PREF, { ...prefs(), [herramienta]: c.dataset.color }); pintarBarra(); return; }
      if (e.target.closest('[data-undo]')) deshacer();
      if (e.target.closest('[data-redo]')) rehacer();
    });

    /* ---------- Capas de las páginas ---------- */
    // El dedo: con lápiz digital desplaza (touch-action normal); sin él, en una herramienta, dibuja
    function ponerTactil(svg) { svg.style.touchAction = herramienta !== 'leer' && !lapizVisto ? 'none' : ''; }
    function capa(p) {
      if (p.ink?.isConnected) return p.ink;
      p.el.querySelector('.pdf-ink')?.remove();
      p.el.insertAdjacentHTML('afterbegin', `<svg class="pdf-ink" viewBox="0 0 ${p.w} ${p.h}" preserveAspectRatio="none" aria-hidden="true"></svg>`);
      p.ink = p.el.firstElementChild;
      ponerTactil(p.ink);
      return p.ink;
    }
    function pintar(p) {
      const items = datos.get(p.n) || [];
      if (!items.length && !p.ink) return;
      capa(p).innerHTML = items.map(svgDe).join('');
    }
    function preparar() { paginas().forEach((p) => { capa(p); pintar(p); }); }
    function medida(p) { capa(p).setAttribute('viewBox', `0 0 ${p.w} ${p.h}`); }

    /* ---------- Cambios, deshacer y guardado ---------- */
    function cambiar(n, nuevos, { historial = true } = {}) {
      const antes = datos.get(n) || [];
      if (historial) { atras.push({ n, antes, despues: nuevos }); if (atras.length > 200) atras.shift(); adelante.length = 0; }
      if (nuevos.length) datos.set(n, nuevos); else datos.delete(n);
      const p = paginas()[n - 1];
      if (p) pintar(p);
      sucias.add(n);
      clearTimeout(tGuardar);
      tGuardar = setTimeout(guardar, GUARDAR_MS);
      pintarBarra();
    }
    function deshacer() {
      const h = atras.pop();
      if (!h) return;
      adelante.push(h);
      cambiar(h.n, h.antes, { historial: false });
      irA(h.n);
      anunciar('Deshecho');
    }
    function rehacer() {
      const h = adelante.pop();
      if (!h) return;
      atras.push(h);
      cambiar(h.n, h.despues, { historial: false });
      irA(h.n);
      anunciar('Rehecho');
    }
    function irA(n) {  // lo deshecho, a la vista si no lo está
      const p = paginas()[n - 1], sc = dlg.querySelector('[data-scroll]');
      if (!p || !sc) return;
      const r = p.el.getBoundingClientRect(), v = sc.getBoundingClientRect();
      if (r.bottom < v.top || r.top > v.bottom) sc.scrollTop += r.top - v.top - 8;
    }
    let avisado = false;
    async function guardar(keepalive = false) {
      clearTimeout(tGuardar);
      const lista = [...sucias];
      sucias.clear();
      for (const n of lista) {
        try {
          const r = await fetch(`/api/uni/archivos/${id}/anotaciones`, {
            method: 'PUT', keepalive, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pagina: n, items: datos.get(n) || [] }),
          });
          if (!r.ok) throw new Error(String(r.status));
          avisado = false;
        } catch {
          sucias.add(n);  // se reintenta sola; si el lector se cierra, el último intento va con keepalive
          if (!avisado && !keepalive) { avisado = true; toast('No se pudo guardar lo anotado: se vuelve a intentar', { type: 'error' }); }
          if (!cerrado) tGuardar = setTimeout(guardar, 5000);
        }
      }
    }

    /* ---------- Dibujar, borrar y escribir ---------- */
    const pagDe = (el) => paginas()[Number(el.closest('.pdf-page-box')?.dataset.n) - 1];
    function punto(p, e) {
      const r = p.ink.getBoundingClientRect();
      return [r1(((e.clientX - r.left) / r.width) * p.w), r1(((e.clientY - r.top) / r.height) * p.h)];
    }
    const tolerancia = (p) => 6 * (p.w / p.ink.getBoundingClientRect().width);  // ~6 px de pantalla, en puntos

    dlg.addEventListener('pointerdown', (e) => {
      if (herramienta === 'leer' || e.button > 0 || !cargado) return;
      const svg = e.target.closest?.('.pdf-ink');
      if (!svg || e.target.closest('.pdf-text-edit')) return;
      if (e.pointerType === 'pen' && !lapizVisto) { lapizVisto = true; pintarBarra(); }
      if (e.pointerType === 'touch' && lapizVisto) return;  // con lápiz digital, el dedo desplaza
      const p = pagDe(svg);
      if (!p) return;
      e.preventDefault();
      if (herramienta === 'texto') { textoEn(p, punto(p, e)); return; }
      if (herramienta === 'goma') { borrarCon(p, e); return; }
      trazar(p, e);
    });

    function trazar(p, e) {
      const tipo = herramienta, color = prefs()[tipo], w = ANCHO[tipo];
      const pts = [punto(p, e)];
      const vivo = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      vivo.setAttribute('class', tipo === 'resalte' ? 'pdf-ink-rs' : 'pdf-ink-tr');
      vivo.setAttribute('stroke', color);
      vivo.setAttribute('stroke-width', w);
      vivo.setAttribute('d', trazoD(pts));
      p.ink.appendChild(vivo);
      p.ink.setPointerCapture?.(e.pointerId);
      const min = 0.6 * (p.w / p.ink.getBoundingClientRect().width);
      const mover = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        for (const c of ev.getCoalescedEvents?.() || [ev]) {  // escribir deprisa no pierde puntos
          const q = punto(p, c), z = pts[pts.length - 1];
          if (Math.hypot(q[0] - z[0], q[1] - z[1]) >= min) pts.push(q);
        }
        vivo.setAttribute('d', trazoD(pts));
      };
      const fin = (ok) => {
        dlg.removeEventListener('pointermove', mover);
        dlg.removeEventListener('pointerup', alSoltar);
        dlg.removeEventListener('pointercancel', alCancelar);
        dlg.removeEventListener('keydown', alEsc, true);
        vivo.remove();
        if (!ok) return;
        let p2 = simplificar(pts, tipo === 'resalte' ? 0.8 : 0.3);
        if (tipo === 'resalte') {  // casi horizontal (o con Mayús): un subrayado recto
          const xs = p2.map((q) => q[0]), ys = p2.map((q) => q[1]);
          const dx = Math.max(...xs) - Math.min(...xs), dy = Math.max(...ys) - Math.min(...ys);
          if (shift || (dx > 6 && dy < Math.max(6, dx * 0.18))) {
            const y = r1([...ys].sort((a, b) => a - b)[ys.length >> 1]);
            p2 = [[r1(Math.min(...xs)), y], [r1(Math.max(...xs)), y]];
          }
        }
        cambiar(p.n, [...(datos.get(p.n) || []), { t: tipo === 'resalte' ? 'resalte' : 'trazo', c: color, w, p: p2 }]);
      };
      let shift = e.shiftKey;
      const alSoltar = (ev) => { if (ev.pointerId === e.pointerId) { shift = shift || ev.shiftKey; fin(true); } };
      const alCancelar = (ev) => { if (ev.pointerId === e.pointerId) fin(false); };
      const alEsc = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); fin(false); } };
      dlg.addEventListener('pointermove', mover);
      dlg.addEventListener('pointerup', alSoltar);
      dlg.addEventListener('pointercancel', alCancelar);
      dlg.addEventListener('keydown', alEsc, true);
    }

    function borrarCon(p, e) {
      const antes = datos.get(p.n) || [];
      let items = antes;
      const tocar = (ev) => {
        const i = tocada(items, punto(p, ev), tolerancia(p));
        if (i < 0) return;
        items = items.filter((_, k) => k !== i);
        datos.set(p.n, items);
        pintar(p);
      };
      tocar(e);
      const mover = (ev) => { if (ev.pointerId === e.pointerId) (ev.getCoalescedEvents?.() || [ev]).forEach(tocar); };
      const fin = () => {
        dlg.removeEventListener('pointermove', mover);
        dlg.removeEventListener('pointerup', fin);
        dlg.removeEventListener('pointercancel', fin);
        if (items === antes) return;
        datos.set(p.n, antes);
        cambiar(p.n, items);  // una sola entrada de deshacer por pasada
        anunciar('Borrado');
      };
      p.ink.setPointerCapture?.(e.pointerId);
      dlg.addEventListener('pointermove', mover);
      dlg.addEventListener('pointerup', fin);
      dlg.addEventListener('pointercancel', fin);
    }

    // Texto: un campo sobre la página donde se pulsó (o sobre el texto que se cambia)
    function textoEn(p, q) {
      cerrarEditor(true);
      const items = datos.get(p.n) || [];
      const i = items.findIndex((x) => x.t === 'texto' && tocada([x], q, tolerancia(p)) === 0);
      const prev = i >= 0 ? items[i] : null;
      const a = prev || { t: 'texto', c: prefs().texto, x: q[0], y: r1(q[1] - TEXTO_PT * 0.6), s: TEXTO_PT, v: '' };
      const escala = p.ink.getBoundingClientRect().width / p.w;
      const ta = document.createElement('textarea');
      ta.className = 'pdf-text-edit';
      ta.setAttribute('aria-label', prev ? 'Cambiar el texto' : 'Texto sobre la página');
      ta.rows = Math.max(1, lineas(a.v).length);
      ta.value = a.v;
      Object.assign(ta.style, { left: `${(a.x / p.w) * 100}%`, top: `${(a.y / p.h) * 100}%`, fontSize: `${a.s * escala}px`, color: a.c });
      if (claro(a.c)) ta.classList.add('is-claro');  // tinta clara: el campo, oscuro, para verla
      p.el.appendChild(ta);
      if (prev) pintarSin(p, i);
      const crecer = () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; ta.style.width = `${Math.max(8, ...lineas(ta.value).map((l) => l.length + 2))}ch`; };
      crecer();
      ta.addEventListener('input', crecer);
      ta.addEventListener('keydown', (ev) => {
        ev.stopPropagation();  // las letras son texto, no atajos del lector
        if (ev.key === 'Escape') { ev.preventDefault(); cerrarEditor(false); }
        else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); cerrarEditor(true); }
      });
      ta.addEventListener('blur', () => setTimeout(() => { if (editor?.ta === ta) cerrarEditor(true); }, 0));
      editor = { ta, p, i, a };
      requestAnimationFrame(() => ta.focus());
    }
    function pintarSin(p, i) {  // mientras se cambia, el texto viejo no se ve debajo del campo
      capa(p).querySelector(`[data-i="${i}"]`)?.setAttribute('visibility', 'hidden');
    }
    function cerrarEditor(guardarlo) {
      if (!editor) return;
      const { ta, p, i, a } = editor;
      editor = null;
      const v = ta.value.replace(/\s+$/, '');
      ta.remove();
      const items = datos.get(p.n) || [];
      if (guardarlo && v !== a.v) {
        const nuevo = { ...a, v };
        const lista = i >= 0 ? items.map((x, k) => (k === i ? nuevo : x)).filter((x) => x.t !== 'texto' || x.v) : v ? [...items, nuevo] : items;
        if (lista !== items) cambiar(p.n, lista);
      } else pintar(p);
      dlg.querySelector('[data-scroll]')?.focus({ preventScroll: true });
    }

    /* ---------- Teclado (lo llama pdf-visor.js antes que sus atajos) ---------- */
    function tecla(e) {
      if (e.target.closest?.('input, textarea, select, [contenteditable]')) return false;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); deshacer(); return true; }
        if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); rehacer(); return true; }
        return false;
      }
      if (e.altKey || e.shiftKey) return false;
      const h = { v: 'leer', l: 'lapiz', h: 'resalte', t: 'texto', e: 'goma' }[k];
      if (h) { e.preventDefault(); usar(h); return true; }
      if (e.key === 'Escape' && herramienta !== 'leer') { e.preventDefault(); usar('leer'); return true; }
      return false;
    }

    function cerrar() {
      cerrado = true;
      cerrarEditor(true);
      if (sucias.size) guardar(true);
    }

    /* ---------- Carga ---------- */
    fetch(`/api/uni/archivos/${id}/anotaciones`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        Object.entries(d.paginas || {}).forEach(([n, items]) => { if (Array.isArray(items) && items.length) datos.set(Number(n), items); });
        cargado = true;
        paginas().forEach(pintar);
        if (d.total) anunciar(`${d.total} ${d.total === 1 ? 'anotación' : 'anotaciones'}`);
      })
      .catch(() => {
        barra.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        barra.title = 'No se pudieron cargar las anotaciones: no se puede anotar ahora';
      });
    pintarBarra();

    return { preparar, medida, tecla, cerrar };
  }

  window.PdfNotas = { montar };
})();
