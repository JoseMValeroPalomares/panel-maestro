/* La ficha y el grafo leen el mismo almacén y usan el editor de ItemList. */
window.TareasVistas = (vista) => {
  const $ = id => document.getElementById(id);
  const esc = escapeHtml;
  const ficha = $('tDetalle'), lateral = $('tLateral'), hoja = $('tHoja');
  const ancho = matchMedia('(min-width: 1120px)');
  const selector = $('tBuscarNodo');
  let elegido = null, escena = null, activo = false, origen;
  const donde = it => Ctx.proy(it.proyecto_id)?.nombre || Ctx.asig(it.asignatura_id)?.nombre ||
    it.note_title || Ctx.label(it.contexto || 'puntual');
  const estado = it => it.done ? 'Hecha' : it.type === 'idea' ? 'Por procesar' : 'Pendiente';
  const fecha = it => [it.due_date?.split('-').reverse().join('/'), it.due_time].filter(Boolean).join(' ');
  const casilla = it => `<button class="card-check${it.done ? ' done' : ''}" type="button" role="checkbox" aria-checked="${!!it.done}"
    data-marcar="${it.id}" aria-label="Cambiar estado de ${esc(it.text)}" ${it.type === 'rutina' && !it.today ? 'disabled title="Hoy no toca"' : ''}>${icon('check', 'icon-sm')}</button>`;

  function cerrar(devolver = true) {
    elegido = null;
    lateral.hidden = true;
    if (hoja.open) closeModal(hoja);
    ficha.replaceChildren();
    escena?.seleccionar(null);
    $('itemList').querySelector('.t-elegida')?.classList.remove('t-elegida');
    selector.value = '';
    if (devolver) (origen?.isConnected ? origen : activo ? selector : $('taskSearch')).focus({ preventScroll: true });
  }
  hoja.addEventListener('cancel', e => { e.preventDefault(); cerrar(); });
  hoja.addEventListener('close', () => {
    // También se puede cerrar tocando el fondo. Al ensanchar la pantalla la ficha pasa al lateral.
    if (!hoja.open && elegido && hoja.contains(ficha)) cerrar();
  });

  function colocar() {
    if (!elegido) return;
    if (ancho.matches) {
      if (hoja.open) closeModal(hoja);
      lateral.append(ficha);
      lateral.hidden = false;
    } else {
      lateral.hidden = true;
      hoja.append(ficha);
      if (!hoja.open) openModal(hoja, { focus: '[data-cerrar]' });
    }
  }
  ancho.addEventListener('change', colocar);

  function pintarFicha() {
    if (!elegido) return;
    const it = Items.get(elegido);
    if (!it) { cerrar(); return; }
    $('itemList').querySelector('.t-elegida')?.classList.remove('t-elegida');
    $('itemList').querySelector(`[data-id="${it.id}"]`)?.classList.add('t-elegida');
    if (ficha.querySelector('.il-editor')) return;
    const paso = ficha.querySelector('[data-paso]'), foco = document.activeElement;
    const anterior = foco.dataset.marcar;
    const hijos = Items.children(it.id);
    const hechos = hijos.filter(h => h.done).length;
    const padre = Items.get(it.parent_id);
    const version = Ctx.data.versiones.find(v => v.id === it.version_id);
    ficha.innerHTML = `<div class="row"><strong class="small grow">Detalle de ${({ tarea: 'tarea', rutina: 'rutina', idea: 'idea' })[it.type]}</strong>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-cerrar aria-label="Cerrar detalle">${icon('x')}</button></div>
      <h2>${esc(it.text)}</h2>
      <div class="row">${casilla(it)}<span class="grow small">${estado(it)}</span>
        <button type="button" class="btn btn-sm" data-editar>${icon('pencil','icon-sm')}Editar</button></div>
      <dl class="t-datos small">
      ${[['Dónde', donde(it)], ['Prioridad', Items.PRIO[it.priority]?.replace('Prioridad ', '') || 'Sin prioridad'],
        ['Fecha', fecha(it) || 'Sin fecha'], ['Duración', it.duration_min && it.duration_min + ' min'],
        ['Categoría', (it.seccion_id && Categorias.nombre(it.seccion_id)) || it.category || it.note_category], ['Versión', version?.nombre], ['Repetición', it.repeat_text]]
        .filter(([,v]) => v).map(([k,v]) => `<div><dt class="tiny muted">${k}</dt><dd>${esc(v)}</dd></div>`).join('')}
      </dl>
      ${padre ? `<button type="button" class="link-btn" data-abrir="${padre.id}">Volver a ${esc(padre.text)}</button>` : `
      <section class="stack-sm">
        <div class="row"><strong class="small grow">Subtareas</strong><span class="tiny muted">${hechos} de ${hijos.length}</span></div>
        ${hijos.length ? `<progress value="${hechos}" max="${hijos.length}" aria-label="Subtareas hechas"></progress>` : ''}
        ${hijos.map(h => `<div class="row">${casilla(h)}<button type="button" class="t-paso small" data-abrir="${h.id}">${esc(h.text)}</button></div>`).join('')}
        <form class="row"><input class="input input-sm grow" data-paso placeholder="Añadir subtarea" aria-label="Añadir subtarea" required maxlength="2000">
        <button class="btn btn-icon btn-sm" aria-label="Guardar subtarea">${icon('plus')}</button></form>
      </section>`}
      ${it.note_id ? `<a href="/?note=${encodeURIComponent(it.note_id)}" class="link-btn">Abrir nota vinculada</a>` : ''}
      <button class="link-btn" type="button" data-notas>${it.details ? 'Editar notas' : 'Añadir notas'}</button>
      ${it.details ? vista.detailsHTML(it, true) : ''}`;
    const nuevo = ficha.querySelector('[data-paso]');
    if (nuevo && paso) {
      nuevo.value = paso.value;
      if (foco === paso) nuevo.focus({ preventScroll: true });
    }
    if (anterior) ficha.querySelector(`[data-marcar="${anterior}"]`)?.focus({ preventScroll: true });
  }
  function abrir(id, desde) {
    if (!Items.get(id)) return;
    if (elegido !== id) {
      if (ficha.querySelector('.il-editor')) { toast('Guarda o cancela la edición antes de cambiar de tarea'); return; }
      ficha.replaceChildren();
      elegido = id;
    }
    if (desde) origen = desde;
    pintarFicha();
    colocar();
    escena?.seleccionar(String(id));
    selector.value = String(id);
  }
  function marcar(id) {
    const it = Items.get(id);
    if (!it || (it.type === 'rutina' && !it.today)) return;
    Items.setDone(it.id, !it.done).catch(() => {});
  }
  function finEdicion() {
    ficha.replaceChildren();
    pintarFicha();
    ficha.querySelector('[data-editar]')?.focus();
  }
  ficha.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-cerrar')) cerrar();
    if (b.dataset.marcar) marcar(b.dataset.marcar);
    if (b.dataset.abrir) abrir(Number(b.dataset.abrir));
    if (b.matches('[data-editar], [data-notas]')) {
      ficha.innerHTML = vista.editorHTML(Items.get(elegido), Items.children(elegido).length, 'detalle');
      ficha.querySelector(b.hasAttribute('data-notas') ? '[name=details]' : '[name=text]').focus();
    }
    if (b.dataset.act === 'cancel-edit') finEdicion();
    if (b.dataset.edType) b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  });
  ficha.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (ficha.querySelector('.il-editor')) finEdicion();
      else cerrar();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); ficha.querySelector('form')?.requestSubmit(); }
  });
  ficha.addEventListener('submit', async e => {
    e.preventDefault();
    if (e.target.matches('.il-editor')) return vista.saveEdit(e.target, finEdicion);
    const campo = e.target.querySelector('input'), text = campo.value.trim(), id = elegido;
    if (!text || campo.disabled) return;
    campo.disabled = true;
    try {
      await Items.create({ text, parent_id: id });
      if (id === elegido) {
        const input = ficha.querySelector('[data-paso]');
        if (input) { input.value = ''; input.focus(); }
      }
    } catch { campo.disabled = false; }
  });
  // El doble clic sigue editando dentro de la tarjeta, antes de cambiar el ancho de la lista.
  let clic;
  $('itemList').addEventListener('dblclick', () => clearTimeout(clic));
  $('itemList').addEventListener('click', e => {
    clearTimeout(clic);
    if (vista.selectMode || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest('a,button')) return;
    const fila = e.target.closest('[data-act=edit-text]')?.closest('.il-item');
    if (e.detail > 1) return;
    if (fila) clic = setTimeout(() => {
      if (fila.isConnected && !vista.editing && !String(getSelection())) abrir(Number(fila.dataset.id), fila);
    }, 310);
  });
  function grupo(it) {
    switch ($('tAgrupar').value) {
      case 'estado': return estado(it);
      case 'prioridad': return Items.PRIO[it.priority] || 'Sin prioridad';
      case 'categoria': return (it.seccion_id && Categorias.nombre(it.seccion_id)) || it.category || it.note_category || 'Sin categoría';
      default: return donde(it);
    }
  }
  // Origen de cada rama: proyecto, asignatura, nota o contexto (o el estado, la prioridad o la categoría si se agrupa así)
  function origenDe(it) {
    const modo = $('tAgrupar').value;
    if (modo !== 'proyecto') {
      const g = grupo(it);
      const icono = { estado: 'circle-dashed', prioridad: 'flag', categoria: 'folder' }[modo];
      return { id: `${modo}:${g}`, titulo: g, icono, color: `var(--cat-${categoryIndex(g)})` };
    }
    const p = Ctx.proy(it.proyecto_id), a = Ctx.asig(it.asignatura_id);
    if (p) return { id: `p:${p.id}`, titulo: p.nombre, icono: 'rocket', color: Ctx.color(p.color) };
    if (a) return { id: `a:${a.id}`, titulo: a.nombre, icono: 'graduation-cap', color: Ctx.color(a.color) };
    if (it.note_id) return { id: `n:${it.note_id}`, titulo: it.note_title || 'Nota', icono: 'notebook-pen', color: 'var(--tile-notas, var(--accent))' };
    const c = Ctx.LIST.find((x) => x.id === (it.contexto || 'puntual')) || Ctx.LIST[0];
    return { id: `c:${c.id}`, titulo: c.label, icono: c.icon, color: `var(--tile-${c.id === 'puntual' ? 'tareas' : c.id})` };
  }
  function pintarMapa() {
    const foco = document.activeElement?.closest?.('#tEscena [data-marcar], #tEscena [data-abrir]');
    const focoSel = foco && `[${foco.dataset.marcar ? 'data-marcar' : 'data-abrir'}="${foco.dataset.marcar || foco.dataset.abrir}"]`;
    const desplazado = $('tEscena').scrollTop;
    escena?.destruir(); escena = null;
    if (!activo || !Items.state.loaded) return;
    const visibles = Items.state.items.filter(it => vista.matches(it));
    const ids = new Set(visibles.map(it => it.id));
    // Raíces: lo que no cuelga de otra cosa visible; sus pasos van dentro de su tarea
    const raices = visibles.filter(it => !it.parent_id || !ids.has(it.parent_id));
    const ramas = new Map(), opciones = [];
    for (const it of raices) {
      const o = origenDe(Items.get(it.parent_id) || it);
      if (!ramas.has(o.id)) ramas.set(o.id, { ...o, tareas: [] });
      ramas.get(o.id).tareas.push(it);
    }
    // Primero lo pendiente y con fecha más cercana; las ramas, por cuánto les queda
    const clave = it => `${it.done ? 1 : 0}${it.due_date || '9999'}${it.due_time || '99'}`;
    const orden = l => l.sort((x, y) => clave(x).localeCompare(clave(y)));
    // «De dónde sale»: dentro de cada origen, sus categorías como títulos (en lo suelto, también las vacías)
    const conCategorias = (r) => {
      if ($('tAgrupar').value !== 'proyecto' || r.id.startsWith('n:')) return { ...r, tareas: orden(r.tareas) };
      const sitio = r.id.startsWith('p:') ? { proyecto_id: Number(r.id.slice(2)) } : r.id.startsWith('a:') ? { asignatura_id: Number(r.id.slice(2)) } : {};
      const cats = Categorias.de(sitio), suelto = !sitio.proyecto_id && !sitio.asignatura_id;
      const de = (c) => r.tareas.filter(t => (Items.get(t.parent_id) || t).seccion_id === c.id);
      const grupos = cats.map(c => ({ clave: `c${c.id}`, titulo: c.nombre, icono: 'folder', menu: true, tareas: orden(de(c)), vacio: 'Vacía' }))
        .filter(g => g.tareas.length || (suelto && r.id === 'c:puntual'));
      return { ...r, grupos, tareas: orden(r.tareas.filter(t => !cats.some(c => c.id === (Items.get(t.parent_id) || t).seccion_id))) };
    };
    const total = r => [...r.tareas, ...(r.grupos || []).flatMap(g => g.tareas)];
    const lista = [...ramas.values()].map(conCategorias)
      .sort((x, y) => total(y).filter(t => !t.done).length - total(x).filter(t => !t.done).length || x.titulo.localeCompare(y.titulo, 'es'));
    for (const r of lista) for (const it of total(r)) {
      opciones.push(`<option value="${it.id}">${it.done ? 'Hecha · ' : ''}${esc(it.text)}</option>`);
    }
    selector.innerHTML = `<option value="">Ir a… (${plural(raices.length, 'elemento')})</option>` + opciones.join('');
    if (!raices.length) {
      $('tEscena').innerHTML = emptyState({ iconName: 'workflow', title: 'Nada que mostrar', text: 'Prueba con otros filtros o añade una tarea.', compact: true });
      return;
    }
    escena = TareasMapa.montar($('tEscena'), {
      ramas: lista, elegido,
      abrir: (id, el) => abrir(id, el),
      marcar: id => marcar(id),
      menuGrupo: (clave, boton) => Categorias.menu(boton, Number(clave.slice(1))),
      categoria: (id, boton) => {
        const it = Items.get(id);
        if (it) Categorias.elegir(boton, Categorias.sitioDe(it), { actual: it.seccion_id, ids: [id] });
      },
    });
    $('tEscena').scrollTop = desplazado;
    if (elegido && (ids.has(elegido) || Items.get(elegido)?.parent_id)) selector.value = String(Items.get(elegido)?.parent_id && !ids.has(elegido) ? Items.get(elegido).parent_id : elegido);
    if (focoSel) $('tEscena').querySelector(focoSel)?.focus({ preventScroll: true });
  }
  $('tAgrupar').onchange = pintarMapa;
  selector.onchange = () => {
    if (!selector.value) { cerrar(false); return; }
    abrir(Number(selector.value), selector);
    escena?.centrar(selector.value);
  };
  document.addEventListener('items:rendered', pintarFicha);
  let tablero = null;  // el de tareas-tablero.js, cuando es la vista abierta
  vista.vistaAlternativa = () => { pintarFicha(); pintarMapa(); tablero?.pintar(); };
  function dejarDetalle() {
    if (ficha.querySelector('.il-editor')) {
      toast('Guarda o cancela la edición antes de crear otra tarea');
      return false;
    }
    if (elegido) cerrar(false);
    return true;
  }
  return { abrir, dejarDetalle, mostrar(grafo, enTablero = null) {
    clearTimeout(clic);
    activo = grafo;
    tablero = enTablero;
    if (!grafo) { escena?.destruir(); escena = null; }
    $('itemList').hidden = document.querySelector('.tareas-help').hidden = $('btnSelect').hidden = grafo || !!tablero;
    $('tMapa').hidden = !grafo;
  } };
};
