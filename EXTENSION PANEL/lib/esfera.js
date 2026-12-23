/* ==========================================================================
   esfera.js — el reloj del tiempo automático en el popup: la esfera del pomodoro del Panel (static/js/esfera.js),
   aquí contando hacia arriba.
     const e = Esfera.mount(box, leer)    pinta la esfera dentro de `box`
       leer() → { seg (s contados), total (s del objetivo; 0 = sin objetivo), etiqueta, run: 'running' | 'paused' }
     e.estado(run)   primera vez: el anillo se llena desde cero hasta lo contado; luego pausar/seguir respira
     e.pedir()       repintar ya
   El anillo es lo contado frente al objetivo (sin objetivo, da una vuelta por hora); los dígitos ruedan como un
   cuentakilómetros; la punta brilla y enciende la marca que tiene debajo. Al llegar al objetivo, un destello. Con
   «reducir movimiento», todo al instante. Ligero: a 60 cuadros solo durante una transición; contando, un cuadro
   por segundo; el brillo es un trazo ancho y translúcido (sin filtro de desenfoque, que obligaba a repintar).
   ========================================================================== */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const quieto = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // «m:ss» hasta la hora; luego «h:mm:ss»
  function reloj(s) {
    const t = Math.max(0, Math.floor(s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), ss = t % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }

  function mount(box, leer) {
    box.classList.add('esfera');
    box.setAttribute('role', 'img');
    // Todo con createElementNS / textContent (sin innerHTML: Firefox lo avisa y así no hay nada que sanear)
    const S = (tag, attrs) => Dom.svg(tag, attrs);
    const anillo = (cls) => S('circle', { class: cls, cx: 110, cy: 110, r: 92, pathLength: 1 });
    const glow = anillo('esfera-glow'), arc = anillo('esfera-arc'), head = anillo('esfera-head');
    const ticksG = S('g', { class: 'esfera-ticks' });
    const giro = S('g', { transform: 'rotate(-90 110 110)' });
    giro.append(glow, arc, head);
    const lienzo = S('svg', { class: 'esfera-svg', viewBox: '0 0 220 220', 'aria-hidden': 'true' });
    lienzo.append(ticksG, S('circle', { class: 'esfera-track', cx: 110, cy: 110, r: 92 }), giro);
    const timeEl = Dom.h('div', { className: 'esfera-time' });
    const phaseEl = Dom.h('div', { className: 'esfera-phase' });
    box.replaceChildren(lienzo, Dom.h('div', { className: 'esfera-inner', 'aria-hidden': 'true' }, timeEl, phaseEl));
    // 60 marcas por dentro del anillo; una de cada cinco, más larga
    const ticks = [];
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2, largo = i % 5 === 0;
      const l = document.createElementNS(NS, 'line');
      const r1 = largo ? 72 : 77, r2 = 82;
      l.setAttribute('x1', (110 + Math.cos(a) * r1).toFixed(2)); l.setAttribute('y1', (110 + Math.sin(a) * r1).toFixed(2));
      l.setAttribute('x2', (110 + Math.cos(a) * r2).toFixed(2)); l.setAttribute('y2', (110 + Math.sin(a) * r2).toFixed(2));
      if (largo) l.classList.add('is-long');
      ticksG.appendChild(l);
      ticks.push(l);
    }

    // Dígitos como tiras que ruedan: solo el que cambia, con el viejo saliendo por arriba
    let mostrados = '';
    function digitos(txt) {
      if (txt === mostrados) return;
      const tira = (...cs) => Dom.h('span', { className: 'esfera-dig' }, ...cs.map((c) => Dom.h('span', {}, c)));
      if (txt.length !== mostrados.length) {  // cambia la forma (al pasar de la hora): se rehace sin rodar
        timeEl.replaceChildren(...[...txt].map((c) => (c === ':' ? Dom.h('span', { className: 'esfera-colon' }, ':') : tira(c))));
        timeEl.classList.toggle('is-long', txt.length > 5);
        mostrados = txt;
        return;
      }
      const digs = [...timeEl.children];
      [...txt].forEach((c, i) => {
        const d = digs[i];
        if (c === mostrados[i] || !d.classList.contains('esfera-dig')) return;
        if (quieto()) { d.replaceChildren(Dom.h('span', {}, c)); return; }
        d.classList.remove('is-rolling');
        d.replaceChildren(Dom.h('span', {}, mostrados[i]), Dom.h('span', {}, c));
        void d.offsetWidth;  // reinicia la animación aunque ya estuviera rodando
        d.classList.add('is-rolling');
      });
      mostrados = txt;
    }
    timeEl.addEventListener('animationend', (e) => {
      const d = e.target.closest('.esfera-dig');
      if (d?.classList.contains('is-rolling')) { d.classList.remove('is-rolling'); d.replaceChildren(Dom.h('span', {}, d.lastElementChild.textContent)); }
    });

    // Lo animable: cuánto del anillo se ve (show: 0 → 1 al abrir) y cuánto brilla (glow)
    const vis = { show: 0, glow: 0 };
    const anims = new Map();
    function tween(key, to, ms, ease = (t) => 1 - Math.pow(1 - t, 3)) {
      if (quieto() || !ms) { vis[key] = to; anims.delete(key); pedir(); return; }
      anims.set(key, { from: vis[key], to, t0: performance.now(), ms, ease });
      pedir();
    }
    let ultimo = null, lleno = false, litAntes = -2;
    const puesto = new Map();  // último valor escrito de cada estilo: no se toca el DOM si no cambia
    const pon = (el, prop, v) => {
      const k = el.getAttribute('class') + prop;
      if (puesto.get(k) !== v) { puesto.set(k, v); el.style[prop] = v; }
    };
    function dibujar() {
      const s = leer();
      if (!s) return;
      ultimo = s;
      const total = s.total > 0 ? s.total : 3600;
      const frac = s.total > 0 ? Math.min(1, s.seg / total) : (s.seg % total) / total;
      const v = frac * vis.show;
      const dash = `${v.toFixed(4)} 1`;
      pon(arc, 'opacity', v < 0.003 ? '0' : '1');  // un trazo vacío con extremos redondos aún pintaría un punto
      pon(arc, 'strokeDasharray', dash);
      pon(glow, 'strokeDasharray', dash);
      pon(glow, 'opacity', v < 0.003 ? '0' : (vis.glow * 0.22).toFixed(2));
      const largo = Math.min(0.05, v);
      pon(head, 'strokeDasharray', `${largo.toFixed(4)} 1`);
      pon(head, 'strokeDashoffset', (-(v - largo)).toFixed(4));
      pon(head, 'opacity', (v > 0.002 && v < 0.999 ? Math.min(1, vis.glow) * 0.9 : 0).toFixed(2));
      const lit = vis.glow > 0.2 && v > 0.01 && v < 0.999 ? Math.round(v * 60) % 60 : -1;
      if (lit !== litAntes) {  // solo la marca que cambia, no las 60 en cada cuadro
        ticks[litAntes]?.classList.remove('is-lit');
        ticks[lit]?.classList.add('is-lit');
        litAntes = lit;
      }
      digitos(reloj(s.seg * vis.show));  // al abrir, los dígitos suben a la par que el anillo
      if (phaseEl.textContent !== (s.etiqueta || '')) phaseEl.textContent = s.etiqueta || '';
      // Al llegar al objetivo: un destello (también al abrir, cuando el anillo acaba de llenarse)
      const ahoraLleno = s.total > 0 && s.seg >= s.total && vis.show > 0.999;
      if (ahoraLleno && lleno === false && !quieto()) box.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(0.34, 1.7, 0.64, 1)' });
      lleno = ahoraLleno;
      box.classList.toggle('is-full', ahoraLleno);
      box.classList.toggle('is-paused', s.run === 'paused');
      const min = Math.floor(s.seg / 60);
      const label = `${min} min contados${s.total > 0 ? ` de ${Math.round(s.total / 60)}` : ''}${s.run === 'paused' ? ', en pausa' : ''}`;
      if (box.getAttribute('aria-label') !== label) box.setAttribute('aria-label', label);
    }
    /* Ritmo: a 60 cuadros solo mientras algo se anima (abrir, pausar, seguir). Contando sin más, el anillo avanza
       una fracción de píxel por segundo: basta con un cuadro justo cuando cambia el segundo (antes se repintaba la
       esfera entera, con su brillo, 60 veces por segundo mientras el popup estaba abierto). */
    let raf = 0, espera = 0;
    function cuadro(now) {
      raf = 0;
      for (const [k, a] of anims) {
        const t = Math.min(1, (now - a.t0) / a.ms);
        vis[k] = a.from + (a.to - a.from) * a.ease(t);
        if (t >= 1) anims.delete(k);
      }
      dibujar();
      if (!box.isConnected) return;
      if (anims.size) pedir();
      else if (ultimo?.run === 'running' && !document.hidden) {
        const resto = 1 - (ultimo.seg % 1);
        clearTimeout(espera);
        espera = setTimeout(pedir, Math.max(40, Math.round(resto * 1000) + 15));
      }
    }
    function pedir() { if (!raf && box.isConnected) raf = requestAnimationFrame(cuadro); }
    document.addEventListener('visibilitychange', pedir);

    let antes = null;
    function estado(nuevo) {
      const de = antes;
      antes = nuevo;
      if (de === null) {  // al abrir: el anillo se llena desde cero hasta lo contado y los dígitos le siguen
        tween('show', 1, 1100, (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2));
        tween('glow', nuevo === 'running' ? 1 : 0.35, 700);
        if (!quieto()) box.animate([{ transform: 'scale(0.9)', opacity: 0 }, { transform: 'scale(1.02)', opacity: 1 }, { transform: 'none', opacity: 1 }], { duration: 600, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
        return;
      }
      if (de === nuevo) return pedir();
      if (!quieto()) box.animate([{ transform: 'none' }, { transform: 'scale(1.03)' }, { transform: 'none' }], { duration: 600, easing: 'ease-in-out' });
      tween('glow', nuevo === 'running' ? 1 : 0.35, 500);
    }
    return { estado, pedir };
  }

  window.Esfera = { mount, reloj };
})();
