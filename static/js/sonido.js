/* ==========================================================================
   sonido.js — los sonidos del panel (window.Sonido), sintetizados con Web Audio, sin archivos.
     Sonido.play(nombre, { tono, x })   suena si está encendido; `tono` sube el efecto en semitonos y `x` (píxeles) lo
                                        coloca de izquierda a derecha (si falta, donde fue el último gesto)
     Sonido.config() / Sonido.ajustar({ volumen, timbre, detalles })   volumen 0–100; timbre: cristal, madera, retro
     Sonido.escala(n)                   semitonos del grado n de la pentatónica (para subir paso a paso)
     Sonido.contexto()                  el AudioContext común (lo comparte ambiente.js), o null si aún no puede sonar
     Sonido.componer(ctx, salida, nombre, opts)   solo la partitura: vale también con un OfflineAudioContext (tests)
   Dos familias: los importantes (completar, crear, borrar, avisos, contador, flashcards) y los detalles (menús, botones,
   interruptores, arrastrar), que se pueden apagar aparte. Completar varias cosas seguidas sube por una escala
   pentatónica: la racha se oye. Todo es de este dispositivo (localStorage): en el móvil se puede querer silencio.
   El navegador no deja sonar nada hasta que la página recibe un gesto: antes de él no se crea ni el contexto.
   ========================================================================== */
