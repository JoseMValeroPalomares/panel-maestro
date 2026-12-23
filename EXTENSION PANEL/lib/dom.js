/* ==========================================================================
   lib/dom.js — construir DOM sin innerHTML (window.Dom). Firefox (addons-linter) avisa de cualquier asignación a
   innerHTML con valores dinámicos; así todo texto entra como texto y no hay nada que sanear.

     Dom.h('p', { className: 'hint', dataset: { k: 'v' }, 'aria-label': '…' }, 'texto', otroNodo)  → elemento
     Dom.icon('check', 'clase extra')  → <svg class="icon"><use href="icons.svg#i-check"/></svg>
     Dom.svg('circle', { cx: 1 })      → elemento SVG con sus atributos
   ========================================================================== */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k in el && !k.includes('-')) el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    el.append(...kids.flat().filter((x) => x != null && x !== false));
    return el;
  }

  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    el.append(...kids);
    return el;
  }

  function icon(name, cls = '') {
    const use = svg('use', { href: `icons.svg#i-${name}` });
    return svg('svg', { class: `icon ${cls}`.trim(), 'aria-hidden': 'true' }, use);
  }

  window.Dom = { h, svg, icon };
})();
