/* ==========================================================================
   esfera.js — esfera del pomodoro (window.Esfera), la que tenía Estudio, ahora común
     const e = Esfera.mount(box, leer)    pinta la esfera dentro de `box`
       leer() → { fase: 'trabajo' | 'descanso', queda (s), total (s), run: 'running' | 'paused' | 'stopped' }
       se llama en cada cuadro mientras corre (el tiempo lo calcula quien la usa: Hoy lo saca del contador)
     e.estado(run)   avisa de un cambio de estado (empezar llena el anillo, pausar respira una vez, parar lo vacía)
     e.pedir()       repintar ya (tras un cambio de datos)
   El anillo es el tiempo que queda de la fase y se dibuja en cada cuadro mientras corre (sin saltos de segundo en
   segundo); los dígitos ruedan. Con «reducir movimiento», todo al instante. Nada se anima en bucle: solo corre
   mientras el tiempo corre de verdad.
   ========================================================================== */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const quieto = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function mount(box, leer) {
    box.classList.add('esfera');
    box.setAttribute('role', 'img');
    box.innerHTML = `<svg class="esfera-svg" viewBox="0 0 220 220" aria-hidden="true">
        <g class="esfera-ticks"></g>
        <circle class="esfera-track" cx="110" cy="110" r="92"></circle>
        <g transform="rotate(-90 110 110)">
          <circle class="esfera-glow" cx="110" cy="110" r="92" pathLength="1"></circle>
          <circle class="esfera-arc" cx="110" cy="110" r="92" pathLength="1"></circle>
          <circle class="esfera-head" cx="110" cy="110" r="92" pathLength="1"></circle>
        </g>
      </svg>
      <div class="esfera-inner"><div class="esfera-time tabular"></div><div class="esfera-phase"></div></div>`;
    const q = (s) => box.querySelector(s);
    const arc = q('.esfera-arc'), glow = q('.esfera-glow'), head = q('.esfera-head'), timeEl = q('.esfera-time'), phaseEl = q('.esfera-phase');
    // 60 marcas por dentro del anillo; una de cada cinco, más larga
    const ticks = [];
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2, largo = i % 5 === 0;
      const l = document.createElementNS(NS, 'line');
      const r1 = largo ? 74 : 78, r2 = 82;
      l.setAttribute('x1', (110 + Math.cos(a) * r1).toFixed(2)); l.setAttribute('y1', (110 + Math.sin(a) * r1).toFixed(2));
      l.setAttribute('x2', (110 + Math.cos(a) * r2).toFixed(2)); l.setAttribute('y2', (110 + Math.sin(a) * r2).toFixed(2));
      if (largo) l.classList.add('is-long');
      q('.esfera-ticks').appendChild(l);
      ticks.push(l);
    }
    // Dígitos «mm:ss» como tiras que ruedan
    timeEl.innerHTML = '<span class="esfera-dig"><span>0</span></span><span class="esfera-dig"><span>0</span></span><span class="esfera-colon">:</span><span class="esfera-dig"><span>0</span></span><span class="esfera-dig"><span>0</span></span>';
    const digs = [...timeEl.querySelectorAll('.esfera-dig')];
    let mostrados = '0000';
    function digitos(txt) {
      if (txt === mostrados) return;
      digs.forEach((d, i) => {
        if (txt[i] === mostrados[i]) return;
        if (quieto()) { d.innerHTML = `<span>${txt[i]}</span>`; return; }
        d.classList.remove('is-rolling');
        d.innerHTML = `<span>${mostrados[i]}</span><span>${txt[i]}</span>`;
        void d.offsetWidth;  // reinicia la animación aunque ya estuviera rodando
        d.classList.add('is-rolling');
      });
      mostrados = txt;
    }
    timeEl.addEventListener('animationend', (e) => {
      const d = e.target.closest('.esfera-dig');
      if (d?.classList.contains('is-rolling')) { d.classList.remove('is-rolling'); d.innerHTML = `<span>${d.lastElementChild.textContent}</span>`; }
    });

    // Lo animable: cuánto anillo se ve encendido (show) y cuánto brilla (glow)
    const vis = { show: 0, glow: 0 };
    const anims = new Map();
    function tween(key, to, ms, ease = (t) => 1 - Math.pow(1 - t, 3)) {
      if (quieto() || !ms) { vis[key] = to; anims.delete(key); pedir(); return; }
      anims.set(key, { from: vis[key], to, t0: performance.now(), ms, ease });
      pedir();
    }
    let ultimo = null;
    function dibujar() {
      const s = leer();
      if (!s) return;
      ultimo = s;
      const frac = s.total > 0 ? Math.max(0, Math.min(1, s.queda / s.total)) : 0;
      const v = frac * vis.show;
      arc.style.opacity = v < 0.003 ? '0' : '1';  // un trazo vacío con extremos redondos aún pintaría un punto
      arc.style.strokeDasharray = `${v.toFixed(4)} 1`;
      glow.style.strokeDasharray = `${v.toFixed(4)} 1`;
      glow.style.opacity = v < 0.003 ? '0' : (vis.glow * 0.5).toFixed(3);
      const largo = Math.min(0.05, v);
      head.style.strokeDasharray = `${largo.toFixed(4)} 1`;
      head.style.strokeDashoffset = (-(v - largo)).toFixed(4);
      head.style.opacity = (v > 0.002 ? Math.min(1, vis.glow) * 0.9 : 0).toFixed(3);
      const lit = vis.glow > 0.2 && v > 0.01 ? Math.round(v * 60) % 60 : -1;
      ticks.forEach((t, i) => t.classList.toggle('is-lit', i === lit));
      // La cuenta atrás enseña el segundo en el que está: 25:00 hasta que pasa uno entero
      const sec = s.queda > 0 ? Math.ceil(s.queda - 1e-6) : 0;
      const mm = Math.floor(sec / 60);
      digitos(String(Math.min(99, mm)).padStart(2, '0') + String(sec % 60).padStart(2, '0'));
      box.dataset.fase = s.fase;
      const fase = s.fase === 'descanso' ? 'Descanso' : 'Trabajo';
      phaseEl.textContent = fase;
      box.setAttribute('aria-label', `${fase}: quedan ${mm} min${sec % 60 ? ` y ${sec % 60} s` : ''}${s.run === 'paused' ? ', en pausa' : ''}`);
    }
    let raf = 0;
    function cuadro(now) {
      raf = 0;
      for (const [k, a] of anims) {
        const t = Math.min(1, (now - a.t0) / a.ms);
        vis[k] = a.from + (a.to - a.from) * a.ease(t);
        if (t >= 1) anims.delete(k);
      }
      dibujar();
      if (!box.isConnected) return;
      if (anims.size || (ultimo?.run === 'running' && !document.hidden)) pedir();
    }
    function pedir() { if (!raf && box.isConnected) raf = requestAnimationFrame(cuadro); }
    document.addEventListener('visibilitychange', pedir);

    let antes = null;
    function estado(nuevo) {
      const de = antes;
      antes = nuevo;
      box.classList.toggle('is-paused', nuevo === 'paused');
      if (de === null) {  // primera vez: tal cual, sin animar
        vis.show = nuevo === 'stopped' ? 0 : 1;
        vis.glow = nuevo === 'running' ? 1 : nuevo === 'paused' ? 0.35 : 0;
        return pedir();
      }
      if (de === nuevo) return pedir();
      if (nuevo === 'running') {
        if (de === 'stopped') tween('show', 1, 900, (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2));
        else vis.show = 1;
        tween('glow', 1, 500);
        if (de === 'stopped' && !quieto()) box.animate([{ transform: 'scale(0.985)' }, { transform: 'scale(1.012)' }, { transform: 'none' }], { duration: 600, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      } else if (nuevo === 'paused') {
        if (!quieto()) box.animate([{ transform: 'none' }, { transform: 'scale(1.02)' }, { transform: 'none' }], { duration: 600, easing: 'ease-in-out' });
        tween('glow', 0.35, 500);
      } else {
        tween('show', 0, 500);
        tween('glow', 0, 400);
      }
    }
    return { estado, pedir };
  }

  window.Esfera = { mount };
})();
