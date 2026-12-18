/* ==========================================================================
   lapiz-perfecto.js — modo «Perfecto» del lápiz del tablero (window.LapizPerfecto). Guía: docs/lapiz-perfecto.md

   Se dibuja igual que siempre. Al soltar, el trazo entra en el tablero como cualquier otro (se guarda y se deshace solo) y,
   si se reconoce, un segundo paso del historial lo cambia por la figura, el conector o el texto de verdad: Ctrl+Z devuelve
   siempre la tinta. Lo que no se reconoce con seguridad se queda como se dibujó.

     trazos.js     qué figura es (geometría)          escritura.js   qué pone (red local, en un worker)
     este archivo  cuándo mirar, qué gana, cómo se crea con las piezas de board.js y cómo se transforma

   Cuándo: una figura grande o una línea que une dos formas, en el acto; lo demás espera a que el lápiz pare un momento, por
   si faltan trazos (la cruz de una «t», la punta de una flecha, la palabra siguiente).

   Preferencias: tablero.lapiz = libre | perfecto · tablero.lapiz-aplicar = instante | preguntar
   board.js solo llama: activo, empieza, mueve, suelta, olvidar, herramienta, tecla, acciones y montar.
   ========================================================================== */
(function () {
  'use strict';

  // ms con el lápiz quieto antes de mirar. Para escribir, de sobra (tanda 6): pensar la palabra siguiente no la corta
  const ESPERA_FIGURA = 650, ESPERA_TEXTO = 1500;
  const RECIENTE = 12000;                          // ms en los que lo recién convertido aún puede completarse
  // Confianza de la lectura: con SEGURO se cambia la tinta; entre DUDOSO y SEGURO solo se propone; por debajo, nada.
  // Con personas que la red no conoce, por encima de 0,9 acierta un 95 % (docs/lapiz-perfecto.md)
  const SEGURO = 0.9, DUDOSO = 0.5;
  const TINTA = '#cdd6f4';                         // color del lápiz si no se ha elegido otro

  let E = null, S = null, grupo = null, reloj = 0, propuesta = null, recientes = [], anims = new Set(), turno = 0;
  let enVilo = null;   // lo que se estaba leyendo cuando el lápiz volvió a bajar: se junta con lo siguiente si sigue ahí
  let ui = null, aviso = null, avisado = false;

  const modo = () => (window.Prefs?.get('tablero.lapiz', 'libre') === 'perfecto' ? 'perfecto' : 'libre');
  const alInstante = () => window.Prefs?.get('tablero.lapiz-aplicar', 'instante') !== 'preguntar';
  const activo = () => modo() === 'perfecto';
  const px = () => S.view.zoom;
  const hip = (x, y) => Math.sqrt(x * x + y * y);
  const color = () => (S.penColor && S.penColor !== TINTA ? S.penColor : null);
  const conTinte = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? `${c}26` : c);
  const union = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
  const contiene = (n, b, m = 0) => b.x >= n.x - m && b.y >= n.y - m && b.x + b.w <= n.x + n.w + m && b.y + b.h <= n.y + n.h + m;
  const cajaDe = (tinta) => Trazos.caja(tinta.flat());

  /* ---------- El gesto ---------- */
  function empieza() { clearTimeout(reloj); turno++; }
  // Todos los puntos que da el dispositivo, no solo uno por fotograma: un lápiz rápido no pierde las curvas
  function mueve(G, ev) {
    const todos = ev.getCoalescedEvents?.();
    for (const q of todos?.length ? todos : [ev]) {
      const p = E.toWorld(q.clientX, q.clientY), u = G.points[G.points.length - 1];
      if (hip(p.x - u[0], p.y - u[1]) * px() > 2) G.points.push([E.r1(p.x), E.r1(p.y)]);
    }
  }
  function suelta(G, p) {
    const u = G.points[G.points.length - 1];
    if (hip(p.x - u[0], p.y - u[1]) * px() > 0.7) G.points.push([E.r1(p.x), E.r1(p.y)]);
    if (G.points.length === 1) G.points.push([G.points[0][0] + 0.1, G.points[0][1] + 0.1]);  // un toque: el punto de una «i»
    if (propuesta) quitarPropuesta();
    const s = { id: E.uid('s'), points: G.points, color: S.penColor || TINTA, width: G.width };
    if (grupo && !pegado(s.points, cajaDe(tintaDe(grupo.ids)), grupo.ids)) { const g = grupo; grupo = null; mirar(g); }
    E.record();
    S.doc.strokes.push(s);
    if (!grupo && enVilo) {  // se volvió a escribir mientras se leía lo anterior: si va pegado, es lo mismo (escribir deprisa)
      const v = enVilo; enVilo = null;
      if (v.ids.every((id) => E.stroke(id)) && pegado(s.points, cajaDe(tintaDe(v.ids)), v.ids)) grupo = { ids: [...v.ids], px: v.px };
      else mirar(v);
    }
    grupo ||= { ids: [], px: px() };
    grupo.ids.push(s.id);
    if (grupo.ids.length === 1) {
      const plan = enElActo(s);
      if (plan) { grupo = null; if (alInstante()) { aplicar(plan); return; } E.changed(); proponer(plan); return; }
    }
    E.changed();
    esperar();
  }
  const tintaDe = (ids) => ids.map(E.stroke).filter(Boolean).map((s) => s.points);
  function esperar() {
    clearTimeout(reloj);
    const g = grupo;
    const f = Trazos.figura(tintaDe(g.ids), { px: g.px });
    reloj = setTimeout(() => { if (grupo === g) grupo = null; mirar(g); }, f && f.tipo !== 'linea' ? ESPERA_FIGURA : f?.recta ? ESPERA_FIGURA : ESPERA_TEXTO);
  }
  // ¿Sigue el trazo lo que había (la misma palabra, la línea de abajo, la punta de la flecha)?
  function pegado(pts, b, ids = null) {
    const c = Trazos.caja(pts), z = px(), alto = Math.max(b.h, 24 / z);
    const dx = Math.max(c.x - (b.x + b.w), b.x - (c.x + c.w), 0), dy = Math.max(c.y - (b.y + b.h), b.y - (c.y + c.h), 0);
    if (ids && Math.max(c.w, c.h) > 4 * Math.max(b.w, b.h, 30 / z)) return false;   // algo mucho mayor no es de la misma palabra
    // Letra pequeña: el hueco entre palabras o la altura a la que cae una tilde son mayores que la propia letra
    return dx < Math.max(Math.min(1.5 * alto, 130 / z), 64 / z) && dy < Math.max(Math.min(0.9 * alto, 60 / z), 38 / z);
  }

  /* ---------- Qué es ---------- */
  // Lo que no admite duda no espera
  function enElActo(s) {
    const z = px(), fin = completar([s.id], [s.points]);
    if (fin) return fin;
    const f = Trazos.figura([s.points], { px: z });
    if (!f) return null;
    if (f.tipo !== 'linea') return Math.max(f.w, f.h) * z >= 90 && Math.min(f.w, f.h) * z >= 45 && f.conf >= 0.7 ? planFigura(f, [s.id]) : null;
    const A = ancla(f.p1), B = ancla(f.p2), une = enlaza(A, B, f), L = Trazos.largo(f.eje) * z;
    if (une.a && une.b && (f.recta || f.fin || f.ini)) return planLinea(f, [s.id], une);
    return f.recta && (L >= 150 || ((f.fin || f.ini) && L >= 60)) ? planLinea(f, [s.id], une) : null;
  }
  // Trazos que terminan algo recién convertido: la punta de una línea, o los lados que le faltaban a una figura
  function completar(ids, tinta) {
    const z = px();
    limpiarRecientes();
    for (const r of [...recientes].reverse()) {
      const e = r.clase === 'linea' && E.edge(r.id);
      if (!e) continue;
      const g = E.edgeGeom(e), P = g.pts, a = [g.s.x, g.s.y], b = [g.t.x, g.t.y], total = hip(b[0] - a[0], b[1] - a[1]);
      const antes = (i, j) => [P[i].x + (P[j].x - P[i].x) * 0.001, P[i].y + (P[j].y - P[i].y) * 0.001];
      // La punta de una vez, o en dos barbas sueltas
      const dos = tinta.length === 2 ? Trazos.figura([P.length === 2 ? [a, b] : g.pts.map((q) => [q.x, q.y]), ...tinta], { px: z }) : null;
      if (tinta.length > 2 || (tinta.length === 2 && !(dos?.tipo === 'linea' && (dos.ini || dos.fin)))) continue;
      const fin = dos ? dos.fin : Trazos.punta(tinta[0], P.length === 2 ? a : antes(P.length - 2, P.length - 1), b, { px: z, total });
      const ini = dos ? dos.ini : !fin && Trazos.punta(tinta[0], P.length === 2 ? b : antes(1, 0), a, { px: z, total });
      if (fin || ini) return { clase: 'linea', quitar: ids, cambios: [[e.id, { [fin ? 'endHead' : 'startHead']: cabeza() }]], tinta, hacia: { punto: fin ? b : a }, texto: 'Flecha', id: e.id, previa: r };
    }
    const lados = recientes.filter((r) => r.clase === 'linea' && r.suelta && E.edge(r.id)).slice(-4);
    for (let k = lados.length; k >= 1; k--) {
      const u = lados.slice(-k), f = Trazos.figura([...u.flatMap((r) => r.tinta), ...tinta], { px: z });
      if (f && f.tipo !== 'linea' && f.conf > 0.6) return { ...planFigura(f, [...ids, ...u.map((r) => r.id)]), tinta: [...u.flatMap((r) => r.tinta), ...tinta] };
    }
    return null;
  }

  async function mirar(g) {
    const t0 = turno, tinta = tintaDe(g.ids), z = g.px;
    if (tinta.length !== g.ids.length || !tinta.length) return;              // se borró mientras tanto
    const caja = cajaDe(tinta), f = Trazos.figura(tinta, { px: z });
    limpiarRecientes();
    const previa = [...recientes].reverse().find((r) => (r.clase === 'texto' || r.letra) && sigue(r, caja, z));
    let solo = null, junto = null;
    if (caja.h * z < 420) {
      const enlazable = previa && caja.x >= previa.caja.x + previa.caja.w - 0.25 * previa.caja.h;
      try {
        [solo, junto] = await Promise.all([Escritura.leer(tinta, { px: z }), enlazable || (previa && caja.y > previa.caja.y + previa.caja.h * 0.8) ? Escritura.leer([...previa.tinta, ...tinta], { px: z }) : null]);
      } catch { sinLector(); }
    }
    if (g.ids.some((id) => !E.stroke(id)) || !activo()) return;
    if (turno !== t0) {  // el lápiz volvió a bajar mientras se leía: no se convierte a medias
      if (grupo && pegado(tintaDe(grupo.ids).flat(), caja, g.ids)) { grupo.ids = [...g.ids, ...grupo.ids.filter((id) => !g.ids.includes(id))]; esperar(); return; }
      if (!grupo) { enVilo = g; return; }   // aún está trazando: se decide al soltar
    }
    const plan = decidir({ f, solo, junto, previa, tinta, caja, z, ids: g.ids });
    if (!plan) return;
    if (alInstante() && !plan.duda) aplicar(plan);
    else if (turno === t0) proponer(plan);                                   // ya está dibujando otra cosa: no se interrumpe
  }
  const vale = (t) => !!t && t.conf >= DUDOSO;

  function decidir({ f, solo, junto, previa, tinta, caja, z, ids }) {
    const n = tinta.length, casa = dentroDe(caja), letras = solo ? solo.texto.replace(/\s/g, '').length : 0;
    const cerrada = f && f.tipo !== 'linea', flecha = f && f.tipo === 'linea' && (f.ini || f.fin);
    const une = f && f.tipo === 'linea' ? enlaza(ancla(f.p1), ancla(f.p2), f) : null;
    // 0 · Termina lo que se acaba de dibujar
    const fin = completar(ids, tinta);
    if (fin) return fin;
    // 1 · Sigue lo que se acaba de escribir
    if (previa) {
      const p = planSeguir(previa, junto, solo, ids, tinta, caja, z);
      if (p) return p;
    }
    // 2 · Dentro de una forma, lo pequeño es texto
    const enCasa = casa && caja.h < 0.75 * casa.h && Math.max(caja.w, caja.h) * z < 400;
    if (enCasa && vale(solo) && !(une?.a && une?.b)) return planTexto(solo, ids, tinta, caja, z, casa);
    // 3 · Figuras y flechas. Con varios trazos, una palabra clara manda
    const palabra = vale(solo) && letras >= 2 && n >= 2 && solo.conf > 0.6;
    if (cerrada && f.conf >= 0.55 && !palabra) return planFigura(f, ids);
    if (flecha && !(palabra && letras >= 3)) { const p = planLinea(f, ids, une); if (p) return p; }
    if (f && !flecha && !cerrada && n === 1 && (f.recta || (une.a && une.b))) return planLinea(f, ids, une);
    // 4 · Varias figuras pequeñas dibujadas seguidas («oo» son dos círculos si son grandes)
    const sueltas = n > 1 && (!vale(solo) || /^[oO0]+$/.test(solo.texto.replace(/\s/g, '')) && Math.min(...tinta.map((t) => Trazos.caja(t).h)) * z >= 42) ? porPartes(tinta, ids, z) : null;
    if (sueltas) return sueltas;
    // 5 · Texto
    if (vale(solo)) return planTexto(solo, ids, tinta, caja, z, null);
    if (f && !flecha && !cerrada && n === 1 && (une.a || une.b)) return planLinea(f, ids, une);
    return null;
  }
  // Solo si todos los trazos se explican como figuras: si sobra alguno, es un dibujo y no se toca
  function porPartes(tinta, ids, z) {
    const planes = [];
    for (let i = 0; i < tinta.length;) {
      let hecho = null;
      for (let k = Math.min(4, tinta.length - i); k >= 1 && !hecho; k--) {
        const f = Trazos.figura(tinta.slice(i, i + k), { px: z });
        if (!f || (f.tipo === 'linea' ? !(f.ini || f.fin) && !f.recta : f.conf < 0.6)) continue;
        const p = f.tipo === 'linea' ? planLinea(f, ids.slice(i, i + k), enlaza(ancla(f.p1), ancla(f.p2), f)) : planFigura(f, ids.slice(i, i + k));
        if (p) { hecho = p; i += k; }
      }
      if (!hecho) return null;
      planes.push(hecho);
    }
    if (!planes.some((p) => p.clase === 'figura')) return null;
    return { clase: 'varias', planes, texto: `${planes.length} figuras` };
  }

  /* ---------- Dónde cae ---------- */
  const esTexto = (n) => n.kind === 'text';
  // La forma en la que se está escribiendo
  function dentroDe(b) {
    for (let i = S.doc.nodes.length - 1; i >= 0; i--) {
      const n = S.doc.nodes[i];
      if (n.locked || esTexto(n) || n.kind === 'inbox' || E.esFicha(n) || E.deRuta(n) || E.esCaja(n)) continue;
      if (contiene(n, b, 4 / px())) return n;
    }
    return null;
  }
  // La forma a la que llega el extremo de una línea: la que lo contiene o la más cercana, a menos de 26 px
  function ancla([x, y]) {
    const lim = 26 / px();
    let mejor = null;
    for (let i = S.doc.nodes.length - 1; i >= 0; i--) {
      const n = S.doc.nodes[i], dx = Math.max(n.x - x, x - n.x - n.w, 0), dy = Math.max(n.y - y, y - n.y - n.h, 0), d = hip(dx, dy);
      const hondo = E.esCaja(n) && Math.min(x - n.x, n.x + n.w - x, y - n.y, n.y + n.h - y) > lim;   // en medio de un contenedor: no va a él
      if (d > lim || hondo) continue;
      if (!mejor || d < mejor.d - 1e-6) mejor = { n, d };
      if (d === 0 && !E.esCaja(n)) break;
    }
    return mejor?.n || null;
  }
  function enlaza(a, b, f) {
    if (a && b && a.id === b.id) return { a: null, b: null };
    const [x1, y1] = f.p1, [x2, y2] = f.p2, en = (n, x, y) => x > n.x && x < n.x + n.w && y > n.y && y < n.y + n.h;
    // Una línea entera dentro de un contenedor no se engancha a él
    if (a && E.esCaja(a) && en(a, x2, y2)) a = null;
    if (b && E.esCaja(b) && en(b, x1, y1)) b = null;
    return { a, b };
  }

  /* ---------- Planes: qué se quita y qué se pone (sin tocar aún el tablero) ---------- */
  const NOMBRE = { ellipse: 'Elipse', rect: 'Rectángulo', diamond: 'Rombo', triangle: 'Triángulo' };
  const cabeza = () => (S.lineDefaults.endHead && S.lineDefaults.endHead !== 'none' ? S.lineDefaults.endHead : 'arrow');

  function planFigura(f, ids) {
    const z = px(), c = color(), igual = Math.abs(f.w - f.h) < 1e-6 && (f.tipo === 'rect' || f.tipo === 'ellipse');
    let { x, y, w, h } = f;
    const G = E.GRID;
    if (S.snap && G * z <= 30 && Math.min(w, h) >= 2 * G) {                   // como al crear con la herramienta: encaja en la cuadrícula
      if (igual) { const l = Math.max(G, E.snapTo(w)); x = E.snapTo(x + w / 2 - l / 2); y = E.snapTo(y + h / 2 - l / 2); w = h = l; }
      else { const x2 = E.snapTo(x + w), y2 = E.snapTo(y + h); x = E.snapTo(x); y = E.snapTo(y); w = Math.max(G, x2 - x); h = Math.max(G, y2 - y); }
    }
    const n = E.makeNode(f.tipo, E.r1(x), E.r1(y), { w: E.r1(w), h: E.r1(h), ...(c ? { stroke: c, fill: conTinte(c) } : {}) });
    if (f.tipo === 'triangle') { if (f.dir !== 'n') n.dir = f.dir; if (f.apex !== 0.5) n.apex = f.apex; }
    return { clase: 'figura', quitar: ids, nodo: n, id: n.id, letra: ids.length === 1 && Math.max(w, h) * z < 110,
      texto: igual ? (f.tipo === 'rect' ? 'Cuadrado' : 'Círculo') : NOMBRE[f.tipo], tinta: tintaDe(ids) };
  }

  function planLinea(f, ids, { a, b }) {
    if (!a && !b && !f.recta) return null;                                   // una curva suelta no existe como conector: se queda la tinta
    const z = px();
    const e = { id: E.uid('e'), ...S.lineDefaults, ...E.sketchNewEdge(), color: color() || S.lineDefaults.color, width: E.r1(S.lineDefaults.width / z),
      route: 'straight', startHead: f.ini ? cabeza() : 'none', endHead: f.fin ? cabeza() : 'none' };
    let [p1, p2] = !a && !b ? Trazos.enderezar(f.p1, f.p2) : [f.p1.map(E.r1), f.p2.map(E.r1)];
    const P = (p) => ({ x: p[0], y: p[1] });
    if (a) { e.from = a.id; const s = E.nearSide(a, P(p1)); if (s) e.fromSide = s; } else e.p1 = p1;
    if (b) { e.to = b.id; const s = E.nearSide(b, P(p2)); if (s) e.toSide = s; } else e.p2 = p2;
    if (f.recta) {
      // Con un solo extremo unido, el libre se alinea con él si iba casi recto
      if (!a !== !b) {
        const g = E.edgeGeom(e), fijo = a ? g.s : g.t, libre = a ? 'p2' : 'p1', q = e[libre], dx = Math.abs(q[0] - fijo.x), dy = Math.abs(q[1] - fijo.y);
        const n = a || b, lado = e[a ? 'fromSide' : 'toSide'], c = lado ? fijo : { x: n.x + n.w / 2, y: n.y + n.h / 2 };
        if (dy < 0.14 * dx) e[libre] = [q[0], E.r1(c.y)]; else if (dx < 0.14 * dy) e[libre] = [E.r1(c.x), q[1]];
      }
    } else if (!rutaParecida(e, f, a, b)) return null;
    const suelta = !a && !b;
    return { clase: 'linea', quitar: ids, linea: e, id: e.id, suelta, letra: suelta && ids.length === 1 && Trazos.largo(f.eje) * z < 110,
      une: !!(a && b), texto: f.ini || f.fin ? (a && b ? 'Conector' : 'Flecha') : a && b ? 'Conector' : 'Línea', tinta: tintaDe(ids) };
  }
  // Un camino con vueltas: de los que sabe hacer un conector, el que más se parece a lo dibujado
  function rutaParecida(e, f, a, b) {
    const L = Trazos.largo(f.eje), ink = Trazos.repartir(f.eje, 24), codos = Trazos.codos(f.eje), lados = [null, 'n', 'e', 's', 'w'];
    let mejor = null;
    for (const route of ['curved', 'orthogonal']) for (const sa of a ? lados : [null]) for (const sb of b ? lados : [null]) {
      const q = { ...e, route, fromSide: sa || undefined, toSide: sb || undefined };
      const r = Trazos.repartir(camino(E.edgeGeom(q), route), 24);
      const d = ink.reduce((m, p, i) => m + hip(p[0] - r[i][0], p[1] - r[i][1]), 0) / 24 + ((route === 'orthogonal') === codos > 0 ? 0 : 0.06 * L) + (sa ? 0.002 * L : 0) + (sb ? 0.002 * L : 0);
      if (!mejor || d < mejor.d) mejor = { d, route, sa, sb };
    }
    if (mejor.d > (a && b ? 0.3 : 0.12) * L) return false;
    e.route = mejor.route;
    if (mejor.sa) e.fromSide = mejor.sa; else delete e.fromSide;
    if (mejor.sb) e.toSide = mejor.sb; else delete e.toSide;
    return true;
  }
  function camino(g, route) {
    if (route !== 'curved') return g.pts.map((p) => [p.x, p.y]);
    const [s, c, d, t] = g.pts;
    return Array.from({ length: 25 }, (_, i) => { const k = i / 24, m = 1 - k; return ['x', 'y'].map((v) => m * m * m * s[v] + 3 * m * m * k * c[v] + 3 * m * k * k * d[v] + k * k * k * t[v]); });
  }

  // (tanda 6) El que se ve escrito: la letra sale del alto medio de lo trazado, no de cuatro escalones fijos
  function tamano(alto) { return Math.round(Math.min(200, Math.max(14, alto * 0.85))); }
  const altoMedio = (t) => { const v = t.lineas.map((l) => l.h).sort((a, b) => a - b); return v[v.length >> 1]; };   // ya en píxeles de pantalla
  function medidas(n, texto) {
    const fs = E.style(n, 'fontSize'), pad = E.padOf(n), L = texto.split('\n');
    return { w: Math.ceil(Math.max(...L.map((l) => E.measure(l, fs))) * 1.02 + 2 + pad * 2), h: Math.ceil(L.length * fs * 1.3 + pad * 2) };
  }
  function planTexto(t, ids, tinta, caja, z, casa) {
    if (casa) {
      const antes = (casa.text || '').trimEnd(), texto = antes ? `${antes}\n${t.texto}` : t.texto;
      return { clase: 'texto', quitar: ids, cambios: [[casa.id, { text: texto, h: altoPara(casa, texto) }]], id: casa.id, en: casa.id, dicho: texto, conf: t.conf, duda: t.conf < SEGURO, tinta, caja, texto: `Texto: ${t.texto}`, leido: t.texto };
    }
    const d = E.scaled('text'), c = color(), fs = E.r1(tamano(altoMedio(t)) / z);
    const n = E.makeNode('text', 0, 0, { text: t.texto, ...(fs !== (d.fontSize || 20) ? { fontSize: fs } : {}), ...(c ? { color: c } : {}) });
    const m = medidas(n, t.texto), pad = E.padOf(n);
    Object.assign(n, { w: m.w, h: m.h, x: E.r1(caja.x - pad), y: E.r1(caja.y + caja.h / 2 - m.h / 2) });
    return { clase: 'texto', quitar: ids, nodo: n, id: n.id, dicho: t.texto, conf: t.conf, duda: t.conf < SEGURO, tinta, caja, texto: `Texto: ${t.texto}`, leido: t.texto };
  }
  // La forma crece si el texto no cabe (lo mismo que al escribir dentro de ella)
  function altoPara(n, texto) {
    const fs = E.style(n, 'fontSize'), pad = E.padOf(n), k = E.shapeOf(n), medio = k === 'diamond' || k === 'triangle';
    const w = medio ? n.w / 2 - (k === 'triangle' ? pad : 0) : n.w - pad * 2, alto = E.wrapLines(texto, w, fs).length * fs * 1.3;
    return Math.max(n.h, Math.ceil((medio ? alto * 2 + pad : alto + pad * 2) / 4) * 4);
  }

  /* ---------- Seguir escribiendo tras una pausa ---------- */
  function sigue(r, caja, z) {
    const vivo = E.node(r.id) || E.edge(r.id);
    if (!vivo || (r.clase === 'texto' && (vivo.text || '') !== r.dicho)) return false;   // ya se tocó: no se cambia
    const ref = r.clase === 'texto' && !r.en ? union(r.caja, vivo) : r.caja, alto = Math.max(r.caja.h, 20 / z);
    const solape = Math.min(ref.y + ref.h, caja.y + caja.h) - Math.max(ref.y, caja.y);
    const der = caja.x - Math.min(r.caja.x + r.caja.w, r.en ? Infinity : (vivo.x ?? r.caja.x) + (vivo.w ?? r.caja.w)), masDer = caja.x - (ref.x + ref.w);
    const enLinea = solape > 0.3 * Math.min(caja.h, alto) && der > -0.35 * alto && masDer < 2.2 * alto;
    const debajo = r.clase === 'texto' && caja.y > r.caja.y + r.caja.h * 0.75 && caja.y - (ref.y + ref.h) < 1.1 * alto && Math.abs(caja.x - r.caja.x) < 2.5 * alto;
    return enLinea || debajo;
  }
  function planSeguir(r, junto, solo, ids, tinta, caja, z) {
    const toda = [...r.tinta, ...tinta], cajas = union(r.caja, caja), otro = r.clase !== 'texto';
    if (otro) {                                                              // un círculo o una raya que resultó ser la primera letra
      if (!vale(junto) || junto.texto.replace(/\s/g, '').length < 2) return null;
      return { ...planTexto(junto, [...ids, r.id], toda, cajas, z, null), previa: r, anima: tinta };
    }
    const n = E.node(r.id);
    let texto = null, leido = null;
    if (vale(junto) && junto.conf >= r.conf * 0.8) { texto = r.antes ? `${r.antes}\n${junto.texto}` : junto.texto; leido = junto; }
    else if (vale(solo)) { texto = `${r.dicho}${caja.y > r.caja.y + r.caja.h * 0.8 ? '\n' : ' '}${solo.texto}`; leido = solo; }
    if (!texto) return null;
    const cambio = { text: texto };
    if (r.en) cambio.h = altoPara(n, texto);
    else { const m = medidas(n, texto); Object.assign(cambio, { w: m.w, h: m.h }); }
    return { clase: 'texto', quitar: ids, cambios: [[n.id, cambio]], id: n.id, en: r.en, dicho: texto, antes: r.antes, conf: leido.conf, duda: leido.conf < SEGURO, tinta: toda, caja: cajas, anima: tinta, texto: `Texto: ${leido.texto}`, leido: texto, previa: r };
  }

  /* ---------- Aplicar ---------- */
  function aplicar(plan) {
    const planes = plan.planes || [plan], S0 = S.doc;
    E.record();
    for (const p of planes) {
      const fuera = new Set(p.quitar);
      S0.strokes = S0.strokes.filter((s) => !fuera.has(s.id));
      S0.edges = S0.edges.filter((e) => !fuera.has(e.id));
      S0.nodes = S0.nodes.filter((n) => !fuera.has(n.id));
      if (p.nodo) {
        // Rodear algo con una figura no lo tapa: va detrás de lo que queda dentro
        const i = p.clase === 'figura' ? S0.nodes.findIndex((n) => !E.esCaja(n) && contiene(p.nodo, n)) : -1;
        if (i >= 0) S0.nodes.splice(i, 0, p.nodo); else S0.nodes.push(p.nodo);
      }
      if (p.linea) S0.edges.push(p.linea);
      (p.cambios || []).forEach(([id, c]) => { const o = E.node(id) || E.edge(id); if (o) Object.assign(o, c); });
    }
    E.changed();
    for (const p of planes) {
      if (p.previa) recientes = recientes.filter((r) => r !== p.previa);
      recientes = recientes.filter((r) => !p.quitar.includes(r.id));
      const enCasa = p.en && p.cambios && !p.previa ? p.dicho.slice(0, -(p.leido.length + 1)) : p.antes;
      recientes.push({ id: p.id, clase: p.clase, letra: p.letra, suelta: p.suelta, en: p.en, dicho: p.dicho, antes: enCasa || '', conf: p.conf ?? 1, tinta: p.clase === 'linea' && p.previa ? [...p.previa.tinta, ...p.tinta] : p.tinta, caja: p.caja || cajaDe(p.tinta), t: performance.now() });
      transformar(p);
    }
    recientes = recientes.slice(-6);
    decir(plan.texto);
  }
  function limpiarRecientes() { const t = performance.now(); recientes = recientes.filter((r) => t - r.t < RECIENTE && (E.node(r.id) || E.edge(r.id))); }
  // Deshacer, cambiar de tablero o de modo: nada queda a medias y la tinta que hubiera se queda como está
  function olvidar() {
    clearTimeout(reloj);
    grupo = null; enVilo = null; recientes = []; turno++;
    quitarPropuesta();
    anims.forEach((a) => a());
    anims.clear();
  }

  /* ---------- La transformación: la tinta viaja hasta su sitio y se vuelve la forma ---------- */
  const trazado = (p, cerrado) => `M${p.map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('L')}${cerrado ? 'Z' : ''}`;
  // A qué punto de la figura va cada punto del trazo
  function destinos(p) {
    const ink = p.anima || p.tinta;
    if (p.clase === 'figura') {
      const f = { tipo: p.nodo.kind, x: p.nodo.x, y: p.nodo.y, w: p.nodo.w, h: p.nodo.h, dir: p.nodo.dir, apex: p.nodo.apex ?? 0.5 }, C = Trazos.contorno(f, 96);
      if (ink.length === 1) {
        const a = Trazos.repartir(ink[0], 96);
        let mejor = null;
        for (const s of [1, -1]) for (let o = 0; o < 96; o += 2) { let d = 0; for (let i = 0; i < 96; i += 6) { const c = C[(((o + s * i) % 96) + 96) % 96]; d += hip(a[i][0] - c[0], a[i][1] - c[1]); } if (!mejor || d < mejor.d) mejor = { d, s, o }; }
        return [{ de: a, a: a.map((_, i) => C[(((mejor.o + mejor.s * i) % 96) + 96) % 96]), cerrado: true }];
      }
      return ink.map((t) => { const a = Trazos.repartir(t, 40); return { de: a, a: a.map((q) => C.reduce((m, c) => (hip(q[0] - c[0], q[1] - c[1]) < hip(q[0] - m[0], q[1] - m[1]) ? c : m))) }; });
    }
    if (p.clase === 'linea') {
      const e = E.edge(p.id), g = E.edgeGeom(e);
      if (p.hacia) return ink.map((t) => { const a = Trazos.repartir(t, 24); return { de: a, a: a.map((q) => [p.hacia.punto[0] + (q[0] - p.hacia.punto[0]) * 0.35, p.hacia.punto[1] + (q[1] - p.hacia.punto[1]) * 0.35]) }; });
      const cam = camino(g, e.route), eje = ink.reduce((m, t) => (Trazos.largo(t) > Trazos.largo(m) ? t : m));
      return ink.map((t) => {
        const a = Trazos.repartir(t, 64);
        if (t !== eje) { const q = [g.s, g.t].map((v) => [v.x, v.y]).sort((u, v) => hip(a[0][0] - u[0], a[0][1] - u[1]) - hip(a[0][0] - v[0], a[0][1] - v[1]))[0]; return { de: a, a: a.map(() => q) }; }
        const b = Trazos.repartir(cam, 64);
        if (hip(a[0][0] - b[0][0], a[0][1] - b[0][1]) > hip(a[0][0] - b[63][0], a[0][1] - b[63][1])) b.reverse();
        return { de: a, a: b };
      });
    }
    // Texto: las letras se encogen hasta ocupar el sitio del texto
    const n = E.node(p.id), o = p.caja && !p.anima ? p.caja : cajaDe(ink), fo = E.els.node.get(p.id)?.querySelector('.node-fo'), div = fo?.firstChild;
    if (!n || !div) return [];
    const r = document.createRange(); r.selectNodeContents(div);
    const c = r.getBoundingClientRect(), a = E.toWorld(c.left, c.top), b = E.toWorld(c.right, c.bottom), q = { x: a.x, y: a.y, w: Math.max(b.x - a.x, 1), h: Math.max(b.y - a.y, 1) };
    if (p.anima) { q.x += q.w * 0.6; q.w *= 0.4; }
    return ink.map((t) => { const d = Trazos.repartir(t, Math.min(64, Math.max(6, t.length))); return { de: d, a: d.map(([x, y]) => [q.x + ((x - o.x) / (o.w || 1)) * q.w, q.y + q.h * 0.2 + ((y - o.y) / (o.h || 1)) * q.h * 0.6]), x: (d[0][0] - o.x) / (o.w || 1) }; });
  }
  function transformar(p) {
    if (!window.Mov || Mov.reduce()) { if (p.une) E.flashEdge(p.id); return; }
    const g = E.els.node.get(p.id) || E.els.edge.get(p.id);
    if (!g) return;
    const deTexto = p.clase === 'texto', z = px(), o = p.nodo || p.linea || E.edge(p.id);
    const meta = deTexto ? null : p.nodo ? E.style(p.nodo, 'stroke') : o?.color, ancho = p.nodo ? E.style(p.nodo, 'strokeWidth') : o?.width || 2;
    const D = destinos(p), ini = S.penColor || TINTA;
    const caps = D.map((d) => ({ ...d, el: E.el('path', { class: 'trazo-vivo', fill: 'none', stroke: ini, 'stroke-width': 3 / z, d: trazado(d.de) }, E.fx) }));
    requestAnimationFrame(() => caps.forEach((c) => { if (meta) { c.el.style.stroke = meta; c.el.style.strokeWidth = ancho; } }));
    // Lo de verdad espera debajo y aparece cuando la tinta llega; la tinta se va sin saltos
    const entra = deTexto ? (p.anima ? null : g.querySelector('.node-text')) : p.hacia ? null : g;
    const ver = entra?.animate(deTexto ? [{ opacity: 0, clipPath: 'inset(-10% 100% -10% 0)' }, { opacity: 0.2, clipPath: 'inset(-10% 100% -10% 0)', offset: 0.35 }, { opacity: 1, clipPath: 'inset(-10% -2% -10% 0)' }]
      : [{ opacity: 0 }, { opacity: 0, offset: 0.62 }, { opacity: 1 }], { duration: deTexto ? 560 : 480, easing: deTexto ? 'cubic-bezier(0.3, 0, 0.2, 1)' : 'linear' });
    const t0 = performance.now(), total = deTexto ? 430 : 460;
    let fuera = false;
    const acabar = () => { if (fuera) return; fuera = true; caps.forEach((c) => c.el.remove()); ver?.cancel(); anims.delete(acabar); };
    anims.add(acabar);
    if (!deTexto) caps.forEach((c) => c.el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: total + 90, fill: 'forwards' }));
    Mov.loop(() => {
      if (fuera) return false;
      const t = performance.now() - t0;
      caps.forEach((c) => {
        const k = Math.min(1, Math.max(0, (t - (deTexto ? c.x * 130 : 0)) / (total - (deTexto ? 130 : 40)))), m = muelle(k);
        c.el.setAttribute('d', trazado(c.de.map((q, i) => [q[0] + (c.a[i][0] - q[0]) * m, q[1] + (c.a[i][1] - q[1]) * m]), c.cerrado && m > 0.6));
        if (deTexto) c.el.style.opacity = String(Math.max(0, 1 - k * 1.35));
      });
      if (t < total + 90) return true;
      acabar();
      if (p.une) E.flashEdge(p.id);
      return false;
    });
  }
  // Llega, se pasa un 4 % y se asienta: la misma sensación que --spring
  const muelle = (k) => (k >= 1 ? 1 : 1 - Math.exp(-6.2 * k) * (Math.cos(7.2 * k) + 0.35 * Math.sin(7.2 * k)) * (1 - k * k * k));

  /* ---------- Preguntar antes ---------- */
  function proponer(plan) {
    quitarPropuesta();
    const planes = plan.planes || [plan], z = px(), g = E.el('g', { class: 'lapiz-propuesta' }, E.fx);
    let caja = null;
    for (const p of planes) {
      const b = p.caja || cajaDe(p.tinta);
      caja = caja ? union(caja, b) : b;
      p.quitar.forEach((id) => E.els.stroke.get(id)?.classList.add('en-duda'));
      const a = { class: 'shape-preview', fill: 'none', 'stroke-width': 2 / z, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
      if (p.clase === 'figura') { const n = p.nodo; E.el('path', { ...a, stroke: E.style(n, 'stroke'), d: trazado(Trazos.contorno({ tipo: n.kind, x: n.x, y: n.y, w: n.w, h: n.h, dir: n.dir, apex: n.apex ?? 0.5 }, 96), true) }, g); }
      if (p.linea) { const e = p.linea, m = (h) => (h === 'none' ? null : E.markerFor(e.color, h)); E.el('path', { ...a, stroke: e.color, d: E.edgeGeom(e).d, 'marker-start': m(e.startHead), 'marker-end': m(e.endHead) }, g); }
    }
    const pill = document.createElement('div');
    pill.className = 'lapiz-pregunta';
    pill.setAttribute('role', 'group');
    pill.setAttribute('aria-label', 'Corregir el trazo');
    pill.innerHTML = `<span class="lapiz-que">${plan.clase === 'texto' ? escapeHtml(plan.leido).replace(/\n/g, ' ↵ ') : escapeHtml(plan.texto)}</span>
      <button type="button" class="btn btn-sm btn-primary" data-si title="Usar (Intro)">${icon('check', 'icon-sm')}Usar</button>
      <button type="button" class="btn btn-sm btn-ghost" data-no title="Dejar el trazo (Esc)">Dejar el trazo</button>`;
    E.wrap.appendChild(pill);
    propuesta = { plan, g, pill, caja };
    pill.addEventListener('pointerdown', (e) => e.stopPropagation());
    pill.querySelector('[data-si]').addEventListener('click', aceptar);
    pill.querySelector('[data-no]').addEventListener('click', () => { quitarPropuesta(); volver(); });
    colocar();
    decir(`${plan.texto}. Intro para usarlo, Escape para dejar el trazo`);
  }
  const volver = () => E.wrap.querySelector('.board-svg')?.focus({ preventScroll: true });
  function colocar() {                                                        // bajo lo dibujado, sin salirse del lienzo
    if (!propuesta) return;
    const { pill, caja } = propuesta, z = px(), W = E.wrap.clientWidth, H = E.wrap.clientHeight;
    const x = S.view.x + (caja.x + caja.w / 2) * z - pill.offsetWidth / 2, abajo = S.view.y + (caja.y + caja.h) * z + 12, arriba = S.view.y + caja.y * z - pill.offsetHeight - 12;
    pill.style.left = `${Math.max(8, Math.min(W - pill.offsetWidth - 8, x))}px`;
    pill.style.top = `${Math.max(8, Math.min(H - pill.offsetHeight - 8, abajo + pill.offsetHeight < H - 60 ? abajo : arriba))}px`;
  }
  function aceptar() {
    const p = propuesta?.plan;
    quitarPropuesta();
    volver();
    const sigueAhi = (q) => q.quitar.every((id) => E.stroke(id) || E.edge(id) || E.node(id)) && (q.cambios || []).every(([id]) => E.node(id) || E.edge(id));
    if (p && (p.planes || [p]).every(sigueAhi)) aplicar(p);
  }
  function quitarPropuesta() {
    if (!propuesta) return;
    propuesta.g.remove(); propuesta.pill.remove();
    document.querySelectorAll('.stroke.en-duda').forEach((e) => e.classList.remove('en-duda'));
    propuesta = null;
  }

  /* ---------- Selector de la barra ---------- */
  function cambiarModo(m) {
    if (m === modo()) return;
    window.Prefs?.set('tablero.lapiz', m);
    olvidar();                                                                // lo dibujado se queda tal cual
    pintar();
    if (m === 'perfecto') Escritura.preparar().catch(sinLector);
    toast(m === 'perfecto' ? 'Lápiz perfecto: lo que dibujes se ordena al soltar (Ctrl + Z devuelve tu trazo)' : 'Lápiz libre: los trazos se quedan como los dibujas', { type: 'info', duration: 2200 });
  }
  function pintar() {
    if (!ui) return;
    const p = activo(), b = document.querySelector('.tool-btn[data-tool="pen"]');
    ui.querySelectorAll('[data-modo]').forEach((x) => x.setAttribute('aria-pressed', String((x.dataset.modo === 'perfecto') === p)));
    ui.querySelector('[data-aplicar]').hidden = !p;
    b.classList.toggle('es-perfecto', p);
    const t = p ? 'Lápiz perfecto (P o 7) · otra vez P: lápiz libre' : 'Lápiz (P o 7) · quieto al acabar: se convierte en forma · otra vez P: lápiz perfecto';
    b.title = t; b.setAttribute('aria-label', t);
  }
  function herramienta(t) {
    if (!ui) return;
    if (t !== 'pen') { if (grupo) { clearTimeout(reloj); const g = grupo; grupo = null; mirar(g); } quitarPropuesta(); }   // se suelta el lápiz: lo último se mira ya
    else if (activo()) Escritura.preparar().catch(sinLector);
    const ver = t === 'pen';
    if (ui.hidden === !ver) return;
    ui.hidden = !ver;
    if (ver) requestAnimationFrame(() => { const bar = ui.parentElement; if (bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: ui.offsetLeft - bar.offsetLeft - 60, behavior: Mov.reduce() ? 'auto' : 'smooth' }); });
  }
  function menuAplicar(b) {
    const poner = (v) => () => { window.Prefs?.set('tablero.lapiz-aplicar', v); quitarPropuesta(); };
    openMenu(b, [
      { label: 'Corregir al instante', icon: 'zap', checked: alInstante(), onClick: poner('instante') },
      { label: 'Preguntar antes de cambiar', icon: 'circle-help', checked: !alInstante(), onClick: poner('preguntar') },
    ], { align: 'start' });
  }
  function tecla(e) {
    if (propuesta && e.key === 'Enter') { aceptar(); return true; }
    if (propuesta && e.key === 'Escape') { quitarPropuesta(); return true; }
    if (e.key.toLowerCase() === 'p' && !e.shiftKey && !e.repeat && S.tool === 'pen') { cambiarModo(activo() ? 'libre' : 'perfecto'); return true; }
    return false;
  }
  const acciones = () => [
    activo() ? ['Lápiz: pasar a libre', ['P', 'P'], 'pencil', () => { E.setTool('pen'); cambiarModo('libre'); }]
      : ['Lápiz: pasar a perfecto (ordena figuras y escritura)', ['P', 'P'], 'wand-sparkles', () => { E.setTool('pen'); cambiarModo('perfecto'); }],
    alInstante() ? ['Lápiz perfecto: preguntar antes de cambiar', [], 'circle-help', () => window.Prefs?.set('tablero.lapiz-aplicar', 'preguntar')]
      : ['Lápiz perfecto: corregir al instante', [], 'zap', () => window.Prefs?.set('tablero.lapiz-aplicar', 'instante')],
  ];
  function decir(t) { if (aviso) { aviso.textContent = ''; aviso.textContent = t; } }
  function sinLector() {
    if (avisado) return;
    avisado = true;
    toast('No se pudo abrir el lector de escritura: las figuras sí se corrigen', { type: 'error' });
  }

  function montar(piezas) {
    E = piezas; S = E.S;
    ui = document.getElementById('penModes');
    aviso = document.createElement('span');
    aviso.className = 'sr-only';
    aviso.setAttribute('role', 'status');
    E.wrap.appendChild(aviso);
    ui.querySelectorAll('[data-modo]').forEach((b) => b.addEventListener('click', () => cambiarModo(b.dataset.modo)));
    ui.querySelector('[data-aplicar]').addEventListener('click', (e) => menuAplicar(e.currentTarget));
    document.addEventListener('prefs:changed', pintar);
    window.Prefs?.ready?.then(pintar).catch(() => {});
    new MutationObserver(colocar).observe(E.wrap.querySelector('.board-world'), { attributes: true, attributeFilter: ['transform'] });   // sigue al zoom y al desplazamiento
    pintar();
  }

  window.LapizPerfecto = { activo, empieza, mueve, suelta, olvidar, herramienta, tecla, acciones, montar };
})();
