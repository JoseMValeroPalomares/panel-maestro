/* ==========================================================================
   rutas.js — hojas de ruta de los canales de YouTube (window.Rutas). Servidor: app/rutas.py; guía: docs/hojas-de-ruta.md

   Datos, importación en segundo plano y la ventana donde se revisa la hoja (ramas, orden y dependencias). La usan el Baúl
   (el botón de cada canal) y el tablero (static/js/rutas-lienzo.js pinta sus nodos con los mismos datos).

     Rutas.boton(recursoId)                    → HTML del botón de un canal, con su progreso
     Rutas.abrirCanal(recursoId, titulo)       → importa (o busca vídeos nuevos) y abre la ventana
     Rutas.revisar(rutaId, { alDibujar })      → la ventana de una hoja que ya existe, desde su tablero
     Rutas.hoja(rutaId) / Rutas.cargar(rutaId) → la hoja en memoria / volver a leerla
     Rutas.marcar(rutaId, video, estado)       → visto | quiero | pendiente (lo mismo que en el Baúl)
   Avisa con el evento `ruta:changed` ({ id }) cuando cambia una hoja y `rutas:lista` cuando cambia el resumen.
   ========================================================================== */
(function () {
  'use strict';
  const RECIENTE_S = 120;   // recién sincronizada: abrirla otra vez no vuelve a preguntar a YouTube
  const ESTADOS = { visto: ['Visto', 'check'], quiero: ['Quiero verlo', 'bookmark-check'], pendiente: ['Pendiente', 'circle'] };
  const PASOS = { cola: 0, leyendo: 0, ordenando: 1, miniaturas: 2, sugeridos: 2, listo: 3 };
  const $ = (s, root = document) => root.querySelector(s);
  const esc = (t) => escapeHtml(t ?? '');
  const avisa = (tipo, detail) => document.dispatchEvent(new CustomEvent(tipo, { detail }));

  /* ---------- Datos ---------- */
  const hojas = new Map();      // id de hoja → hoja completa
  const resumen = new Map();    // recurso del Baúl → { id, total, vistos, board_id }
  const trabajos = new Map();   // recurso del Baúl → importación en marcha

  function guardar(h) {
    hojas.set(h.id, h);
    if (h.resource_id) { resumen.set(h.resource_id, { id: h.id, total: h.total, vistos: h.vistos, board_id: h.board_id }); pintarBoton(h.resource_id); }
    avisa('ruta:changed', { id: h.id });
    if (vista.id === h.id) pintar();
    return h;
  }
  const cargar = async (id) => guardar(await api(`/api/rutas/${id}`, { quiet: true }));

  async function cargarLista() {
    let r;
    try { r = await api('/api/rutas', { quiet: true }); } catch { return; }
    resumen.clear();
    r.rutas.forEach((x) => { if (x.resource_id) resumen.set(x.resource_id, x); });
    r.trabajos.forEach((t) => { if (!trabajos.has(t.resource_id)) seguir(t); });
    avisa('rutas:lista');
    document.querySelectorAll('[data-ruta-canal]').forEach((b) => pintarBoton(Number(b.dataset.rutaCanal)));
  }

  async function marcar(id, video, estado) {
    const h = hojas.get(id);
    const v = h?.videos.find((x) => x.id === video);
    const antes = v?.estado;
    if (v) { v.estado = estado; recontar(h); guardar(h); }  // al instante; si falla, vuelve
    try {
      if (v?.tipo === 'paso') await api(`/api/rutas/${id}/videos/${encodeURIComponent(video)}`, { method: 'PATCH', body: { estado } });
      else await api(`/api/resources/youtube/${video}/estado`, { method: 'PUT', body: { estado, ruta_id: id } });
    } catch (e) {
      if (v) { v.estado = antes; recontar(h); guardar(h); }
      throw e;
    }
  }
  // Lo mismo que hace el servidor (_hoja): vistos y siguiente de cada rama
  function recontar(h) {
    const visto = (id) => h.videos.find((v) => v.id === id)?.estado === 'visto';
    h.vistos = h.videos.filter((v) => v.estado === 'visto').length;
    h.ramas.forEach((r) => {
      const suyos = h.videos.filter((v) => v.rama_id === r.id);
      const sig = r.id ? suyos.find((v) => v.estado !== 'visto') : null;
      r.vistos = suyos.filter((v) => v.estado === 'visto').length;
      r.siguiente = sig?.id || null;
      r.siguiente_necesita = sig ? h.deps.filter((d) => d.video === sig.id && !visto(d.necesita)).map((d) => d.necesita) : [];
    });
  }

  /* ---------- Botón de cada canal del Baúl ---------- */
  function boton(rid) {
    const t = trabajos.get(rid), r = resumen.get(rid);
    const texto = t ? 'Preparando…' : r ? `${r.vistos} de ${r.total}` : 'Hoja de ruta';
    const nombre = t ? 'Preparando la hoja de ruta: ver cómo va' : r ? `Hoja de ruta: ${r.vistos} de ${r.total} vistos. Abrirla y buscar vídeos nuevos` : 'Crear la hoja de ruta de este canal';
    const lienzo = r?.board_id && !t ? `<a class="btn btn-ghost btn-icon btn-sm ruta-lienzo" href="/ruta/${r.id}" aria-label="Abrir su lienzo a pantalla completa" title="Abrir su lienzo a pantalla completa">${icon('maximize-2', 'icon-sm')}</a>` : '';
    return `<span class="ruta-btns" data-ruta-canal="${rid}"><button type="button" class="btn btn-sm ruta-btn ${r && !t ? 'btn-tinted' : 'btn-ghost'}${t ? ' is-busy' : ''}" data-act="ruta" aria-label="${nombre}" title="${nombre}">${icon('route', 'icon-sm')}<span class="ruta-btn-n tabular">${texto}</span></button>${lienzo}</span>`;
  }
  function pintarBoton(rid) {
    document.querySelectorAll(`[data-ruta-canal="${rid}"]`).forEach((b) => {
      const foco = b.contains(document.activeElement) ? (document.activeElement.matches('.ruta-lienzo') ? '.ruta-lienzo' : '.ruta-btn') : null;
      const cifra = $('.ruta-btn-n', b)?.textContent;
      const caja = document.createElement('div');
      caja.innerHTML = boton(rid);
      const n = caja.firstElementChild;
      b.replaceWith(n);
      if (foco) ($(foco, n) || $('.ruta-btn', n))?.focus();
      const el = $('.ruta-btn-n', n), nueva = el.textContent;
      if (window.Mov && cifra && cifra !== nueva && /^\d/.test(cifra) && /^\d/.test(nueva)) { el.textContent = cifra; Mov.roll(el, nueva); }
    });
  }

  /* ---------- Importación en segundo plano ---------- */
  async function importar(rid) {
    return seguir(await api(`/api/resources/${rid}/ruta`, { method: 'POST' }));
  }
  // Pregunta cómo va hasta que acaba. Una sola vez por canal aunque se pulse varias
  function seguir(t) {
    const rid = t.resource_id, ya = trabajos.get(rid);
    if (ya?.id === t.id) return ya;
    const estado = { ...t };
    trabajos.set(rid, estado);
    pintarBoton(rid);
    const tick = async () => {
      let cargada = estado.ruta_id;
      try { Object.assign(estado, await api(`/api/rutas/trabajos/${t.id}`, { quiet: true })); } catch (e) {
        if (e.status !== 404) { setTimeout(tick, 2500); return; }  // sin conexión con el panel: se sigue intentando
        Object.assign(estado, { estado: 'error', error: 'El panel se reinició a mitad. Vuelve a pulsar: no se ha perdido nada.' });
      }
      const fin = ['listo', 'error', 'cancelado'].includes(estado.estado);
      if (fin) trabajos.delete(rid);
      if (estado.ruta_id && (fin || !cargada)) { try { await cargar(estado.ruta_id); } catch { /* la lista lo dirá */ } }
      pintarBoton(rid);
      const aqui = dlg?.open && vista.recurso === rid;
      if (aqui) { vista.trabajo = estado; if (estado.ruta_id) vista.id = estado.ruta_id; pintar(); }
      if (!fin) { setTimeout(tick, 600); return; }
      if (estado.estado === 'listo') { avisa('rutas:listo', { id: estado.ruta_id, nuevos: estado.nuevos }); }
      if (aqui) return;
      if (estado.estado === 'error') toast(`«${estado.titulo}»: ${estado.error}`, { type: 'error', duration: 8000 });
      if (estado.estado === 'listo') {
        toast(estado.primera ? `Hoja de ruta de «${estado.titulo}» lista` : estado.nuevos ? `«${estado.titulo}»: ${plural(estado.nuevos, 'vídeo nuevo', 'vídeos nuevos')}` : `«${estado.titulo}»: sin vídeos nuevos`,
          { action: { label: 'Abrir', onClick: () => abrirCanal(rid, estado.titulo, { sinBuscar: true }) } });
      }
    };
    setTimeout(tick, 350);
    return estado;
  }

  /* ---------- Ventana ---------- */
  const vista = { id: null, recurso: null, titulo: '', trabajo: null, buscar: '', abiertas: new Set(), alDibujar: null, tocada: false };
  let dlg = null;

  function montar() {
    if (dlg) return;
    dlg = document.createElement('dialog');
    dlg.className = 'modal modal-lg ruta-modal';
    dlg.setAttribute('aria-labelledby', 'rutaTitulo');
    dlg.innerHTML = `
      <div class="modal-header"><div><div class="ruta-titulo-fila"><h2 id="rutaTitulo"></h2>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-r="titulo" aria-label="Cambiar el título de la hoja" title="Cambiar el título" hidden>${icon('pencil', 'icon-sm')}</button></div>
          <p class="modal-sub" id="rutaSub"></p></div>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body ruta-body" id="rutaBody" tabindex="-1"></div>
      <div class="modal-footer"><button type="button" class="btn btn-ghost" data-r="nueva-rama" hidden>${icon('plus', 'icon-sm')}Rama</button>
        <button type="button" class="btn btn-ghost btn-icon" data-r="mas" aria-label="Más opciones de la hoja" aria-haspopup="menu" hidden>${icon('ellipsis')}</button>
        <span class="spacer"></span>
        <button type="button" class="btn" data-r="cancelar" hidden>Cancelar</button>
        <button type="button" class="btn" data-close data-r="fondo" hidden>Seguir en segundo plano</button>
        <button type="button" class="btn btn-primary" data-r="dibujar" hidden></button></div>`;
    document.body.appendChild(dlg);
    wireAllDialogs();
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('submit', (e) => { const f = e.target.closest('.ruta-anadir'); if (f) { e.preventDefault(); anadir(f); } });
    dlg.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && e.target.classList?.contains('ruta-anadir-t')) { e.preventDefault(); anadir(e.target.form); }
    });
    dlg.addEventListener('input', (e) => { if (e.target.id === 'rutaBuscar') { vista.buscar = e.target.value.trim(); pintarRamas(); } });
  }

  async function abrirCanal(rid, titulo, { sinBuscar = false } = {}) {
    montar();
    const r = resumen.get(rid);
    Object.assign(vista, { id: r?.id || null, recurso: rid, titulo, trabajo: trabajos.get(rid) || null, buscar: '', abiertas: new Set(), alDibujar: null, tocada: false });
    $('#rutaBody').innerHTML = '';
    pintar();
    openModal(dlg, { focus: '#rutaBody' });
    if (r) {
      try { await cargar(r.id); } catch (e) { if (e.status === 404) vista.id = null; }
      const h = hojas.get(vista.id);
      if (sinBuscar || (h && Date.now() / 1000 - h.synced_at < RECIENTE_S)) return;
    }
    if (vista.trabajo) return;
    await buscarNuevos();
  }
  async function buscarNuevos() {
    try { vista.trabajo = await importar(vista.recurso); } catch (e) {
      vista.trabajo = { estado: 'error', error: e.message };
    }
    pintar();
  }
  async function revisar(id, { alDibujar } = {}) {
    montar();
    let h = hojas.get(id);
    try { h = await cargar(id); } catch (e) { if (!h) { toast(e.status === 404 ? 'Esa hoja de ruta ya no existe' : 'No se pudo abrir la hoja de ruta', { type: 'error' }); return; } }
    Object.assign(vista, { id, recurso: h.resource_id, titulo: h.titulo, trabajo: trabajos.get(h.resource_id) || null, buscar: '', abiertas: new Set(), alDibujar, tocada: false });
    $('#rutaBody').innerHTML = '';
    pintar();
    openModal(dlg, { focus: '#rutaBody', onClose: async () => { if (vista.tocada && vista.alDibujar) await dibujar(); } });
  }

  function pintar() {
    if (!dlg) return;
    const h = hojas.get(vista.id), t = vista.trabajo, cuerpo = $('#rutaBody');
    const enMarcha = t && PASOS[t.estado] < 3;
    $('#rutaTitulo').textContent = h?.titulo || vista.titulo || 'Hoja de ruta';
    $('[data-r="titulo"]', dlg).hidden = !h;
    Mov.roll($('#rutaSub'), h ? `${h.vistos} de ${h.total} ${h.a_mano ? 'hechos' : 'vistos'}` : 'Hoja de ruta del canal');
    dlg.classList.toggle('is-hoja', !!h);
    const b = (n) => $(`[data-r="${n}"]`, dlg);
    b('nueva-rama').hidden = b('mas').hidden = b('dibujar').hidden = !h;
    b('fondo').hidden = !!h || !enMarcha;
    b('cancelar').hidden = !enMarcha || !!h;
    b('dibujar').innerHTML = vista.alDibujar ? 'Listo' : `${icon('layout-dashboard', 'icon-sm')}${h?.board_id ? 'Ver en el lienzo' : 'Dibujar en el lienzo'}`;
    if (!h) { pintarEspera(cuerpo, t, enMarcha); return; }
    if (!$('.ruta-ramas', cuerpo)) {
      cuerpo.innerHTML = `<div class="ruta-aviso" id="rutaAviso" role="status"></div>
        <div class="ruta-top"><label class="search" for="rutaBuscar">${icon('search')}<span class="sr-only">Buscar un vídeo</span>
          <input id="rutaBuscar" name="buscar" class="input" type="search" placeholder="Buscar un vídeo…" autocomplete="off"></label></div>
        <div class="ruta-ramas"></div>`;
      const primera = h.ramas.find((r) => r.id && r.vistos < r.total) || h.ramas[0];
      if (primera) vista.abiertas.add(primera.id);
      pintarAviso(h, t);
      pintarRamas();
      Mov.stagger(cuerpo.querySelectorAll('.ruta-rama'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { each: 24, duration: 320, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      return;
    }
    pintarAviso(h, t);
    pintarRamas();
  }

  // Primera importación: qué se está haciendo, sin bloquear nada
  function pintarEspera(cuerpo, t, enMarcha) {
    if (t && !enMarcha) {
      const cancelado = t.estado === 'cancelado';
      showState(cuerpo, cancelado ? { title: 'Importación cancelada', text: 'No se ha guardado nada.' }
        : { kind: 'error', title: 'No se pudo leer el canal', text: t.error || 'Vuelve a intentarlo.' }, buscarNuevos);
      return;
    }
    if (!$('.ruta-espera', cuerpo)) {
      cuerpo.innerHTML = `<div class="ruta-espera">
        <ol class="ruta-pasos">${['Leer los vídeos y las listas del canal', 'Ordenarlos en ramas', 'Miniaturas, fechas y lo que sugiere el autor'].map((x) => `<li><span class="ruta-paso-m" aria-hidden="true"></span><span>${x}</span></li>`).join('')}</ol>
        <div class="meter ruta-meter" role="progressbar" aria-label="Progreso de la importación" aria-valuemin="0" aria-valuemax="100"><span></span></div>
        <p class="muted small" data-texto role="status"></p>
        <p class="muted small">Puedes cerrar esta ventana: te avisaré cuando esté lista.</p></div>`;
    }
    const paso = PASOS[t?.estado] ?? 0;
    cuerpo.querySelectorAll('.ruta-pasos li').forEach((li, i) => {
      const hecho = i < paso;
      if (hecho && !li.classList.contains('is-done')) $('.ruta-paso-m', li).innerHTML = Mov.tick();
      li.classList.toggle('is-done', hecho);
      li.classList.toggle('is-now', i === paso);
    });
    const dentro = t?.total ? Math.min(1, t.hecho / t.total) : 0.08;
    const pct = Math.round(([0, 0.8, 0.82][paso] ?? 0) * 100 + dentro * [80, 2, 18][paso]);
    const m = $('.ruta-meter', cuerpo);
    m.setAttribute('aria-valuenow', pct);
    m.firstElementChild.style.width = `${pct}%`;
    const txt = $('[data-texto]', cuerpo), nuevo = t?.texto ? `${t.texto}${t.total ? ` · ${t.hecho} de ${t.total}` : ''}` : 'Preparando…';
    if (txt.textContent !== nuevo) txt.textContent = nuevo;
  }

  function pintarAviso(h, t) {
    const el = $('#rutaAviso');
    if (!el) return;
    const enMarcha = t && PASOS[t.estado] < 3;
    let html;
    if (enMarcha) {
      html = `<span class="ruta-aviso-t"><span class="spinner" aria-hidden="true"></span>${t.estado === 'miniaturas' ? `Guardando las miniaturas · ${t.hecho} de ${t.total}` : t.estado === 'sugeridos' ? `Leyendo lo que sugiere el autor · ${t.hecho} de ${t.total}` : `Buscando vídeos nuevos · ${esc(t.texto)}`}</span>`;
    } else if (t?.estado === 'error') {
      html = `<span class="ruta-aviso-t is-error">${icon('triangle-alert', 'icon-sm')}${esc(t.error)} Lo que ves sigue como estaba.</span>`;
    } else if (h.a_mano) {
      html = `<span class="ruta-aviso-t">${icon('hand', 'icon-sm')}Hecha a mano: añade vídeos de YouTube, enlaces o pasos en cada rama (una línea por cada uno).</span>`;
    } else {
      const que = t?.estado === 'listo' && !t.primera ? (t.nuevos ? plural(t.nuevos, 'vídeo nuevo', 'vídeos nuevos') : 'Sin vídeos nuevos') : `Al día ${timeAgo(h.synced_at)}`;
      html = `<span class="ruta-aviso-t">${icon('circle-check', 'icon-sm')}${que}</span>`;
    }
    if (!enMarcha && h.resource_id) html += `<button type="button" class="btn btn-ghost btn-sm" data-r="reintentar">${icon('refresh-cw', 'icon-sm')}Buscar nuevos</button>`;
    (t?.avisos || []).forEach((a) => { html += `<p class="field-hint">${esc(a)}</p>`; });
    if (!h.completa && !enMarcha) html += `<p class="field-hint">Faltan vídeos: sin clave de la API, YouTube solo enseña los más recientes y los de las listas del canal. Con <code>YOUTUBE_API_KEY</code> en el archivo <code>.env</code> entran todos.</p>`;
    if (el._html !== html) { el._html = html; el.innerHTML = html; }
  }

  const normal = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const duracion = (s) => { if (!s) return ''; const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };

  function pintarRamas() {
    const h = hojas.get(vista.id), caja = $('.ruta-ramas', dlg);
    if (!h || !caja || window.Sortable?.dragging) return;
    const q = normal(vista.buscar), porId = new Map(h.videos.map((v) => [v.id, v]));
    // Una hoja a mano sin ramas todavía: «Sin clasificar» siempre a la vista, para poder empezar a añadir
    const ramas = h.a_mano && !h.ramas.some((r) => !r.id) && !h.ramas.some((r) => r.id) ? [{ id: 0, nombre: 'Sin clasificar', total: 0, vistos: 0, color: null }] : h.ramas;
    if (ramas !== h.ramas) vista.abiertas.add(0);
    const html = ramas.map((r) => {
      const suyos = h.videos.filter((v) => v.rama_id === r.id && (!q || normal(v.titulo).includes(q)));
      if (q && !suyos.length) return '';
      const abierta = !!q || vista.abiertas.has(r.id);
      return `<section class="ruta-rama" data-rama="${r.id}" style="--rama:${r.color || 'var(--text-3)'}">
        <header class="ruta-rama-h">
          <button type="button" class="ruta-rama-b" data-r="plegar" aria-expanded="${abierta}" aria-controls="rr${r.id}">${icon('chevron-right', 'icon-sm')}<span class="dot" aria-hidden="true"></span>
            <span class="ruta-rama-n">${esc(r.nombre)}</span><span class="ruta-rama-c tabular" data-cuenta="${r.id}">${r.vistos} de ${r.total}</span></button>
          <span class="meter ruta-rama-m" aria-hidden="true"><span style="width:${r.total ? (r.vistos / r.total) * 100 : 0}%"></span></span>
          ${r.id ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-r="menu-rama" aria-label="Opciones de la rama ${esc(r.nombre)}" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>` : ''}
        </header>
        <ol class="ruta-lista" id="rr${r.id}" data-rama="${r.id}" aria-label="${esc(r.nombre)}" ${abierta ? '' : 'hidden'}>${abierta ? suyos.map((v) => fila(v, h, porId, r)).join('') || `<li class="ruta-vacia muted small">${h.a_mano ? 'Aún vacía: escribe abajo un paso o pega la dirección de un vídeo.' : 'Arrastra aquí un vídeo, o muévelo desde su menú.'}</li>` : ''}</ol>
        ${abierta && !q ? `<form class="ruta-anadir" data-anadir="${r.id}"><label class="sr-only" for="ra${r.id}">Añadir a ${esc(r.nombre)}</label>
          <textarea id="ra${r.id}" class="input ruta-anadir-t" rows="1" maxlength="40000" placeholder="Añadir: youtu.be/…, un enlace o un paso escrito (uno por línea)…" autocomplete="off"></textarea>
          <button type="submit" class="btn btn-ghost btn-sm">${icon('plus', 'icon-sm')}Añadir</button></form>` : ''}</section>`;
    }).join('') || '<p class="muted ruta-nada">Ningún vídeo coincide con la búsqueda.</p>';
    const borradores = new Map([...caja.querySelectorAll('.ruta-anadir-t')].map((t) => [t.id, t.value]));
    const enAnadir = document.activeElement?.classList?.contains('ruta-anadir-t') ? document.activeElement.id : null;
    const foco = document.activeElement?.closest?.('[data-video]')?.dataset.video, conQue = document.activeElement?.dataset?.r;
    Mov.keepRoll(caja, '[data-cuenta]', 'data-cuenta', () => Mov.flipList(caja, '.ruta-fila', (el) => el.dataset.video, () => { caja.innerHTML = html; }));
    if (foco && !caja.contains(document.activeElement)) {
      const f = $(`[data-video="${CSS.escape(foco)}"]`, caja);
      (conQue && $(`[data-r="${conQue}"]`, f || caja) || f)?.focus({ preventScroll: true });
    }
    borradores.forEach((v, id) => { const t = document.getElementById(id); if (t) t.value = v; });
    if (enAnadir) document.getElementById(enAnadir)?.focus({ preventScroll: true });
    if (!q) caja.querySelectorAll('.ruta-lista:not([hidden])').forEach(ordenable);
  }
  // Añadir a una rama: Intro añade (Mayús + Intro, otra línea); pegar varias líneas = varias cosas
  async function anadir(form) {
    const t = $('.ruta-anadir-t', form), texto = t.value.trim();
    if (!texto || form.classList.contains('is-loading')) return;
    form.classList.add('is-loading');
    const id = t.id;
    t.value = '';  // antes de repintar (el repintado conserva lo que hubiera escrito)
    try {
      const h = await cambiar('/videos', 'POST', { texto, rama_id: Number(form.dataset.anadir) || 0 });
      if (h.repetidos) toast(`${plural(h.repetidos, 'ya estaba', 'ya estaban')} en la hoja`, { type: 'info' });
      // Los vídeos nuevos toman título, miniatura y fecha en segundo plano: se recogen en unos segundos
      if (h.videos.some((v) => h.anadidos.includes(v.id) && v.tipo === 'video' && !v.miniatura)) [2500, 7000].forEach((ms) => setTimeout(() => cargar(h.id).catch(() => {}), ms));
    } catch { const x = document.getElementById(id); if (x && !x.value) x.value = texto; } finally {
      form.classList.remove('is-loading');
      document.getElementById(id)?.focus({ preventScroll: true });
    }
  }
  function fila(v, h, porId, r) {
    const deps = h.deps.filter((d) => d.video === v.id);
    const visto = v.estado === 'visto', sig = r.siguiente === v.id, paso = v.tipo === 'paso';
    return `<li class="ruta-fila${visto ? ' is-visto' : ''}" data-video="${v.id}" aria-label="${v.num ? `${v.num}. ` : ''}${esc(v.titulo)} (${ESTADOS[v.estado][0].toLowerCase()})">
      <span class="ruta-num tabular" aria-hidden="true">${v.num || '·'}</span>
      ${v.miniatura ? `<img class="ruta-min" src="${esc(v.miniatura)}" alt="" width="71" height="40" loading="lazy" decoding="async">` : `<span class="ruta-min ruta-min-x${paso ? ' is-paso' : ''}">${icon(paso ? (v.url ? 'link' : 'list-checks') : 'youtube', 'icon-sm')}</span>`}
      <span class="ruta-main"><span class="ruta-t">${esc(v.titulo)}</span>
        ${sig || v.duracion_s || v.estado === 'quiero' ? `<span class="ruta-sub">${[sig ? '<span class="ruta-sig">Siguiente</span>' : '', v.estado === 'quiero' ? 'Quiero verlo' : '', duracion(v.duracion_s)].filter(Boolean).join(' · ')}</span>` : ''}
        ${deps.map((d) => `<span class="ruta-dep" title="${esc(d.manual ? 'La pusiste tú' : d.motivo || '')}">${icon('corner-down-right', 'icon-sm')}<span>Después de «${esc(porId.get(d.necesita)?.titulo)}»</span>
          <button type="button" data-r="quitar-dep" data-necesita="${d.necesita}" aria-label="Quitar la dependencia de ${esc(porId.get(d.necesita)?.titulo)}">${icon('x', 'icon-sm')}</button></span>`).join('')}</span>
      <button type="button" class="btn btn-ghost btn-icon btn-sm ruta-check" data-r="visto" aria-pressed="${visto}" aria-label="${visto ? `Marcar como no ${paso ? 'hecho' : 'visto'}` : `Marcar como ${paso ? 'hecho' : 'visto'}`}" title="${visto ? (paso ? 'Hecho' : 'Visto') : `Marcar como ${paso ? 'hecho' : 'visto'}`}">${icon(visto ? 'circle-check-big' : 'circle', 'icon-sm')}</button>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-r="menu-video" aria-label="Más acciones" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button></li>`;
  }
  function ordenable(lista) {
    Sortable.create(lista, {
      group: 'ruta', items: '.ruta-fila', label: lista.getAttribute('aria-label'), id: (el) => el.dataset.video, data: { rama: Number(lista.dataset.rama) },
      onDrop: (ctx) => cambiar(`/videos/${ctx.id}`, 'PATCH', { rama_id: ctx.to.data.rama, antes_de: ctx.beforeId || '' }),
    });
  }

  /* ---------- Correcciones ---------- */
  async function cambiar(ruta, method, body) {
    const h = await api(`/api/rutas/${vista.id}${ruta}`, { method, body });
    vista.tocada = true;
    guardar(h);
    return h;
  }
  const probar = (p) => p.catch(() => {});  // api() ya enseña el error

  async function dibujar(recolocar = false) {
    const r = await api(`/api/rutas/${vista.id}/tablero`, { method: 'POST', body: { recolocar } });
    vista.tocada = false;
    await vista.alDibujar?.(r);
    return r;
  }

  function onClick(e) {
    const b = e.target.closest('[data-r]');
    if (!b || b.disabled) return;
    const h = hojas.get(vista.id), que = b.dataset.r;
    const rama = h?.ramas.find((r) => r.id === Number(b.closest('[data-rama]')?.dataset.rama));
    const v = h?.videos.find((x) => x.id === b.closest('[data-video]')?.dataset.video);
    if (que === 'plegar') { if (!vista.abiertas.delete(rama.id)) vista.abiertas.add(rama.id); plegar(rama.id); }
    if (que === 'reintentar') buscarNuevos();
    if (que === 'titulo') cambiarTitulo(h);
    if (que === 'cancelar') api(`/api/rutas/trabajos/${vista.trabajo.id}`, { method: 'DELETE' }).then(() => closeModal(dlg)).catch(() => {});
    if (que === 'nueva-rama') nuevaRama();
    if (que === 'visto') probar(marcar(h.id, v.id, v.estado === 'visto' ? 'pendiente' : 'visto'));
    if (que === 'quitar-dep') probar(cambiar(`/deps/${v.id}/${b.dataset.necesita}`, 'DELETE'));
    if (que === 'menu-video') menuVideo(b, h, v);
    if (que === 'menu-rama') menuRama(b, h, rama);
    if (que === 'mas') menuHoja(b, h);
    if (que === 'dibujar') {
      if (vista.alDibujar) { closeModal(dlg); return; }
      b.classList.add('is-loading');
      dibujar().then(() => { location.href = `/ruta/${vista.id}`; }).catch(() => b.classList.remove('is-loading'));
    }
  }
  function plegar(rid) {
    const q = `.ruta-rama[data-rama="${rid}"]`;
    pintarRamas();
    const sec = $(q, dlg);
    $('[data-r="plegar"]', sec)?.focus({ preventScroll: true });
    if (vista.abiertas.has(rid)) Mov.stagger([...sec.querySelectorAll('.ruta-fila')].slice(0, 12), [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { each: 18, duration: 240, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  }
  async function nuevaRama(luego) {
    const nombre = (await uiPrompt('Nueva rama', { label: 'Nombre de la rama', confirmLabel: 'Crear' }))?.trim();
    if (!nombre) return null;
    let h;
    try { h = await cambiar('/ramas', 'POST', { nombre }); } catch { return null; }
    const r = h.ramas.filter((x) => x.id).at(-1);
    vista.abiertas.add(r.id);
    if (luego) { await luego(r); return r; }
    pintarRamas();
    $(`.ruta-rama[data-rama="${r.id}"]`, dlg)?.scrollIntoView({ block: 'nearest', behavior: Mov.reduce() ? 'auto' : 'smooth' });
    return r;
  }
  function menuVideo(ancla, h, v) {
    const paso = v.tipo === 'paso';
    openMenu(ancla, [
      !paso && { label: 'Abrir en YouTube', icon: 'external-link', onClick: () => window.open(`https://www.youtube.com/watch?v=${v.id}`, '_blank', 'noopener') },
      paso && v.url && { label: 'Abrir el enlace', icon: 'external-link', onClick: () => window.open(v.url, '_blank', 'noopener') },
      { label: v.estado === 'quiero' ? 'Quitar de «Para más tarde»' : paso ? 'Para más tarde' : 'Quiero verlo', icon: v.estado === 'quiero' ? 'bookmark' : 'bookmark-plus', onClick: () => probar(marcar(h.id, v.id, v.estado === 'quiero' ? 'pendiente' : 'quiero')) },
      { separator: true },
      { label: 'Cambiar el título', icon: 'pencil', onClick: () => renombrarVideo(h.id, v) },
      paso && { label: v.url ? 'Cambiar el enlace' : 'Ponerle un enlace', icon: 'link', onClick: async () => {
        const url = await uiPrompt(v.url ? 'Cambiar el enlace' : 'Ponerle un enlace', { label: 'Dirección (vacía = sin enlace)', value: v.url || '', placeholder: 'https://…', confirmLabel: 'Guardar' });
        if (url !== null && url !== undefined && url.trim() !== (v.url || '')) await probar(cambiar(`/videos/${encodeURIComponent(v.id)}`, 'PATCH', { url: url.trim() }));
      } },
      { separator: true },
      { label: 'Mover a otra rama…', icon: 'folder-input', onClick: () => moverA(h, v) },
      { label: 'Conviene ver antes…', icon: 'corner-down-right', onClick: () => verAntes(h, v) },
      { separator: true },
      { label: 'Quitar de la hoja', icon: 'eye-off', onClick: async () => {
        try { await cambiar(`/videos/${encodeURIComponent(v.id)}`, 'PATCH', { oculto: true }); } catch { return; }
        toast(h.a_mano ? 'Quitado de la hoja' : 'Quitado de la hoja: no volverá al buscar vídeos nuevos', { action: { label: 'Deshacer', onClick: () => probar(cambiar(`/videos/${encodeURIComponent(v.id)}`, 'PATCH', { oculto: false })) } });
      } },
    ].filter(Boolean));
  }
  async function moverA(h, v) {
    const sitio = await uiPick({ title: 'Mover a otra rama', placeholder: 'Buscar una rama', confirmLabel: 'Mover', load: () => [
      ...h.ramas.filter((r) => r.id !== v.rama_id && r.id).map((r) => ({ id: r.id, label: r.nombre, sub: plural(r.total, 'vídeo'), icon: 'route' })),
      ...(v.rama_id ? [{ id: 0, label: 'Sin clasificar', sub: 'Fuera de las ramas', icon: 'circle-dashed' }] : []),
      { id: -1, label: 'Una rama nueva…', sub: '', icon: 'plus' }] });
    if (!sitio) return;
    const mover = (r) => probar(cambiar(`/videos/${v.id}`, 'PATCH', { rama_id: r.id, antes_de: '' }));
    if (sitio.id === -1) await nuevaRama(mover);
    else { vista.abiertas.add(sitio.id); await mover(sitio); }
  }
  async function verAntes(h, v) {
    const nombres = new Map(h.ramas.map((r) => [r.id, r.nombre]));
    const ya = new Set(h.deps.filter((d) => d.video === v.id).map((d) => d.necesita));
    const p = await uiPick({ title: 'Conviene ver antes…', placeholder: 'Buscar un vídeo', confirmLabel: 'Añadir', load: () => h.videos.filter((x) => x.id !== v.id && !ya.has(x.id)).map((x) => ({ id: x.id, label: x.titulo, sub: nombres.get(x.rama_id), icon: 'youtube' })) });
    if (p) await probar(cambiar('/deps', 'PUT', { video: v.id, necesita: p.id }));
  }
  function menuRama(ancla, h, r) {
    const ids = h.ramas.filter((x) => x.id).map((x) => x.id), i = ids.indexOf(r.id);
    const mover = (antes) => probar(cambiar(`/ramas/${r.id}`, 'PATCH', { antes_de: antes || 0 }));
    openMenu(ancla, [
      { label: 'Cambiar el nombre', icon: 'pencil', onClick: () => renombrar(h.id, r) },
      { label: 'Cambiar el color…', icon: 'palette', onClick: () => elegirColor(h.id, r) },
      i > 0 && { label: 'Subir', icon: 'arrow-up', onClick: () => mover(ids[i - 1]) },
      i < ids.length - 1 && { label: 'Bajar', icon: 'arrow-down', onClick: () => mover(ids[i + 2]) },
      { separator: true },
      { label: 'Eliminar la rama', icon: 'trash-2', danger: true, onClick: async () => {
        let res;
        try { res = await cambiar(`/ramas/${r.id}`, 'DELETE'); } catch { return; }
        undoToast(`«${r.nombre}» eliminada: sus vídeos están en «Sin clasificar»`, res, () => cargar(h.id));
      } },
    ].filter(Boolean));
  }
  const COLORES = [['#89b4fa', 'Azul'], ['#a6e3a1', 'Verde'], ['#fab387', 'Melocotón'], ['#f5c2e7', 'Rosa'], ['#94e2d5', 'Turquesa'], ['#f9e2af', 'Amarillo'], ['#b4befe', 'Lavanda'], ['#eba0ac', 'Granate'], ['#74c7ec', 'Zafiro'], ['#f38ba8', 'Rojo'], ['#cba6f7', 'Malva'], ['#9399b2', 'Gris']];
  async function elegirColor(id, r) {
    const p = await uiPick({ title: `Color de «${r.nombre}»`, placeholder: 'Buscar un color', confirmLabel: 'Usar', load: () => COLORES.map(([c, nombre]) => ({ id: c, label: nombre, sub: c === r.color ? 'El de ahora' : '', icon: 'circle', color: c })) });
    if (p && p.id !== r.color) await probar(api(`/api/rutas/${id}/ramas/${r.id}`, { method: 'PATCH', body: { color: p.id } }).then(guardar));
  }
  async function renombrarVideo(id, v) {
    const titulo = (await uiPrompt('Cambiar el título', { label: 'Título', value: v.titulo, confirmLabel: 'Guardar' }))?.trim();
    if (titulo && titulo !== v.titulo) await probar(api(`/api/rutas/${id}/videos/${encodeURIComponent(v.id)}`, { method: 'PATCH', body: { titulo } }).then(guardar));
  }
  async function cambiarTitulo(h) {
    const titulo = (await uiPrompt('Título de la hoja de ruta', { label: 'Título', value: h.titulo, confirmLabel: 'Guardar' }))?.trim();
    if (titulo && titulo !== h.titulo) await probar(api(`/api/rutas/${h.id}`, { method: 'PATCH', body: { titulo } }).then((x) => { vista.tocada = true; return guardar(x); }));
  }
  // Hoja nueva, hecha a mano: título y, si se quiere, sus primeras ramas. Devuelve la hoja (ya con su tablero)
  async function crear() {
    const dlgN = crearModalFormulario('Nueva hoja de ruta', `
      <p class="muted small">Ramas en orden, con vídeos de YouTube, enlaces o pasos escritos, y cuánto llevas hecho. Lo añades después, rama a rama.</p>
      <label class="field"><span class="field-label">Título</span><input class="input" name="titulo" required maxlength="200" placeholder="Aprender Rust, Preparar el examen…" autocomplete="off"></label>
      <label class="field"><span class="field-label">Ramas <span class="muted">(una por línea, opcional)</span></span>
        <textarea class="textarea" name="ramas" rows="4" placeholder="Lo básico&#10;Proyectos pequeños&#10;Avanzado"></textarea></label>`, { guardar: 'Crear', clase: 'modal-sm' });
    return new Promise((ok) => {
      let hecha = null;
      dlgN.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = e.target, boton = dlgN.querySelector('[type=submit]');
        boton.classList.add('is-loading');
        try {
          hecha = guardar(await api('/api/rutas', { method: 'POST', body: { titulo: f.titulo.value.trim(), ramas: f.ramas.value.split('\n').map((x) => x.trim()).filter(Boolean) } }));
          closeModal(dlgN);
        } catch { boton.classList.remove('is-loading'); }
      });
      openModal(dlgN, { focus: '[name=titulo]', onClose: () => { dlgN.remove(); ok(hecha); } });
    });
  }
  async function renombrar(id, r) {
    const nombre = (await uiPrompt('Cambiar el nombre de la rama', { label: 'Nombre', value: r.nombre, confirmLabel: 'Guardar' }))?.trim();
    if (nombre && nombre !== r.nombre) await probar(api(`/api/rutas/${id}/ramas/${r.id}`, { method: 'PATCH', body: { nombre } }).then(guardar));
  }
  function menuHoja(ancla, h) {
    openMenu(ancla, [
      h.ocultos.length && { label: `Vídeos quitados (${h.ocultos.length})…`, icon: 'eye', onClick: async () => {
        const p = await uiPick({ title: 'Devolver a la hoja', placeholder: 'Buscar un vídeo', confirmLabel: 'Devolver', load: () => h.ocultos.map((x) => ({ id: x.id, label: x.titulo, icon: 'youtube' })) });
        if (p) await probar(cambiar(`/videos/${p.id}`, 'PATCH', { oculto: false }));
      } },
      h.board_id && { label: 'Recolocar el tablero entero', icon: 'layout-grid', onClick: async () => {
        if (!(await uiConfirm('¿Recolocar el tablero entero?', 'Cada vídeo vuelve a su sitio en su rama, también los que hayas movido o borrado del tablero. Lo demás que hayas dibujado se queda.', { confirmLabel: 'Recolocar' }))) return;
        try { await dibujar(true); toast('Tablero recolocado'); } catch { /* api() ya avisa */ }
      } },
      (h.ocultos.length || h.board_id) && { separator: true },
      { label: 'Eliminar la hoja de ruta', icon: 'trash-2', danger: true, onClick: async () => {
        if (!(await uiConfirm('¿Eliminar la hoja de ruta?', `Se van a la papelera la hoja${h.board_id ? ' y su tablero' : ''}, con tus correcciones. El canal y lo que has visto no cambian.`, { confirmLabel: 'Eliminar', danger: true }))) return;
        let res;
        try { res = await api(`/api/rutas/${h.id}`, { method: 'DELETE' }); } catch { return; }
        hojas.delete(h.id);
        resumen.delete(h.resource_id);
        vista.tocada = false;
        pintarBoton(h.resource_id);
        closeModal(dlg);
        avisa('ruta:borrada', { id: h.id, board_id: h.board_id });
        undoToast('Hoja de ruta en la papelera', res, async () => { await cargarLista(); avisa('ruta:borrada', { id: h.id, board_id: h.board_id, vuelve: true }); });
      } },
    ].filter(Boolean));
  }

  // Lo que cambie en otra pestaña (la extensión, el Baúl, otro dispositivo) se recoge al volver
  onDataChange(/^\/api\/(resources|rutas)/, () => {
    if (document.querySelector('[data-ruta-canal]')) cargarLista();
    if (dlg?.open && vista.id) cargar(vista.id).catch(() => {});
  });

  window.Rutas = { boton, abrirCanal, revisar, cargar, cargarLista, marcar, renombrar, renombrarVideo, crear, hoja: (id) => hojas.get(id), duracion, ESTADOS };
})();
