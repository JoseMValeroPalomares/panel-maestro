/* ==========================================================================
   timer.js — contador en marcha (window.Timer, P-2)
     Barra fija bajo la cabecera, en todas las páginas, con lo que está en marcha y su tiempo:
     Pausar/Seguir · Completar · Cambiar a otra · Quitar. Un solo contador, guardado en el servidor
     (app/contador.py): sobrevive a F5 y se ve igual en otra pestaña o en el móvil.
     Timer.start({ item_id | titulo, prevista_min, asignatura_id })   empezar (si había otro, se cierra)
     Timer.pause() · Timer.resume() · Timer.complete({ marcar }) · Timer.stop()
     Timer.pick()            elegir qué empezar (tareas pendientes, rutinas y pasos, o una actividad libre)
     Timer.isRunning(id) · Timer.chip(item)   para las tarjetas de item-list.js
     Timer.pomodoro({ trabajo, descanso } | { apagar: true })   modo pomodoro de lo que está en marcha
     Timer.fase(s)           fase del pomodoro de la sesión s: { fase, queda, vuelta } (la misma cuenta que el servidor)
   Modo pomodoro (app/contador.py): la fase sale del tiempo de la propia sesión; aquí el reloj grande cuenta lo que
   queda de la fase y, al cambiar, avisa una vez (con la pestaña a la vista; el escritorio avisa por Waybar).
   No pregunta cada segundo: el tiempo se calcula aquí con la hora de inicio del tramo y el desfase con el reloj del
   servidor. Se recarga al cambiar algo en otra pestaña (BroadcastChannel de ui.js), al volver el foco y con el
   latido (cada minuto, solo con la pestaña visible y el contador en marcha), que además le dice al servidor que
   seguimos aquí (si no llega ninguno en 45 min, el servidor lo pausa solo: portátil dormido).
   ========================================================================== */
