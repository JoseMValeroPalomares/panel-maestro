/* ==========================================================================
   calendario-dia.js — ventana de un día del calendario (Uso real, tanda 3): `DiaVentana.abrir(dia, cal)`.
   Se abre al pulsar un día en /calendario (cabecera de la semana, número o hueco del mes, «+N más», fecha de la
   agenda). Enseña la línea del día en orden de reloj —primero lo de todo el día— con filtros por grupo y su
   contador (Eventos, Tareas, Universidad, Proyectos, Rutinas; recordados en Prefs `calendario.dia-filtros`) y,
   abajo, «Añadir a este día», que abre el formulario único del calendario (Calendar.openCreator; el título se lee
   con /api/calendar/dia/crear). Pulsar una fila abre ese mismo formulario para editarla.
   Lee todo (contexto «todo»): aquí los filtros hacen de contexto.
   ========================================================================== */
(function () {
  'use strict';
  const PREF = 'calendario.dia-filtros';
  const GRUPOS = [
    ['eventos', 'Eventos', 'calendar'], ['tareas', 'Tareas', 'list-todo'], ['universidad', 'Universidad', 'graduation-cap'],
    ['proyectos', 'Proyectos', 'square-kanban'], ['rutinas', 'Rutinas', 'repeat'],
  ];
  const DEF = ['eventos', 'tareas', 'universidad', 'proyectos'];  // las rutinas llenan el día: se piden a propósito
  const LABEL = { evento: 'Evento', examen: 'Examen', entrega: 'Entrega', clase: 'Clase', bloque: 'Bloque', tarea: 'Tarea', idea: 'Idea', rutina: 'Rutina' };
  const esc = (s) => escapeHtml(String(s ?? ''));

  const grupo = (e) => (e.kind === 'routine' ? 'rutinas'
    : e.asignatura_id || e.contexto === 'universidad' || ['examen', 'entrega', 'clase'].includes(e.type) ? 'universidad'
      : e.proyecto_id || e.contexto === 'proyectos' ? 'proyectos'
        : e.kind === 'event' ? 'eventos' : 'tareas');
  const activos = () => { const v = Prefs.get(PREF, null); return Array.isArray(v) ? v : DEF; };
  const fechaLarga = (d) => { const t = Calendar.parse(d).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1); };
  function relativo(d) {
    const n = Math.round((Calendar.parse(d) - Calendar.parse(Calendar.iso(new Date()))) / 86400000);
    return n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : n === -1 ? 'Ayer' : n > 0 ? `Dentro de ${n} días` : `Hace ${-n} días`;
  }
  const hhmm = (s) => (s && s.length > 10 ? s.slice(11, 16) : '');

  let st = null;  // { dlg, dia, cal, entries }

  function abrir(dia, cal) {
    if (st?.dlg?.open) { irA(dia); return; }
    const dlg = document.createElement('dialog');
    dlg.className = 'modal modal-lg cal-dia';
    dlg.setAttribute('aria-labelledby', 'cdTitulo');
    dlg.innerHTML = `<div class="modal-header cal-dia-head">
        <button type="button" class="btn btn-ghost btn-icon" data-cd-go="-1" aria-label="Día anterior" title="Día anterior (←)">${icon('chevron-left')}</button>
        <div><h2 id="cdTitulo"></h2><p class="modal-sub" id="cdSub"></p></div>
        <button type="button" class="btn btn-ghost btn-icon" data-cd-go="1" aria-label="Día siguiente" title="Día siguiente (→)">${icon('chevron-right')}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-cd-rejilla title="Ver este día en la rejilla">${icon('calendar-range', 'icon-sm')}<span class="hide-mobile">En la rejilla</span></button>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="cal-dia-filtros chips" role="group" aria-label="Qué ver" id="cdFiltros"></div>
      <div class="modal-body cal-dia-body" id="cdCuerpo"><p class="small muted">Cargando…</p></div>
      <div class="cal-dia-crear" id="cdCrear">
        <button type="button" class="cal-dia-nuevo" data-cd-nuevo aria-keyshortcuts="n">${icon('plus', 'icon-sm')}<span>Añadir a este día: evento, examen, entrega o tarea…</span><kbd class="hide-mobile">N</kbd></button>
        <button type="button" class="link-btn tiny cal-dia-sinfecha" data-cd-sinfecha>${icon('calendar-plus', 'icon-sm')}Traer una tarea sin fecha</button>
      </div>`
    document.body.appendChild(dlg);
    wireAllDialogs();
    st = { dlg, dia, cal, entries: [] };
    enlazar(dlg);
    openModal(dlg, { focus: '[data-cd-nuevo]', onClose: () => { dlg.remove(); if (st?.dlg === dlg) st = null; } });
    irA(dia);
  }

  function irA(dia) {
    st.dia = dia;
    st.dlg.querySelector('#cdTitulo').textContent = fechaLarga(dia);
    cargar();
  }

  async function cargar() {
    const s = st, dia = s.dia;
    let r;
    try { r = await Calendar.fetchEntries(Calendar.parse(dia), Calendar.parse(dia), 'todo'); } catch { r = null; }
    if (st !== s || s.dia !== dia) return;  // otro día o ya cerrada
    if (!r) { s.dlg.querySelector('#cdCuerpo').innerHTML = '<p class="small muted">No se pudo cargar el día.</p>'; return; }
    s.entries = r.entries;
    pintar();
  }

  // Orden: lo de todo el día primero, luego por hora; lo hecho no se va (se ve tachado en su sitio)
  const orden = (a, b) => (b.all_day - a.all_day) || (a.start || '').localeCompare(b.start || '') || a.title.localeCompare(b.title, 'es');

  function pintar() {
    const { dlg, entries, dia } = st;
    const on = new Set(activos());
    const foco = document.activeElement?.closest?.('[data-cd-filtro]')?.dataset.cdFiltro;  // repintar no le quita el foco
    const cuenta = Object.fromEntries(GRUPOS.map(([k]) => [k, 0]));
    entries.forEach((e) => { cuenta[grupo(e)]++; });
    dlg.querySelector('#cdFiltros').innerHTML = GRUPOS.map(([k, l, ic]) => `<button type="button" class="chip chip-sm" data-cd-filtro="${k}" aria-pressed="${on.has(k)}"${cuenta[k] ? '' : ' data-vacio'}>${icon(ic, 'icon-sm')}${l} <span class="chip-count">${cuenta[k]}</span></button>`).join('');
    if (foco) dlg.querySelector(`[data-cd-filtro="${foco}"]`)?.focus();
    const total = entries.length;
    const vis = entries.filter((e) => on.has(grupo(e))).sort(orden);
    const ocultas = total - vis.length;
    const hechas = entries.filter((e) => e.done).length;
    dlg.querySelector('#cdSub').textContent = `${relativo(dia)} · ${total ? `${plural(total, 'cosa')}${hechas ? `, ${hechas} hecha${hechas === 1 ? '' : 's'}` : ''}` : 'nada todavía'}`;
    const cuerpo = dlg.querySelector('#cdCuerpo');
    if (!vis.length) {
      cuerpo.innerHTML = `<div class="cal-dia-vacio">${icon(total ? 'filter' : 'sun', 'icon-lg')}<p>${total ? `${plural(ocultas, 'cosa oculta', 'cosas ocultas')} por los filtros.` : 'Nada este día.'}</p>
        ${total ? '<button type="button" class="btn btn-sm" data-cd-todo>Ver todo</button>' : '<p class="small muted">Añade abajo un evento, un examen, una entrega o una tarea.</p>'}</div>`;
      return;
    }
    const todo = vis.filter((e) => e.all_day), conHora = vis.filter((e) => !e.all_day);
    const ahora = dia === Calendar.iso(new Date()) ? new Date().toTimeString().slice(0, 5) : null;
    let marca = !ahora;
    const filas = conHora.map((e) => {
      let pre = '';
      if (!marca && hhmm(e.start) > ahora) { marca = true; pre = `<li class="cal-dia-ahora" aria-label="Ahora, ${ahora}"><span class="tabular">${ahora}</span></li>`; }
      return pre + fila(e);
    }).join('') + (!marca && conHora.length ? `<li class="cal-dia-ahora" aria-label="Ahora, ${ahora}"><span class="tabular">${ahora}</span></li>` : '');
    cuerpo.innerHTML = (todo.length ? `<h3 class="cal-dia-h">Todo el día</h3><ul class="cal-dia-lista">${todo.map(fila).join('')}</ul>` : '')
      + (conHora.length ? `<h3 class="cal-dia-h">Con hora</h3><ul class="cal-dia-lista is-linea">${filas}</ul>` : '')
      + (ocultas ? `<p class="tiny muted cal-dia-ocultas">${plural(ocultas, 'cosa oculta', 'cosas ocultas')} por los filtros · <button type="button" class="link-btn" data-cd-todo>Ver todo</button></p>` : '');
  }

  function meta(e) {
    const tipo = e.kind === 'event' ? LABEL[e.type] || 'Evento' : e.step ? e.routine_title || 'Rutina' : LABEL[e.type] || 'Tarea';
    const donde = e.asignatura_nombre || e.asignatura || e.proyecto_nombre || e.proyecto || '';
    const varios = e.kind === 'event' && e.all_day && e.end && e.end.length === 10 && Calendar.addDays(Calendar.parse(e.start.slice(0, 10)), 1) < Calendar.parse(e.end)
      ? `hasta el ${Calendar.addDays(Calendar.parse(e.end), -1).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}` : '';
    return [tipo, donde, e.location, varios].filter(Boolean).map(esc).join(' · ');
  }

  function fila(e) {
    const marcar = e.kind !== 'event';
    const hora = e.all_day ? '' : `<span class="cal-dia-hora tabular">${hhmm(e.start)}${e.end && hhmm(e.end) !== hhmm(e.start) ? `<small>${hhmm(e.end)}</small>` : ''}</span>`;
    return `<li class="cal-dia-fila${e.done ? ' is-done' : ''}${e.all_day ? ' is-allday' : ''}" data-kind="${e.kind}" data-type="${esc(e.type)}" style="${e.color && /^cat-\d$/.test(e.color) ? `--c: var(--${e.color});` : ''}">
      ${hora}<span class="cal-dia-barra" aria-hidden="true"></span>
      <button type="button" class="cal-dia-main" data-cd-abrir="${esc(e.key)}"><span class="cal-dia-titulo">${esc(e.title)}</span><span class="cal-dia-meta tiny">${meta(e)}</span></button>
      ${marcar ? `<button type="button" class="btn btn-ghost btn-icon btn-sm cal-dia-check" data-cd-marcar="${esc(e.key)}" role="checkbox" aria-checked="${!!e.done}" aria-label="${e.done ? 'Desmarcar' : 'Marcar hecha'}: ${esc(e.title)}">${icon(e.done ? 'circle-check' : 'circle', 'icon-sm')}</button>` : ''}</li>`;
  }

  async function marcar(e) {
    e.done = !e.done;
    pintar();
    try {
      if (e.kind === 'routine') await api(`/api/routines/${e.item_id}/check`, { method: 'POST', body: { day: e.day, done: e.done } });
      else await api(`/api/items/${e.item_id}`, { method: 'PATCH', body: { done: e.done } });
    } catch { e.done = !e.done; pintar(); return; }
    Calendar.refreshAll();  // y la ventana se vuelve a cargar con lo del servidor
  }

  /* ---------- Crear: el formulario único del calendario, encima de la ventana y ya con este día ---------- */
  function nuevo() { Calendar.openCreator({ day: st.dia }, st.cal); }

  // Lo que estaba en el lateral («Sin fecha»): una tarea o idea sin fecha pasa a este día
  async function traerSinFecha() {
    await Items.ready();
    const dia = st.dia;
    const it = await uiPick({
      title: `Poner en el ${Calendar.parse(dia).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })}`,
      placeholder: 'Buscar una tarea o idea sin fecha…', empty: 'Todo tiene fecha',
      load: async () => Items.state.items.filter((i) => !i.parent_id && !i.done && i.type !== 'rutina' && !i.due_date)
        .map((i) => ({ id: i.id, label: i.text.split('\n')[0].slice(0, 120), sub: i.type === 'idea' ? 'Idea' : 'Tarea', icon: i.type === 'idea' ? 'lightbulb' : 'list-todo' })),
    });
    if (it) await Calendar.scheduleItem(it.id, dia, '', 60);
  }

  function enlazar(dlg) {
    dlg.addEventListener('click', (ev) => {
      const t = ev.target;
      const go = t.closest('[data-cd-go]');
      if (go) { irA(Calendar.iso(Calendar.addDays(Calendar.parse(st.dia), Number(go.dataset.cdGo)))); return; }
      if (t.closest('[data-cd-rejilla]')) { const { cal, dia } = st; closeModal(dlg); cal.date = Calendar.parse(dia); cal.setView('day'); return; }
      const f = t.closest('[data-cd-filtro]');
      if (f) {
        const on = new Set(activos());
        if (on.has(f.dataset.cdFiltro)) on.delete(f.dataset.cdFiltro); else on.add(f.dataset.cdFiltro);
        Prefs.set(PREF, GRUPOS.map(([k]) => k).filter((k) => on.has(k)));
        pintar();
        return;
      }
      if (t.closest('[data-cd-todo]')) { Prefs.set(PREF, GRUPOS.map(([k]) => k)); pintar(); return; }
      if (t.closest('[data-cd-nuevo]')) { nuevo(); return; }
      if (t.closest('[data-cd-sinfecha]')) { traerSinFecha(); return; }
      const m = t.closest('[data-cd-marcar]');
      if (m) { const e = st.entries.find((x) => x.key === m.dataset.cdMarcar); if (e) marcar(e); return; }
      const a = t.closest('[data-cd-abrir]');
      if (a) { const e = st.entries.find((x) => x.key === a.dataset.cdAbrir); if (e) Calendar.openEditor(e, st.cal); }
    });
    // ← → cambian de día (fuera del campo); N lleva al campo
    document.addEventListener('keydown', function teclas(e) {
      if (!dlg.isConnected) { document.removeEventListener('keydown', teclas); return; }
      if (st?.dlg !== dlg || [...document.querySelectorAll('dialog[open]')].pop() !== dlg) return;  // con el editor encima, nada
      if (/^(input|textarea|select)$/i.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); irA(Calendar.iso(Calendar.addDays(Calendar.parse(st.dia), e.key === 'ArrowLeft' ? -1 : 1))); }
      else if (e.key.toLowerCase() === 'n') { e.preventDefault(); nuevo(); }
    });
  }

  // Lo que cambie en otra parte (el editor, otra pestaña) se ve aquí
  const recargar = () => { if (st?.dlg?.open) cargar(); };
  onDataChange(/^\/api\/(calendar|items|routines|inbox|capture)/, recargar);
  document.addEventListener('calendar:refresh', recargar);

  window.DiaVentana = { abrir, grupo };
})();
