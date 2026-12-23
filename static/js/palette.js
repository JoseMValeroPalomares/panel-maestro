/* ==========================================================================
   palette.js — paleta de comandos (Ctrl+K) y atajos «G + letra» (window.Palette)
   Busca de forma aproximada (fuzzyScore, ui.js) en notas, tareas, ideas, rutinas,
   eventos cercanos, platos y acciones; cada acción muestra su atajo. Con 2 letras o más,
   añade lo que sale «Dentro del texto» (índice único de /api/search: notas, tareas, Baúl, eventos). Flechas para
   moverse, Intro abre, Esc cierra. El índice (/api/palette/index) se pide al abrir
   y se guarda 2 minutos.
   ========================================================================== */
(function () {
  'use strict';

  const kbd = (s) => s.split(' ').map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join(' ');
  const go = (url) => () => { location.href = url; };
  const newCapture = (type, prefix = '') => () => {
    const form = document.getElementById('captureForm');
    form?.setType?.(type);
    openCapture('', { modal: true });
    const ta = form?.querySelector('[data-capture-text]');
    if (ta && prefix) { ta.value = prefix; ta.setSelectionRange(prefix.length, prefix.length); }
  };
  const ACTIONS = [
    { label: 'Nueva nota', icon: 'file-plus', keys: 'G N', run: go('/?nueva=1'), words: 'crear escribir' },
    { label: 'Nueva tarea', icon: 'square-check', keys: 'C', run: newCapture('tarea'), words: 'crear añadir todo' },
    { label: 'Nueva idea', icon: 'lightbulb', run: newCapture('idea'), words: 'crear añadir' },
    { label: 'Nueva rutina', icon: 'repeat', run: newCapture('rutina'), words: 'hábito crear repetir' },
    { label: 'Nuevo evento (lenguaje natural)', icon: 'calendar-plus', run: newCapture('tarea', 'e: '), words: 'cita calendario crear' },
    { label: 'Empezar contador…', icon: 'timer', run: () => window.Timer?.pick(), words: 'cronómetro tiempo empezar actividad libre estudiar' },
    { label: 'Concentración (pantalla completa y ambiente)', icon: 'maximize-2', run: () => window.Concentracion?.abrir(), words: 'concentrarme foco estudiar lluvia olas ruido sonido ambiente' },
    { label: 'Captura rápida', icon: 'plus', keys: 'C', run: () => openCapture(), words: 'inbox apuntar' },
    { label: 'Ir a Hoy', icon: 'sun', keys: 'G H', run: go('/hoy'), words: 'inicio resumen' },
    { label: 'Ir a Calendario', icon: 'calendar', keys: 'G C', run: go('/calendario'), words: 'agenda semana mes' },
    { label: 'Ir a Notas', icon: 'notebook-pen', keys: 'G O', run: go('/'), words: 'cerebro' },
    { label: 'Ir a Inbox', icon: 'inbox', keys: 'G I', run: go('/inbox'), words: 'tablero' },
    { label: 'Ir a Tareas', icon: 'list-todo', keys: 'G T', run: go('/tareas'), words: 'ideas rutinas' },
    { label: 'Ir a Universidad', icon: 'school', keys: 'G A', run: go('/universidad'), words: 'asignaturas temas clases exámenes entregas' },
    { label: 'Ir a Proyectos', icon: 'rocket', keys: 'G P', run: go('/proyectos'), words: 'versiones bitácora' },
    ...['puntual', 'universidad', 'proyectos', 'todo'].map((c) => ({ label: `Contexto: ${{ puntual: 'Puntual', universidad: 'Universidad', proyectos: 'Proyectos', todo: 'Todo' }[c]}`,
      icon: { puntual: 'zap', universidad: 'school', proyectos: 'rocket', todo: 'layers' }[c], run: () => window.Ctx?.set(c), words: 'cambiar filtro ver' })),
    { label: 'Ir a Comidas', icon: 'utensils-crossed', keys: 'G M', run: go('/comidas/?vista=plan'), words: 'menú plan semana' },
    { label: 'Escribir la semana de comidas', icon: 'notebook-pen', run: go('/comidas/?escribir=1'), words: 'plan menú martes comida cena' },
    { label: 'Lista de la compra', icon: 'shopping-cart', run: go('/comidas/?vista=compra'), words: 'comidas súper esenciales' },
    { label: 'Platos', icon: 'utensils', run: go('/comidas/?vista=platos'), words: 'comidas recetas' },
    { label: 'Pomodoro 25 + 5', icon: 'hourglass', run: () => (window.Timer?.current ? Timer.pomodoro({ trabajo: 25, descanso: 5 }) : Timer.pick({ pomodoro: { trabajo: 25, descanso: 5 } })), words: 'concentrarme estudiar contador esp32 estudio' },
    { label: 'Pantalla del ESP32 (repaso de notas y fondo)', icon: 'cpu', run: () => window.Red?.open(), words: 'estudio reloj placa red dispositivos' },
    { label: 'Revisión semanal', icon: 'clipboard-check', keys: 'G R', run: go('/revision'), words: 'registro cambios completadas' },
    { label: 'Repasar flashcards', icon: 'layers', run: go('/repaso'), words: 'repaso' },
    { label: 'Buscar en todo', icon: 'search', keys: '/', run: go('/buscar'), words: 'texto completo notas tareas baúl eventos' },
    { label: 'Papelera', icon: 'trash-2', run: go('/papelera'), words: 'borrado restaurar' },
    { label: 'Copias de seguridad', icon: 'database-backup', run: go('/backups'), words: 'backup' },
    { label: 'Estado de las conexiones', icon: 'plug-zap', run: () => window.Status?.open(), words: 'esp32 icloud sincronizar' },
    { label: 'Avisos y recordatorios', icon: 'bell', run: () => window.Reminders?.openSettings(), words: 'notificaciones' },
    { label: 'Plegar o desplegar el menú', icon: 'panel-left', keys: 'Ctrl .', run: () => document.querySelector('[data-nav-toggle]')?.click(), words: 'barra lateral' },
  ];
  const ITEM_ICON = { tarea: 'square-check', idea: 'lightbulb', rutina: 'repeat' };

  let index = null, indexAt = 0, indexWrites = 0, changes = 0;
  document.addEventListener('panel:changed', () => { changes++; });
  const generation = () => api.writes + changes;
  async function loadIndex() {
    const current = generation();
    if (index && indexWrites === current && Date.now() - indexAt < 120000) return index;
    const data = await api('/api/palette/index', { quiet: true });
    if (current === generation()) {
      index = data;
      indexAt = Date.now();
      indexWrites = current;
    }
    return data;
  }

  function candidates(idx) {
    const out = ACTIONS.map((a) => ({ group: 'Acciones', label: a.label, sub: a.words, icon: a.icon, keys: a.keys, run: a.run, boost: 6 }));
    if (!idx) return out;
    idx.notes.forEach((n) => out.push({ group: 'Notas', label: n.title, sub: n.category, icon: 'notebook-pen', href: `/?note=${encodeURIComponent(n.id)}`, run: go(`/?note=${encodeURIComponent(n.id)}`) }));
    // Tareas: las del contexto activo (con «Todo», todas); lo demás no se filtra
    idx.items.filter((i) => !window.Ctx || Ctx.match(i)).forEach((i) => out.push({ group: { tarea: 'Tareas', idea: 'Ideas', rutina: 'Rutinas' }[i.type] || 'Tareas', label: i.text,
      sub: i.done ? 'hecha' : i.origin === 'nota' ? 'en una nota' : '', icon: ITEM_ICON[i.type] || 'square-check', href: `/tareas?item=${i.id}`, run: go(`/tareas?item=${i.id}`), penalty: i.done ? 4 : 0 }));
    idx.events.forEach((e) => out.push({ group: 'Eventos', label: e.title,
      sub: new Date(e.start.slice(0, 10) + 'T00:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }) + (e.start.length > 10 ? ` · ${e.start.slice(11, 16)}` : ''),
      icon: 'calendar', href: `/calendario?dia=${e.start.slice(0, 10)}`, run: go(`/calendario?dia=${e.start.slice(0, 10)}`) }));
    (idx.asignaturas || []).forEach((a) => {
      out.push({ group: 'Universidad', label: `${a.codigo} · ${a.nombre}`, sub: 'asignatura', icon: 'school', run: go(`/universidad?asignatura=${a.id}`) });
      out.push({ group: 'Cuadernos', label: `Cuaderno de ${a.nombre}`, sub: a.codigo, icon: 'notebook-text', run: go(`/universidad?asignatura=${a.id}&pestana=cuaderno`), penalty: 1 });
      if (a.carpeta) out.push({ group: 'Abrir carpeta', label: `Abrir la carpeta de ${a.codigo}`, sub: a.nombre, icon: 'folder-open', run: () => Ctx.openFolder('asignatura', a.id) });
    });
    (idx.temas || []).forEach((t) => {
      if (t.abrible) out.push({ group: 'Abrir tema', label: `${t.codigo} · ${t.titulo}`, sub: 'abrir el archivo o la carpeta', icon: 'folder-open', run: () => Ctx.openFolder('tema', t.id), penalty: 1 });
      else out.push({ group: 'Universidad', label: `${t.codigo} · ${t.titulo}`, sub: 'tema', icon: 'book-open', run: go(`/universidad?asignatura=${t.asignatura_id}`), penalty: 1 });
    });
    (idx.proyectos || []).forEach((p) => {
      out.push({ group: 'Proyectos', label: p.nombre, sub: `#${p.slug}`, icon: 'rocket', run: go(`/proyectos/${encodeURIComponent(p.slug)}`) });
      out.push({ group: 'Cuadernos', label: `Cuaderno de ${p.nombre}`, sub: `#${p.slug}`, icon: 'notebook-text', run: go(`/proyectos/${encodeURIComponent(p.slug)}?pestana=cuaderno`), penalty: 1 });
      if (p.carpeta) out.push({ group: 'Abrir carpeta', label: `Abrir la carpeta de ${p.nombre}`, sub: `#${p.slug}`, icon: 'folder-open', run: () => Ctx.openFolder('proyecto', p.id) });
    });
    idx.meals.forEach((m) => out.push({ group: 'Platos', label: m.nombre, sub: m.franja, icon: 'utensils-crossed', run: go(`/comidas/?plato=${m.id}`) }));
    return out;
  }

  /* Texto completo (F-3): lo que no sale por el título, sacado del índice único (/api/search) */
  const FTS_GROUPS = [['notes', 'notebook-pen'], ['items', null], ['resources', null], ['events', 'calendar'], ['cuadernos', 'notebook-text']];
  const FTS_MAX = 6;
  const marked = (t, [o, c]) => escapeHtml(String(t || '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a).replace(/[#*_`>|~]+/g, ' ').replace(/\s+/g, ' ').trim()).split(o).join('<mark>').split(c).join('</mark>');
  function ftsRows(data) {
    const m = data.marks || ['\u0002', '\u0003'];
    const rows = [];
    FTS_GROUPS.forEach(([k, groupIcon]) => (data[k] || []).forEach((x) => {
      const ic = groupIcon || (k === 'items' ? ITEM_ICON[x.type] || 'square-check' : x.resource_type === 'youtube' ? 'youtube' : 'globe');
      const label = k === 'items' ? x.text : x.title || x.url || '';
      const snip = x.snippet && x.snippet.includes(m[0]) ? x.snippet : '';
      rows.push({ group: 'Dentro del texto', label, icon: ic, href: x.href, run: go(x.href),
        subHtml: snip ? marked(snip, m) : escapeHtml({ notes: x.category, items: x.done ? 'hecha' : '', resources: x.channel || x.category, events: (x.start || '').slice(0, 10), cuadernos: 'cuaderno' }[k] || '') });
    }));
    return rows;
  }
  function search(all, q, fts) {
    if (!q.trim()) return all.filter((c) => c.group === 'Acciones');
    const found = all.map((c) => ({ c, s: Math.max(fuzzyScore(q, c.label) * 1.2, fuzzyScore(q, c.sub || '') * 0.5) + (c.boost || 0) - (c.penalty || 0) }))
      .filter((r) => r.s > (r.c.boost || 0) - (r.c.penalty || 0)).sort((a, b) => b.s - a.s).slice(0, 60).map((r) => r.c);
    // Cada grupo junto (en el orden de su mejor resultado): sin juntarlos, «Acciones» o «Platos» salían dos veces
    const byGroup = new Map();
    found.forEach((c) => { if (!byGroup.has(c.group)) byGroup.set(c.group, []); byGroup.get(c.group).push(c); });
    const grouped = [...byGroup.values()].flat();
    // Lo de «Dentro del texto» va tras los ~12 mejores, sin partir un grupo corto
    let cut = Math.min(12, grouped.length);
    while (cut < grouped.length && cut < 20 && grouped[cut].group === grouped[cut - 1].group) cut++;
    if (cut < grouped.length && grouped[cut].group === grouped[cut - 1].group) cut = 12;  // grupo largo: se parte a los 12
    const seen = new Set(grouped.map((c) => c.href).filter(Boolean));
    const inText = fts.q === q.trim() ? fts.rows.filter((r) => !seen.has(r.href)).slice(0, FTS_MAX) : [];
    return [...grouped.slice(0, cut), ...inText, ...grouped.slice(cut)];
  }

  let dlg = null;
  function open() {
    if (dlg?.open) { dlg.querySelector('input').select(); return; }
    dlg = document.createElement('dialog');
    dlg.className = 'modal palette';
    dlg.setAttribute('aria-label', 'Paleta de comandos');
    dlg.innerHTML = `<div class="palette-search">${icon('search')}
        <label class="sr-only" for="paletteInput">Buscar notas, tareas, eventos, platos o acciones</label>
        <input id="paletteInput" class="palette-input" type="search" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Buscar o ejecutar una acción…"
          role="combobox" aria-expanded="true" aria-controls="paletteList" aria-autocomplete="list">
        <button type="button" class="btn btn-ghost btn-sm palette-dismiss" aria-label="Cerrar la paleta" data-close>Cerrar</button>
        <kbd class="hide-mobile">Esc</kbd></div>
      <ul class="palette-list" id="paletteList" role="listbox" aria-label="Resultados"></ul>
      <div class="palette-foot tiny muted">
        <span class="hide-mobile">${kbd('↑ ↓')} Moverse &nbsp; ${kbd('Intro')} Abrir</span>
        <a class="palette-all" href="/buscar">${icon('file-search', 'icon-sm')}<span>Buscar con filtros</span><span class="hide-mobile">${kbd('Ctrl Intro')}</span></a>
      </div>`;
    document.body.appendChild(dlg);
    wireAllDialogs();
    const dialog = dlg;
    const more = dialog.querySelector('.palette-all');
    const input = dialog.querySelector('input'), list = dialog.querySelector('ul');
    // La consulta y sus fragmentos solo viven mientras esté abierta esta paleta.
    let fts = { q: '', rows: [] }, ftsTimer, seq = 0, pending = false, failed = false;
    let all = candidates(null), shown = [], active = 0;
    // La selección viaja entre filas (Mov.glide) en vez de saltar
    const pill = window.Mov ? Mov.glide(list, { className: 'glide-pill pick-pill' }) : null;
    if (pill) list.classList.add('has-glide');
    function select(i, scroll = true) {
      list.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
      active = i;
      const row = list.querySelector(`#pal-${i}`);
      row?.setAttribute('aria-selected', 'true');
      if (row) input.setAttribute('aria-activedescendant', row.id);
      else input.removeAttribute('aria-activedescendant');
      if (scroll) row?.scrollIntoView({ block: 'nearest' });
      pill?.to(row);
    }
    const paint = (preserve = false) => {
      const current = preserve && shown[active];
      shown = search(all, input.value, fts);
      if (current && shown.includes(current)) active = shown.indexOf(current);
      active = Math.min(active, Math.max(0, shown.length - 1));
      const empty = pending ? 'Buscando en el texto…' : failed ? 'No se pudo buscar en el texto. Prueba de nuevo.' : `Sin coincidencias para «${input.value}»`;
      let last = '';
      const pintar = () => { list.innerHTML = shown.length ? shown.map((c, i) => {
        const head = c.group !== last ? `<li class="palette-group" role="presentation">${escapeHtml(c.group)}</li>` : '';
        last = c.group;
        return `${head}<li role="option" id="pal-${i}" class="palette-row" data-i="${i}" data-key="${escapeHtml(c.group + '|' + c.label)}" aria-selected="false">
          <span class="palette-icon" aria-hidden="true">${icon(c.icon, 'icon-sm')}</span>
          <span class="row-main"><span class="row-title">${escapeHtml(c.label)}</span>${c.subHtml ? `<span class="row-sub">${c.subHtml}</span>` : c.sub && c.group !== 'Acciones' ? `<span class="row-sub">${escapeHtml(c.sub)}</span>` : ''}</span>
          ${c.keys ? `<span class="palette-keys">${kbd(c.keys)}</span>` : ''}</li>`;
      }).join('') : `<li class="palette-empty small muted">${escapeHtml(empty)}</li>`; };
      // Al escribir, lo que sigue coincidiendo viaja a su sitio nuevo y lo que entra sube (Mov.flipList)
      if (window.Mov) Mov.flipList(list, '.palette-row', (el) => el.dataset.key, pintar); else pintar();
      select(active);
      list.setAttribute('aria-busy', String(pending));
    };
    const run = (i) => { const c = shown[i]; if (!c) return; closeModal(dialog); setTimeout(() => c.run(), 0); };
    input.addEventListener('input', () => {
      clearTimeout(ftsTimer);
      const my = ++seq;
      const q = input.value.trim();
      more.href = q ? `/buscar?q=${encodeURIComponent(q)}` : '/buscar';
      more.querySelector('span').textContent = q ? 'Ver todos los resultados' : 'Buscar con filtros';
      active = 0;
      pending = q.length >= 2 && q !== fts.q;
      failed = false;
      paint();
      if (!pending) return;
      ftsTimer = setTimeout(async () => {
        const ctx = window.Ctx?.active() || 'todo';
        const params = new URLSearchParams({ q, limit: 4, contexto: ctx });
        const data = await api(`/api/search?${params}`, { quiet: true }).catch(() => null);
        if (!dialog.open || my !== seq) return;
        pending = false;
        failed = !data;
        if (data) fts = { q, rows: ftsRows(data) };
        paint(true);
      }, 180);
    });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal(dialog);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (shown.length) select((active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey || !shown.length) more.click();
        else run(active);
      }
    });
    list.addEventListener('click', (e) => { const r = e.target.closest('[data-i]'); if (r) run(Number(r.dataset.i)); });
    list.addEventListener('mousemove', (e) => { const r = e.target.closest('[data-i]'); if (r && Number(r.dataset.i) !== active) select(Number(r.dataset.i), false); });
    openModal(dialog, { focus: 'input', onClose: () => {
      clearTimeout(ftsTimer);
      pill?.destroy();
      dialog.remove();
      if (dlg === dialog) dlg = null;
    } });
    paint();
    loadIndex().then((idx) => { if (dialog.open) { all = candidates(idx); if (input.value.trim()) paint(); } }).catch(() => {});
  }

  /* ---------- Atajos: Ctrl+K (paleta) y «G + letra» ---------- */
  const GOTO = { h: '/hoy', c: '/calendario', u: '/rutinas', o: '/', i: '/inbox', t: '/tareas', a: '/universidad', p: '/proyectos', m: '/comidas/', d: '/economia', b: '/vault',
    r: '/revision', n: '/?nueva=1' };

  /* ---------- «?»: ayuda de atajos (los de siempre y los de la página) ---------- */
  const k = (...keys) => keys.map((x) => `<kbd>${x}</kbd>`).join(' ');
  const LIST_KEYS = [[k('Intro'), 'Editar la tarjeta con el foco'], [k('E'), 'Añadir un paso (con el ratón encima)'],
    [k('X'), 'Seleccionar (Ctrl + clic, Mayús + clic para un tramo)'], [`${k('Ctrl')} ${k('A')}`, 'Seleccionar todo con sus pasos'],
    [`${k('Ctrl')} ${k('C')}`, 'Copiar la selección en orden'], [`${k('Alt')} + flechas`, 'Mover, meter como paso o sacar']];
  const PAGE_KEYS = {
    'page-calendario': ['Calendario', [[`${k('←')} ${k('→')}`, 'Anterior / siguiente'], [k('T'), 'Volver a hoy'],
      [`${k('D')} ${k('3')} ${k('S')} ${k('M')} ${k('A')}`, 'Día, 3 días, semana, mes, agenda'], [k('N'), 'Nuevo evento escribiendo'],
      [`${k('Ctrl')} ${k('Intro')}`, 'Guardar en el editor']]],
    'page-tareas': ['Tareas', [[k('R'), 'Cambiar entre lista, cuadrícula y mapa'], [`${k('Mayús')} + flechas`, 'Cambiar el tamaño de la tarjeta (en cuadrícula)'], ...LIST_KEYS]],
    'page-inbox': ['Inbox y tablero', [...LIST_KEYS, [`${k('V')} ${k('H')}`, 'Seleccionar / desplazar el tablero'],
      [`${k('1')}…${k('9')}`, 'Herramientas del tablero, en el orden de su barra'],
      [`${k('/')}`, 'Acciones del tablero con buscador (con el tablero enfocado; «?» enseña sus atajos)'],
      [`${k('Ctrl')} ${k('Z')}`, 'Deshacer en el tablero'], [k('F'), 'Tablero a pantalla completa (otra vez, o Esc, para salir)'], [`${k('Shift')} ${k('1')}`, 'Ajustar el tablero a la pantalla']]],
    'page-rutinas': ['Rutinas', [[`${k('Ctrl')} ${k('Intro')}`, 'Guardar el formulario']]],
    'page-notas': ['Notas', [[k('/'), 'Buscar una nota'], [k('Esc'), 'Salir de la edición']]],
    'page-proyectos': ['Proyectos', [[k('N'), 'Nuevo proyecto (o nueva tarea dentro de uno)'], [k('/'), 'Buscar y filtrar'],
      [k('V'), 'Cambiar de vista: tarjetas, tablero, cronología (o lista, dentro de un proyecto)'], [`${k('1')}…${k('8')}`, 'Pestañas de un proyecto'],
      [`${k('↑')} ${k('↓')}`, 'Moverse por las tareas (desde la búsqueda, ↓ entra en la lista)'], [k('Intro'), 'Abrir la ficha de la tarea'],
      [k('Espacio'), 'Marcar hecha o pendiente'], [k('E'), 'Añadir una subtarea'], [k('C'), 'Copiar el texto (Ctrl + C: con sus subtareas)'],
      [k('H'), 'Mandar al historial una tarea hecha (o devolverla)'], [`${k('Mayús')} ${k('H')}`, 'Todas las hechas al historial'],
      [k('Supr'), 'Borrar la tarea (se puede deshacer)'], [`${k('Ctrl')} ${k('V')}`, 'Pegar una lista: una tarea por línea'],
      [k('X'), 'Seleccionar la tarea (y luego clic, Mayús + clic para un tramo)'], [`${k('Ctrl')} ${k('A')}`, 'Seleccionar todas con sus subtareas'],
      [`${k('Alt')} + flechas`, 'Mover la tarea (con el foco en su asa)'], [k('Esc'), 'Cerrar la ficha o terminar la selección']]],
  };
  function help() {
    if (document.querySelector('dialog[open]')) return;
    const cap = (window.Prefs?.get('capture-key', 'c') || 'c').toUpperCase();
    const page = Object.keys(PAGE_KEYS).find((c) => document.body.classList.contains(c))
      || (document.body.dataset.section === 'notas' ? 'page-notas' : null);
    const rows = (list) => list.map(([keys, what]) => `<dt>${keys}</dt><dd>${what}</dd>`).join('');
    const go = [['H', 'Hoy'], ['C', 'Calendario'], ['U', 'Rutinas'], ['T', 'Tareas'], ['A', 'Universidad'], ['P', 'Proyectos'], ['I', 'Inbox'], ['O', 'Notas'], ['N', 'Nota nueva'],
      ['M', 'Comidas'], ['D', 'Economía'], ['B', 'Baúl'], ['E', 'Estudio'], ['R', 'Revisión']];
    const d = document.createElement('dialog');
    d.className = 'modal modal-sm keys-help';
    d.setAttribute('aria-labelledby', 'keysHelpTitle');
    d.innerHTML = `<div class="modal-header"><h2 id="keysHelpTitle">Atajos de teclado</h2>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body stack">
        ${page ? `<section><h3>${PAGE_KEYS[page][0]}</h3><dl class="keys-list">${rows(PAGE_KEYS[page][1])}</dl></section>` : ''}
        <section><h3>En todo el panel</h3><dl class="keys-list">${rows([[`${k('Ctrl')} ${k('K')}`, 'Buscar e ir a cualquier sitio'],
          [k(cap), 'Captura rápida'], [`${k('Ctrl')} ${k('.')}`, 'Plegar o desplegar el menú'], [k('?'), 'Esta ayuda']])}</dl></section>
        <section><h3>${k('G')} y una letra para ir a…</h3><dl class="keys-list keys-go">${rows(go.map(([l, w]) => [k(l), w]))}</dl></section>
      </div>`;
    document.body.appendChild(d);
    wireAllDialogs?.();
    openModal(d, { onClose: () => d.remove() });
  }
  let gAt = 0;
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    const t = e.target;
    const typing = /^(input|textarea|select)$/i.test(t.tagName || '') || t.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if (e.key === '?') { e.preventDefault(); help(); return; }
    const k = e.key.toLowerCase();
    if (gAt && Date.now() - gAt < 1200 && GOTO[k]) { e.preventDefault(); gAt = 0; location.href = GOTO[k]; return; }
    gAt = k === 'g' ? Date.now() : 0;
  });

  window.Palette = { open, ACTIONS, help };
})();
