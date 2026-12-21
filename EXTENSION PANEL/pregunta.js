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
    root.innerHTML = `<style>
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
    </style>
    <div class="c" role="dialog" aria-label="Tiempo automático del Panel">
      <p>¿Cuento este rato en <strong></strong> como <strong></strong>?</p>
      <p class="s">Panel · tiempo automático. Si dices que sí, cuenta mientras sigas aquí.</p>
      <div class="b"><button type="button" class="si">Sí, cuenta</button><button type="button" class="no">No</button></div>
      <label><input type="checkbox" class="sm"> No volver a preguntar en esta web</label>
    </div>`;
    const [w, e] = root.querySelectorAll('strong');
    w.textContent = web;
    e.textContent = String(etiqueta || 'estudio').toLowerCase();
    const siempre = () => root.querySelector('.sm').checked;
    root.querySelector('.si').addEventListener('click', () => responder(true, siempre()));
    root.querySelector('.no').addEventListener('click', () => responder(false, siempre()));
    root.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') cerrar(); });
    document.documentElement.appendChild(host);
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'tiempo-pregunta') mostrar(msg);
    if (msg?.type === 'tiempo-cerrar') cerrar();
  });
})();
