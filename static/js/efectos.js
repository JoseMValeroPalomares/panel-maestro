/* ==========================================================================
   efectos.js — efectos compartidos por todo el panel (window.Fx). Ver DESIGN.md «Movimiento» y docs/sonido-y-efectos.md.
     Fx.gesto                        último gesto: { id, x, y, at } (clic, tecla o soltar); de ahí salen chispas y sonido
     Fx.hecho(el)                    algo se ha completado: sonido + chispas, una sola vez por gesto (sin `el`, donde el gesto)
     Fx.logro(el)                    se ha completado TODO (anillo o barra al 100 %): acorde + confeti corto
     Fx.chispas(punto, { n, color }) · Fx.confeti(punto, { n })   punto: un elemento o { x, y }
     Fx.volar(desde, hasta, { color })   una bolita va de un sitio a otro y el destino la recibe con una onda
     Fx.barras()                     lo llama el observador: las barras de progreso crecen desde su valor anterior
   Lo que hace solo, en cualquier página, sin que ella haga nada:
     · toda barra de BARRAS que aparece o cambia crece (o encoge) desde lo que valía; la primera vez, desde cero
     · toda cifra con data-cifra="clave" rueda (Mov.roll) cuando su valor cambia al repintarse
     · un anillo de Mov.ring o una barra de avance que llega al 100 % por un gesto se celebra
   Las partículas van en un único <canvas> en la capa superior (por encima de los diálogos), sin tocar el clic, y solo
   existe mientras vuela algo. Con «reducir movimiento» o los efectos apagados en Ajustes no hay partículas; el sonido
   va aparte (sonido.js).
   ========================================================================== */
