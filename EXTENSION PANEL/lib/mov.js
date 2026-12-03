/* ==========================================================================
   lib/mov.js — movimiento de la extensión (window.Mov), con la misma regla que el Panel (DESIGN.md «Movimiento»,
   static/js/movimiento.js): responde a un gesto o a un cambio de datos, nunca ambiental ni en bucle; lo que confirma
   un gesto puede llevar muelle (hasta ~600 ms), fundidos y salidas ≤ 260 ms sin rebote; nada bloquea el clic
   siguiente; con «reducir movimiento», estado final directo. Solo WAAPI y CSS (sin dependencias, sin rAF vivo).

     Mov.reduce()                     → true con «reducir movimiento» (o sin Element.animate)
     Mov.ease(nombre)                 → curva de ui.css (--spring, --spring-suave, --spring-bote, --ease-out-expo)
     Mov.pill(grupo)                  → píldora que se desliza con muelle hasta el botón elegido de un .segmented
     Mov.toggle(el, abrir)            → abre (altura + fundido, 220 ms) o cierra (160 ms) una zona con `hidden`
     Mov.details(det)                 → lo mismo para un <details> (al pulsar su <summary>)
     Mov.enter(el)                    → lo nuevo entra (sube 10 px y aparece, 240 ms)
     Mov.stagger(els)                 → la misma entrada en cascada (tope de 12)
     Mov.leave(el)                    → sale hacia la derecha y cierra su hueco; devuelve una promesa
     Mov.swap(el)                     → el texto cambiado aparece desde abajo (cambio de datos)
     Mov.pop(el)                      → pequeño bote de confirmación (icono, punto, chip)
     Mov.shake(el)                    → temblor corto (error)
     Mov.tick()                       → <svg> de ✓ cuyo trazo se dibuja
     Mov.done(boton, texto)           → el botón confirma: su icono pasa a ✓ dibujado y la etiqueta rueda a `texto`
   ========================================================================== */
