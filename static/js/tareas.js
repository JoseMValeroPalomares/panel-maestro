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
  let modo = 'lista', contextoGrafo = 'todo';
  const tctx = () => { if (modo === 'mapa') return contextoGrafo; const v = Prefs.get(CKEY, 'puntual'); return CTXS.includes(v) ? v : 'puntual'; };
  const captureForm = $('tareasCapture');
  const ponDonde = () => {
    captureForm.dataset.predeterminado = tctx() === 'todo' ? Ctx.forNew() : tctx();
    captureForm.setWhere(captureForm.dataset.predeterminado);
  };

  /* Categorías: cada una es un título con sus tareas debajo; las que no tienen van arriba, en «Sin categoría». Solo
     para lo suelto (Puntual o Todo): lo de un proyecto o una asignatura lleva las categorías de allí. */
  const suelta = (it) => !it.proyecto_id && !it.asignatura_id && it.origin !== 'nota';
  // En «Todo», lo de un proyecto o una asignatura va en un bloque con su nombre, después de las categorías
  const catKey = (it) => {
    if (it.proyecto_id) return `p${it.proyecto_id}`;
    if (it.asignatura_id) return `a${it.asignatura_id}`;
    const c = it.seccion_id && Categorias.get(it.seccion_id);
    return c && !c.proyecto_id && !c.asignatura_id ? `c${c.id}` : 'c0';
  };
  const SUBS_CAT = () => {
    const cats = Categorias.de({});
    return [
      { key: 'c0', titulo: cats.length ? 'Sin categoría' : 'Tareas', icono: 'inbox', siempre: !cats.length, sinTitulo: !cats.length,
        vacio: cats.length ? 'Suelta aquí para sacarla de su categoría' : 'Nada pendiente. Crea una categoría para agrupar tareas debajo.' },
      ...cats.map((c) => ({ key: `c${c.id}`, titulo: c.nombre, icono: 'folder', siempre: true, menu: true, mas: true,
        vacio: 'Arrastra aquí tareas para meterlas en esta categoría' })),
      ...Ctx.data.proyectos.map((p) => ({ key: `p${p.id}`, titulo: p.nombre, icono: 'rocket', vacio: 'Solo tareas de este proyecto' })),
      ...Ctx.data.asignaturas.map((a) => ({ key: `a${a.id}`, titulo: a.nombre, icono: 'graduation-cap', vacio: 'Solo tareas de esta asignatura' })),
    ];
  };
  async function soltarEnCategoria(id, key) {
    const it = Items.get(id);
    if (!it) return;
    if (!key.startsWith('c')) { toast('Para llevarla a un proyecto o asignatura, cambia «Dónde» en la tarea', { type: 'info' }); view.render(); return; }
    if (!suelta(it)) {
      toast('Es de un proyecto o de una asignatura: su categoría se elige allí', { type: 'info' });
      view.render();
      return;
    }
    await Items.update(id, { seccion_id: Number(key.slice(1)) || 0 });
  }
  const llevarA = (it, boton) => {
    if (!suelta(it)) { toast('Es de un proyecto o de una asignatura: su categoría se elige allí', { type: 'info' }); return; }
    Categorias.elegir(boton, {}, { actual: it.seccion_id, ids: [it.id] });
  };

  const view = ItemList.mount($('itemList'), {
    variant: 'page', onRender: TareasGrid.layout, menuItems: it => [
      { label: 'Ver detalle', icon: 'panel-right', onClick: () => vistas.abrir(it.id, $('itemList').querySelector(`[data-id="${it.id}"]`)) },
      ...(!it.parent_id && suelta(it) ? [{ label: 'Llevar a una categoría…', icon: 'folder-input',
        onClick: () => llevarA(it, $('itemList').querySelector(`.il-item[data-id="${it.id}"] .il-row`) || $('tNuevaCat')) }] : []),
      ...TareasGrid.menuItems(it),
    ], libre: TareasGrid.libre,
    filters: { contexto: tctx(), type: new URLSearchParams(location.search).get('item') ? 'all' : 'tarea' }, tiposBase: ['tarea', 'idea'],
    titulos: { inbox: 'Tareas' }, iconos: { inbox: 'list-todo' },
    sinCabecera: ['inbox', 'nota', 'ideas'],
    subgrupos: { grupo: 'inbox', porCategoria: () => true,
      lista: SUBS_CAT, de: catKey, alSoltar: soltarEnCategoria,
      activo: (v) => ['puntual', 'todo'].includes(v.filters.contexto),
      menu: (key, boton) => Categorias.menu(boton, Number(key.slice(1))),
      nueva: (key) => { mostrarAlta(); captureForm.setCategoria?.(Number(key.slice(1)) || null); },
    },
  });
  $('tNuevaCat').addEventListener('click', async () => {
    const ids = view.selectMode ? [...view.selected].filter((id) => { const it = Items.get(id); return it && !it.parent_id && suelta(it); }) : [];
    const c = await Categorias.crear({}, { mover: ids });
    if (!c) return;
    if (ids.length) view.clearSelection();
    view.render();
  });
  ponDonde();
  const vistas = TareasVistas(view);
  const tablero = TareasTablero({ vista: view, vistas, bloques: SUBS_CAT, bloqueDe: catKey, soltarEnCategoria });
  const contexto = Ctx.mount($('tareasCtx'), { valor: tctx, cambiar: c => {
    if (modo === 'mapa') contextoGrafo = c;
    else Prefs.set(CKEY, c);
    ponDonde(); view.setFilters({ contexto: c }); contar();
  } });
  Prefs.ready.then(() => { ponDonde(); if (view.filters.contexto !== tctx()) view.setFilters({ contexto: tctx() }); }).catch(() => {});
  TareasGrid.init();
  TareasGrid.boton($('tRecolocar'));
  const contar = ItemList.wireStatus(view, document.querySelector('.status-seg'));

  // La misma ficha conserva lo escrito al abrir una tarea o cambiar de ancho.
  const panel = $('tAlta'), dialogo = $('tAltaHoja'), abrir = $('captureOpen');
  const titulo = $('tareasCapture-text'), pasos = panel.querySelector('[data-opt-pasos]');
  const ancho = matchMedia('(min-width: 1120px)');
  function colocarAlta() {
    if (ancho.matches) {
      if (dialogo.open) closeModal(dialogo);
      dialogo.before(panel);
      panel.hidden = false;
    } else {
      dialogo.append(panel);
      panel.hidden = false;
    }
  }
  colocarAlta();
  ancho.addEventListener('change', colocarAlta);
  function mostrarAlta() {
    if (!vistas.dejarDetalle()) return true;
    panel.hidden = false;
    if (!ancho.matches) openModal(dialogo, { focus: '#tareasCapture-text' });
    panel.querySelector('.t-campos').scrollTop = 0;
    return enfocarCaptura(titulo);
  }
  function ocultarAlta() {
    if (dialogo.open) closeModal(dialogo);
    else { panel.hidden = true; abrir.focus(); }
  }
  abrir.addEventListener('click', mostrarAlta);
  $('tOcultarAlta').addEventListener('click', ocultarAlta);
  pasos.addEventListener('input', () => {
    const n = pasos.value.split(/\r?\n/).filter(p => p.trim()).length;
    panel.querySelector('[data-total-pasos]').textContent = n ? plural(n, 'paso') : '';
  });
  captureForm.addEventListener('keydown', e => {
    if (e.key === 'Escape' && ancho.matches && !e.defaultPrevented) ocultarAlta();
  });
  captureForm.abrir = mostrarAlta;
  captureForm.alGuardar = otra => {
    panel.querySelector('.t-campos').scrollTop = 0;
    if (!otra && dialogo.open) closeModal(dialogo);
    else titulo.focus({ preventScroll: true });
  };
  capturaAqui(mostrarAlta);
  Items.ready().catch(() => {});

  // Tareas o ideas (botón «Ideas» junto a los contextos) se recuerda (Prefs 'tareas-filters'), salvo al llegar con
  // ?item= (hay que ver esa tarea). Lo que se crea en el formulario es de ese mismo tipo.
  const FKEY = 'tareas-filters';
  const remember = () => Prefs.set(FKEY, { type: view.filters.type });
  const ideasBtn = $('tIdeas');
  function ponTipo(t, guardar = true) {
    const tipo = t === 'idea' ? 'idea' : 'tarea';
    ideasBtn.setAttribute('aria-pressed', String(tipo === 'idea'));
    captureForm.setType?.(tipo);
    if (view.filters.type !== tipo) view.setFilters({ type: tipo });
    if (guardar) remember();
  }
  ideasBtn.addEventListener('click', () => ponTipo(view.filters.type === 'idea' ? 'tarea' : 'idea'));
  // Elegir un contexto vuelve a las tareas
  $('tareasCtx').addEventListener('click', (e) => { if (e.target.closest('[data-ctx]') && view.filters.type === 'idea') ponTipo('tarea'); });
  const contarIdeas = () => {
    const n = Items.state.items.filter((it) => it.type === 'idea' && !it.parent_id && !it.done && Ctx.match(it, view.filters.contexto)).length;
    ideasBtn.querySelector('[data-ideas-count]').textContent = n || '';
  };
  document.addEventListener('items:changed', contarIdeas);
  document.addEventListener('items:rendered', contarIdeas);
  // «/» busca aquí (en el resto del panel lleva a /buscar): va en captura para adelantarse al atajo global
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    const t = e.target;
    if (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName || '')) return;
    e.preventDefault();
    $('taskSearch').focus();
    $('taskSearch').select();
  }, true);
  $('taskSearch').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !e.target.value) return;
    e.preventDefault();
    e.stopPropagation();
    e.target.value = '';
    view.setFilters({ q: '' });
  });

  let timer;
  $('taskSearch').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { view.setFilters({ q: e.target.value.trim() }); }, 120);
  });

  if (!new URLSearchParams(location.search).get('item')) {
    Promise.all([Prefs.ready, Items.ready()]).then(() => {
      const f = Prefs.get(FKEY, null) || {};
      ponTipo(f.type, false);
    }).catch(() => {});
  }

  // El mapa arranca con todos los contextos (se ve de dónde sale cada cosa); el estado es el de la lista.
  const VKEY = 'tareas-view', modos = ['lista', 'matriz', 'tablero', 'mapa'];
  const vistaURL = new URLSearchParams(location.search).get('vista');
  const savedView = () => {
    const v = { grafo3d: 'mapa' }[vistaURL || Prefs.get(VKEY)] || vistaURL || Prefs.get(VKEY);  // el grafo 3D era el mapa
    return modos.includes(v) ? v : 'lista';
  };
  const VISTAS_MOVIL = [['lista', 'Lista', 'list'], ['tablero', 'Tablero', 'square-kanban'], ['mapa', 'Mapa', 'workflow']];  // allí no hay cuadrícula
  function paintView(nueva) {
    const grafo = nueva === 'mapa', enTablero = nueva === 'tablero';
    const cambio = grafo !== (modo === 'mapa') || enTablero !== (modo === 'tablero');
    modo = nueva;
    document.querySelector('.tareas').classList.toggle('is-matrix', modo === 'matriz');
    document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === modo)));
    const [, nombre, ico] = VISTAS_MOVIL.find(([k]) => k === modo) || VISTAS_MOVIL[0];
    $('tVistaMovil').innerHTML = icon(ico, 'icon-sm');
    $('tVistaMovil').setAttribute('aria-label', `Vista: ${nombre.toLowerCase()}`);
    tablero.mostrar(enTablero);
    if (cambio) {
      if (view.selectMode) view.clearSelection();
      contexto.paint();
      ponDonde();
      vistas.mostrar(grafo, enTablero ? tablero : null);
      view.setFilters({ contexto: tctx() });
      contar();
    }
    TareasGrid.layout();
  }
  function setView(v) {
    paintView(v);
    Prefs.set(VKEY, v);
    const url = new URL(location.href);
    if (url.searchParams.has('vista')) { url.searchParams.set('vista', v); history.replaceState(null, '', url); }
  }
  document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
  $('tVistaMovil').onclick = (e) => openMenu(e.currentTarget, VISTAS_MOVIL.map(([k, label, ico]) =>
    ({ label, icon: ico, checked: k === (modo === 'matriz' ? 'lista' : modo), onClick: () => setView(k) })));
  paintView(savedView());
  Prefs.ready.then(() => paintView(savedView())).catch(() => {});
  Rejilla.teclaR(dir => setView(Rejilla.rueda(Rejilla.ancho() ? modos : VISTAS_MOVIL.map(([k]) => k), modo, dir)), { movil: true });

  /* Un solo botón: la primera vez se eligen tareas una a una, la segunda se eligen todas las que se ven y la tercera
     se deja de elegir (Esc también) */
  const todasElegidas = () => {
    const ids = [...$('itemList').querySelectorAll('.il-item')].map((li) => Number(li.dataset.id));
    return ids.length > 0 && ids.every((id) => view.selected.has(id));
  };
  function pintarSeleccionar() {
    const b = $('btnSelect'), todas = view.selectMode && todasElegidas();
    const txt = !view.selectMode ? 'Seleccionar' : todas ? 'Dejar de seleccionar' : 'Seleccionar todo';
    b.setAttribute('aria-pressed', String(view.selectMode));
    b.querySelectorAll('[data-select-label]').forEach((x) => { x.textContent = txt; });
    b.title = !view.selectMode ? 'Pulsa una vez para elegir tareas y otra para elegirlas todas' : todas ? 'Dejar de seleccionar (Esc)' : 'Elegir todas las que se ven';
  }
  $('btnSelect').addEventListener('click', () => {
    if (!view.selectMode) { view.selectMode = true; view.render(); }
    else if (!todasElegidas()) view.selectAll();
    else view.clearSelection();
  });
  document.addEventListener('items:rendered', pintarSeleccionar);

  // /tareas?item=N (enlace desde una nota, la paleta o el calendario): se muestra y se resalta
  const wanted = Number(new URLSearchParams(location.search).get('item'));
  if (wanted) {
    const reveal = () => {
      const it = Items.get(wanted);
      if (!it) return false;
      if (it.done && view.filters.status === 'pending') {
        document.querySelector('.status-seg [data-status="all"]')?.click();
      }
      if (modo === 'mapa') { vistas.abrir(wanted, $('tBuscarNodo')); return true; }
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
