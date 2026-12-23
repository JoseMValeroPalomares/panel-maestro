/* ==========================================================================
   tareas-tablero.js — Tareas en columnas, como el tablero de Proyectos (mismas clases `pj-*` de proyectos.css).
   Por estado (Por hacer · En curso · Hecho), prioridad o categoría; dentro de cada columna, separadas por su categoría,
   proyecto o asignatura. Arrastrar cambia lo de la columna. Los filtros son los de la lista (`vista.matches`); por
   estado se ven también las hechas, que tienen su columna.
     TareasTablero({ vista, vistas, bloques, bloqueDe, soltarEnCategoria }) → { mostrar(sí), pintar() }
   Preferencias: `tareas.tablero-agrupar`, `tareas.wip` (máximo «En curso»; 0 = sin límite), `tareas.tablero-pasos`.
   ========================================================================== */
window.TareasTablero = ({ vista, vistas, bloques, bloqueDe, soltarEnCategoria }) => {
  const caja = document.getElementById('tTablero'), agrupar = document.getElementById('tTabAgrupar');
  const esc = escapeHtml;
  const GRUPOS = ['estado', 'prioridad', 'categoria'];
  const NOMBRE = { estado: 'el estado', prioridad: 'la prioridad', categoria: 'la categoría' };
  const HECHAS = 10;  // de entrada solo las primeras: con meses de uso, la columna no acabaría nunca
  let abierto = false, todasHechas = false;

  const grupo = () => { const g = Prefs.get('tareas.tablero-agrupar', 'estado'); return GRUPOS.includes(g) ? g : 'estado'; };
  const wip = () => Number(Prefs.get('tareas.wip', 0)) || 0;
  const hoyIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const linea = (it) => it.text.split('\n')[0];
  const pasosAbiertos = (it) => (Prefs.get('tareas.tablero-pasos', {}) || {})[it.id] ?? !it.done;

  function visibles() {
    const estado = vista.filters.status;
    if (grupo() === 'estado') vista.filters.status = 'all';
    const lista = Items.state.items.filter((it) => !it.parent_id && it.type !== 'rutina' && !it.archivada && vista.matches(it));
    vista.filters.status = estado;
    return lista;
  }
  // En el orden de la lista: categorías, proyectos y asignaturas
  function porBloque(lista) {
    const orden = bloques();
    const conocido = new Set(orden.map((b) => b.key));
    return orden.map((b, i) => ({ ...b, tareas: lista.filter((it) => { const k = bloqueDe(it); return conocido.has(k) ? k === b.key : i === 0; }) }));
  }
  function columnas(g, lista) {
    if (g === 'prioridad') {
      return [['alta', 'Alta'], ['media', 'Media'], ['baja', 'Baja'], ['', 'Sin prioridad']]
        .map(([k, l]) => ({ key: k, titulo: l, tareas: lista.filter((it) => (it.priority || '') === k) }));
    }
    if (g === 'categoria') return porBloque(lista).filter((b) => b.siempre || b.key === 'c0' || b.tareas.length);
    return [
      { key: 'todo', titulo: 'Por hacer', tareas: lista.filter((it) => !it.done && !it.en_curso) },
      { key: 'doing', titulo: 'En curso', tareas: lista.filter((it) => !it.done && it.en_curso) },
      { key: 'done', titulo: 'Hecho', tareas: lista.filter((it) => it.done) },
    ];
  }

  function meta(it, g) {
    const pasos = Items.children(it.id), hoy = hoyIso(), tarde = it.due_date && !it.done && it.due_date < hoy;
    const dia = it.due_date && new Date(it.due_date + 'T00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
    return [
      g !== 'prioridad' && it.priority ? `<span class="tag prio" data-prio="${esc(it.priority)}">${icon('flag', 'icon-sm')}${{ alta: 'Alta', media: 'Media', baja: 'Baja' }[it.priority] || esc(it.priority)}</span>` : '',
      it.due_date ? `<span class="${tarde ? 'is-late' : ''}">${icon('calendar', 'icon-sm')}${it.limite ? 'antes del ' : ''}${dia}${it.due_time ? `, ${esc(it.due_time)}` : ''}</span>` : '',
      it.en_curso && !it.done && g !== 'estado' ? '<span class="tag pj-doing">En curso</span>' : '',
      pasos.length ? `<span class="tabular" title="Subtareas">${icon('list-todo', 'icon-sm')}${pasos.filter((p) => p.done).length}/${pasos.length}</span>` : '',
      it.note_id ? `<span>${icon('notebook-pen', 'icon-sm')}${esc(it.note_title || 'Nota')}</span>` : '',
    ].join('');
  }
  function tarjeta(it, g) {
    const pasos = Items.children(it.id), nombre = esc(linea(it).slice(0, 60)), ve = pasosAbiertos(it);
    return `<li class="pj-task${it.done ? ' is-done' : ''}" data-id="${it.id}" tabindex="-1" aria-label="${nombre}${it.done ? ' (hecha)' : ''}">
      <button type="button" class="drag-handle" data-drag-handle aria-label="Mover «${nombre}»">${icon('grip-vertical', 'icon-sm')}</button>
      <div class="pj-task-body"><div class="pj-task-line">
        ${pasos.length ? `<button type="button" class="btn btn-ghost btn-icon btn-sm pj-fold" data-plegar="${it.id}" aria-expanded="${ve}" aria-controls="ttp-${it.id}" aria-label="Subtareas de «${nombre}»">${icon('chevron-down', 'icon-sm')}</button>` : ''}
        <button type="button" class="pj-task-title" data-abrir="${it.id}" title="Ver el detalle">${esc(linea(it))}</button></div>
        <div class="pj-task-meta tiny">${meta(it, g)}</div>
        ${pasos.length ? `<ul class="pj-subs" id="ttp-${it.id}" ${ve ? '' : 'hidden'} aria-label="Subtareas de «${nombre}»">${pasos.map((p) => `<li class="pj-sub${p.done ? ' is-done' : ''}">
          <input type="checkbox" class="checkbox" data-hecha="${p.id}" ${p.done ? 'checked' : ''} aria-label="Hecha: ${esc(linea(p))}">
          <button type="button" class="pj-sub-text" data-abrir="${p.id}">${esc(linea(p))}</button></li>`).join('')}</ul>` : ''}</div>
      <input type="checkbox" class="checkbox pj-task-check" data-hecha="${it.id}" ${it.done ? 'checked' : ''} aria-label="Hecha: ${nombre}"></li>`;
  }
  function columna(c, g) {
    const pasada = c.key === 'doing' && wip() && c.tareas.length > wip();
    const corta = g === 'estado' && c.key === 'done' && !todasHechas && c.tareas.length > HECHAS;
    const lista = corta ? c.tareas.slice(0, HECHAS) : c.tareas;
    const partes = g === 'categoria' ? [{ tareas: lista }] : porBloque(lista).filter((b) => b.tareas.length);
    const separar = partes.length > 1 || (partes[0] && partes[0].key && partes[0].key !== 'c0');
    return `<section class="pj-col" aria-labelledby="ttc-${c.key || 'sin'}">
      <h3 class="pj-col-title${pasada ? ' is-over-wip' : ''}" id="ttc-${c.key || 'sin'}">${c.icono ? icon(c.icono, 'icon-sm') : ''}${esc(c.titulo)}<span class="count tabular" data-roll-col="${esc(c.key)}">${c.tareas.length}</span>
        ${c.key === 'doing' ? `<button type="button" class="btn btn-ghost btn-sm pj-wip" data-wip title="Límite de tareas en curso a la vez: tocar para cambiarlo">${wip() ? `máx. ${wip()}` : 'Sin límite'}</button>` : ''}
        ${c.menu ? `<button type="button" class="btn btn-ghost btn-icon btn-sm pj-wip" data-menu-cat="${esc(c.key)}" aria-label="Opciones de «${esc(c.titulo)}»" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>` : ''}</h3>
      <ul class="pj-col-list" data-col="${esc(c.key)}" data-empty="Suelta aquí" aria-label="${esc(c.titulo)}">${partes.map((b) => `${separar ? `<li class="pj-vsep" aria-hidden="true">${icon(b.icono, 'icon-sm')}${esc(b.titulo)}</li>` : ''}${b.tareas.map((it) => tarjeta(it, g)).join('')}`).join('')}</ul>
      ${corta ? `<button type="button" class="btn btn-ghost btn-sm t-tab-mas" data-todas>Ver las ${c.tareas.length}</button>` : ''}</section>`;
  }

  let pintado = null;  // lo último que se pintó: repetirlo igual movería la casilla bajo el dedo y se perdería el clic

  function pintar() {
    if (!abierto || !Items.state.loaded) return;
    const g = grupo(), cols = columnas(g, visibles());
    agrupar.value = g;
    document.querySelector('.tareas').classList.toggle('es-por-estado', g === 'estado');
    const html = `<div class="pj-kanban" style="--cols:${cols.length}">${cols.map((c) => columna(c, g)).join('')}</div>
        <p class="tiny muted pj-hint">Arrastra por el asa entre columnas para cambiar ${NOMBRE[g]} (o con el teclado: Alt + flechas). Clic en una tarea abre su detalle.</p>`;
    if (html === pintado) return;
    pintado = html;
    // El foco vuelve al mismo control de la misma tarea tras repintar
    const f = caja.contains(document.activeElement) ? document.activeElement : null;
    const attr = f && ['data-hecha', 'data-abrir', 'data-plegar'].find((a) => f.hasAttribute(a));
    const sel = attr ? `[${attr}="${f.getAttribute(attr)}"]` : f?.closest('.pj-task') ? `.pj-task[data-id="${f.closest('.pj-task').dataset.id}"] [data-drag-handle]` : null;
    const tablero = caja.querySelector('.pj-kanban'), x = tablero?.scrollLeft || 0;
    Mov.keepRoll(caja, '[data-roll-col]', 'data-roll-col', () => { caja.innerHTML = html; });
    if (x) caja.querySelector('.pj-kanban').scrollLeft = x;
    if (sel) caja.querySelector(sel)?.focus({ preventScroll: true });
    caja.querySelectorAll('.pj-col-list').forEach((ul) => Sortable.create(ul, {
      group: 'tareas-tablero', items: '.pj-task', handle: '[data-drag-handle]', label: ul.getAttribute('aria-label'),
      id: (n) => Number(n.dataset.id), data: { col: ul.dataset.col }, onDrop: soltar,
    }));
  }

  async function soltar(ctx) {
    const g = grupo(), id = Number(ctx.id), a = ctx.to.data.col, cambia = a !== ctx.from.data.col, it = Items.get(id);
    pintado = null;  // la tarjeta ya se ha movido en la página
    if (!it) return;
    try {
      if (it.origin !== 'nota' && (ctx.beforeId || !cambia)) {
        await Items.move(id, { target: it.origin, parent_id: null, before_id: ctx.beforeId ? Number(ctx.beforeId) : null });
      }
      if (cambia && g === 'categoria') await soltarEnCategoria(id, a);
      else if (cambia && g === 'prioridad') await Items.update(id, { priority: a });
      else if (cambia) {
        const habia = Items.state.items.filter((x) => x.en_curso && !x.done && !x.parent_id && x.id !== id && vista.matches(x)).length;
        if (a === 'doing' && wip() && habia >= wip()) toast(`Ya hay ${habia} en curso (máx. ${wip()}): termina alguna antes de empezar otra`, { type: 'info', duration: 2600 });
        await Items.update(id, a === 'done' ? { done: true } : { done: false, en_curso: a === 'doing' });
      }
    } catch { pintado = null; /* el almacén ya ha avisado del error */ }
    pintar();
  }

  caja.addEventListener('change', (e) => {
    const id = Number(e.target.dataset.hecha);
    if (id) Items.setDone(id, e.target.checked).catch(() => { pintado = null; pintar(); });
  });
  caja.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.abrir) vistas.abrir(Number(b.dataset.abrir), b);
    else if (b.dataset.plegar) {
      const abre = b.getAttribute('aria-expanded') !== 'true';
      Prefs.set('tareas.tablero-pasos', { ...(Prefs.get('tareas.tablero-pasos', {}) || {}), [b.dataset.plegar]: abre });
      b.setAttribute('aria-expanded', String(abre));
      document.getElementById(`ttp-${b.dataset.plegar}`).hidden = !abre;
    } else if (b.dataset.menuCat) Categorias.menu(b, Number(b.dataset.menuCat.slice(1)));
    else if (b.hasAttribute('data-todas')) { todasHechas = true; pintar(); }
    else if (b.hasAttribute('data-wip')) {
      const v = await uiPrompt('Límite de tareas en curso', { value: wip() ? String(wip()) : '', message: 'Cuántas puede haber «En curso» a la vez (vacío o 0: sin límite). Pasarse se avisa, no se impide.', confirmLabel: 'Guardar' });
      if (v === null) return;
      Prefs.set('tareas.wip', Math.max(0, Math.min(99, parseInt(v, 10) || 0)));
      pintar();
    }
  });
  agrupar.addEventListener('change', () => { Prefs.set('tareas.tablero-agrupar', agrupar.value); pintar(); });

  return {
    pintar,
    mostrar(si) {
      abierto = si;
      caja.hidden = document.getElementById('tTabGrupo').hidden = !si;
      document.querySelector('.tareas').classList.toggle('es-tablero', si);
      if (si) pintar(); else { pintado = null; caja.replaceChildren(); }
    },
  };
};