(function () {
  'use strict';

  const mq = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const reduce = () => mq.matches || !Element.prototype.animate;
  const FALLBACK = {
    '--spring': 'cubic-bezier(0.34, 1.3, 0.64, 1)',
    '--spring-suave': 'cubic-bezier(0.3, 1.1, 0.5, 1)',
    '--spring-bote': 'cubic-bezier(0.34, 1.7, 0.64, 1)',
    '--ease-out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
    '--ease-out': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  };
  const linearOk = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)');
  function ease(name) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (!v || (!linearOk && v.startsWith('linear('))) return FALLBACK[name] || 'ease-out';
    return v;
  }
  const anim = (el, frames, opts) => {
    if (!el || reduce()) return null;
    try { return el.animate(frames, { fill: 'none', ...opts }); } catch { return null; }
  };

  /* ---------- Píldora deslizante del control segmentado (se recorta con clip-path: solo se anima eso) ---------- */
  function pill(group) {
    if (!group || group.querySelector(':scope > .seg-pill')) return;
    const p = document.createElement('span');
    p.className = 'seg-pill';
    p.setAttribute('aria-hidden', 'true');
    group.prepend(p);
    group.classList.add('has-pill');
    const sel = () => group.querySelector('[aria-selected="true"], [aria-pressed="true"]');
    let first = true;
    const place = () => {
      const b = sel();
      const W = group.clientWidth;
      if (!b || !W) { p.style.opacity = '0'; return; }
      const g = group.getBoundingClientRect(), r = b.getBoundingClientRect();
      const left = r.left - g.left - group.clientLeft, right = W - (left + r.width);
      p.style.clipPath = `inset(0 ${Math.max(0, right - 3)}px 0 ${Math.max(0, left - 3)}px round 5px)`;
      p.style.opacity = '1';
      if (first) { p.style.transition = 'none'; void p.offsetWidth; p.style.transition = ''; first = false; }
    };
    // al cambiar la selección viaja con muelle; al cambiar de tamaño (o al dejar de estar oculto) se coloca sin más
    new MutationObserver(place).observe(group, { subtree: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed'] });
    if (window.ResizeObserver) new ResizeObserver(() => { first = true; place(); }).observe(group);
    place();
  }

  /* ---------- Abrir y cerrar una zona: altura + fundido (como ui.js en el Panel) ---------- */
  const running = new WeakMap();
  function toggle(el, open, after) {
    if (!el) return;
    running.get(el)?.cancel();
    running.delete(el);
    if (reduce() || open === !el.hidden) { el.hidden = !open; after?.(); return; }
    if (open) {
      el.hidden = false;
      const h = el.offsetHeight;
      const a = anim(el, [{ height: '0px', opacity: 0, overflow: 'hidden' }, { height: h + 'px', opacity: 1, overflow: 'hidden' }],
        { duration: 220, easing: ease('--ease-out-expo') });
      if (a) { running.set(el, a); a.onfinish = () => running.delete(el); }
      after?.();
    } else {
      const h = el.offsetHeight;
      const a = anim(el, [{ height: h + 'px', opacity: 1, overflow: 'hidden' }, { height: '0px', opacity: 0, overflow: 'hidden' }],
        { duration: 160, easing: ease('--ease-out') });
      if (!a) { el.hidden = true; after?.(); return; }
      running.set(el, a);
      a.onfinish = () => { running.delete(el); el.hidden = true; after?.(); };
    }
  }
  function details(det) {
    const sum = det?.querySelector(':scope > summary');
    if (!sum) return;
    sum.addEventListener('click', (e) => {
      if (reduce()) return;
      e.preventDefault();
      const body = [...det.children].filter((c) => c !== sum);
      if (!det.open) {
        det.open = true;
        body.forEach((c) => { const h = c.offsetHeight;
          anim(c, [{ height: '0px', opacity: 0, marginTop: '0px', overflow: 'hidden' }, { height: h + 'px', opacity: 1, overflow: 'hidden' }],
            { duration: 220, easing: ease('--ease-out-expo') }); });
      } else {
        const anims = body.map((c) => anim(c, [{ height: c.offsetHeight + 'px', opacity: 1, overflow: 'hidden' },
          { height: '0px', opacity: 0, marginTop: '0px', overflow: 'hidden' }], { duration: 160, easing: ease('--ease-out'), fill: 'forwards' }));
        Promise.all(anims.map((a) => a?.finished.catch(() => {}))).then(() => { det.open = false; anims.forEach((a) => a?.cancel()); });
      }
    });
  }

  /* ---------- Entradas, salidas y cambios ---------- */
  const enter = (el, delay = 0) => anim(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
    { duration: 240, delay, easing: ease('--ease-out-expo'), fill: 'backwards' });
  const stagger = (els, step = 22) => [...els].slice(0, 12).forEach((el, i) => enter(el, i * step));
  function leave(el) {
    if (!el || reduce()) return Promise.resolve();
    const h = el.offsetHeight;
    const a = anim(el, [
      { opacity: 1, transform: 'none', height: h + 'px', offset: 0 },
      { opacity: 0, transform: 'translateX(28px)', height: h + 'px', offset: 0.55 },
      { opacity: 0, transform: 'translateX(28px)', height: '0px', minHeight: '0px', overflow: 'hidden' },
    ], { duration: 320, easing: ease('--ease-out'), fill: 'forwards' });
    return a ? a.finished.catch(() => {}) : Promise.resolve();
  }
  const swap = (el) => anim(el, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
    { duration: 200, easing: ease('--ease-out-expo') });
  const pop = (el, from = 0.6) => anim(el, [{ transform: `scale(${from})` }, { transform: 'scale(1)' }],
    { duration: 420, easing: ease('--spring-bote') });
  const shake = (el) => anim(el, [0, -5, 5, -4, 3, -1, 0].map((x) => ({ transform: `translateX(${x}px)` })),
    { duration: 320, easing: 'ease-out' });

  function tick() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'icon tick-draw' + (reduce() ? '' : ' is-drawing'));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M20 6 9 17l-5-5');
    path.setAttribute('pathLength', '1');
    svg.append(path);
    return svg;
  }

  // El botón confirma lo hecho: ✓ dibujado en lugar del icono y la etiqueta nueva rueda desde abajo
  function done(btn, text) {
    if (!btn) return;
    btn.classList.add('is-done');
    btn.querySelector('svg')?.replaceWith(tick());
    const label = document.createElement('span');
    label.className = 'btn-label';
    label.textContent = text;
    [...btn.childNodes].forEach((n) => { if (n.nodeType === 3) n.remove(); });
    btn.querySelector('.btn-label')?.remove();
    btn.append(label);
    anim(label, [{ opacity: 0, transform: 'translateY(60%)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: ease('--spring') });
  }

  window.Mov = { reduce, ease, pill, toggle, details, enter, stagger, leave, swap, pop, shake, tick, done };
})();
