/* ==========================================================================
   simulacion.js — los bloques ```sim de las notas (window.Simulacion)

   Simulacion.html(código)            el recuadro, parado, para meter en el HTML de la nota
   Simulacion.pintar(el, html, opts)  pone el HTML de la nota en `el` SIN reiniciar las simulaciones en marcha cuyo
                                      código no ha cambiado (guardar o escribir al lado repinta la nota entera);
                                      opts.auto: arrancan solas al llegar a la vista

   Cada una corre en un <iframe sandbox> sobre /sim (core/sim.html), que le da el tema, mide su altura y para el tiempo
   de verdad en la pausa. Aquí: arrancar, pausar, reiniciar, ampliar y enseñar sus errores. Fuera de la vista se pausan
   solas. Con «reducir movimiento» no arranca ninguna hasta que se pide.
   ========================================================================== */
(function () {
  'use strict';
  const codigos = new Map();  // id del recuadro → código
  const alturas = new Map();  // código → última altura, para que al volver a abrir la nota no dé saltos
  const ALTO = 260, ALTO_MIN = 80, ALTO_MAX = 1600;
  let seq = 0;

  const tituloDe = (codigo) => {
    const t = codigo.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1];
    return t ? (new DOMParser().parseFromString(t, 'text/html').documentElement.textContent || '').trim().slice(0, 120) : '';
  };
  const boton = (accion, texto, ico) => `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-sim="${accion}" aria-label="${texto}" title="${texto}">${icon(ico, 'icon-sm')}</button>`;

  function html(codigo) {
    const id = `sim-${++seq}`;
    codigos.set(id, codigo);
    const titulo = tituloDe(codigo) || 'Simulación interactiva';
    return `<div class="sim-widget" id="${id}" role="group" aria-label="${escapeHtml(titulo)}">
      <div class="sim-header">${icon('circle-play', 'icon-sm')}<span class="sim-title">${escapeHtml(titulo)}</span>
        <span class="sim-actions" hidden>${boton('pausa', 'Pausar', 'pause')}${boton('reiniciar', 'Reiniciar', 'rotate-ccw')}${boton('ampliar', 'Ampliar', 'maximize-2')}</span></div>
      <p class="sim-error" role="status" hidden></p>
      <div class="sim-frame-wrap" style="height:${alturas.get(codigo) || ALTO}px">
        <button type="button" class="sim-start" data-sim="iniciar">${icon('play')}<span>Iniciar</span></button></div></div>`;
  }

  /* ---------- Tema ---------- */
  function tema() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    return { oscuro: cs.colorScheme.trim() !== 'light', vars: {
      fondo: v('--bg'), panel: v('--bg-elev-2'), texto: v('--text'), tenue: v('--text-2'), linea: v('--separator-strong'),
      acento: v('--accent'), 'sobre-acento': v('--text-on-accent'),
      azul: v('--cat-1'), verde: v('--cat-2'), naranja: v('--cat-3'), morado: v('--cat-4'), rojo: v('--cat-7'),
    } };
  }

  /* ---------- Arrancar, pausar, ampliar ---------- */
  const marco = (w) => w.querySelector('iframe');
  const decir = (w, msg) => marco(w)?.contentWindow?.postMessage(msg, '*');  // origen opaco: no hay otro destino posible

  function iniciar(w) {
    let f = marco(w);
    if (!f) {
      f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts');
      f.title = w.getAttribute('aria-label');
      w.querySelector('.sim-frame-wrap').replaceChildren(f);
      w.querySelector('.sim-actions').hidden = false;
      w.classList.add('is-on');
      vista.observe(w);
    }
    w.querySelector('.sim-error').hidden = true;
    f.src = `/sim?r=${Date.now()}`;  // recargarlo es reiniciarla
    w._pausada = false;
    pintaPausa(w);
  }
  function pintaPausa(w) {
    const b = w.querySelector('[data-sim="pausa"]'), t = w._pausada ? 'Seguir' : 'Pausar';
    b.innerHTML = icon(w._pausada ? 'play' : 'pause', 'icon-sm');
    b.setAttribute('aria-label', t);
    if (b.title) b.title = t; else b.dataset.tip = t;
    w.classList.toggle('is-paused', !!w._pausada);
  }
  const aplicaPausa = (w) => decir(w, { type: 'sim-pausa', si: !!w._pausada || !!w._fuera });

  let ampliada = null;
  function ampliar(w, si) {
    if (si && ampliada && ampliada !== w) ampliar(ampliada, false);
    ampliada = si ? w : null;
    w.classList.toggle('is-max', si);
    document.documentElement.classList.toggle('sim-max-open', si);
    const b = w.querySelector('[data-sim="ampliar"]'), t = si ? 'Volver a la nota' : 'Ampliar';
    b.innerHTML = icon(si ? 'minimize-2' : 'maximize-2', 'icon-sm');
    b.setAttribute('aria-label', t);
    if (b.title) b.title = t; else b.dataset.tip = t;
    requestAnimationFrame(() => decir(w, { type: 'sim-ampliar', si }));
    b.focus({ preventScroll: true });
  }

  // Fuera de la vista se paran: no gastan y al volver siguen donde estaban
  const vista = new IntersectionObserver((es) => es.forEach((e) => {
    const w = e.target;
    if (!w.isConnected) { vista.unobserve(w); return; }
    w._fuera = !e.isIntersecting && !w.classList.contains('is-max');
    aplicaPausa(w);
  }));
  const llegada = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    llegada.unobserve(e.target);
    if (e.target.isConnected && !marco(e.target)) iniciar(e.target);
  }), { rootMargin: '160px' });

  /* ---------- Repintar la nota sin reiniciarlas ---------- */
  function pintar(el, contenido, { auto = false } = {}) {
    const t = document.createElement('template');
    t.innerHTML = contenido;
    const vivas = [...el.children].filter((n) => n.classList.contains('sim-widget') && marco(n));
    const nuevas = [...t.content.children].filter((n) => n.classList.contains('sim-widget'));
    const pares = new Map();  // nueva → la que ya corre, en el mismo orden (un iframe que se mueve se reinicia)
    let desde = 0;
    nuevas.forEach((n) => {
      const i = vivas.findIndex((v, k) => k >= desde && codigos.get(v.id) === codigos.get(n.id));
      if (i < 0) return;
      pares.set(n, vivas[i]);
      codigos.delete(n.id);
      desde = i + 1;
    });
    const quedan = new Set(pares.values());
    if (ampliada && el.contains(ampliada) && !quedan.has(ampliada)) ampliar(ampliada, false);
    el.querySelectorAll('.sim-widget').forEach((w) => { if (!quedan.has(w)) codigos.delete(w.id); });
    [...el.childNodes].forEach((n) => { if (!quedan.has(n)) n.remove(); });
    let ancla = el.firstChild;  // todo lo nuevo entra alrededor de las que se quedan, que no se mueven
    [...t.content.childNodes].forEach((n) => {
      const viva = pares.get(n);
      if (viva) ancla = viva.nextSibling;
      else el.insertBefore(n, ancla);
    });
    if (auto && !window.Mov?.reduce?.()) el.querySelectorAll('.sim-widget').forEach((w) => { if (!marco(w)) llegada.observe(w); });
  }

  /* ---------- Eventos ---------- */
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sim]'), w = b?.closest('.sim-widget');
    if (!w) return;
    if (b.dataset.sim === 'iniciar' || b.dataset.sim === 'reiniciar') iniciar(w);
    else if (b.dataset.sim === 'pausa') { w._pausada = !w._pausada; pintaPausa(w); aplicaPausa(w); }
    else if (b.dataset.sim === 'ampliar') ampliar(w, !w.classList.contains('is-max'));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !ampliada) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    ampliar(ampliada, false);
  }, true);
  // Ampliada tapa la nota: el foco no puede acabar en un botón que no se ve
  document.addEventListener('focusin', (e) => {
    if (ampliada && !ampliada.contains(e.target) && !document.querySelector('dialog[open]')) ampliada.querySelector('[data-sim="pausa"]').focus();
  });
  window.addEventListener('message', (e) => {
    const tipo = e.data?.type;
    if (typeof tipo !== 'string' || !tipo.startsWith('sim-')) return;
    const f = [...document.querySelectorAll('.sim-widget iframe')].find((x) => x.contentWindow === e.source);
    const w = f?.closest('.sim-widget');
    if (!w) return;
    if (tipo === 'sim-ready') {
      const code = codigos.get(w.id);
      if (code != null) e.source.postMessage({ type: 'sim-run', code, tema: tema() }, '*');
    } else if (tipo === 'sim-listo') {
      aplicaPausa(w);
      if (w.classList.contains('is-max')) decir(w, { type: 'sim-ampliar', si: true });
    } else if (tipo === 'sim-resize') {
      const h = Math.min(Math.max(Number(e.data.height) || ALTO, ALTO_MIN), ALTO_MAX);
      alturas.set(codigos.get(w.id), h);
      w.querySelector('.sim-frame-wrap').style.height = `${h}px`;
    } else if (tipo === 'sim-error') {
      const p = w.querySelector('.sim-error');
      p.hidden = false;
      p.textContent = `La simulación ha fallado: ${String(e.data.mensaje || '').slice(0, 300)}`;
    } else if (tipo === 'sim-escape' && ampliada === w) ampliar(w, false);
  });
  document.addEventListener('themechange', () => {
    const t = tema();
    document.querySelectorAll('.sim-widget.is-on').forEach((w) => decir(w, { type: 'sim-tema', tema: t }));
  });

  window.Simulacion = { html, pintar, get codigos() { return codigos; } };
})();
