/* ==========================================================================
   ambiente.js — sonido de ambiente para concentrarse (window.Ambiente): lluvia, olas, hoguera, noche y ruido marrón.
     Ambiente.LISTA                 [{ id, nombre, icono }]
     Ambiente.elegir(id | '')       cambia el ambiente (vacío = ninguno); se recuerda en este dispositivo
     Ambiente.volumen(0–100)
     Ambiente.generar(id, frecuencia)   → { izq, der }, el bucle ya cosido (función pura: la prueban los tests)
   Suena solo mientras el contador está en marcha (timer.js) y calla en la pausa y en el descanso del pomodoro: el
   silencio también avisa. No usa archivos: cada bucle se calcula una vez (unos milisegundos) y su final se funde con su
   principio, así que no se nota la costura. Con varias pestañas suena en una sola (Web Locks) y, al cambiar de sección,
   sigue en la página nueva (si el navegador pide un gesto antes, en cuanto lo hay).
   ========================================================================== */
(function () {
  'use strict';
  const LISTA = [
    { id: 'lluvia', nombre: 'Lluvia', icono: 'cloud-rain' },
    { id: 'olas', nombre: 'Olas', icono: 'waves' },
    { id: 'hoguera', nombre: 'Hoguera', icono: 'flame' },
    { id: 'noche', nombre: 'Noche', icono: 'moon-star' },
    { id: 'marron', nombre: 'Ruido', icono: 'audio-lines' },
  ];

  /* ---------- Generadores ---------- */
  const SEGUNDOS = { lluvia: 12, olas: 24, hoguera: 16, noche: 12, marron: 10 };
  const RMS = { lluvia: 0.09, olas: 0.1, hoguera: 0.07, noche: 0.045, marron: 0.12 };
  // Azar con semilla: el mismo ambiente suena siempre igual
  function semilla(a) {
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const paso = (fc, sr) => 1 - Math.exp(-2 * Math.PI * fc / sr);  // coeficiente de un filtro de un polo

  function canal(id, sr, total, n, azar, lado) {
    const x = new Float32Array(total), blanco = () => azar() * 2 - 1, TAU = Math.PI * 2;
    // Golpes sueltos (gotas, chasquidos): un seno o un ruido que se apaga enseguida
    const golpes = (porSegundo, uno) => { for (let k = Math.round(total / sr * porSegundo); k > 0; k--) uno(Math.floor(azar() * total)); };
    let a = 0, b = 0, c = 0;
    if (id === 'lluvia') {
      const alto = paso(8000, sr), bajo = paso(700, sr), grave = paso(220, sr);
      for (let i = 0; i < total; i++) {
        const w = blanco();
        a += alto * (w - a); b += bajo * (a - b); c += grave * (blanco() - c);
        x[i] = (a - b) * 0.55 + c * 1.1;
      }
      golpes(38, (i0) => {
        const f = 1800 + azar() * 3600, largo = 0.004 + azar() * 0.012, v = azar() ** 3 * 0.9;
        for (let i = 0; i < largo * 5 * sr && i0 + i < total; i++) x[i0 + i] += Math.sin(TAU * f * i / sr) * v * Math.exp(-i / (largo * sr));
      });
    } else if (id === 'olas') {
      const ola = n / 3, fuerza = [1, 0.72, 0.88];
      for (let i = 0; i < total; i++) {
        const j = i + lado * sr * 0.35, p = (j % ola) / ola, cual = Math.floor(j / ola) % 3;
        const e = 0.1 + 0.9 * fuerza[cual] * Math.sin(Math.PI * p ** 0.62) ** 2.4;  // sube deprisa y se retira despacio
        a += paso(260 + 3400 * e * e, sr) * (blanco() - a);
        b += paso(150, sr) * (blanco() - b);
        x[i] = a * e + b * 0.7 * (0.4 + e);
      }
    } else if (id === 'hoguera') {
      const grave = paso(140, sr), medio = paso(900, sr);
      for (let i = 0; i < total; i++) {
        a += grave * (blanco() - a); b += medio * (blanco() - b);
        x[i] = a * 2.2 * (1 + 0.35 * Math.sin(TAU * 5 * i / n)) + b * 0.1;
      }
      golpes(11, (i0) => {
        const largo = 0.0008 + azar() * 0.004, v = azar() ** 4 * 2.4;
        for (let i = 0; i < largo * 5 * sr && i0 + i < total; i++) x[i0 + i] += blanco() * v * Math.exp(-i / (largo * sr));
      });
      golpes(0.7, (i0) => {
        const f = 90 + azar() * 70;
        for (let i = 0; i < 0.12 * sr && i0 + i < total; i++) x[i0 + i] += (Math.sin(TAU * f * i / sr) * 0.5 + blanco() * 0.4 * Math.exp(-i / (0.004 * sr))) * Math.exp(-i / (0.025 * sr));
      });
    } else if (id === 'noche') {
      const viento = paso(420, sr), hondo = paso(60, sr);
      for (let i = 0; i < total; i++) {
        a += viento * (blanco() - a); b += hondo * (a - b);
        x[i] = (a - b) * (0.7 + 0.3 * Math.sin(TAU * 2 * i / n + lado));
      }
      // Dos grillos, uno a cada lado: tres pulsos y una pausa (periodos que caben enteros en el bucle)
      for (const [f, cada, cerca] of [[4300, 0.75, lado ? 0.05 : 0.14], [3700, 1, lado ? 0.11 : 0.03]]) {
        for (let i = 0; i < total; i++) {
          const t = (i / sr) % cada, pulso = t / 0.045;
          if (pulso < 3 && pulso % 1 < 0.6) x[i] += Math.sin(TAU * f * i / sr) * cerca * Math.sin(Math.PI * (pulso % 1) / 0.6);
        }
      }
    } else {
      for (let i = 0; i < total; i++) { a = (a + 0.02 * blanco()) / 1.02; x[i] = a; }
    }
    return x;
  }
  function generar(id, sr = 24000) {
    const n = SEGUNDOS[id] * sr, cruce = Math.round(sr * 0.8), rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
    const azar = semilla(id.length * 7919 + id.charCodeAt(0));
    const [izq, der] = [0, 1].map((lado) => {
      const x = canal(id, sr, n + cruce, n, azar, lado), out = x.slice(0, n);
      for (let i = 0; i < cruce; i++) {  // lo que seguiría al final se funde con el principio: sin costura
        const k = i / cruce * Math.PI / 2;
        out[i] = x[i] * Math.sin(k) + x[n + i] * Math.cos(k);
      }
      const g = RMS[id] / (rms(out) || 1);
      for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * g);  // ningún chasquido pasa de 1
      return out;
    });
    return { izq, der };
  }

  /* ---------- Reproductor ---------- */
  const KEY = 'panel.ambiente';
  let cfg = { tipo: '', vol: 50 };
  try { cfg = { ...cfg, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* lo de serie */ }
  if (!LISTA.some((a) => a.id === cfg.tipo)) cfg.tipo = '';
  const guardar = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* sin almacenamiento */ } };
  const bucles = new Map();
  let sonando = null, soltarTurno = null, pidiendo = false;

  function debe() {
    const s = window.Timer?.current;
    return !!cfg.tipo && s?.estado === 'marcha' && Timer.fase(s)?.fase !== 'descanso';
  }
  const nivel = () => 1.6 * (cfg.vol / 100) ** 1.6;

  function arrancar() {
    const ctx = Sonido.contexto({ yaMismo: true });
    if (!ctx) return;
    let buf = bucles.get(cfg.tipo);
    if (!buf) {
      const { izq, der } = generar(cfg.tipo);
      buf = ctx.createBuffer(2, izq.length, 24000);
      buf.copyToChannel(izq, 0); buf.copyToChannel(der, 1);
      bucles.set(cfg.tipo, buf);
    }
    const src = new AudioBufferSourceNode(ctx, { buffer: buf, loop: true }), g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(nivel(), ctx.currentTime, 0.6);
    src.connect(g).connect(ctx.destination);
    src.start(0, Math.random() * buf.duration);
    sonando = { tipo: cfg.tipo, src, g };
    Sonido.retener(true);
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
      ['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, () => { if (sonando) ctx.resume().catch(() => {}); }, { once: true, capture: true }));
    }
  }
  function parar() {
    if (!sonando) return;
    const { src, g } = sonando, t = g.context.currentTime;
    sonando = null;
    g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(0, t, 0.25);
    src.stop(t + 1.5);
    Sonido.retener(false);
  }
  // Una sola pestaña a la vez: la que tiene el turno; al cerrarse, pasa a la siguiente que lo quiera
  function actualizar() {
    if (!debe()) { parar(); soltarTurno?.(); soltarTurno = null; return; }
    if (sonando && sonando.tipo !== cfg.tipo) parar();
    if (sonando) { sonando.g.gain.setTargetAtTime(nivel(), sonando.g.context.currentTime, 0.1); return; }
    if (soltarTurno || !navigator.locks) { arrancar(); return; }
    if (pidiendo) return;
    pidiendo = true;
    navigator.locks.request('panel-ambiente', () => {
      pidiendo = false;
      if (!debe()) return null;
      return new Promise((r) => { soltarTurno = r; if (!sonando) arrancar(); });
    }).catch(() => { pidiendo = false; });
  }

  document.addEventListener('timer:estado', actualizar);
  document.addEventListener('timer:fase', actualizar);

  window.Ambiente = {
    LISTA, generar, actualizar,
    get tipo() { return cfg.tipo; }, get vol() { return cfg.vol; }, get suena() { return !!sonando; },
    elegir(id) { cfg.tipo = LISTA.some((a) => a.id === id) ? id : ''; guardar(); actualizar(); },
    volumen(v) { cfg.vol = Math.max(0, Math.min(100, Number(v) || 0)); guardar(); actualizar(); },
  };
  actualizar();
})();