(function () {
  'use strict';
  const KEY = 'panel.sonido', CFG = 'panel.sonido.cfg';
  const BASE = { volumen: 50, timbre: 'cristal', detalles: true };
  const RACHA_MS = 9000;                      // completar otra cosa antes de esto sigue la racha
  const ESCALA = [0, 2, 4, 7, 9, 12, 14, 16];  // pentatónica mayor, en semitonos

  const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const activo = () => leer(KEY) !== '0';      // encendido salvo que se apague en Ajustes
  let cfg = { ...BASE };
  try { cfg = { ...BASE, ...JSON.parse(leer(CFG) || '{}') }; } catch { /* lo guardado no vale: lo de serie */ }

  /* ---------- Partituras ----------
     Nota: { f: Hz, t: inicio, d: duración, v: volumen 0–1, a: f al acabar (glissando) }
     Ruido: { ruido: Hz del filtro, t, d, v, a: Hz del filtro al acabar } */
  const N = (f, t, d, v = 1, a = 0) => ({ f, t, d, v, a });
  const R = (ruido, t, d, v = 1, a = 0) => ({ ruido, t, d, v, a });
  const EFECTOS = {
    // Importantes
    hecho: [N(659, 0, 0.1), N(988, 0.065, 0.2)],
    deshecho: [N(659, 0, 0.08, 0.7), N(494, 0.06, 0.14, 0.7)],
    crear: [N(523, 0, 0.08, 0.8), N(784, 0.05, 0.16, 0.9)],
    borrar: [N(330, 0, 0.16, 0.8, 165), R(900, 0, 0.14, 0.35, 250)],
    recuperar: [N(330, 0, 0.12, 0.8, 494), N(659, 0.1, 0.16, 0.8)],
    aviso: [N(880, 0, 0.16), N(1175, 0.16, 0.24)],
    error: [N(294, 0, 0.13), N(220, 0.11, 0.2)],
    logro: [N(523, 0, 0.16), N(659, 0.09, 0.16), N(784, 0.18, 0.18), N(1047, 0.27, 0.5), N(1319, 0.31, 0.5, 0.5)],
    empezar: [N(392, 0, 0.1, 0.8), N(587, 0.08, 0.2)],
    pausa: [N(587, 0, 0.1, 0.8), N(392, 0.08, 0.18, 0.8)],
    descanso: [N(784, 0, 0.6), N(587, 0.28, 0.7), N(494, 0.56, 1)],
    trabajo: [N(494, 0, 0.4), N(587, 0.2, 0.4), N(784, 0.4, 0.9)],
    voltear: [R(1400, 0, 0.09, 0.5, 3600), N(440, 0.05, 0.1, 0.5)],
    acierto: [N(784, 0, 0.09, 0.9), N(1175, 0.06, 0.2, 0.9)],
    fallo: [N(262, 0, 0.18, 0.7, 233)],
    paso: [N(523, 0, 0.18, 0.8)],
    // Detalles
    abrir: [N(392, 0, 0.09, 0.32, 523)],
    cerrar: [N(440, 0, 0.08, 0.26, 330)],
    toque: [N(784, 0, 0.035, 0.3)],
    encender: [N(523, 0, 0.05, 0.4), N(784, 0.045, 0.08, 0.4)],
    apagar: [N(784, 0, 0.05, 0.36), N(523, 0.045, 0.08, 0.36)],
    coger: [N(330, 0, 0.07, 0.45, 440)],
    soltar: [N(262, 0, 0.09, 0.6, 196), R(500, 0, 0.05, 0.3)],
    no: [N(196, 0, 0.07, 0.6), N(196, 0.09, 0.09, 0.6)],
    confirmar: [N(587, 0, 0.12, 0.4)],
    copiar: [N(1047, 0, 0.04, 0.4), N(1047, 0.06, 0.06, 0.4)],
  };
  const DETALLES = new Set(['abrir', 'cerrar', 'toque', 'encender', 'apagar', 'coger', 'soltar', 'no', 'confirmar', 'copiar']);

  /* Timbres: los armónicos de cada nota [múltiplo, volumen, cuánto dura respecto a la nota] y cuánta sala lleva */
  const TIMBRES = {
    cristal: { nombre: 'Cristal', onda: 'sine', armonicos: [[1, 1, 1], [2.76, 0.16, 0.5], [5.4, 0.05, 0.25]], ataque: 0.006, cola: 1.6, sala: 0.22 },
    madera: { nombre: 'Madera', onda: 'sine', armonicos: [[1, 1, 0.8], [3.93, 0.3, 0.16], [9.2, 0.1, 0.07]], ataque: 0.002, cola: 0.9, sala: 0.1 },
    retro: { nombre: 'Retro', onda: 'square', armonicos: [[1, 0.36, 1]], ataque: 0.002, cola: 0.8, sala: 0 },
  };
  const PICO = 0.11;

  const ruidos = new WeakMap();
  function bufferRuido(ctx) {
    let b = ruidos.get(ctx);
    if (!b) {
      b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.5), ctx.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      ruidos.set(ctx, b);
    }
    return b;
  }
  // Envolvente sin chasquidos: sube en `ataque` y cae exponencialmente
  function envolvente(ctx, t, d, v, ataque) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v), t + ataque);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(ataque + 0.01, d));
    return g;
  }
  function componer(ctx, salida, nombre, { timbre = 'cristal', tono = 0, pan = 0, sala = null, t0 = ctx.currentTime + 0.005 } = {}) {
    const notas = EFECTOS[nombre], T = TIMBRES[timbre] || TIMBRES.cristal;
    if (!notas) return 0;
    const bus = ctx.createStereoPanner ? new StereoPannerNode(ctx, { pan: Math.max(-1, Math.min(1, pan)) }) : ctx.createGain();
    bus.connect(salida);
    if (sala && T.sala) { const s = ctx.createGain(); s.gain.value = T.sala; bus.connect(s).connect(sala); }
    const sube = 2 ** (tono / 12);
    let fin = 0;
    for (const n of notas) {
      const t = t0 + n.t;
      if (n.ruido) {
        const src = ctx.createBufferSource(), f = ctx.createBiquadFilter();
        src.buffer = bufferRuido(ctx);
        f.type = 'bandpass'; f.Q.value = 0.8;
        f.frequency.setValueAtTime(n.ruido, t);
        if (n.a) f.frequency.exponentialRampToValueAtTime(n.a, t + n.d);
        src.connect(f).connect(envolvente(ctx, t, n.d, PICO * n.v, 0.008)).connect(bus);
        src.start(t); src.stop(t + n.d + 0.02);
        fin = Math.max(fin, n.t + n.d);
        continue;
      }
      for (const [mult, vol, largo] of T.armonicos) {
        const d = n.d * T.cola * largo, osc = ctx.createOscillator();
        osc.type = T.onda;
        osc.frequency.setValueAtTime(n.f * mult * sube, t);
        if (n.a) osc.frequency.exponentialRampToValueAtTime(n.a * mult * sube, t + n.d);
        osc.connect(envolvente(ctx, t, d, PICO * n.v * vol, T.ataque)).connect(bus);
        osc.start(t); osc.stop(t + d + 0.03);
        fin = Math.max(fin, n.t + d);
      }
    }
    return fin;
  }

  /* ---------- Reproductor ---------- */
  let ctx = null, maestro = null, sala = null, dormir = 0, retenido = 0;
  const ganancia = () => 2 * (Math.max(0, Math.min(100, cfg.volumen)) / 100) ** 1.5;
  const huboGesto = () => navigator.userActivation?.hasBeenActive !== false;

  // yaMismo: aunque la página aún no tenga gesto (al cambiar de sección, el navegador suele dar por bueno el anterior)
  function contexto({ yaMismo = false } = {}) {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !(yaMismo || huboGesto())) return null;
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'ambient';  // iOS: convive con la música que suene
      ctx = new AC();
      maestro = ctx.createGain();
      maestro.gain.value = ganancia();
      const limite = ctx.createDynamicsCompressor();  // varios a la vez no saturan
      limite.threshold.value = -12; limite.ratio.value = 6;
      maestro.connect(limite).connect(ctx.destination);
      // Sala: una cola corta de ruido que se apaga; da cuerpo al timbre «Cristal»
      const cola = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * 0.9), ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = cola.getChannelData(c);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3.2;
      }
      sala = new ConvolverNode(ctx, { buffer: cola });
      sala.connect(maestro);
    } catch { ctx = null; }
    return ctx;
  }
  // Sin nada sonando el contexto se duerme (no gasta batería); quien suene de continuo lo retiene
  function programarSueno() {
    clearTimeout(dormir);
    if (!retenido) dormir = setTimeout(() => { if (!retenido) ctx?.suspend().catch(() => {}); }, 12000);
  }
  const retener = (si) => { retenido = Math.max(0, retenido + (si ? 1 : -1)); programarSueno(); };

  const ultimos = new Map();
  let ultimo = 0, racha = 0, rachaAt = -1e6;
  function play(nombre, { tono = 0, x = window.Fx?.gesto?.x, forzar = false } = {}) {
    if (!EFECTOS[nombre] || (!forzar && !activo())) return;
    const ahora = performance.now(), detalle = DETALLES.has(nombre);
    if (!forzar) {
      if (detalle && (!cfg.detalles || ahora - ultimo < (nombre === 'confirmar' ? 700 : 90))) return;  // un detalle nunca pisa a otro sonido
      if (ahora - (ultimos.get(nombre) ?? -1e4) < 110) return;             // varios a la vez (en lote) suenan como uno
    }
    ultimos.set(nombre, ahora);
    ultimo = ahora;
    if (nombre === 'hecho' || nombre === 'acierto') {
      racha = ahora - rachaAt < RACHA_MS ? racha + 1 : 0;
      rachaAt = ahora;
      tono += ESCALA[Math.min(racha, ESCALA.length - 1)];
    } else if (nombre === 'fallo') racha = -1;
    const c = contexto();
    if (!c) return;
    const pan = typeof x === 'number' ? (x / innerWidth * 2 - 1) * 0.4 : 0;
    const tocar = () => { try { componer(c, maestro, nombre, { timbre: cfg.timbre, tono, pan, sala }); } catch { /* sin audio: el panel sigue igual */ } programarSueno(); };
    if (c.state === 'running') tocar();
    // Dormido o a la espera de permiso: solo si despierta enseguida (si no, sonaría tarde y sin venir a cuento)
    else c.resume().then(() => { if (performance.now() - ahora < 500) tocar(); }).catch(() => {});
    vibrar(nombre);
  }
  // En el móvil, un toque corto acompaña a lo que confirma un gesto (Android; iOS no tiene esta función)
  const VIBRA = { hecho: 12, acierto: 12, logro: [18, 50, 18, 50, 36], coger: 10, soltar: 8, no: [24, 40, 24], error: [30, 50, 30] };
  function vibrar(nombre) {
    if (VIBRA[nombre] && navigator.vibrate && huboGesto() && matchMedia('(pointer: coarse)').matches) navigator.vibrate(VIBRA[nombre]);
  }

  function setActivo(on) {
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* sin almacenamiento: se queda como estaba */ }
    if (on) play('hecho', { forzar: true });  // así se oye cómo suena al encenderlo
  }
  function ajustar(cambios, probar = null) {
    cfg = { ...cfg, ...cambios };
    if (!TIMBRES[cfg.timbre]) cfg.timbre = BASE.timbre;
    try { localStorage.setItem(CFG, JSON.stringify(cfg)); } catch { /* sin almacenamiento */ }
    if (maestro) maestro.gain.setTargetAtTime(ganancia(), ctx.currentTime, 0.03);
    if (probar) play(probar, { forzar: true });
  }

  /* ---------- Detalles: un solo oyente para todo el panel ---------- */
  const PULSABLES = '.segmented > button, .chip[aria-pressed], [role="tab"], [role="radio"]';
  document.addEventListener('click', (e) => { if (e.target.closest?.(PULSABLES)) play('toque'); }, true);
  document.addEventListener('change', (e) => {
    if (e.target.matches?.('.switch, [role="switch"]') && e.target.id !== 'soundSwitch') play(e.target.checked ? 'encender' : 'apagar');
  }, true);
  document.addEventListener('close', (e) => { if (e.target.matches?.('dialog.modal')) play('cerrar'); }, true);  // no burbujea

  /* ---------- Ajustes ---------- */
  function wire() {
    const sw = document.getElementById('soundSwitch'), mas = document.getElementById('soundMore');
    if (!sw || !mas) return;
    const vol = mas.querySelector('[data-sonido-vol]'), det = mas.querySelector('[data-sonido-detalles]');
    const timbres = [...mas.querySelectorAll('[data-timbre]')];
    const pintar = () => {
      sw.checked = activo();
      mas.hidden = !sw.checked;
      vol.value = cfg.volumen;
      det.checked = cfg.detalles;
      timbres.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.timbre === cfg.timbre)));
    };
    pintar();
    sw.addEventListener('change', () => { setActivo(sw.checked); pintar(); });
    vol.addEventListener('input', () => ajustar({ volumen: Number(vol.value) }));
    vol.addEventListener('change', () => play('hecho', { forzar: true }));
    det.addEventListener('change', () => { ajustar({ detalles: det.checked }); });
    timbres.forEach((b) => b.addEventListener('click', () => { ajustar({ timbre: b.dataset.timbre }, 'logro'); pintar(); }));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();

  window.Sonido = { play, activo, setActivo, config: () => ({ ...cfg }), ajustar, contexto, retener, escala: (n) => ESCALA[Math.max(0, Math.min(n, ESCALA.length - 1))], componer, EFECTOS, TIMBRES,
    get racha() { return performance.now() - rachaAt < RACHA_MS ? Math.max(0, racha) : 0; } };
})();
