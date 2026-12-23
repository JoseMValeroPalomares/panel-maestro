/* ==========================================================================
   wiki-autocompletar.js — sugerencias de notas al escribir [[ en el editor (window.WikiAuto)

   Al escribir «[[do» sale una lista junto al cursor con las notas que empiezan así (luego las que tienen una palabra que
   empieza así y, con tres letras o más, las que lo contienen). Intro o Tab la pone y cierra el «]]»; flechas para elegir, Esc para seguir
   escribiendo. Se conserva cómo lo escribes: en minúscula si empezaste en minúscula, y si lo escrito ya es otra forma del
   título («neurotransmisor») la primera opción es dejarlo tal cual, que enlaza igual (enlaces.js).

     WikiAuto.mount(textarea, { notas: () => [{id, title, category}], actual: () => id, cambiar: () => {} })
     WikiAuto.abrir()   tras poner el «[[» desde el código (botón Enlace). Si detrás del cursor ya hay «|texto]]», ese texto
                        se queda y la nota que se elija va delante: [[Nota|texto]]
   ========================================================================== */
(function () {
  'use strict';
  const MAX = 8;
  const plural1 = (n) => `${n} ${n === 1 ? 'nota' : 'notas'}`;
  let ta, opts, caja, aviso, lista = [], sel = 0, ctx = null, cerrado = -1;

  // «[[do|» antes del cursor, en la misma línea y fuera de un bloque de código (allí [[1, 2]] es una matriz)
  function contexto() {
    if (ta.selectionStart !== ta.selectionEnd) return null;
    const fin = ta.selectionStart, linea = ta.value.lastIndexOf('\n', fin - 1) + 1;
    const m = ta.value.slice(linea, fin).match(/\[\[([^[\]|]*)$/);
    if (!m) return null;
    const ini = fin - m[1].length;
    if ((ta.value.slice(0, linea).match(/^[ \t]*(```|~~~)/gm) || []).length % 2) return null;
    if (/^(tarea|idea|rutina|item):/.test(m[1])) return null;
    // Lo que queda del enlace a la derecha del cursor, si ya estaba cerrado: se sustituye entero
    const resto = ta.value.slice(fin).match(/^[^[\]\n]*\]\]/)?.[0] || '';
    return { ini, fin, q: m[1], resto, visible: resto.match(/\|([^|]+)\]\]$/)?.[1].trim() || '' };
  }

  function buscar(q) {
    const E = window.Enlaces, f = E.plegar(q).trim(), actual = opts.actual();
    const notas = opts.notas().filter((n) => n.id !== actual);
    if (!f) return notas.filter((n) => n.status !== 'indice').slice(0, MAX).map((n) => ({ n, p: 0 }));
    const k = E.clave(q);
    return notas.map((n) => {
      const t = E.plegar(n.title || n.id);
      const p = E.clave(n.title || '') === k ? 0 : t.startsWith(f) ? 1
        : t.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(f)) || (f.includes(' ') && t.includes(` ${f}`)) ? 2
          : k.length > 3 && E.clave(n.title || '').startsWith(k) ? 2 : f.length > 2 && t.includes(f) ? 3 : 9;
      return { n, p: p + (n.status === 'indice' ? 0.5 : 0) };
    }).filter((x) => x.p < 9).sort((a, b) => a.p - b.p || (a.n.title || '').localeCompare(b.n.title || '', 'es')).slice(0, MAX);
  }

  // El título con la inicial como la has escrito («do» → «dopamina»); las siglas no se tocan
  function comoLoEscribes(titulo, q) {
    const c = q.trim()[0];
    if (!c || c === c.toUpperCase() || /^\P{L}*\p{Lu}[\p{Lu}\p{N}]/u.test(titulo)) return titulo;
    return titulo[0].toLowerCase() + titulo.slice(1);
  }

  function opciones(q) {
    const busca = window.Enlaces.resolutor(opts.notas());
    const seguro = (n) => (/[[\]|]/.test(n.title || '') || busca(n.title || '') !== n.id ? n.id : n.title);
    const out = [];
    const t = q.trim();
    buscar(q).forEach(({ n }) => {
      const nombre = seguro(n);
      if (ctx.visible) { out.push({ n, pone: busca(ctx.visible) === n.id ? ctx.visible : `${nombre}|${ctx.visible}` }); return; }
      const normal = comoLoEscribes(nombre, q);
      // Otra forma del título («neurotransmisor»): primero, dejarla como está
      if (t && busca(t) === n.id && window.Enlaces.plano(t) !== window.Enlaces.plano(nombre)) out.unshift({ n, pone: t, ve: t });
      out.push({ n, pone: busca(normal) === n.id ? normal : nombre });
    });
    return out.slice(0, MAX);
  }

  /* ---------- Dónde está el cursor: un espejo del textarea con el mismo texto ---------- */
  function posicion(hasta, campo) {
    const cs = getComputedStyle(campo), esp = document.createElement('div');
    ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'tabSize',
      'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
      'overflowWrap', 'wordBreak', 'textIndent', 'fontFeatureSettings'].forEach((p) => { esp.style[p] = cs[p]; });
    Object.assign(esp.style, { position: 'absolute', visibility: 'hidden', top: 0, left: '-9999px', whiteSpace: 'pre-wrap', boxSizing: 'border-box',
      width: `${campo.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`, borderStyle: 'solid', borderColor: 'transparent' });
    esp.textContent = campo.value.slice(0, hasta);
    const marca = document.createElement('span');
    marca.textContent = '​';
    esp.appendChild(marca);
    document.body.appendChild(esp);
    const r = campo.getBoundingClientRect();
    const p = { x: r.left + marca.offsetLeft - campo.scrollLeft, y: r.top + marca.offsetTop - campo.scrollTop, h: parseFloat(cs.lineHeight) || marca.offsetHeight };
    esp.remove();
    return p;
  }
  function colocar() {
    const p = posicion(ctx.ini, ta), r = ta.getBoundingClientRect();
    const vh = window.visualViewport?.height || innerHeight, vw = document.documentElement.clientWidth;
    caja.style.maxHeight = '';
    const alto = caja.offsetHeight, abajo = vh - (p.y + p.h) - 10, arriba = p.y - 10;
    const sube = alto > abajo && arriba > abajo;
    caja.style.maxHeight = `${Math.max(96, sube ? arriba : abajo)}px`;
    caja.style.left = `${Math.round(Math.max(8, Math.min(p.x - 10, vw - caja.offsetWidth - 8)))}px`;
    const y = Math.max(r.top, Math.min(p.y, r.bottom - p.h));
    caja.style.top = `${Math.round(sube ? y - Math.min(alto, arriba) - 4 : y + p.h + 4)}px`;
  }

  /* ---------- Lista ---------- */
  function pintar() {
    ctx = contexto();
    if (!ctx || cerrado === ctx.ini) { cerrar(); return; }
    lista = opciones(ctx.q);
    sel = 0;
    const resalta = (t) => {
      const q = ctx.q.trim(), i = q ? window.Enlaces.plegar(t).indexOf(window.Enlaces.plegar(q)) : -1;
      return i < 0 || window.Enlaces.plegar(t).length !== t.length ? escapeHtml(t) : `${escapeHtml(t.slice(0, i))}<mark>${escapeHtml(t.slice(i, i + q.length))}</mark>${escapeHtml(t.slice(i + q.length))}`;
    };
    caja.innerHTML = lista.length ? lista.map((o, i) => `<button type="button" class="menu-item wa-item" role="option" id="wa-o${i}" data-i="${i}" tabindex="-1" aria-selected="${i === 0}">
        <span class="status-dot" data-status="${escapeHtml(o.n.status || 'por-escribir')}" aria-hidden="true"></span>
        <span class="wa-main"><span class="wa-title">${o.ve ? `<b>${escapeHtml(o.ve)}</b> <span class="muted">→ ${escapeHtml(o.n.title || o.n.id)}</span>` : resalta(o.n.title || o.n.id)}</span></span>
        <span class="wa-cat">${escapeHtml((o.n.category || '').split(/\s+-\s+|->/).pop())}</span></button>`).join('')
      : `<p class="wa-none">Ninguna nota se llama así. <kbd>Intro</kbd> cierra el enlace y podrás crearla al pulsarlo.</p>`;
    caja.hidden = false;
    ta.setAttribute('aria-controls', 'wikiAuto');
    marcar(0);
    aviso.textContent = lista.length ? `${plural1(lista.length)}: ${lista[0].ve || lista[0].n.title}` : 'Ninguna nota se llama así';
    colocar();
  }
  function marcar(i) {
    if (!lista.length) { ta.removeAttribute('aria-activedescendant'); return; }
    sel = (i + lista.length) % lista.length;
    caja.querySelectorAll('[data-i]').forEach((b, k) => b.setAttribute('aria-selected', String(k === sel)));
    ta.setAttribute('aria-activedescendant', `wa-o${sel}`);
    caja.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  function cerrar() {
    if (caja.hidden) return;
    caja.hidden = true;
    ta.removeAttribute('aria-activedescendant');
    ta.removeAttribute('aria-controls');
  }
  function poner(o) {
    const q = ctx.q.trim(), dentro = o ? o.pone : q && ctx.visible ? `${q}|${ctx.visible}` : q || ctx.visible;
    if (!dentro) { cerrar(); return; }
    ta.setRangeText(`${dentro}]]`, ctx.ini, ctx.fin + ctx.resto.length, 'end');
    cerrar();
    ta.focus();
    opts.cambiar();
  }

  function mount(textarea, options) {
    ta = textarea; opts = options;
    caja = document.createElement('div');
    caja.id = 'wikiAuto';
    caja.className = 'menu wiki-auto';
    caja.setAttribute('role', 'listbox');
    caja.setAttribute('aria-label', 'Notas para enlazar');
    caja.hidden = true;
    aviso = document.createElement('span');
    aviso.className = 'sr-only';
    aviso.setAttribute('aria-live', 'polite');
    document.body.append(caja, aviso);
    ta.setAttribute('aria-autocomplete', 'list');

    ta.addEventListener('input', (e) => { if (!e.isComposing) { const c = contexto(); if (!c || c.ini !== cerrado) cerrado = -1; pintar(); } });
    ta.addEventListener('keydown', (e) => {
      if (caja.hidden || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const usa = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (e.key === 'ArrowDown') { usa(); marcar(sel + 1); }
      else if (e.key === 'ArrowUp') { usa(); marcar(sel - 1); }
      else if (e.key === 'Escape') { usa(); cerrado = ctx.ini; cerrar(); }
      else if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey && lista.length)) { usa(); poner(lista[sel]); }
    }, true);
    // Mover el cursor fuera del enlace cierra la lista; el clic en ella no le quita el foco al texto
    document.addEventListener('selectionchange', () => {
      if (caja.hidden || document.activeElement !== ta) return;
      const c = contexto();
      if (!c || c.ini !== ctx.ini) cerrar();
    });
    ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta) cerrar(); }, 120));
    ta.addEventListener('scroll', () => { if (!caja.hidden) colocar(); }, { passive: true });
    window.addEventListener('resize', () => { if (!caja.hidden) colocar(); });
    caja.addEventListener('pointerdown', (e) => e.preventDefault());
    caja.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) poner(lista[Number(b.dataset.i)]); });
    caja.addEventListener('pointermove', (e) => { const b = e.target.closest('[data-i]'); if (b && Number(b.dataset.i) !== sel) marcar(Number(b.dataset.i)); });
  }
  function abrir() { cerrado = -1; pintar(); }
  window.WikiAuto = { mount, abrir, posicion: (campo, hasta) => posicion(hasta, campo) };
})();
