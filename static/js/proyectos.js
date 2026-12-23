/* =====================================================================
   Proyectos (/proyectos y /proyectos/<slug>).
   Lista: tarjetas por estado, tablero por estado (arrastrar = cambiar estado) o cronología, con búsqueda,
   filtros (estado, prioridad, etiqueta) y orden. Dentro: cabecera con descripción Markdown, prioridad, fechas,
   etiquetas y progreso; pestañas Tareas (tablero agrupado por estado, versión o prioridad / lista ordenable /
   cronología), Versiones, Registro de cambios, Ideas, Cuaderno, Historial y, en «Más», Esquemas y Enlaces. Cada tarea abre su ficha
   (proyectos-ficha.js). Las tareas e ideas son las de siempre (Items, contexto «proyectos» con proyecto_id);
   los esquemas, tableros del Inbox; el cuaderno, un .md propio fuera de Notas (cuaderno.js). API: /api/proyectos (app/proyectos.py).
   ===================================================================== */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => escapeHtml(s);
  const fold = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const root = $('pjRoot');
  const slug = decodeURIComponent(location.pathname.split('/')[2] || '');
  const ESTADOS = { idea: 'Idea', 'en-curso': 'En curso', pausado: 'Pausado', terminado: 'Terminado' };
  const PRIOS = { alta: 'Alta', media: 'Media', baja: 'Baja' };
  const PRIO_RANK = { alta: 0, media: 1, baja: 2 };
  // Teclas 1–9 en este orden. Historial, Esquemas y Enlaces apenas se usan: van al botón «Más» (MORE), pero siguen con su tecla
  const TABS = [['tareas', 'Tareas', 'list-todo'], ['versiones', 'Versiones', 'milestone'], ['cambios', 'Registro de cambios', 'history'],
    ['ideas', 'Ideas', 'lightbulb'], ['cuaderno', 'Cuaderno', 'notebook-text'], ['hojas', 'Hojas', 'sheet'], ['historial', 'Historial', 'archive'],
    ['esquemas', 'Esquemas', 'shapes'], ['enlaces', 'Enlaces', 'link']];
  const MORE = new Set(['historial', 'esquemas', 'enlaces']);
  const LIST_VIEWS = [['tarjetas', 'Tarjetas', 'layout-grid'], ['tablero', 'Tablero', 'square-kanban'], ['cronologia', 'Cronología', 'chart-gantt']];
  // El esquema pasó a ser el Mapa (como el de Tareas, con categorías y versiones), al final
  const TASK_VIEWS = [['versiones', 'Por versión', 'milestone'], ['cuadricula', 'Cuadrícula', 'layout-grid'], ['columnas', 'Tablero', 'square-kanban'], ['lista', 'Tabla', 'table-2'], ['cronologia', 'Cronología', 'chart-gantt'], ['mapa', 'Mapa', 'workflow']];
  const GROUPS = [['estado', 'Estado'], ['categoria', 'Categoría y versión'], ['version', 'Versión'], ['prioridad', 'Prioridad']];
  const SORTS = [['manual', 'Orden manual'], ['nombre', 'Nombre'], ['progreso', 'Progreso'], ['fin', 'Fecha de fin'], ['prioridad', 'Prioridad'], ['recientes', 'Más recientes']];
  const VIEW_KEY = 'proyecto.vista-tareas';  // clave nueva: «Por versión» es la de por defecto también para quien ya tenía otra
  const FOLD_TASKS = 'proyecto.subtareas-abiertas';  // { id: true/false }: por defecto, a la vista salvo en las tareas hechas
  const FOLD_VERS = 'proyecto.versiones-plegadas';
  const WIP_KEY = 'proyecto.wip';  // { proyecto_id: máximo de tareas «En curso» a la vez } (0 = sin límite)
  const wip = () => Number((pref(WIP_KEY, {}) || {})[P?.id]) || 0;  // { "v12" | "none": true/false }: las cerradas empiezan plegadas
  const fmtDay = (iso, year = true) => (iso ? new Date(iso + 'T00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }) : '');
  const todayIso = () => PjVistas.isoOf(new Date());
  const daysTo = (iso) => Math.round((new Date(iso + 'T00:00') - new Date(todayIso() + 'T00:00')) / 86400000);
  const color = (c) => Ctx.color(c);
  const pref = (k, d) => (window.Prefs ? Prefs.get(k, d) ?? d : d);  // null (preferencia borrada) = la de por defecto
  const setPref = (k, v) => window.Prefs?.set(k, v);
  let P = null, tab = new URLSearchParams(location.search).get('pestana') || 'tareas';
  if (tab === 'bitacora') tab = 'cuaderno';  // la bitácora (una nota) pasó a ser el cuaderno del proyecto
  let HOJAS = null;  // la pestaña «Hojas» montada (igual que el cuaderno: la hoja abierta sigue al repintar)
  let hojaUrl = Number(new URLSearchParams(location.search).get('hoja')) || null;
  let CUAD = null;  // el cuaderno montado (se conserva al cambiar de pestaña: no se pierde nada a medio guardar)
  let ALL = [];
  // Búsqueda y filtros viven en la URL (se pueden recargar, compartir y volver con Atrás)
  const qs = new URLSearchParams(location.search);
  const L = { q: qs.get('q') || '', estado: qs.get('estado') || '', prioridad: qs.get('prioridad') || '', etiqueta: qs.get('etiqueta') || '' };
  const T = { q: qs.get('tq') || '', prio: qs.get('tprio') || '', version: qs.get('tver') || '' };
  function syncUrl() {
    const u = new URLSearchParams();
    if (slug) {
      u.set('pestana', tab);
      if (tab === 'hojas' && hojaUrl) u.set('hoja', hojaUrl);
      if (tab === 'tareas') Object.entries({ tq: T.q, tprio: T.prio, tver: T.version }).forEach(([k, v]) => v && u.set(k, v));
    } else Object.entries(L).forEach(([k, v]) => v && u.set(k, v));
    const s = u.toString();
    history.replaceState(null, '', s ? `?${s}` : location.pathname);
  }

  /* ---------- Piezas comunes ---------- */
  const prioTag = (p) => (p ? `<span class="tag prio" data-prio="${esc(p)}">${icon('flag', 'icon-sm')}${PRIOS[p] || esc(p)}</span>` : '');
  const tagsHtml = (tags) => (tags?.length ? `<span class="pj-tags" translate="no">${tags.map((t) => `<span class="pj-tag">#${esc(t)}</span>`).join('')}</span>` : '');
  function datesHtml(p, done) {
    if (!p.fecha_inicio && !p.fecha_fin) return '';
    const left = p.fecha_fin ? daysTo(p.fecha_fin) : null;
    const late = left !== null && left < 0 && !done;
    const range = p.fecha_inicio && p.fecha_fin ? `${fmtDay(p.fecha_inicio, false)} – ${fmtDay(p.fecha_fin)}` : p.fecha_fin ? `Fin ${fmtDay(p.fecha_fin)}` : `Desde ${fmtDay(p.fecha_inicio)}`;
    const extra = left === null || done ? '' : late ? ` · vencido hace ${-left} d` : left === 0 ? ' · hoy' : left <= 14 ? ` · quedan ${left} d` : '';
    return `<span class="pj-dates${late ? ' is-late' : ''}">${icon('calendar-range', 'icon-sm')}${range}${extra}</span>`;
  }

  /* =====================================================================
     Lista de proyectos
     ===================================================================== */
  async function loadList() {
    let data;
    try { data = await api('/api/proyectos', { quiet: true }); } catch { showState(root, loadFailed('No se pudieron cargar los proyectos', true), loadList); return; }
    ALL = data.proyectos;
    if (!ALL.length) {
      root.innerHTML = emptyState({ iconName: 'rocket', title: 'Construye tus proyectos', text: 'Un proyecto junta sus tareas, ideas, versiones, esquemas y su cuaderno. Captura con «#nombre» desde cualquier sitio.', actionLabel: 'Crear el primero', action: 'new' });
      root.querySelector('[data-empty-action=new]')?.addEventListener('click', () => projectDialog());
      return;
    }
    if (!$('pjList')) renderListShell();
    paintSummary();
    paintTagFilter();
    paintList();
  }

  /* Resumen de arriba (como el de Universidad): en qué punto está todo, lo próximo con fecha y lo que queda por hacer.
     Mira todos los proyectos, no solo los filtrados. Pulsar un estado filtra por él. */
  function paintSummary() {
    const box = $('pjSummary');
    if (!box) return;
    const enCurso = ALL.filter((p) => p.estado === 'en-curso');
    const vivos = ALL.filter((p) => p.estado !== 'terminado');
    const media = enCurso.length ? Math.round(enCurso.reduce((t, p) => t + p.progreso, 0) / enCurso.length) : 0;
    const hoyIso = todayIso();
    const hitos = [
      ...vivos.flatMap((p) => p.versiones.filter((v) => v.estado === 'abierta' && v.fecha_objetivo)
        .map((v) => ({ p, fecha: v.fecha_objetivo, que: `Versión ${v.nombre}`, extra: v.total ? `${v.hechas}/${v.total}` : '' }))),
      ...vivos.filter((p) => p.fecha_fin).map((p) => ({ p, fecha: p.fecha_fin, que: 'Fin del proyecto', extra: '' })),
    ].sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(0, 4);
    const abiertas = vivos.reduce((t, p) => t + p.tareas_abiertas, 0);
    const ideas = vivos.reduce((t, p) => t + p.ideas, 0);
    const masCarga = [...vivos].filter((p) => p.tareas_abiertas).sort((a, b) => b.tareas_abiertas - a.tareas_abiertas).slice(0, 3);
    const cuenta = (f) => { const n = daysTo(f); return n < 0 ? `hace ${-n} d` : n === 0 ? 'hoy' : n === 1 ? 'mañana' : `en ${n} d`; };
    box.innerHTML = `<div class="panel pj-sum-card"><div class="panel-header"><h2>${icon('activity', 'icon-sm')}En marcha</h2></div>
        <div class="panel-body">
          <p class="pj-sum-cifra"><b class="tabular">${enCurso.length}</b><span class="small muted">${enCurso.length === 1 ? 'proyecto en curso' : 'proyectos en curso'}${enCurso.length ? ` · ${media} % de media` : ''}</span></p>
          ${enCurso.length ? `<span class="pj-sum-barra" aria-hidden="true"><i style="width:${media}%"></i></span>` : ''}
          <div class="pj-sum-estados" role="group" aria-label="Filtrar por estado">${Object.entries(ESTADOS).map(([e, l]) => {
            const n = ALL.filter((p) => p.estado === e).length;
            return `<button type="button" class="chip chip-sm" data-sum-estado="${e}" aria-pressed="${L.estado === e}">${l} <span class="tabular">${n}</span></button>`;
          }).join('')}</div>
        </div></div>
      <div class="panel pj-sum-card"><div class="panel-header"><h2>${icon('flag', 'icon-sm')}Próximas fechas</h2></div>
        <div class="panel-body">${hitos.length ? `<ol class="pj-sum-lista">${hitos.map((h) => `<li>
          <a href="/proyectos/${encodeURIComponent(h.p.slug)}" style="--pj:${color(h.p.color)}"><span class="pj-sum-punto" aria-hidden="true"></span>
            <span class="pj-sum-que"><b>${esc(h.p.nombre)}</b><span class="tiny muted">${esc(h.que)}${h.extra ? ` · ${h.extra}` : ''}</span></span>
            <span class="tiny tabular pj-sum-cuando${h.fecha < hoyIso ? ' is-late' : ''}">${fmtDay(h.fecha)} · ${cuenta(h.fecha)}</span></a></li>`).join('')}</ol>`
          : '<p class="small muted">Nada con fecha. Ponla en una versión o en el proyecto (Editar).</p>'}</div></div>
      <div class="panel pj-sum-card"><div class="panel-header"><h2>${icon('list-todo', 'icon-sm')}Por hacer</h2></div>
        <div class="panel-body">
          <p class="pj-sum-cifra"><b class="tabular">${abiertas}</b><span class="small muted">${abiertas === 1 ? 'tarea abierta' : 'tareas abiertas'}${ideas ? ` · ${plural(ideas, 'idea')}` : ''}</span></p>
          ${masCarga.length ? `<ol class="pj-sum-lista">${masCarga.map((p) => `<li><a href="/proyectos/${encodeURIComponent(p.slug)}" style="--pj:${color(p.color)}">
            <span class="pj-sum-punto" aria-hidden="true"></span><span class="pj-sum-que"><b>${esc(p.nombre)}</b></span>
            <span class="tiny tabular muted">${plural(p.tareas_abiertas, 'abierta')}</span></a></li>`).join('')}</ol>` : '<p class="small muted">Todo hecho.</p>'}
        </div></div>`;
  }

  function renderListShell() {
    const vista = pref('proyectos.vista', 'tarjetas'), orden = pref('proyectos.orden', 'manual');
    root.innerHTML = `<section class="pj-summary" id="pjSummary" aria-label="Resumen de los proyectos"></section>
      <div class="pj-filters" role="search" aria-label="Buscar y filtrar proyectos">
        <div class="pj-search">${icon('search', 'icon-sm')}<label class="sr-only" for="pjSearch">Buscar proyectos</label>
          <input id="pjSearch" class="input" type="search" placeholder="Buscar…" autocomplete="off" aria-keyshortcuts="/"><kbd class="pj-kbd hide-mobile" aria-hidden="true">/</kbd></div>
        <label class="sr-only" for="pjFEstado">Estado</label><select id="pjFEstado" class="select input-sm"><option value="">Estado: todos</option>${Object.entries(ESTADOS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <label class="sr-only" for="pjFPrio">Prioridad</label><select id="pjFPrio" class="select input-sm"><option value="">Prioridad</option>${Object.entries(PRIOS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}<option value="-">Sin prioridad</option></select>
        <label class="sr-only" for="pjFTag">Etiqueta</label><select id="pjFTag" class="select input-sm"></select>
        <label class="sr-only" for="pjSort">Orden</label><select id="pjSort" class="select input-sm">${SORTS.map(([k, l]) => `<option value="${k}" ${orden === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <span class="grow"></span>
        <div class="segmented" role="group" aria-label="Vista (V)">${LIST_VIEWS.map(([k, l, ic]) => `<button type="button" data-lview="${k}" aria-pressed="${vista === k}" title="${l} (V)">${icon(ic, 'icon-sm')}<span class="hide-mobile">${l}</span><span class="sr-only show-mobile">${l}</span></button>`).join('')}</div>
      </div>
      <p class="sr-only" id="pjCount" role="status" aria-live="polite"></p>
      <div id="pjList"></div>`;
    $('pjSearch').value = L.q; $('pjFEstado').value = L.estado; $('pjFPrio').value = L.prioridad;
    $('pjSearch').addEventListener('input', (e) => { L.q = e.target.value; paintList(); });
    $('pjFEstado').addEventListener('change', (e) => { L.estado = e.target.value; paintSummary(); paintList(); });
    $('pjFPrio').addEventListener('change', (e) => { L.prioridad = e.target.value; paintList(); });
    $('pjFTag').addEventListener('change', (e) => { L.etiqueta = e.target.value; paintList(); });
    $('pjSort').addEventListener('change', (e) => { setPref('proyectos.orden', e.target.value); paintList(); });
    root.querySelectorAll('[data-lview]').forEach((b) => b.addEventListener('click', () => setListView(b.dataset.lview)));
    $('pjSummary').addEventListener('click', (e) => {
      const b = e.target.closest('[data-sum-estado]');
      if (!b) return;
      L.estado = L.estado === b.dataset.sumEstado ? '' : b.dataset.sumEstado;
      $('pjFEstado').value = L.estado;
      paintSummary();
      paintList();
    });
  }
  function setListView(v) {
    setPref('proyectos.vista', v);
    root.querySelectorAll('[data-lview]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lview === v)));
    paintList();
  }
  function paintTagFilter() {
    const sel = $('pjFTag');
    if (!sel) return;
    const tags = [...new Set(ALL.flatMap((p) => p.etiquetas || []))].sort((a, b) => a.localeCompare(b, 'es'));
    if (L.etiqueta && !tags.includes(L.etiqueta)) L.etiqueta = '';
    sel.innerHTML = `<option value="">Etiqueta</option>${tags.map((t) => `<option value="${esc(t)}" ${t === L.etiqueta ? 'selected' : ''}>#${esc(t)}</option>`).join('')}`;
    sel.hidden = !tags.length;
    sel.previousElementSibling.hidden = !tags.length;
  }

  function filtered() {
    const q = fold(L.q).trim();
    let list = ALL.filter((p) => (!L.estado || p.estado === L.estado)
      && (!L.prioridad || (L.prioridad === '-' ? !p.prioridad : p.prioridad === L.prioridad))
      && (!L.etiqueta || (p.etiquetas || []).includes(L.etiqueta))
      && (!q || fold(`${p.nombre} ${p.slug} ${p.descripcion || ''} ${(p.etiquetas || []).join(' ')}`).includes(q)));
    const by = {
      nombre: (a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }),
      progreso: (a, b) => b.progreso - a.progreso,
      fin: (a, b) => (a.fecha_fin || '9999').localeCompare(b.fecha_fin || '9999'),
      prioridad: (a, b) => (PRIO_RANK[a.prioridad] ?? 9) - (PRIO_RANK[b.prioridad] ?? 9),
      recientes: (a, b) => (b.created_at || 0) - (a.created_at || 0),
    }[pref('proyectos.orden', 'manual')];
    if (by) list = [...list].sort(by);
    return list;
  }

  function paintList() {
    const box = $('pjList');
    if (!box) return;
    const list = filtered();
    syncUrl();
    $('pjCount').textContent = `${list.length} de ${ALL.length} proyectos`;
    if (!list.length) {
      box.innerHTML = emptyState({ iconName: 'search', title: 'Nada coincide', text: 'Prueba con otra búsqueda o quita algún filtro.', actionLabel: 'Quitar filtros', action: 'clear', compact: true });
      box.querySelector('[data-empty-action=clear]')?.addEventListener('click', () => {
        Object.assign(L, { q: '', estado: '', prioridad: '', etiqueta: '' });
        $('pjSearch').value = ''; $('pjFEstado').value = ''; $('pjFPrio').value = ''; $('pjFTag').value = '';
        paintList();
      });
      return;
    }
    const vista = pref('proyectos.vista', 'tarjetas');
    if (vista === 'cronologia') {
      PjVistas.timeline(box, list.map((p) => ({
        id: p.id, label: p.nombre, sub: `${ESTADOS[p.estado]} · ${p.progreso} %`, color: color(p.color), done: p.estado === 'terminado',
        start: p.fecha_inicio || (p.created_at ? PjVistas.isoOf(new Date(p.created_at * 1000)) : null),
        end: p.fecha_fin || p.versiones.map((v) => v.fecha_objetivo).filter(Boolean).sort().pop() || null,
        href: `/proyectos/${encodeURIComponent(p.slug)}`,
      })), { pxPerDay: 5, label: 'Cronología de proyectos', empty: 'Pon fecha de inicio o de fin a un proyecto (Editar) para verlo aquí.' });
      return;
    }
    if (vista === 'tablero') {
      const pintar = () => { box.innerHTML = `<div class="pj-kanban pj-kanban-4">${Object.entries(ESTADOS).map(([e, l]) => {
        const items = list.filter((p) => p.estado === e);
        return `<section class="pj-col" aria-labelledby="pjb-${e}"><h2 class="pj-col-title" id="pjb-${e}">${l}<span class="count tabular" data-roll-col="${e}">${items.length}</span></h2>
          <ul class="pj-col-list" data-estado="${e}" data-empty="Suelta aquí" aria-label="${l}">${items.map((p) => card(p, true)).join('')}</ul></section>`;
      }).join('')}</div>
      <p class="tiny muted pj-hint">Arrastra un proyecto por su asa a otra columna para cambiar su estado (o con el teclado: Alt + flechas).</p>`; };
      // Los contadores de columna ruedan al mover una tarjeta (kanban)
      if (window.Mov) Mov.keepRoll(box, '[data-roll-col]', 'data-roll-col', pintar); else pintar();
      box.querySelectorAll('.pj-col-list').forEach((ul) => Sortable.create(ul, {
        group: 'pj-estados', items: '.pj-card', handle: '[data-drag-handle]', label: ul.getAttribute('aria-label'),
        id: (n) => Number(n.dataset.id), data: { estado: ul.dataset.estado },
        onDrop: async (ctx) => {
          const body = { before_id: ctx.beforeId ? Number(ctx.beforeId) : 0 };
          if (ctx.to.data.estado !== ctx.from.data.estado) body.estado = ctx.to.data.estado;
          try { await api(`/api/proyectos/${Number(ctx.id)}`, { method: 'PATCH', body }); } catch { /* api avisa */ }
          loadList();
        },
      }));
      return;
    }
    const groups = Object.keys(ESTADOS).map((e) => [e, list.filter((p) => p.estado === e)]).filter(([, l]) => l.length);
    box.innerHTML = groups.map(([e, l]) => `<section class="pj-section" aria-labelledby="pj-s-${e}"><h2 class="cat-header" id="pj-s-${e}">${ESTADOS[e]}<span class="count">${l.length}</span></h2>
      <ul class="pj-grid">${l.map((p) => card(p)).join('')}</ul></section>`).join('');
  }

  function card(p, draggable = false) {
    const v = p.version_actual;
    return `<li class="pj-card${draggable ? ' is-compact' : ''}" data-id="${p.id}" style="--pj:${color(p.color)}">
      ${draggable ? `<button type="button" class="drag-handle pj-card-handle" data-drag-handle aria-label="Mover «${esc(p.nombre)}»">${icon('grip-vertical', 'icon-sm')}</button>` : ''}
      <a class="pj-card-link" href="/proyectos/${encodeURIComponent(p.slug)}">
      <div class="pj-card-top"><span class="pj-mark" aria-hidden="true">${icon('rocket', 'icon-sm')}</span>
        <h3 class="pj-card-title">${esc(p.nombre)}</h3>${draggable ? '' : `<span class="tag pj-estado" data-estado="${p.estado}">${ESTADOS[p.estado]}</span>`}</div>
      ${p.descripcion && !draggable ? `<p class="pj-desc small">${esc(plain(p.descripcion))}</p>` : ''}
      ${p.prioridad || p.etiquetas?.length || p.fecha_inicio || p.fecha_fin ? `<div class="pj-card-meta tiny">${prioTag(p.prioridad)}${datesHtml(p, p.estado === 'terminado')}${tagsHtml(p.etiquetas)}</div>` : ''}
      <div class="pj-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.progreso}" aria-label="Progreso de ${esc(p.nombre)}"><span style="width:${p.progreso}%"></span></div>
      <div class="pj-card-meta tiny">
        <span>${icon('milestone', 'icon-sm')}${v ? `${esc(v.nombre)}${v.fecha_objetivo ? ` · ${fmtDay(v.fecha_objetivo, false)}` : ''}` : p.ultima_version ? esc(p.ultima_version.nombre) : 'Sin versión'}</span>
        <span class="tabular">${icon('list-todo', 'icon-sm')}${plural(p.tareas_abiertas, 'abierta')}</span>
        ${p.ideas ? `<span class="tabular">${icon('lightbulb', 'icon-sm')}${p.ideas}</span>` : ''}
        <span class="tabular">${p.progreso} %</span></div></a></li>`;
  }
  // Descripción en una línea para las tarjetas: sin marcas de Markdown
  const plain = (md) => String(md).replace(/^#+\s*/gm, '').replace(/[*_`>~]|\[( |x|X)\]|!?\[([^\]]*)\]\([^)]*\)/g, (m, c, t) => t ?? '').replace(/^\s*[-+]\s+/gm, '').replace(/\s+/g, ' ').trim();

  /* =====================================================================
     Un proyecto
     ===================================================================== */
  async function loadProject() {
    try { P = await api(`/api/proyectos/${encodeURIComponent(slug)}`, { quiet: true }); } catch {
      root.innerHTML = emptyState({ iconName: 'rocket', title: 'Proyecto no encontrado', text: 'Puede que se haya renombrado. Vuelve a la lista.' });
      return;
    }
    await Ctx.load().catch(() => {});
    $('pjHeading').textContent = P.nombre;
    document.title = `${P.nombre} · Panel`;
    $('pjBack').hidden = false;
    $('pjMenu').hidden = false;
    $('pjNew').hidden = true;
    renderProject();
    // ?ficha=N (desde Rendimiento → Reto): abre esa tarea en su ficha
    const ficha = Number(qs.get('ficha'));
    if (ficha) Items.ready().then(() => { if (Items.get(ficha)) openFicha(ficha); });
  }

  function renderProject() {
    const v = P.version_actual;
    const long = (P.descripcion || '').length > 360 || (P.descripcion || '').split('\n').length > 6;
    root.innerHTML = `<header class="pj-head" style="--pj:${color(P.color)}">
        <div class="pj-head-main">
          <div class="pj-card-meta small">
            <span class="tag pj-estado" data-estado="${P.estado}">${ESTADOS[P.estado]}</span>
            ${prioTag(P.prioridad)}${datesHtml(P, P.estado === 'terminado')}
            <span>${icon('milestone', 'icon-sm')}${v ? `${esc(v.nombre)}${v.titulo ? ` · ${esc(v.titulo)}` : ''} · ${v.hechas}/${v.total}` : 'Sin versión abierta'}</span>
            <span class="tabular">${icon('list-todo', 'icon-sm')}${plural(P.tareas_abiertas, 'abierta')} · ${plural(P.tareas_hechas, 'hecha')}</span>
            <span class="ctx-chip" translate="no"><span class="ctx-dot" style="background:${color(P.color)}"></span>#${esc(P.slug)}</span>
            ${tagsHtml(P.etiquetas)}
          </div>
          <div class="pj-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${P.progreso}" aria-label="Progreso"><span style="width:${P.progreso}%"></span></div>
          ${P.descripcion ? `<div class="md pj-head-desc${long ? ' is-clamped' : ''}" id="pjDesc">${renderMd(P.descripcion)}</div>
            ${long ? '<button type="button" class="btn btn-ghost btn-sm pj-more" data-more aria-controls="pjDesc" aria-expanded="false">Ver toda la descripción</button>' : ''}`
            : `<p class="small muted">Sin descripción. <button type="button" class="link-btn" data-edit-proj>Escribe de qué va</button> (admite Markdown).</p>`}
        </div>
        ${P.carpeta ? `<div class="pj-head-actions"><button type="button" class="btn btn-tinted btn-sm" data-open-folder>${icon('folder-open', 'icon-sm')}<span class="hide-mobile">Abrir carpeta</span><span class="sr-only show-mobile">Abrir la carpeta</span></button></div>` : ''}
      </header>
      <div id="pjBody" class="pj-body" role="tabpanel" aria-labelledby="pjtab-${tab}"></div>`;
    // Las pestañas van en la cabecera de la página (barra de la página), no en una fila suelta encima del contenido
    const barra = $('pjTabsSlot') || root;
    barra.innerHTML = `<div class="segmented pj-tabs" role="tablist" aria-label="Partes del proyecto">${TABS.map(([k, l, ic], i) => (MORE.has(k) ? '' : `<button type="button" role="tab" id="pjtab-${k}" data-tab="${k}" aria-selected="${k === tab}" aria-controls="pjBody" tabindex="${k === tab ? 0 : -1}" title="${l} (${i + 1})">${icon(ic, 'icon-sm')}${l}</button>`)).join('')}
        ${(() => { const cur = MORE.has(tab) ? TABS.find(([k]) => k === tab) : null; return `<button type="button" role="tab" id="pjtab-mas" ${cur ? `data-tab="${cur[0]}"` : ''} data-tab-more aria-haspopup="menu" aria-selected="${!!cur}" aria-controls="pjBody" tabindex="${cur ? 0 : -1}" title="${[...MORE].map((k) => { const i = TABS.findIndex(([x]) => x === k); return `${TABS[i][1]} (${i + 1})`; }).join(' · ')}">${icon(cur ? cur[2] : 'ellipsis', 'icon-sm')}${cur ? cur[1] : 'Más'}${icon('chevron-down', 'icon-sm pj-more-chev')}</button>`; })()}</div>`;
    barra.querySelectorAll('.pj-tabs [data-tab]:not([data-tab-more])').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
    barra.querySelector('[data-tab-more]').addEventListener('click', (e) => openMenu(e.currentTarget, [...MORE].map((k) => {
      const [, l, ic] = TABS.find(([x]) => x === k);
      return { label: l, icon: ic, checked: k === tab, onClick: () => { setTab(k); barra.querySelector('[data-tab-more]')?.focus(); } };
    }), { align: 'start' }));
    window.scrollFade?.(barra.querySelector('.pj-tabs'));  // en el móvil las pestañas que no caben se funden en el borde
    barra.querySelector('.pj-tabs').addEventListener('keydown', (e) => {  // flechas entre pestañas
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const i = TABS.findIndex(([k]) => k === tab), n = (i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
      setTab(TABS[n][0]);
      barra.querySelector(MORE.has(TABS[n][0]) ? '[data-tab-more]' : `[data-tab="${TABS[n][0]}"]`)?.focus();
    });
    root.querySelector('[data-more]')?.addEventListener('click', (e) => {
      const d = $('pjDesc'), open = d.classList.toggle('is-clamped');
      e.currentTarget.setAttribute('aria-expanded', String(!open));
      e.currentTarget.textContent = open ? 'Ver toda la descripción' : 'Ver menos';
    });
    root.querySelector('[data-edit-proj]')?.addEventListener('click', () => projectDialog(P));
    root.querySelector('[data-open-folder]')?.addEventListener('click', () => Ctx.openFolder('proyecto', P.id));
    ({ tareas: renderTareas, historial: renderHistorial, versiones: renderVersiones, cambios: renderCambios, ideas: renderIdeas, esquemas: renderEsquemas, cuaderno: renderCuaderno, hojas: renderHojas, enlaces: renderEnlaces }[tab] || renderTareas)($('pjBody'));
  }
  function setTab(k) {
    if (!TABS.some(([x]) => x === k)) return;
    if (k !== tab) { SEL.on = false; SEL.ids.clear(); }
    if (tab === 'cuaderno' && k !== 'cuaderno') CUAD?.guardar();
    tab = k;
    renderProject();
    syncUrl();
  }

  /* Alta dentro del proyecto: la ventana con el formulario común de Tareas (_items.html alta_form, items.js). Lo nuevo
     va a este proyecto; el «+» de un bloque la abre ya con su versión y su categoría. */
  function altaBtnHTML(type) {
    return `<button type="button" class="btn btn-primary btn-sm pj-nueva" data-nueva="${type}" aria-keyshortcuts="N" title="${type === 'idea' ? 'Nueva idea' : 'Nueva tarea'} (N)">${icon('plus', 'icon-sm')}${type === 'idea' ? 'Nueva idea' : 'Nueva tarea'}</button>`;
  }
  function abrirAlta({ type = 'tarea', version_id = null, seccion_id = null } = {}) {
    const dlg = $('pjAltaHoja'), form = $('pjAlta');
    if (!dlg || !form || !P) return false;
    form.versiones = () => P.versiones.map((v) => ({ ...v, proyecto_id: P.id }));
    form.setWhere(`p:${P.id}`);
    form.setType(type);
    form.setVersion(version_id);
    form.setCategoria(seccion_id);
    form.alGuardar = (otra) => { refresh(); if (!otra) closeModal(dlg); };
    form.querySelector('[data-alta-titulo]').textContent += ` · ${P.nombre}`;
    openModal(dlg, { focus: '#pjAlta-text' });
    return true;
  }
  function wireAlta(box) {
    box.querySelectorAll('[data-nueva]').forEach((b) => b.addEventListener('click', () => abrirAlta({ type: b.dataset.nueva })));
  }
  const refresh = () => api(`/api/proyectos/${encodeURIComponent(slug)}`, { quiet: true }).then((p) => { P = p; }).catch(() => {});

  /* ---------- Tareas: tablero / lista / cronología, con búsqueda y filtros ---------- */
  function renderTareas(box) {
    const mode = taskMode(), group = pref('proyecto.agrupar', 'estado');
    const vers = P.versiones;
    box.innerHTML = `<div class="row pj-toolbar">${altaBtnHTML('tarea')}
        <div class="pj-tools" role="group" aria-label="Copiar, pegar e historial">
          <button type="button" class="btn btn-ghost btn-sm" data-select-mode aria-pressed="false" title="Elegir varias tareas y subtareas para copiarlas, completarlas, moverlas o borrarlas a la vez (X, Ctrl + clic, Ctrl + A)">${icon('list-checks', 'icon-sm')}<span class="hide-mobile">Seleccionar</span><span class="sr-only show-mobile">Seleccionar varias</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-new-cat title="Un título para agrupar tareas (y versiones) debajo; con tareas elegidas, las mete dentro">${icon('folder-plus', 'icon-sm')}<span class="hide-mobile">Categoría</span><span class="sr-only show-mobile">Nueva categoría</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-copy-all title="Copia las tareas que se ven (con sus subtareas) como lista Markdown">${icon('copy', 'icon-sm')}<span class="hide-mobile">Copiar</span><span class="sr-only show-mobile">Copiar las tareas</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-paste title="Pega una lista: una tarea por línea; las sangradas, subtareas (también Ctrl+V)">${icon('clipboard-paste', 'icon-sm')}<span class="hide-mobile">Pegar</span><span class="sr-only show-mobile">Pegar una lista de tareas</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-archive-done hidden title="Manda las tareas hechas al historial (Mayús+H)">${icon('archive', 'icon-sm')}<span class="hide-mobile">Hechas al historial</span><span class="sr-only show-mobile">Mandar las hechas al historial</span><span class="count tabular" data-archive-n></span></button>
        </div></div>
      <div class="pj-filters pj-filters-tasks" role="search" aria-label="Buscar y filtrar tareas">
        <div class="pj-search">${icon('search', 'icon-sm')}<label class="sr-only" for="pjTq">Buscar tareas</label>
          <input id="pjTq" class="input" type="search" placeholder="Buscar tareas…" autocomplete="off" value="${esc(T.q)}" aria-keyshortcuts="/"><kbd class="pj-kbd hide-mobile" aria-hidden="true">/</kbd></div>
        <label class="sr-only" for="pjTPrio">Prioridad</label><select id="pjTPrio" class="select input-sm"><option value="">Prioridad</option>${Object.entries(PRIOS).map(([k, l]) => `<option value="${k}" ${T.prio === k ? 'selected' : ''}>${l}</option>`).join('')}<option value="-" ${T.prio === '-' ? 'selected' : ''}>Sin prioridad</option></select>
        ${vers.length ? `<label class="sr-only" for="pjTVer">Versión</label><select id="pjTVer" class="select input-sm"><option value="">Versión</option>${vers.map((v) => `<option value="${v.id}" ${String(T.version) === String(v.id) ? 'selected' : ''}>${esc(v.nombre)}</option>`).join('')}<option value="-" ${T.version === '-' ? 'selected' : ''}>Sin versión</option></select>` : ''}
        ${mode === 'columnas' ? `<label class="pj-group"><span class="small muted">Agrupar por</span><select id="pjTGroup" class="select input-sm">${GROUPS.map(([k, l]) => `<option value="${k}" ${group === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
        <span class="grow"></span>
        ${mode === 'cuadricula' ? `<button type="button" class="btn btn-ghost btn-sm hide-mobile" data-recolocar title="Recolocar todas las tarjetas: cada una al primer hueco, sin cambiar su tamaño">${icon('wand-sparkles', 'icon-sm')}Recolocar</button>` : ''}
        <div class="segmented" role="group" aria-label="Vista (V)">${TASK_VIEWS.map(([k, l, ic]) => `<button type="button" data-mode="${k}" aria-pressed="${mode === k}" title="${k === 'cuadricula' ? 'Cuadrícula: cada tarjeta del tamaño que quieras (R)' : `${l} (V)`}"${k === 'cuadricula' ? ' class="hide-mobile"' : ''}>${icon(ic, 'icon-sm')}<span class="hide-mobile">${l}</span><span class="sr-only show-mobile">${l}</span></button>`).join('')}</div>
      </div>
      <p class="sr-only" id="pjTCount" role="status" aria-live="polite"></p>
      <div id="pjTasks"></div>
      <div class="il-bulkbar pj-bulkbar" id="pjBulk" role="toolbar" aria-label="Acciones con la selección" hidden></div>`;
    wireAlta(box);
    box.querySelector('[data-copy-all]').addEventListener('click', () => ItemCopy.open(mineFiltered().filter((i) => !i.done).map((i) => i.id).concat(mineFiltered().filter((i) => i.done).map((i) => i.id))));
    box.querySelector('[data-paste]').addEventListener('click', () => pasteDialog());
    box.querySelector('[data-new-cat]').addEventListener('click', async () => {
      const mover = [...SEL.ids].filter((id) => { const it = Items.get(id); return it && !it.parent_id && it.proyecto_id === P.id; });
      if (await Categorias.crear({ proyecto_id: P.id }, { mover })) { clearSel(); alCambiarArbol(); }
    });
    box.querySelector('[data-select-mode]').addEventListener('click', (e) => {
      if (taskMode() === 'cuadricula' && GRID) {  // en la cuadrícula selecciona la lista común (su propia barra)
        const v = GRID.view;
        if (v.selectMode) v.clearSelection(); else { v.selectMode = true; v.render(); }
        e.currentTarget.setAttribute('aria-pressed', String(v.selectMode));
        return;
      }
      if (SEL.on) clearSel(); else { SEL.on = true; paintSel(); }
    });
    box.querySelector('[data-archive-done]').addEventListener('click', () => archiveIds(mineFiltered().filter((i) => i.done).map((i) => i.id)));
    $('pjTq').addEventListener('input', (e) => { T.q = e.target.value; paintTasks(); });
    box.querySelector('[data-recolocar]')?.addEventListener('click', () => GRID?.rejilla.recolocarTodo());
    $('pjTPrio').addEventListener('change', (e) => { T.prio = e.target.value; paintTasks(); });
    $('pjTVer')?.addEventListener('change', (e) => { T.version = e.target.value; paintTasks(); });
    $('pjTGroup')?.addEventListener('change', (e) => { setPref('proyecto.agrupar', e.target.value); paintTasks(); });
    box.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { setPref(VIEW_KEY, b.dataset.mode); renderTareas(box); }));
    Items.ready().then(paintTasks).catch(() => {});
  }

  const mineAll = () => Items.state.items.filter((i) => i.proyecto_id === P.id && !i.parent_id && i.type === 'tarea' && !i.archivada);
  const mineArchived = () => Items.state.items.filter((i) => i.proyecto_id === P.id && !i.parent_id && i.type === 'tarea' && i.archivada);
  function mineFiltered() {
    const q = fold(T.q).trim();
    return mineAll().filter((i) => (!T.prio || (T.prio === '-' ? !i.priority : i.priority === T.prio))
      && (!T.version || (T.version === '-' ? !i.version_id : String(i.version_id) === String(T.version)))
      && (!q || fold(`${i.text} ${i.details || ''} ${Items.children(i.id).map((k) => k.text).join(' ')}`).includes(q)));
  }
  const extrasOf = (id) => P.extras?.[String(id)] || { comentarios: 0, adjuntos: 0 };
  const vname = (id) => P.versiones.find((v) => v.id === id)?.nombre;

  function paintTasks() {
    const el = $('pjTasks');
    if (!el || !P) return;
    const all = mineAll(), list = mineFiltered();
    syncUrl();
    const count = $('pjTCount');
    if (count) count.textContent = list.length === all.length ? plural(all.length, 'tarea') : `${list.length} de ${plural(all.length, 'tarea')}`;
    const mode = taskMode();
    MAPA?.destruir();
    MAPA = null;
    if (mode === 'mapa') { mapaView(el, list); return; }
    if (mode === 'cuadricula') { cuadriculaView(el); return; }
    if (mode === 'lista') taskTable(el, list);
    else if (mode === 'cronologia') taskTimeline(el, list);
    else if (mode === 'columnas') kanban(el, list);
    else byVersion(el, list);
    const hechas = list.filter((i) => i.done).length, ab = document.querySelector('[data-archive-done]');
    if (ab) { ab.hidden = !hechas; ab.querySelector('[data-archive-n]').textContent = hechas || ''; }
    restoreRowFocus(el);
    paintSel();
    if (all.length && !list.length) {
      el.insertAdjacentHTML('afterbegin', `<p class="pj-filter-note small">${icon('list-filter', 'icon-sm')}Ninguna de las ${all.length} tareas coincide con la búsqueda o los filtros. <button type="button" class="link-btn" data-clear-filters>Quitar filtros</button></p>`);
      el.querySelector('[data-clear-filters]').addEventListener('click', () => { Object.assign(T, { q: '', prio: '', version: '' }); renderTareas($('pjBody')); });
    }
  }

  /* ---------- Cuadrícula: las tarjetas de Tareas (item-list.js) del tamaño que quieras (rejilla.js), con R ----------
     Un solo ItemList para toda la visita (no tiene «desmontar»): su caja se vuelve a meter en #pjTasks al repintar. */
  const ancho = () => matchMedia('(min-width: 768px)').matches;
  // En el móvil no hay cuadrícula: la vista guardada se queda, pero se ve la de por defecto
  const taskMode = () => {
    const m = { esquema: 'mapa' }[pref(VIEW_KEY, 'versiones')] || pref(VIEW_KEY, 'versiones');
    if (!TASK_VIEWS.some(([k]) => k === m)) return 'versiones';
    return m === 'cuadricula' && !ancho() ? 'versiones' : m;
  };
  let GRID = null;
  function cuadriculaView(el) {
    if (!GRID) {
      const box = document.createElement('div');
      box.className = 'pj-cuadricula is-matrix';
      const host = document.createElement('div');
      box.append(host);
      const rejilla = Rejilla.crear({
        host: () => host, activa: () => host.isConnected && taskMode() === 'cuadricula', ambito: () => `p${P?.id}`,
        clave: 'tareas-sizes', listas: '.il-list', tarjetas: '.il-list > .il-item', existe: (id) => !!Items.get(Number(id)),
      });
      const q = () => fold(T.q).trim();
      const view = ItemList.mount(host, {
        variant: 'page', grupos: ['inbox'], titulos: { inbox: 'Tareas' }, iconos: { inbox: 'list-todo' }, sinCabecera: ['inbox'],
        filters: { contexto: 'proyectos', proyecto: P.id, type: 'tarea' },
        filtro: (i) => !i.archivada && (!T.prio || (T.prio === '-' ? !i.priority : i.priority === T.prio))
          && (!T.version || (T.version === '-' ? !i.version_id : String(i.version_id) === String(T.version)))
          && (!q() || fold(`${i.text} ${i.details || ''} ${Items.children(i.id).map((k) => k.text).join(' ')}`).includes(q())),
        onRender: () => rejilla.layout(), menuItems: (it) => rejilla.menuItems(it), libre: rejilla.libre,
        // los bloques de «Por versión» (categorías y versiones, con su ruta); arrastrar a otro lleva la tarea ahí
        subgrupos: { grupo: 'inbox',
          lista: () => planos(mineAll()).map((b) => ({ key: b.key, titulo: b.titulo, icono: b.n.tipo === 'cat' ? 'folder' : b.n.tipo === 'ver' ? 'milestone' : 'circle-dashed',
            siempre: b.siempre, menu: b.n.tipo !== 'none', mas: true, vacio: b.n.tipo === 'cat' ? 'Arrastra aquí tareas para meterlas en esta categoría' : 'Suelta aquí para pasarla a este bloque' })),
          de: (i) => { const r = Categorias.ruta(i, P), u = r[r.length - 1]; return u ? `${u.tipo === 'cat' ? 'c' : 'v'}${u.id}` : 'none'; },
          alSoltar: async (id, key) => { await llevarA(id, key); refresh(); },
          menu: (key, boton) => menuNodo(key, boton),
          nueva: (key) => nuevaEnNodo(key),
        },
      });
      rejilla.init();
      GRID = { box, view, rejilla };
    }
    el.replaceChildren(GRID.box);
    GRID.view.render();
  }
  matchMedia('(min-width: 768px)').addEventListener('change', () => {  // cruzar los 768 px cambia lo que se ve
    if (P && tab === 'tareas' && pref(VIEW_KEY, 'versiones') === 'cuadricula') renderTareas($('pjBody'));
  });
  // R (y V): los modos de las tareas en rueda; Mayús, hacia atrás. En el móvil, sin la cuadrícula
  const modosTareas = () => TASK_VIEWS.map(([x]) => x).filter((x) => x !== 'cuadricula' || ancho());
  function rotarTareas(dir) {
    setPref(VIEW_KEY, Rejilla.rueda(modosTareas(), taskMode(), dir));
    renderTareas($('pjBody'));
    announceMode();
  }
  function announceMode() {
    const l = TASK_VIEWS.find(([k]) => k === taskMode())?.[1];
    if (l) toast(`Vista: ${l}`, { type: 'info', duration: 1200 });
  }
  Rejilla.teclaR(rotarTareas, { cuando: () => !!P && tab === 'tareas', movil: true });
  // En la lista de proyectos, R hace lo mismo que V: Tarjetas → Tablero → Cronología
  teclaVistas((dir) => {
    const v = Rejilla.rueda(LIST_VIEWS.map(([x]) => x), pref('proyectos.vista', 'tarjetas'), dir);
    setListView(v);
    avisarVista(LIST_VIEWS.find(([x]) => x === v)?.[1]);
  }, { cuando: () => !slug });

  /* ---------- Mapa: proyecto → categoría → versión → categoría → tarea → subtareas (tareas-mapa.js, como en Tareas) ---------- */
  let MAPA = null;
  function mapaView(el, list) {
    const raiz = arbol(list), solo = raiz.length === 1;
    const grupo = (n) => ({
      clave: n.key, titulo: n.tipo === 'ver' ? n.v.nombre : nombreNodo(n), sub: n.tipo === 'ver' && n.v.titulo ? n.v.titulo : undefined,
      icono: n.tipo === 'cat' ? 'folder' : n.tipo === 'ver' ? 'milestone' : 'circle-dashed', menu: n.tipo !== 'none',
      color: n.tipo === 'ver' ? 'var(--accent)' : undefined, tareas: n.items, grupos: n.hijos.filter((h) => visible(h, false)).map(grupo),
      vacio: n.tipo === 'cat' ? 'Vacía' : 'Sin tareas',
    });
    const nada = raiz.find((n) => n.tipo === 'none');
    const rama = { id: `p${P.id}`, titulo: P.nombre, icono: 'rocket', color: color(P.color),
      grupos: raiz.filter((n) => n.tipo !== 'none' && visible(n, solo)).map(grupo), tareas: nada ? nada.items : [] };
    el.innerHTML = '<div class="pj-mapa t-escena"></div><p class="tiny muted pj-hint">De izquierda a derecha: categorías, versiones y tareas con sus subtareas. La casilla la completa; el nombre abre su ficha; ⋯ en un bloque mete una categoría en una versión o al revés.</p>';
    MAPA = TareasMapa.montar(el.firstElementChild, {
      ramas: [rama],
      abrir: (id) => openFicha(id),
      marcar: (id) => { const it = Items.get(id); if (it) Items.setDone(id, !it.done).then(refresh).catch(() => {}); },
      menuGrupo: (clave, boton) => menuNodo(clave, boton),
      categoria: (id, boton) => {
        const blocks = planos(mineAll());
        openMenu(boton, blocks.map((b) => ({ label: b.titulo, icon: b.n.tipo === 'cat' ? 'folder' : b.n.tipo === 'ver' ? 'milestone' : 'circle-dashed',
          checked: b.items.some((i) => i.id === id), onClick: () => llevarA(id, b.key).then(refresh) })), { align: 'start' });
      },
    });
  }

  function taskMeta(it, group) {
    const kids = Items.children(it.id), checks = PjFicha.checklist(it.details), ex = extrasOf(it.id);
    const late = it.due_date && !it.done && it.due_date < todayIso();
    return `${group !== 'prioridad' ? prioTag(it.priority) : ''}
      ${it.due_date ? `<span class="${late ? 'is-late' : ''}">${icon('calendar', 'icon-sm')}${fmtDay(it.due_date, false)}</span>` : ''}
      ${it.version_id && group !== 'version' && group !== 'categoria' ? `<span class="tag">${icon('milestone', 'icon-sm')}${esc(vname(it.version_id) || '')}</span>` : ''}
      ${it.seccion_id && !['version', 'categoria'].includes(group) && Categorias.get(it.seccion_id) ? `<span class="tag">${icon('folder', 'icon-sm')}${esc(Categorias.nombre(it.seccion_id))}</span>` : ''}
      ${it.en_curso && !it.done && group !== 'estado' ? `<span class="tag pj-doing">En curso</span>` : ''}
      ${kids.length ? `<span class="tabular" title="Subtareas">${icon('list-todo', 'icon-sm')}${kids.filter((x) => x.done).length}/${kids.length}</span>` : ''}
      ${checks.length ? `<span class="tabular" title="Checklist">${icon('list-checks', 'icon-sm')}${checks.filter((c) => c.hecha).length}/${checks.length}</span>` : ''}
      ${ex.comentarios ? `<span class="tabular" title="Comentarios">${icon('message-square', 'icon-sm')}${ex.comentarios}</span>` : ''}
      ${ex.adjuntos ? `<span class="tabular" title="Adjuntos">${icon('paperclip', 'icon-sm')}${ex.adjuntos}</span>` : ''}
      ${window.HojaVinculos?.chips(it) || ''}`;
  }

  function columnsFor(group, list) {
    if (group === 'categoria') return planos(list).map((b) => [b.key, b.titulo, b.items]);
    if (group === 'version') {  // en el orden común: abiertas, sin versión, cerradas (estas solo con tareas)
      return porVersion(list).filter((b) => !b.v || b.v.estado !== 'cerrada' || b.items.length)
        .map((b) => [b.v ? String(b.v.id) : '0', b.v ? `${nombreBloque(b.v)}${b.v.estado === 'cerrada' ? ' (cerrada)' : ''}` : 'Sin versión', b.items]);
    }
    if (group === 'prioridad') {
      return [['alta', 'Alta', list.filter((i) => i.priority === 'alta')], ['media', 'Media', list.filter((i) => i.priority === 'media')],
        ['baja', 'Baja', list.filter((i) => i.priority === 'baja')], ['', 'Sin prioridad', list.filter((i) => !PRIOS[i.priority])]];
    }
    return [['todo', 'Por hacer', list.filter((i) => !i.done && !i.en_curso)], ['doing', 'En curso', list.filter((i) => !i.done && i.en_curso)],
      ['done', 'Hecho', list.filter((i) => i.done)]];
  }

  function kanban(el, list) {
    const group = pref('proyecto.agrupar', 'estado');
    const cols = columnsFor(group, list);
    const pintar = () => { el.innerHTML = `<div class="pj-kanban" style="--cols:${cols.length}">${cols.map(([k, l, items]) => `<section class="pj-col" data-col="${esc(k)}" aria-labelledby="pjc-${esc(k) || 'none'}">
      <h3 class="pj-col-title${k === 'doing' && group === 'estado' && wip() && items.length > wip() ? ' is-over-wip' : ''}" id="pjc-${esc(k) || 'none'}">${esc(l)}<span class="count tabular" data-roll-col="${esc(k)}">${items.length}</span>${k === 'doing' && group === 'estado' ? `<button type="button" class="btn btn-ghost btn-sm pj-wip" data-wip title="Límite de tareas en curso a la vez (WIP): tocar para cambiarlo">${wip() ? `máx. ${wip()}` : 'Sin límite'}</button>` : ''}${group === 'estado' && k === 'done' && items.length ? `<span class="grow"></span><button type="button" class="btn btn-ghost btn-sm" data-col-archive title="Quítalas de en medio: siguen en la pestaña Historial (Mayús+H)">${icon('archive', 'icon-sm')}Al historial</button><button type="button" class="btn btn-ghost btn-sm btn-icon" data-clear-done title="Borrar las hechas (las cerradas siguen en el registro de su versión)" aria-label="Borrar las tareas hechas">${icon('trash-2', 'icon-sm')}</button>` : ''}</h3>
      <ul class="pj-col-list" data-col="${esc(k)}" data-empty="Suelta aquí" aria-label="${esc(l)}">${withVersionSeps(items, group).map((x) => (x.sep !== undefined ? `<li class="pj-vsep" aria-hidden="true">${icon('milestone', 'icon-sm')}${esc(x.sep)}</li>` : `<li class="pj-task${x.done ? ' is-done' : ''}" data-id="${x.id}" data-sel="${x.id}" data-row tabindex="-1" aria-label="${esc(x.text.split('\n')[0].slice(0, 80))}${x.done ? ' (hecha)' : ''}">
          <button type="button" class="drag-handle" data-drag-handle aria-label="Mover «${esc(x.text.slice(0, 40))}»">${icon('grip-vertical', 'icon-sm')}</button>
          <div class="pj-task-body"><div class="pj-task-line">${foldBtn(x)}<button type="button" class="pj-task-title" data-open="${x.id}" aria-haspopup="dialog" title="Detalles: descripción, checklist, adjuntos y comentarios">${esc(x.text.split('\n')[0])}</button>${rowActs(x)}</div>
            <div class="pj-task-meta tiny">${taskMeta(x, group)}</div>${subsHTML(x)}</div>
          <input type="checkbox" class="checkbox pj-task-check" data-done="${x.id}" ${x.done ? 'checked' : ''} aria-label="Hecha: ${esc(x.text.split('\n')[0].slice(0, 60))}"></li>`)).join('')}</ul></section>`).join('')}</div>
      <p class="tiny muted pj-hint">Arrastra por el asa entre columnas para cambiar ${group === 'categoria' ? 'la categoría o la versión' : group === 'version' ? 'la versión' : group === 'prioridad' ? 'la prioridad' : 'el estado'} (o con el teclado: Alt + flechas). Las subtareas se marcan aquí mismo; clic en el título abre los detalles.</p>`; };
    if (window.Mov) Mov.keepRoll(el, '[data-roll-col]', 'data-roll-col', pintar); else pintar();
    wireOpen(el);
    wireSubs(el);
    el.querySelector('[data-wip]')?.addEventListener('click', async () => {
      const v = await uiPrompt('Límite de tareas en curso', { value: wip() ? String(wip()) : '', message: 'Cuántas puede haber «En curso» a la vez en este proyecto (vacío o 0: sin límite). Pasarse se avisa, no se impide.', confirmLabel: 'Guardar' });
      if (v === null) return;
      const n = Math.max(0, Math.min(99, parseInt(v, 10) || 0));
      setPref(WIP_KEY, { ...(pref(WIP_KEY, {}) || {}), [P.id]: n });
      paintTasks();
    });
    el.querySelector('[data-col-archive]')?.addEventListener('click', () => archiveIds(cols[2][2].map((i) => i.id)));
    el.querySelector('[data-clear-done]')?.addEventListener('click', async () => {
      const ids = cols[2][2].map((i) => i.id);
      if (!(await uiConfirm(`¿Borrar ${ids.length} tareas hechas?`, 'Van a la papelera (30 días) y puedes deshacerlo ahora. Los registros de cambios de las versiones no cambian.', { confirmLabel: 'Borrar', danger: true }))) return;
      await Items.remove(ids, { label: `${ids.length} tareas hechas borradas` });
      await refresh();
      paintTasks();
    });
    el.querySelectorAll('.pj-col-list').forEach((ul) => Sortable.create(ul, {
      group: 'pj-kanban', items: '.pj-task', handle: '[data-drag-handle]', label: ul.getAttribute('aria-label'),
      id: (n) => Number(n.dataset.id), data: { col: ul.dataset.col },
      onDrop: async (ctx) => {
        const id = Number(ctx.id), to = ctx.to.data.col, moved = to !== ctx.from.data.col;
        if (Items.get(id)?.origin === 'inbox' && (ctx.beforeId || !moved)) await Items.move(id, { target: 'inbox', parent_id: null, before_id: ctx.beforeId ? Number(ctx.beforeId) : null }).catch(() => {});
        if (moved) {
          const patch = group === 'categoria' ? patchDe(to, Items.get(id)) : group === 'version' ? { version_id: Number(to) || 0 } : group === 'prioridad' ? { priority: to } : to === 'done' ? { done: true } : { done: false, en_curso: to === 'doing' };
          if (group === 'estado' && to === 'doing' && wip() && cols[1][2].length >= wip()) {  // se avisa, no se impide
            toast(`Ya hay ${cols[1][2].length} en curso (máx. ${wip()}): termina alguna antes de empezar otra`, { type: 'info', duration: 2600 });
            const h = el.querySelector('#pjc-doing');
            if (h && window.Mov) Mov.shake?.(h);
          }
          await Items.update(id, patch).catch(() => {});
        }
        await refresh();
        paintTasks();
      },
    }));
  }
  /* ---------- Subtareas a la vista (plegables, guardado en preferencias) ---------- */
  const foldMap = () => { const m = pref(FOLD_TASKS, {}); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; };
  const isOpen = (it) => foldMap()[it.id] ?? !it.done;
  const setOpen = (id, open) => setPref(FOLD_TASKS, { ...foldMap(), [id]: open });
  let addingSub = null;  // tarea con el campo de «nueva subtarea» abierto: sobrevive al repintado
  function foldBtn(it) {
    const kids = Items.children(it.id);
    if (!kids.length) return '';
    const open = isOpen(it);
    return `<button type="button" class="btn btn-ghost btn-icon btn-sm pj-fold" data-fold-task="${it.id}" aria-expanded="${open}" aria-controls="pjs-${it.id}" aria-label="${open ? 'Plegar' : 'Desplegar'} las subtareas de «${esc(it.text.split('\n')[0].slice(0, 40))}»">${icon('chevron-down', 'icon-sm')}</button>`;
  }
  function subsHTML(it) {
    const kids = Items.children(it.id);
    const open = isOpen(it) || addingSub === it.id;
    const adding = addingSub === it.id;
    return `${kids.length ? `<ul class="pj-subs" id="pjs-${it.id}" ${open ? '' : 'hidden'} aria-label="Subtareas de «${esc(it.text.split('\n')[0].slice(0, 60))}»">${kids.map((k) => `<li class="pj-sub${k.done ? ' is-done' : ''}" data-sel="${k.id}">
        <input type="checkbox" class="checkbox" data-sub-done="${k.id}" ${k.done ? 'checked' : ''} aria-label="Hecha: ${esc(k.text.split('\n')[0])}">
        <button type="button" class="pj-sub-text" data-sub-edit="${k.id}" title="Cambiar el texto">${esc(k.text.split('\n')[0])}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm pj-sub-x" data-sub-del="${k.id}" aria-label="Borrar la subtarea «${esc(k.text.slice(0, 40))}»">${icon('x', 'icon-sm')}</button></li>`).join('')}</ul>` : ''}
      <form class="pj-sub-add" data-sub-add="${it.id}" autocomplete="off" ${adding ? '' : 'hidden'}><label class="sr-only" for="pjsa-${it.id}">Nueva subtarea de «${esc(it.text.split('\n')[0].slice(0, 60))}»</label>
        <input id="pjsa-${it.id}" class="input input-sm" maxlength="2000" placeholder="Nueva subtarea… (Enter para añadir, Esc para cerrar)"></form>`;
  }
  function wireSubs(el) {
    el.querySelectorAll('[data-fold-task]').forEach((b) => b.addEventListener('click', () => {
      const id = Number(b.dataset.foldTask), open = b.getAttribute('aria-expanded') !== 'true';
      setOpen(id, open);
      b.setAttribute('aria-expanded', String(open));
      b.setAttribute('aria-label', b.getAttribute('aria-label').replace(open ? 'Desplegar' : 'Plegar', open ? 'Plegar' : 'Desplegar'));
      const ul = $(`pjs-${id}`);
      if (ul) ul.hidden = !open;
    }));
    el.querySelectorAll('[data-sub-done]').forEach((cb) => cb.addEventListener('change', () => Items.setDone(Number(cb.dataset.subDone), cb.checked).then(refresh)));
    el.querySelectorAll('[data-sub-del]').forEach((b) => b.addEventListener('click', () => Items.remove(Number(b.dataset.subDel), { label: 'Subtarea borrada' })));
    el.querySelectorAll('[data-sub-edit]').forEach((sp) => sp.addEventListener('click', async () => {
      const k = Items.get(Number(sp.dataset.subEdit));
      if (!k) return;
      const v = await uiPrompt('Subtarea', { value: k.text.split('\n')[0], confirmLabel: 'Guardar' });
      if (v?.trim() && v.trim() !== k.text.split('\n')[0]) Items.update(k.id, { text: v.trim() }).catch(() => {});
    }));
    el.querySelectorAll('[data-add-sub]').forEach((b) => b.addEventListener('click', () => {
      const id = Number(b.dataset.addSub);
      addingSub = id;
      if (Items.get(id) && !isOpen(Items.get(id))) setOpen(id, true);
      $(`pjs-${id}`)?.removeAttribute('hidden');
      const f = el.querySelector(`[data-sub-add="${id}"]`);
      f.hidden = false;
      f.querySelector('input').focus();
    }));
    el.querySelectorAll('[data-sub-add]').forEach((f) => {
      const id = Number(f.dataset.subAdd), input = f.querySelector('input');
      if (addingSub === id) requestAnimationFrame(() => input.focus());
      input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); addingSub = null; f.hidden = true; el.querySelector(`[data-add-sub="${id}"]`)?.focus(); } });
      input.addEventListener('blur', () => setTimeout(() => { if (input.isConnected && addingSub === id && !input.value.trim() && !f.contains(document.activeElement)) { addingSub = null; f.hidden = true; } }, 150));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const t = input.value.trim();
        if (!t) return;
        input.value = '';
        addingSub = id;
        try { await Items.create({ text: t, type: Items.get(id)?.type || 'tarea', parent_id: id }); } catch { input.value = t; }
      });
    });
  }
  // Dentro de una columna del tablero (por estado o prioridad), las tareas van por versión con un separador
  function withVersionSeps(items, group) {
    if (['version', 'categoria'].includes(group) || (!P.versiones.length && !catsProyecto().length)) return ordenComun(items);
    const out = [];
    planos(items).filter((b) => b.items.length).forEach((b) => { out.push({ sep: b.titulo }); out.push(...b.items); });
    return out;
  }

  /* ---------- Orden común de TODAS las vistas de tareas: el árbol de categorías y versiones (Categorias.ruta) ----------
     Arriba las categorías del proyecto (con sus versiones dentro, si las tienen), después las versiones abiertas, lo
     que no tiene ni una cosa ni otra y las versiones cerradas (de la última a la primera). Dentro de una versión, sus
     tareas sueltas y luego sus categorías. Dentro de cada bloque: en curso, por hacer, hechas → orden manual. Cada vista
     lo dibuja a su manera (anidado, cabeceras con la ruta «Fase 1 › v1.0 › Login»…), pero lo de arriba está arriba en
     todas. Soltar una tarea en un bloque la lleva ahí (`patchDe`). */
  const cerrada = (v) => v?.estado === 'cerrada';
  const versionesEnOrden = () => [...P.versiones.filter((v) => !cerrada(v)), ...P.versiones.filter(cerrada).reverse()];
  const catsProyecto = () => Categorias.de({ proyecto_id: P.id });
  const verKey = (i) => (i.version_id && P.versiones.some((v) => v.id === i.version_id) ? `v${i.version_id}` : 'none');
  const secRank = (i) => { const n = catsProyecto().findIndex((x) => x.id === i.seccion_id); return n < 0 ? -1 : n; };
  const estRank = (i) => (i.done ? 2 : i.en_curso ? 0 : 1);
  const ordenComun = (items) => items.map((x, k) => [x, k]).sort((a, b) => secRank(a[0]) - secRank(b[0]) || estRank(a[0]) - estRank(b[0]) || a[1] - b[1]).map(([x]) => x);
  const nombreBloque = (v) => (v ? `${v.nombre}${v.titulo ? ` · ${v.titulo}` : ''}` : 'Sin versión');
  function nombreNodo(n) {
    if (n.tipo === 'cat') return n.cat.nombre;
    if (n.tipo === 'ver') return nombreBloque(n.v);
    const hayC = catsProyecto().length, hayV = P.versiones.length;
    return hayC && hayV ? 'Sin categoría ni versión' : hayC ? 'Sin categoría' : hayV ? 'Sin versión' : 'Tareas';
  }
  function arbol(list) {
    const cats = catsProyecto(), vers = versionesEnOrden();
    const porClave = new Map();
    const nodo = (tipo, x) => {
      const n = { key: tipo === 'cat' ? `c${x.id}` : tipo === 'ver' ? `v${x.id}` : 'none', tipo, cat: tipo === 'cat' ? x : null, v: tipo === 'ver' ? x : null, items: [], hijos: [], padre: null };
      porClave.set(n.key, n);
      return n;
    };
    const enVersion = (c) => c.version_id && vers.some((v) => v.id === c.version_id);
    const raiz = cats.filter((c) => !enVersion(c)).map((c) => nodo('cat', c));
    const sueltas = [];
    vers.forEach((v) => {
      const n = nodo('ver', v), padre = v.seccion_id && porClave.get(`c${v.seccion_id}`);
      if (padre) { n.padre = padre; padre.hijos.push(n); } else sueltas.push(n);
    });
    cats.filter(enVersion).forEach((c) => { const n = nodo('cat', c), padre = porClave.get(`v${c.version_id}`); n.padre = padre; padre.hijos.push(n); });
    const nada = nodo('none');
    list.forEach((it) => {
      const r = Categorias.ruta(it, P), ult = r[r.length - 1];
      (ult && porClave.get(`${ult.tipo === 'cat' ? 'c' : 'v'}${ult.id}`) || nada).items.push(it);
    });
    porClave.forEach((n) => { n.items = ordenComun(n.items); });
    return [...raiz, ...sueltas.filter((n) => !cerrada(n.v)), nada, ...sueltas.filter((n) => cerrada(n.v))];
  }
  const totalDe = (n) => [...n.items, ...n.hijos.flatMap(totalDe)];
  // Se ve si tiene algo, si es una categoría (la creaste tú) o una versión abierta; «sin nada», solo con tareas o si no hay más
  const visible = (n, solo) => totalDe(n).length > 0 || n.tipo === 'cat' || (n.tipo === 'ver' && !cerrada(n.v)) || (n.tipo === 'none' && solo);
  const rutaNodo = (n) => (n.padre ? [...rutaNodo(n.padre), nombreNodo(n)] : [nombreNodo(n)]);
  // El árbol en una lista (cabeceras de Cuadrícula, Tabla, Cronología y Tablero): un bloque por nodo, con su ruta
  function planos(list) {
    const raiz = arbol(list), solo = raiz.length === 1, out = [];
    const ir = (n, depth) => {
      if (!visible(n, solo)) return;
      out.push({ key: n.key, n, depth, titulo: rutaNodo(n).join(' › '), items: n.items, siempre: n.tipo !== 'none' || solo });
      n.hijos.forEach((h) => ir(h, depth + 1));
    };
    raiz.forEach((n) => ir(n, 0));
    return out;
  }
  // Qué cambiar en una tarea para que quede en un bloque
  function patchDe(key, it) {
    if (key === 'none') return { version_id: 0, seccion_id: 0 };
    const id = Number(key.slice(1));
    if (key[0] === 'v') return { version_id: id, seccion_id: 0 };
    const c = Categorias.get(id);
    if (c?.version_id) return { seccion_id: id };
    const v = P.versiones.find((x) => x.id === it?.version_id);
    return { seccion_id: id, ...(v && v.seccion_id === id ? { version_id: 0 } : {}) };
  }
  async function llevarA(id, key) {
    const it = Items.get(id);
    if (!it) return;
    await Items.update(id, patchDe(key, it)).catch(() => {});
  }
  // Las de siempre de antes (Tablero agrupado por versión, separadores): por versión sin más
  function bloquesVersion() {
    return [...P.versiones.filter((v) => !cerrada(v)).map((v) => ({ key: `v${v.id}`, v })), { key: 'none', v: null },
      ...P.versiones.filter(cerrada).reverse().map((v) => ({ key: `v${v.id}`, v }))];
  }
  const porVersion = (list) => bloquesVersion().map((b) => ({ ...b, items: ordenComun(list.filter((i) => verKey(i) === b.key)) }));

  /* Menús de un bloque: una categoría (Categorias.menu) o una versión (categoría dentro, meterla en una categoría) */
  const alCambiarArbol = () => refresh().then(() => { if (tab === 'tareas') paintTasks(); });
  function menuNodo(key, boton) {
    if (key[0] === 'c') { Categorias.menu(boton, Number(key.slice(1)), { versiones: P.versiones, alCambiar: alCambiarArbol }); return; }
    if (key[0] !== 'v') return;
    const v = P.versiones.find((x) => x.id === Number(key.slice(1)));
    if (!v) return;
    const mover = (sid) => async () => {
      await api(`/api/proyectos/versiones/${v.id}`, { method: 'PATCH', body: { seccion_id: sid } }).catch(() => null);
      await alCambiarArbol();
    };
    const libres = catsProyecto().filter((c) => !c.version_id && c.id !== v.seccion_id);
    openMenu(boton, [
      { label: `Nueva categoría dentro de ${v.nombre}`, icon: 'folder-plus', onClick: async () => { if (await Categorias.crear({ proyecto_id: P.id }, { version_id: v.id })) alCambiarArbol(); } },
      ...(v.seccion_id ? [{ label: `Sacar de «${Categorias.nombre(v.seccion_id)}»`, icon: 'arrow-up-left', onClick: mover(0) }] : []),
      ...(libres.length ? [{ separator: true }] : []),
      ...libres.map((c) => ({ label: `Meter en «${c.nombre}»`, icon: 'folder-input', onClick: mover(c.id) })),
      { separator: true },
      { label: 'Editar la versión', icon: 'pencil', onClick: () => setTab('versiones') },
    ], { align: 'end' });
  }
  function nuevaEnNodo(key) {
    const patch = patchDe(key, null);
    abrirAlta({ version_id: patch.version_id || null, seccion_id: patch.seccion_id || null });
  }

  /* ---------- Por versión: el árbol anidado, con su cabecera plegable por bloque ---------- */
  function filaTarea(it) {
    return `<li class="pj-vtask${it.done ? ' is-done' : ''}${it.en_curso && !it.done ? ' is-doing' : ''}" data-id="${it.id}" data-sel="${it.id}" data-row tabindex="-1" aria-label="${esc(it.text.split('\n')[0].slice(0, 80))}${it.done ? ' (hecha)' : ''}">
            <div class="pj-vtask-row">
              <button type="button" class="drag-handle" data-drag-handle aria-label="Mover «${esc(it.text.slice(0, 40))}»">${icon('grip-vertical', 'icon-sm')}</button>
              <input type="checkbox" class="checkbox" data-done="${it.id}" ${it.done ? 'checked' : ''} aria-label="Hecha: ${esc(it.text.split('\n')[0].slice(0, 60))}">
              ${foldBtn(it) || '<span class="pj-fold-gap" aria-hidden="true"></span>'}
              <button type="button" class="pj-task-title" data-open="${it.id}" aria-haspopup="dialog" title="Detalles: descripción, checklist, adjuntos y comentarios">${esc(it.text.split('\n')[0])}</button>
              <span class="pj-task-meta tiny">${taskMeta(it, 'version')}</span>
              <button type="button" class="btn btn-ghost btn-icon btn-sm pj-add-sub" data-add-sub="${it.id}" aria-label="Añadir una subtarea a «${esc(it.text.split('\n')[0].slice(0, 40))}»" title="Añadir subtarea (E)">${icon('list-plus', 'icon-sm')}</button>
              ${rowActs(it)}
            </div>${subsHTML(it)}</li>`;
  }
  function byVersion(el, list) {
    const folds = pref(FOLD_VERS, {}) || {};
    const raiz = arbol(list), solo = raiz.length === 1;
    const nodoHTML = (n, depth) => {
      if (!visible(n, solo)) return '';
      const key = n.key, v = n.v, nombre = nombreNodo(n);
      const items = totalDe(n);
      const open = folds[key] ?? !cerrada(v);
      const hechas = items.filter((i) => i.done).length;
      const pct = items.length ? Math.round((100 * hechas) / items.length) : 0;
      const late = v?.fecha_objetivo && !cerrada(v) && v.fecha_objetivo < todayIso() && hechas < items.length;
      const hijos = n.hijos.map((h) => nodoHTML(h, depth + 1)).join('');
      const ico = n.tipo === 'cat' ? 'folder' : n.tipo === 'ver' ? 'milestone' : 'circle-dashed';
      const vacio = n.tipo === 'cat' ? `Arrastra aquí tareas para meterlas en «${esc(nombre)}»` : n.tipo === 'ver' ? `Sin tareas: arrastra aquí una o créala con + en ${esc(nombre)}` : 'Suelta aquí para dejarla sin categoría ni versión';
      return `<section class="pj-vsec is-${n.tipo}${cerrada(v) ? ' is-closed' : ''}${depth ? ' is-nested' : ''}" data-vkey="${key}" aria-labelledby="pjvh-${key}">
        <header class="pj-vsec-head">
          <button type="button" class="pj-vsec-toggle" id="pjvh-${key}" data-fold-v="${key}" aria-expanded="${open}" aria-controls="pjvb-${key}">${icon('chevron-down', 'icon-sm chev')}
            ${n.tipo === 'none' ? '' : icon(ico, 'icon-sm pj-vsec-ico')}<span class="pj-vsec-name">${esc(n.tipo === 'ver' ? v.nombre : nombre)}</span>${v?.titulo ? `<span class="pj-vsec-title">${esc(v.titulo)}</span>` : ''}</button>
          ${cerrada(v) ? `<span class="tag">${icon('circle-check', 'icon-sm')}Cerrada</span>` : ''}
          ${v?.fecha_objetivo ? `<span class="small ${late ? 'is-late' : 'muted'}">${icon('calendar', 'icon-sm')}${fmtDay(v.fecha_objetivo)}</span>` : ''}
          <span class="grow"></span>
          ${hechas ? `<button type="button" class="btn btn-ghost btn-sm pj-vsec-archive" data-archive-v="${key}" title="Manda ${hechas === 1 ? 'la hecha' : `las ${hechas} hechas`} de ${esc(nombre)} al historial">${icon('archive', 'icon-sm')}<span class="hide-mobile">Al historial</span><span class="sr-only show-mobile">Mandar las hechas al historial</span></button>` : ''}
          <span class="small tabular muted">${hechas}/${items.length}</span>
          <span class="pj-progress pj-vsec-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Progreso de ${esc(nombre)}"><span style="width:${pct}%"></span></span>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-nodo-add="${key}" aria-label="Nueva tarea en ${esc(nombre)}" title="Nueva tarea aquí">${icon('plus', 'icon-sm')}</button>
          ${n.tipo !== 'none' ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-nodo-menu="${key}" aria-label="Opciones de ${esc(nombre)}" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>` : ''}
        </header>
        <div class="pj-vsec-body" id="pjvb-${key}" ${open ? '' : 'hidden'}>
          <ul class="pj-vtasks-list${n.hijos.length && !n.items.length ? ' is-fina' : ''}" data-nodo="${key}" data-empty="${n.hijos.length ? 'Suelta aquí' : vacio}" aria-label="Tareas de ${esc(nombre)}">${n.items.map(filaTarea).join('')}</ul>
          ${hijos ? `<div class="pj-vsec-hijos">${hijos}</div>` : ''}
        </div></section>`;
    };
    el.innerHTML = `<div class="pj-vlist">${raiz.map((n) => nodoHTML(n, 0)).join('')}</div>
    <p class="tiny muted pj-hint">Arrastra una tarea por el asa a otra categoría o versión para cambiarla (o con el teclado: Alt + flechas). Con ${icon('ellipsis', 'icon-sm')} metes una categoría en una versión o una versión en una categoría. Clic en el título abre los detalles.</p>`;
    wireOpen(el);
    wireSubs(el);
    el.querySelectorAll('[data-archive-v]').forEach((b) => b.addEventListener('click', () => {
      const sec = planos(list).find((x) => x.key === b.dataset.archiveV);
      if (sec) archiveIds(totalDe(sec.n).filter((i) => i.done).map((i) => i.id));
    }));
    el.querySelectorAll('[data-fold-v]').forEach((b) => b.addEventListener('click', () => {
      const open = b.getAttribute('aria-expanded') !== 'true';
      setPref(FOLD_VERS, { ...(pref(FOLD_VERS, {}) || {}), [b.dataset.foldV]: open });
      b.setAttribute('aria-expanded', String(open));
      $(b.getAttribute('aria-controls')).hidden = !open;
    }));
    el.querySelectorAll('[data-nodo-menu]').forEach((b) => b.addEventListener('click', () => menuNodo(b.dataset.nodoMenu, b)));
    el.querySelectorAll('[data-nodo-add]').forEach((b) => b.addEventListener('click', () => nuevaEnNodo(b.dataset.nodoAdd)));
    el.querySelectorAll('.pj-vtasks-list').forEach((ul) => Sortable.create(ul, {
      group: 'pj-versiones', items: '.pj-vtask', handle: '[data-drag-handle]', label: ul.getAttribute('aria-label'),
      id: (n) => Number(n.dataset.id), data: { nodo: ul.dataset.nodo },
      onDrop: async (ctx) => {
        const id = Number(ctx.id), to = ctx.to.data.nodo, moved = to !== ctx.from.data.nodo;
        if (Items.get(id)?.origin === 'inbox') await Items.move(id, { target: 'inbox', parent_id: null, before_id: ctx.beforeId ? Number(ctx.beforeId) : null }).catch(() => {});
        if (moved) await llevarA(id, to);
        await refresh();
        paintTasks();
      },
    }));
  }

  function wireOpen(el) {
    el.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openFicha(Number(b.dataset.open))));
    el.querySelectorAll('[data-copy-task]').forEach((b) => b.addEventListener('click', () => copyTask(Number(b.dataset.copyTask), b)));
    el.querySelectorAll('[data-archive]').forEach((b) => b.addEventListener('click', () => archiveIds([Number(b.dataset.archive)])));
    el.querySelectorAll('[data-unarchive]').forEach((b) => b.addEventListener('click', () => unarchiveIds([Number(b.dataset.unarchive)])));
    el.querySelectorAll('[data-done]').forEach((cb) => cb.addEventListener('change', () => Items.setDone(Number(cb.dataset.done), cb.checked).then(refresh)));
  }
  function openFicha(id) {
    PjFicha.open(id, {
      proyecto: P,
      onExtras: (itemId, n) => { P.extras = { ...(P.extras || {}), [String(itemId)]: n }; },
      onChange: () => refresh().then(() => { if (tab === 'tareas') paintTasks(); }),
    });
  }

  function taskTable(el, list) {
    const sort = pref('proyecto.orden-tareas', { key: 'estado', dir: 1 });
    const est = (i) => (i.done ? 2 : i.en_curso ? 0 : 1);
    const ESTL = ['En curso', 'Por hacer', 'Hecha'];
    PjVistas.table(el, list, {
      caption: `Tareas de ${P.nombre}`,
      sort,
      // por versión, como las demás vistas; el orden de las columnas manda dentro de cada una
      grupos: P.versiones.length || catsProyecto().length ? planos(list).filter((b) => b.items.length).map((b) => ({ label: b.titulo, rows: b.items,
        meta: `${b.items.filter((i) => i.done).length}/${b.items.length}` })) : null,
      onOpen: openFicha,
      onSort: (s) => { setPref('proyecto.orden-tareas', s); paintTasks(); },
      columns: [
        { key: 'check', label: '<span class="sr-only">Hecha</span>', cls: 'pjt-check', render: (i) => `<input type="checkbox" class="checkbox" data-done="${i.id}" ${i.done ? 'checked' : ''} aria-label="Hecha: ${esc(i.text.split('\n')[0].slice(0, 60))}">` },
        { key: 'titulo', label: 'Tarea', sortable: true, cls: 'pjt-title', value: (i) => i.text, render: (i) => `<button type="button" class="pjt-open" data-open="${i.id}" aria-haspopup="dialog">${esc(i.text.split('\n')[0])}</button>` },
        { key: 'estado', label: 'Estado', sortable: true, value: est, render: (i) => `<span class="tag${i.en_curso && !i.done ? ' pj-doing' : ''}">${ESTL[est(i)]}</span>` },
        { key: 'prioridad', label: 'Prioridad', sortable: true, value: (i) => PRIO_RANK[i.priority] ?? null, render: (i) => prioTag(i.priority) || '<span class="muted">—</span>' },
        { key: 'fecha', label: 'Fecha', sortable: true, cls: 'tabular', value: (i) => i.due_date || null, render: (i) => (i.due_date ? `<span class="${!i.done && i.due_date < todayIso() ? 'is-late' : ''}">${fmtDay(i.due_date, false)}</span>` : '<span class="muted">—</span>') },
        { key: 'version', label: 'Versión', sortable: true, cls: 'hide-mobile', value: (i) => vname(i.version_id) || null, render: (i) => esc(vname(i.version_id) || '—') },
        { key: 'avance', label: 'Avance', sortable: true, cls: 'tabular hide-mobile', value: (i) => { const k = Items.children(i.id), c = PjFicha.checklist(i.details), t = k.length + c.length; return t ? (k.filter((x) => x.done).length + c.filter((x) => x.hecha).length) / t : null; },
          render: (i) => { const k = Items.children(i.id), c = PjFicha.checklist(i.details), t = k.length + c.length; return t ? `${k.filter((x) => x.done).length + c.filter((x) => x.hecha).length}/${t}` : '<span class="muted">—</span>'; } },
        { key: 'extras', label: '<span class="sr-only">Comentarios y adjuntos</span>', cls: 'tabular pjt-extras hide-mobile', render: (i) => { const ex = extrasOf(i.id); return `${ex.comentarios ? `<span title="Comentarios">${icon('message-square', 'icon-sm')}${ex.comentarios}</span>` : ''}${ex.adjuntos ? `<span title="Adjuntos">${icon('paperclip', 'icon-sm')}${ex.adjuntos}</span>` : ''}`; } },
      ],
    });
    if (!list.length && !mineAll().length) el.insertAdjacentHTML('beforeend', '<p class="small muted pj-hint">Aún no hay tareas: escribe la primera arriba.</p>');
    el.querySelectorAll('[data-done]').forEach((cb) => cb.addEventListener('change', () => Items.setDone(Number(cb.dataset.done), cb.checked).then(refresh)));
  }

  function taskTimeline(el, list) {
    const orden = P.versiones.length || catsProyecto().length ? planos(list).flatMap((b) => b.items.map((i) => [i, b.titulo])) : ordenComun(list).map((i) => [i, null]);
    PjVistas.timeline(el, orden.map(([i, grupo]) => {
      const created = i.created_at ? PjVistas.isoOf(new Date(i.created_at * 1000)) : null;
      return { id: i.id, label: i.text.split('\n')[0], done: i.done, color: i.done ? 'var(--text-3)' : color(P.color),
        start: i.due_date && created && created < i.due_date ? created : i.due_date, end: i.due_date,
        sub: '', grupo };
    }), { markers: P.versiones.filter((v) => v.fecha_objetivo).map((v) => ({ date: v.fecha_objetivo, label: v.nombre })), pxPerDay: 22,
      onOpen: openFicha, label: `Cronología de ${P.nombre}`, empty: 'Las tareas con fecha salen aquí, desde que se crearon hasta su fecha; las versiones con fecha objetivo, como hitos.' });
  }

  document.addEventListener('items:changed', () => {
    if (!P || document.querySelector('.is-dragging')) return;
    if (tab === 'tareas' && $('pjTasks')) paintTasks();
    else if (tab === 'historial' && $('pjHist')) paintHistorial();
  });
  // Los chips de las celdas vinculadas (hoja-vinculos.js) llegan después de las tareas
  document.addEventListener('hojas:vinculos', () => { if (P && tab === 'tareas' && $('pjTasks') && !document.querySelector('.is-dragging')) paintTasks(); });

  /* ---------- Acciones de cada fila: copiar el texto y mandar al historial (o devolverla) ---------- */
  const line1 = (it) => it.text.split('\n')[0];
  function rowActs(it) {
    const name = esc(line1(it).slice(0, 40));
    return `<span class="pj-row-acts">
      <button type="button" class="btn btn-ghost btn-icon btn-sm pj-row-act" data-copy-task="${it.id}" aria-label="Copiar «${name}»" title="Copiar el texto (C)">${icon('copy', 'icon-sm')}</button>
      ${it.archivada ? `<button type="button" class="btn btn-ghost btn-icon btn-sm pj-row-act" data-unarchive="${it.id}" aria-label="Devolver «${name}» a las tareas" title="Devolver a las tareas (H)">${icon('archive-restore', 'icon-sm')}</button>`
        : it.done ? `<button type="button" class="btn btn-ghost btn-icon btn-sm pj-row-act" data-archive="${it.id}" aria-label="Mandar «${name}» al historial" title="Al historial (H)">${icon('archive', 'icon-sm')}</button>` : ''}
    </span>`;
  }
  // El botón confirma él mismo («Copiado»); desde el teclado no hay botón a la vista: toast corto
  function copyTask(id, btn = null, md = false) {
    const it = Items.get(id);
    if (!it) return;
    const text = md ? ItemCopy.format(ItemCopy.collect([id], { steps: true }), { format: 'md' }) : it.text;
    copyText(text).then((ok) => {
      if (!ok) toast('No se pudo copiar', { type: 'error', duration: 1400 });
      else if (btn) copied(btn);
      else toast(md ? 'Copiada con sus subtareas' : 'Copiado', { duration: 1200 });
    });
  }
  async function archiveIds(ids) {
    ids = ids.filter((id) => Items.get(id)?.done && !Items.get(id)?.archivada);
    if (!ids.length) { toast('Solo lo hecho va al historial', { type: 'info', duration: 1600 }); return; }
    const res = await Items.bulk(ids, 'archivar').catch(() => null);
    if (!res?.count) return;
    toast(res.count === 1 ? 'Al historial' : `${res.count} tareas al historial`, {
      action: { label: 'Deshacer', onClick: () => Items.bulk(ids, 'desarchivar') },
    });
  }
  async function unarchiveIds(ids) {
    const res = await Items.bulk(ids, 'desarchivar').catch(() => null);
    if (res?.count) toast(res.count === 1 ? 'De vuelta en las tareas' : `${res.count} tareas de vuelta`, { action: { label: 'Deshacer', onClick: () => Items.bulk(ids, 'archivar') } });
  }

  /* ---------- Pegar una lista: una tarea por línea; lo sangrado (o «- [ ]» bajo otra), subtareas ----------
     Acepta lo que copia «Copiar» (Markdown con casillas) y texto suelto; «[x]» entra ya hecha. */
  function parseList(text) {
    const out = [];
    for (const raw of String(text).replace(/\r/g, '').split('\n')) {
      if (!raw.trim()) continue;
      const indent = raw.match(/^[\t ]*/)[0].replace(/\t/g, '  ').length;
      const m = raw.trim().match(/^(?:[-*+]|\d+[.)])?\s*(?:\[([ xX])\]\s*)?(.*)$/);
      const t = (m?.[2] || '').trim();
      if (!t || /^>/.test(raw.trim())) continue;  // las notas («> …») de Copiar no son tareas
      const node = { text: t.slice(0, 2000), done: /x/i.test(m?.[1] || ''), kids: [] };
      if (indent >= 2 && out.length) out[out.length - 1].kids.push(node); else out.push(node);
    }
    return out;
  }
  async function createFromList(list, version = null) {
    if (!list.length) return;
    const n = list.length + list.reduce((a, x) => a + x.kids.length, 0);
    let made = 0;
    for (const t of [...list].reverse()) {  // lo nuevo va arriba: al revés, para que quede en el orden pegado
      const id = await Items.create({ text: t.text, type: 'tarea', proyecto_id: P.id, ...(version ? { version_id: version } : {}) }).catch(() => null);
      if (!id) continue;
      made++;
      for (const k of t.kids) {
        const kid = await Items.create({ text: k.text, type: 'tarea', parent_id: id }).catch(() => null);
        if (kid) { made++; if (k.done) await Items.setDone(kid, true).catch(() => {}); }
      }
      if (t.done) await Items.setDone(id, true).catch(() => {});
    }
    await refresh();
    toast(made === n ? `${plural(made, 'tarea creada', 'tareas creadas')}` : `${made} de ${plural(n, 'tarea creada', 'tareas creadas')}`, { type: made === n ? 'success' : 'info' });
  }
  function pasteDialog(initial = '', version = null) {
    const dlg = document.createElement('dialog');
    dlg.className = 'modal';
    dlg.setAttribute('aria-labelledby', 'pjPasteT');
    dlg.innerHTML = `<form method="dialog" class="modal-form"><div class="modal-header"><h2 id="pjPasteT">Pegar una lista de tareas</h2>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body stack">
        <label class="field"><span class="field-label">Una tarea por línea; con sangría (o «- [ ]» debajo de otra), subtarea. «[x]» = ya hecha.</span>
          <textarea class="textarea" id="pjPasteText" rows="9" spellcheck="false" placeholder="- [ ] Diseñar la portada&#10;  - [ ] Colores&#10;- [ ] Publicar"></textarea></label>
        <p class="small muted" id="pjPasteSum" aria-live="polite"></p>
      </div>
      <div class="modal-footer"><span class="spacer"></span><button type="button" class="btn" data-close>Cancelar</button>
        <button type="submit" class="btn btn-primary" id="pjPasteGo" disabled>${icon('clipboard-paste', 'icon-sm')}Crear</button></div></form>`;
    document.body.appendChild(dlg);
    const ta = dlg.querySelector('#pjPasteText'), sum = dlg.querySelector('#pjPasteSum'), go = dlg.querySelector('#pjPasteGo');
    const upd = () => {
      const l = parseList(ta.value), k = l.reduce((a, x) => a + x.kids.length, 0);
      sum.textContent = l.length ? `${l.length} tareas${k ? ` y ${k} subtareas` : ''}${version ? ` en ${vname(version) || ''}` : ''}` : '';
      go.disabled = !l.length;
      go.lastChild.textContent = l.length ? `Crear ${l.length + k}` : 'Crear';
    };
    ta.value = initial;
    ta.addEventListener('input', upd);
    dlg.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); const l = parseList(ta.value); closeModal(dlg); createFromList(l, version); });
    upd();
    wireAllDialogs?.();
    openModal(dlg, { focus: '#pjPasteText', onClose: () => dlg.remove() });
  }
  // Pegar varias líneas en la captura (o Ctrl+V con el foco en la lista) abre lo mismo, ya relleno
  document.addEventListener('paste', (e) => {
    const t = e.target, text = e.clipboardData?.getData('text/plain') || '';
    const inCapture = t?.id === 'pjAlta-text' && $('pjAlta')?.querySelector('[data-capture-type=tarea]')?.getAttribute('aria-pressed') === 'true';
    if (!P || tab !== 'tareas' || (!inCapture && document.querySelector('dialog[open]'))) return;
    const inPage = !/^(input|textarea|select)$/i.test(t?.tagName || '') && !t?.isContentEditable;
    if (!(inCapture || inPage) || !text.trim()) return;
    if (inCapture && !/\n\s*\S/.test(text.trim())) return;  // una sola línea: se pega en el campo como siempre
    e.preventDefault();
    const version = inCapture ? Number($('pjAlta').querySelector('[data-opt-version]')?.value) || null : null;
    if (inCapture) closeModal($('pjAltaHoja'));
    pasteDialog(text, version);
  });

  /* ---------- Historial: lo hecho que se quitó de en medio, por versión ---------- */
  let H = { q: '' };
  function renderHistorial(box) {
    box.innerHTML = `<div class="pj-filters pj-filters-tasks" role="search" aria-label="Buscar en el historial">
        <div class="pj-search">${icon('search', 'icon-sm')}<label class="sr-only" for="pjHq">Buscar en el historial</label>
          <input id="pjHq" class="input" type="search" placeholder="Buscar en el historial…" autocomplete="off" value="${esc(H.q)}" aria-keyshortcuts="/"><kbd class="pj-kbd hide-mobile" aria-hidden="true">/</kbd></div>
        <span class="grow"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-select-mode aria-pressed="false" title="Elegir varias para devolverlas, copiarlas o borrarlas a la vez">${icon('list-checks', 'icon-sm')}<span class="hide-mobile">Seleccionar</span><span class="sr-only show-mobile">Seleccionar varias</span></button>
        <button type="button" class="btn btn-ghost btn-sm" data-hist-copy>${icon('copy', 'icon-sm')}Copiar</button>
      </div>
      <p class="sr-only" id="pjHCount" role="status" aria-live="polite"></p>
      <div id="pjHist"></div>
      <div class="il-bulkbar pj-bulkbar" id="pjBulk" role="toolbar" aria-label="Acciones con la selección" hidden></div>`;
    $('pjHq').addEventListener('input', (e) => { H.q = e.target.value; paintHistorial(); });
    box.querySelector('[data-select-mode]').addEventListener('click', () => (SEL.on ? clearSel() : (SEL.on = true, paintSel())));
    box.querySelector('[data-hist-copy]').addEventListener('click', () => { const ids = histFiltered().map((i) => i.id); if (ids.length) ItemCopy.open(ids); });
    Items.ready().then(paintHistorial).catch(() => {});
  }
  function histFiltered() {
    const q = fold(H.q).trim();
    return mineArchived().filter((i) => !q || fold(`${i.text} ${i.details || ''} ${Items.children(i.id).map((k) => k.text).join(' ')}`).includes(q))
      .sort((a, b) => (b.archivada || 0) - (a.archivada || 0));
  }
  function paintHistorial() {
    const el = $('pjHist');
    if (!el) return;
    const all = mineArchived(), list = histFiltered();
    $('pjHCount').textContent = `${list.length} en el historial`;
    if (!all.length) {
      el.innerHTML = emptyState({ iconName: 'archive', title: 'El historial está vacío', text: 'Lo que termines y mandes aquí (botón «Al historial», tecla H en una tarea hecha o Mayús+H para todas) deja de estorbar en Tareas, pero sigue a mano: puedes buscarlo, copiarlo o devolverlo.' });
      return;
    }
    const known = new Set(P.versiones.map((v) => v.id));
    const groups = [...P.versiones].reverse().map((v) => [v, list.filter((i) => i.version_id === v.id)])
      .concat([[null, list.filter((i) => !i.version_id || !known.has(i.version_id))]]).filter(([, l]) => l.length);
    const when = (t) => new Date(t * 1000).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
    el.innerHTML = list.length ? `<div class="pj-vlist pj-hist">${groups.map(([v, items]) => `<section class="pj-vsec${v?.estado === 'cerrada' ? ' is-closed' : ''}" aria-label="${v ? esc(v.nombre) : 'Sin versión'}">
        <header class="pj-vsec-head"><span class="pj-vsec-name">${icon('milestone', 'icon-sm')}${v ? esc(v.nombre) : 'Sin versión'}</span>${v?.titulo ? `<span class="pj-vsec-title">${esc(v.titulo)}</span>` : ''}
          <span class="grow"></span><span class="small tabular muted">${items.length}</span></header>
        <ul class="pj-vtasks-list">${items.map((it) => {
          const kids = Items.children(it.id);
          return `<li class="pj-vtask is-done" data-id="${it.id}" data-sel="${it.id}" data-row tabindex="-1" aria-label="${esc(line1(it).slice(0, 80))} (en el historial)">
          <div class="pj-vtask-row">
            <input type="checkbox" class="checkbox" data-done="${it.id}" checked aria-label="Hecha: ${esc(line1(it).slice(0, 60))} (desmarcar la devuelve a las tareas)">
            <button type="button" class="pj-task-title" data-open="${it.id}" aria-haspopup="dialog">${esc(line1(it))}</button>
            <span class="pj-task-meta tiny">${kids.length ? `<span class="tabular" title="Subtareas">${icon('list-todo', 'icon-sm')}${kids.filter((k) => k.done).length}/${kids.length}</span>` : ''}
              <span class="muted" title="Mandada al historial">${icon('archive', 'icon-sm')}${when(it.archivada)}</span></span>
            ${rowActs(it)}
            <button type="button" class="btn btn-ghost btn-icon btn-sm pj-row-act" data-del="${it.id}" aria-label="Borrar «${esc(line1(it).slice(0, 40))}»" title="Borrar (Supr)">${icon('trash-2', 'icon-sm')}</button>
          </div></li>`;
        }).join('')}</ul></section>`).join('')}</div>
      <p class="tiny muted pj-hint">«Devolver» (o desmarcarla) la pone otra vez con las tareas. Con una fila enfocada: ↑ ↓ moverse, Intro abrir, H devolver, C copiar, Supr borrar.</p>`
      : `<p class="pj-filter-note small">${icon('list-filter', 'icon-sm')}Nada del historial coincide con «${esc(H.q)}».</p>`;
    wireOpen(el);
    el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => Items.remove(Number(b.dataset.del), { label: 'Tarea borrada' })));
    restoreRowFocus(el);
    paintSel();
  }

  /* ---------- Selección de varias (tareas y subtareas) y acciones a la vez ----------
     «Seleccionar» (o X en una fila, o Ctrl + clic) entra en el modo; clic marca, Mayús + clic marca el tramo, Ctrl + A todo lo
     que se ve con sus subtareas, Esc sale. El orden de copiar es el de la pantalla. */
  const SEL = { on: false, ids: new Set(), last: null };
  const selScope = () => $('pjTasks') || $('pjHist');
  const selOrder = () => [...(selScope()?.querySelectorAll('[data-sel]') || [])].map((x) => Number(x.dataset.sel));
  function paintSel() {
    const scope = selScope();
    if (!scope) return;
    [...SEL.ids].forEach((id) => { if (!Items.get(id)) SEL.ids.delete(id); });  // lo borrado sale de la selección
    scope.classList.toggle('pj-selecting', SEL.on);
    scope.querySelectorAll('[data-sel]').forEach((x) => {
      const on = SEL.ids.has(Number(x.dataset.sel));
      x.classList.toggle('is-selected', on);
      // aria-selected solo vale en opciones de una lista con su rol: aquí la marca se anuncia como descripción de la fila
      if (SEL.on && on) x.setAttribute('aria-description', 'seleccionada'); else x.removeAttribute('aria-description');
    });
    document.querySelectorAll('[data-select-mode]').forEach((b) => b.setAttribute('aria-pressed', String(SEL.on)));
    const bar = $('pjBulk');
    if (!bar) return;
    bar.hidden = !SEL.on;
    if (!SEL.on) return;
    const n = SEL.ids.size, ids = [...SEL.ids], hist = tab === 'historial';
    const allDone = n && ids.every((id) => Items.get(id)?.done);
    const lbl = (ic, text, attrs, cls = 'btn btn-sm') => `<button type="button" class="${cls}" ${attrs} ${n ? '' : 'disabled'}>${icon(ic, 'icon-sm')}<span class="hide-mobile">${text}</span><span class="sr-only show-mobile">${text}</span></button>`;
    bar.innerHTML = `<span class="il-bulk-count tabular" aria-live="polite">${n ? `${n} seleccionada${n === 1 ? '' : 's'}` : 'Toca las tareas o subtareas que quieras'}</span>
      <button type="button" class="btn btn-ghost btn-sm" data-sb="all" title="Todo lo que se ve, con sus subtareas (Ctrl + A)">${icon('list-checks', 'icon-sm')}<span class="hide-mobile">Todo</span><span class="sr-only show-mobile">Seleccionar todo</span></button>
      ${n ? `<button type="button" class="btn btn-ghost btn-sm" data-sb="none">Ninguna</button>` : ''}
      <span class="grow"></span>
      ${lbl('copy', 'Copiar', 'data-sb="copy"', 'btn btn-sm btn-tinted')}
      ${hist ? lbl('archive-restore', 'Devolver', 'data-sb="unarchive"') : `${lbl(allDone ? 'rotate-ccw' : 'check', allDone ? 'Reabrir' : 'Completar', 'data-sb="done"')}
        ${lbl('archive', 'Al historial', 'data-sb="archive"')}
        ${lbl('ellipsis', 'Más', 'data-sb="more" aria-haspopup="menu"')}`}
      ${lbl('trash-2', 'Borrar', 'data-sb="delete"', 'btn btn-sm btn-danger')}
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-sb="close" aria-label="Terminar la selección (Esc)">${icon('x', 'icon-sm')}</button>`;
  }
  function clearSel() { SEL.on = false; SEL.ids.clear(); SEL.last = null; paintSel(); }
  function toggleSel(id, range = false) {
    SEL.on = true;
    if (range && SEL.last != null) {
      const o = selOrder(), [a, b] = [o.indexOf(SEL.last), o.indexOf(id)].sort((x, y) => x - y);
      if (a >= 0) o.slice(a, b + 1).forEach((x) => SEL.ids.add(x));
    } else if (SEL.ids.has(id)) SEL.ids.delete(id); else SEL.ids.add(id);
    SEL.last = id;
    paintSel();
  }
  function selectAllVisible() {
    SEL.on = true;
    selOrder().forEach((id) => { SEL.ids.add(id); Items.children(id).forEach((k) => SEL.ids.add(k.id)); });
    paintSel();
  }
  // Solo las de primer nivel: archivar, versión y fecha van con la tarea entera (sus subtareas la siguen)
  const topOnly = (ids) => ids.filter((id) => !Items.get(id)?.parent_id);
  async function onSelBar(e) {
    const b = e.target.closest('[data-sb]');
    if (!b) return;
    const act = b.dataset.sb, ids = selOrder().filter((id) => SEL.ids.has(id)).concat([...SEL.ids].filter((id) => !selOrder().includes(id)));
    if (act === 'close') return clearSel();
    if (act === 'all') return selectAllVisible();
    if (act === 'none') { SEL.ids.clear(); paintSel(); return; }
    if (!ids.length) return;
    if (act === 'copy') { ItemCopy.open(ids, ids); return; }
    if (act === 'delete') {
      if (ids.length > 3 && !(await uiConfirm(`¿Borrar ${ids.length} tareas y subtareas?`, 'Van a la papelera (30 días) y puedes deshacerlo ahora mismo.', { confirmLabel: 'Borrar', danger: true }))) return;
      // Una subtarea cuyo padre también se borra ya va con él
      const del = ids.filter((id) => !SEL.ids.has(Items.get(id)?.parent_id));
      await Items.remove(del, { label: `${ids.length === 1 ? 'Tarea borrada' : `${ids.length} borradas`}` }).catch(() => {});
      clearSel(); await refresh(); return;
    }
    if (act === 'done') {
      const allDone = ids.every((id) => Items.get(id)?.done);
      await Items.bulk(ids, allDone ? 'reopen' : 'done').catch(() => {});
      await refresh(); paintSel(); return;
    }
    if (act === 'archive') { await archiveIds(topOnly(ids)); clearSel(); return; }
    if (act === 'unarchive') { await unarchiveIds(topOnly(ids)); clearSel(); return; }
    if (act === 'more') {
      const tops = topOnly(ids);
      const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
      const vers = P.versiones.filter((v) => v.estado !== 'cerrada');
      const setVer = async (v) => { for (const id of tops) await Items.update(id, { version_id: v }).catch(() => {}); await refresh(); paintTasks(); };
      openMenu(b, [
        ...Object.entries(PRIOS).map(([k, l]) => ({ label: `Prioridad ${l.toLowerCase()}`, icon: 'flag', onClick: () => Items.bulk(ids, 'priority', { value: k }) })),
        { label: 'Sin prioridad', icon: 'flag-off', onClick: () => Items.bulk(ids, 'priority', { value: '' }) },
        { separator: true },
        ...vers.map((v) => ({ label: `A la versión ${v.nombre}`, icon: 'milestone', onClick: () => setVer(v.id) })),
        { label: 'Sin versión', icon: 'milestone', onClick: () => setVer(0) },
        { separator: true },
        { label: 'Fecha: hoy', icon: 'calendar', onClick: () => Items.bulk(ids, 'due', { value: iso(0) }) },
        { label: 'Fecha: mañana', icon: 'calendar', onClick: () => Items.bulk(ids, 'due', { value: iso(1) }) },
        { label: 'Fecha: en una semana', icon: 'calendar-range', onClick: () => Items.bulk(ids, 'due', { value: iso(7) }) },
        { label: 'Quitar la fecha', icon: 'calendar-x', onClick: () => Items.bulk(ids, 'due', { value: '' }) },
      ]);
    }
  }
  document.addEventListener('click', (e) => { if (e.target.closest('#pjBulk')) onSelBar(e); });
  // En modo selección, tocar una fila (o una subtarea) la marca en vez de abrirla; Ctrl/⌘ + clic entra en el modo
  document.addEventListener('click', (e) => {
    const row = e.target.closest('#pjTasks [data-sel], #pjHist [data-sel]');
    if (!row || !P) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!SEL.on && !mod) return;
    if (e.target.closest('[data-drag-handle], input[type=checkbox], .pj-sub-add, [data-fold-task]') && !mod) return;
    e.preventDefault();
    e.stopPropagation();
    toggleSel(Number(row.dataset.sel), e.shiftKey);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!P || document.querySelector('dialog[open]') || !selScope()) return;
    const t = e.target, typing = /^(input|textarea|select)$/i.test(t?.tagName || '') || t?.isContentEditable;
    if (typing) return;
    if (e.key === 'Escape' && SEL.on) { e.preventDefault(); clearSel(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && (selScope().contains(t) || SEL.on)) { e.preventDefault(); selectAllVisible(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && SEL.ids.size && !String(getSelection())) {
      e.preventDefault(); const o = selOrder(); ItemCopy.open([...SEL.ids].sort((a, b) => o.indexOf(a) - o.indexOf(b)), o); return;
    }
    if ((e.key === 'x' || e.key === 'X') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const li = t.closest?.('[data-row]');
      if (li && t === li) { e.preventDefault(); e.stopPropagation(); toggleSel(Number(li.dataset.id)); }
    }
  }, true);

  /* ---------- Teclado en las filas (como en Tareas): ↑ ↓ / J K moverse, Intro abrir, Espacio hecha, E subtarea,
     C copiar (Ctrl+C con sus subtareas), H al historial / devolver, Supr borrar. Mayús+H: todas las hechas al historial ---------- */
  let rowFocus = null, gAt = 0;
  const rowsIn = (el) => [...el.querySelectorAll('[data-row]')].filter((r) => r.offsetParent);
  function restoreRowFocus(el) {
    const rows = [...el.querySelectorAll('[data-row]')];  // un solo punto de entrada con Tab (tabindex itinerante)
    (rows.find((r) => Number(r.dataset.id) === rowFocus) || rows[0])?.setAttribute('tabindex', '0');
    if (rowFocus == null) return;
    const ae = document.activeElement;
    if (ae && ae !== document.body && el.contains(ae)) return;
    if (ae && ae !== document.body && !el.contains(ae)) { rowFocus = null; return; }
    const li = el.querySelector(`[data-row][data-id="${rowFocus}"]`);
    if (li) li.focus({ preventScroll: true });
  }
  function focusRow(li) {
    if (!li) return;
    rowsIn(li.closest('#pjTasks, #pjHist') || document).forEach((r) => r.setAttribute('tabindex', r === li ? '0' : '-1'));
    rowFocus = Number(li.dataset.id);
    li.focus();
    li.scrollIntoView({ block: 'nearest' });
  }
  document.addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) gAt = Date.now(); }, true);
  document.addEventListener('focusin', (e) => { const li = e.target.closest?.('[data-row]'); if (li && P) rowFocus = Number(li.dataset.id); });
  document.addEventListener('keydown', (e) => {
    const li = e.target.closest?.('[data-row]');
    if (!li || e.target !== li || !P || e.defaultPrevented || e.metaKey || document.querySelector('dialog[open]')) return;
    const id = Number(li.dataset.id), it = Items.get(id), k = e.key;
    if (!it) return;
    const scope = li.closest('#pjTasks, #pjHist');
    if (e.ctrlKey) {
      if (k.toLowerCase() === 'c' && !String(getSelection())) { e.preventDefault(); copyTask(id, null, true); }
      return;
    }
    if (e.altKey || (e.shiftKey && k !== ' ')) return;  // Alt + flechas: arrastre con teclado (sortable.js); Mayús+H: todas
    if (Date.now() - gAt < 1200 && k.toLowerCase() !== 'g') return;  // G + letra: ir a otra sección
    const rows = rowsIn(scope), at = rows.indexOf(li);
    const act = {
      ArrowDown: () => focusRow(rows[at + 1]), j: () => focusRow(rows[at + 1]),
      ArrowUp: () => focusRow(rows[at - 1]), k: () => focusRow(rows[at - 1]),
      Home: () => focusRow(rows[0]), End: () => focusRow(rows[rows.length - 1]),
      Enter: () => openFicha(id), o: () => openFicha(id),
      ' ': () => Items.setDone(id, !it.done).then(refresh),
      e: () => li.querySelector('[data-add-sub]')?.click(),
      c: () => copyTask(id, li.querySelector('[data-copy-task]')),
      h: () => {
        if (!it.archivada && !it.done) { toast('Solo lo hecho va al historial', { type: 'info', duration: 1600 }); return; }
        focusRow(rows[at + 1] || rows[at - 1]);  // la fila se va de esta vista: el foco sigue en la lista
        if (it.archivada) unarchiveIds([id]); else archiveIds([id]);
      },
      Delete: () => { focusRow(rows[at + 1] || rows[at - 1]); Items.remove(id, { label: 'Tarea borrada' }); },
    }[k.length === 1 ? k.toLowerCase() : k] || (k === 'Backspace' ? () => { focusRow(rows[at + 1] || rows[at - 1]); Items.remove(id, { label: 'Tarea borrada' }); } : null);
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  });
  // Entrar en la lista con el teclado: ↓ desde la búsqueda lleva a la primera fila
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' || (e.target.id !== 'pjTq' && e.target.id !== 'pjHq')) return;
    const first = rowsIn($(e.target.id === 'pjTq' ? 'pjTasks' : 'pjHist') || document)[0];
    if (first) { e.preventDefault(); focusRow(first); }
  });

  let IDEAS = null;  // la lista montada: al repintar se desmonta la anterior
  function renderIdeas(box) {
    IDEAS?.desmontar();
    box.innerHTML = `<div class="row pj-toolbar">${altaBtnHTML('idea')}</div><div id="pjIdeas"></div>`;
    wireAlta(box);
    IDEAS = ItemList.mount($('pjIdeas'), { variant: 'page', filters: { contexto: 'proyectos', proyecto: P.id, type: 'idea' } });
  }

  /* ---------- Versiones: crear, asignar tareas, progreso y cerrar con registro de cambios ---------- */
  function renderVersiones(box) {
    const vs = [...P.versiones].reverse();
    box.innerHTML = `<div class="row pj-toolbar"><button type="button" class="btn btn-tinted btn-sm" data-new-version>${icon('plus', 'icon-sm')}Versión</button>
      <span class="tiny muted">Cada versión es un hito: título, descripción y fecha objetivo. Al cerrarla, sus tareas hechas forman el registro de cambios.</span></div>
      ${vs.length ? `<ul class="pj-versions">${vs.map((v) => `<li class="pj-version${v.estado === 'cerrada' ? ' is-closed' : ''}" data-v="${v.id}">
        <div class="pj-version-head"><h3>${esc(v.nombre)}${v.titulo ? ` <span class="pj-version-title">· ${esc(v.titulo)}</span>` : ''}</h3>
          <span class="tag">${v.estado === 'cerrada' ? `${icon('circle-check', 'icon-sm')}Cerrada` : 'Abierta'}</span>
          ${v.fecha_objetivo ? `<span class="small muted">${icon('calendar', 'icon-sm')}${fmtDay(v.fecha_objetivo)}</span>` : ''}
          <span class="grow"></span><span class="small tabular">${v.hechas}/${v.total} · ${v.progreso} %</span>
          ${v.estado === 'abierta' ? `<button type="button" class="btn btn-sm" data-assign>${icon('list-plus', 'icon-sm')}<span class="hide-mobile">Asignar tareas</span></button>
            <button type="button" class="btn btn-tinted btn-sm" data-close-v>${icon('circle-check', 'icon-sm')}Cerrar</button>` : `<button type="button" class="btn btn-ghost btn-sm" data-edit-log>${icon('pencil', 'icon-sm')}Editar registro</button>`}
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-v-menu aria-label="Más acciones de ${esc(v.nombre)}" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button></div>
        <div class="pj-progress"><span style="width:${v.progreso}%"></span></div>
        ${v.descripcion ? `<div class="md pj-version-desc">${renderMd(v.descripcion)}</div>` : ''}
        ${v.changelog ? `<div class="md pj-log">${renderMd(v.changelog)}</div>` : ''}
        ${v.estado === 'abierta' ? `<ul class="pj-vtasks">${Items.state.items.filter((i) => i.version_id === v.id && !i.parent_id).map((i) => `<li class="${i.done ? 'is-done' : ''}">${icon(i.done ? 'circle-check' : 'circle', 'icon-sm')}${esc(i.text.split('\n')[0])}</li>`).join('')}</ul>` : ''}
      </li>`).join('')}</ul>` : emptyState({ iconName: 'milestone', title: 'Sin versiones', text: 'Crea la primera (v0.1) con un título, una fecha objetivo y lo que quieres conseguir.', compact: true })}`;
    box.querySelector('[data-new-version]').addEventListener('click', newVersion);
    box.querySelectorAll('[data-v]').forEach((li) => {
      const v = P.versiones.find((x) => x.id === Number(li.dataset.v));
      li.querySelector('[data-assign]')?.addEventListener('click', () => assignTasks(v));
      li.querySelector('[data-close-v]')?.addEventListener('click', () => closeVersion(v));
      li.querySelector('[data-edit-log]')?.addEventListener('click', () => editLog(v));
      li.querySelector('[data-v-menu]')?.addEventListener('click', (e) => openMenu(e.currentTarget, [
        { label: 'Editar nombre, título, fecha o descripción', icon: 'pencil', onClick: () => editVersion(v) },
        v.estado === 'cerrada' && { label: 'Reabrir', icon: 'rotate-ccw', onClick: () => api(`/api/proyectos/versiones/${v.id}`, { method: 'PATCH', body: { estado: 'abierta' } }).then(reload) },
        { label: 'Borrar la versión', icon: 'trash-2', danger: true, onClick: async () => {
          if (!(await uiConfirm(`¿Borrar ${v.nombre}?`, 'Sus tareas no se borran: se quedan sin versión.', { confirmLabel: 'Borrar', danger: true }))) return;
          const res = await api(`/api/proyectos/versiones/${v.id}`, { method: 'DELETE' });
          reload();
          undoToast('Versión en la papelera', res, reload);
        } },
      ].filter(Boolean)));
    });
  }
  const renderMd = (t) => (window.marked && window.DOMPurify ? renderMarkdown(t, { breaks: false }) : `<pre>${esc(t)}</pre>`);
  const reload = async () => { await refresh(); await Ctx.load(true).catch(() => {}); await Items.load(); renderProject(); };

  const versionFields = (v) => `<div class="row"><label class="field"><span class="field-label">Nombre</span><input name="nombre" class="input" required maxlength="30" value="${esc(v.nombre)}"></label>
      <label class="field grow"><span class="field-label">Fecha objetivo</span><input name="fecha" type="date" class="input" value="${esc(v.fecha_objetivo || '')}"></label></div>
    <label class="field"><span class="field-label">Título (opcional)</span><input name="titulo" class="input" maxlength="120" value="${esc(v.titulo || '')}" placeholder="Tablero con columnas…"></label>
    <label class="field"><span class="field-label">Descripción (Markdown, opcional)</span><textarea name="descripcion" class="textarea" rows="4" maxlength="20000" placeholder="Qué entra en esta versión y por qué">${esc(v.descripcion || '')}</textarea></label>`;
  async function newVersion() {
    const last = P.versiones[P.versiones.length - 1]?.nombre || 'v0.0';
    const m = last.match(/^v(\d+)\.(\d+)/);
    const sug = m ? `v${m[1]}.${Number(m[2]) + 1}` : 'v0.1';
    const res = await form('Nueva versión', versionFields({ nombre: sug }), 'Crear');
    if (!res) return;
    try { await api(`/api/proyectos/${P.id}/versiones`, { method: 'POST', body: { nombre: res.nombre, fecha_objetivo: res.fecha || null, titulo: res.titulo, descripcion: res.descripcion } }); } catch { return; }
    reload();
  }
  async function editVersion(v) {
    const res = await form(v.nombre, versionFields(v), 'Guardar');
    if (!res) return;
    try { await api(`/api/proyectos/versiones/${v.id}`, { method: 'PATCH', body: { nombre: res.nombre, fecha_objetivo: res.fecha || '', titulo: res.titulo, descripcion: res.descripcion } }); } catch { return; }
    reload();
  }

  async function assignTasks(v) {
    await Items.ready();
    const cand = Items.state.items.filter((i) => i.proyecto_id === P.id && !i.parent_id && i.type === 'tarea' && (!i.version_id || i.version_id === v.id || P.versiones.find((x) => x.id === i.version_id)?.estado === 'cerrada' && !i.done));
    if (!cand.length) { toast('No hay tareas del proyecto sin versión', { type: 'info' }); return; }
    const res = await form(`Tareas de ${v.nombre}`, `<ul class="list pj-pick">${cand.map((i) => `<li class="list-row"><label class="row grow"><input type="checkbox" class="checkbox" name="t${i.id}" ${i.version_id === v.id ? 'checked' : ''}>
      <span class="${i.done ? 'muted' : ''}">${esc(i.text.split('\n')[0])}</span></label></li>`).join('')}</ul>`, 'Guardar');
    if (!res) return;
    for (const i of cand) {
      const want = !!res[`t${i.id}`];
      if (want !== (i.version_id === v.id)) await api(`/api/items/${i.id}`, { method: 'PATCH', quiet: true, body: { version_id: want ? v.id : 0 } });
    }
    reload();
  }

  async function closeVersion(v) {
    const prev = await api(`/api/proyectos/versiones/${v.id}/changelog`);
    const otras = P.versiones.filter((x) => x.estado === 'abierta' && x.id !== v.id);
    const abiertas = Items.state.items.filter((i) => i.version_id === v.id && !i.parent_id && !i.done).length;
    const res = await form(`Cerrar ${v.nombre}`, `
      <label class="field"><span class="field-label">Registro de cambios (puedes editarlo)</span><textarea name="log" class="textarea pj-log-edit" rows="10" maxlength="50000">${esc(prev.changelog)}</textarea></label>
      ${abiertas ? `<label class="field"><span class="field-label">${abiertas} tareas sin hacer pasan a</span><select name="mover" class="select"><option value="">Ninguna versión</option>${otras.map((x) => `<option value="${x.id}">${esc(x.nombre)}</option>`).join('')}</select></label>` : ''}`, 'Cerrar la versión');
    if (!res) return;
    const r = await api(`/api/proyectos/versiones/${v.id}/cerrar`, { method: 'POST', body: { mover_a: Number(res.mover) || null } });
    if (res.log.trim() !== r.changelog.trim()) await api(`/api/proyectos/versiones/${v.id}`, { method: 'PATCH', body: { changelog: res.log } });
    toast(`${v.nombre} cerrada`, { type: 'success' });
    reload();
  }

  async function editLog(v) {
    const res = await form(`Registro de ${v.nombre}`, `<textarea name="log" class="textarea pj-log-edit" rows="12" maxlength="50000" aria-label="Registro de cambios">${esc(v.changelog || '')}</textarea>`, 'Guardar');
    if (!res) return;
    await api(`/api/proyectos/versiones/${v.id}`, { method: 'PATCH', body: { changelog: res.log } });
    reload();
  }

  /* ---------- Registro de cambios: todas las versiones cerradas, de la más nueva a la más vieja ---------- */
  const dateOfClose = (v) => (v.cerrada_at ? PjVistas.isoOf(new Date(v.cerrada_at * 1000)) : null);
  // El registro generado empieza con su propia cabecera «## vX…»: aquí la pone la tarjeta
  const logBody = (v) => String(v.changelog || '').replace(/^\s*##\s+v[^\n]*\n+/, '').trim();
  function changelogMd() {
    const closed = P.versiones.filter((v) => v.estado === 'cerrada').sort((a, b) => (b.cerrada_at || 0) - (a.cerrada_at || 0));
    const open = P.versiones.filter((v) => v.estado === 'abierta');
    const parts = [`# Registro de cambios · ${P.nombre}`, '', 'Formato: una sección por versión, de la más nueva a la más vieja.', ''];
    const pend = open.flatMap((v) => Items.state.items.filter((i) => i.version_id === v.id && !i.parent_id && i.done));
    if (pend.length) parts.push('## [Sin publicar]', '', ...pend.map((i) => `- ${i.text.split('\n')[0]}`), '');
    closed.forEach((v) => {
      parts.push(`## [${v.nombre}] - ${dateOfClose(v) || ''}${v.titulo ? ` · ${v.titulo}` : ''}`, '');
      if (v.descripcion) parts.push(v.descripcion.trim(), '');
      if (logBody(v)) parts.push(logBody(v), '');
    });
    return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }
  function renderCambios(box) {
    const closed = P.versiones.filter((v) => v.estado === 'cerrada').sort((a, b) => (b.cerrada_at || 0) - (a.cerrada_at || 0));
    const open = P.versiones.filter((v) => v.estado === 'abierta');
    const pend = open.map((v) => [v, Items.state.items.filter((i) => i.version_id === v.id && !i.parent_id && i.done)]).filter(([, l]) => l.length);
    box.innerHTML = `<div class="row pj-toolbar"><button type="button" class="btn btn-tinted btn-sm" data-copy-log ${closed.length || pend.length ? '' : 'disabled'}>${icon('copy', 'icon-sm')}Copiar como CHANGELOG.md</button>
        <span class="tiny muted">Lo que cambió en cada versión, de la más nueva a la más vieja. Se escribe solo al cerrar una versión (Versiones → Cerrar).</span></div>
      ${!closed.length && !pend.length ? emptyState({ iconName: 'history', title: 'Aún no hay cambios publicados', text: 'Cierra una versión con tareas hechas y su registro aparecerá aquí.', compact: true }) : `<ol class="pj-changelog">
        ${pend.map(([v, l]) => `<li class="pj-cl is-pending"><div class="pj-cl-rail" aria-hidden="true"></div><div class="pj-cl-body">
          <h3>${esc(v.nombre)} <span class="tag">Sin publicar</span></h3>${v.titulo ? `<p class="pj-version-title">${esc(v.titulo)}</p>` : ''}
          <ul class="pj-cl-list">${l.map((i) => `<li>${esc(i.text.split('\n')[0])}</li>`).join('')}</ul></div></li>`).join('')}
        ${closed.map((v) => `<li class="pj-cl"><div class="pj-cl-rail" aria-hidden="true"></div><div class="pj-cl-body">
          <h3>${esc(v.nombre)}${v.titulo ? ` <span class="pj-version-title">· ${esc(v.titulo)}</span>` : ''}</h3>
          <p class="tiny muted">${dateOfClose(v) ? `<time datetime="${dateOfClose(v)}">${fmtDay(dateOfClose(v))}</time>` : ''}${v.fecha_objetivo ? ` · objetivo ${fmtDay(v.fecha_objetivo)}` : ''} · ${v.hechas} tareas</p>
          ${v.descripcion ? `<div class="md pj-version-desc">${renderMd(v.descripcion)}</div>` : ''}
          ${logBody(v) ? `<div class="md pj-log">${renderMd(logBody(v))}</div>` : '<p class="small muted">Sin registro.</p>'}</div></li>`).join('')}</ol>`}`;
    box.querySelector('[data-copy-log]')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(changelogMd()); toast('CHANGELOG.md copiado', { type: 'success', duration: 1600 }); } catch { toast('No se pudo copiar', { type: 'error' }); }
    });
  }

  /* ---------- Esquemas: los tableros del Inbox de este proyecto ---------- */
  async function renderEsquemas(box) {
    const all = (await api('/api/boards', { quiet: true })).boards.filter((b) => b.proyecto_id === P.id);
    box.innerHTML = `<div class="row pj-toolbar"><button type="button" class="btn btn-tinted btn-sm" data-new-board>${icon('plus', 'icon-sm')}Esquema</button>
      <span class="tiny muted">Empiezan con las versiones, las tareas y las ideas del proyecto; se dibujan en el Inbox.</span></div>
      ${all.length ? `<ul class="list">${all.map((b) => `<li><a class="list-row" href="/inbox?esquema=${b.id}">${icon('shapes', 'icon-sm')}<span class="row-main"><span class="row-title">${esc(b.name)}</span>
        <span class="row-sub">${timeAgo(b.updated_at)}</span></span>${icon('chevron-right', 'icon-sm')}</a></li>`).join('')}</ul>`
        : emptyState({ iconName: 'shapes', title: 'Sin esquemas', text: 'Crea uno (arquitectura, flujo, ideas) o asocia uno existente desde el Inbox: menú del tablero → «Contexto o proyecto…».', compact: true })}`;
    box.querySelector('[data-new-board]').addEventListener('click', async () => {
      const name = (await uiPrompt('Nuevo esquema', { label: 'Nombre', value: `${P.nombre} · esquema`, confirmLabel: 'Crear' }))?.trim();
      if (!name) return;
      // Empieza rellenado: versiones en orden con sus tareas vivas, lo suelto y las ideas (app/esquema_auto.py)
      const r = await api('/api/boards', { method: 'POST', body: { name, proyecto_id: P.id, rellenar: true } });
      location.href = `/inbox?esquema=${r.id}`;
    });
  }

  /* ---------- Cuaderno: un .md del proyecto, fuera de Notas (cuaderno.js); la bitácora antigua se puede traer ---------- */
  function renderCuaderno(box) {
    if (CUAD && CUAD.id === P.id) { CUAD.poner(box); return; }
    CUAD?.destruir();
    CUAD = Cuaderno.mount(box, { tipo: 'proyecto', id: P.id, titulo: P.nombre });
  }

  /* ---------- Hojas de cálculo del proyecto (hojas.js): la lista o la abierta; una tarea puede cambiar sus celdas ---------- */
  function renderHojas(box) {
    if (HOJAS && HOJAS.proyecto_id === P.id) { HOJAS.poner(box); return; }
    HOJAS?.destruir();
    HOJAS = Hojas.panel(box, { proyecto_id: P.id, abierta: hojaUrl, alCambiar: (id) => { hojaUrl = id; syncUrl(); } });
  }

  /* ---------- Enlaces: repositorio, carpeta (abrir o copiar), Git (solo lectura) y los que quieras ---------- */
  async function renderEnlaces(box) {
    box.innerHTML = `<div class="pj-links">
      <section class="panel"><div class="panel-header"><h2>${icon('link', 'icon-sm')}Enlaces</h2><span class="grow"></span><button type="button" class="btn btn-ghost btn-sm" data-edit-proj>${icon('pencil', 'icon-sm')}Editar</button></div>
        <div class="panel-body"><ul class="list">
          ${P.repo_url ? `<li><a class="list-row" href="${esc(P.repo_url)}" target="_blank" rel="noopener noreferrer">${icon('git-branch', 'icon-sm')}<span class="row-main"><span class="row-title">Repositorio</span><span class="row-sub">${esc(P.repo_url)}</span></span>${icon('external-link', 'icon-sm')}</a></li>` : ''}
          ${(P.enlaces || []).map((l) => `<li><a class="list-row" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${icon('link', 'icon-sm')}<span class="row-main"><span class="row-title">${esc(l.titulo)}</span><span class="row-sub">${esc(l.url)}</span></span>${icon('external-link', 'icon-sm')}</a></li>`).join('')}
          ${P.carpeta ? `<li class="list-row">${icon('folder', 'icon-sm')}<span class="row-main"><span class="row-title">Carpeta</span><span class="row-sub">${esc(P.carpeta)}</span></span>
            <button type="button" class="btn btn-ghost btn-sm" data-open-folder>${icon('folder-open', 'icon-sm')}Abrir</button><button type="button" class="btn btn-ghost btn-icon btn-sm" data-copy aria-label="Copiar ruta">${icon('copy', 'icon-sm')}</button></li>` : ''}
          ${!P.repo_url && !P.carpeta && !(P.enlaces || []).length ? '<li class="list-row muted small">Añade el repositorio, la carpeta o enlaces con «Editar».</li>' : ''}
        </ul></div></section>
      <section class="panel"><div class="panel-header"><h2>${icon('git-commit-horizontal', 'icon-sm')}Git</h2><span class="tiny muted">solo lectura</span></div><div class="panel-body" id="pjGit"><span class="skeleton skeleton-line"></span></div></section></div>`;
    box.querySelector('[data-edit-proj]').addEventListener('click', () => projectDialog(P));
    box.querySelector('[data-open-folder]')?.addEventListener('click', () => Ctx.openFolder('proyecto', P.id));
    let abs = null;
    if (P.carpeta) api(`/api/abrir/proyecto/${P.id}`, { quiet: true }).then((r) => { abs = r.absoluta; }).catch(() => {});
    box.querySelector('[data-copy]')?.addEventListener('click', () => Ctx.copyPath(abs));
    const g = await api(`/api/proyectos/${P.id}/git`, { quiet: true }).catch(() => ({ disponible: false, motivo: 'No se pudo leer' }));
    $('pjGit').innerHTML = g.disponible ? `<p class="small"><b>${esc(g.rama)}</b> · último commit: ${esc(g.ultimo?.mensaje || '')}</p>
      <p class="tiny muted">${esc(g.ultimo?.hash || '')} · ${esc(g.ultimo?.autor || '')} · ${g.ultimo ? new Date(g.ultimo.fecha).toLocaleString('es-ES') : ''}</p>
      ${g.etiquetas.length ? `<div class="chips">${g.etiquetas.map((t) => `<span class="tag">${icon('tag', 'icon-sm')}${esc(t)}</span>`).join('')}</div>` : '<p class="tiny muted">Sin etiquetas de versión.</p>'}`
      : `<p class="small muted">${esc(g.motivo || 'Sin repositorio')}. Pon la carpeta del proyecto (relativa a la raíz de proyectos) para ver su último commit y sus etiquetas.</p>`;
  }

  /* =====================================================================
     Crear y editar
     ===================================================================== */
  async function projectDialog(p = null) {
    const res = await form(p ? `Editar ${p.nombre}` : 'Nuevo proyecto', `
      <label class="field"><span class="field-label">Nombre</span><input name="nombre" class="input" required maxlength="120" value="${esc(p?.nombre || '')}" placeholder="Panel Maestro…"></label>
      <label class="field"><span class="field-label">Descripción (Markdown)</span><textarea name="descripcion" class="textarea" rows="5" maxlength="20000" placeholder="Objetivo, alcance, enlaces… «- [ ]» para una lista de pendientes">${esc(p?.descripcion || '')}</textarea></label>
      <div class="row pj-form-row"><label class="field grow"><span class="field-label">Estado</span><select name="estado" class="select">${Object.entries(ESTADOS).map(([k, l]) => `<option value="${k}" ${(p?.estado || 'en-curso') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field grow"><span class="field-label">Prioridad</span><select name="prioridad" class="select"><option value="">Sin prioridad</option>${Object.entries(PRIOS).map(([k, l]) => `<option value="${k}" ${p?.prioridad === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="row pj-form-row"><label class="field grow"><span class="field-label">Inicio</span><input name="fecha_inicio" type="date" class="input" value="${esc(p?.fecha_inicio || '')}"></label>
        <label class="field grow"><span class="field-label">Fin (objetivo)</span><input name="fecha_fin" type="date" class="input" value="${esc(p?.fecha_fin || '')}"></label></div>
      <label class="field"><span class="field-label">Etiquetas (separadas por comas)</span><input name="etiquetas" class="input" maxlength="600" value="${esc((p?.etiquetas || []).join(', '))}" placeholder="web, universidad, hardware…"></label>
      <div class="row pj-form-row"><label class="field grow"><span class="field-label">Carpeta (en la raíz de proyectos)</span><input name="carpeta" class="input" maxlength="1000" value="${esc(p?.carpeta || '')}" placeholder="panel-maestro…"></label>
        <label class="field grow"><span class="field-label">Repositorio (URL)</span><input name="repo_url" class="input" type="url" maxlength="1000" value="${esc(p?.repo_url || '')}" placeholder="https://github.com/…"></label></div>
      <fieldset class="field"><legend class="field-label">Color</legend><div class="uni-colors pj-colors">${Array.from({ length: 10 }, (_, i) => `<label class="uni-color" style="--c:var(--cat-${i})"><input type="radio" name="color" value="cat-${i}" ${(p?.color || 'cat-3') === `cat-${i}` ? 'checked' : ''}><span class="sr-only">Color ${i + 1}</span></label>`).join('')}</div></fieldset>
      <label class="field"><span class="field-label">Enlaces (uno por línea: «Docs https://…»)</span><textarea name="enlaces" class="textarea" rows="2" maxlength="5000">${esc((p?.enlaces || []).map((l) => `${l.titulo} ${l.url}`).join('\n'))}</textarea></label>`, p ? 'Guardar' : 'Crear', '');
    if (!res) return;
    if (res.fecha_inicio && res.fecha_fin && res.fecha_fin < res.fecha_inicio) { toast('El fin tiene que ser después del inicio', { type: 'error' }); return; }
    const enlaces = res.enlaces.split('\n').map((l) => l.trim().match(/^(.*?)\s*(https?:\/\/\S+)$/i)).filter(Boolean).map((m) => ({ titulo: m[1] || 'Enlace', url: m[2] }));
    const body = { nombre: res.nombre.trim(), descripcion: res.descripcion, estado: res.estado, carpeta: res.carpeta.trim(), repo_url: res.repo_url.trim(), color: res.color, enlaces,
      prioridad: res.prioridad, fecha_inicio: res.fecha_inicio, fecha_fin: res.fecha_fin, etiquetas: res.etiquetas.split(',').map((t) => t.trim()).filter(Boolean) };
    try {
      if (p) { await api(`/api/proyectos/${p.id}`, { method: 'PATCH', body }); if (slug) reload(); else loadList(); } else {
        const r = await api('/api/proyectos', { method: 'POST', body: { ...body, prioridad: body.prioridad || null, fecha_inicio: body.fecha_inicio || null, fecha_fin: body.fecha_fin || null } });
        location.href = `/proyectos/${encodeURIComponent(r.slug)}`;
      }
    } catch { /* api avisa */ }
  }
  $('pjNew').addEventListener('click', () => projectDialog());
  $('pjMenu').addEventListener('click', (e) => openMenu(e.currentTarget, [
    { label: 'Editar el proyecto', icon: 'pencil', onClick: () => projectDialog(P) },
    ...Object.entries(ESTADOS).filter(([k]) => k !== P.estado).map(([k, l]) => ({ label: `Marcar «${l}»`, icon: 'flag', onClick: () => api(`/api/proyectos/${P.id}`, { method: 'PATCH', body: { estado: k } }).then(reload) })),
    P.carpeta && { label: 'Abrir la carpeta', icon: 'folder-open', onClick: () => Ctx.openFolder('proyecto', P.id) },
    { label: 'Ver en Tareas (contexto Proyectos)', icon: 'list-todo', onClick: () => { Ctx.set('proyectos'); location.href = '/tareas'; } },
  ].filter(Boolean)));

  function form(title, body, okLabel, size = 'modal-sm') {
    return new Promise((resolve) => {
      const dlg = crearModalFormulario(title, body, {
        clase: size, guardar: okLabel,
      });
      let result = null;
      const f = dlg.querySelector('form');
      f.autocomplete = 'off';
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!f.reportValidity()) return;
        result = {};
        [...f.elements].forEach((el) => {
          if (!el.name) return;
          if (el.type === 'checkbox') result[el.name] = el.checked;
          else if (el.type === 'radio') { if (el.checked) result[el.name] = el.value; } else result[el.name] = el.value;
        });
        closeModal(dlg);
      });
      openModal(dlg, { focus: 'input, textarea, select', onClose: () => { dlg.remove(); resolve(result); } });
    });
  }

  /* =====================================================================
     Atajos: N nuevo, / buscar, V vista, 1–9 pestañas, Mayús+H hechas al historial (los de cada fila, arriba)
     ===================================================================== */
  const typing = (t) => /^(input|textarea|select)$/i.test(t?.tagName || '') || t?.isContentEditable;
  // «/» también es del panel (búsqueda global): aquí busca en la página, así que va antes, en captura
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || e.target.closest?.('.hj') || document.querySelector('dialog[open]')) return;
    const input = $('pjSearch') || (tab === 'tareas' ? $('pjTq') : tab === 'historial' ? $('pjHq') : null);
    if (!input) return;
    e.preventDefault(); e.stopPropagation();
    input.focus(); input.select();
  }, true);
  // «C» (captura): dentro de un proyecto, en su campo (como N); en la lista de proyectos, el diálogo con «Proyectos»
  capturaAqui(() => {
    if (!slug || !P) return false;
    if (tab !== 'tareas' && tab !== 'ideas') setTab('tareas');
    return abrirAlta({ type: tab === 'ideas' ? 'idea' : 'tarea' });
  });
  window.capturaDonde = () => (P ? `p:${P.id}` : 'proyectos');
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if (k === 'n') {
      e.preventDefault();
      if (!slug) { projectDialog(); return; }
      if (tab !== 'tareas' && tab !== 'ideas') setTab('tareas');
      abrirAlta({ type: tab === 'ideas' ? 'idea' : 'tarea' });
      return;
    }
    if (k === 'v') {
      e.preventDefault();
      const dir = e.shiftKey ? -1 : 1;
      if (!slug) { setListView(Rejilla.rueda(LIST_VIEWS.map(([x]) => x), pref('proyectos.vista', 'tarjetas'), dir)); return; }
      if (tab === 'tareas') rotarTareas(dir);
      return;
    }
    if (slug && e.key === 'H' && e.shiftKey && tab === 'tareas') { e.preventDefault(); archiveIds(mineFiltered().filter((i) => i.done).map((i) => i.id)); return; }
    if (slug && /^[1-9]$/.test(e.key) && TABS[Number(e.key) - 1]) { e.preventDefault(); setTab(TABS[Number(e.key) - 1][0]); }
  });
  // En un campo de búsqueda, Esc lo vacía y devuelve el foco a la página
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ['pjSearch', 'pjTq', 'pjHq'].includes(e.target.id) && e.target.value) {
      e.preventDefault();
      e.target.value = '';
      e.target.dispatchEvent(new Event('input'));
    }
  });

  onDataChange(/^\/api\/proyectos/, () => { if (!slug) loadList(); });
  if (slug) loadProject(); else loadList();
})();
