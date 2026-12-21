/* ==========================================================================
   tiempo-auto.js — tiempo automático (window.TiempoAuto). Servidor: app/tiempo_auto.py; guía: docs/tiempo-automatico.md
     TiempoAuto.toque(fuente, datos)   «estoy haciendo esto ahora» (pdf, uni, notas, lectura_nota, recuerdo,
                                       flashcards); datos: { archivo_id, asignatura_id, texto }
     TiempoAuto.ajustes()              Ajustes → «Tiempo automático»: hoy, qué cuenta y para qué paso
   Cada minuto, con la pestaña a la vista, manda un pulso por la última actividad tocada si sigue viva (cada fuente
   tiene su margen sin tocar nada: leer un PDF deja más que escribir). El servidor decide el paso, suma el rato y lo
   marca al llegar a su duración: aquí solo se avisa. Al ocultar la pestaña se manda lo que quedaba del minuto.
   ========================================================================== */
(function () {
  'use strict';
  const MARGEN = { pdf: 10, uni: 5, notas: 3, lectura_nota: 4, recuerdo: 5, flashcards: 4 }; // minutos sin tocar nada
  const CADA = 60000;
  let ultimo = null;      // { fuente, datos, at }
  let enviado = 0;        // cuándo salió el último pulso
  let timer = 0;

  function toque(fuente, datos = {}) {
    if (!(fuente in MARGEN)) return;
    const prev = ultimo;
    ultimo = { fuente, datos, at: Date.now() };
    // Una fuente nueva: lo de la anterior se cierra ya (si no, su último minuto se perdería o iría a la nueva)
    if (prev && prev.fuente !== fuente && enviado && Date.now() - enviado > 5000) enviar(prev, Date.now() - enviado);
    if (!enviado) enviado = Date.now();
    if (!timer) timer = setInterval(latir, CADA);
  }

  const vivo = (u) => u && Date.now() - u.at <= MARGEN[u.fuente] * 60000;

  async function enviar(u, ms = CADA, keepalive = false) {
    const segundos = Math.max(5, Math.min(120, Math.round(ms / 1000)));
    enviado = Date.now();
    const body = { fuente: u.fuente, segundos, ...u.datos };
    if (keepalive) {
      fetch('/api/tiempo-auto/pulso', { method: 'POST', keepalive: true, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
      return;
    }
    let r;
    try { r = await api('/api/tiempo-auto/pulso', { method: 'POST', body, quiet: true }); } catch { return; }
    if (r?.completado) avisar(r.completado);
  }

  function avisar(c) {
    toast(`«${c.titulo}» hecho solo (${c.minutos} min). Lo que sigas sumando cuenta como extra.`, { type: 'success', duration: 7000 });
    document.dispatchEvent(new CustomEvent('tiempo-auto:completado', { detail: c }));
    document.dispatchEvent(new CustomEvent('items:changed'));
  }

  function latir() {
    if (document.visibilityState !== 'visible') return;
    if (!vivo(ultimo)) { clearInterval(timer); timer = 0; enviado = 0; return; }
    enviar(ultimo, Date.now() - enviado);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && vivo(ultimo) && enviado && Date.now() - enviado > 5000) {
      enviar(ultimo, Date.now() - enviado, true);
      enviado = 0;
    } else if (document.visibilityState === 'visible' && ultimo) {
      enviado = Date.now(); // lo de mientras estaba oculta no cuenta
    }
  });
  window.addEventListener('pagehide', () => {
    if (vivo(ultimo) && enviado && Date.now() - enviado > 5000) enviar(ultimo, Date.now() - enviado, true);
  });

  /* ---------- Ajustes → «Tiempo automático» ---------- */
  let dlg = null;
  const MODOS = { siempre: 'Siempre cuenta', preguntar: 'Preguntar', nunca: 'Nunca' };
  const esc = (s) => escapeHtml(String(s ?? ''));
  const mins = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);

  async function ajustes() {
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.className = 'modal modal-lg ta-modal';
      dlg.setAttribute('aria-labelledby', 'taTitle');
      dlg.innerHTML = `
        <div class="modal-header"><div><h2 id="taTitle">Tiempo automático</h2>
          <p class="modal-sub">Lo que haces en el panel y en el navegador cuenta solo para el paso de rutina que toca y lo marca al llegar a su duración.</p></div>
          <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
        <div class="modal-body stack" data-ta-body></div>
        <div class="modal-footer"><span class="spacer"></span><button type="button" class="btn" data-close>Cerrar</button></div>`;
      document.body.appendChild(dlg);
      wireAllDialogs();
    }
    openModal(dlg);
    dlg.querySelector('[data-ta-body]').innerHTML = skeletonRows(4);
    await pintar();
  }

  async function pintar() {
    const body = dlg.querySelector('[data-ta-body]');
    let a, h;
    try { [a, h] = await Promise.all([api('/api/tiempo-auto/ajustes', { quiet: true }), api('/api/tiempo-auto/hoy', { quiet: true })]); }
    catch (e) { body.innerHTML = emptyState({ iconName: 'triangle-alert', title: 'No se pudo cargar', text: e.message, compact: true }); return; }
    const aj = a.ajustes;
    const clases = Object.entries(a.clases);
    const optClases = (sel, extra = '') => extra + clases.map(([k, c]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(c.etiqueta)}</option>`).join('');

    const hoy = h.clases.length ? `<ul class="ta-hoy">${h.clases.map((c) => c.pasos.map((p) => {
      const pct = Math.min(100, Math.round((p.minutos / p.objetivo) * 100));
      return `<li class="ta-paso${p.hecho ? ' is-hecho' : ''}">
        <span class="ta-ico" aria-hidden="true">${icon(c.icono, 'icon-sm')}</span>
        <span class="ta-paso-txt"><span class="ta-paso-t">${esc(p.titulo)}</span>
          <span class="ta-paso-s tabular">${mins(p.minutos)} de ${mins(p.objetivo)}${p.hecho ? ' · hecho' : ''}${p.ahora && c.pasos.length > 1 ? ' · <strong>cuenta ahora</strong>' : ''}</span></span>
        <span class="meter${p.hecho ? ' ok' : ''}" role="img" aria-label="${pct} %"><span style="width:${pct}%"></span></span></li>`;
    }).join('') + (!c.pasos.length && c.auto_min ? `<li class="ta-paso"><span class="ta-ico" aria-hidden="true">${icon(c.icono, 'icon-sm')}</span>
        <span class="ta-paso-txt"><span class="ta-paso-t">${esc(c.etiqueta)}</span><span class="ta-paso-s">${mins(c.auto_min)} sin paso de rutina (cuenta en Rendimiento)</span></span></li>` : '')).join('')}</ul>`
      : '<p class="small muted">Hoy aún no hay nada contado ni pasos que se cuenten solos. Los pasos se reconocen por su título: «Bloque de estudio», «Ajedrez», «Escribir notas», «Releer notas», «Flashcards», «Lectura».</p>';

    const fuentes = Object.entries(a.fuentes).map(([k, t]) => `<label class="ta-fuente"><input type="checkbox" class="switch" data-fuente="${k}" ${aj.fuentes[k] !== false ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('');

    const porClase = {};
    a.pasos.forEach((p) => p.clases.forEach((c) => (porClase[c] ||= []).push(p)));
    const destinos = clases.filter(([k]) => porClase[k]?.length > 1).map(([k, c]) => `<label class="ta-destino"><span>${esc(c.etiqueta)}</span>
      <select class="select input-sm" data-destino="${k}"><option value="">El que toque a esa hora</option>${porClase[k].map((p) => `<option value="${p.id}" ${aj.destinos[k] === p.id ? 'selected' : ''}>${esc(p.titulo)} (${esc(p.rutina)})</option>`).join('')}</select></label>`).join('');

    const webs = aj.webs.map((w, i) => fila(w, i)).join('');
    function fila(w, i) {
      return `<li class="ta-web" data-web="${i}"><input class="input input-sm" data-w-host value="${esc(w.host)}" aria-label="Web" placeholder="p. ej. campus.universidad.es…" inputmode="url" autocomplete="off" spellcheck="false">
        <select class="select input-sm" data-w-clase aria-label="Cuenta como">${optClases(w.clase)}</select>
        <select class="select input-sm" data-w-modo aria-label="Cuándo">${Object.entries(MODOS).map(([k, t]) => `<option value="${k}" ${k === w.modo ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-w-quitar aria-label="Quitar ${esc(w.host)}">${icon('x', 'icon-sm')}</button></li>`;
    }

    body.innerHTML = `
      <label class="ta-fuente ta-master"><input type="checkbox" class="switch" data-activo ${aj.activo ? 'checked' : ''}><span><strong>Contar solo</strong> <span class="small muted">(apagado, nada se cuenta; marcar a mano y el contador siguen igual)</span></span></label>
      <section aria-labelledby="taHoy"><h3 class="h4" id="taHoy">Hoy</h3>${hoy}</section>
      <fieldset class="field"><legend class="field-label">Qué cuenta</legend><div class="ta-fuentes">${fuentes}</div>
        <label class="ta-destino"><span>Vídeos de canales del Baúl (sin otra pista en el título)</span>
          <select class="select input-sm" data-yt>${optClases(aj.youtube_baul, `<option value="nada" ${aj.youtube_baul === 'nada' ? 'selected' : ''}>No cuentan</option>`)}</select></label>
        <p class="field-hint">Un vídeo o una web que hable de ajedrez cuenta para Ajedrez, y uno que nombre una asignatura, para Estudio, sea cual sea el canal.</p></fieldset>
      ${destinos ? `<fieldset class="field"><legend class="field-label">Con varios pasos posibles</legend>${destinos}
        <p class="field-hint">Por defecto, el de la rutina que está en curso; si ya está hecho, el pendiente de antes; si no queda ninguno, es tiempo extra.</p></fieldset>` : ''}
      <fieldset class="field"><legend class="field-label">Webs (extensión de Firefox)</legend>
        <p class="field-hint">Ya se reconocen solas: ${a.webs_conocidas.map((w) => esc(w.host)).join(', ')}. Añade aquí la de tu universidad con «Preguntar»: la extensión te pregunta si ese rato es estudio.</p>
        <ul class="ta-webs" data-webs>${webs}</ul>
        <div class="row"><button type="button" class="btn btn-sm" data-w-nueva>${icon('plus', 'icon-sm')}Añadir web</button></div></fieldset>`;

    const guardar = async (cambio, msg = 'Guardado') => {
      try { await api('/api/tiempo-auto/ajustes', { method: 'PUT', body: cambio, quiet: true }); toast(msg); }
      catch (e) { toast(e.message, { type: 'error' }); pintar(); }
    };
    body.querySelector('[data-activo]').onchange = (e) => guardar({ activo: e.target.checked }, e.target.checked ? 'Tiempo automático encendido' : 'Tiempo automático apagado');
    body.querySelectorAll('[data-fuente]').forEach((c) => { c.onchange = () => guardar({ fuentes: { [c.dataset.fuente]: c.checked } }); });
    body.querySelectorAll('[data-destino]').forEach((s) => { s.onchange = () => guardar({ destinos: { [s.dataset.destino]: s.value ? Number(s.value) : null } }); });
    body.querySelector('[data-yt]').onchange = (e) => guardar({ youtube_baul: e.target.value });
    const lista = body.querySelector('[data-webs]');
    const leer = () => [...lista.querySelectorAll('[data-web]')].map((li) => ({
      host: li.querySelector('[data-w-host]').value.trim(), clase: li.querySelector('[data-w-clase]').value, modo: li.querySelector('[data-w-modo]').value,
    })).filter((w) => w.host);
    const guardarWebs = () => guardar({ webs: leer() });
    lista.addEventListener('change', guardarWebs);
    lista.addEventListener('click', (e) => { const b = e.target.closest('[data-w-quitar]'); if (b) { b.closest('[data-web]').remove(); guardarWebs(); } });
    body.querySelector('[data-w-nueva]').onclick = () => {
      lista.insertAdjacentHTML('beforeend', fila({ host: '', clase: 'estudio', modo: 'preguntar' }, lista.children.length));
      lista.lastElementChild.querySelector('input').focus();
    };
  }

  window.TiempoAuto = { toque, ajustes };
})();
