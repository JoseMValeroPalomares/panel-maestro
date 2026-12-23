/* ==========================================================================
   pregunta.js — «¿Cuento este rato como estudio?» dentro de la página (2.13).
   Lo inyecta background.js solo en una web con modo «preguntar» y con permiso
   (las de la universidad se piden en las opciones). Una tarjeta pequeña en una
   esquina, en un Shadow DOM para que la página no la toque ni la toquemos.
   ========================================================================== */
(function () {
  'use strict';
  if (window.__panelPregunta) return;
  window.__panelPregunta = true;
  let host = null;

  function cerrar() { host?.remove(); host = null; }
  function responder(si, siempre) {
    browser.runtime.sendMessage({ type: 'tiempo-respuesta', si, siempre }).catch(() => {});
    cerrar();
  }

  function mostrar({ etiqueta, host: web }) {
    cerrar();
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;';
    const root = host.attachShadow({ mode: 'closed' });
    const oscuro = matchMedia('(prefers-color-scheme: dark)').matches;
    // Sin innerHTML (Firefox lo avisa): la hoja de estilo como texto y la tarjeta nodo a nodo
    const h = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
    const estilo = h('style');
    estilo.textContent = `
      :host { all: initial; }
      .c { font: 14px/1.4 system-ui, sans-serif; width: 300px; padding: 14px; border-radius: 12px; box-shadow: 0 8px 30px rgba(0,0,0,.28);
           background: ${oscuro ? '#1e1e2e' : '#ffffff'}; color: ${oscuro ? '#cdd6f4' : '#1f2328'}; border: 1px solid ${oscuro ? '#45475a' : '#d0d7de'};
           animation: e .22s cubic-bezier(.16,1,.3,1); }
      @keyframes e { from { opacity: 0; transform: translateY(8px); } }
      @media (prefers-reduced-motion: reduce) { .c { animation: none; } }
      p { margin: 0 0 10px; } strong { font-weight: 650; }
      .s { font-size: 12px; opacity: .75; margin: -6px 0 10px; }
      .b { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      button { font: inherit; font-weight: 600; min-height: 32px; padding: 0 12px; border-radius: 8px; border: 0; cursor: pointer;
               background: ${oscuro ? '#313244' : '#eaeef2'}; color: inherit; }
      button:hover { filter: brightness(${oscuro ? 1.15 : 0.95}); }
      button.si { background: ${oscuro ? '#89b4fa' : '#0969da'}; color: ${oscuro ? '#11111b' : '#ffffff'}; }
      button:focus-visible { outline: 2px solid ${oscuro ? '#89b4fa' : '#0969da'}; outline-offset: 2px; }
      label { display: flex; gap: 6px; align-items: center; font-size: 12px; margin-top: 10px; cursor: pointer; }
    `;
    const sm = h('input', { type: 'checkbox', className: 'sm' });
    const si = h('button', { type: 'button', className: 'si' }, 'Sí, cuenta');
    const no = h('button', { type: 'button', className: 'no' }, 'No');
    const card = h('div', { className: 'c' },
      h('p', {}, '¿Cuento este rato en ', h('strong', {}, String(web || '')), ' como ', h('strong', {}, String(etiqueta || 'estudio')), '?'),
      h('p', { className: 's' }, 'Panel · tiempo automático. Si dices que sí, cuenta mientras sigas aquí.'),
      h('div', { className: 'b' }, si, no),
      h('label', {}, sm, ' No volver a preguntar en esta web'));
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Tiempo automático del Panel');
    root.append(estilo, card);
    const siempre = () => sm.checked;
    si.addEventListener('click', () => responder(true, siempre()));
    no.addEventListener('click', () => responder(false, siempre()));
    root.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') cerrar(); });
    document.documentElement.appendChild(host);
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'tiempo-pregunta') mostrar(msg);
    if (msg?.type === 'tiempo-cerrar') cerrar();
  });
})();
