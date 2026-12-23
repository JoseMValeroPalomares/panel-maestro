/* ==========================================================================
   concentracion.js — vista de concentración (window.Concentracion): lo que está en marcha, a pantalla completa.
     Concentracion.abrir()   con el contador en marcha (timer.js); si no hay nada, pregunta con qué empezar
   Solo el reloj (la esfera del pomodoro o el tiempo que llevas), el título, sus subtareas para ir marcándolas y el
   sonido de ambiente (ambiente.js). El fondo toma el color de la fase. Espacio = pausar o seguir; Esc = salir (el
   contador sigue). Mientras está abierta y en marcha, la pantalla no se apaga (Wake Lock, donde lo haya).
   ========================================================================== */
(function () {
  'use strict';
  const esc = (s) => escapeHtml(String(s ?? ''));
  let dlg = null, esfera = null, reloj = 0, despierta = null, clave = '';
  const q = (s) => dlg.querySelector(s);
  const abierta = () => !!dlg?.open;

  function crear() {
    dlg = document.createElement('dialog');
    dlg.className = 'modal foco';
    dlg.id = 'focoModal';
    dlg.setAttribute('aria-labelledby', 'focoTitulo');
    dlg.innerHTML = `<div class="foco-cab"><span class="foco-fase" data-foco-fase></span>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Salir de la concentración" title="Salir (Esc); el contador sigue">${icon('minimize-2')}</button></div>
      <div class="foco-centro">
        <div data-foco-esfera hidden></div>
        <div class="foco-reloj tabular" data-foco-reloj role="timer" aria-live="off" hidden></div>
        <h2 id="focoTitulo"></h2>
        <p class="foco-sub small muted tabular" data-foco-sub></p>
        <div class="foco-botones" data-foco-botones></div>
        <ul class="foco-pasos" data-foco-pasos aria-label="Subtareas"></ul>
      </div>
      <div class="foco-pie">
        <div class="foco-amb" role="group" aria-label="Sonido de ambiente">${[{ id: '', nombre: 'Silencio', icono: 'volume-x' }, ...Ambiente.LISTA].map((a) =>
    `<button type="button" class="chip" data-amb="${a.id}" aria-pressed="false">${icon(a.icono, 'icon-sm')}${a.nombre}</button>`).join('')}</div>
        <label class="foco-vol">${icon('volume-2', 'icon-sm')}<span class="sr-only">Volumen del ambiente</span><input type="range" class="rango" min="0" max="100" step="5" data-foco-vol></label>
      </div>`;
    document.body.append(dlg);
    wireAllDialogs(document.body);
    dlg.addEventListener('click', alPulsar);
    dlg.addEventListener('keydown', (e) => {
      if (e.key !== ' ' || e.target.closest('button, input, a')) return;
      e.preventDefault();
      alternar();
    });
    q('[data-foco-vol]').addEventListener('input', (e) => Ambiente.volumen(e.target.value));
  }

  const alternar = () => (Timer.current?.estado === 'marcha' ? Timer.pause() : Timer.resume());
  function leer() {
    const s = Timer.current, f = s && Timer.fase(s);
    return f ? { fase: f.fase, queda: f.queda, total: f.total, run: s.estado === 'marcha' ? 'running' : 'paused' } : null;
  }

  function pintar() {
    if (!abierta()) return;
    const s = Timer.current;
    if (!s) { closeModal(dlg); return; }  // completada o quitada, aquí o en otro sitio
    const f = Timer.fase(s), marcha = s.estado === 'marcha';
    dlg.dataset.fase = !marcha ? 'pausa' : f?.fase || 'trabajo';
    q('[data-foco-fase]').textContent = !marcha ? 'En pausa' : f ? (f.fase === 'descanso' ? 'Descanso' : `Trabajo · vuelta ${f.vuelta}`) : 'En marcha';
    q('#focoTitulo').textContent = s.titulo;
    const cajaEsfera = q('[data-foco-esfera]');
    cajaEsfera.hidden = !f;
    q('[data-foco-reloj]').hidden = !!f;
    if (f) { esfera ||= Esfera.mount(cajaEsfera, leer); esfera.estado(marcha ? 'running' : 'paused'); }
    // Los botones solo se rehacen si cambian (si no, se perdería el foco)
    const k = `${s.id}|${s.estado}|${!!f}|${s.tipo}`;
    if (k !== clave) {
      clave = k;
      const enfocado = document.activeElement?.dataset?.foco;
      q('[data-foco-botones]').innerHTML = `<button type="button" class="btn btn-lg btn-primary" data-foco="alternar">${icon(marcha ? 'pause' : 'play')}${marcha ? 'Pausar' : 'Seguir'}</button>
        ${s.tipo !== 'libre' ? `<button type="button" class="btn btn-lg" data-foco="completar">${icon('check')}Completar</button>` : ''}
        <button type="button" class="btn btn-lg btn-ghost" data-foco="pomodoro">${icon(f ? 'timer-off' : 'hourglass')}${f ? 'Quitar pomodoro' : 'Pomodoro'}</button>`;
      if (enfocado) q(`[data-foco="${enfocado}"]`)?.focus();
    }
    pintarPasos(s);
    dlg.querySelectorAll('[data-amb]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.amb === Ambiente.tipo)));
    q('[data-foco-vol]').value = Ambiente.vol;
    q('.foco-vol').hidden = !Ambiente.tipo;
    tic();
    vigilia(marcha);
  }
  function pintarPasos(s) {
    const pasos = s.item_id && ['tarea', 'idea'].includes(s.tipo) ? (Items.children(s.item_id) || []) : [];
    const html = pasos.map((p) => `<li><label class="foco-paso${p.done ? ' is-done' : ''}"><input type="checkbox" class="checkbox" data-paso="${p.id}" ${p.done ? 'checked' : ''}><span>${esc(p.text.split('\n')[0])}</span></label></li>`).join('');
    const ul = q('[data-foco-pasos]');
    if (ul._html === html) return;
    const enfocado = document.activeElement?.dataset?.paso;
    ul._html = html; ul.innerHTML = html; ul.hidden = !html;
    if (enfocado) ul.querySelector(`[data-paso="${enfocado}"]`)?.focus({ preventScroll: true });
  }
  function tic() {
    const s = Timer.current;
    if (!s || document.hidden) return;
    const f = Timer.fase(s), total = Timer.elapsed();
    if (!f) Mov.roll(q('[data-foco-reloj]'), Timer.clock(total));
    q('[data-foco-sub]').textContent = f ? `${Timer.human(total)} en total` : s.prevista_min ? `de ${s.prevista_min} min previstos` : '';
  }
  // La pantalla encendida mientras se trabaja
  async function vigilia(si) {
    if (!si || !abierta()) { despierta?.release().catch(() => {}); despierta = null; return; }
    if (despierta || !navigator.wakeLock || document.hidden) return;
    try {
      const w = await navigator.wakeLock.request('screen');
      if (!abierta()) { w.release().catch(() => {}); return; }
      despierta = w;
      w.addEventListener('release', () => { if (despierta === w) despierta = null; });
    } catch { /* sin permiso o con poca batería */ }
  }

  function alPulsar(e) {
    const amb = e.target.closest('[data-amb]');
    if (amb) { Ambiente.elegir(amb.dataset.amb); pintar(); return; }
    const paso = e.target.closest('[data-paso]');
    if (paso) { Items.setDone(Number(paso.dataset.paso), paso.checked).catch(() => {}); return; }
    const que = e.target.closest('[data-foco]')?.dataset.foco;
    if (que === 'alternar') alternar();
    else if (que === 'completar') Timer.complete();
    else if (que === 'pomodoro') Timer.pomodoro(Timer.current?.pomodoro ? { apagar: true } : undefined);
  }

  async function abrir() {
    if (abierta()) return;
    if (!Timer.current && !await Timer.pick()) return;
    if (!Timer.current) return;
    if (!dlg) crear();
    clave = '';
    openModal(dlg, { onClose: () => { clearInterval(reloj); vigilia(false); }, focus: '[data-foco="alternar"]' });
    pintar();
    q('[data-foco="alternar"]').focus();
    clearInterval(reloj);
    reloj = setInterval(tic, 1000);
    Items.ready?.().then(pintar).catch(() => {});
  }

  ['timer:estado', 'timer:fase', 'items:changed', 'visibilitychange'].forEach((t) => document.addEventListener(t, pintar));
  window.Concentracion = { abrir };
})();
