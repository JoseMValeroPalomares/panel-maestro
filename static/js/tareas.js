/* ==========================================================================
   tareas.js — centro de gestión de tareas e ideas: el mismo componente del
   Inbox (item-list.js) a ancho completo, con filtros y selección.
   ========================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  /* Contexto de esta página (Prefs `tareas.contexto`): Tareas es sobre todo para lo puntual («limpiar la habitación»,
     «recoger el paquete antes del viernes»), así que empieza en «Puntual» y no cambia el contexto del resto del panel */
  const CKEY = 'tareas.contexto';
  const CTXS = ['puntual', 'universidad', 'proyectos', 'todo'];
  const tctx = () => { const v = Prefs.get(CKEY, 'puntual'); return CTXS.includes(v) ? v : 'puntual'; };
  const captureForm = $('tareasCapture');
  const ponDonde = () => { if (tctx() === 'todo') delete captureForm.dataset.where; else captureForm.dataset.where = tctx(); };

  /* Lo puntual por fechas (con alguna fecha puesta): Hoy (y lo atrasado) · Esta semana · Antes de… (fecha límite) ·
     Más adelante · Sin fecha. Soltar en otro grupo le cambia la fecha */
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dia = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
  const hoy = () => iso(dia(0));
  // Hasta el domingo; el fin de semana, hasta el domingo siguiente (si no, «esta semana» se quedaría en nada)
  const finSemana = () => { const dow = (dia(0).getDay() + 6) % 7; return iso(dia(6 - dow + (dow >= 5 ? 7 : 0))); };
  const NOMBRE = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric' });
  const corto = (s) => new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric' }).format(new Date(`${s}T12:00`));
  function bloqueDe(it) {
    const d = it.due_date;
    if (!d) return 'sin';
    if (d <= hoy()) return 'hoy';
    if (it.limite) return 'antes';
    return d <= finSemana() ? 'semana' : 'luego';
  }
  const SUBS = () => [
    { key: 'hoy', titulo: 'Hoy', icono: 'sun', siempre: true, vacio: 'Suelta aquí para hacerla hoy' },
    { key: 'semana', titulo: 'Esta semana', icono: 'calendar-days', meta: `hasta el ${corto(finSemana())}`, vacio: 'Suelta aquí y elige el día' },
    { key: 'antes', titulo: 'Antes de…', icono: 'hourglass', meta: 'fecha límite', vacio: 'Suelta aquí y elige el límite' },
    { key: 'luego', titulo: 'Más adelante', icono: 'calendar-range' },
    { key: 'sin', titulo: 'Sin fecha', icono: 'inbox', siempre: true, vacio: 'Suelta aquí para quitarle la fecha' },
  ];
  const porFecha = (a, b) => (a.due_date || '9').localeCompare(b.due_date || '9') || (a.due_time || '99').localeCompare(b.due_time || '99');
  const conFechas = (v) => v.filters.status !== 'done' && ['puntual', 'todo'].includes(v.filters.contexto)
    && Items.state.items.some((it) => !it.parent_id && it.origin === 'inbox' && it.due_date && v.matches(it));

  // Elegir el día al soltar en «Esta semana», «Antes de…» o «Más adelante»; Esc deja la tarea como estaba
  function elegirDia(id, key) {
    const li = document.querySelector(`.il-item[data-id="${id}"]`) || document.querySelector(`.il-subgroup[data-sub="${key}"]`);
    const dias = [];
    if (key === 'semana') for (let n = 1; iso(dia(n)) <= finSemana(); n++) dias.push([iso(dia(n)), n === 1 ? `Mañana (${NOMBRE.format(dia(n))})` : NOMBRE.format(dia(n))]);
    if (key === 'antes') {
      for (let n = 1; n <= 7; n++) dias.push([iso(dia(n)), `Antes del ${NOMBRE.format(dia(n))}`]);
      const fin = new Date(dia(0).getFullYear(), dia(0).getMonth() + 1, 0, 12);
      if (iso(fin) > iso(dia(7))) dias.push([iso(fin), `Antes de fin de mes (${NOMBRE.format(fin)})`]);
    }
    if (key === 'luego') {
      const lunes = dia(((8 - dia(0).getDay()) % 7) || 7);
      while (iso(lunes) <= finSemana()) lunes.setDate(lunes.getDate() + 7);
      dias.push([iso(lunes), `El lunes ${lunes.getDate()}`]);
      const dos = new Date(lunes); dos.setDate(dos.getDate() + 7);
      dias.push([iso(dos), `El lunes ${dos.getDate()}`]);
      const mes = new Date(dia(0).getFullYear(), dia(0).getMonth() + 1, 1, 12);
      dias.push([iso(mes), `El 1 de ${mes.toLocaleDateString('es-ES', { month: 'long' })}`]);
    }
    return new Promise((resolve) => {
      // onClose va antes que el onClick de lo elegido: se espera un instante para saber si se eligió algo
      openMenu(li.querySelector?.(':scope > .il-row') || li, dias.map(([d, label]) => ({ label: label[0].toUpperCase() + label.slice(1), icon: key === 'antes' ? 'hourglass' : 'calendar', onClick: () => resolve(d) })),
        { align: 'start', onClose: () => setTimeout(() => resolve(null)) });
    });
  }
  async function alSoltar(id, key) {
    const it = Items.get(id);
    if (!it) return;
    if (key === 'sin') { await Items.update(id, { due_date: '' }); return; }
    if (key === 'hoy') { await Items.update(id, { due_date: hoy(), limite: false }); return; }
    if (key === 'antes' && it.due_date && it.due_date > hoy()) { await Items.update(id, { limite: true }); return; }
    const d = await elegirDia(id, key);
    if (!d) { view.render(); return; }
    await Items.update(id, { due_date: d, limite: key === 'antes' });
  }

  const view = ItemList.mount($('itemList'), {
    variant: 'page', onRender: TareasGrid.layout, menuItems: TareasGrid.menuItems, libre: TareasGrid.libre,
    filters: { contexto: tctx() }, titulos: { inbox: 'Tareas' }, iconos: { inbox: 'list-todo' },
    subgrupos: { grupo: 'inbox', lista: SUBS, de: bloqueDe, alSoltar, activo: conFechas,
      orden: (a, b) => (a.due_date || b.due_date ? porFecha(a, b) : 0) },
  });
  ponDonde();
  Ctx.mount($('tareasCtx'), { valor: tctx, cambiar: (c) => { Prefs.set(CKEY, c); ponDonde(); view.setFilters({ contexto: c }); } });
  Prefs.ready.then(() => { ponDonde(); if (view.filters.contexto !== tctx()) view.setFilters({ contexto: tctx() }); }).catch(() => {});
  TareasGrid.init();
  ItemList.wireStatus(view, document.querySelector('.status-seg'));

  // Móvil: con tareas en la lista, la captura se pliega en un botón (items.css); tocarlo la abre y queda abierta.
  // Escape con el campo vacío la vuelve a plegar. En escritorio el botón no se ve y esto no cambia nada
  const panel = document.querySelector('.tareas .capture-panel');
  const openBtn = $('captureOpen');
  const captureText = $('tareasCapture-text');
  const syncCapture = () => document.querySelector('.tareas').classList.toggle('has-items', Items.state.items.length > 0);
  const setCaptureOpen = (open) => { panel.classList.toggle('is-open', open); openBtn.setAttribute('aria-expanded', String(open)); };
  openBtn.addEventListener('click', () => { setCaptureOpen(true); captureText.focus(); });
  captureText.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || captureText.value || !panel.classList.contains('is-open')) return;
    setCaptureOpen(false);
    if (openBtn.offsetParent) openBtn.focus();  // solo se ve en el móvil con tareas
  });
  document.addEventListener('items:changed', syncCapture);
  // «C» escribe aquí: lo nuevo va a Tareas con el contexto de esta página
  capturaAqui(() => { if (!captureText.offsetParent) setCaptureOpen(true); return enfocarCaptura(captureText); });
  Items.ready().then(syncCapture).catch(() => {});

  // Tipo y categoría se recuerdan (Prefs 'tareas-filters'), salvo al llegar con ?item= (hay que ver esa tarea)
  const FKEY = 'tareas-filters';
  const remember = () => Prefs.set(FKEY, { type: view.filters.type, category: view.filters.category });
  const paintType = (t) => document.querySelectorAll('[data-type-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.typeFilter === t)));
  document.querySelectorAll('[data-type-filter]').forEach((b) => b.addEventListener('click', () => {
    paintType(b.dataset.typeFilter);
    view.setFilters({ type: b.dataset.typeFilter });
    remember();
    paintFilterCount();
  }));

  let timer;
  $('taskSearch').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { view.setFilters({ q: e.target.value.trim() }); paintFilterCount(); }, 120);
  });

  // Móvil: tipo y categoría van plegados tras «Filtros»; el botón dice cuántos hay puestos
  const bar = document.querySelector('.task-filters');
  $('filtersToggle').addEventListener('click', () => {
    const open = !bar.classList.contains('is-open');
    bar.classList.toggle('is-open', open);
    $('filtersToggle').setAttribute('aria-expanded', String(open));
  });
  function paintFilterCount() {
    const n = (view.filters.type && view.filters.type !== 'all' ? 1 : 0) + (view.filters.category ? 1 : 0);
    $('filtersCount').textContent = String(n);
    $('filtersCount').hidden = !n;
    $('filtersToggle').setAttribute('aria-label', n ? `Filtros (${n} puestos)` : 'Filtros');
  }
  document.addEventListener('items:changed', paintFilterCount);

  // Categorías: las del Inbox/Ideas y las de las notas con casillas (área y área - sub)
  const sel = $('catFilter');
  function paintCategories() {
    const set = new Set();
    Items.state.items.forEach((it) => {
      if (it.category) set.add(it.category);
      if (it.origin === 'nota' && it.note_category) {
        const parts = it.note_category.replace(/->/g, ' - ').split(/\s+-\s+/).filter(Boolean);
        parts.forEach((_, i) => set.add(parts.slice(0, i + 1).join(' - ')));
      }
    });
    const current = sel.value;
    sel.innerHTML = '<option value="">Todas las categorías</option>' + [...set].sort((a, b) => a.localeCompare(b, 'es'))
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    sel.value = set.has(current) ? current : '';
  }
  sel.addEventListener('change', () => { view.setFilters({ category: sel.value }); remember(); paintFilterCount(); });
  document.addEventListener('items:changed', paintCategories);
  if (!new URLSearchParams(location.search).get('item')) {
    Promise.all([Prefs.ready, Items.ready()]).then(() => {
      const f = Prefs.get(FKEY, null);
      if (!f) return;
      const type = document.querySelector(`[data-type-filter="${f.type}"]`) ? f.type : 'all';
      paintCategories();
      const category = [...sel.options].some((o) => o.value === f.category) ? f.category : '';
      sel.value = category;
      paintType(type);
      view.setFilters({ type, category });
      paintFilterCount();
    }).catch(() => {});
  }

  // Lista o cuadrícula (Prefs 'tareas-view'): solo cambia el dibujo, las tarjetas son las mismas
  const VKEY = 'tareas-view';
  const savedView = () => (Prefs.get(VKEY) === 'matriz' ? 'matriz' : 'lista');
  function paintView(mode) {
    document.querySelector('.tareas').classList.toggle('is-matrix', mode === 'matriz');
    document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === mode)));
    TareasGrid.layout();
  }
  function setView(mode) {
    paintView(mode);
    Prefs.set(VKEY, mode);
  }
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  paintView(savedView());
  Prefs.ready.then(() => paintView(savedView())).catch(() => {});

  // R cambia de vista (rejilla.js: respeta G + R, campos y diálogos; en el móvil no hay cuadrícula)
  Rejilla.teclaR(() => setView(document.querySelector('.tareas').classList.contains('is-matrix') ? 'lista' : 'matriz'),
    { cuando: () => !!document.querySelector('.view-seg').offsetParent });

  $('btnSelect').addEventListener('click', () => {
    if (view.selectMode) view.clearSelection();
    else { view.selectMode = true; view.render(); }
  });
  document.addEventListener('items:rendered', () => $('btnSelect').setAttribute('aria-pressed', String(view.selectMode)));

  // /tareas?item=N (enlace desde una nota, la paleta o el calendario): se muestra y se resalta
  const wanted = Number(new URLSearchParams(location.search).get('item'));
  if (wanted) {
    const reveal = () => {
      const it = Items.get(wanted);
      if (!it) return false;
      if (it.done && view.filters.status === 'pending') {
        document.querySelector('.status-seg [data-status="all"]')?.click();
      }
      const li = view.reveal(wanted);
      if (!li) return true;
      li.scrollIntoView({ block: 'center', behavior: 'smooth' });
      li.focus({ preventScroll: true });
      view.flash(wanted);
      return true;
    };
    Items.ready().then(() => { if (!reveal()) toast('Ese elemento ya no existe', { type: 'info' }); });
  }
})();