(function () {
  'use strict';
  const esc = (s) => escapeHtml(String(s ?? ''));
  let cur = null, reciente = null, offset = 0, tickTimer = null, beatTimer = null, busy = false, lastKey = '';
  const now = () => Date.now() / 1000 + offset;
  const KIND = { tarea: 'Tarea', idea: 'Idea', rutina: 'Rutina', paso: 'Paso', libre: 'Actividad libre' };

  function elapsed(s = cur, exact = false) {
    if (!s) return 0;
    const t = Math.max(0, s.segundos + (s.tramo_inicio ? now() - s.tramo_inicio : 0));
    return exact ? t : Math.floor(t);
  }
  // La misma cuenta que contador.fase_pomodoro
  // `queda` con decimales (la esfera de Hoy dibuja sin saltos); `total` = lo que dura la fase
  function fase(s = cur, sec = elapsed(s, true)) {
    const p = s?.pomodoro;
    if (!p) return null;
    const w = p.trabajo * 60, b = p.descanso * 60, t = Math.max(0, sec - (p.desde || 0));
    const vuelta = Math.floor(t / (w + b)), pos = t % (w + b);
    return pos < w ? { fase: 'trabajo', queda: w - pos, total: w, vuelta: vuelta + 1 } : { fase: 'descanso', queda: w + b - pos, total: b, vuelta: vuelta + 1 };
  }
  let lastFase = '';
  function clock(sec) {
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }
  function human(sec) {
    const m = Math.round(sec / 60);
    if (m < 1) return 'menos de un minuto';
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  }
  const hora = (ts) => new Date(ts * 1000).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

  function adopt(res) {
    if (!res) return;
    if (typeof res.ahora === 'number') offset = res.ahora - Date.now() / 1000;
    if ('activa' in res) cur = res.activa;
    if ('reciente' in res) reciente = res.reciente;
  }

  /* ---------- Barra ---------- */
  function slot() { return window.topSlot?.('contador', 1); }
  // Región viva fija (fuera de la barra, que se repinta): solo habla cuando cambia qué está en marcha o su estado
  function say(text) {
    let el = document.getElementById('timerLive');
    if (!el) {
      el = Object.assign(document.createElement('span'), { id: 'timerLive', className: 'sr-only' });
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = text;
  }

  function paint() {
    const box = slot();
    if (!box) return;
    clearInterval(tickTimer);
    tickTimer = null;
    // Las tarjetas (item-list.js) solo se repintan cuando cambia qué está en marcha o su estado
    const key = cur ? `${cur.id}|${cur.estado}|${cur.pomodoro ? `${cur.pomodoro.trabajo}+${cur.pomodoro.descanso}` : ''}` : '';
    if (key !== lastKey) {
      const closed = lastKey && !cur;
      lastKey = key;
      if (closed && window.Items?.state?.loaded) Items.load().catch(() => {});  // su tiempo nuevo en la tarjeta
      else document.dispatchEvent(new CustomEvent('timer:changed', { detail: cur }));
      document.dispatchEvent(new CustomEvent('timer:estado', { detail: cur }));  // siempre, también al cerrarse (ambiente, concentración)
      say(cur ? `${cur.estado === 'marcha' ? 'En marcha' : 'En pausa'}: ${cur.titulo}, ${human(elapsed())}` : (closed ? 'Contador cerrado' : ''));
    }
    if (!cur) {
      paintRecent(box);
      return;
    }
    box.hidden = false;
    const running = cur.estado === 'marcha';
    const sec = elapsed();
    const f = fase(cur, sec);
    lastFase = f ? `${cur.id}|${f.fase}|${f.vuelta}` : '';
    const over = !f && cur.prevista_min && sec > cur.prevista_min * 60;
    const sub = [
      cur.padre ? `${KIND.paso} de «${cur.padre}»` : KIND[cur.tipo],
      f ? `${f.fase === 'trabajo' ? 'Trabajo' : 'Descanso'} · vuelta ${f.vuelta} · <span data-run-total>${human(sec)}</span> en total` : '',
      !f && cur.prevista_min ? `${cur.prevista_min} min previstos` : '',
      cur.auto_pausa ? `sin señal desde las ${hora(cur.auto_pausa)}` : (!running ? 'en pausa' : ''),
    ].filter(Boolean).map((x) => (x.includes('<span') ? x : esc(x))).join(' · ');
    box.innerHTML = `<section class="run-bar${running ? ' is-running' : ' is-paused'}${over ? ' is-over' : ''}${f ? ` is-pomo is-${f.fase}` : ''}" aria-label="Contador en marcha">
      <span class="run-dot" aria-hidden="true"></span>
      <div class="run-what">
        ${cur.href ? `<a class="run-title" href="${esc(cur.href)}">${esc(cur.titulo)}</a>` : `<span class="run-title">${esc(cur.titulo)}</span>`}
        <span class="run-sub tiny">${sub}</span>
      </div>
      <span class="run-time tabular" data-run-time aria-hidden="true"${f ? ` title="Queda de ${f.fase === 'trabajo' ? 'trabajo' : 'descanso'}"` : ''}>${clock(f ? Math.ceil(f.queda) : sec)}</span>
      <div class="run-actions">
        ${cur.auto_pausa ? `<button type="button" class="btn btn-sm btn-tinted" data-run="recuperar" aria-label="Contar ese tiempo" data-tip="No hubo señales desde las ${hora(cur.auto_pausa)}: cuenta también ese hueco">${icon('history', 'icon-sm')}<span class="hide-mobile" aria-hidden="true">Contar ese tiempo</span></button>` : ''}
        <button type="button" class="btn btn-sm btn-icon btn-ghost" data-run="${running ? 'pausar' : 'seguir'}" aria-label="${running ? 'Pausar' : 'Seguir'}" data-tip="${running ? 'Pausar' : 'Seguir'}">${icon(running ? 'pause' : 'play', 'icon-sm')}</button>
        ${cur.tipo !== 'libre' ? `<button type="button" class="btn btn-sm btn-icon btn-ghost" data-run="completar" aria-label="Completar «${esc(cur.titulo)}»" data-tip="Completar">${icon('check', 'icon-sm')}</button>` : ''}
        <button type="button" class="btn btn-sm btn-icon btn-ghost" data-run="pomodoro" aria-pressed="${!!f}" aria-label="${f ? 'Quitar el modo pomodoro' : 'Modo pomodoro (25 + 5)'}" data-tip="${f ? 'Quitar el pomodoro' : 'Pomodoro 25 + 5'}">${icon(f ? 'timer-off' : 'hourglass', 'icon-sm')}</button>
        <button type="button" class="btn btn-sm btn-icon btn-ghost" data-run="foco" aria-haspopup="dialog" aria-label="Concentración" data-tip="Concentración: a pantalla completa, con sonido de ambiente">${icon('maximize-2', 'icon-sm')}</button>
        <button type="button" class="btn btn-sm btn-icon btn-ghost" data-run="cambiar" aria-haspopup="dialog" aria-label="Cambiar a otra" data-tip="Cambiar a otra">${icon('arrow-left-right', 'icon-sm')}</button>
        <button type="button" class="btn btn-sm btn-icon btn-ghost" data-run="quitar" aria-label="Quitar el contador (el tiempo se guarda)" data-tip="Quitar (el tiempo se guarda)">${icon('x', 'icon-sm')}</button>
      </div></section>`;
    if (running) tickTimer = setInterval(tick, 1000);
  }

  // La campana del cambio de fase suena una sola vez entre todas las pestañas, y también con el panel tapado: es
  // justo cuando hace falta (lo que se ve, en cambio, se repinta al volver)
  let campanaFase = '';
  function campana(f) {
    const k = `${cur.id}|${f.fase}|${f.vuelta}`;
    campanaFase = k;
    try { if (localStorage.getItem('contador-campana') === k) return; localStorage.setItem('contador-campana', k); } catch { /* suena en todas */ }
    window.Sonido?.play(f.fase === 'descanso' ? 'descanso' : 'trabajo', { x: innerWidth / 2 });
  }

  function tick() {
    if (!cur) return;
    if (document.hidden) {
      const f = fase(cur);
      if (f && lastFase && `${cur.id}|${f.fase}|${f.vuelta}` !== lastFase && `${cur.id}|${f.fase}|${f.vuelta}` !== campanaFase) {
        campana(f);
        document.dispatchEvent(new CustomEvent('timer:fase', { detail: { ...f, sesion: cur } }));
      }
      return;
    }
    const el = document.querySelector('[data-run-time]');
    const sec = elapsed();
    const f = fase(cur, sec);
    if (f) {
      const k = `${cur.id}|${f.fase}|${f.vuelta}`;
      if (k !== lastFase) { lastFase = k; avisarFase(f); paint(); return; }
      if (el) el.textContent = clock(Math.ceil(f.queda));
      const tot = document.querySelector('[data-run-total]');
      if (tot) tot.textContent = human(sec);
      return;
    }
    if (el) el.textContent = clock(sec);
    const over = cur.prevista_min && sec > cur.prevista_min * 60;
    const bar = document.querySelector('.run-bar');
    if (over && bar && !bar.classList.contains('is-over')) {
      bar.classList.add('is-over');
      warnOver();
    }
  }

  // Cambio de fase del pomodoro: un aviso (también lo dice el lector de pantalla)
  function avisarFase(f) {
    const p = cur.pomodoro;
    const text = f.fase === 'descanso' ? `Descanso: ${p.descanso} min` : `A trabajar: vuelta ${f.vuelta}, ${p.trabajo} min`;
    toast(text, { type: 'info', duration: 5000 });
    say(text);
    campana(f);
    document.dispatchEvent(new CustomEvent('timer:fase', { detail: { ...f, sesion: cur } }));
  }

  // Pasarse de lo previsto: un aviso por sesión (también si se recarga la página)
  function warnOver() {
    const key = `contador-pasado-${cur.id}`;
    try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch {}
    toast(`Has pasado los ${cur.prevista_min} min previstos de «${cur.titulo}»`, { type: 'info', duration: 5000 });
  }

  // Lo que se cerró solo a medianoche: se avisa una vez, con «Seguir hoy»
  function paintRecent(box) {
    let seen = false;
    try { seen = !reciente || localStorage.getItem('contador-visto') === String(reciente.id); } catch {}
    if (!reciente || seen) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<div class="run-note" role="status">${icon('moon-star', 'icon-sm')}
      <span>«${esc(reciente.titulo)}» quedó en marcha y se cerró a medianoche (${human(reciente.transcurrido)}).</span>
      ${reciente.item_id ? `<button type="button" class="btn btn-sm btn-tinted" data-run="seguir-hoy">${icon('play', 'icon-sm')}Seguir hoy</button>` : ''}
      <button type="button" class="btn btn-sm btn-icon btn-ghost" data-run="visto" aria-label="Entendido, quitar el aviso">${icon('x', 'icon-sm')}</button></div>`;
  }

  /* ---------- Acciones ---------- */
  async function call(path, body) {
    if (busy) return null;
    busy = true;
    let res = null;
    try { res = await api(`/api/contador/${path}`, { method: 'POST', body }); } catch (e) {
      if (e.status === 409) await load();  // ya no hay nada en marcha (cerrado en otro sitio o a medianoche)
      return null;
    } finally { busy = false; }
    adopt(res);
    paint();
    beat();
    return res;
  }

  async function start({ item_id = null, titulo = null, prevista_min = null, pomodoro = null, asignatura_id = null } = {}) {
    const res = await call('empezar', { item_id, titulo, prevista_min, pomodoro, asignatura_id });
    if (res?.activa) {
      window.Sonido?.play('empezar');
      toast(`En marcha: ${res.activa.titulo}`, { type: 'info', duration: 1800 });
      document.querySelector('[data-run="pausar"]')?.focus({ preventScroll: true });
    }
    return res?.activa || null;
  }
  async function pomodoro(body = { trabajo: 25, descanso: 5 }) {
    const res = await call('pomodoro', body);
    if (res?.activa) toast(res.activa.pomodoro ? `Pomodoro ${res.activa.pomodoro.trabajo} + ${res.activa.pomodoro.descanso}: a trabajar` : 'Pomodoro quitado; el contador sigue', { type: 'info', duration: 2000 });
    return res?.activa || null;
  }
  const conSonido = async (path, nombre) => { const res = await call(path); if (res) window.Sonido?.play(nombre); return res; };
  const pause = () => conSonido('pausar', 'pausa');
  const resume = () => conSonido('seguir', 'empezar');
  async function complete({ marcar = true, quiet = false } = {}) {
    const res = await call('completar', { marcar });
    if (res?.cerrada && marcar) window.Fx?.hecho();
    if (res?.cerrada && !quiet) {
      toast(`Hecha: ${res.cerrada.titulo} · ${human(res.cerrada.transcurrido)}`, { type: 'success', duration: 2400 });
    }
    return res;
  }
  async function stop() {
    const res = await call('quitar');
    if (res?.cerrada) toast(`Contador quitado · ${human(res.cerrada.transcurrido)} guardados`, { type: 'info', duration: 2400 });
    return res;
  }

  // Qué empezar: lo pendiente (tareas, ideas, rutinas y sus pasos de hoy) o una actividad libre con lo escrito
  async function pick({ pomodoro = null } = {}) {
    await window.Items?.ready?.().catch(() => {});
    const all = window.Items?.state?.items || [];
    const today = new Date().toLocaleDateString('sv-SE');
    let typed = '';
    const choice = await uiPick({
      title: cur ? 'Cambiar a otra' : pomodoro ? `Pomodoro ${pomodoro.trabajo} + ${pomodoro.descanso}: ¿con qué?` : 'Empezar contador',
      placeholder: 'Busca una tarea o escribe una actividad libre',
      confirmLabel: 'Empezar',
      load: () => {
        const items = all.filter((it) => !it.done && it.id !== cur?.item_id && (it.type !== 'rutina' || it.today !== false))
          .sort((a, b) => ((b.due_date && b.due_date <= today) - (a.due_date && a.due_date <= today)) || (a.type === 'rutina') - (b.type === 'rutina'))
          .map((it) => {
            const parent = it.parent_id ? Items.get(it.parent_id) : null;
            return { id: it.id, label: it.text.split('\n')[0], icon: it.type === 'rutina' ? 'repeat' : it.type === 'idea' ? 'lightbulb' : 'square-check',
              sub: [parent ? `Paso de «${parent.text.split('\n')[0]}»` : '', it.due_date ? (it.due_date < today ? 'Atrasada' : it.due_date === today ? 'Hoy' : it.due_date) : '', it.duration_min ? `${it.duration_min} min` : ''].filter(Boolean).join(' · ') };
          });
        return [{ id: 'libre', label: 'Actividad libre…', sub: 'Escribe lo que vas a hacer', icon: 'timer' }, ...items];
      },
    });
    // el cuadro de búsqueda ya se cerró: «Actividad libre» pregunta el nombre
    if (!choice) return null;
    if (choice.id === 'libre') {
      typed = await uiPrompt('Actividad libre', { label: '¿Qué vas a hacer?', placeholder: 'Ordenar el escritorio', confirmLabel: 'Empezar' });
      if (!typed?.trim()) return null;
      return start({ titulo: typed.trim().slice(0, 200), pomodoro });
    }
    return start({ item_id: choice.id, pomodoro });
  }

  /* ---------- Carga, latido y sincronía ---------- */
  async function load() {
    try { adopt(await api('/api/contador', { quiet: true })); } catch { return; }
    paint();
    beat();
  }
  // Latido: cada minuto con la pestaña visible y el contador en marcha («seguimos aquí» para el servidor)
  function beat() {
    clearInterval(beatTimer);
    beatTimer = null;
    if (cur?.estado !== 'marcha') return;
    beatTimer = setInterval(async () => {
      if (document.hidden || cur?.estado !== 'marcha') return;
      try { adopt(await api('/api/contador/latido', { method: 'POST', quiet: true })); } catch { return; }
      paint();
    }, 60000);
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-run]');
    if (!b || !b.closest('.topstrip')) return;
    const act = b.dataset.run;
    if (act === 'pausar') pause();
    else if (act === 'seguir') resume();
    else if (act === 'recuperar') call('recuperar');
    else if (act === 'completar') complete();
    else if (act === 'quitar') stop();
    else if (act === 'cambiar') pick();
    else if (act === 'foco') window.Concentracion?.abrir();
    else if (act === 'pomodoro') pomodoro(cur?.pomodoro ? { apagar: true } : undefined);
    else if (act === 'seguir-hoy') { try { localStorage.setItem('contador-visto', String(reciente.id)); } catch {} start({ item_id: reciente.item_id }); }
    else if (act === 'visto') { try { localStorage.setItem('contador-visto', String(reciente?.id)); } catch {} paint(); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  onDataChange(/^\/api\/contador/, load);

  const isRunning = (id) => !!cur && cur.item_id === id;
  function chip(it) {
    const live = isRunning(it.id);
    const sec = (it.tiempo_s || 0);
    return `<span class="il-chip tabular${live ? ' il-timer-live' : ''}" title="${live ? 'En marcha ahora' : 'Tiempo registrado con el contador'}">${icon('timer', 'icon-sm')}${live ? (cur.estado === 'marcha' ? 'En marcha' : 'En pausa') : human(sec)}</span>`;
  }

  window.Timer = { start, pause, resume, complete, stop, pick, load, isRunning, chip, elapsed, fase, pomodoro, human, clock, get current() { return cur; } };
  load();
})();
