/* =====================================================================
   Universidad (/universidad): portada con una tarjeta por asignatura (como Proyectos), resumen de
   clases y entregas; al entrar en una (?asignatura=), pestañas Temas y Prácticas (cada tema plegable
   con sus documentos en cuadrados y sus ejercicios), Ejercicios, Entregas, Horario y Tareas. Nada vive aparte: las tareas son las de Items (contexto «universidad»),
   las clases y exámenes son eventos del calendario y los apuntes, notas normales.
   API: /api/uni (app/universidad.py, app/uni_archivos.py, app/uni_ejercicios.py). Abrir y copiar ruta:
   Ctx.openFolder / Ctx.copyPath. La propuesta de temas y la ficha de cada tema están en uni-temas.js, los
   ejercicios en uni-ejercicios.js y el lector de PDF en pdf-visor.js; usan window.Uni (definido aquí).
   ===================================================================== */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => escapeHtml(s);
  const ESTADOS = { 'sin-ver': { label: 'Sin ver', icon: 'circle-dashed' }, estudiando: { label: 'Estudiando', icon: 'circle-dot' }, repasado: { label: 'Repasado', icon: 'circle-check' } };
  const NEXT = { 'sin-ver': 'estudiando', estudiando: 'repasado', repasado: 'sin-ver' };
  const GRUPOS = { teoria: 'Teoría', practicas: 'Prácticas', otros: 'Otros' };
  const FOLD_KEY = 'uni-temas-plegados';  // ids de los temas plegados dentro de su asignatura (se guarda en ui_prefs)
  const TAB_KEY = 'uni-pestana-asignatura', HOME_TAB_KEY = 'uni-pestana-portada';
  const DIAS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const HOME_TABS = [['asignaturas', 'Asignaturas', 'school'], ['entregas', 'Entregas y exámenes', 'flag'], ['horario', 'Horario', 'calendar-clock'], ['tareas', 'Tareas', 'list-todo']];
  const ASIG_TABS = [['temas', 'Temas', 'book-open'], ['practicas', 'Prácticas', 'flask-conical'], ['ejercicios', 'Ejercicios', 'pencil-ruler'],
    ['entregas', 'Entregas y exámenes', 'flag'], ['horario', 'Horario', 'calendar-clock'], ['tareas', 'Tareas', 'list-todo'], ['cuaderno', 'Cuaderno', 'notebook-text']];

  let V = { asignaturas: [], temas: [], raiz: '', raiz_ok: false };
  let R = { clases_hoy: [], proximas: [], medias: {} };
  // asigFilter = la asignatura abierta (0 = portada con todas)
  let asigFilter = Number(new URLSearchParams(location.search).get('asignatura')) || 0;
  const inicial = () => asigFilter ? 'temas' : 'entregas';
  let tab = inicial(), estado = '', q = '';
  let itemView = null;
  // Documentos y ejercicios de la asignatura abierta (y el plan de «Organizar», para avisar de lo que se puede repartir)
  let A = { id: 0, archivos: [], ejercicios: [], plan: null };

  const tabs = () => (asigFilter ? ASIG_TABS : HOME_TABS);
  const folded = () => new Set(Prefs.get(FOLD_KEY, []) || []);
  const color = (a) => Ctx.color(a?.color);
  const asig = (id) => V.asignaturas.find((a) => a.id === id);
  const activas = () => V.asignaturas.filter((a) => !a.archivada);
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const fmtDay = (iso) => new Date(iso + 'T00:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  // «GABD · Práctica 4» junto a la etiqueta GABD: sin la sigla repetida (el texto guardado no cambia)
  const sinSigla = (t, code) => (code ? String(t).replace(new RegExp(`^\\s*${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(prácticas)?\\s*[·:\\-]\\s*`, 'i'), '') : t);
  const countdown = (d) => (d === 0 ? 'hoy' : d === 1 ? 'mañana' : d < 0 ? `hace ${-d} d` : `en ${d} días`);
  // Nombre para leer en un cuadrado: sin extensión y con «_» como espacios (el nombre real va en el title)
  const sinExt = (n) => String(n).replace(/(\.[a-z0-9]{1,5})+$/i, '').replace(/_+/g, ' ').trim();
  const temasTab = () => tab === 'temas' || tab === 'practicas';

  /* ---------- Carga ---------- */
  async function load() {
    try {
      [V, R] = await Promise.all([api('/api/uni?con_entregas=true', { quiet: true }), api('/api/uni/resumen', { quiet: true })]);
    } catch {
      showState($('uniContent'), loadFailed('No se pudo cargar Universidad', true), load);
      return;
    }
    if (asigFilter && !asig(asigFilter)) { asigFilter = 0; tab = inicial(); }
    renderSummary();
    renderFrame();
    if (asigFilter && temasTab()) await loadAsig();
    else A = { id: 0, archivos: [], ejercicios: [], plan: null };
    render();
  }
  // Documentos y ejercicios de la asignatura abierta; el plan de Organizar se pide aparte (lee la carpeta)
  async function loadAsig() {
    const id = asigFilter;
    try {
      const [ar, ej] = await Promise.all([api(`/api/uni/asignaturas/${id}/archivos`, { quiet: true }), api(`/api/uni/ejercicios?asignatura=${id}`, { quiet: true })]);
      if (id !== asigFilter) return;
      A = { id, archivos: ar.archivos, ejercicios: ej.ejercicios, plan: null };
    } catch { if (id !== asigFilter) return; A = { id, archivos: [], ejercicios: [], plan: null }; }
    const a = asig(id);
    if (a?.carpeta_estado === 'vinculada') {  // cada vez: lo que cambie en el disco o aquí se ve enseguida
      const actual = A;
      api(`/api/uni/asignaturas/${id}/organizar`, { quiet: true }).then(p => {
        if (asigFilter !== id || A !== actual) return;
        A.plan = p;
        renderAsigHead();
        const bloque = $('uniContent').querySelector('.uni-documentos');
        if (bloque) bloque.outerHTML = documentosPanel(a);
      }).catch(() => {});
    }
  }
  onDataChange(/^\/api\/(uni|items|calendar|notes)/, () => { clearTimeout(load.t); load.t = setTimeout(load, 300); });

  /* ---------- Resumen de arriba (portada) ---------- */
  function renderSummary() {
    const hoy = R.clases_hoy || [];
    $('uniToday').innerHTML = hoy.length ? `<ul class="uni-mini-list">${hoy.map((c) => `<li>
        <span class="tabular uni-time">${c.start.slice(11, 16)}–${(c.end || '').slice(11, 16)}</span>
        <span class="ctx-dot" style="background:${c.color ? Ctx.color(c.color) : 'var(--tile-universidad)'}"></span><span class="grow ellipsis">${esc(c.asignatura_nombre || c.title)}</span>
        ${c.location ? `<span class="tiny muted">${icon('map-pin', 'icon-sm')}${esc(c.location)}</span>` : ''}</li>`).join('')}</ul>`
      : `<p class="small muted">Hoy no hay clases${V.asignaturas.length ? '' : ' (aún no hay asignaturas)'}. <button type="button" class="link-btn" data-goto-tab="horario">Ver el horario</button></p>`;
    const next = R.proximas || [];
    $('uniNext').innerHTML = next.length ? `<ul class="uni-mini-list">${next.slice(0, 5).map((e) => `<li class="${e.dias <= 2 ? 'is-soon' : ''}">
        <span class="ctx-dot" style="background:${Ctx.color(e.color)}"></span>
        <span class="grow ellipsis"><b>${esc(e.asignatura || '')}</b> ${esc(sinSigla(e.titulo, e.asignatura))}</span>
        <span class="tag${e.tipo === 'examen' ? ' uni-exam' : ''}">${e.tipo === 'examen' ? 'Examen' : 'Entrega'}</span>
        <span class="tiny tabular uni-count">${countdown(e.dias)}</span></li>`).join('')}</ul>`
      : '<p class="small muted">Nada pendiente con fecha. Marca una tarea como «Entrega» o crea un examen en el calendario.</p>';
  }

  /* ---------- Marco: portada (todas las asignaturas) o una asignatura ---------- */
  function renderFrame() {
    const a = asigFilter ? asig(asigFilter) : null;
    if (!tabs().some(([k]) => k === tab)) tab = inicial();
    $('uniHeading').textContent = a ? a.nombre : 'Universidad';
    document.title = `${a ? a.nombre : 'Universidad'} · Panel`;
    $('uniBack').hidden = !a;
    $('uniSummary').hidden = !!a;
    $('uniAsigHead').hidden = !a;
    document.querySelector('.uni').style.setProperty('--subj', a ? color(a) : 'var(--tile-universidad)');
    if (a) renderAsigHead();
    const proximas = (R.proximas || []).filter((e) => !a || e.asignatura === a.codigo).length;
    $('uniTabs').innerHTML = tabs().map(([k, l, ic]) => `<button type="button" class="main-tab" role="tab" id="uni-tab-${k}" data-tab="${k}" aria-selected="${k === tab}" aria-controls="uniContent" tabindex="${k === tab ? 0 : -1}">${icon(ic, 'icon-sm')}${l}${k === 'entregas' && proximas ? ` <span class="badge">${proximas}</span>` : ''}${k === 'practicas' ? countBadge(a, 'practicas') : k === 'temas' ? countBadge(a, 'temas') : ''}</button>`).join('');
    $('uniContent').setAttribute('aria-labelledby', `uni-tab-${tab}`);
    $('uniEstado').parentElement.hidden = !temasTab();
    $('uniAltaTema').textContent = tab === 'practicas' ? 'Añadir práctica' : 'Añadir tema';
  }
  const countBadge = (a, cual) => {
    const n = V.temas.filter((t) => t.asignatura_id === a?.id && (cual === 'practicas' ? t.grupo === 'practicas' : t.grupo !== 'practicas')).length;
    return n ? ` <span class="count tabular">${n}</span>` : '';
  };

  function renderAsigHead() {
    const a = asig(asigFilter);
    if (!a) return;
    const total = V.temas.filter((t) => t.asignatura_id === a.id && !t.falta);
    const rep = total.filter((t) => t.estado === 'repasado').length;
    const prox = a.proxima;
    const plan = A.id === a.id && A.plan ? A.plan : null;
    const nuevos = plan ? Object.values(plan.nuevos).map((x) => x.titulo) : [];
    $('uniAsigHead').innerHTML = `<div class="uni-ahead-row">
        <span class="uni-ahead-code" translate="no">${esc(a.codigo)}</span>
        <div class="uni-meta small">
          ${a.profesor ? `<span>${icon('user', 'icon-sm')}${esc(a.profesor)}</span>` : ''}
          ${a.aula ? `<span>${icon('map-pin', 'icon-sm')}${esc(a.aula)}</span>` : ''}
          ${total.length ? `<span class="tabular" title="Temas repasados">${icon('circle-check', 'icon-sm')}${rep}/${total.length} repasados</span>` : ''}
          ${a.media ? `<span class="tabular" title="Media ponderada de lo evaluado (${a.media.peso_evaluado} % de la nota)">${icon('star', 'icon-sm')}${String(a.media.media).replace('.', ',')}</span>` : ''}
          ${prox ? `<span class="uni-prox${prox.tipo === 'examen' ? ' is-exam' : ''}">${icon(prox.tipo === 'examen' ? 'triangle-alert' : 'flag', 'icon-sm')}${esc(sinSigla(prox.titulo, a.codigo))} · ${fmtDay(prox.fecha)}</span>` : ''}
          ${(a.enlaces || []).map((l) => `<a class="uni-link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${icon('external-link', 'icon-sm')}${esc(l.titulo)}</a>`).join('')}
          ${carpetaBadge(a)}
        </div>
        <div class="uni-actions">
          ${a.carpeta && a.carpeta_estado !== 'rota' ? `<button type="button" class="btn btn-ghost btn-sm" data-open-asig="${a.id}" title="Abrir la carpeta en el portátil">${icon('folder-open', 'icon-sm')}<span class="hide-mobile">Abrir carpeta</span><span class="sr-only show-mobile">Abrir la carpeta de ${esc(a.codigo)}</span></button>` : ''}
          <button type="button" class="btn btn-tinted btn-sm" data-organizar="${a.id}" title="Repartir los documentos de la carpeta en sus temas (solo, por su número, o a mano)">${icon('folder-input', 'icon-sm')}<span class="hide-mobile">Organizar documentos</span><span class="sr-only show-mobile">Organizar documentos</span></button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-class-note="${a.id}" aria-label="Nota de la clase de hoy de ${esc(a.codigo)}" title="Nota de clase (plantilla)">${icon('notebook-pen', 'icon-sm')}</button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-asig-menu="${a.id}" aria-label="Más acciones de ${esc(a.codigo)}" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>
        </div></div>
      ${!a.carpeta ? `<p class="small uni-pending">${icon('folder', 'icon-sm')}<span>Sin carpeta: elige la suya para traer sus temas y documentos solos, o añade temas y documentos a mano.</span>
        <button type="button" class="btn btn-tinted btn-sm" data-asig-edit="${a.id}">Elegir carpeta</button></p>` : ''}
      ${a.carpeta_estado === 'rota' ? `<p class="small uni-alert" role="status">${icon('folder-x', 'icon-sm')}<span>No encuentro su carpeta «${esc(a.carpeta)}»: ¿se ha movido o renombrado? Los temas y documentos siguen aquí.</span>
        <button type="button" class="btn btn-tinted btn-sm" data-asig-edit="${a.id}">Volver a vincular</button></p>` : ''}
      ${a.por_confirmar && a.carpeta_estado === 'vinculada' ? `<p class="small uni-pending">${icon('scan-search', 'icon-sm')}<span>${a.por_confirmar === 1 ? 'Hay 1 tema nuevo' : `Hay ${a.por_confirmar} temas nuevos`} en su carpeta.</span>
        <button type="button" class="btn btn-tinted btn-sm" data-propuesta="${a.id}">Revisar y confirmar</button></p>` : ''}
      ${plan?.sugerencias ? `<p class="small uni-pending is-suggest">${icon('wand-sparkles', 'icon-sm')}<span>${plan.sugerencias === 1 ? '1 documento se puede llevar' : `${plan.sugerencias} documentos se pueden llevar`} a su tema por el número del nombre${nuevos.length ? ` (${esc(nuevos.slice(0, 4).join(', '))}${nuevos.length > 4 ? '…' : ''})` : ''}.</span>
        <button type="button" class="btn btn-tinted btn-sm" data-organizar="${a.id}">Revisar</button></p>` : ''}`;
  }

  /* ---------- Navegación: la asignatura va en la URL (Atrás vuelve a la portada) ---------- */
  function syncUrl(push = false) {
    const u = new URL(location.href);
    u.search = '';
    if (asigFilter) u.searchParams.set('asignatura', asigFilter);
    if (!asigFilter || tab !== inicial()) u.searchParams.set('pestana', tab);
    history[push ? 'pushState' : 'replaceState'](null, '', u);
  }
  function storedTab() {
    const t = Prefs.get(asigFilter ? TAB_KEY : HOME_TAB_KEY, inicial());
    return tabs().some(([k]) => k === t) ? t : inicial();
  }
  async function openAsig(id, { push = true, tema = null, pestana = null } = {}) {
    asigFilter = id;
    estado = '';
    $('uniEstado').querySelectorAll('[data-estado]').forEach(b => b.setAttribute('aria-pressed', String(!b.dataset.estado)));
    tab = pestana && tabs().some(([k]) => k === pestana) ? pestana : storedTab();
    if (tema) { const t = V.temas.find((x) => x.id === tema); if (t) tab = t.grupo === 'practicas' ? 'practicas' : 'temas'; }
    q = '';
    for (const s of ['uniSearch', 'uniSearchMobile']) $(s).value = '';
    if (push) syncUrl(true);
    renderFrame();
    if (asigFilter && temasTab()) {
      $('uniContent').innerHTML = '<span class="skeleton skeleton-card"></span>';
      await loadAsig();
    }
    render();
    if (tema) {
      const set = folded();
      if (set.delete(tema)) Prefs.set(FOLD_KEY, [...set]);
      requestAnimationFrame(() => { const el = document.querySelector(`.uni-ts[data-id="${tema}"]`); if (el) { el.hidden = false; el.scrollIntoView({ block: 'start', behavior: 'smooth' }); el.querySelector('.uni-ts-toggle')?.focus({ preventScroll: true }); } });
    } else document.querySelector('.page-body').scrollTop = 0;
  }
  window.addEventListener('popstate', () => {
    const p = new URLSearchParams(location.search);
    openAsig(Number(p.get('asignatura')) || 0, { push: false, pestana: p.get('pestana') });
  });
  $('uniBack').addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    openAsig(0);
  });

  $('uniAltaTema').addEventListener('click', () => addTema(asigFilter, tab === 'practicas' ? 'practicas' : 'teoria'));
  $('uniEstado').addEventListener('click', (e) => {
    const b = e.target.closest('[data-estado]');
    if (!b) return;
    estado = b.dataset.estado;
    $('uniEstado').querySelectorAll('[data-estado]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    render();
  });
  for (const id of ['uniSearch', 'uniSearchMobile']) {
    $(id).addEventListener('input', (e) => {
      q = e.target.value.trim();
      clearTimeout(render.t);
      render.t = setTimeout(render, tab === 'ejercicios' ? 250 : 0);  // en ejercicios busca en el servidor
    });
  }

  /* ---------- Pestañas ---------- */
  async function setTab(t) {
    if (!tabs().some(([k]) => k === t)) return;
    tab = t;
    Prefs.set(asigFilter ? TAB_KEY : HOME_TAB_KEY, t);
    syncUrl();
    renderFrame();
    if (asigFilter && temasTab() && A.id !== asigFilter) await loadAsig();
    render();
  }
  $('uniTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
  $('uniTabs').addEventListener('keydown', (e) => {  // flechas entre pestañas
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const list = tabs(), i = list.findIndex(([k]) => k === tab), n = list[(i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length][0];
    setTab(n).then(() => $(`uni-tab-${n}`)?.focus());
  });
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-goto-tab]'); if (g) setTab(g.dataset.gotoTab); });

  // Cuaderno de la asignatura (cuaderno.js): se conserva al cambiar de pestaña; al salir, se guarda lo pendiente
  let cuad = null;
  function renderCuaderno(content) {
    const a = V.asignaturas.find((x) => x.id === asigFilter);
    if (!a) return;
    if (cuad && cuad.id === a.id) { cuad.poner(content); return; }
    cuad?.destruir();
    cuad = Cuaderno.mount(content, { tipo: 'asignatura', id: a.id, titulo: a.nombre });
  }
  function render() {
    const content = $('uniContent');
    if (tab !== 'cuaderno') cuad?.guardar();
    $('uniTareas').hidden = tab !== 'tareas';
    content.hidden = tab === 'tareas';
    if (tab === 'tareas') return renderTareas();
    if (!V.asignaturas.length) {
      content.innerHTML = emptyState({ iconName: 'school', title: 'Tu universidad, por asignaturas',
        text: V.raiz ? 'Crea tus asignaturas a partir de las carpetas de la raíz: los temas y sus documentos salen solos. Nada se toca en el disco.'
          : 'Primero elige la carpeta raíz donde guardas todo de la universidad (Ajustes). Luego cada asignatura sale de una carpeta.',
        actionLabel: V.raiz ? 'Crear desde las carpetas' : 'Elegir la carpeta raíz', action: 'start' });
      content.querySelector('[data-empty-action=start]')?.addEventListener('click', () => (V.raiz ? openWizard() : openSettings()));
      return;
    }
    if (tab === 'asignaturas') content.innerHTML = cardsHTML();
    else if (temasTab()) { content.innerHTML = temasHTML(); wireTemas(); }
    else if (tab === 'ejercicios') window.UniEjercicios?.render(content);
    else if (tab === 'entregas') renderEntregas(content);
    else if (tab === 'horario') renderHorario(content);
    else if (tab === 'cuaderno') renderCuaderno(content);
  }

  /* ---------- Portada: una tarjeta por asignatura (como Proyectos) ---------- */
  function cardsHTML() {
    const nq = norm(q);
    const list = activas().filter((a) => !nq || norm(`${a.codigo} ${a.nombre} ${(a.alias || []).join(' ')} ${V.temas.filter((t) => t.asignatura_id === a.id).map((t) => t.titulo).join(' ')}`).includes(nq));
    if (!list.length) return emptyState({ iconName: 'search', title: 'Sin resultados', text: 'Ninguna asignatura ni tema coincide con la búsqueda.', compact: true });
    return `<ul class="uni-cards" aria-label="Asignaturas">${list.map(card).join('')}
      ${nq ? '' : `<li><button type="button" class="uni-card-new" data-new-asig>${icon('plus')}<span>Asignatura</span></button></li>`}</ul>`;
  }
  function card(a) {
    const temas = V.temas.filter((t) => t.asignatura_id === a.id && !t.falta);
    const teoria = temas.filter((t) => t.grupo !== 'practicas').length, pract = temas.length - teoria;
    const rep = temas.filter((t) => t.estado === 'repasado').length;
    const pct = temas.length ? Math.round((100 * rep) / temas.length) : 0;
    const docs = temas.reduce((n, t) => n + (t.archivos || 0), 0);
    const prox = a.proxima;
    const dias = prox ? Math.round((new Date(prox.fecha + 'T00:00') - new Date(new Date().toLocaleDateString('sv-SE') + 'T00:00')) / 864e5) : null;
    return `<li class="uni-card" style="--subj:${color(a)}"><a class="uni-card-link" href="/universidad?asignatura=${a.id}" data-goto-asig="${a.id}">
      <div class="uni-card-top"><span class="uni-card-code" translate="no">${esc(a.codigo)}</span>
        ${a.por_confirmar ? `<span class="tag uni-card-flag">${icon('scan-search', 'icon-sm')}${a.por_confirmar} nuevos</span>` : ''}
        ${a.carpeta_estado === 'rota' ? `<span class="tag uni-card-flag is-broken">${icon('folder-x', 'icon-sm')}Carpeta</span>` : ''}</div>
      <h2 class="uni-card-title">${esc(a.nombre)}</h2>
      ${a.profesor || a.aula ? `<p class="uni-card-sub small">${[a.profesor, a.aula].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
      <div class="uni-card-stats small">
        <span>${icon('book-open', 'icon-sm')}<span class="tabular">${teoria}</span> ${teoria === 1 ? 'tema' : 'temas'}</span>
        <span>${icon('flask-conical', 'icon-sm')}<span class="tabular">${pract}</span> ${pract === 1 ? 'práctica' : 'prácticas'}</span>
        <span>${icon('file-text', 'icon-sm')}<span class="tabular">${docs}</span> doc.</span>
        ${a.ejercicios ? `<span title="Ejercicios hechos">${icon('pencil-ruler', 'icon-sm')}<span class="tabular">${a.ejercicios_hechos}/${a.ejercicios}</span></span>` : ''}
        ${a.tareas_abiertas ? `<span>${icon('list-todo', 'icon-sm')}<span class="tabular">${a.tareas_abiertas}</span></span>` : ''}
      </div>
      <div class="uni-card-progress"><span class="uni-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Temas repasados de ${esc(a.codigo)}"><span style="width:${pct}%"></span></span>
        <span class="tiny tabular muted">${rep}/${temas.length} repasados</span></div>
      ${prox ? `<p class="uni-card-prox small${dias !== null && dias <= 2 ? ' is-soon' : ''}">${icon(prox.tipo === 'examen' ? 'triangle-alert' : 'flag', 'icon-sm')}<span class="ellipsis">${esc(sinSigla(prox.titulo, a.codigo))}</span><span class="tabular">${dias === null ? fmtDay(prox.fecha) : countdown(dias)}</span></p>` : ''}
    </a></li>`;
  }

  /* ---------- Una asignatura: cada tema con sus documentos (cuadrados) y sus ejercicios ---------- */
  function anillo(n, total) {
    const pct = total ? Math.round(100 * n / total) : 0;
    return `<span class="uni-anillo" aria-hidden="true" style="--avance:${pct}%"></span>`;
  }

  function documentosPanel(a) {
    const n = V.temas.filter(t => t.asignatura_id === a.id).reduce((s, t) => s + (t.archivos || 0), 0);
    const sinTema = A.id === a.id ? A.plan?.sin_tema : null;
    return `<section class="panel uni-resumen uni-documentos">
      <h3>${icon('folder', 'icon-sm')}Documentos</h3>
      <p class="small muted">${plural(n, 'documento')} en temas y prácticas</p>
      ${sinTema ? `<p class="small">${plural(sinTema, 'documento')} sin clasificar</p>` : ''}
      <button type="button" class="btn btn-sm" data-organizar="${a.id}">Organizar documentos</button>
    </section>`;
  }

  function resumenTemas(a, temas) {
    const actuales = temas.filter(t => !t.falta);
    const cuenta = key => actuales.filter(t => t.estado === key).length;
    const repasados = cuenta('repasado');
    const pendientes = a.ejercicios - a.ejercicios_hechos;
    return `<aside class="uni-lateral" aria-label="Resumen de la asignatura">
      <section class="panel uni-resumen">
        <h3>${icon('circle-check', 'icon-sm')}Progreso de ${tab === 'practicas' ? 'prácticas' : 'temas'}</h3>
        <div class="row">${anillo(repasados, actuales.length)}<strong class="tabular">${repasados} de ${actuales.length}</strong></div>
        ${Object.entries(ESTADOS).map(([k, e]) => `<div class="small">
          <div class="row"><span class="grow">${e.label}</span><span class="tabular">${cuenta(k)}</span></div>
          <span class="uni-bar" aria-hidden="true"><span style="width:${100 * cuenta(k) / (actuales.length || 1)}%"></span></span></div>`).join('')}
      </section>
      ${documentosPanel(a)}
      <section class="panel uni-resumen">
        <h3>${icon('notebook-pen', 'icon-sm')}Ejercicios y apuntes</h3>
        <button type="button" class="btn btn-sm" data-goto-tab="ejercicios">${plural(pendientes, 'ejercicio pendiente', 'ejercicios pendientes')}</button>
        <button type="button" class="btn btn-sm" data-class-note="${a.id}">Crear nota de clase</button>
        <button type="button" class="link-btn" data-goto-tab="cuaderno">Abrir el cuaderno</button>
      </section>
    </aside>`;
  }

  function temasHTML() {
    const a = asig(asigFilter);
    const practicas = tab === 'practicas';
    const delGrupo = V.temas.filter(t => t.asignatura_id === a.id && (practicas ? t.grupo === 'practicas' : t.grupo !== 'practicas'));
    const nq = norm(q);
    const vis = delGrupo.filter(t => (!estado || t.estado === estado)
      && (!nq || norm([t.titulo, t.nombre, ...A.archivos.filter(f => f.tema_id === t.id).map(f => f.nombre),
        ...A.ejercicios.filter(e => e.temas.includes(t.id)).map(e => e.titulo)].join(' ')).includes(nq)));
    function seccion(repasado) {
      const lista = vis.filter(t => (t.estado === 'repasado') === repasado);
      if (!lista.length) return '';
      const grupos = Object.keys(GRUPOS).filter(g => lista.some(t => t.grupo === g));
      const titulo = practicas ? (repasado ? 'Prácticas repasadas' : 'Prácticas por estudiar') :
        (repasado ? 'Temas repasados' : 'Temas en curso y por estudiar');
      return `<section class="uni-bloque${repasado ? ' is-repasado' : ''}">
        <h2>${titulo} <span class="count">${lista.length}</span></h2>
        ${grupos.map(g => `${grupos.length > 1 ? `<h3 class="uni-group-title">${GRUPOS[g]}</h3>` : ''}
          <div class="uni-tsecs" data-grupo="${g}" aria-label="${esc(a.codigo)} · ${GRUPOS[g]} · ${titulo}">
            ${lista.filter(t => t.grupo === g).map(temaSection).join('')}</div>`).join('')}
        </section>`;
    }
    const vacio = !delGrupo.length ? emptyState({ iconName: practicas ? 'flask-conical' : 'book-open',
      title: practicas ? 'Sin prácticas' : 'Sin temas', compact: true,
      text: 'Confirma los documentos de la carpeta o añade el primero a mano.' })
      : !vis.length ? emptyState({ iconName: 'search', title: 'Sin resultados', text: 'Prueba con otra búsqueda o quita el filtro de estado.', compact: true }) : '';
    return `<div class="uni-disposicion"><div class="uni-tlist">
      ${vacio}${seccion(false)}${seccion(true)}</div>
      ${resumenTemas(a, delGrupo)}</div>`;
  }

  function temaSection(t) {
    const files = A.archivos.filter((f) => f.tema_id === t.id);
    const vistos = files.filter((f) => !f.falta), faltan = files.filter((f) => f.falta);
    const ejs = A.ejercicios.filter((e) => e.temas.includes(t.id));
    const hechos = ejs.filter((e) => e.estado === 'hecho').length;
    const open = !folded().has(t.id) || !!q;
    const e = ESTADOS[t.estado] || ESTADOS['sin-ver'];
    return `<section class="uni-ts${t.falta ? ' is-missing' : ''}" data-id="${t.id}" data-estado="${t.estado}" aria-labelledby="uts-h-${t.id}">
      <header class="uni-ts-head">
        <button type="button" class="drag-handle" data-drag-handle aria-label="Mover «${esc(t.titulo)}»">${icon('grip-vertical', 'icon-sm')}</button>
        <h3 class="uni-ts-title"><button type="button" class="uni-ts-toggle" id="uts-h-${t.id}" data-fold="${t.id}" aria-expanded="${open}" aria-controls="uts-b-${t.id}" title="${esc(t.nombre || t.titulo)}">${icon('chevron-down', 'icon-sm chev')}<span class="uni-ts-name">${esc(t.titulo)}</span></button></h3>
        <span class="uni-ts-counts tiny">
          <span title="Documentos">${icon('file-text', 'icon-sm')}<span class="tabular">${vistos.length}</span></span>
          ${ejs.length ? `<span title="Ejercicios hechos">${icon('pencil-ruler', 'icon-sm')}<span class="tabular">${hechos}/${ejs.length}</span></span>` : ''}
          ${t.tareas ? `<span title="Tareas abiertas de este tema">${icon('list-todo', 'icon-sm')}<span class="tabular">${t.tareas}</span></span>` : ''}
          ${t.falta ? `<span class="uni-missing">${icon('triangle-alert', 'icon-sm')}Ya no está en la carpeta</span>` : ''}</span>
        <span class="grow"></span>
        <button type="button" class="uni-estado" data-estado-btn="${t.id}" title="Cambiar estado (${e.label} → ${ESTADOS[NEXT[t.estado]].label})">${icon(e.icon, 'icon-sm')}<span class="hide-mobile">${e.label}</span><span class="sr-only show-mobile">${e.label}</span></button>
        ${t.note_id ? `<a class="btn btn-ghost btn-icon btn-sm" href="/?note=${encodeURIComponent(t.note_id)}" aria-label="Apuntes de «${esc(t.titulo)}»" title="Abrir los apuntes">${icon('notebook-pen', 'icon-sm')}</a>`
          : `<button type="button" class="btn btn-ghost btn-icon btn-sm uni-ts-dim" data-tema-nota="${t.id}" aria-label="Crear los apuntes de «${esc(t.titulo)}»" title="Crear los apuntes">${icon('file-plus', 'icon-sm')}</button>`}
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-tema-menu="${t.id}" aria-label="Más acciones de «${esc(t.titulo)}»" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>
      </header>
      <div class="uni-ts-body" id="uts-b-${t.id}" ${open ? '' : 'hidden'}>
        ${t.fusionados?.length ? `<p class="tiny muted uni-ts-note">${icon('merge', 'icon-sm')}Incluye ${t.fusionados.map((f) => `«${esc(f.titulo)}»`).join(', ')}</p>` : ''}
        <ul class="uni-tiles" data-tema="${t.id}" aria-label="Documentos de ${esc(t.titulo)}">${vistos.map(tile).join('')}<li class="uni-tile-slot"><button type="button" class="uni-tile-add" data-vincular="${t.id}">${icon('plus')}<span>Añadir<br>documentos</span></button></li></ul>
        ${faltan.length ? `<details class="uni-faltan"><summary class="tiny">${icon('file-x', 'icon-sm')}No encontrados (${faltan.length})</summary>
          <ul class="uni-tiles is-static" aria-label="Documentos no encontrados de ${esc(t.titulo)}">${faltan.map(tile).join('')}</ul>
          <p class="tiny muted">Ya no están en la carpeta. Se conserva dónde ibas; si vuelven, se desmarcan al sincronizar.</p></details>` : ''}
        <div class="uni-ts-ejs">
          <div class="uni-ts-subhead"><h4>Ejercicios${ejs.length ? ` <span class="count tabular">${hechos}/${ejs.length}</span>` : ''}</h4>
            <button type="button" class="btn btn-ghost btn-sm" data-ej-new-tema="${t.id}">${icon('plus', 'icon-sm')}Ejercicio</button></div>
          ${ejs.length ? `<ul class="list uni-ejs">${ejs.map((x) => UniEjercicios.rowHTML(x, { tema: t.id })).join('')}</ul>` : ''}
        </div>
      </div></section>`;
  }

  function tile(f) {
    const pct = f.pagina && f.paginas ? Math.round((100 * f.pagina) / f.paginas) : 0;
    const ext = (f.ext || 'doc').toUpperCase().slice(0, 4);
    const html = f.ext === 'html' || f.ext === 'htm';
    const inner = `<span class="uni-tile-ext" data-ext="${esc(f.ext || '')}">${icon(f.falta ? 'file-x' : html ? 'globe' : 'file-text')}<span>${esc(ext)}</span></span>
      <span class="uni-tile-name">${esc(sinExt(f.nombre))}</span>
      ${f.pagina ? `<span class="uni-tile-foot">${f.anotado ? `<span class="uni-tile-anot" title="Tiene anotaciones">${icon('highlighter', 'icon-sm')}</span>` : ''}<span class="uni-bar" aria-hidden="true"><span style="width:${pct}%"></span></span><span class="tiny tabular">p. ${f.pagina}${f.paginas ? `/${f.paginas}` : ''}</span></span>`
        : f.fuera || f.tema_manual ? `<span class="uni-tile-foot tiny muted" title="${f.fuera ? 'Vinculado desde otra carpeta' : 'Puesto en este tema a mano o por su número'}">${icon('link-2', 'icon-sm')}${f.fuera ? 'Otra carpeta' : 'Vinculado'}</span>` : ''}`;
    const label = `${f.visor ? 'Leer' : html ? 'Abrir en otra pestaña' : 'Abrir'} «${f.nombre}»${f.pagina ? `, ibas por la página ${f.pagina}` : ''}${f.anotado ? ', con anotaciones' : ''}`;
    const main = f.falta ? `<span class="uni-tile-main" title="${esc(f.nombre)} (no encontrado)">${inner}</span>`
      : f.visor ? `<button type="button" class="uni-tile-main" data-ver="${f.id}" title="${esc(f.nombre)}" aria-label="${esc(label)}">${inner}</button>`
        : `<a class="uni-tile-main" href="${PdfVisor.url(f.id)}" target="_blank" rel="noopener" title="${esc(f.nombre)}" aria-label="${esc(label)}">${inner}</a>`;
    return `<li class="uni-tile${f.falta ? ' is-missing' : ''}" data-id="${f.id}">${main}
      <button type="button" class="uni-tile-menu" data-file-menu="${f.id}" aria-label="Más acciones de «${esc(f.nombre)}»" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button></li>`;
  }

  // Ordenar temas a mano (asa) y arrastrar un documento a su sitio o a otro tema de la asignatura
  function wireTemas() {
    const content = $('uniContent');
    content.querySelectorAll('.uni-tsecs').forEach((list) => {
      Sortable.create(list, {
        group: `uni-temas-${asigFilter}`, items: '.uni-ts', handle: '[data-drag-handle]', label: list.getAttribute('aria-label'),
        id: (el) => Number(el.dataset.id), data: { grupo: list.dataset.grupo, repasado: !!list.closest('.is-repasado') },
        onDrop: async (ctx) => {
          const body = { before_id: ctx.beforeId ? Number(ctx.beforeId) : 0 };
          if (ctx.to.data.repasado !== ctx.from.data.repasado) body.estado = ctx.to.data.repasado ? 'repasado' : 'estudiando';
          if (ctx.to.data.grupo !== ctx.from.data.grupo) body.grupo = ctx.to.data.grupo;
          await api(`/api/uni/temas/${ctx.id}`, { method: 'PATCH', quiet: true, body });
          load();
        },
      });
    });
    content.querySelectorAll('.uni-tiles[data-tema]').forEach((list) => {
      Sortable.create(list, {
        group: `uni-docs-${asigFilter}`, items: '.uni-tile', label: list.getAttribute('aria-label'),
        id: (el) => Number(el.dataset.id), data: { tema: Number(list.dataset.tema) },
        onDrop: async (ctx) => {
          const body = { before_id: ctx.beforeId ? Number(ctx.beforeId) : 0 };
          if (ctx.to.data.tema !== ctx.from.data.tema) body.tema_id = ctx.to.data.tema;
          await api(`/api/uni/archivos/${ctx.id}`, { method: 'PATCH', quiet: true, body });
          if (body.tema_id) toast(`Movido a «${V.temas.find((x) => x.id === body.tema_id)?.titulo || 'otro tema'}»: el archivo no se mueve del disco`, { duration: 2200 });
          load();
        },
      });
    });
  }

  /* ---------- Clics de la portada, la cabecera y los temas ---------- */
  async function onClick(e) {
    const t = e.target.closest('button, a');
    if (!t) return;
    const d = t.dataset;
    if (d.gotoAsig) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
      e.preventDefault();
      return openAsig(Number(d.gotoAsig));
    }
    if (d.newAsig !== undefined) return openAsigDialog();
    if (d.fold) {
      const id = Number(d.fold), set = folded(), open = t.getAttribute('aria-expanded') !== 'true';
      if (open) set.delete(id); else set.add(id);
      Prefs.set(FOLD_KEY, [...set]);
      t.setAttribute('aria-expanded', String(open));
      $(t.getAttribute('aria-controls')).hidden = !open;
      return;
    }
    if (d.ver) return verDoc(Number(d.ver));
    if (d.fileMenu) return fileMenu(t, A.archivos.find((f) => f.id === Number(d.fileMenu)));
    if (d.vincular) return UniTemas.openExplorar({ tema: V.temas.find((x) => x.id === Number(d.vincular)) });
    if (d.organizar) return UniTemas.openOrganizar(asig(Number(d.organizar)));
    if (d.ejNewTema) { const tm = V.temas.find((x) => x.id === Number(d.ejNewTema)); return UniEjercicios.openEditor({ asignatura_id: tm.asignatura_id, temas: [tm.id] }, load); }
    const ejLi = t.closest('[data-ej]');
    if (ejLi && temasTab()) return UniEjercicios.handle(d, A.ejercicios.find((x) => x.id === Number(ejLi.dataset.ej)), load);
    if (d.openAsig) return Ctx.openFolder('asignatura', d.openAsig);
    if (d.copyAsig) return Ctx.copyPath(asig(Number(d.copyAsig))?.ruta_abs);
    if (d.openTema) return Ctx.openFolder('tema', d.openTema);
    if (d.copyPrompt) { const tm = V.temas.find((x) => x.id === Number(d.copyPrompt)); return copyPrompt(asig(tm.asignatura_id), tm); }
    if (d.asigEdit) return openAsigDialog(asig(Number(d.asigEdit)));
    if (d.propuesta) return UniTemas.openPropuesta(asig(Number(d.propuesta)));
    if (d.classNote) return classNote(Number(d.classNote));
    if (d.temaNota) return temaNota(Number(d.temaNota), t);
    if (d.estadoBtn) {
      const tema = V.temas.find((x) => x.id === Number(d.estadoBtn));
      t.disabled = true;
      const siguiente = NEXT[tema.estado];
      try {
        await api(`/api/uni/temas/${tema.id}`, { method: 'PATCH', body: { estado: siguiente } });
        tema.estado = siguiente;
        if (asigFilter !== tema.asignatura_id || !temasTab()) return;
        renderAsigHead();
        render();
        (document.querySelector(`[data-estado-btn="${tema.id}"]`) || $('uniEstado').querySelector('[aria-pressed=true]')).focus({ preventScroll: true });
      } finally { t.disabled = false; }
      return;
    }
    if (d.asigMenu) return asigMenu(t, asig(Number(d.asigMenu)));
    if (d.temaMenu) return temaMenu(t, V.temas.find((x) => x.id === Number(d.temaMenu)));
  }
  $('uniContent').addEventListener('click', onClick);
  $('uniAsigHead').addEventListener('click', onClick);

  /* ---------- Documentos: leer, mover, quitar ---------- */
  function verDoc(id) {
    const f = A.archivos.find((x) => x.id === id);
    if (f) PdfVisor.open(f, { onClose: load, onMissing: load });
  }
  function fileMenu(btn, f) {
    if (!f) return;
    const tema = V.temas.find((x) => x.id === f.tema_id);
    const otros = V.temas.filter((x) => x.asignatura_id === asigFilter && x.id !== f.tema_id);
    const patch = (body) => api(`/api/uni/archivos/${f.id}`, { method: 'PATCH', body });
    openMenu(btn, [
      f.visor && !f.falta && { label: 'Leer aquí', icon: 'book-open', onClick: () => verDoc(f.id) },
      !f.falta && { label: 'Abrir en una pestaña nueva', icon: 'external-link', onClick: () => window.open(`${PdfVisor.url(f.id)}${f.pagina ? `#page=${f.pagina}` : ''}`, '_blank', 'noopener') },
      otros.length && { label: 'Mover a otro tema…', icon: 'move', onClick: async () => {
        const r = await formDialog(`Mover «${f.nombre}»`, `<label class="field"><span class="field-label">Tema</span><select name="tema_id" class="select">${['teoria', 'otros', 'practicas'].map((g) => {
          const ts = otros.filter((x) => x.grupo === g);
          return ts.length ? `<optgroup label="${GRUPOS[g]}">${ts.map((x) => `<option value="${x.id}">${esc(x.titulo)}</option>`).join('')}</optgroup>` : '';
        }).join('')}</select></label>
          <p class="tiny muted">Solo cambia dónde lo ves en el panel; el archivo no se mueve de su carpeta. También puedes arrastrarlo.</p>`, 'Mover');
        if (r) { await patch({ tema_id: Number(r.tema_id) }); load(); }
      } },
      f.tema_manual && !f.fuera && { label: 'Devolver al tema de su carpeta', icon: 'undo-2', onClick: async () => { await patch({ tema_id: 0 }); load(); } },
      !f.falta && { label: `Quitar de «${tema?.titulo || 'este tema'}»`, icon: 'eye-off', onClick: async () => {
        await patch({ oculto: true });
        toast(`«${f.nombre}» ya no se ve en el tema (el archivo sigue en el disco)`, { action: { label: 'Deshacer', onClick: () => patch({ oculto: false }).then(load) } });
        load();
      } },
      f.falta && { label: 'Quitar de la lista', icon: 'trash-2', danger: true, onClick: async () => {
        if (!(await uiConfirm(`¿Quitar «${f.nombre}» de la lista?`, 'Ya no está en la carpeta. Se olvida dónde ibas; si el archivo vuelve, aparecerá de nuevo al sincronizar.', { confirmLabel: 'Quitar', danger: true }))) return;
        await api(`/api/uni/archivos/${f.id}`, { method: 'DELETE' });
        load();
      } },
    ].filter(Boolean));
  }

  function asigMenu(btn, a) {
    openMenu(btn, [
      { label: 'Editar (nombre, carpeta, color…)', icon: 'pencil', onClick: () => openAsigDialog(a) },
      a.carpeta && { label: 'Sincronizar con carpeta', icon: 'folder-sync', onClick: () => syncOne(a) },
      a.carpeta && { label: 'Temas nuevos de la carpeta', icon: 'scan-search', onClick: () => UniTemas.openPropuesta(a) },
      { label: 'Organizar documentos', icon: 'folder-input', onClick: () => UniTemas.openOrganizar(a) },
      { label: 'Copiar prompt para la IA', icon: 'clipboard-copy', onClick: () => copyPrompt(a, null) },
      { label: 'Ver sus notas', icon: 'notebook-pen', onClick: () => { location.href = `/buscar?q=${encodeURIComponent(a.codigo)}`; } },
      a.carpeta && { label: 'Copiar ruta', icon: 'copy', onClick: () => Ctx.copyPath(a.ruta_abs) },
      { label: 'Archivar (fin de cuatrimestre)', icon: 'archive', onClick: async () => {
        await api(`/api/uni/asignaturas/${a.id}`, { method: 'PATCH', body: { archivada: true } });
        if (asigFilter === a.id) openAsig(0);
        toast(`${a.codigo} archivada: sus tareas y notas siguen ahí`, { action: { label: 'Deshacer', onClick: () => api(`/api/uni/asignaturas/${a.id}`, { method: 'PATCH', body: { archivada: false } }).then(load) } });
        load();
      } },
    ].filter(Boolean));
  }

  function temaMenu(btn, t) {
    openMenu(btn, [
      t.ruta_abs && { label: t.tipo === 'carpeta' ? 'Abrir la carpeta' : 'Abrir el archivo', icon: 'folder-open', onClick: () => Ctx.openFolder('tema', t.id) },
      t.ruta_abs && { label: 'Copiar ruta', icon: 'copy', onClick: () => Ctx.copyPath(t.ruta_abs) },
      { label: 'Añadir documentos…', icon: 'file-plus', onClick: () => UniTemas.openExplorar({ tema: t }) },
      { label: 'Nuevo ejercicio', icon: 'pencil-ruler', onClick: () => UniEjercicios.openEditor({ asignatura_id: t.asignatura_id, temas: [t.id] }, load) },
      t.tipo === 'carpeta' && { label: 'Todo lo de la carpeta (también código)', icon: 'folder-tree', onClick: () => showRecursos(t) },
      { label: 'Fusionar con otro tema…', icon: 'merge', onClick: () => UniTemas.fusionarCon(t) },
      { label: t.note_id ? 'Abrir los apuntes' : 'Crear los apuntes', icon: 'notebook-pen', onClick: () => temaNota(t.id) },
      { label: 'Copiar prompt para la IA', icon: 'clipboard-copy', onClick: () => copyPrompt(asig(t.asignatura_id), t) },
      { label: 'Nueva tarea de este tema', icon: 'square-check', onClick: () => newTask({ asignatura_id: t.asignatura_id, temas: [t.id] }, `Repasar ${t.titulo}`) },
      { label: 'Cambiar el nombre', icon: 'pencil', onClick: async () => {
        const v = await uiPrompt('Nombre del tema', { value: t.titulo, confirmLabel: 'Guardar', message: t.nombre ? `En la carpeta: ${t.nombre}` : '' });
        if (v?.trim()) { await api(`/api/uni/temas/${t.id}`, { method: 'PATCH', body: { titulo: v.trim() } }); load(); }
      } },
      ...Object.entries(GRUPOS).filter(([g]) => g !== t.grupo).map(([g, l]) => ({ label: `Pasar a ${l}`, icon: 'move', onClick: () => api(`/api/uni/temas/${t.id}`, { method: 'PATCH', body: { grupo: g } }).then(load) })),
      (t.falta || t.tipo === 'manual') && { label: 'Quitar de la lista', icon: 'trash-2', danger: true, onClick: async () => {
        if (t.tipo === 'manual' && !(await uiConfirm(`¿Quitar «${t.titulo}»?`, 'Lo añadiste a mano: no volverá al sincronizar. Sus apuntes, si tiene, no se borran.', { confirmLabel: 'Quitar', danger: true }))) return;
        const res = await api(`/api/uni/temas/${t.id}`, { method: 'DELETE' });
        undoToast('Tema quitado (ningún archivo se ha tocado)', res, load);
        load();
      } },
    ].filter(Boolean));
  }

  // El prompt de siempre para que una IA explique un tema (editable en Ajustes); se copia en el mismo clic
  // btn = el botón de la cabecera: confirma él mismo («Copiado»); desde un menú, toast
  function copyPrompt(a, t, btn = null) {
    if (!String(V.prompt || '').trim()) {
      toast('Aún no hay prompt: escríbelo en Ajustes de Universidad', { type: 'info', action: { label: 'Ajustes', onClick: openSettings } });
      return;
    }
    const text = (V.prompt || '').replaceAll('{asignatura}', a ? a.nombre : 'la asignatura').replaceAll('{tema}', t ? t.titulo : 'el tema que te paso');
    copyText(text).then((ok) => {
      if (!ok) toast('No se pudo copiar', { type: 'error' });
      else if (btn) copied(btn, true, 'Copiado');
      else toast('Prompt copiado: pégalo en la IA junto a las diapositivas', { type: 'success' });
    });
  }
  // Arriba, junto a Sincronizar: dentro de una asignatura lleva su nombre; en la portada, el genérico
  $('uniPrompt').addEventListener('click', (e) => copyPrompt(asigFilter ? asig(asigFilter) : null, null, e.currentTarget));

  async function temaNota(id, btn) {
    btn?.classList.add('is-loading');
    try {
      const r = await api(`/api/uni/temas/${id}/nota`, { method: 'POST' });
      location.href = `/?note=${encodeURIComponent(r.note_id)}`;
    } finally { btn?.classList.remove('is-loading'); }
  }

  async function classNote(asigId) {
    const temas = V.temas.filter((t) => t.asignatura_id === asigId && !t.falta);
    const res = await formDialog('Nota de clase', `
      <label class="field"><span class="field-label">Fecha</span><input name="fecha" type="date" class="input" value="${new Date().toLocaleDateString('sv-SE')}"></label>
      <label class="field"><span class="field-label">Tema (opcional)</span><select name="tema" class="select"><option value="">—</option>${temas.map((t) => `<option value="${t.id}">${esc(t.titulo)}</option>`).join('')}</select></label>
      <p class="tiny muted">Plantilla con fecha, tema, apuntes, dudas ({{duda}}), lo importante y lo pendiente.</p>`, 'Crear nota');
    if (!res) return;
    const r = await api(`/api/uni/asignaturas/${asigId}/nota-clase`, { method: 'POST', body: { fecha: res.fecha, tema_id: Number(res.tema) || null } });
    location.href = `/?note=${encodeURIComponent(r.note_id)}`;
  }

  async function addTema(asigId, grupo = 'teoria') {
    const res = await formDialog(grupo === 'practicas' ? 'Práctica a mano' : 'Tema a mano', `
      <label class="field"><span class="field-label">Título</span><input name="titulo" class="input" maxlength="200" required placeholder="${grupo === 'practicas' ? 'Práctica 4 · Árboles…' : 'Tema 7 · Repaso del parcial…'}"></label>
      <label class="field"><span class="field-label">Grupo</span><select name="grupo" class="select">${Object.entries(GRUPOS).map(([g, l]) => `<option value="${g}" ${g === grupo ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="tiny muted">Luego añádele documentos de cualquier carpeta de la raíz con «Añadir documentos».</p>`, 'Añadir');
    if (!res?.titulo?.trim()) return;
    await api(`/api/uni/asignaturas/${asigId}/temas`, { method: 'POST', body: { titulo: res.titulo.trim(), grupo: res.grupo } });
    load();
  }

  async function showRecursos(t) {
    const r = await api(`/api/uni/temas/${t.id}/recursos`);
    const fmt = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
    formDialog(t.titulo, r.recursos.length ? `<ul class="list uni-res">${r.recursos.map((x) => `<li class="list-row">${icon(x.carpeta ? 'folder' : 'file-text', 'icon-sm')}<span class="grow ellipsis">${esc(x.nombre)}</span>${x.carpeta ? '' : `<span class="tiny muted tabular">${fmt(x.bytes)}</span>`}</li>`).join('')}</ul>
      <p class="tiny muted">Solo lectura: el panel no cambia nada en tus carpetas. Abre la carpeta para trabajar con ellos.</p>` : '<p class="small muted">Carpeta vacía.</p>', 'Abrir la carpeta').then((ok) => { if (ok) Ctx.openFolder('tema', t.id); });
  }

  async function syncOne(a) {
    try {
      const r = await api(`/api/uni/asignaturas/${a.id}/sync`, { method: 'POST' });
      const ar = r.archivos || {};
      const partes = [r.faltan && `${plural(r.faltan, 'tema ya no está', 'temas ya no están')} (marcados)`, r.vuelven && plural(r.vuelven, 'tema vuelve', 'temas vuelven'),
        ar.nuevos && plural(ar.nuevos, 'archivo nuevo', 'archivos nuevos'), ar.faltan && plural(ar.faltan, 'archivo no encontrado', 'archivos no encontrados')].filter(Boolean);
      toast(`${a.codigo}: ${partes.join(', ') || 'al día'}${r.por_confirmar ? ` · ${plural(r.por_confirmar, 'tema')} por confirmar` : ''}`,
        r.por_confirmar ? { type: 'info', action: { label: 'Revisar', onClick: () => UniTemas.openPropuesta(a) } } : {});
      load();
    } catch { /* api ya avisa */ }
  }

  $('uniSyncAll').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.classList.add('is-loading');
    try {
      const r = await api('/api/uni/sync', { method: 'POST' });
      const res = Object.entries(r.resultado);
      const pend = res.reduce((n, [, x]) => n + (x.por_confirmar || 0), 0);
      const archivos = res.reduce((n, [, x]) => n + (x.archivos?.nuevos || 0), 0);
      const errores = res.filter(([, x]) => x.error);
      const resumen = [archivos && plural(archivos, 'archivo nuevo', 'archivos nuevos'), pend && `${plural(pend, 'tema')} por confirmar`].filter(Boolean).join(' · ') || 'Todo al día';
      toast(res.length ? `${resumen}${errores.length ? ` · ${errores.map(([k, x]) => `${k}: ${x.error}`).join(' · ')}` : ''}` : 'Ninguna asignatura tiene carpeta', { type: errores.length || pend ? 'info' : 'success' });
      load();
    } catch { /* api ya avisa */ } finally { b.classList.remove('is-loading'); }
  });

  /* ---------- Entregas y exámenes ---------- */
  const decimal = n => String(n).replace('.', ',');
  const tipoEntrega = x => x.tipo === 'examen' ? 'Examen' : x.tipo === 'entrega' ? 'Entrega' : 'Tarea';
  const fechaEntrega = x => x.fecha ? fmtDay(x.fecha) + (x.hora ? ' · ' + x.hora : '') : 'Sin fecha';
  const mediaTexto = m => m ? `Media ${decimal(m.media)} · ${decimal(m.peso_evaluado)} % evaluado` : 'Sin media ponderada';
  const diaLocal = () => R.hoy || new Date().toLocaleDateString('sv-SE');
  function filasEntregas(a, lista) {
    if (!lista.length) return '<p class="small muted uni-hint">Nada todavía.</p>';
    const hoy = diaLocal();
    return `<ul class="uni-entregas">${lista.map(x => {
      const dias = x.fecha ? Math.round((new Date(x.fecha + 'T12:00') - new Date(hoy + 'T12:00')) / 864e5) : null;
      const meta = [fechaEntrega(x), x.temas?.length && plural(x.temas.length, 'tema'),
        x.peso != null && `Peso ${decimal(x.peso)} %`, x.nota != null && `Nota ${decimal(x.nota)}`].filter(Boolean);
      return `<li class="list-row${x.hecho ? ' is-done' : ''}" data-origen="${x.origen}" data-id="${x.id}">
        ${x.origen === 'tarea' ? `<button type="button" class="card-check small-check${x.hecho ? ' done' : ''}" data-ent-done role="checkbox" aria-checked="${x.hecho}" aria-label="${x.hecho ? 'Volver a pendiente' : 'Hecha'}: ${esc(x.titulo)}">${icon('check', 'icon-sm')}</button>`
          : `<span class="uni-ev-ico" aria-hidden="true">${icon(x.tipo === 'examen' ? 'triangle-alert' : 'calendar', 'icon-sm')}</span>`}
        <button type="button" class="row-main uni-ent-edit" data-ent-edit aria-label="Editar «${esc(x.titulo)}»" title="Editar o borrar">
          <span class="row-title">${esc(sinSigla(x.titulo, a.codigo))}</span>
          <span class="row-sub">${meta.join(' · ')}</span>
          <span class="uni-ent-estado tiny"><span class="tag${x.tipo === 'examen' ? ' uni-exam' : ''}">${tipoEntrega(x)}</span>
            ${x.hecho ? (x.origen === 'tarea' ? 'Completada' : 'Finalizado') : dias !== null ? `<span class="uni-count${dias <= 2 ? ' is-soon' : ''}">${countdown(dias)}</span>` : ''}
          </span>
          ${icon('pencil', 'icon-sm')}
        </button></li>`;
    }).join('')}</ul>`;
  }

  function columnaEntregas(a, lista) {
    const hechas = a.entregas.filter(x => x.hecho).length;
    return `<section class="panel uni-card uni-columna" style="--subj:${color(a)}">
      <a class="uni-col-cab" href="/universidad?asignatura=${a.id}" data-goto-asig="${a.id}">
        <h2><span translate="no">${esc(a.codigo)}</span> · ${esc(a.nombre)}</h2>
        ${anillo(hechas, a.entregas.length)}
        <span class="tiny muted">${hechas} de ${a.entregas.length} completados${a.media ? ' · ' + mediaTexto(a.media) : ''}</span>
      </a>
      ${filasEntregas(a, lista)}
      <button type="button" class="btn btn-ghost btn-sm" data-new-entrega="${a.id}">${icon('plus', 'icon-sm')}Entrega o examen</button>
    </section>`;
  }

  function detalleEntregas(a, lista) {
    function grupo(examen) {
      const filas = lista.filter(x => (x.tipo === 'examen') === examen);
      const n = filas.filter(x => x.hecho).length;
      return `<section class="panel uni-columna">
        <header><h2>${examen ? 'Exámenes y evaluaciones' : 'Entregas y prácticas'}</h2>
          <p class="small muted">${plural(filas.length - n, 'pendiente')} · ${plural(n, examen ? 'finalizado' : 'completada')}</p></header>
        ${filasEntregas(a, filas)}
        <button type="button" class="btn btn-ghost btn-sm" data-new-entrega="${a.id}" data-tipo="${examen ? 'examen' : 'entrega'}">
          ${icon('plus', 'icon-sm')}Añadir ${examen ? 'examen' : 'entrega'}</button>
      </section>`;
    }
    const fechas = lista.filter(x => x.fecha);
    const total = a.entregas.filter(x => x.hecho).length;
    return `<div class="uni-disposicion">
      <div class="stack">${grupo(true)}${grupo(false)}</div>
      <aside class="uni-lateral" aria-label="Seguimiento de la asignatura">
        <section class="panel uni-resumen">
          <h3>${icon('calendar-clock', 'icon-sm')}Agenda</h3>
          ${fechas.length ? `<ol class="uni-agenda">${fechas.map(x => `<li data-origen="${x.origen}" data-id="${x.id}">
            <button type="button" data-ent-edit><span class="tiny muted">${fechaEntrega(x)}</span>
            <span>${esc(sinSigla(x.titulo, a.codigo))}</span></button>
            ${x.hecho ? icon('circle-check', 'icon-sm') : ''}</li>`).join('')}</ol>` : '<p class="small muted">Sin fechas.</p>'}
        </section>
        <section class="panel uni-resumen">
          <h3>${icon('star', 'icon-sm')}Calificaciones</h3>
          <div class="row small">${anillo(total, a.entregas.length)}${total} de ${a.entregas.length} completados</div>
          <p class="small tabular">${mediaTexto(a.media)}</p>
        </section>
        ${documentosPanel(a)}
      </aside></div>`;
  }

  function renderEntregas(content) {
    const datos = activas().filter(a => !asigFilter || a.id === asigFilter);
    const filtro = norm(q);
    const paneles = datos.map(a => {
      const { entregas } = a;
      const coincide = norm([a.nombre, a.codigo, ...(a.alias || [])].join(' ')).includes(filtro);
      const visibles = coincide ? entregas : entregas.filter(x => norm(x.titulo + ' ' + tipoEntrega(x)).includes(filtro));
      if (!coincide && !visibles.length) return '';
      return asigFilter ? detalleEntregas(a, visibles) : columnaEntregas(a, visibles);
    }).join('');
    content.innerHTML = `<div class="row uni-toolbar"><button type="button" class="btn btn-tinted btn-sm" data-new-entrega="${asigFilter}">${icon('plus', 'icon-sm')}Entrega o examen</button>
      <span class="tiny muted">Las entregas se guardan en Tareas y los exámenes en Calendario.</span></div>
      <div class="${asigFilter ? 'uni-ficha-entregas' : 'uni-columnas'}">${paneles || emptyState({ iconName: 'search', title: 'Sin resultados', compact: true })}</div>`;
    content.querySelectorAll('[data-new-entrega]').forEach(b => b.addEventListener('click', () =>
      newEntrega(Number(b.dataset.newEntrega), b.dataset.tipo)));
    content.querySelectorAll('[data-ent-done]').forEach(b => b.addEventListener('click', async () => {
      const li = b.closest('li');
      await Items.ready();
      await Items.setDone(Number(li.dataset.id), b.getAttribute('aria-checked') !== 'true');
      load();
    }));
    const porId = new Map(datos.flatMap(r => r.entregas.map(x => [x.origen + x.id, x])));
    content.querySelectorAll('[data-ent-edit]').forEach(b => b.addEventListener('click', () => {
      const { origen, id } = b.closest('li').dataset;
      editEntrega(porId.get(origen + id));
    }));
  }

  async function newEntrega(asignatura, tipo = 'entrega') {
    const list = activas();
    const res = await formDialog('Entrega o examen', `
      <div class="choice-chips" role="radiogroup" aria-label="Tipo"><label class="choice-chip"><input type="radio" name="tipo" value="entrega" ${tipo === 'entrega' ? 'checked' : ''}><span>Entrega (tarea)</span></label>
        <label class="choice-chip"><input type="radio" name="tipo" value="examen" ${tipo === 'examen' ? 'checked' : ''}><span>Examen (evento)</span></label></div>
      <label class="field"><span class="field-label">Asignatura</span><select name="asig" class="select">${list.map((a) => `<option value="${a.id}" ${a.id === asignatura ? 'selected' : ''}>${esc(a.codigo)} · ${esc(a.nombre)}</option>`).join('')}</select></label>
      <label class="field"><span class="field-label">Qué</span><input name="titulo" class="input" required maxlength="300" placeholder="Práctica 5 / Parcial 2…"></label>
      <div class="row uni-fecha"><label class="field grow"><span class="field-label">Fecha</span><input name="fecha" type="date" class="input" required></label>
        <label class="field"><span class="field-label">Hora</span><input name="hora" type="time" class="input"></label>
        <label class="field"><span class="field-label">Peso (%)</span><input name="peso" type="number" min="0" max="100" step="0.5" class="input"></label></div>`, 'Crear');
    if (!res?.titulo?.trim() || !res.fecha) return;
    const a = Number(res.asig);
    const peso = res.peso === '' ? null : Number(res.peso);
    if (res.tipo === 'examen') {
      const start = res.hora ? `${res.fecha}T${res.hora}` : res.fecha;
      await api('/api/calendar/events', { method: 'POST', body: { title: `${asig(a)?.codigo} · ${res.titulo.trim()}`, start, all_day: !res.hora, kind: 'examen', asignatura_id: a, peso } });
    } else {
      await api('/api/items', { method: 'POST', body: { text: res.titulo.trim(), type: 'tarea', asignatura_id: a, uni_tipo: 'entrega', due_date: res.fecha, due_time: res.hora || null, peso } });
    }
    toast('Creado: sale en el calendario y en Hoy el día que toca');
    load();
  }

  // Todo lo de una entrega o examen: qué, tipo, asignatura, fecha y hora, peso, nota y temas; y borrarla (con deshacer)
  async function editEntrega(x) {
    const esTarea = x.origen === 'tarea';
    const codigo = asig(x.asignatura_id)?.codigo;
    const titulo = sinSigla(x.titulo, codigo);
    const list = activas();
    if (x.asignatura_id && !list.some((a) => a.id === x.asignatura_id) && asig(x.asignatura_id)) list.push(asig(x.asignatura_id));
    const temas = V.temas.filter((t) => t.asignatura_id === x.asignatura_id && !t.falta);
    const tipo = x.tipo === 'examen' ? 'examen' : x.tipo === 'entrega' ? 'entrega' : '';
    const res = await formDialog(tipo === 'examen' ? 'Editar el examen' : tipo === 'entrega' ? 'Editar la entrega' : 'Editar la tarea', `
      <div class="choice-chips" role="radiogroup" aria-label="Tipo">
        <label class="choice-chip"><input type="radio" name="tipo" value="entrega" ${tipo === 'entrega' ? 'checked' : ''}><span>Entrega</span></label>
        <label class="choice-chip"><input type="radio" name="tipo" value="examen" ${tipo === 'examen' ? 'checked' : ''}><span>Examen</span></label>
        ${esTarea ? `<label class="choice-chip"><input type="radio" name="tipo" value="" ${tipo === '' ? 'checked' : ''}><span>Tarea normal</span></label>` : ''}</div>
      <label class="field"><span class="field-label">Asignatura</span><select name="asig" class="select">${list.map((a) => `<option value="${a.id}" ${a.id === x.asignatura_id ? 'selected' : ''}>${esc(a.codigo)} · ${esc(a.nombre)}</option>`).join('')}</select></label>
      <label class="field"><span class="field-label">Qué</span><input name="titulo" class="input" required maxlength="300" value="${esc(titulo)}"></label>
      <div class="row"><label class="field grow"><span class="field-label">Fecha</span><input name="fecha" type="date" class="input" ${esTarea ? '' : 'required'} value="${x.fecha || ''}"></label>
        <label class="field"><span class="field-label">Hora</span><input name="hora" type="time" class="input" value="${x.hora || ''}"></label></div>
      <div class="row"><label class="field grow"><span class="field-label">Peso en la nota final (%)</span><input name="peso" type="number" min="0" max="100" step="0.5" class="input" value="${x.peso ?? ''}"></label>
        <label class="field grow"><span class="field-label">Nota obtenida (0–10)</span><input name="nota" type="number" min="0" max="10" step="0.01" class="input" value="${x.nota ?? ''}"></label></div>
      ${temas.length ? `<fieldset class="field"><legend class="field-label">Temas que entran</legend><div class="uni-temas-pick">${temas.map((t) => `<label class="row tiny"><input type="checkbox" class="checkbox" name="tema" value="${t.id}" ${x.temas.includes(t.id) ? 'checked' : ''}>${esc(t.titulo)}</label>`).join('')}</div></fieldset>` : ''}`,
    'Guardar', { danger: 'Borrar' });
    if (res === 'danger') return borrarEntrega(x, titulo);
    if (!res) return;
    const nuevo = res.titulo.trim();
    if (!nuevo) return;
    const a = Number(res.asig) || x.asignatura_id;
    const cambiaAsig = a !== x.asignatura_id;
    const body = { peso: res.peso === '' ? -1 : Number(res.peso), nota: res.nota === '' ? -1 : Number(res.nota),
      // Los temas son de la asignatura: al cambiarla, los marcados dejan de valer
      temas: cambiaAsig ? [] : res.tema };
    if (cambiaAsig) body.asignatura_id = a;
    try {
      if (esTarea) {
        if (nuevo !== titulo) {
          const resto = (x.texto || '').split('\n').slice(1).join('\n');
          body.text = resto.trim() ? `${nuevo}\n${resto}` : nuevo;
        }
        body.uni_tipo = res.tipo || '';
        body.due_date = res.fecha || '';
        body.due_time = res.fecha && res.hora ? res.hora : '';
        await api(`/api/items/${x.id}`, { method: 'PATCH', body });
      } else {
        if (!res.fecha) return;
        body.title = `${asig(a)?.codigo || codigo} · ${nuevo}`;
        body.kind = res.tipo || x.tipo;
        body.start = res.hora ? `${res.fecha}T${res.hora}` : res.fecha;
        body.all_day = !res.hora;
        if (!res.hora) body.end = '';
        await api(`/api/calendar/events/${x.id}`, { method: 'PATCH', body });
      }
      toast('Guardado');
    } catch { /* api ya avisa */ }
    load();
  }

  async function borrarEntrega(x, titulo) {
    try {
      if (x.origen === 'tarea') {
        const r = await api(`/api/items/${x.id}`, { method: 'DELETE' });
        toast(`«${titulo}» en la papelera`, { action: { label: 'Deshacer', onClick: () => api('/api/items/undo', { method: 'POST', body: { token: r.undo } }).then(load) } });
      } else {
        const r = await api(`/api/calendar/events/${x.id}`, { method: 'DELETE' });
        toast(`«${titulo}» en la papelera`, { action: { label: 'Deshacer', onClick: () => api(`/api/trash/brain/${r.trash}/restore`, { method: 'POST' }).then(load) } });
      }
    } catch { /* api ya avisa */ }
    load();
  }

  /* ---------- Horario: clases (eventos que se repiten) ---------- */
  async function renderHorario(content) {
    content.innerHTML = '<span class="skeleton skeleton-card"></span>';
    let clases = [], rut = [];
    try {
      [{ clases }, { rutinas: rut }] = await Promise.all([api('/api/uni/horario', { quiet: true }), api('/api/uni/horario/rutinas', { quiet: true })]);
    } catch { showState(content, loadFailed('No se pudo cargar el horario', true), () => renderHorario(content)); return; }
    if (tab !== 'horario') return;
    clases = clases.filter((c) => !asigFilter || c.asignatura_id === asigFilter);
    const byDay = DIAS.slice(0, 5).map((_, d) => clases.filter((c) => (c.repeat?.freq === 'weekly' ? c.repeat.days.includes(d) : true))
      .sort((a, b) => a.start.slice(11).localeCompare(b.start.slice(11))));
    const extra = clases.some((c) => c.repeat?.freq === 'weekly' && c.repeat.days.some((d) => d > 4));
    content.innerHTML = `${rut.length ? `<div class="panel uni-convert"><div class="panel-body">
        <p class="small">${icon('repeat', 'icon-sm')} Tu horario está ahora en una rutina: ${rut.map((r) => `<b>${esc(r.rutina ? `${r.rutina} › ` : '')}${esc(r.titulo)}</b> (${esc(r.hora)}, ${r.duracion || 60} min)`).join(', ')}.
          Pásalo a clases del calendario para que salga con su asignatura en el calendario, Hoy y la Waybar (el bloque va a la papelera; se puede deshacer).</p>
        <div class="row">${rut.map((r) => `<button type="button" class="btn btn-tinted btn-sm" data-convert="${r.id}">${icon('calendar-clock', 'icon-sm')}Convertir «${esc(r.titulo)}» en clases</button>`).join('')}</div></div></div>` : ''}
      <div class="row uni-toolbar"><button type="button" class="btn btn-tinted btn-sm" data-new-clase>${icon('plus', 'icon-sm')}Clase</button>
        <span class="tiny muted">Cada clase es un evento del calendario que se repite hasta el fin del cuatrimestre.</span></div>
      ${clases.length ? `<div class="uni-week${extra ? ' has-weekend' : ''}" role="table" aria-label="Horario semanal">${(extra ? DIAS : DIAS.slice(0, 5)).map((dn, d) => {
        const list = d < 5 ? byDay[d] : clases.filter((c) => c.repeat?.days?.includes(d));
        return `<div class="uni-day" role="row"><h3 class="uni-day-name" role="columnheader">${['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'][d]}</h3>
          ${list.map((c) => `<button type="button" class="uni-class" role="cell" data-clase="${c.id}" style="--subj:${c.color ? Ctx.color(c.color) : 'var(--tile-universidad)'}">
            <span class="tabular tiny">${c.start.slice(11, 16)}–${(c.end || '').slice(11, 16)}</span>
            <span class="uni-class-name">${esc(c.asignatura || c.title)}</span>${c.location ? `<span class="tiny muted">${esc(c.location)}</span>` : ''}</button>`).join('') || '<span class="tiny muted">—</span>'}</div>`;
      }).join('')}</div>` : emptyState({ iconName: 'calendar-clock', title: 'Sin clases', text: 'Añade tus clases (o convierte la rutina) y saldrán en el calendario, Hoy, Rutinas y la Waybar.', compact: true })}`;
    content.querySelector('[data-new-clase]').addEventListener('click', () => claseDialog());
    content.querySelectorAll('[data-convert]').forEach((b) => b.addEventListener('click', async () => {
      const r = await api(`/api/uni/clases/desde-rutina/${b.dataset.convert}`, { method: 'POST' });
      toast('Ahora es una clase del calendario', { action: { label: 'Deshacer', onClick: async () => {
        await api(`/api/calendar/events/${r.event_id}`, { method: 'DELETE' });
        await api('/api/items/undo', { method: 'POST', body: { token: r.undo } });
        load();
      } } });
      Items.load?.().catch(() => {});
      renderHorario(content);
    }));
    content.querySelectorAll('[data-clase]').forEach((b) => b.addEventListener('click', () => claseDialog(clases.find((c) => c.id === Number(b.dataset.clase)))));
  }

  async function claseDialog(c = null) {
    const list = activas();
    const days = c?.repeat?.freq === 'weekly' ? c.repeat.days : c ? [0, 1, 2, 3, 4, 5, 6] : [0];
    const res = await formDialog(c ? 'Clase' : 'Nueva clase', `
      <label class="field"><span class="field-label">Asignatura</span><select name="asig" class="select"><option value="">— Sin asignatura —</option>${list.map((a) => `<option value="${a.id}" ${(c ? c.asignatura_id === a.id : a.id === asigFilter) ? 'selected' : ''}>${esc(a.codigo)} · ${esc(a.nombre)}</option>`).join('')}</select></label>
      ${c ? `<label class="field"><span class="field-label">Título</span><input name="titulo" class="input" value="${esc(c.title)}"></label>` : ''}
      ${dayPicker({ days, legend: 'Días' })}
      <div class="row"><label class="field grow"><span class="field-label">Empieza</span><input name="inicio" type="time" class="input" required value="${c ? c.start.slice(11, 16) : '08:30'}"></label>
        <label class="field grow"><span class="field-label">Termina</span><input name="fin" type="time" class="input" required value="${c ? (c.end || '').slice(11, 16) : '10:30'}"></label></div>
      <label class="field"><span class="field-label">Aula</span><input name="aula" class="input" maxlength="120" value="${esc(c?.location || '')}"></label>
      <div class="row"><label class="field grow"><span class="field-label">Desde</span><input name="desde" type="date" class="input" value="${c ? c.start.slice(0, 10) : ''}"></label>
        <label class="field grow"><span class="field-label">Hasta (fin del cuatrimestre)</span><input name="hasta" type="date" class="input" value="${c?.repeat_until || ''}"></label></div>`,
    c ? 'Guardar' : 'Crear', c ? { danger: 'Borrar la clase' } : {});
    if (res === 'danger') {
      const r = await api(`/api/calendar/events/${c.id}`, { method: 'DELETE' });
      toast('Clase en la papelera', { action: { label: 'Deshacer', onClick: () => api(`/api/trash/brain/${r.trash}/restore`, { method: 'POST' }).then(load) } });
      return load();
    }
    if (!res) return;
    const dlgDays = res.__days;
    if (!dlgDays.length) { toast('Elige al menos un día', { type: 'info' }); return; }
    if (c) {
      await api(`/api/calendar/events/${c.id}`, { method: 'PATCH', body: {
        title: res.titulo, start: `${res.desde || c.start.slice(0, 10)}T${res.inicio}`, end: `${res.desde || c.start.slice(0, 10)}T${res.fin}`, location: res.aula,
        repeat: dlgDays.length === 7 ? { freq: 'daily' } : { freq: 'weekly', days: dlgDays }, repeat_until: res.hasta || '',
        asignatura_id: Number(res.asig) || 0, ...(Number(res.asig) ? {} : { contexto: 'universidad' }) } });
    } else {
      await api('/api/uni/clases', { method: 'POST', body: { asignatura_id: Number(res.asig) || null, dias: dlgDays, inicio: res.inicio, fin: res.fin, aula: res.aula || null, desde: res.desde || null, hasta: res.hasta || null } });
    }
    load();
  }

  /* ---------- Tareas (la lista común, fija en Universidad) ---------- */
  // Lista, cuadrícula (la «vista de la R» de Tareas, rejilla.js) o, en una asignatura, esquema: secciones (temas,
  // bloques…) con tareas y subtareas (esquema.js). R alterna lista ↔ cuadrícula.
  const TVISTA = 'universidad.tareas-vista';
  let esqView = null, esqAsig = 0;
  const rejilla = Rejilla.crear({
    host: () => $('uniItemList'), activa: () => $('uniTareas').classList.contains('is-matrix') && !$('uniItemList').hidden,
    clave: 'tareas-sizes', listas: '.il-list', tarjetas: '.il-list > .il-item', existe: (id) => !!Items.get(Number(id)),
    ambito: () => `a${asigFilter || 0}`,
  });
  rejilla.init();
  rejilla.boton($('uniRecolocar'));
  const tvista = () => { const v = Prefs.get(TVISTA, 'lista'); return v === 'esquema' && !asigFilter ? 'lista' : ['lista', 'cuadricula', 'esquema'].includes(v) ? v : 'lista'; };
  function pintarTVista() {
    const v = tvista(), esquema = v === 'esquema';
    document.querySelector('[data-uni-tvista="esquema"]').hidden = !asigFilter;
    document.querySelectorAll('[data-uni-tvista]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.uniTvista === v)));
    $('uniTareas').classList.toggle('is-matrix', v === 'cuadricula');
    $('uniItemList').hidden = esquema;
    $('uniCapture').hidden = esquema;
    $('uniEsquema').hidden = !esquema;
    if (esquema && (!esqView || esqAsig !== asigFilter)) {
      esqView?.destruir();
      esqAsig = asigFilter;
      esqView = Esquema.mount($('uniEsquema'), { asignatura_id: asigFilter });
    } else if (!esquema && esqView) { esqView.destruir(); esqView = null; esqAsig = 0; }
    rejilla.layout();
    return esquema;
  }
  function setTVista(v) { Prefs.set(TVISTA, v); renderTareas(); }
  $('uniTVista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-uni-tvista]');
    if (b) setTVista(b.dataset.uniTvista);
  });
  // R: Lista → Cuadrícula → Esquema en rueda (Mayús + R, al revés); sin cuadrícula en el móvil y sin esquema fuera de una asignatura
  const modosT = () => ['lista', 'cuadricula', 'esquema'].filter((m) => (m !== 'cuadricula' || Rejilla.ancho()) && (m !== 'esquema' || asigFilter));
  Rejilla.teclaR((dir) => {
    const v = Rejilla.rueda(modosT(), tvista(), dir);
    setTVista(v);
    toast(`Vista: ${{ lista: 'Lista', cuadricula: 'Cuadrícula', esquema: 'Esquema' }[v]}`, { type: 'info', duration: 1200 });
  }, { cuando: () => tab === 'tareas', movil: true });
  function renderTareas() {
    if (pintarTVista()) return;
    const where = $('uniCaptureWhere');
    where.innerHTML = `<option value="universidad">Universidad (sin asignatura)</option>${activas().map((a) => `<option value="a:${a.id}" ${a.id === asigFilter ? 'selected' : ''}>${esc(a.codigo)}</option>`).join('')}`;
    // En una asignatura: sus tareas e ideas (y las casillas de notas, si las hay); sin rutinas ni próximos eventos
    const grupos = asigFilter ? (g, n) => g === 'inbox' || g === 'ideas' || (g === 'nota' && n > 0) : null;
    const titulos = asigFilter ? { inbox: 'Tareas' } : {}, iconos = asigFilter ? { inbox: 'list-todo' } : {};
    if (!itemView) {
      itemView = ItemList.mount($('uniItemList'), { variant: 'page', grupos, titulos, iconos, filters: { contexto: 'universidad', asignatura: asigFilter || null }, onRender: rejilla.layout, menuItems: rejilla.menuItems, libre: rejilla.libre });
    } else { Object.assign(itemView, { grupos, titulos, iconos }); itemView.setFilters({ asignatura: asigFilter || null }); }
  }
  // «C» (captura): en la pestaña Tareas, su campo; si no, el diálogo ya con la asignatura abierta (o «Universidad»)
  capturaAqui(() => tab === 'tareas' && enfocarCaptura($('uniCaptureText')));
  window.capturaDonde = () => (asigFilter ? `a:${asigFilter}` : 'universidad');
  $('uniCapture').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('uniCaptureText');
    const text = input.value.trim();
    if (!text) return;
    await Items.capture(/^\s*[tireg]\s*:/i.test(text) ? text : `t: ${text}`, 'tarea', Ctx.whereToPatch($('uniCaptureWhere').value));
    input.value = '';
  });

  async function newTask(where, text) {
    await Items.ready();
    const v = await uiPrompt('Nueva tarea', { value: text, confirmLabel: 'Crear' });
    if (!v?.trim()) return;
    await Items.create({ text: v.trim(), type: 'tarea', ...where });
    toast('Tarea creada');
    load();
  }

  /* ---------- Asignaturas: crear y editar ---------- */
  async function openAsigDialog(a = null) {
    let carpetas = [];
    if (V.raiz_ok) carpetas = (await api('/api/uni/carpetas', { quiet: true }).catch(() => ({ carpetas: [] }))).carpetas;
    const res = await formDialog(a ? `Editar ${a.codigo}` : 'Nueva asignatura', `
      <div class="row"><label class="field"><span class="field-label">Sigla</span><input name="codigo" class="input uni-code-input" required maxlength="20" value="${esc(a?.codigo || '')}" placeholder="GABD…"></label>
        <label class="field grow"><span class="field-label">Nombre</span><input name="nombre" class="input" required maxlength="120" value="${esc(a?.nombre || '')}" placeholder="Gestión y Administración de Bases de Datos…"></label></div>
      <label class="field"><span class="field-label">Carpeta (dentro de la raíz)</span>
        <span class="row uni-carpeta-row"><input name="carpeta" class="input grow" list="uniCarpetas" maxlength="1000" value="${esc(a?.carpeta || '')}" placeholder="${V.raiz ? 'Tercero/Bases de datos… o la ruta completa' : 'Primero elige la raíz en Ajustes'}" aria-describedby="uniCarpetaEstado">
          ${V.raiz_ok ? `<button type="button" class="btn btn-sm" data-examinar>${icon('folder-search', 'icon-sm')}Examinar…</button>` : ''}</span>
        <datalist id="uniCarpetas">${carpetas.map((c) => `<option value="${esc(c.ruta)}">${plural(c.temas, 'tema')}</option>`).join('')}</datalist>
        <span class="field-hint uni-carpeta-estado" id="uniCarpetaEstado" aria-live="polite">Relativa a ${esc(V.raiz || 'la carpeta raíz')} (o pega la ruta completa). Solo se lee.</span></label>
      <div class="row"><label class="field grow"><span class="field-label">Profesor</span><input name="profesor" class="input" maxlength="200" value="${esc(a?.profesor || '')}"></label>
        <label class="field grow"><span class="field-label">Aula</span><input name="aula" class="input" maxlength="120" value="${esc(a?.aula || '')}"></label></div>
      <div class="row"><label class="field grow"><span class="field-label">Alias para @menciones</span><input name="alias" class="input" maxlength="300" value="${esc((a?.alias || []).join(', '))}" placeholder="bd, bases…"></label>
        <label class="field"><span class="field-label">Cuatrimestre</span><input name="semestre" class="input" maxlength="40" value="${esc(a?.semestre || '')}" placeholder="2026-27 · 1.º…"></label></div>
      <fieldset class="field"><legend class="field-label">Color</legend><div class="uni-colors">${Array.from({ length: 10 }, (_, i) => `<label class="uni-color" style="--c:var(--cat-${i})"><input type="radio" name="color" value="cat-${i}" ${(a?.color || `cat-${V.asignaturas.length % 10}`) === `cat-${i}` ? 'checked' : ''}><span class="sr-only">Color ${i + 1}</span></label>`).join('')}</div></fieldset>
      <label class="field"><span class="field-label">Enlaces (uno por línea: «Moodle https://…»)</span><textarea name="enlaces" class="textarea" rows="2" maxlength="5000">${esc((a?.enlaces || []).map((l) => `${l.titulo} ${l.url}`).join('\n'))}</textarea></label>`, a ? 'Guardar' : 'Crear', {
      onOpen: (dlg) => {
        const input = dlg.querySelector('[name=carpeta]'), out = dlg.querySelector('#uniCarpetaEstado');
        const check = async () => {
          const v = input.value.trim();
          input.setCustomValidity('');
          if (!v) { out.dataset.estado = ''; out.textContent = 'Sin carpeta: los temas se añaden a mano.'; return; }
          let r;
          try { r = await api(`/api/uni/carpeta-estado?ruta=${encodeURIComponent(v)}`, { quiet: true }); } catch { return; }
          if (input.value.trim() !== v) return;
          out.dataset.estado = r.estado;
          out.innerHTML = r.estado === 'vinculada' ? `${icon('folder-check', 'icon-sm')}Existe${r.temas !== null ? ` · ${plural(r.temas, 'tema posible', 'temas posibles')}` : ''}${r.ruta !== v ? ` · se guardará como «${esc(r.ruta)}»` : ''}`
            : r.estado === 'no-disponible' ? `${icon('triangle-alert', 'icon-sm')}${esc(r.mensaje)}`
              : `${icon('folder-x', 'icon-sm')}${esc(r.mensaje || 'No existe dentro de la raíz')}`;
          if (r.estado === 'invalida') input.setCustomValidity(r.mensaje || 'Carpeta no válida');
        };
        input.addEventListener('input', () => { clearTimeout(check.t); check.t = setTimeout(check, 300); });
        dlg.querySelector('[data-examinar]')?.addEventListener('click', () => UniTemas.openExplorar({ carpeta: true, inicio: input.value.trim() || '',
          onPick: (r) => { input.value = r; check(); input.focus(); } }));
        if (input.value.trim()) check();
      },
    });
    if (!res) return;
    const enlaces = res.enlaces.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(.*?)\s*(https?:\/\/\S+)$/i);
      return m ? { titulo: m[1] || 'Enlace', url: m[2] } : null;
    }).filter(Boolean);
    const body = { codigo: res.codigo.trim(), nombre: res.nombre.trim(), carpeta: res.carpeta.trim(), profesor: res.profesor, aula: res.aula,
      alias: res.alias.split(',').map((x) => x.trim()).filter(Boolean), semestre: res.semestre, color: res.color, enlaces };
    let id = a?.id, revisar = false;
    try {
      if (a) await api(`/api/uni/asignaturas/${a.id}`, { method: 'PATCH', body });
      else id = (await api('/api/uni/asignaturas', { method: 'POST', body })).id;
      // carpeta nueva o cambiada: se ponen al día los archivos y se proponen sus temas para confirmarlos
      if (body.carpeta && body.carpeta !== (a?.carpeta || '')) {
        const s = await api(`/api/uni/asignaturas/${id}/sync`, { method: 'POST', quiet: true }).catch(() => null);
        revisar = !!s?.por_confirmar;
      }
    } catch { return; }
    await Ctx.load(true);
    await load();
    if (revisar) UniTemas.openPropuesta(asig(id));
  }
  $('uniAdd').addEventListener('click', () => openAsigDialog());

  /* Asistente: asignaturas a partir de las subcarpetas de la raíz (solo lectura) */
  async function openWizard() {
    let carpetas = [];
    try { carpetas = (await api('/api/uni/carpetas')).carpetas; } catch { return; }
    const usadas = new Set(V.asignaturas.map((a) => a.carpeta));
    const libres = carpetas.filter((c) => !usadas.has(c.ruta) && c.temas > 0);
    if (!libres.length) { uiAlert('Nada nuevo', 'Todas las carpetas con contenido ya son asignaturas.'); return; }
    const sigla = (n) => n.split(/[\s_-]+/).filter((w) => w.length > 2 || /^[A-Z]/.test(w)).map((w) => w[0]).join('').toUpperCase().slice(0, 6) || n.slice(0, 4).toUpperCase();
    const res = await formDialog('Asignaturas desde las carpetas', `
      <p class="small muted">Marca las carpetas de este cuatrimestre y pon su sigla (la que usarás con @). Cada subcarpeta o PDF suelto será un tema. Nada se toca en el disco.</p>
      <ul class="list uni-wizard">${libres.map((c, i) => `<li class="list-row uni-wiz-row" style="padding-left:${(c.nivel - 1) * 16 + 8}px">
        <input type="checkbox" class="checkbox" name="w${i}" id="uw${i}" ${c.nivel > 1 ? '' : ''}>
        <label for="uw${i}" class="grow ellipsis" title="${esc(c.ruta)}">${icon('folder', 'icon-sm')}${esc(c.ruta)} <span class="tiny muted">${plural(c.temas, 'tema')}</span></label>
        <input class="input input-sm uni-code-input" name="c${i}" maxlength="20" value="${esc(sigla(c.nombre))}" aria-label="Sigla de ${esc(c.ruta)}">
        <input class="input input-sm" name="n${i}" maxlength="120" value="${esc(c.sugerido)}" aria-label="Nombre de ${esc(c.ruta)}"></li>`).join('')}</ul>`, 'Crear las marcadas');
    if (!res) return;
    let n = 0;
    for (let i = 0; i < libres.length; i++) {
      if (!res[`w${i}`]) continue;
      try {
        const r = await api('/api/uni/asignaturas', { method: 'POST', body: { codigo: res[`c${i}`].trim(), nombre: res[`n${i}`].trim(), carpeta: libres[i].ruta } });
        await api(`/api/uni/asignaturas/${r.id}/sync`, { method: 'POST', quiet: true }).catch(() => {});
        n++;
      } catch { /* el aviso ya sale (sigla repetida…) */ }
    }
    await Ctx.load(true);
    await load();
    if (n) { toast(`${n} asignaturas creadas: confirma sus temas con «Revisar y confirmar» en cada una`); openPropuesta(); }
  }

  /* Propuesta: llevar a Universidad lo que ya hay (se confirma en bloque) */
  async function openPropuesta() {
    const p = await api('/api/uni/propuesta');
    if (!p.items.length && !p.eventos.length) { toast('Nada que mover: ninguna tarea ni evento coincide con tus asignaturas', { type: 'info' }); return; }
    const opts = (sel) => activas().map((a) => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.codigo)}</option>`).join('');
    const res = await formDialog('Pasar a Universidad', `
      <p class="small muted">Estas tareas y eventos parecen de tus asignaturas (por su categoría o la sigla del principio). Marca las que quieras mover; se puede deshacer.</p>
      ${p.items.length ? `<h3 class="uni-group-title">Tareas <span class="count">${p.items.length}</span></h3><ul class="list uni-wizard">${p.items.map((x, i) => `<li class="list-row">
        <input type="checkbox" class="checkbox" name="i${i}" id="up${i}" checked><label for="up${i}" class="grow ellipsis">${esc(x.titulo)}${x.fecha ? ` <span class="tiny muted">${fmtDay(x.fecha)}</span>` : ''}${x.hecho ? ' <span class="tiny muted">(hecha)</span>' : ''}</label>
        <select class="select input-sm" name="ia${i}" aria-label="Asignatura">${opts(x.asignatura.id)}</select>
        <select class="select input-sm" name="it${i}" aria-label="Tipo"><option value="">Tarea</option><option value="entrega" ${x.uni_tipo === 'entrega' ? 'selected' : ''}>Entrega</option><option value="examen" ${x.uni_tipo === 'examen' ? 'selected' : ''}>Examen</option></select></li>`).join('')}</ul>` : ''}
      ${p.eventos.length ? `<h3 class="uni-group-title">Eventos <span class="count">${p.eventos.length}</span></h3><ul class="list uni-wizard">${p.eventos.map((x, i) => `<li class="list-row">
        <input type="checkbox" class="checkbox" name="e${i}" id="upe${i}" checked><label for="upe${i}" class="grow ellipsis">${esc(x.titulo)} <span class="tiny muted">${fmtDay(x.fecha)}</span></label>
        <select class="select input-sm" name="ea${i}" aria-label="Asignatura">${opts(x.asignatura.id)}</select></li>`).join('')}</ul>` : ''}`, 'Mover las marcadas');
    if (!res) return;
    const body = {
      items: p.items.map((x, i) => (res[`i${i}`] ? { id: x.id, asignatura_id: Number(res[`ia${i}`]), uni_tipo: res[`it${i}`] || null } : null)).filter(Boolean),
      eventos: p.eventos.map((x, i) => (res[`e${i}`] ? { id: x.id, asignatura_id: Number(res[`ea${i}`]) } : null)).filter(Boolean),
    };
    const r = await api('/api/uni/propuesta/aplicar', { method: 'POST', body });
    toast(`${plural(r.items, 'tarea')} y ${plural(r.eventos, 'evento')} pasan a Universidad`, { action: { label: 'Deshacer', onClick: () => api('/api/uni/propuesta/deshacer', { method: 'POST' }).then(() => { Items.load?.(); load(); }) } });
    Items.load?.().catch(() => {});
    load();
  }

  /* Ajustes: carpeta raíz, raíz de proyectos y contexto de la Waybar */
  async function openSettings() {
    const a = await api('/api/contextos/ajustes');
    const res = await formDialog('Ajustes de Universidad', `
      <label class="field"><span class="field-label">Carpeta raíz de la universidad</span><input name="uni_raiz" class="input" maxlength="1000" value="${esc(a.uni_raiz)}" placeholder="/run/media/jose/474DE33309C01BF8/Uja…">
        <span class="field-hint">Ruta en este equipo (el servidor del panel). Solo se lee; si el disco no está montado no se marca nada.</span></label>
      <label class="field"><span class="field-label">Carpeta raíz de los proyectos</span><input name="proyectos_raiz" class="input" maxlength="1000" value="${esc(a.proyectos_raiz)}"></label>
      <label class="field"><span class="field-label">Prompt para la IA («Copiar prompt» en cada tema)</span><textarea name="uni_prompt" class="textarea" rows="5" maxlength="5000">${esc(a.uni_prompt)}</textarea>
        <span class="field-hint">{asignatura} y {tema} se cambian por los suyos. Vacío = el de siempre.</span></label>
      <label class="field"><span class="field-label">Contexto de la Waybar</span><select name="waybar_contexto" class="select">${[['activo', 'El activo en el panel'], ['todo', 'Todo'], ['puntual', 'Puntual'], ['universidad', 'Universidad'], ['proyectos', 'Proyectos']].map(([v, l]) => `<option value="${v}" ${a.waybar_contexto === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="tiny muted">Para abrir carpetas desde el navegador, instala el abridor en el portátil: <code>scripts/desktop/abrir/instalar.sh</code>.</p>`, 'Guardar');
    if (!res) return;
    try { await api('/api/contextos/ajustes', { method: 'PUT', body: res }); } catch { return; }
    toast('Ajustes guardados');
    load();
  }

  $('uniMenu').addEventListener('click', (e) => openMenu(e.currentTarget, [
    { label: 'Asignaturas desde las carpetas', icon: 'folder-tree', onClick: openWizard },
    { label: 'Pasar tareas y eventos a Universidad', icon: 'move', onClick: openPropuesta },
    { label: 'Archivadas', icon: 'archive', onClick: showArchived },
    { label: 'Ajustes (carpeta raíz, prompt, Waybar)', icon: 'settings', onClick: openSettings },
  ]));

  function showArchived() {
    const arch = V.asignaturas.filter((a) => a.archivada);
    formDialog('Asignaturas archivadas', arch.length ? `<ul class="list">${arch.map((a) => `<li class="list-row"><span class="ctx-dot" style="background:${color(a)}"></span><span class="grow">${esc(a.codigo)} · ${esc(a.nombre)}</span>
      <button type="button" class="btn btn-sm" data-unarchive="${a.id}">Recuperar</button></li>`).join('')}</ul>` : '<p class="small muted">Ninguna.</p>', null, {
      onOpen: (dlg) => dlg.querySelectorAll('[data-unarchive]').forEach((b) => b.addEventListener('click', async () => {
        await api(`/api/uni/asignaturas/${b.dataset.unarchive}`, { method: 'PATCH', body: { archivada: false } });
        closeModal(dlg);
        load();
      })),
    });
  }

  /* ---------- Estado de la carpeta de una asignatura ---------- */
  function carpetaBadge(a) {
    if (!a.carpeta) return '';
    const E = {
      vinculada: ['folder-check', 'Carpeta vinculada', ''],
      rota: ['folder-x', 'Carpeta no encontrada', ' is-broken'],
      'no-disponible': ['folder', 'Disco no disponible', ' is-off'],
    }[a.carpeta_estado] || ['folder', '', ''];
    return `<span class="uni-folder${E[2]}" title="${esc(a.carpeta)}${a.carpeta_estado === 'no-disponible' ? ' (la raíz no está montada ahora)' : ''}">${icon(E[0], 'icon-sm')}${E[1]}</span>`;
  }

  /* ---------- Diálogo de formulario genérico: resuelve con los campos o null ---------- */
  // size: clase de ds.css ('modal-sm' por defecto, '' = mediano, 'modal-lg'); collect(form): resultado propio
  // (false = no cerrar, p. ej. tras reportValidity)
  function formDialog(title, body, okLabel, { danger, onOpen, size = 'modal-sm', collect } = {}) {
    return new Promise((resolve) => {
      const dlg = crearModalFormulario(title, body, {
        clase: `${size} uni-dialog`, guardar: okLabel || '',
        accionesHtml: danger ? `<button type="button" class="btn btn-danger" data-danger>${esc(danger)}</button>` : '',
      });
      let result = null;
      const f = dlg.querySelector('form');
      f.autocomplete = 'off';
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!f.reportValidity()) return;
        if (collect) {
          const own = collect(f);
          if (own === false) return;
          result = own;
          closeModal(dlg);
          return;
        }
        const out = {};
        [...f.elements].forEach((el) => {
          if (!el.name) return;
          if (el.type === 'checkbox' && el.name === 'tema') { (out.tema ||= []).push(...(el.checked ? [Number(el.value)] : [])); return; }
          if (el.type === 'checkbox') { out[el.name] = el.checked; return; }
          if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; return; }
          out[el.name] = el.value;
        });
        if (f.querySelector('[data-day]')) out.__days = [...f.querySelectorAll('[data-day]')].filter((c) => c.checked).map((c) => Number(c.dataset.day));
        out.tema ||= [];
        result = out;
        closeModal(dlg);
      });
      dlg.querySelector('[data-danger]')?.addEventListener('click', () => { result = 'danger'; closeModal(dlg); });
      openModal(dlg, { focus: 'input:not([type=hidden]), select, [data-close]', onClose: () => { dlg.remove(); resolve(result); } });
      onOpen?.(dlg);
    });
  }

  /* ---------- Arranque ---------- */
  // Lo que comparten uni-temas.js, uni-ejercicios.js y pdf-visor.js (se cargan después y lo usan al vuelo)
  window.Uni = {
    get V() { return V; }, get asigFilter() { return asigFilter; }, get q() { return q; }, get A() { return A; },
    load, asig, activas, color, formDialog, openAsig,
  };

  {
    const p = new URLSearchParams(location.search).get('pestana');
    if (p && tabs().some(([k]) => k === p)) tab = p;
    else Prefs.ready?.then(() => { const t = storedTab(); if (t !== tab) setTab(t); }).catch(() => {});
  }
  document.addEventListener('prefs:changed', () => { if (temasTab()) render(); });
  Ctx.load().catch(() => {});
  load();
})();

/* Tiempo automático: escribir dentro de una asignatura (su cuaderno, ejercicios) cuenta como estudio suyo */
document.addEventListener('input', (e) => {
  const id = Number(new URLSearchParams(location.search).get('asignatura'));
  if (id && e.target.closest?.('textarea, [contenteditable="true"], .cuaderno')) window.TiempoAuto?.toque('uni', { asignatura_id: id });
}, { passive: true, capture: true });