(function () {
  'use strict';
  const KEY = 'panel.efectos';
  const encendidos = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };
  const quieto = () => Mov.reduce() || !encendidos();
  const color = (nombre) => getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();

  /* ---------- El último gesto ---------- */
  const gesto = { id: 0, x: innerWidth / 2, y: innerHeight / 2, at: -1e6 };
  const centro = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  function apuntar(e) {
    let p = { x: e.clientX, y: e.clientY };
    // Teclado (o clic sin posición, el de Intro y Espacio): donde está el foco
    if (e.type === 'keydown' || (!e.clientX && !e.clientY)) {
      const f = document.activeElement;
      p = f && f !== document.body && f.getClientRects().length ? centro(f) : { x: innerWidth / 2, y: innerHeight / 2 };
    }
    const casilla = e.type === 'click' ? e.target.closest?.('.card-check, [type="checkbox"], [role="checkbox"]') : null;
    if (casilla?.getClientRects().length) p = centro(casilla);
    Object.assign(gesto, p, { id: gesto.id + 1, at: performance.now() });
  }
  ['click', 'keydown', 'pointerup'].forEach((t) => document.addEventListener(t, apuntar, true));
  const reciente = (ms = 4000) => performance.now() - gesto.at < ms;

  /* ---------- Partículas ---------- */
  let lienzo = null, g2 = null;
  const vivas = [];
  function abrirLienzo() {
    if (!lienzo) {
      lienzo = document.createElement('canvas');
      lienzo.className = 'fx-lienzo';
      lienzo.setAttribute('aria-hidden', 'true');
      if (lienzo.showPopover) lienzo.setAttribute('popover', 'manual');
      g2 = lienzo.getContext('2d');
    }
    if (!lienzo.isConnected) {
      const dpr = Math.min(2, devicePixelRatio || 1);
      lienzo.width = innerWidth * dpr; lienzo.height = innerHeight * dpr;
      g2.setTransform(dpr, 0, 0, dpr, 0, 0);
      document.body.append(lienzo);
      try { lienzo.showPopover?.(); } catch { /* sin capa superior: se queda con su z-index */ }
    }
  }
  function pintar(dt) {
    g2.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = vivas.length - 1; i >= 0; i--) {
      const p = vivas[i];
      p.t += dt;
      if (p.t < 0) continue;
      const k = p.t / p.vida;
      if (k >= 1) { vivas.splice(i, 1); continue; }
      const roce = Math.exp(-p.roce * dt);
      p.vx *= roce; p.vy = p.vy * roce + p.peso * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      g2.globalAlpha = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      g2.fillStyle = p.color;
      if (p.papel) {
        g2.save();
        g2.translate(p.x, p.y);
        g2.rotate(p.giro + p.t * p.vgiro);
        g2.scale(1, Math.cos(p.giro + p.t * p.vuelco));  // el papelito se vuelca al caer
        g2.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2);
        g2.restore();
      } else {
        g2.beginPath();
        g2.arc(p.x, p.y, p.r * (1 - k * 0.7), 0, Math.PI * 2);
        g2.fill();
      }
    }
    g2.globalAlpha = 1;
    if (vivas.length) return true;
    lienzo.remove();
    return false;
  }
  function soltar(ps) {
    if (!ps.length) return;
    const parado = !vivas.length;
    vivas.push(...ps);
    if (vivas.length > 220) vivas.splice(0, vivas.length - 220);
    abrirLienzo();
    if (parado) Mov.loop(pintar);
  }
  const punto = (p) => (p instanceof Element ? centro(p) : p || gesto);
  const azar = (a, b) => a + Math.random() * (b - a);

  function chispas(donde, { n = 8, color: c = color('--success') } = {}) {
    if (quieto()) return;
    const { x, y } = punto(donde), acento = color('--accent'), giro = Math.random() * Math.PI;
    soltar(Array.from({ length: n }, (_, i) => {
      const a = giro + (i / n) * Math.PI * 2 + azar(-0.2, 0.2), v = azar(150, 260);
      return { x: x + Math.cos(a) * 10, y: y + Math.sin(a) * 10, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        r: azar(1.6, 3), t: 0, vida: azar(0.38, 0.6), roce: 6, peso: 120, color: i % 3 ? c : acento };
    }));
  }
  const PAPEL = ['--tile-hoy', '--tile-calendario', '--tile-rutinas', '--tile-tareas', '--tile-inbox', '--tile-repaso', '--tile-comidas'];
  function confeti(donde, { n = 56 } = {}) {
    if (quieto()) return;
    const { x, y } = punto(donde), tonos = PAPEL.map(color).filter(Boolean);
    soltar(Array.from({ length: n }, (_, i) => {
      const a = -Math.PI / 2 + azar(-1.15, 1.15), v = azar(260, 720);
      return { papel: true, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: azar(3, 5.5), t: -azar(0, 0.06), vida: azar(0.9, 1.5),
        roce: 2.4, peso: 900, giro: azar(0, 6), vgiro: azar(-7, 7), vuelco: azar(6, 14), color: tonos[i % tonos.length] };
    }));
  }

  /* ---------- Completar ---------- */
  let hechoId = -1, logroAt = -1e6;
  function hecho(el) {
    if (!reciente(1500) || hechoId === gesto.id) return;  // solo por un gesto, y una vez por cada uno
    hechoId = gesto.id;
    window.Sonido?.play('hecho');
    // Seguidas, cada una suelta un poco más (la misma racha que se oye subir)
    chispas(el || gesto, { n: 7 + Math.min(8, (window.Sonido?.racha || 0) * 2) });
  }
  function logro(el) {
    const ahora = performance.now();
    if (!reciente() || ahora - logroAt < 2500) return;
    logroAt = ahora;
    const donde = el?.getClientRects?.().length ? centro(el) : { x: gesto.x, y: gesto.y };
    setTimeout(() => { window.Sonido?.play('logro', { x: donde.x }); confeti(donde); }, 260);  // tras el ✓, no encima
  }
  document.addEventListener('mov:completo', (e) => logro(e.target));  // Mov.ring al llegar a 1

  /* ---------- De un sitio a otro ---------- */
  function onda(el, c = color('--accent')) {
    if (!el || Mov.reduce()) return;
    el.animate([{ boxShadow: `0 0 0 0 color-mix(in srgb, ${c} 55%, transparent)` }, { boxShadow: '0 0 0 12px transparent' }], { duration: 520, easing: 'ease-out' });
    el.animate([{ scale: '0.86' }, { scale: '1' }], { duration: 460, easing: 'cubic-bezier(0.34, 1.7, 0.64, 1)' });
  }
  function volar(desde, hasta, { color: c = color('--accent') } = {}) {
    if (quieto() || !hasta?.getClientRects().length) return;
    const a = punto(desde), b = centro(hasta);
    const bola = document.createElement('span');
    bola.className = 'fx-bola';
    bola.setAttribute('aria-hidden', 'true');
    bola.style.background = c;
    if (bola.showPopover) bola.setAttribute('popover', 'manual');
    document.body.append(bola);
    try { bola.showPopover?.(); } catch { /* z-index */ }
    const alto = Math.min(120, Math.hypot(b.x - a.x, b.y - a.y) * 0.22);
    const pasos = Array.from({ length: 13 }, (_, i) => {  // un arco: recta + parábola
      const t = i / 12;
      return { translate: `${a.x + (b.x - a.x) * t - 7}px ${a.y + (b.y - a.y) * t - 4 * alto * t * (1 - t) - 7}px`, scale: `${1.5 - 0.8 * t}`, opacity: t > 0.9 ? 0.6 : 1 };
    });
    bola.animate(pasos, { duration: 520, easing: 'cubic-bezier(0.4, 0, 0.3, 1)', fill: 'forwards' }).finished
      .catch(() => {}).then(() => { bola.remove(); onda(hasta, c); });
  }

  /* ---------- Barras y cifras que recuerdan lo que valían ---------- */
  // De izquierda a derecha y, en COLUMNAS, de abajo arriba. AVANCE: las que se celebran al llenarse
  const COLUMNAS = '.ec-mbar > span, .rev-bar, .hoy-sem-bar';
  const AVANCE = '.pj-progress > span, .uni-bar > span, .hoy-proy .hoy-bar > span';
  const BARRAS = `${COLUMNAS}, ${AVANCE}, .hoy-bar > span, .ec-reparto > span, .ec-bar-track > span, .meter > span, .pj-sum-barra > i, .tm-barra > i, .rt-mapa-barra > i`;
  const DUENO = '[data-cat], [data-account], [data-id], [data-goto-month], [data-proyecto]';
  const vistas = new WeakSet(), valores = new Map(), cifras = new Map();

  // Qué barra es, aunque la página la haya vuelto a crear: su caja con id, su dueño o su nombre, y su orden entre iguales
  function claves(lista) {
    const cuenta = new Map();
    return lista.map((b) => {
      const d = b.closest(DUENO), quien = d ? JSON.stringify({ ...d.dataset }) : b.closest('[aria-label]')?.getAttribute('aria-label') || '';
      const base = `${b.parentElement.className}|${b.closest('[id]')?.id}|${quien}`;
      const n = (cuenta.get(base) || 0) + 1;
      cuenta.set(base, n);
      return `${base}|${n}`;
    });
  }
  function barras() {
    const todas = [...document.querySelectorAll(BARRAS)], ks = claves(todas);
    let k = 0;
    todas.forEach((b, i) => {
      if (vistas.has(b)) return;
      vistas.add(b);
      const columna = b.matches(COLUMNAS), ahora = parseFloat(columna ? b.style.height : b.style.width);
      if (Number.isNaN(ahora)) return;
      const antes = valores.get(ks[i]);
      valores.set(ks[i], ahora);
      if (antes === ahora) return;
      if (ahora >= 100 && antes < 100 && b.matches(AVANCE)) logro(b.parentElement);
      if (Mov.reduce() || !ahora) return;
      const r = b.getBoundingClientRect();
      if (!r.width && !r.height || r.bottom < 0 || r.top > innerHeight) return;
      const parte = (antes || 0) / ahora, eje = columna ? 'Y' : 'X';
      // Crecer se hace con un recorte (no deforma las esquinas); encoger, con la escala
      const tapado = `${((1 - parte) * 100).toFixed(1)}%`;
      const pasos = parte <= 1 ? [{ clipPath: columna ? `inset(${tapado} 0 0 0 round 3px)` : `inset(0 ${tapado} 0 0 round 3px)` }, { clipPath: 'inset(0 0 0 0 round 3px)' }]
        : [{ transform: `scale${eje}(${parte})`, transformOrigin: columna ? '50% 100%' : '0 50%' }, { transform: 'none', transformOrigin: columna ? '50% 100%' : '0 50%' }];
      b.animate(pasos, { duration: 560, delay: Math.min(k++, 12) * 28, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' });
    });
    document.querySelectorAll('[data-cifra]').forEach((c) => {
      if (vistas.has(c)) return;
      vistas.add(c);
      const ahora = c.textContent, antes = cifras.get(c.dataset.cifra);
      cifras.set(c.dataset.cifra, ahora);
      if (antes == null || antes === ahora) return;
      c.textContent = antes; c.dataset.rollValue = antes;
      Mov.roll(c, ahora);
    });
  }
  // Un repaso por fotograma como mucho, y solo si ha entrado HTML (el lienzo del Inbox repinta SVG sin parar)
  let pedido = 0;
  new MutationObserver((ms) => {
    if (pedido || !ms.some((m) => [...m.addedNodes].some((n) => n instanceof HTMLElement && !n.classList.contains('fx-lienzo')))) return;
    pedido = requestAnimationFrame(() => { pedido = 0; barras(); });
  }).observe(document.body, { childList: true, subtree: true });
  barras();

  /* ---------- Ajustes ---------- */
  const sw = document.getElementById('fxSwitch');
  if (sw) {
    sw.checked = encendidos();
    sw.addEventListener('change', () => {
      try { localStorage.setItem(KEY, sw.checked ? '1' : '0'); } catch { /* sin almacenamiento */ }
      if (sw.checked) confeti(sw, { n: 28 });
    });
  }

  window.Fx = { gesto, hecho, logro, chispas, confeti, volar, onda, barras, encendidos };
})();
