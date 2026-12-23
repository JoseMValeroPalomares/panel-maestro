/* ==========================================================================
   lienzo-paneles.js — los dos paneles del lienzo del Inbox (window.LienzoPaneles)

   · «Formas» (#boardFormas): paleta, plantillas y rutinas. Flota a la izquierda DENTRO del lienzo, como el de
     propiedades a la derecha. Tecla B o su botón.
   · «Elementos» (#boardDock): banda al pie del lienzo con un buscador, «Nuevo» (la captura común en su ventana) y un
     filtro. «Inbox» es la lista de siempre (item-list.js: marcar, anidar, arrastrar al lienzo) con las tarjetas en
     columnas a lo ancho; lo demás —tareas, ideas, rutinas, eventos, proyectos, asignaturas y temas, notas, o todo
     junto— son tarjetas que se arrastran al lienzo (o se pulsan: van al centro).
     Tecla I o su botón de la barra. El alto se cambia con el asa de arriba y se recuerda.

   Los dos se muestran u ocultan igual que el minimapa y se recuerdan en el panel (preferencias `tablero.panel-formas` y
   `tablero.panel-elementos`; con la ventana estrecha o en el móvil, las mismas con `-movil`): se entra como se dejó. En
   móvil son hojas que suben desde abajo (una cada vez) y se apartan mientras se arrastra algo hacia el lienzo; apartarse
   solas no cuenta como cerrarlas. En /ruta/<id> no hay ninguno.
   board.js pone lo soltado (window.Tablero.soltar) y lee los datos vivos de las tarjetas con `dato(tipo, id)`.
   ========================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const layout = $('inboxLayout');
  const vacio = { alternar() {}, abierto: () => false, dato: () => null, poner() {} };
  if (!layout || layout.dataset.ruta || !$('boardDock')) { window.LienzoPaneles = vacio; return; }

  const mobile = matchMedia('(max-width: 767px)');
  const reduce = () => window.Mov?.reduce?.() ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
  const plegar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const esc = (t) => escapeHtml(String(t ?? ''));

  /* ---------- Abrir y cerrar ---------- */
  const P = {
    formas: { el: $('boardFormas'), botones: [$('btnFormas')], clave: 'board-formas', porDefecto: false, desde: 'izquierda' },
    elementos: { el: $('boardDock'), botones: [$('btnElementos')], clave: 'board-elementos', porDefecto: true, desde: 'abajo' },
  };
  let tocado = false;  // abierto o cerrado a mano en esta visita
  const clave = (k) => `tablero.panel-${k}${mobile.matches ? '-movil' : ''}`;
  function poner(k, on, { recordar = true, foco = false } = {}) {
    const p = P[k];
    if (!p?.el) return;
    on = !!on;
    if (on && mobile.matches) Object.keys(P).forEach((o) => { if (o !== k && P[o].abierto) poner(o, false, { recordar: false }); });
    if (p.abierto === on) return;
    p.abierto = on;
    p.botones.forEach((b) => b?.setAttribute('aria-pressed', String(on)));
    layout.classList.toggle(`con-${k}`, on);
    if (recordar) { tocado = true; Prefs.set(clave(k), on); }
    const el = p.el;
    el.getAnimations?.().forEach((a) => a.cancel());
    const desliza = p.desde === 'abajo' ? [{ opacity: 0, translate: '0 16px' }, { opacity: 1, translate: '0 0' }] : [{ opacity: 0, translate: '-10px 0' }, { opacity: 1, translate: '0 0' }];
    if (on) {
      el.hidden = false;
      el.inert = false;
      if (!reduce()) el.animate(desliza, { duration: 240, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      if (k === 'elementos') cargar();
      if (foco) (k === 'elementos' ? $('dockQ') : el.querySelector('.shape-tile'))?.focus({ preventScroll: true });
    } else {
      el.inert = true;
      const fin = () => { if (!p.abierto) el.hidden = true; };
      if (reduce()) fin(); else el.animate([...desliza].reverse(), { duration: 160, easing: 'ease-in' }).finished.then(fin, fin);
      if (el.contains(document.activeElement)) document.querySelector('.board-svg')?.focus({ preventScroll: true });
    }
  }
  const alternar = (k) => poner(k, !P[k].abierto);  // como el minimapa: el foco se queda donde estaba
  // Lo que se guardaba en cada navegador antes de estar en las preferencias
  const deAntes = (p) => { try { const v = mobile.matches ? null : localStorage.getItem(p.clave); return v === null ? p.porDefecto : v === '1'; } catch { return p.porDefecto; } };
  function inicial() {
    Object.entries(P).forEach(([k, p]) => {
      // En móvil, quien llega a un tablero concreto lo ve sin nada delante
      const on = !(mobile.matches && /[?&](tablero|esquema|plantilla)=/.test(location.search)) && Prefs.get(clave(k), deAntes(p));
      if (p.abierto === on) return;
      p.abierto = !on;  // fuerza el cambio
      poner(k, on, { recordar: false });
      if (!on) p.el.hidden = true;
    });
  }
  Object.entries(P).forEach(([k, p]) => p.botones.forEach((b) => b?.addEventListener('click', () => alternar(k))));
  document.querySelectorAll('[data-cerrar-panel]').forEach((b) => b.addEventListener('click', () => poner(b.dataset.cerrarPanel, false)));
  mobile.addEventListener('change', inicial);
  // En móvil, al poner una forma o plantilla desde la hoja, esta se cierra para verla en el lienzo
  document.addEventListener('board:inserted', () => { if (mobile.matches) poner('formas', false, { recordar: false }); });
  // Móvil: tocar fuera de la hoja la cierra (no mientras se arrastra)
  document.addEventListener('pointerdown', (e) => {
    if (!mobile.matches || arrastre || window.Sortable?.dragging) return;
    Object.keys(P).forEach((k) => {
      const p = P[k];
      if (p.abierto && !p.el.contains(e.target) && !p.botones.some((b) => b?.contains(e.target)) && !e.target.closest('.menu, dialog, .toast-region, .campo-pop, .board-ctx')) poner(k, false);
    });
  });

  /* ---------- Alto de la banda (asa de arriba; flechas con el teclado) ---------- */
  const dock = P.elementos.el, asa = dock.querySelector('.board-dock-asa');
  const ALTO = { min: 160, def: 280 };
  const maxAlto = () => Math.max(ALTO.min, Math.round(($('boardArea').clientHeight || 600) * 0.7));
  function fijarAlto(h, recordar = true) {
    h = Math.round(Math.min(maxAlto(), Math.max(ALTO.min, h)));
    dock.style.setProperty('--dock-h', `${h}px`);
    asa.setAttribute('aria-valuenow', String(h));
    if (recordar) { try { localStorage.setItem('board-dock-h', String(h)); } catch { /* nada */ } }
  }
  try { fijarAlto(Number(localStorage.getItem('board-dock-h')) || ALTO.def, false); } catch { fijarAlto(ALTO.def, false); }
  asa.setAttribute('aria-valuemin', String(ALTO.min));
  asa.addEventListener('pointerdown', (e) => {
    if (mobile.matches || e.button !== 0) return;
    e.preventDefault();
    const y0 = e.clientY, h0 = dock.getBoundingClientRect().height;
    asa.setPointerCapture(e.pointerId);
    dock.classList.add('is-redimensionando');
    const mover = (ev) => fijarAlto(h0 + (y0 - ev.clientY), false);
    const soltar = (ev) => {
      asa.removeEventListener('pointermove', mover);
      asa.removeEventListener('pointerup', soltar);
      asa.removeEventListener('pointercancel', soltar);
      dock.classList.remove('is-redimensionando');
      fijarAlto(h0 + (y0 - ev.clientY));
    };
    asa.addEventListener('pointermove', mover);
    asa.addEventListener('pointerup', soltar);
    asa.addEventListener('pointercancel', soltar);
  });
  asa.addEventListener('keydown', (e) => {
    const paso = e.shiftKey ? 80 : 24, h = dock.getBoundingClientRect().height;
    if (e.key === 'ArrowUp') { e.preventDefault(); fijarAlto(h + paso); } else if (e.key === 'ArrowDown') { e.preventDefault(); fijarAlto(h - paso); }
  });

  /* ---------- Datos de todo el panel ---------- */
  const TIPOS = {
    tarea: { nombre: 'Tarea', icono: 'square-check', color: '#94e2d5' },
    idea: { nombre: 'Idea', icono: 'lightbulb', color: '#fab387' },
    rutina: { nombre: 'Rutina', icono: 'repeat', color: '#cba6f7' },
    evento: { nombre: 'Evento', icono: 'calendar', color: '#89b4fa' },
    proyecto: { nombre: 'Proyecto', icono: 'rocket', color: '#f5c2e7' },
    asignatura: { nombre: 'Asignatura', icono: 'graduation-cap', color: '#a6e3a1' },
    tema: { nombre: 'Tema', icono: 'book-open', color: '#a6e3a1' },
    nota: { nombre: 'Nota', icono: 'file-text', color: '#f9e2af' },
  };
  const D = { eventos: [], proyectos: [], asignaturas: [], temas: [], notas: [], cargado: 0, cargando: null };
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const masDias = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  const diaCorto = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  const fechaDe = (s) => (s ? diaCorto.format(new Date(`${s.slice(0, 10)}T12:00`)) : '');
  function cargar(forzar = false) {
    if (D.cargando || (!forzar && Date.now() - D.cargado < 60e3)) return D.cargando;
    D.cargando = (async () => {
      const [ev, pr, uni, no] = await Promise.allSettled([
        api(`/api/calendar/entries?start=${iso(masDias(-14))}&end=${iso(masDias(90))}&contexto=todo`, { quiet: true }),
        api('/api/proyectos', { quiet: true }), api('/api/uni', { quiet: true }), api('/api/notes', { quiet: true }),
      ]);
      if (ev.status === 'fulfilled') {
        const vistos = new Set();  // una clase que se repite: una sola tarjeta (la próxima)
        D.eventos = ev.value.entries.filter((e) => e.kind === 'event' && !vistos.has(e.id) && vistos.add(e.id)).map((e) => ({
          tipo: 'evento', id: e.id, titulo: e.title, url: `/calendario?dia=${e.start.slice(0, 10)}`, fecha: e.start,
          sub: `${fechaDe(e.start)}${e.all_day ? '' : ` · ${e.start.slice(11, 16)}`}${e.asignatura ? ` · ${e.asignatura}` : ''}${e.type && e.type !== 'evento' ? ` · ${e.type}` : ''}`,
        }));
      }
      if (pr.status === 'fulfilled') {
        D.proyectos = pr.value.proyectos.map((p) => ({ tipo: 'proyecto', id: p.slug, titulo: p.nombre, url: `/proyectos/${encodeURIComponent(p.slug)}`,
          sub: `${p.progreso ?? 0} % · ${p.tareas_abiertas} abiertas${p.estado ? ` · ${p.estado.replace(/-/g, ' ')}` : ''}`, activo: p.estado !== 'terminado' && p.estado !== 'archivado' }));
      }
      if (uni.status === 'fulfilled') {
        const asig = new Map(uni.value.asignaturas.map((a) => [a.id, a]));
        D.asignaturas = uni.value.asignaturas.filter((a) => !a.archivada).map((a) => ({ tipo: 'asignatura', id: a.id, titulo: a.nombre, url: `/universidad?asignatura=${a.id}`,
          sub: `${a.codigo ? `${a.codigo} · ` : ''}${a.tareas_abiertas} tareas${a.proxima ? ` · ${a.proxima.title || ''}` : ''}` }));
        D.temas = (uni.value.temas || []).filter((t) => asig.has(t.asignatura_id) && !asig.get(t.asignatura_id).archivada).map((t) => ({
          tipo: 'tema', id: t.id, titulo: t.nombre || t.titulo || `Tema ${t.numero ?? ''}`, url: `/universidad?asignatura=${t.asignatura_id}`,
          sub: `${asig.get(t.asignatura_id).codigo || asig.get(t.asignatura_id).nombre}${t.numero != null ? ` · tema ${t.numero}` : ''}` }));
      }
      if (no.status === 'fulfilled') {
        D.notas = no.value.notes.map((n) => ({ tipo: 'nota', id: n.id, titulo: n.title, url: `/?note=${encodeURIComponent(n.id)}`, sub: n.category || 'Sin categoría' }));
      }
      D.cargado = Date.now();
      pintar();
      window.Tablero?.renderAll?.();  // las tarjetas del lienzo enseñan los títulos al día
    })().finally(() => { D.cargando = null; });
    return D.cargando;
  }
  onDataChange(/^\/api\/(calendar|events|proyectos|uni|notes)/, () => { D.cargado = 0; if (P.elementos.abierto) cargar(); });
  document.addEventListener('items:changed', () => { if (P.elementos.abierto) pintar(); });

  function deItem(it) {
    const tipo = it.type === 'nota' ? 'idea' : it.type;
    const padre = it.parent_id ? Items.get(it.parent_id) : null;
    const partes = [];
    if (it.due_date) partes.push(`${fechaDe(it.due_date)}${it.due_time ? ` · ${it.due_time}` : ''}`);
    if (padre) partes.push(`↳ ${padre.text.split('\n')[0]}`);
    else if (it.category) partes.push(it.category);
    return { tipo, id: it.id, titulo: it.text.split('\n')[0], sub: partes.join(' · ') || TIPOS[tipo]?.nombre || '', item: true, fecha: it.due_date, hecha: it.done };
  }
  function todos(tipo) {
    const items = window.Items?.state.loaded ? Items.state.items.filter((it) => !it.done && !it.archivada).map(deItem) : [];
    const de = {
      tarea: () => items.filter((x) => x.tipo === 'tarea'), idea: () => items.filter((x) => x.tipo === 'idea'), rutina: () => items.filter((x) => x.tipo === 'rutina'),
      evento: () => D.eventos, proyecto: () => D.proyectos, uni: () => [...D.asignaturas, ...D.temas], nota: () => D.notas,
    };
    return tipo === 'todo' ? Object.values(de).flatMap((f) => f()) : de[tipo]?.() || [];
  }
  // Sin búsqueda: lo que suele hacer falta (lo próximo primero); con búsqueda: por cómo de bien encaja el título
  function ordenar(lista, q) {
    if (!q) {
      const hoy = iso(new Date());
      const peso = (x) => (x.tipo === 'evento' ? (x.fecha >= hoy ? 0 : 3) : x.item ? (x.fecha ? 1 : 2) : x.tipo === 'proyecto' ? (x.activo ? 2 : 4) : x.tipo === 'nota' ? 5 : 3);
      return lista.slice().sort((a, b) => peso(a) - peso(b) || String(a.fecha || '9').localeCompare(String(b.fecha || '9')));
    }
    const palabras = plegar(q).split(/\s+/).filter(Boolean);
    return lista.map((x) => {
      const t = plegar(x.titulo), s = plegar(x.sub);
      if (!palabras.every((p) => t.includes(p) || s.includes(p))) return null;
      const pt = palabras[0];
      return [t.startsWith(pt) ? 0 : t.includes(` ${pt}`) ? 1 : t.includes(pt) ? 2 : 3, x];
    }).filter(Boolean).sort((a, b) => a[0] - b[0] || a[1].titulo.length - b[1].titulo.length).map(([, x]) => x);
  }
  const res = $('dockRes'), q = $('dockQ');
  const tipoElegido = () => dock.querySelector('input[name=dockTipo]:checked')?.value || 'inbox';
  let ultimos = [];
  // «Inbox» es la lista de siempre (captura, marcar, anidar; item-list.js); lo demás, tarjetas para llevar al lienzo
  const lista = dock.querySelector('.dock-lista');
  function pintar() {
    if (!P.elementos.abierto) return;
    const t = tipoElegido(), texto = q.value.trim(), inbox = t === 'inbox';
    dock.classList.toggle('modo-inbox', inbox);
    lista.hidden = !inbox;
    res.hidden = inbox;
    q.placeholder = inbox ? 'Buscar en el Inbox…' : 'Buscar tareas, eventos, proyectos, asignaturas o notas…';
    if (inbox) { window.InboxVista?.setFilters({ q: texto }); return; }
    ultimos = ordenar(todos(t), texto).slice(0, 150);
    res.setAttribute('aria-busy', String(!!D.cargando && !D.cargado));
    if (!ultimos.length) {
      res.innerHTML = `<p class="dock-nada">${D.cargando && !D.cargado ? 'Cargando…' : texto ? `Nada con «${esc(texto)}».` : 'Aquí no hay nada todavía.'}</p>`;
      return;
    }
    res.innerHTML = ultimos.map((x, i) => {
      const T = TIPOS[x.tipo] || TIPOS.tarea;
      return `<div class="dock-card" role="listitem" tabindex="0" data-i="${i}" style="--c:${T.color}" title="${esc(x.titulo)} — arrastra al lienzo o pulsa para ponerlo en el centro">
        <span class="dock-card-ico" aria-hidden="true">${icon(T.icono, 'icon-sm')}</span>
        <span class="dock-card-txt"><span class="dock-card-t">${esc(x.titulo)}</span><span class="dock-card-s"><span class="dock-card-tipo">${T.nombre}</span>${x.sub && x.sub !== T.nombre ? ` · ${esc(x.sub)}` : ''}</span></span></div>`;
    }).join('');
  }
  let tq = 0;
  q.addEventListener('input', () => { clearTimeout(tq); tq = setTimeout(pintar, 90); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); (res.hidden ? lista.querySelector('.il-item') : res.querySelector('.dock-card'))?.focus(); }
    if (e.key === 'Enter' && !res.hidden) { e.preventDefault(); const c = res.querySelector('.dock-card'); if (c) colocar(ultimos[0], null, c); }
    if (e.key === 'Escape' && q.value) { e.preventDefault(); e.stopPropagation(); q.value = ''; pintar(); }
  });
  // «Nuevo»: la captura común en su ventana, con el tipo que se esté mirando (Tareas, Ideas o Rutinas)
  $('dockNuevo')?.addEventListener('click', () => {
    const filtro = tipoElegido() === 'inbox' ? dock.querySelector('input[name=inboxType]:checked')?.value : tipoElegido();
    openCapture('', { modal: true });
    if (['tarea', 'idea', 'rutina'].includes(filtro)) document.getElementById('captureForm')?.setType?.(filtro);
  });
  dock.querySelector('.dock-tipos').addEventListener('change', () => { pintar(); window.Prefs?.set('tablero.elementos-tipo', tipoElegido()); });
  window.Prefs?.ready?.then(() => {
    const t = window.Prefs.get('tablero.elementos-tipo', 'inbox');
    const r = dock.querySelector(`input[name=dockTipo][value="${t}"]`);
    if (r) { r.checked = true; pintar(); }
  });
  // «/» dentro del lienzo es el menú de acciones; con la banda abierta, Ctrl + F busca en ella
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && P.elementos.abierto && $('boardArea').contains(document.activeElement)) { e.preventDefault(); q.focus(); q.select(); }
  });
  res.addEventListener('keydown', (e) => {
    const c = e.target.closest('.dock-card');
    if (!c) return;
    const cs = [...res.querySelectorAll('.dock-card')], i = cs.indexOf(c);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); colocar(ultimos[Number(c.dataset.i)], null, c); }
    const cols = Math.max(1, Math.round(res.clientWidth / c.offsetWidth));
    const salto = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (salto) { e.preventDefault(); if (i + salto < 0 && e.key === 'ArrowUp') q.focus(); else cs[Math.max(0, Math.min(cs.length - 1, i + salto))]?.focus(); }
  });

  /* ---------- Arrastrar al lienzo (o pulsar: al centro) ---------- */
  let arrastre = null;
  function colocar(dato, punto, origen) {
    if (!dato || !window.Tablero) return;
    const n = Tablero.soltar(dato, punto?.x, punto?.y);
    if (n && origen && !reduce()) origen.animate([{ transform: 'scale(0.96)' }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
  }
  res.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.dock-card');
    if (!c || e.button !== 0) return;
    const dato = ultimos[Number(c.dataset.i)], x0 = e.clientX, y0 = e.clientY;
    let fantasma = null;
    const wrap = $('boardWrap');
    const dentro = (x, y) => { const r = wrap.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && !dock.contains(document.elementFromPoint(x, y)); };
    const mover = (ev) => {
      if (!fantasma) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        fantasma = c.cloneNode(true);
        fantasma.className = 'dock-card dock-fantasma';
        fantasma.style.width = `${c.offsetWidth}px`;
        document.body.appendChild(fantasma);
        arrastre = { dato };
        document.body.classList.add('is-arrastrando-elemento');
        try { c.setPointerCapture(ev.pointerId); } catch { /* nada */ }
      }
      fantasma.style.left = `${ev.clientX}px`;
      fantasma.style.top = `${ev.clientY}px`;
      const sobre = dentro(ev.clientX, ev.clientY);
      wrap.classList.toggle('is-drop', sobre);
      fantasma.classList.toggle('is-fuera', !sobre);
      if (mobile.matches) dock.classList.toggle('is-asomando', ev.clientY < dock.getBoundingClientRect().top - 8 || dock.classList.contains('is-asomando') && ev.clientY < innerHeight - 110);
    };
    const soltar = (ev) => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('pointerup', soltar);
      window.removeEventListener('pointercancel', soltar);
      wrap.classList.remove('is-drop');
      document.body.classList.remove('is-arrastrando-elemento');
      dock.classList.remove('is-asomando');
      if (!fantasma) return;  // fue un clic: lo resuelve «click»
      const sobre = ev.type === 'pointerup' && dentro(ev.clientX, ev.clientY);
      const f = fantasma;
      fantasma = null;
      setTimeout(() => { arrastre = null; }, 0);
      if (sobre) { f.remove(); colocar(dato, { x: ev.clientX, y: ev.clientY }); if (mobile.matches) poner('elementos', false, { recordar: false }); }
      else if (!reduce()) { const r = c.getBoundingClientRect(); f.animate([{ left: f.style.left, top: f.style.top, opacity: 1 }, { left: `${r.left + 20}px`, top: `${r.top + r.height / 2}px`, opacity: 0 }], { duration: 220, easing: 'ease-in' }).finished.then(() => f.remove(), () => f.remove()); }
      else f.remove();
    };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', soltar);
    window.addEventListener('pointercancel', soltar);
  });
  res.addEventListener('click', (e) => {
    const c = e.target.closest('.dock-card');
    if (c && !arrastre) colocar(ultimos[Number(c.dataset.i)], null, c);
  });

  // Los datos vivos de una tarjeta del lienzo (título y línea de abajo al día); null si ya no existe o no se ha cargado
  function dato(tipo, id) {
    if (!D.cargado) return null;
    const lista = { evento: D.eventos, proyecto: D.proyectos, asignatura: D.asignaturas, tema: D.temas, nota: D.notas }[tipo];
    return lista?.find((x) => String(x.id) === String(id)) || null;
  }

  inicial();
  Prefs.ready.then(() => { if (!tocado) inicial(); });  // lo dejado en otro equipo desde la última visita
  // El lienzo pide los datos aunque la banda esté cerrada: así sus tarjetas salen al día
  setTimeout(() => cargar(), 600);
  window.LienzoPaneles = { alternar, poner, abierto: (k) => !!P[k]?.abierto, dato, TIPOS, cargar };
})();
