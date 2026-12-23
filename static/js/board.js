/* ==========================================================================
   board.js — tablero del Inbox en SVG propio (formato 2, ver app/board_convert.py)

   Modelo: nodes (formas con su texto dentro), edges (conectores anclados a
   formas o con extremos libres) y strokes (dibujo a mano). Los conectores no
   guardan geometría: se calculan desde sus formas (lado fijo o automático,
   enrutado recto / ortogonal / curvo), así siguen a la forma al moverla,
   redimensionarla, moverla junto a otras o hacer zoom.
   Vista (desplazamiento + zoom) = una sola transformación del grupo «mundo».
   Repintado incremental: cada elemento guarda su firma y solo se rehace si cambia.
   Historial: instantáneas por elemento con cadenas compartidas (lo que no cambia
   no ocupa memoria otra vez), así el deshacer no tiene un límite práctico.

   Depende de ui.js (api, toast, uiPrompt, uiConfirm, openMenu, icon) y de
   sortable.js (soltar elementos del Inbox y formas de la paleta en el tablero).
   Usa el almacén único (Items, items.js) para mostrar y editar las tarjetas enlazadas.
   ========================================================================== */
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const XHTML = 'http://www.w3.org/1999/xhtml';
  const GRID = 20;
  const MIN_ZOOM = 0.03, MAX_ZOOM = 4; // 3 %: «Ajustar» encuadra también tableros muy extensos
  const HISTORY_MAX = 5000;
  const STUB = 22;          // tramo recto al salir de una forma (enrutado ortogonal)
  const HEADER = 34;        // franja del título de un contenedor
  const GUIDE_PX = 6;       // distancia en pantalla a la que engancha una guía

  // Catppuccin Mocha (acentos). Se guardan como hex en el tablero.
  const PALETTE = [
    ['Lavanda', '#b4befe'], ['Azul', '#89b4fa'], ['Zafiro', '#74c7ec'], ['Cielo', '#89dceb'], ['Verde azulado', '#94e2d5'],
    ['Verde', '#a6e3a1'], ['Amarillo', '#f9e2af'], ['Melocotón', '#fab387'], ['Granate', '#eba0ac'], ['Rojo', '#f38ba8'],
    ['Malva', '#cba6f7'], ['Rosa', '#f5c2e7'], ['Flamenco', '#f2cdcd'], ['Texto', '#cdd6f4'], ['Superficie', '#585b70'],
  ];
  const DEFAULTS = {
    box: { fill: '#89b4fa26', stroke: '#89b4fa', color: '#cdd6f4', fontSize: 16, strokeWidth: 2, w: 180, h: 90 },
    rect: { fill: '#89b4fa26', stroke: '#89b4fa', color: '#cdd6f4', fontSize: 16, strokeWidth: 2, w: 180, h: 90 },
    ellipse: { fill: '#cba6f726', stroke: '#cba6f7', color: '#cdd6f4', fontSize: 16, strokeWidth: 2, w: 160, h: 100 },
    diamond: { fill: '#f9e2af26', stroke: '#f9e2af', color: '#cdd6f4', fontSize: 15, strokeWidth: 2, w: 160, h: 110 },
    triangle: { fill: '#a6e3a126', stroke: '#a6e3a1', color: '#cdd6f4', fontSize: 15, strokeWidth: 2, w: 160, h: 130 },
    hexagono: { fill: '#94e2d526', stroke: '#94e2d5', color: '#cdd6f4', fontSize: 16, strokeWidth: 2, w: 180, h: 110 },
    concepto: { fill: '#313244', stroke: '#b4befe', color: '#cdd6f4', fontSize: 15, strokeWidth: 1.5, w: 200, h: 96 },
    lista: { fill: '#313244', stroke: '#89b4fa', color: '#cdd6f4', fontSize: 15, strokeWidth: 1.5, w: 240, h: 90 },
    progreso: { fill: '#313244', stroke: '#94e2d5', color: '#cdd6f4', fontSize: 15, strokeWidth: 1.5, w: 230, h: 76 },
    sticky: { fill: '#f9e2af', stroke: '#f9e2af', color: '#1e1e2e', fontSize: 16, strokeWidth: 0, w: 180, h: 160 },
    text: { fill: 'none', stroke: 'none', color: '#cdd6f4', fontSize: 20, strokeWidth: 0, w: 200, h: 44 },
    container: { fill: '#585b7026', stroke: '#7f849c', color: '#cdd6f4', fontSize: 15, strokeWidth: 1.5, w: 380, h: 260 },
    inbox: { fill: '#313244', stroke: '#94e2d5', color: '#cdd6f4', fontSize: 14, strokeWidth: 2, w: 220, h: 96 },
    // Algo del panel que no es una tarea (evento, proyecto, asignatura, tema o nota): enlaza con su página (lienzo-paneles.js)
    enlace: { fill: '#313244', stroke: '#89b4fa', color: '#cdd6f4', fontSize: 14, strokeWidth: 1.5, w: 230, h: 84 },
    // Hoja de ruta de un canal (rutas-lienzo.js): cabecera, bloque de una rama y vídeo
    ruta: { fill: '#b4befe1f', stroke: '#b4befe', color: '#cdd6f4', fontSize: 16, strokeWidth: 1.5, w: 720, h: 140 },
    rama: { fill: '#7f849c14', stroke: '#7f849c', color: '#cdd6f4', fontSize: 16, strokeWidth: 1.5, w: 480, h: 320 },
    video: { fill: '#313244', stroke: '#7f849c', color: '#cdd6f4', fontSize: 13, strokeWidth: 1.5, w: 200, h: 200 },
  };
  const deRuta = (n) => !!window.RutaLienzo && RutaLienzo.es(n);
  const esCaja = (n) => n.kind === 'container' || n.kind === 'rama';  // lleva dentro otras formas y va detrás de ellas
  const RX = { box: 0, rect: 12, sticky: 4, text: 6, container: 10, inbox: 12, ruta: 16, rama: 16, video: 10, concepto: 18, enlace: 12 };
  const LINE_DEFAULTS = { color: '#89b4fa', width: 2, route: 'straight', startHead: 'none', endHead: 'arrow', dash: 'solid' };
  const TYPE_COLORS = { tarea: '#94e2d5', idea: '#fab387', nota: '#fab387', rutina: '#cba6f7' }; // 'nota' = idea en tableros antiguos
  const NUEVAS_FORMAS = [
    ['lista', 'Lista con casillas', 'list-checks'], ['progreso', 'Progreso', 'chart-column'],
    ['concepto', 'Concepto', 'waypoints'], ['hexagono', 'Hexágono', 'shapes'],
  ];
  const SHAPES = [
    ['box', 'Rectángulo'], ['rect', 'Redondeado'], ['ellipse', 'Elipse'], ['diamond', 'Rombo'], ['triangle', 'Triángulo'], ['sticky', 'Nota adhesiva'],
    ['text', 'Texto'], ['container', 'Contenedor'], ['line', 'Línea'], ['arrow', 'Flecha'], ...NUEVAS_FORMAS,
  ];
  // Marco opcional de un texto suelto: la misma caja del texto dibujada con esta forma
  const FRAMES = [['none', 'Sin marco'], ['box', 'Rectángulo'], ['rect', 'Redondeado'], ['ellipse', 'Elipse'], ['diamond', 'Rombo']];
  const shapeOf = (n) => (n.kind === 'text' && n.frame ? n.frame : n.kind);
  const HEADS = [['none', 'Ninguna'], ['arrow', 'Flecha'], ['open', 'Flecha abierta'], ['diamond', 'Rombo'], ['circle', 'Círculo']];
  const ROUTES = [['straight', 'Recto', 'slash'], ['orthogonal', 'Ortogonal', 'corner-down-right'], ['curved', 'Curvo', 'spline']];
  const TRI_DIRS = [['n', 'Hacia arriba', 'arrow-up'], ['e', 'Hacia la derecha', 'arrow-right'], ['s', 'Hacia abajo', 'arrow-down'], ['w', 'Hacia la izquierda', 'arrow-left']];
  const DASHES = [['solid', 'Continua'], ['dashed', 'Discontinua'], ['dotted', 'Punteada']];
  const WIDTHS = [1, 2, 3, 4, 6];
  // Herramientas: letra y número (1–9 en el orden de la barra flotante)
  const TOOL_KEYS = { v: 'select', h: 'hand', r: 'rect', d: 'diamond', o: 'ellipse', a: 'arrow', p: 'pen', t: 'text', s: 'sticky', e: 'eraser' };
  const NUM_TOOLS = ['select', 'rect', 'diamond', 'ellipse', 'arrow', 'line', 'pen', 'text', 'sticky'];
  const SKETCH = [['0', 'Limpio'], ['1', 'A mano']];
  // Formas que se pueden cambiar unas por otras sin perder nada (clic derecho → Forma)
  const GEOMETRICAS = new Set(['box', 'rect', 'ellipse', 'diamond', 'triangle', 'hexagono']);
  const FILLS = [['solid', 'Sólido'], ['hachure', 'Rayado'], ['cross', 'Cruzado']];
  const SIDES = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };

  const $ = (sel, root = document) => root.querySelector(sel);
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMobile = () => window.matchMedia('(max-width: 767px)').matches;
  const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 10)}`;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const snapTo = (v) => Math.round(v / GRID) * GRID;
  const r1 = (v) => Math.round(v * 10) / 10;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const base = (c) => (typeof c === 'string' && c.startsWith('#') ? c.slice(0, 7) : c);
  const cleanText = (s) => (s || '').replace(/^---\s*/, '');

  /* ---------- Estado ---------- */
  const S = {
    boards: [], boardId: null, doc: emptyDoc(), view: { x: 0, y: 0, zoom: 1 },
    sel: new Set(), tool: 'select', snap: true, minimap: true, propsOpen: true, propsMode: 'float', sheetOpen: false,
    past: [], future: [], clipboard: null, style: null, pasteCount: 0, lineDefaults: { ...LINE_DEFAULTS },
    editing: null, gesture: null, pointers: new Map(), space: false, dirty: false, saveTimer: null, hover: null, version: 0,
    // Conflictos entre dispositivos (app/boards.py): revisión del lienzo con que se cargó o que devolvió el último guardado
    rev: null, conflict: null, forceNext: false, hasPrev: false,
  };
  // El panel completo empieza cerrado (tanda 6): lo de cada día está en la barra corta junto a la selección
  // Se entra como se dejó: preferencias `tablero.panel-propiedades` y `tablero.minimapa` (antes, en cada navegador)
  let panelesTocados = false;
  function recordarPanel(clave, on) { panelesTocados = true; window.Prefs?.set(clave, on); }
  function leerPaneles() {
    let antes = false;
    try { antes = localStorage.getItem('board-props') === 'open'; } catch { /* sin almacenamiento */ }
    S.propsOpen = window.Prefs ? !!Prefs.get('tablero.panel-propiedades', antes) : antes;
    S.minimap = !window.Prefs || Prefs.get('tablero.minimapa', true) !== false;
  }
  leerPaneles();
  function alternarMinimapa() {
    S.minimap = !S.minimap;
    recordarPanel('tablero.minimapa', S.minimap);
    renderMinimap(); updateToolbarState();
  }

  // Trazo de lo nuevo (limpio o a mano): se recuerda en este navegador, como el panel de propiedades
  try { S.sketchNew = localStorage.getItem('board-sketch') === '1'; } catch { S.sketchNew = false; }
  function setSketchNew(on) { S.sketchNew = !!on; try { localStorage.setItem('board-sketch', on ? '1' : '0'); } catch {} }
  const sketchNewEdge = () => (S.sketchNew ? { sketch: 1 } : {});

  function emptyDoc() { return { format: 2, nodes: [], edges: [], strokes: [] }; }
  const node = (id) => S.doc.nodes.find((n) => n.id === id);
  const edge = (id) => S.doc.edges.find((e) => e.id === id);
  const stroke = (id) => S.doc.strokes.find((s) => s.id === id);
  const item = (id) => node(id) || edge(id) || stroke(id);
  const style = (n, key) => n[key] ?? DEFAULTS[n.kind]?.[key] ?? DEFAULTS.rect[key];
  const unit = (n) => style(n, 'fontSize') / (DEFAULTS[n.kind]?.fontSize || 16); // escala de los detalles de la forma
  const padOf = (n) => Math.max(2, r1(style(n, 'fontSize') * 0.625));
  const eRoute = (e) => e.route || 'straight';
  const eHead = (e, end) => (end === 'start' ? e.startHead || 'none' : e.endHead || (e.head === 'none' ? 'none' : 'arrow'));
  const eDash = (e) => e.dash || (e.dashed ? 'dashed' : 'solid');
  const inboxItem = (n) => (n.kind === 'inbox' && window.Items?.state.loaded ? Items.get(n.inboxId) : null);
  const CARD_STEP = 26, CARD_FOOT = 26, CARD_MIN = 64;  // alto de un paso y del pie en una tarjeta del Inbox

  /* ---------- DOM ---------- */
  let body, wrap, svg, defs, grid, world, layers, overlay, fx, mini, miniWorld, miniView, statusEl, zoomLabel, props, quick;

  function el(tag, attrs = {}, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }
  function attrs(e, a) { for (const [k, v] of Object.entries(a)) { if (v === undefined || v === null || v === false) e.removeAttribute(k); else e.setAttribute(k, v); } }

  function buildDom() {
    wrap = $('#boardWrap');
    body = $('#boardBody');
    svg = el('svg', { class: 'board-svg', role: 'application', 'aria-label': 'Lienzo del tablero', tabindex: '0' }, wrap);
    defs = el('defs', {}, svg);
    const pat = el('pattern', { id: 'boardGrid', width: GRID, height: GRID, patternUnits: 'userSpaceOnUse' }, defs);
    el('circle', { cx: 1, cy: 1, r: 1, class: 'grid-dot' }, pat);
    grid = el('rect', { class: 'board-grid', width: '100%', height: '100%', fill: 'url(#boardGrid)' }, svg);
    world = el('g', { class: 'board-world' }, svg);
    layers = { strokes: el('g', {}, world), edges: el('g', {}, world), nodes: el('g', {}, world) };
    overlay = el('g', { class: 'board-overlay' }, world);
    fx = el('g', { class: 'board-fx', 'aria-hidden': 'true' }, world);  // efectos de un momento: nunca se exportan ni se guardan
    mini = $('#boardMinimap');
    const msvg = el('svg', { class: 'minimap-svg', 'aria-hidden': 'true' }, mini);
    miniWorld = el('g', {}, msvg);
    miniView = el('rect', { class: 'minimap-view' }, msvg);
    statusEl = $('#boardSaveStatus');
    zoomLabel = $('#zoomLabel');
    props = document.createElement('aside');
    props.className = 'board-props';
    props.id = 'boardProps';
    props.hidden = true;
    props.setAttribute('aria-label', 'Propiedades de la selección');
    body.appendChild(props);
    quick = document.createElement('div');
    quick.className = 'board-float board-quick';
    quick.hidden = true;
    quick.setAttribute('role', 'toolbar');
    quick.setAttribute('aria-label', 'Estilo rápido de la selección');
    body.appendChild(quick);
    wireQuick();
  }

  /* ---------- Lienzo claro u oscuro ----------
     Los colores del tablero se guardan pensados para fondo oscuro. El lienzo claro los invierte solo en
     pantalla (y al exportar), como hacen las pizarras de dibujo: nada guardado cambia y se puede volver. */
  const CANVAS = [['oscuro', 'Oscuro', 'moon'], ['claro', 'Claro', 'sun'], ['auto', 'Como el panel', 'sun-moon']];
  const canvasPref = () => (window.Prefs ? Prefs.get('tablero.lienzo', 'oscuro') : 'oscuro');
  const canvasLight = () => { const v = canvasPref(); return v === 'claro' || (v === 'auto' && getComputedStyle(document.documentElement).colorScheme === 'light'); };
  function applyCanvas() {
    if (!wrap) return;
    wrap.classList.toggle('is-light', canvasLight());
    const b = $('#btnCanvas');
    if (b) {
      const cur = CANVAS.find(([v]) => v === canvasPref()) || CANVAS[0];
      b.innerHTML = icon(cur[2]);
      b.setAttribute('aria-label', `Lienzo: ${cur[1].toLowerCase()} (cambiar con Alt+Shift+D)`);
      b.title = `Lienzo: ${cur[1].toLowerCase()} · Alt+Shift+D`;
    }
  }
  function cycleCanvas() {
    const i = CANVAS.findIndex(([v]) => v === canvasPref());
    const next = CANVAS[(i + 1) % CANVAS.length];
    window.Prefs?.set('tablero.lienzo', next[0]);
    applyCanvas();
    toast(`Lienzo ${next[1].toLowerCase()}`, { type: 'info', duration: 1200 });
  }
  /* ---------- Cuadrícula ----------
     Encendida: se ven los puntos y lo que se mueve, crea o estira encaja en ellos y en las guías. Apagada: sin puntos y
     sin ningún imán, todo queda justo donde se suelta. Se recuerda (preferencia tablero.cuadricula). */
  function applySnap() {
    S.snap = !window.Prefs || Prefs.get('tablero.cuadricula', true) !== false;
    if (!grid) return;
    grid.style.opacity = !S.snap || S.view.zoom < 0.35 ? 0 : 1;
    const b = $('#btnSnap');
    b.setAttribute('aria-pressed', String(S.snap));
    b.title = `Cuadrícula: ${S.snap ? 'visible y con ajuste' : 'oculta, movimiento libre'} (G)`;
  }
  function toggleSnap() {
    const on = !S.snap;
    window.Prefs?.set('tablero.cuadricula', on);
    applySnap();
    toast(on ? 'Cuadrícula y ajuste activados' : 'Cuadrícula desactivada: movimiento libre', { type: 'info', duration: 1400 });
  }
  document.addEventListener('prefs:changed', applySnap);
  // Primera visita con este navegador (sin copia local): al llegar las preferencias, los paneles como se dejaron
  window.Prefs?.ready.then(() => { if (!panelesTocados) { leerPaneles(); if (S.boardId) { renderMinimap(); renderProps(); updateToolbarState(); } } });
  document.addEventListener('themechange', () => setTimeout(applyCanvas));
  document.addEventListener('prefs:changed', applyCanvas);

  /* ---------- Vista ---------- */
  function applyView() {
    const { x, y, zoom } = S.view;
    world.setAttribute('transform', `translate(${x} ${y}) scale(${zoom})`);
    const pat = $('#boardGrid', defs);
    const g = GRID * zoom;
    pat.setAttribute('width', g); pat.setAttribute('height', g);
    pat.setAttribute('x', x % g); pat.setAttribute('y', y % g);
    grid.style.opacity = !S.snap || zoom < 0.35 ? 0 : 1;
    zoomLabel.textContent = Math.round(zoom * 100) + '%';
    placeQuick();
    renderMinimapSoon();
    saveViewSoon();
  }
  let viewTimer;
  function saveViewSoon() {
    clearTimeout(viewTimer);
    viewTimer = setTimeout(() => { try { localStorage.setItem('board-view:' + S.boardId, JSON.stringify(S.view)); } catch {} }, 300);
  }
  function toWorld(cx, cy) {
    const r = svg.getBoundingClientRect();
    return { x: (cx - r.left - S.view.x) / S.view.zoom, y: (cy - r.top - S.view.y) / S.view.zoom };
  }
  function viewBounds(margin = 0) {
    const r = svg.getBoundingClientRect(), z = S.view.zoom, m = margin / z;
    return { x: -S.view.x / z + m, y: -S.view.y / z + m, w: r.width / z - 2 * m, h: r.height / z - 2 * m };
  }
  function zoomAt(cx, cy, factor) {
    S.anim = null;
    const r = svg.getBoundingClientRect();
    const z = clamp(S.view.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    const px = cx - r.left, py = cy - r.top;
    S.view.x = px - (px - S.view.x) * (z / S.view.zoom);
    S.view.y = py - (py - S.view.y) * (z / S.view.zoom);
    S.view.zoom = z;
    applyView();
    renderOverlay();
  }
  // Botones y teclado: el zoom se anima hacia el centro (la rueda y el pellizco siguen al dedo, sin animar)
  function zoomCenter(factor) {
    const r = svg.getBoundingClientRect(), base0 = S.anim?.target || S.view;
    const z = clamp(base0.zoom * factor, MIN_ZOOM, MAX_ZOOM), px = r.width / 2, py = r.height / 2;
    animateView({ zoom: z, x: px - (px - base0.x) * (z / base0.zoom), y: py - (py - base0.y) * (z / base0.zoom) }, true, 180);
  }
  function contentBounds(ids) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const add = (x, y) => { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); };
    S.doc.nodes.forEach((n) => { if (!ids || ids.has(n.id)) { add(n.x, n.y); add(n.x + n.w, n.y + n.h); } });
    S.doc.strokes.forEach((s) => { if (!ids || ids.has(s.id)) s.points.forEach(([x, y]) => add(x, y)); });
    S.doc.edges.forEach((e) => { if (!ids || ids.has(e.id)) [e.p1, e.p2].forEach((p) => p && add(p[0], p[1])); });
    return x1 === Infinity ? null : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  function fit(animate = true, ids = null) {
    const b = contentBounds(ids);
    const r = svg.getBoundingClientRect();
    if (!b || !r.width) { S.view = { x: r.width / 2, y: r.height / 2, zoom: 1 }; applyView(); return; }
    const pad = 60;
    const zoom = Math.min(1.25, Math.max(MIN_ZOOM, Math.min((r.width - pad * 2) / Math.max(b.w, 1), (r.height - pad * 2) / Math.max(b.h, 1))));
    animateView({ zoom, x: r.width / 2 - (b.x + b.w / 2) * zoom, y: r.height / 2 - (b.y + b.h / 2) * zoom }, animate);
  }
  function animateView(target, animate, dur = 260) {
    const anim = { target };
    S.anim = anim;  // una animación nueva sustituye a la que estuviera en marcha (clics seguidos en +/-)
    if (!animate || reduceMotion()) { S.anim = null; S.view = target; applyView(); renderOverlay(); return; }
    const from = { ...S.view }, t0 = performance.now();
    const step = (t) => {
      if (S.anim !== anim) return;
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      if (k >= 1) S.anim = null;
      S.view = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, zoom: from.zoom + (target.zoom - from.zoom) * e };
      applyView(); renderOverlay();
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---------- Geometría de los conectores ---------- */
  function center(n) { return { x: n.x + n.w / 2, y: n.y + n.h / 2 }; }
  // Triángulo: `dir` es hacia dónde apunta (n por defecto) y `apex`, dónde cae la punta a lo largo de la base (0…1)
  const poligono = n => n.kind === 'hexagono' || n.kind === 'triangle';
  const vertices = n => n.kind === 'hexagono'
    ? [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]].map(([x, y]) => [x * n.w, y * n.h])
    : Trazos.puntosTriangulo(n.w, n.h, n.dir, n.apex ?? 0.5);
  // Del centro de la caja hacia (dx, dy), dónde se corta el contorno (en múltiplos de ese vector)
  function cortePoligono(n, dx, dy) {
    const P = vertices(n).map(([x, y]) => [x - n.w / 2, y - n.h / 2]);
    let t = 0;
    P.forEach((a, i) => {
      const b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) return;
      const k = (a[0] * ey - a[1] * ex) / den, u = (a[0] * dy - a[1] * dx) / den;
      if (k > t && u >= -1e-6 && u <= 1 + 1e-6) t = k;
    });
    return t;
  }
  function sidePoint(n, side, gap = 0) {
    const c = center(n), [nx, ny] = SIDES[side];
    if (poligono(n)) { const t = cortePoligono(n, nx, ny) + gap; return { x: c.x + nx * t, y: c.y + ny * t }; }
    return { x: c.x + nx * (n.w / 2 + gap), y: c.y + ny * (n.h / 2 + gap) };
  }
  function sideToward(n, p) {
    const c = center(n), dx = (p.x - c.x) / Math.max(n.w, 1), dy = (p.y - c.y) / Math.max(n.h, 1);
    return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'e' : 'w') : (dy >= 0 ? 's' : 'n');
  }
  // Punto del borde de la forma en dirección a (tx, ty)
  function borderPoint(n, tx, ty, gap = 6) {
    const c = center(n);
    const dx = tx - c.x, dy = ty - c.y;
    if (!dx && !dy) return c;
    const a = n.w / 2 + gap, b = n.h / 2 + gap;
    if (poligono(n)) { const t = cortePoligono(n, dx, dy) + gap / Math.hypot(dx, dy); return { x: c.x + dx * t, y: c.y + dy * t }; }
    let t;
    const sk = shapeOf(n);
    if (sk === 'ellipse') t = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
    else if (sk === 'diamond') t = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);
    else t = Math.min(a / Math.abs(dx || 1e-9), b / Math.abs(dy || 1e-9));
    return { x: c.x + dx * t, y: c.y + dy * t };
  }
  function endInfo(e, which) {
    const n = e[which] && node(e[which]);
    if (n) return { n, side: e[which + 'Side'] || null };
    const p = which === 'from' ? e.p1 : e.p2;
    return { p: { x: p?.[0] ?? 0, y: p?.[1] ?? 0 } };
  }
  function edgeGeom(e) {
    const A = endInfo(e, 'from'), B = endInfo(e, 'to'), route = eRoute(e);
    const gA = eHead(e, 'start') === 'none' ? 6 : 9, gB = eHead(e, 'end') === 'none' ? 6 : 9;
    const ref = (I) => (I.n ? (I.side ? sidePoint(I.n, I.side) : center(I.n)) : I.p);
    const ra = ref(A), rb = ref(B);
    let sa = A.side, sb = B.side;
    if (route !== 'straight') { if (A.n && !sa) sa = sideToward(A.n, rb); if (B.n && !sb) sb = sideToward(B.n, ra); }
    const s = A.n ? (sa ? sidePoint(A.n, sa, gA) : borderPoint(A.n, rb.x, rb.y, gA)) : A.p;
    const t = B.n ? (sb ? sidePoint(B.n, sb, gB) : borderPoint(B.n, ra.x, ra.y, gB)) : B.p;
    if (route === 'orthogonal') {
      const pts = orthoRoute(s, sa, t, sb);
      return { s, t, pts, d: roundedPath(pts, 8), mid: polyMid(pts) };
    }
    if (route === 'curved') {
      const dist = Math.hypot(t.x - s.x, t.y - s.y), k = clamp(dist * 0.4, 30, 220);
      const c1 = sa ? { x: s.x + SIDES[sa][0] * k, y: s.y + SIDES[sa][1] * k } : { x: s.x + (t.x - s.x) / 3, y: s.y + (t.y - s.y) / 3 };
      const c2 = sb ? { x: t.x + SIDES[sb][0] * k, y: t.y + SIDES[sb][1] * k } : { x: t.x + (s.x - t.x) / 3, y: t.y + (s.y - t.y) / 3 };
      const mid = { x: 0.125 * s.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * t.x, y: 0.125 * s.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * t.y };
      return { s, t, pts: [s, c1, c2, t], d: `M${s.x},${s.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${t.x},${t.y}`, mid };
    }
    return { s, t, pts: [s, t], d: `M${s.x},${s.y} L${t.x},${t.y}`, mid: { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 } };
  }
  function orthoRoute(s, ds, t, dt) {
    const H = (d) => d === 'e' || d === 'w';
    const a = ds ? { x: s.x + SIDES[ds][0] * STUB, y: s.y + SIDES[ds][1] * STUB } : s;
    const b = dt ? { x: t.x + SIDES[dt][0] * STUB, y: t.y + SIDES[dt][1] * STUB } : t;
    const ha = ds ? H(ds) : dt ? !H(dt) : Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const hb = dt ? H(dt) : ds ? !H(ds) : ha;
    let mid;
    if (ha && hb) {
      const away = (ds === 'e' && dt === 'w' && b.x < a.x) || (ds === 'w' && dt === 'e' && b.x > a.x);
      if (away) { const my = (a.y + b.y) / 2; mid = [{ x: a.x, y: my }, { x: b.x, y: my }]; }
      else {
        const mx = ds && ds === dt ? (ds === 'e' ? Math.max(a.x, b.x) : Math.min(a.x, b.x)) : (a.x + b.x) / 2;
        mid = [{ x: mx, y: a.y }, { x: mx, y: b.y }];
      }
    } else if (!ha && !hb) {
      const away = (ds === 's' && dt === 'n' && b.y < a.y) || (ds === 'n' && dt === 's' && b.y > a.y);
      if (away) { const mx = (a.x + b.x) / 2; mid = [{ x: mx, y: a.y }, { x: mx, y: b.y }]; }
      else {
        const my = ds && ds === dt ? (ds === 's' ? Math.max(a.y, b.y) : Math.min(a.y, b.y)) : (a.y + b.y) / 2;
        mid = [{ x: a.x, y: my }, { x: b.x, y: my }];
      }
    } else mid = ha ? [{ x: b.x, y: a.y }] : [{ x: a.x, y: b.y }];
    const raw = [s, ...(ds ? [a] : []), ...mid, ...(dt ? [b] : []), t];
    const out = [];
    raw.forEach((p) => {
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) return;
      const prev = out[out.length - 2];
      if (prev && last && ((Math.abs(prev.x - last.x) < 0.01 && Math.abs(last.x - p.x) < 0.01) || (Math.abs(prev.y - last.y) < 0.01 && Math.abs(last.y - p.y) < 0.01))) out.pop();
      out.push(p);
    });
    return out;
  }
  function roundedPath(pts, r) {
    let d = `M${pts[0].x},${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i], a = pts[i - 1], b = pts[i + 1];
      const d1 = Math.hypot(p.x - a.x, p.y - a.y), d2 = Math.hypot(b.x - p.x, b.y - p.y);
      const rr = Math.min(r, d1 / 2, d2 / 2);
      if (rr < 0.5) { d += ` L${p.x},${p.y}`; continue; }
      const p1 = { x: p.x - ((p.x - a.x) / d1) * rr, y: p.y - ((p.y - a.y) / d1) * rr };
      const p2 = { x: p.x + ((b.x - p.x) / d2) * rr, y: p.y + ((b.y - p.y) / d2) * rr };
      d += ` L${p1.x},${p1.y} Q${p.x},${p.y} ${p2.x},${p2.y}`;
    }
    const l = pts[pts.length - 1];
    return d + ` L${l.x},${l.y}`;
  }
  function polyMid(pts) {
    const segs = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); segs.push(l); total += l; }
    let half = total / 2;
    for (let i = 0; i < segs.length; i++) {
      if (half <= segs[i] || i === segs.length - 1) {
        const k = segs[i] ? half / segs[i] : 0, a = pts[i], b = pts[i + 1];
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      }
      half -= segs[i];
    }
    return pts[0];
  }
  function markerFor(color, head) {
    const id = `mk-${head}-${color.replace(/[^a-z0-9]/gi, '')}`;
    if (!defs.querySelector('#' + id)) {
      const m = el('marker', { id, viewBox: '0 0 10 10', refX: head === 'arrow' || head === 'open' ? 8 : 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse', markerUnits: 'strokeWidth' }, defs);
      if (head === 'arrow') el('path', { d: 'M0,0 L10,5 L0,10 z', fill: color }, m);
      if (head === 'open') el('path', { d: 'M1,1 L9,5 L1,9', fill: 'none', stroke: color, 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, m);
      if (head === 'diamond') el('path', { d: 'M0,5 L5,1 L10,5 L5,9 z', fill: color }, m);
      if (head === 'circle') el('circle', { cx: 5.5, cy: 5, r: 3.5, fill: color }, m);
    }
    return `url(#${id})`;
  }
  function dashArray(dash, w) { return dash === 'dashed' ? `${r1(w * 4)} ${r1(w * 3)}` : dash === 'dotted' ? `0 ${r1(w * 2.2)}` : null; }

  /* ---------- Trazo «a mano» (generador propio, sin librerías) ----------
     Cada forma, conector o trazo con `sketch: 1` se dibuja con dos pasadas temblorosas. La semilla sale
     de su id, así que el dibujo es estable (no tiembla al moverlo) sin guardar nada más en el tablero. */
  function seedOf(id) { let h = 2166136261; for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) {
    let a = seed || 1;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const f1 = (v) => Math.round(v * 10) / 10;
  // Un tramo: curva con el centro algo combado y los extremos movidos (las esquinas se cruzan, como a mano)
  function roughSeg(x1, y1, x2, y2, rand, amp, move = true) {
    const len = Math.hypot(x2 - x1, y2 - y1) || 1, o = clamp(len * 0.012, 0.5, 2.6) * amp, j = () => (rand() * 2 - 1) * o;
    const nx = -(y2 - y1) / len, ny = (x2 - x1) / len, bow = (rand() * 2 - 1) * Math.min(len * 0.01 + 0.4, 2.2) * amp;
    const ax = x1 + j(), ay = y1 + j(), bx = x2 + j(), by = y2 + j();
    const c1 = 0.3 + rand() * 0.1, c2 = 0.6 + rand() * 0.1;
    const p = (k, b) => `${f1(ax + (bx - ax) * k + nx * b + j() * 0.4)},${f1(ay + (by - ay) * k + ny * b + j() * 0.4)}`;
    return `${move ? `M${f1(ax)},${f1(ay)} ` : ''}C${p(c1, bow)} ${p(c2, bow * 0.8)} ${f1(bx)},${f1(by)}`;
  }
  // Curva suave (Catmull-Rom) por puntos movidos un poco; cerrada = rebasa el inicio como un trazo real
  function roughCurve(pts, rand, amp, closed) {
    const j = (v) => v + (rand() * 2 - 1) * amp;
    let P = pts.map(([x, y]) => [j(x), j(y)]);
    if (P.length < 2) return '';
    // Cerrada: [último, p0 … pn-1, p0', p1'] y se dibuja de p0 a p0' (otro temblor: no cierra exacto)
    if (closed) P = [P[P.length - 1], ...P, [j(pts[0][0]), j(pts[0][1])], [j(pts[1][0]), j(pts[1][1])]];
    const from = closed ? 1 : 0, to = closed ? P.length - 2 : P.length - 1;
    let d = `M${f1(P[from][0])},${f1(P[from][1])}`;
    for (let i = from; i < to; i++) {
      const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
      d += ` C${f1(p1[0] + (p2[0] - p0[0]) / 6)},${f1(p1[1] + (p2[1] - p0[1]) / 6)} ${f1(p2[0] - (p3[0] - p1[0]) / 6)},${f1(p2[1] - (p3[1] - p1[1]) / 6)} ${f1(p2[0])},${f1(p2[1])}`;
    }
    return d;
  }
  function roughPoly(pts, rand, amp, closed) {
    let d = '';
    for (let pass = 0; pass < 2; pass++) {
      const n = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; d += roughSeg(a[0], a[1], b[0], b[1], rand, pass ? amp * 0.7 : amp) + ' '; }
    }
    return d.trim();
  }
  function ellipsePts(cx, cy, rx, ry, rand, amp) {
    const n = clamp(Math.round((rx + ry) / 9), 10, 26), a0 = rand() * Math.PI * 2, pts = [];
    for (let i = 0; i < n; i++) { const a = a0 + (i / n) * Math.PI * 2; pts.push([cx + Math.cos(a) * (rx + (rand() * 2 - 1) * amp), cy + Math.sin(a) * (ry + (rand() * 2 - 1) * amp)]); }
    return pts;
  }
  // Contorno a mano de una forma de w×h (coordenadas locales de la forma)
  function sketchShape(kind, w, h, r, seed, sw, tri = null) {
    const rand = rng(seed), amp = 0.9 + sw * 0.25;
    if (tri) return roughPoly(tri, rand, amp, true);
    if (kind === 'ellipse') {
      const rx = w / 2, ry = h / 2, a = Math.min(amp * 1.4, Math.min(rx, ry) * 0.08 + 0.6);
      return roughCurve(ellipsePts(rx, ry, rx, ry, rand, a), rand, a * 0.4, true) + ' ' + roughCurve(ellipsePts(rx, ry, rx, ry, rand, a), rand, a * 0.3, true);
    }
    if (kind === 'diamond') return roughPoly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]], rand, amp, true);
    r = Math.min(r || 0, w / 2, h / 2);
    if (r < 3) return roughPoly([[0, 0], [w, 0], [w, h], [0, h]], rand, amp, true);
    // Redondeado: cuatro lados a mano unidos por esquinas curvas, dos pasadas
    let d = '';
    for (let pass = 0; pass < 2; pass++) {
      const k = pass ? amp * 0.7 : amp, j = () => (rand() * 2 - 1) * k * 0.6;
      d += `M${f1(r + j())},${f1(j())} ` + roughSeg(r, 0, w - r, 0, rand, k, false) + ` Q${f1(w + j())},${f1(j())} ${f1(w + j())},${f1(r + j())} `
        + roughSeg(w, r, w, h - r, rand, k, false) + ` Q${f1(w + j())},${f1(h + j())} ${f1(w - r + j())},${f1(h + j())} `
        + roughSeg(w - r, h, r, h, rand, k, false) + ` Q${f1(j())},${f1(h + j())} ${f1(j())},${f1(h - r + j())} `
        + roughSeg(0, h - r, 0, r, rand, k, false) + ` Q${f1(j())},${f1(j())} ${f1(r + j())},${f1(j())} `;
    }
    return d.trim();
  }
  function sketchEdge(geo, route, seed, w) {
    const rand = rng(seed), amp = 0.9 + w * 0.25;
    if (route === 'curved') {
      const [s, c1, c2, t] = geo.pts, pts = [];
      for (let i = 0; i <= 14; i++) {
        const k = i / 14, m = 1 - k;
        pts.push([m * m * m * s.x + 3 * m * m * k * c1.x + 3 * m * k * k * c2.x + k * k * k * t.x, m * m * m * s.y + 3 * m * m * k * c1.y + 3 * m * k * k * c2.y + k * k * k * t.y]);
      }
      return roughCurve(pts, rand, amp * 0.5, false) + ' ' + roughCurve(pts, rand, amp * 0.4, false);
    }
    return roughPoly(geo.pts.map((p) => [p.x, p.y]), rand, amp, false);
  }
  // Relleno rayado o cruzado: un patrón por color (se reutiliza entre formas)
  function hatchFor(color, kind) {
    const c = base(color), id = `hatch-${kind}-${c.replace(/[^a-z0-9]/gi, '')}`;
    if (!defs.querySelector('#' + id)) {
      const p = el('pattern', { id, class: 'hatch', width: 9, height: 9, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-41)' }, defs);
      el('line', { x1: 0, y1: 4.5, x2: 9, y2: 4.5, stroke: c, 'stroke-width': 1.3, 'stroke-opacity': 0.85 }, p);
      if (kind === 'cross') el('line', { x1: 4.5, y1: 0, x2: 4.5, y2: 9, stroke: c, 'stroke-width': 1.3, 'stroke-opacity': 0.85 }, p);
    }
    return `url(#${id})`;
  }
  const canSketch = (n) => n.kind !== 'inbox' && !deRuta(n);

  /* ---------- Medir texto (etiquetas y exportar) ---------- */
  let measureCtx = null, fontFamily = null;
  function measure(text, fs, weight = 400) {
    if (!measureCtx) { measureCtx = document.createElement('canvas').getContext('2d'); fontFamily = getComputedStyle(document.body).fontFamily; }
    measureCtx.font = `${weight} ${fs}px ${fontFamily}`;
    return measureCtx.measureText(text).width;
  }
  function wrapLines(text, width, fs, weight) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const word of para.split(/(?<=\s)/)) { // cada palabra con su espacio final
        if (measure(line + word, fs, weight) <= width) { line += word; continue; }
        if (line.trim()) out.push(line.trimEnd());
        line = '';
        for (const ch of word) { // una palabra más larga que la línea se parte
          if (line && measure(line + ch, fs, weight) > width) { out.push(line); line = ''; }
          line += ch;
        }
      }
      out.push(line.trimEnd());
    }
    return out;
  }

  /* ---------- Pintado ---------- */
  const nodeEls = new Map(), edgeEls = new Map(), strokeEls = new Map();

  /* Tarjetas del Inbox: la tarea con sus pasos dentro. Quitar un paso solo lo oculta en esa tarjeta (n.hiddenSteps), no lo borra */
  function cardSteps(n, it) {
    const own = new Set(S.doc.nodes.filter((m) => m.kind === 'inbox').map((m) => m.inboxId));  // con tarjeta propia en el tablero no se repiten
    const loose = Items.children(it.id).filter((k) => !own.has(k.id));
    const hidden = new Set(n.hiddenSteps || []);
    return { shown: loose.filter((k) => !hidden.has(k.id)), hidden: loose.filter((k) => hidden.has(k.id)) };
  }
  function cardHeight(n, it) {
    const { shown, hidden } = cardSteps(n, it);
    if (!shown.length && !hidden.length) return null;
    const u = unit(n), pad = padOf(n), fs = style(n, 'fontSize');
    const lines = wrapLines(it.text, n.w - pad * 2 - 24 * u, fs, 600).length;
    return Math.ceil(pad * 2 + lines * fs * 1.3 + (shown.length * CARD_STEP + CARD_FOOT + 10) * u);
  }
  /* Fichas: Lista con casillas y Progreso. Viven en el documento (no en Items) y se usan en el propio lienzo, sin
     formularios: en la lista se marca la casilla, doble clic en una fila la escribe (Intro = otra debajo, Retroceso en
     una vacía la quita, ↑/↓ cambian de fila) y «Añadir» al pie; en el progreso, − y +, la barra se pulsa o se arrastra y
     doble clic en la cifra cambia «hecho / objetivo». Un progreso unido con un conector a listas o a tarjetas del Inbox
     cuenta solo lo hecho en ellas. Doble clic en el título lo renombra. Se dibujan en SVG (también al exportar). */
  const esFicha = n => n.kind === 'lista' || n.kind === 'progreso';
  const filasLista = n => Array.isArray(n.filas) ? n.filas.filter(f => typeof f?.texto === 'string') : [];
  // Lo que cuenta un progreso enlazado: casillas de las listas y pasos (o la propia tarea) de las tarjetas del Inbox
  function progresoAuto(n) {
    if (n.kind !== 'progreso') return null;
    const otros = new Set();
    S.doc.edges.forEach((e) => { if (e.from === n.id && e.to) otros.add(e.to); if (e.to === n.id && e.from) otros.add(e.from); });
    let hecho = 0, total = 0;
    const de = [];
    otros.forEach((id) => {
      const m = node(id);
      if (!m) return;
      if (m.kind === 'lista') { const fs = filasLista(m); total += fs.length; hecho += fs.filter((f) => f.hecha).length; de.push(m.text); return; }
      const it = inboxItem(m);
      if (!it) return;
      const pasos = Items.children(it.id);
      if (pasos.length) { total += pasos.length; hecho += pasos.filter((k) => k.done).length; } else { total += 1; hecho += it.done ? 1 : 0; }
      de.push(it.text.split('\n')[0]);
    });
    return de.length ? { hecho, objetivo: total, de } : null;
  }
  const cifrasProgreso = (n) => {
    const auto = progresoAuto(n);
    return auto || { hecho: Math.max(0, Number(n.hecho) || 0), objetivo: Math.max(1, Number(n.objetivo) || 1), de: null };
  };

  // El mismo trazado SVG sirve para la pantalla, la exportación y la medida mínima.
  function fichaSvg(n, g) {
    const fs = style(n, 'fontSize'), u = fs / 15, w = n.w / u;
    const color = style(n, 'color'), tono = style(n, 'stroke') === 'none' ? color : style(n, 'stroke');
    const grupo = g && el('g', { transform: `scale(${u})`, fill: color, 'font-size': 15 }, g);
    const vivo = grupo && !n.locked;  // controles solo en pantalla y si no está bloqueada
    function rotulo(texto, x, y, ancho, peso, padre = grupo, extra = {}) {
      const t = padre && el('text', { 'font-weight': peso, ...extra }, padre);
      for (const linea of wrapLines(texto, ancho, extra['font-size'] || 15, peso)) {
        if (t) el('tspan', { x, y: y + (extra['font-size'] || 15) }, t).textContent = linea;
        y += (extra['font-size'] || 15) * 1.33;
      }
      return y;
    }
    let y = 14;
    if (n.kind === 'lista') {
      const filas = filasLista(n), hechas = filas.filter(f => f.hecha).length;
      const cuenta = filas.length ? `${hechas}/${filas.length}` : '';
      const tit = grupo && el('g', { 'data-ficha-titulo': '' }, grupo);
      if (tit) el('rect', { x: 8, y: 6, width: w - 16, height: 26, fill: 'transparent' }, tit);
      y = rotulo(n.text || 'Lista', 14, y, w - 28 - (cuenta ? 44 : 0), 650, tit);
      if (grupo && cuenta) el('text', { x: w - 14, y: 29, 'text-anchor': 'end', 'font-size': 13, opacity: 0.65, 'font-variant-numeric': 'tabular-nums' }, grupo).textContent = cuenta;
      if (filas.length) {  // barra fina de lo hecho
        if (grupo) {
          el('rect', { x: 14, y: y + 4, width: w - 28, height: 4, rx: 2, fill: tono, opacity: 0.2 }, grupo);
          if (hechas) el('rect', { x: 14, y: y + 4, width: (w - 28) * hechas / filas.length, height: 4, rx: 2, fill: tono }, grupo);
        }
        y += 14;
      }
      filas.forEach((f, i) => {
        const fin = rotulo(f.texto || ' ', 42, y, w - 56, 400, null);
        const alto = Math.max(32, fin - y + 12);
        if (grupo) {
          const cy = y + alto / 2;
          const fila = el('g', { class: 'ficha-fila' + (f.hecha ? ' is-hecha' : '') }, grupo);
          // Casilla: se marca con un clic (o Espacio con el foco)
          const caja = el('g', { 'data-fila': i, class: 'ficha-casilla', role: 'checkbox', 'aria-checked': String(!!f.hecha),
            'aria-label': f.texto || 'Fila vacía', 'aria-disabled': String(!!n.locked), tabindex: n.locked ? null : 0 }, fila);
          el('rect', { x: 4, y, width: 36, height: alto, fill: 'transparent' }, caja);
          el('rect', { x: 14, y: cy - 9, width: 18, height: 18, rx: 5, stroke: tono, 'stroke-width': 1.5, fill: f.hecha ? tono : 'none', class: 'ficha-caja' }, caja);
          if (f.hecha) el('path', { d: `M18 ${cy} l3 3 7 -7`, fill: 'none', stroke: '#1e1e2e', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'ficha-tick', pathLength: 1 }, caja);
          // Texto: doble clic lo escribe
          const zona = el('g', { 'data-fila-txt': i }, fila);
          el('rect', { x: 40, y, width: w - 44, height: alto, fill: 'transparent' }, zona);
          const texto = el('g', { opacity: f.hecha ? 0.55 : 1, 'text-decoration': f.hecha ? 'line-through' : null }, zona);
          rotulo(f.texto || '', 42, cy - (fin - y) / 2, w - 56, 400, texto);
        }
        y += alto;
      });
      if (vivo) {
        const mas = el('g', { 'data-ficha-act': 'fila', class: 'ficha-mas', role: 'button', 'aria-label': 'Añadir una fila' }, grupo);
        el('rect', { x: 6, y: y + 2, width: w - 12, height: 28, rx: 6, fill: 'transparent' }, mas);
        el('path', { d: `M18 ${y + 16} h10 M23 ${y + 11} v10`, stroke: tono, 'stroke-width': 1.6, 'stroke-linecap': 'round' }, mas);
        el('text', { x: 42, y: y + 21, 'font-size': 13.5, opacity: 0.6 }, mas).textContent = 'Añadir';
      }
      y += 32;
      if (g) g.setAttribute('aria-label', `${n.text}, ${hechas} de ${filas.length} hechas`);
    } else {
      const { hecho, objetivo, de } = cifrasProgreso(n);
      const avance = clamp(hecho / objetivo || 0, 0, 1), pct = Math.round(avance * 100);
      const barra = n.indicador !== 'anillo';
      const x = barra ? 14 : 92;
      const tit = grupo && el('g', { 'data-ficha-titulo': '' }, grupo);
      if (tit) el('rect', { x: x - 4, y: 6, width: w - x - 10, height: 24, fill: 'transparent' }, tit);
      y = rotulo(n.text || 'Progreso', x, y, w - x - 14 - (barra ? 46 : 0), 600, tit, { opacity: 0.85 });
      if (grupo && barra) el('text', { x: w - 14, y: 29, 'text-anchor': 'end', 'font-size': 13, 'font-weight': 600, fill: tono, 'font-variant-numeric': 'tabular-nums' }, grupo).textContent = `${pct} %`;
      // Cifra grande «hecho / objetivo»: doble clic la cambia (si no es automática)
      const cifra = grupo && el('g', { 'data-ficha-cifra': de ? null : '' }, grupo);
      const yc = y + 4;
      if (cifra) {
        el('rect', { x: x - 4, y: yc, width: 120, height: 34, fill: 'transparent' }, cifra);
        const t = el('text', { x, y: yc + 26, 'font-variant-numeric': 'tabular-nums' }, cifra);
        el('tspan', { 'font-size': 26, 'font-weight': 700 }, t).textContent = String(hecho);
        el('tspan', { 'font-size': 15, opacity: 0.6, dx: 4 }, t).textContent = `/ ${objetivo}`;
      }
      // − y + a la derecha de la cifra (no en uno automático)
      if (vivo && !de) {
        const bx = w - 14 - 64;
        [['menos', 'Uno menos', 'M-5 0 h10'], ['mas', 'Uno más', 'M-5 0 h10 M0 -5 v10']].forEach(([act, label, d], k) => {
          const b = el('g', { 'data-ficha-act': act, class: 'ficha-boton', role: 'button', 'aria-label': label, transform: `translate(${bx + 14 + k * 36} ${yc + 17})` }, grupo);
          el('circle', { r: 14, fill: tono, 'fill-opacity': 0.16, stroke: tono, 'stroke-opacity': 0.35 }, b);
          el('path', { d, stroke: tono, 'stroke-width': 2, 'stroke-linecap': 'round' }, b);
        });
      }
      y = yc + 40;
      if (grupo) {
        if (barra) {
          const zona = el('g', { 'data-ficha-act': vivo && !de ? 'barra' : null, class: vivo && !de ? 'ficha-barra' : null }, grupo);
          el('rect', { x: 10, y: y - 4, width: w - 20, height: 18, fill: 'transparent' }, zona);
          el('rect', { x: 14, y, width: w - 28, height: 10, rx: 5, fill: tono, opacity: 0.2 }, zona);
          if (avance) el('rect', { x: 14, y, width: Math.max(10, (w - 28) * avance), height: 10, rx: 5, fill: tono }, zona);
          if (vivo && !de) el('circle', { cx: 14 + (w - 28) * avance, cy: y + 5, r: 7, fill: '#cdd6f4', stroke: tono, 'stroke-width': 2, class: 'ficha-tirador' }, zona);
        } else {
          const arco = { cx: 46, cy: 46, r: 30, fill: 'none', stroke: tono, 'stroke-width': 8, 'stroke-linecap': 'round' };
          el('circle', { ...arco, opacity: 0.2 }, grupo);
          if (avance) el('circle', { ...arco, pathLength: 1, 'stroke-dasharray': `${avance} 1`, transform: 'rotate(-90 46 46)' }, grupo);
          el('text', { x: 46, y: 51, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, 'font-variant-numeric': 'tabular-nums' }, grupo).textContent = `${pct}%`;
        }
      }
      y += barra ? 18 : 4;
      if (de) y = rotulo(`Cuenta ${de.length === 1 ? `«${de[0]}»` : `${de.length} elementos enlazados`}`, 14, y, w - 28, 400, grupo, { 'font-size': 12, opacity: 0.6 });
      if (!barra) y = Math.max(y, 92);
      if (g) g.setAttribute('aria-label', `${n.text}, ${hecho} de ${objetivo}${de ? ', automático' : ''}`);
    }
    return Math.ceil((y + 8) * u);
  }

  function marcarFila(fila, teclado = false) {
    const n = node(fila.closest('[data-id]').dataset.id);
    const i = Number(fila.dataset.fila);
    const dato = n && filasLista(n)[i];
    if (!dato || n.locked) return;
    record();
    dato.hecha = !dato.hecha;
    changed();
    const nueva = nodeEls.get(n.id).querySelector(`[data-fila="${i}"]`);
    if (dato.hecha && !reduceMotion()) nueva?.querySelector('.ficha-tick')?.animate([{ strokeDasharray: '0 1' }, { strokeDasharray: '1 0' }], { duration: 260, easing: 'ease-out' });
    if (teclado) nueva?.focus({ preventScroll: true });
  }

  /* Escribir en el sitio: un campo de texto encima de la parte de la ficha (o de la forma) que se edita */
  function campoEnSitio(parte, valor, { tam = 15, ancho = null, alTerminar, teclas, etiqueta = 'Texto' } = {}) {
    const r = parte.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'ficha-editor';
    inp.setAttribute('aria-label', etiqueta);
    inp.value = valor;
    inp.maxLength = 500;
    inp.style.left = `${r.left - wr.left}px`;
    inp.style.top = `${r.top - wr.top + r.height / 2}px`;
    inp.style.width = `${Math.max(80, ancho ?? r.width)}px`;
    inp.style.fontSize = `${Math.max(11, tam)}px`;
    wrap.appendChild(inp);
    inp.focus();
    inp.select();
    let hecho = false;
    const fin = (como) => {
      if (hecho) return;
      hecho = true;
      const v = inp.value;
      inp.remove();
      alTerminar(v, como);
    };
    inp.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (teclas?.(ev, inp, fin)) return;
      if (ev.key === 'Escape') { ev.preventDefault(); fin('esc'); }
      else if (ev.key === 'Enter') { ev.preventDefault(); fin('enter'); }
      else if (ev.key === 'Tab') { ev.preventDefault(); fin('tab'); }
    });
    inp.addEventListener('blur', () => fin('blur'));
    inp.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    return inp;
  }
  const tamEnPantalla = (n, base = 15) => base * (style(n, 'fontSize') / 15) * S.view.zoom;
  // La ficha mide lo que lleva (crece con cada fila y encoge al quitarlas)
  function ajustarFicha(n) { n.h = fichaSvg(n); }

  function editarTituloFicha(id) {
    const n = node(id), parte = nodeEls.get(id)?.querySelector('[data-ficha-titulo]');
    if (!n || n.locked || !parte) return;
    S.sel = new Set([id]);
    campoEnSitio(parte, n.text || '', { tam: tamEnPantalla(n), etiqueta: 'Título', alTerminar: (v, como) => {
      const m = node(id);
      if (m && como !== 'esc' && v.trim() && v.trim() !== m.text) { record(); m.text = v.trim(); ajustarFicha(m); changed(); }
      else renderAll();
      if (m?.kind === 'lista' && como === 'enter' && !filasLista(m).length) editarFila(id, 0, true);
      else svg.focus({ preventScroll: true });
    } });
  }
  function editarCifra(id) {
    const n = node(id), parte = nodeEls.get(id)?.querySelector('[data-ficha-cifra]');
    if (!n || n.locked || !parte || progresoAuto(n)) return;
    const { hecho, objetivo } = cifrasProgreso(n);
    campoEnSitio(parte, `${hecho} / ${objetivo}`, { tam: tamEnPantalla(n, 18), ancho: 130, etiqueta: 'Hecho / objetivo', alTerminar: (v, como) => {
      const m = node(id), x = v.match(/^\s*(\d+)\s*(?:\/|de)?\s*(\d+)?\s*$/);
      if (m && como !== 'esc' && x) {
        record();
        if (x[2]) m.objetivo = Math.max(1, Number(x[2]));
        m.hecho = clamp(Number(x[1]), 0, m.objetivo || 1);
        changed();
      } else if (x === null && como !== 'esc' && v.trim()) toast('Escribe «hecho / objetivo», por ejemplo 3 / 10', { type: 'info' });
      svg.focus({ preventScroll: true });
    } });
  }
  // Una fila de la lista; `nueva`: se acaba de crear vacía (si se deja vacía, se quita)
  function editarFila(id, i, nueva = false) {
    let n = node(id);
    if (!n || n.locked) return;
    if (nueva) {
      record();
      n.filas = filasLista(n);
      n.filas.splice(i, 0, { texto: '', hecha: false });
      ajustarFicha(n);
      changed();
      n = node(id);
    }
    const parte = nodeEls.get(id)?.querySelector(`[data-fila-txt="${i}"]`);
    if (!parte) return;
    S.sel = new Set([id]);
    campoEnSitio(parte, filasLista(n)[i]?.texto || '', {
      tam: tamEnPantalla(n),
      etiqueta: 'Texto de la fila',
      teclas: (ev, inp, fin) => {
        if (ev.key === 'Backspace' && !inp.value) { ev.preventDefault(); fin('borrar'); return true; }
        if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); fin(ev.key); return true; }
        return false;
      },
      alTerminar: (v, como) => {
        const m = node(id);
        if (!m) return;
        const filas = filasLista(m), texto = v.trim();
        const quitar = (como === 'borrar' || (!texto && (nueva || como !== 'esc'))) && filas[i];
        if (quitar) { if (!nueva) record(); filas.splice(i, 1); m.filas = filas; ajustarFicha(m); changed(); }
        else if (como !== 'esc' && filas[i] && texto !== filas[i].texto) { if (!nueva) record(); filas[i].texto = texto; m.filas = filas; ajustarFicha(m); changed(); }
        else renderAll();
        if (como === 'enter' && texto) editarFila(id, i + 1, true);
        else if (como === 'borrar' && i > 0) editarFila(id, i - 1);
        else if (como === 'ArrowUp' && i > 0) editarFila(id, i - 1);
        else if (como === 'ArrowDown' && i + 1 < filasLista(node(id)).length) editarFila(id, i + 1);
        else if (como === 'ArrowDown' && texto) editarFila(id, i + 1, true);
        else svg.focus({ preventScroll: true });
      },
    });
  }
  // − / + / la barra de un progreso
  function accionFicha(b, e) {
    const id = b.closest('[data-id]').dataset.id, n = node(id);
    if (!n || n.locked) return;
    const act = b.dataset.fichaAct;
    if (act === 'fila') { editarFila(id, filasLista(n).length, true); return; }
    if (act === 'mas' || act === 'menos') {
      const { objetivo } = cifrasProgreso(n);
      record();
      n.hecho = clamp((Number(n.hecho) || 0) + (act === 'mas' ? 1 : -1), 0, objetivo);
      changed();
      return;
    }
    if (act === 'barra') {
      const antes = snapshot();
      const fijar = (ev) => {  // la barra se repinta en cada cambio: se vuelve a buscar
        const zona = nodeEls.get(id)?.querySelector('[data-ficha-act="barra"] > rect'), m = node(id);
        if (!m || !zona) return;
        const r = zona.getBoundingClientRect();
        const { objetivo } = cifrasProgreso(m);
        const borde = 4 * unit(m) * S.view.zoom;  // la zona sensible sobresale 4 unidades por cada lado
        const k = clamp((ev.clientX - r.left - borde) / Math.max(1, r.width - borde * 2), 0, 1);
        const v = Math.round(k * objetivo);
        if (v !== m.hecho) { m.hecho = v; renderAll(); }
      };
      fijar(e);
      const mover = (ev) => fijar(ev);
      const soltar = () => {
        window.removeEventListener('pointermove', mover);
        window.removeEventListener('pointerup', soltar);
        window.removeEventListener('pointercancel', soltar);
        if (recordFrom(antes)) changed(); else renderAll();
      };
      window.addEventListener('pointermove', mover);
      window.addEventListener('pointerup', soltar);
      window.addEventListener('pointercancel', soltar);
    }
  }

  function fitCards() {  // una tarjeta nunca es más baja que lo que lleva dentro (también si la tarea gana pasos)
    S.doc.nodes.forEach((n) => {
      if (esFicha(n)) {
        n.w = Math.max(n.w, 150 * unit(n));
        n.h = Math.max(n.h, fichaSvg(n));
        return;
      }
      const it = inboxItem(n), h = it && cardHeight(n, it);
      if (h && n.h < h) n.h = h;
    });
  }
  function renderCardSteps(n, it, fo) {
    const { shown, hidden } = cardSteps(n, it);
    if (!shown.length && !hidden.length) return false;
    const box = document.createElementNS(XHTML, 'div');
    box.className = 'node-steps';
    box.style.fontSize = r1(style(n, 'fontSize') * 0.86) + 'px';
    box.style.color = style(n, 'color');
    shown.forEach((k) => {
      const row = document.createElementNS(XHTML, 'div');
      const title = escapeHtml(k.text.split('\n')[0]);
      row.className = 'node-step' + (k.done ? ' is-done' : '');
      row.innerHTML = `<button type="button" class="node-step-check" data-step-check="${k.id}" role="checkbox" aria-checked="${k.done}" aria-label="${k.done ? 'Reabrir' : 'Marcar como hecho'}: ${title}"
          ${k.today === false ? 'disabled title="Hoy no toca"' : ''}>${icon('check', 'icon-sm')}</button>
        <span class="node-step-text">${title}</span>
        ${n.locked ? '' : `<button type="button" class="node-step-x" data-step-hide="${k.id}" data-node="${n.id}" aria-label="Quitar «${title}» de esta tarjeta" title="Quitar de esta tarjeta (el paso sigue en la tarea)">${icon('x', 'icon-sm')}</button>`}`;
      box.appendChild(row);
    });
    const total = shown.length + hidden.length, done = [...shown, ...hidden].filter((k) => k.done).length;
    const foot = document.createElementNS(XHTML, 'div');
    foot.className = 'node-steps-foot';
    foot.innerHTML = `<span>${done} de ${total}</span>${n.locked ? '' : hidden.length
      ? `<button type="button" data-step-show="${n.id}">Mostrar ${hidden.length === 1 ? 'el oculto' : `${hidden.length} ocultos`}</button>`
      : `<button type="button" data-step-hide-all="${n.id}">Quitar pasos</button>`}`;
    box.appendChild(foot);
    fo.appendChild(box);
    return true;
  }
  async function stepAction(b) {
    const { stepCheck, stepHide, stepShow, stepHideAll, node: nid } = b.dataset;
    if (stepCheck) {
      const k = Items.get(Number(stepCheck));
      try { await Items.setDone(k.id, !k.done); } catch (err) { toast(err?.message || 'No se pudo cambiar el estado', { type: 'error' }); }
      return;
    }
    const n = node(nid || stepShow || stepHideAll), it = n && inboxItem(n);
    if (!it) return;
    record();
    if (stepShow) delete n.hiddenSteps;
    else if (stepHideAll) n.hiddenSteps = Items.children(it.id).map((k) => k.id);
    else n.hiddenSteps = [...(n.hiddenSteps || []), Number(stepHide)];
    n.h = Math.max(CARD_MIN * unit(n), cardHeight(n, it) || 0);  // se recoge o se abre con lo que queda
    changed();
  }

  function renderAll() {
    fitCards();
    syncLayer(S.doc.strokes, strokeEls, layers.strokes, renderStroke, sigStroke);
    syncLayer(S.doc.edges, edgeEls, layers.edges, renderEdge, sigEdge);
    syncLayer(S.doc.nodes, nodeEls, layers.nodes, renderNode, sigNode);
    renderOverlay();
    S.version++;
    renderMinimapSoon();
    updateToolbarState();
    renderProps();
    const empty = !S.doc.nodes.length && !S.doc.strokes.length && !S.doc.edges.length;
    const msg = $('#boardEmpty');
    msg.hidden = !empty;
    msg.querySelector('[data-when=board]').hidden = !S.boardId;  // tablero vacío
    msg.querySelector('[data-when=none]').hidden = !!S.boardId;  // aún no hay ningún tablero
  }
  function syncLayer(items, map, layer, render, sig) {
    const alive = new Set(items.map((i) => i.id));
    for (const [id, g] of map) if (!alive.has(id)) { g.remove(); map.delete(id); }
    let prev = null;
    items.forEach((it) => {
      let g = map.get(it.id);
      if (!g) {
        g = el('g', { 'data-id': it.id });
        map.set(it.id, g);
        if (S.fadeIn && !reduceMotion()) g.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 170, easing: 'ease-out' });
      }
      if (g.parentNode !== layer || g.previousSibling !== prev) layer.insertBefore(g, prev ? prev.nextSibling : layer.firstChild); // orden (z) del documento
      prev = g;
      if (g._sig !== sig(it)) render(it, g);
    });
  }
  function sigNode(n) {
    const it = inboxItem(n);
    const steps = it ? cardSteps(n, it) : null;
    const extra = it ? `|${it.text}|${it.done}|${it.type}|${it.parent_id ? Items.get(it.parent_id)?.text : ''}|${steps.shown.map((k) => `${k.id}${k.text}${k.done}`).join()}|${steps.hidden.length}` : '';
    return JSON.stringify(n) + S.sel.has(n.id) + (S.editing === n.id) + extra + (deRuta(n) ? RutaLienzo.firma(n) : '') + (n.kind === 'progreso' ? JSON.stringify(progresoAuto(n)) : '') + (n.kind === 'enlace' ? JSON.stringify(enlaceVivo(n)) : '');
  }
  function sigEdge(e) {
    const geo = (id) => { const n = id && node(id); return n ? `${n.x},${n.y},${n.w},${n.h},${n.kind}${n.kind === 'triangle' ? `${n.dir}${n.apex}` : ''}` : ''; };
    return JSON.stringify(e) + S.sel.has(e.id) + geo(e.from) + '|' + geo(e.to);
  }
  function sigStroke(s) { return JSON.stringify(s) + S.sel.has(s.id); }

  const isSketch = (n) => !!n.sketch && canSketch(n) && style(n, 'stroke') !== 'none' && !!style(n, 'strokeWidth');
  function shapeAttrs(n) {
    const sw = style(n, 'strokeWidth'), strokeC = style(n, 'stroke'), fill = style(n, 'fill');
    const hatch = fill !== 'none' && (n.fillStyle === 'hachure' || n.fillStyle === 'cross') && canSketch(n);
    return { fill: fill === 'none' ? 'transparent' : hatch ? hatchFor(fill, n.fillStyle) : fill,
      stroke: strokeC === 'none' || !sw || isSketch(n) ? 'none' : strokeC, 'stroke-width': sw || 0,
      'stroke-dasharray': dashArray(n.dash, sw), 'stroke-linecap': n.dash === 'dotted' ? 'round' : null };
  }
  // Geometría de las partes de la forma: se usa al pintar y mientras se escribe (sin rehacer el texto)
  function placeParts(n, g) {
    const k = n.kind, sk = shapeOf(n), u = unit(n), pad = padOf(n);
    g.setAttribute('transform', `translate(${n.x} ${n.y})`);
    const shape = g.querySelector('.shape');
    if (sk === 'ellipse') attrs(shape, { cx: n.w / 2, cy: n.h / 2, rx: n.w / 2, ry: n.h / 2 });
    else if (sk === 'diamond') attrs(shape, { points: `${n.w / 2},0 ${n.w},${n.h / 2} ${n.w / 2},${n.h} 0,${n.h / 2}` });
    else if (poligono(n)) shape.setAttribute('points', vertices(n).map((q) => q.join()).join(' '));
    const rx = Math.min(RX[sk] ?? 12, n.w / 2, n.h / 2) * (esCaja(n) ? 1 : Math.min(u, 4));
    if (sk !== 'ellipse' && sk !== 'diamond' && !poligono(n)) attrs(shape, { width: n.w, height: n.h, rx });
    const sketch = g.querySelector('.sketch');
    if (sketch) sketch.setAttribute('d', sketchShape(sk, n.w, n.h, rx, seedOf(n.id), style(n, 'strokeWidth'), poligono(n) ? vertices(n) : null));
    if (esFicha(n)) return;
    let fx = pad, fy = pad, fw = n.w - pad * 2, fh = n.h - pad * 2;
    if (deRuta(n)) { fx = fy = 0; fw = n.w; fh = RutaLienzo.alto(n); }
    if (sk === 'hexagono') { fx = n.w / 4; fw = n.w / 2; }
    if (sk === 'diamond') { fx = n.w / 4; fy = n.h / 4; fw = n.w / 2; fh = n.h / 2; }
    else if (sk === 'triangle') { // el rectángulo que cabe a media altura, pegado a la base
      const t = n.apex ?? 0.5, d = n.dir || 'n', m = pad / 2;
      if (d === 'n' || d === 's') { fx = (n.w * t) / 2 + m; fw = n.w / 2 - pad; fy = d === 'n' ? n.h / 2 : m; fh = n.h / 2 - m; }
      else { fy = (n.h * t) / 2 + m; fh = n.h / 2 - pad; fx = d === 'w' ? n.w / 2 : m; fw = n.w / 2 - m; }
    }
    else if (sk === 'ellipse' && k === 'text') { fx = n.w * 0.15; fy = n.h * 0.15; fw = n.w * 0.7; fh = n.h * 0.7; } // rectángulo inscrito
    if (k === 'container') {
      const hh = Math.min(n.h, HEADER * u);
      attrs(g.querySelector('.container-sep'), { x1: 0, x2: n.w, y1: hh, y2: hh });
      fy = 0; fh = hh;
    }
    if (k === 'enlace') {
      attrs(g.querySelector('.inbox-strip'), { width: 5 * u, height: n.h, rx: 2 * u });
      fx = pad + 6 * u; fw = n.w - fx - pad;
    }
    if (k === 'inbox') {
      attrs(g.querySelector('.inbox-strip'), { width: 5 * u, height: n.h, rx: 2 * u });
      fx = pad + 6 * u; fw = n.w - fx - pad - 18 * u;
      const check = g.querySelector('.node-check');
      if (check) check.setAttribute('transform', `translate(${n.w - 16 * u} ${16 * u}) scale(${u})`);
      const pl = g.querySelector('.node-parent');
      if (pl) { fh -= 18 * u; attrs(pl, { x: fx, y: n.h - 12 * u, 'font-size': 11 * u }); }
    }
    attrs(g.querySelector('.node-fo'), { x: fx, y: fy, width: Math.max(1, fw), height: Math.max(1, fh) });
    return { fw, fh };
  }
  function renderNode(n, g) {
    const kind = n.kind, it = inboxItem(n);
    g.setAttribute('class', `node node-${kind}${S.sel.has(n.id) ? ' is-selected' : ''}${n.locked ? ' is-locked' : ''}${it?.done ? ' is-done' : ''}`);
    g.innerHTML = '';
    const sa = { ...shapeAttrs(n), class: 'shape' };
    const sk = shapeOf(n);
    el(sk === 'ellipse' ? 'ellipse' : sk === 'diamond' || poligono(n) ? 'polygon' : 'rect', sa, g);
    if (isSketch(n)) {
      const sw = style(n, 'strokeWidth');
      el('path', { class: 'sketch', fill: 'none', stroke: style(n, 'stroke'), 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': dashArray(n.dash, sw) }, g);
    }
    if (esFicha(n)) {
      placeParts(n, g);
      fichaSvg(n, g);
      g._sig = sigNode(n);
      return;
    }
    if (kind === 'enlace') el('rect', { x: 0, y: 0, fill: style(n, 'stroke'), class: 'inbox-strip' }, g);
    if (kind === 'container') el('line', { class: 'container-sep', stroke: sa.stroke, 'stroke-width': sa['stroke-width'] }, g);
    if (kind === 'inbox') {
      el('rect', { x: 0, y: 0, fill: TYPE_COLORS[it?.type || n.itemType] || TYPE_COLORS.tarea, class: 'inbox-strip' }, g);
      if (it) { // casilla para completar desde el tablero
        const done = it.done;
        const c = el('g', { class: 'node-check', 'data-check': n.id, role: 'checkbox', 'aria-checked': String(done), 'aria-label': done ? 'Reabrir' : 'Marcar como hecha' }, g);
        el('circle', { r: 14, class: 'node-check-hit' }, c);
        el('circle', { r: 8, class: 'node-check-ring', fill: done ? TYPE_COLORS.tarea : 'transparent', stroke: done ? TYPE_COLORS.tarea : '#9399b2', 'stroke-width': 1.5 }, c);
        if (done) el('path', { d: 'M-3.6,0.2 L-1,2.8 L3.8,-2.4', fill: 'none', stroke: '#1e1e2e', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, c);
      }
      const parent = it?.parent_id ? Items.get(it.parent_id) : null;
      if (n.parentLabel || parent) el('text', { class: 'node-parent' }, g).textContent = '↳ ' + cleanText(parent?.text || n.parentLabel).slice(0, 40);
    }
    const fo = el('foreignObject', { class: 'node-fo' }, g);
    const div = document.createElementNS(XHTML, 'div');
    if (deRuta(n)) {
      div.className = RutaLienzo.clases(n);
      div.style.fontSize = style(n, 'fontSize') + 'px';
      div.style.color = style(n, 'color');
      div.innerHTML = RutaLienzo.html(n);
      fo.appendChild(div);
      placeParts(n, g);
      RutaLienzo.animar(n, div);
      g.setAttribute('aria-label', RutaLienzo.etiqueta(n) + (n.locked ? ' (bloqueada)' : ''));
      g._sig = sigNode(n);
      return;
    }
    if (kind === 'enlace') {  // tipo con su icono, título y una línea con lo que importa (fecha, progreso, categoría…)
      const vivo = enlaceVivo(n), T = window.LienzoPaneles?.TIPOS?.[n.tipo];
      div.className = 'node-text align-start node-enl';
      div.style.fontSize = style(n, 'fontSize') + 'px';
      div.style.color = style(n, 'color');
      div.innerHTML = `<span class="enl-tipo">${T ? icon(T.icono, 'icon-sm') : ''}${escapeHtml(T?.nombre || 'Enlace')}</span><b class="enl-t">${escapeHtml(vivo?.titulo || n.text || '')}</b>${(vivo?.sub || n.sub) ? `<span class="enl-s">${escapeHtml(vivo?.sub || n.sub)}</span>` : ''}`;
      fo.appendChild(div);
      placeParts(n, g);
      g.setAttribute('aria-label', `${T?.nombre || 'Enlace'}: ${vivo?.titulo || n.text}${n.locked ? ' (bloqueada)' : ''}. Doble clic para abrirlo`);
      g._sig = sigNode(n);
      return;
    }
    div.className = 'node-text' + ((kind === 'text' && !n.frame) || kind === 'inbox' ? ' align-start' : kind === 'container' ? ' align-title' : kind === 'concepto' ? ' node-concepto' : '');
    div.style.fontSize = style(n, 'fontSize') + 'px';
    div.style.color = style(n, 'color');
    div.textContent = it ? it.text : (n.text || '');
    // Concepto: la primera línea es el término y lo demás, su definición (se escribe igual que cualquier texto)
    if (kind === 'concepto' && S.editing !== n.id) {
      const [termino, ...resto] = (n.text || '').split('\n');
      const def = resto.join('\n').trim();
      div.innerHTML = `<b class="concepto-t">${escapeHtml(termino || 'Concepto')}</b>${def ? `<span class="concepto-d">${escapeHtml(def)}</span>` : ''}`;
      div.style.setProperty('--tono', style(n, 'stroke') === 'none' ? style(n, 'color') : style(n, 'stroke'));
    }
    if (S.editing === n.id) { div.contentEditable = 'true'; div.spellcheck = true; }
    fo.appendChild(div);
    if (it && renderCardSteps(n, it, fo)) div.classList.add('has-steps');
    const { fw, fh } = placeParts(n, g);
    if (n.fitText) fitFont(div, fw, fh);
    g.setAttribute('aria-label', (kind === 'inbox' ? 'Tarjeta del Inbox: ' : 'Forma: ') + (div.textContent || 'vacía') + (n.locked ? ' (bloqueada)' : ''));
    g._sig = sigNode(n);
  }
  // «Ajustar texto a la caja»: el mayor tamaño de letra con el que el texto cabe entero
  function fitFont(div, w, h) {
    if (!div.isConnected || !div.textContent) return;
    let lo = 4, hi = Math.max(8, Math.min(400, h));
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      div.style.fontSize = mid + 'px';
      if (div.scrollHeight <= h + 0.5 && div.scrollWidth <= w + 0.5) lo = mid; else hi = mid;
    }
    div.style.fontSize = Math.floor(lo * 10) / 10 + 'px';
  }

  function renderEdge(e, g) {
    const geo = edgeGeom(e);
    const color = e.color || LINE_DEFAULTS.color, w = e.width || 2;
    const dep = e.id.startsWith('ruta_d:');
    g.setAttribute('class', `edge${S.sel.has(e.id) ? ' is-selected' : ''}${e.locked ? ' is-locked' : ''}${dep ? ' is-dep' : ''}${dep && depViva(e) ? ' is-dep-viva' : ''}`);
    let path = g.querySelector('.edge-line'), hit = g.querySelector('.edge-hit');
    if (!path) { hit = el('path', { class: 'edge-hit' }, g); path = el('path', { class: 'edge-line', fill: 'none' }, g); }
    hit.setAttribute('d', geo.d);
    const sh = eHead(e, 'start'), th = eHead(e, 'end'), dash = eDash(e);
    attrs(path, { d: geo.d, stroke: e.sketch ? 'transparent' : color, 'stroke-width': w, 'stroke-dasharray': dashArray(dash, w), 'stroke-linecap': 'round',
      'marker-start': sh === 'none' ? null : markerFor(color, sh), 'marker-end': th === 'none' ? null : markerFor(color, th) });
    // A mano: la línea limpia queda invisible (solo lleva las puntas) y encima va el trazo tembloroso
    let sk = g.querySelector('.edge-sketch');
    if (e.sketch) {
      if (!sk) sk = el('path', { class: 'edge-sketch', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      attrs(sk, { d: sketchEdge(geo, eRoute(e), seedOf(e.id), w), stroke: color, 'stroke-width': w, 'stroke-dasharray': dashArray(dash, w) });
    } else sk?.remove();
    g.querySelector('.edge-label')?.remove();
    if (e.label) {
      const fs = e.labelSize || 13, lh = fs * 1.25, lines = String(e.label).split('\n');
      const tw = Math.max(...lines.map((l) => measure(l, fs, 500)));
      const lg = el('g', { class: 'edge-label' }, g);
      el('rect', { class: 'edge-label-bg', x: geo.mid.x - tw / 2 - 6, y: geo.mid.y - (lines.length * lh) / 2 - 3, width: tw + 12, height: lines.length * lh + 6, rx: 5 }, lg);
      const t = el('text', { class: 'edge-label-text', 'text-anchor': 'middle', 'font-size': fs, 'font-weight': 500, fill: e.labelColor || '#cdd6f4' }, lg);
      lines.forEach((l, i) => { el('tspan', { x: geo.mid.x, y: geo.mid.y - (lines.length * lh) / 2 + i * lh + lh * 0.78 }, t).textContent = l; });
    }
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', 'Conector' + (e.label ? ': ' + e.label : ''));
    g._sig = sigEdge(e);
  }

  function strokePath(points) {
    if (points.length < 2) return '';
    let d = `M${points[0][0]},${points[0][1]}`;
    for (let i = 1; i < points.length - 1; i++) {
      const [x, y] = points[i], [nx, ny] = points[i + 1];
      d += ` Q${x},${y} ${(x + nx) / 2},${(y + ny) / 2}`;
    }
    const last = points[points.length - 1];
    return d + ` L${last[0]},${last[1]}`;
  }
  function renderStroke(s, g) {
    g.setAttribute('class', `stroke${S.sel.has(s.id) ? ' is-selected' : ''}${s.locked ? ' is-locked' : ''}`);
    let p = g.querySelector('.stroke-line'), hit = g.querySelector('.stroke-hit');
    if (!p) { hit = el('path', { class: 'stroke-hit' }, g); p = el('path', { class: 'stroke-line', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); }
    const d = strokePath(s.points);
    p.setAttribute('d', d); hit.setAttribute('d', d);
    p.setAttribute('stroke', s.color || '#cdd6f4');
    p.setAttribute('stroke-width', s.width || 3);
    g._sig = sigStroke(s);
  }
  function renderEdgesOf(ids) {
    S.doc.edges.forEach((e) => { if (ids.has(e.from) || ids.has(e.to)) renderEdge(e, edgeEls.get(e.id)); });
  }

  /* Selección: cajas, asas, extremos y guías (coordenadas del mundo, tamaño constante en pantalla) */
  function selectedNodes() { return S.doc.nodes.filter((n) => S.sel.has(n.id)); }
  function selectedEdges() { return S.doc.edges.filter((e) => S.sel.has(e.id)); }
  function anchorsOf(n, overlayG, hot) {
    const z = S.view.zoom;
    // I-2 · Al engancharse, el ancla elegida se hincha con muelle; el overlay se repinta a cada movimiento, así que la
    // animación sigue donde iba con un retraso negativo
    const snapAt = S.gesture?.snapAt, snapMs = snapAt ? performance.now() - snapAt : 1e9;
    const out = S.sel.has(n.id) && !n.locked ? 20 / z : 0; // seleccionada: por fuera, para no tapar las asas
    Object.keys(SIDES).forEach((side) => {
      const p = sidePoint(n, side, out);
      const c = el('circle', { cx: p.x, cy: p.y, r: (side === hot ? 7 : 5.5) / z, class: `anchor${side === hot ? ' is-hot' : ''}${side === hot && snapMs < 420 ? ' is-snap' : ''}`, 'data-anchor': n.id, 'data-side': side, 'stroke-width': 1.5 / z }, overlayG);
      if (side === hot && snapMs < 420) c.style.animationDelay = `${-Math.round(snapMs)}ms`;
    });
  }
  /* Dependencias de una hoja de ruta: cruzan el tablero de rama a rama, así que se ven tenues salvo las del vídeo elegido
     o bajo el ratón (preferencia `tablero.ruta-deps`: «tenues» o «todas») */
  const depViva = (e) => S.sel.has(e.id) || S.sel.has(e.from) || S.sel.has(e.to) || (S.hover && (S.hover === e.from || S.hover === e.to));
  let depsClave = '';
  function marcarDeps() {
    if (!window.RutaLienzo?.ruta) return;
    const clave = `${[...S.sel].join()}|${S.hover || ''}`;
    if (clave === depsClave) return;
    depsClave = clave;
    S.doc.edges.forEach((e) => { if (e.id.startsWith('ruta_d:')) edgeEls.get(e.id)?.classList.toggle('is-dep-viva', !!depViva(e)); });
  }
  const depsTodas = () => window.Prefs?.get('tablero.ruta-deps', 'tenues') === 'todas';
  function alternarDeps() {
    window.Prefs?.set('tablero.ruta-deps', depsTodas() ? 'tenues' : 'todas');
    wrap.classList.toggle('deps-todas', depsTodas());
    toast(depsTodas() ? 'Dependencias siempre a la vista' : 'Dependencias tenues: se ven las del vídeo elegido');
  }
  window.Prefs?.ready?.then(() => wrap.classList.toggle('deps-todas', depsTodas()));
  function renderOverlay() {
    marcarDeps();
    overlay.innerHTML = '';
    placeProps();
    const z = S.view.zoom, G = S.gesture;
    const nodes = selectedNodes();
    nodes.forEach((n) => el('rect', { x: n.x - 3 / z, y: n.y - 3 / z, width: n.w + 6 / z, height: n.h + 6 / z, class: 'sel-box', 'stroke-width': 1.5 / z }, overlay));
    const locked = nodes.some((n) => n.locked);
    if (nodes.length && !S.editing && !locked) {
      const b = nodes.length === 1 ? nodes[0] : contentBounds(new Set(nodes.map((n) => n.id)));
      if (nodes.length > 1) el('rect', { x: b.x - 8 / z, y: b.y - 8 / z, width: b.w + 16 / z, height: b.h + 16 / z, class: 'sel-group', 'stroke-width': 1 / z }, overlay);
      const hs = 10 / z;
      [['nw', b.x, b.y], ['n', b.x + b.w / 2, b.y], ['ne', b.x + b.w, b.y], ['e', b.x + b.w, b.y + b.h / 2],
        ['se', b.x + b.w, b.y + b.h], ['s', b.x + b.w / 2, b.y + b.h], ['sw', b.x, b.y + b.h], ['w', b.x, b.y + b.h / 2]]
        .forEach(([h, x, y]) => el('rect', { x: x - hs / 2, y: y - hs / 2, width: hs, height: hs, rx: 2 / z, class: `handle handle-${h}`, 'data-handle': h, 'stroke-width': 1.5 / z }, overlay));
    }
    nodes.filter((n) => n.locked).forEach((n) => { // candado en las formas bloqueadas
      const s = 16 / z;
      el('rect', { x: n.x + n.w - s * 0.6, y: n.y - s * 0.4, width: s, height: s, rx: 4 / z, class: 'lock-badge' }, overlay);
      el('use', { href: (document.documentElement.dataset.icons || '/static/icons.svg') + '#i-lock', x: n.x + n.w - s * 0.6 + s * 0.15, y: n.y - s * 0.4 + s * 0.15, width: s * 0.7, height: s * 0.7, class: 'lock-icon' }, overlay);
    });
    // Extremos de un conector seleccionado: se arrastran para reengancharlo o dejarlo libre
    const edges = selectedEdges();
    if (edges.length === 1 && !nodes.length && !edges[0].locked && !(G && G.type !== 'reattach')) {
      const geo = edgeGeom(edges[0]);
      [['s', geo.s], ['t', geo.t]].forEach(([end, p]) => el('circle', { cx: p.x, cy: p.y, r: 6 / z, class: 'endpoint', 'data-endpoint': end, 'stroke-width': 2 / z }, overlay));
    }
    // Puntos de conexión: en la forma bajo el ratón, o en el destino mientras se conecta
    const target = G && (G.type === 'connect' || G.type === 'reattach') ? (G.toNode && node(G.toNode)) : null;
    const hn = target || (!G && S.hover && node(S.hover));
    if (hn && !S.editing && (S.tool === 'select' || S.tool === 'arrow') && !(hn.locked && !target)) {
      if (target) el('rect', { x: hn.x - 4 / z, y: hn.y - 4 / z, width: hn.w + 8 / z, height: hn.h + 8 / z, class: 'connect-target', 'stroke-width': 2 / z }, overlay);
      anchorsOf(hn, overlay, target ? G.toSide : null);
    }
    if (G?.guides) G.guides.forEach((l) => el('line', { ...l, class: 'guide', 'stroke-width': 1 / z }, overlay));
    if (G?.type === 'marquee' && G.rect) el('rect', { ...G.rect, class: 'marquee', 'stroke-width': 1 / z }, overlay);
    if (G?.type === 'connect' && G.to) {
      const fake = { from: G.from, fromSide: G.fromSide, to: G.toNode, toSide: G.toSide, p1: [G.start.x, G.start.y], p2: [G.to.x, G.to.y], ...S.lineDefaults };
      const color = S.lineDefaults.color;
      el('path', { d: edgeGeom(fake).d, class: 'connect-preview', stroke: color, 'stroke-width': 2 / z, 'marker-end': S.lineDefaults.endHead === 'none' ? null : markerFor(color, S.lineDefaults.endHead) }, overlay);
    }
    if (G?.type === 'create' && G.rect) el('rect', { ...G.rect, class: 'create-preview', 'stroke-width': 1.5 / z }, overlay);
    if (G?.type === 'pen' && G.points.length > 1) {
      el('path', { d: strokePath(G.points), class: `pen-preview${G.shape ? ' is-faded' : ''}`, stroke: S.penColor || '#cdd6f4', 'stroke-width': G.width }, overlay);
      if (G.shape) {
        const f = G.shape, c = S.penColor || '#cdd6f4', a = { class: 'shape-preview', stroke: c, 'stroke-width': 2 / z, fill: 'none' };
        const sh = f.kind === 'line' ? el('line', { ...a, x1: f.p1[0], y1: f.p1[1], x2: f.p2[0], y2: f.p2[1] }, overlay)
          : f.kind === 'ellipse' ? el('ellipse', { ...a, cx: f.x + f.w / 2, cy: f.y + f.h / 2, rx: f.w / 2, ry: f.h / 2 }, overlay)
            : f.kind === 'diamond' ? el('polygon', { ...a, points: `${f.x + f.w / 2},${f.y} ${f.x + f.w},${f.y + f.h / 2} ${f.x + f.w / 2},${f.y + f.h} ${f.x},${f.y + f.h / 2}` }, overlay)
              : el('rect', { ...a, x: f.x, y: f.y, width: f.w, height: f.h, rx: 6 / z }, overlay);
        sh.style.animationDelay = `${-Math.round(performance.now() - (G.shapeAt || 0))}ms`;
      }
    }
  }

  /* Minimapa: el contenido se rehace solo si cambia el documento; al desplazar solo se mueve el marco */
  let miniRaf = 0, miniVersion = -1;
  function renderMinimapSoon() { if (!miniRaf) miniRaf = requestAnimationFrame(() => { miniRaf = 0; renderMinimap(); }); }
  function renderMinimap() {
    if (!mini) return;
    mini.hidden = !S.minimap || !S.boardId;
    if (mini.hidden) return;
    if (miniVersion !== S.version) {
      miniVersion = S.version;
      miniWorld.innerHTML = '';
      S.doc.nodes.forEach((n) => el('rect', { x: n.x, y: n.y, width: n.w, height: n.h, rx: 6, fill: (deRuta(n) && RutaLienzo.color(n)) || (style(n, 'stroke') === 'none' ? '#7f849c' : base(style(n, 'stroke'))), opacity: n.kind === 'rama' ? 0.25 : null }, miniWorld));
      mini._bounds = contentBounds();
    }
    const b = mini._bounds, vw = viewBounds();
    const all = b ? { x: Math.min(b.x, vw.x), y: Math.min(b.y, vw.y) } : { x: vw.x, y: vw.y };
    all.w = (b ? Math.max(b.x + b.w, vw.x + vw.w) : vw.x + vw.w) - all.x;
    all.h = (b ? Math.max(b.y + b.h, vw.y + vw.h) : vw.y + vw.h) - all.y;
    showMinimap();
    const MW = mini.clientWidth || 180, MH = mini.clientHeight || 120;
    const k = Math.min(MW / Math.max(all.w, 1), MH / Math.max(all.h, 1));
    const ox = (MW - all.w * k) / 2 - all.x * k, oy = (MH - all.h * k) / 2 - all.y * k;
    miniWorld.setAttribute('transform', `translate(${ox} ${oy}) scale(${k})`);
    attrs(miniView, { x: vw.x * k + ox, y: vw.y * k + oy, width: vw.w * k, height: vw.h * k });
    mini._map = { k, ox, oy };
  }

  /* ---------- Historial ---------- */
  // Instantánea = cadenas JSON por elemento, compartidas entre instantáneas mientras no cambian
  let pool = new Map();
  const intern = (o) => { const k = JSON.stringify(o); const v = pool.get(k); if (v !== undefined) return v; pool.set(k, k); return k; };
  function snapshot() { return { n: S.doc.nodes.map(intern), e: S.doc.edges.map(intern), s: S.doc.strokes.map(intern) }; }
  function restore(sn) { return { format: 2, nodes: sn.n.map((x) => JSON.parse(x)), edges: sn.e.map((x) => JSON.parse(x)), strokes: sn.s.map((x) => JSON.parse(x)) }; }
  function sameSnap(a, b) { return ['n', 'e', 's'].every((k) => a[k].length === b[k].length && a[k].every((x, i) => x === b[k][i])); }
  function record() { // llamar ANTES de cambiar el documento
    S.past.push(snapshot());
    if (S.past.length > HISTORY_MAX) S.past.shift();
    S.future = [];
  }
  function recordFrom(before) { // el documento ya cambió durante un gesto: registra el estado de antes
    if (sameSnap(before, snapshot())) return false;
    S.past.push(before);
    if (S.past.length > HISTORY_MAX) S.past.shift();
    S.future = [];
    return true;
  }
  function changed() { renderAll(); scheduleSave(); }
  const renderSoon = () => { if (!S.editing && !S.gesture) renderAll(); };
  const alive = () => { S.sel = new Set([...S.sel].filter((id) => item(id))); };
  function undo() {
    LapizPerfecto.olvidar();
    if (!S.past.length) return;
    S.future.push(snapshot());
    S.doc = restore(S.past.pop());
    alive(); changed();
  }
  function redo() {
    LapizPerfecto.olvidar();
    if (!S.future.length) return;
    S.past.push(snapshot());
    S.doc = restore(S.future.pop());
    alive(); changed();
  }

  /* ---------- Guardado ---------- */
  function scheduleSave() {
    if (!S.boardId) return;
    S.dirty = true;
    statusEl.textContent = 'Guardando…';
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(save, 700);
  }
  // En cola: un guardado detrás de otro, cada uno con la revisión del anterior (una sola pestaña nunca ve un 409)
  let saveChain = Promise.resolve();
  function save() {
    const run = saveChain.then(doSave);
    saveChain = run.catch(() => {});
    return run;
  }
  async function doSave() {
    if (!S.boardId || !S.dirty) return;
    if (S.conflict) { paintConflictStatus(); return; }
    const id = S.boardId;
    const body = { data: JSON.stringify(S.doc) };
    if (S.rev !== null) body.base_rev = S.rev;
    if (S.forceNext) body.force = true;
    S.dirty = false;
    try {
      const r = await api(`/api/boards/${id}/canvas`, { method: 'POST', quiet: true, body });
      S.forceNext = false;
      if (S.boardId !== id) return;
      if (Number.isInteger(r?.rev)) S.rev = r.rev;
      if (typeof r?.has_prev === 'boolean') S.hasPrev = r.has_prev;
      if (S.dirty) return;  // ya hay otro cambio esperando: su guardado pondrá el estado
      statusEl.textContent = 'Guardado';
      setTimeout(() => { if (statusEl.textContent === 'Guardado') statusEl.textContent = ''; }, 1500);
    } catch (err) {
      S.dirty = true;
      if (err.status === 409 && err.data?.conflict && S.boardId === id) {
        S.conflict = err.data.current;
        clearTimeout(S.saveTimer);
        paintConflictStatus();
        resolveConflict();
        return;
      }
      statusEl.textContent = 'Sin guardar';
      toast(err?.message || 'No se pudo guardar el tablero', { type: 'error' });
    }
  }

  /* ---------- Conflicto: otro dispositivo guardó este tablero después de que lo abrieras ---------- */
  function paintConflictStatus() {
    statusEl.innerHTML = `Cambió en otro dispositivo <button type="button" class="btn btn-sm btn-tinted" data-resolve>Elegir</button>`;
    statusEl.querySelector('[data-resolve]').addEventListener('click', resolveConflict);
  }
  const docOf = (raw) => { let d; try { d = JSON.parse(raw || '{}'); } catch { d = {}; } return d.format === 2 ? d : emptyDoc(); };
  const KIND_LABEL = { ...Object.fromEntries(NUEVAS_FORMAS), inbox: 'Tarjeta', text: 'Texto', sticky: 'Nota adhesiva', container: 'Contenedor', ruta: 'Hoja de ruta', rama: 'Rama', video: 'Vídeo' };
  function describe(x, isEdge) {
    if (isEdge) return `Flecha${x.label ? ` «${x.label}»` : ''}`;
    if (!x.kind) return 'Trazo a mano';
    const t = cleanText(x.text || '').split('\n')[0].slice(0, 80);
    return `${KIND_LABEL[x.kind] || 'Forma'}${t ? ` «${t}»` : ''}`;
  }
  // Diferencias por elemento: lo que solo está en uno de los dos y lo que cambió (por id)
  function boardDiffHtml(mine, theirs) {
    const ops = [];
    let changed = 0;
    for (const key of ['nodes', 'edges', 'strokes']) {
      const a = new Map((mine[key] || []).map((x) => [x.id, x])), b = new Map((theirs[key] || []).map((x) => [x.id, x]));
      for (const [id, x] of a) {
        if (!b.has(id)) ops.push({ t: 'mine', text: describe(x, key === 'edges') });
        else if (JSON.stringify(x) !== JSON.stringify(b.get(id))) { changed++; ops.push({ t: 'mine', text: `${describe(x, key === 'edges')} (cambiado)` }); }
      }
      for (const [id, x] of b) if (!a.has(id)) ops.push({ t: 'theirs', text: describe(x, key === 'edges') });
    }
    const n = (d) => (d.nodes || []).length + (d.edges || []).length + (d.strokes || []).length;
    return `<p class="tiny conflict-meta">Aquí: ${n(mine)} elementos · En el otro: ${n(theirs)} elementos${changed ? ` · ${changed} cambiados en los dos` : ''}.</p>`
      + (ops.length ? Conflict.renderDiff(ops) : '<p class="muted">Los mismos elementos en los dos; solo cambia el orden.</p>');
  }
  let asking = false;
  async function resolveConflict() {
    if (!S.conflict || asking) return;
    asking = true;
    const id = S.boardId, current = S.conflict;
    const theirs = docOf(current.data);
    const choice = await Conflict.ask({
      title: 'Este tablero cambió en otro dispositivo',
      message: 'Se guardó en otro sitio después de que lo abrieras. Lo que has hecho aquí sigue en pantalla; el que no elijas se guarda como copia y vuelve con «Deshacer último guardado».',
      mineLabel: 'Quedarme con lo mío', theirsLabel: 'Recargar el otro',
      diff: () => boardDiffHtml(S.doc, theirs),
    });
    asking = false;
    if (S.boardId !== id || S.conflict !== current) return;
    if (choice === 'mine') {
      S.conflict = null;
      S.rev = current.rev;
      S.forceNext = true;  // el servidor deja lo del otro en la copia previa
      S.dirty = true;
      await save();
      if (!S.conflict && !S.dirty) toast('Guardado lo tuyo; el otro queda en «Deshacer último guardado»');
    } else if (choice === 'theirs') {
      try {
        await api(`/api/boards/${id}/canvas/prev`, { method: 'POST', quiet: true, body: { data: JSON.stringify(S.doc) } });
      } catch {
        toast('No se pudo guardar tu versión como copia: sigue en pantalla', { type: 'error' });
        return;
      }
      record();  // Ctrl+Z también vuelve a lo tuyo mientras no cierres la página
      applyServerDoc(theirs, current.rev);
      S.hasPrev = true;
      toast('Cargado el otro; el tuyo vuelve con «Deshacer último guardado»', { duration: 6000 });
    } else {
      paintConflictStatus();
    }
  }
  // Pone el lienzo del servidor sin volver a guardarlo
  function applyServerDoc(doc, rev) {
    const antes = S.doc.nodes.some(deRuta) ? new Map(S.doc.nodes.map((n) => [n.id, n])) : null;
    LapizPerfecto.olvidar();
    S.conflict = null;
    S.dirty = false;
    clearTimeout(S.saveTimer);
    S.doc = { format: 2, nodes: doc.nodes || [], edges: doc.edges || [], strokes: doc.strokes || [] };
    S.rev = rev;
    alive();
    renderAll();
    if (antes) viajar(antes);
    statusEl.textContent = '';
  }
  // Al rehacerse la hoja de ruta, cada cosa va de donde estaba a su sitio nuevo
  function viajar(antes) {
    if (reduceMotion()) return;
    let movidos = 0;
    S.doc.nodes.forEach((n) => {
      const a = antes.get(n.id), g = nodeEls.get(n.id);
      if (!a || !g || (a.x === n.x && a.y === n.y) || movidos > 300) return;
      movidos++;
      g.animate?.([{ transform: `translate(${a.x}px, ${a.y}px)` }, { transform: `translate(${n.x}px, ${n.y}px)` }], { duration: 480, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    });
    if (movidos) layers.edges.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 260, fill: 'backwards', easing: 'ease-out' });
  }
  // Ventana de la hoja de ruta: lo del tablero se guarda antes, y al cerrarla se recoge lo que haya cambiado
  async function revisarRuta() {
    const id = window.RutaLienzo?.ruta;
    if (!id) return;
    await save();
    if (S.conflict) return;
    Rutas.revisar(id, { alDibujar: refreshFromServer });
  }
  document.addEventListener('rutas:listo', (e) => { if (e.detail.id === window.RutaLienzo?.ruta) refreshFromServer(); });
  document.addEventListener('ruta:borrada', async (e) => {
    if (e.detail.vuelve) { await loadBoards(); if (S.boards.some((b) => b.id === e.detail.board_id)) switchBoard(e.detail.board_id); return; }
    if (e.detail.board_id !== S.boardId) return;
    S.dirty = false; S.conflict = null; S.boardId = null;
    await loadBoards();
  });
  async function undoLastSave() {
    if (!S.boardId) return;
    if (S.conflict) { resolveConflict(); return; }
    if (!S.hasPrev) { toast('Este tablero aún no tiene ningún guardado anterior', { type: 'info' }); return; }
    if (!(await uiConfirm('¿Deshacer el último guardado?', 'El tablero vuelve a la copia anterior. Lo de ahora pasa a ser la copia: puedes volver a él repitiendo esto.', { confirmLabel: 'Deshacer guardado' }))) return;
    await save();
    if (S.conflict) return;
    const id = S.boardId;
    let r;
    try { r = await api(`/api/boards/${id}/canvas/undo-save`, { method: 'POST' }); } catch { return; }
    if (S.boardId !== id) return;
    record();
    applyServerDoc(docOf(r.data), r.rev);
    toast('Vuelto al guardado anterior');
  }
  // Al volver a la pestaña: si nada está pendiente y otro dispositivo guardó, se recoge su lienzo
  async function refreshFromServer() {
    const id = S.boardId;
    if (!id || S.dirty || S.conflict || S.gesture || S.editing) return;
    await saveChain;
    let b;
    try { b = await api(`/api/boards/${id}`, { quiet: true }); } catch { return; }
    if (S.boardId !== id || S.dirty || S.conflict || S.gesture || S.editing || b.rev === S.rev) return;
    S.hasPrev = !!b.has_prev;
    applyServerDoc(docOf(b.data), b.rev);
  }
  onDataChange?.(/^\/api\/boards/, refreshFromServer);
  window.addEventListener('beforeunload', (e) => { if (S.conflict) { e.preventDefault(); return; } if (S.dirty) { save(); e.preventDefault(); } });

  /* ---------- Crear (a tamaño normal en pantalla con cualquier zoom, y siempre a la vista) ---------- */
  function scaled(kind) {
    const d = DEFAULTS[kind], k = 1 / S.view.zoom;
    const out = { w: r1(d.w * k), h: r1(d.h * k) };
    if (Math.abs(k - 1) > 0.001) { out.fontSize = r1(d.fontSize * k); if (d.strokeWidth) out.strokeWidth = r1(d.strokeWidth * k); }
    return out;
  }
  function keepInView(b) { // devuelve el desplazamiento que mete el rectángulo b en la vista
    const v = viewBounds(16);
    if (v.w <= 0 || v.h <= 0) return { dx: 0, dy: 0 };
    const dx = b.w > v.w ? v.x - b.x : b.x < v.x ? v.x - b.x : b.x + b.w > v.x + v.w ? v.x + v.w - b.x - b.w : 0;
    const dy = b.h > v.h ? v.y - b.y : b.y < v.y ? v.y - b.y : b.y + b.h > v.y + v.h ? v.y + v.h - b.y - b.h : 0;
    return { dx, dy };
  }
  const makeNode = (kind, x, y, extra = {}) => ({ id: uid('n'), kind, x, y, ...scaled(kind), text: '', ...(S.sketchNew && canSketch({ kind }) ? { sketch: 1 } : {}), ...extra });
  function addNode(kind, x, y, extra = {}, snap = S.snap) {
    const n = makeNode(kind, x, y, extra);
    if (snap) { n.x = snapTo(n.x); n.y = snapTo(n.y); }
    const { dx, dy } = keepInView(n);
    n.x += dx; n.y += dy;
    if (kind === 'container') S.doc.nodes.unshift(n); else S.doc.nodes.push(n); // el contenedor va detrás de lo que contiene
    return n;
  }
  // Con clic va al centro de la vista; soltada (exact) queda centrada donde se suelta, sin saltos
  function insertShape(shape, at = viewCenter(), exact = false) {
    if (!S.boardId) { toast('Crea primero un tablero', { type: 'info' }); return; }
    if (esFicha({ kind: shape })) {  // se crea ya y se escribe en el sitio: el título (y en la lista, luego la primera fila)
      record();
      const d = scaled(shape);
      const datos = shape === 'lista' ? { text: 'Lista', filas: [] } : { text: 'Progreso', hecho: 0, objetivo: 10, indicador: 'barra' };
      const h = Math.max(d.h, fichaSvg({ ...d, ...datos, kind: shape }));
      const n = addNode(shape, at.x - d.w / 2, at.y - h / 2, { ...datos, h }, S.snap && !exact);
      S.sel = new Set([n.id]);
      changed();
      document.dispatchEvent(new CustomEvent('board:inserted'));
      requestAnimationFrame(() => editarTituloFicha(n.id));
      return n;
    }
    record();
    if (shape === 'line' || shape === 'arrow') {
      const L = 160 / S.view.zoom;
      const ed = { id: uid('e'), ...S.lineDefaults, ...sketchNewEdge(), width: r1(S.lineDefaults.width / S.view.zoom), p1: [at.x - L / 2, at.y], p2: [at.x + L / 2, at.y], endHead: shape === 'line' ? 'none' : (S.lineDefaults.endHead === 'none' ? 'arrow' : S.lineDefaults.endHead) };
      if (ed.route === 'orthogonal') ed.route = 'straight';
      S.doc.edges.push(ed);
      S.sel = new Set([ed.id]);
      changed();
      document.dispatchEvent(new CustomEvent('board:inserted'));
      return ed;
    }
    const d = scaled(shape);
    const n = addNode(shape, at.x - d.w / 2, at.y - d.h / 2, shape === 'text' ? { text: 'Texto' } : shape === 'container' ? { text: 'Contenedor' } : {}, S.snap && !exact);
    S.sel = new Set([n.id]);
    changed();
    if (shape === 'text' || shape === 'concepto') startEdit(n.id);
    document.dispatchEvent(new CustomEvent('board:inserted'));
    return n;
  }

  /* ---------- Mapa rápido (tanda 6): Tab = una forma nueva conectada a la derecha (hija), Mayús + Intro = otra debajo
     (hermana, del mismo padre). Sale con el estilo de la de origen y ya escribiendo; mientras se escribe en una de
     ellas, Intro hace la hermana, Tab la hija, Mayús + Intro es salto de línea y Esc termina (vacía, se quita) ---------- */
  const MAPA_ESTILO = ['fill', 'stroke', 'color', 'fontSize', 'strokeWidth', 'dash', 'sketch', 'fillStyle', 'frame', 'dir'];
  function libreDebajo(x, y, w, h, salvo) {  // baja hasta no pisar otra forma (las cajas no cuentan)
    let yy = y;
    for (let i = 0; i < 60; i++) {
      const pisa = S.doc.nodes.find((m) => m.id !== salvo && !esCaja(m) && x < m.x + m.w + 8 && x + w + 8 > m.x && yy < m.y + m.h + 8 && yy + h + 8 > m.y);
      if (!pisa) return yy;
      yy = pisa.y + pisa.h + 16;
    }
    return yy;
  }
  function verNodo(n) {  // si se sale de la vista, desplaza lo justo (sin cambiar el zoom)
    const v = viewBounds(64), z = S.view.zoom;  // con margen: abajo a la derecha está el minimapa
    let dx = 0, dy = 0;
    if (n.x + n.w > v.x + v.w) dx = (v.x + v.w) - (n.x + n.w); else if (n.x < v.x) dx = v.x - n.x;
    if (n.y + n.h > v.y + v.h) dy = (v.y + v.h) - (n.y + n.h); else if (n.y < v.y) dy = v.y - n.y;
    if (dx || dy) { S.view.x += dx * z; S.view.y += dy * z; applyView(); }
  }
  function crearConectado(id, modo) {
    const orig = node(id);
    if (!orig || !S.boardId) return null;
    const padre = modo === 'hijo' ? orig : node(S.doc.edges.find((e) => e.to === id && node(e.from))?.from);
    const comoBase = !esCaja(orig) && !esFicha(orig) && orig.kind !== 'inbox' && !deRuta(orig);
    const kind = comoBase ? orig.kind : 'rect';
    const size = comoBase ? { w: orig.w, h: orig.h } : scaled('rect');
    let x, y;
    if (modo === 'hijo') {
      const hijos = S.doc.edges.filter((e) => e.from === id).map((e) => node(e.to)).filter(Boolean);
      x = orig.x + orig.w + 64;
      y = hijos.length ? Math.max(...hijos.map((h) => h.y + h.h)) + 16 : orig.y + (orig.h - size.h) / 2;
    } else { x = orig.x; y = orig.y + orig.h + 16; }
    y = libreDebajo(x, y, size.w, size.h, null);
    record();
    const n = { id: uid('n'), kind, x: r1(x), y: r1(y), ...size, text: '' };
    if (comoBase) MAPA_ESTILO.forEach((k) => { if (orig[k] != null) n[k] = orig[k]; });
    else Object.assign(n, scaled('rect'), { w: size.w, h: size.h }, S.sketchNew ? { sketch: 1 } : {});
    S.doc.nodes.push(n);
    if (padre) {
      const ed = { id: uid('e'), ...S.lineDefaults, ...sketchNewEdge(), width: r1(S.lineDefaults.width / S.view.zoom), from: padre.id, to: n.id };
      if (ed.endHead === 'none') ed.endHead = 'arrow';
      S.doc.edges.push(ed);
    }
    S.mapaNuevo = n.id;
    S.sel = new Set([n.id]);
    changed();
    verNodo(n);
    startEdit(n.id);
    return n;
  }

  /* ---------- Editar texto ---------- */
  function startEdit(id) {
    const n = node(id);
    if (n && deRuta(n)) { RutaLienzo.abrir(n, revisarRuta); return; }
    if (n && esEnlace(n)) { abrirEnlace(n); return; }
    if (!n || n.locked) return;
    if (esFicha(n)) { editarTituloFicha(id); return; }
    S.editing = id;
    S.sel = new Set([id]);
    renderAll();
    const g = nodeEls.get(id), div = g?.querySelector('.node-text');
    if (!div) return;
    // Texto centrado: mientras se escribe, bloque normal con el hueco de arriba calculado. En una caja flex vacía
    // Chrome pone el cursor en una esquina y solo salta al centro con la primera letra.
    const enMedio = !div.matches('.align-start, .align-title, .has-steps');
    const centrar = () => {
      if (!enMedio || !div.isConnected) return;
      div.style.paddingTop = '0px';
      div.style.height = 'auto';
      const alto = Math.max(div.offsetHeight, parseFloat(getComputedStyle(div).fontSize) * 1.3);
      div.style.height = '';
      div.style.paddingTop = `${Math.max(0, (div.clientHeight - alto) / 2)}px`;
    };
    if (enMedio) { div.classList.add('is-escribiendo'); centrar(); }
    div.focus();
    const range = document.createRange();
    range.selectNodeContents(div);
    if (!div.textContent) range.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const before = snapshot();
    const grow = () => { // ajuste automático: la caja crece con el texto (o la letra se ajusta a la caja)
      if (enMedio) div.style.paddingTop = '0px';
      const fo = g.querySelector('.node-fo'), fh = +fo.getAttribute('height');
      if (n.fitText) fitFont(div, +fo.getAttribute('width'), fh);
      else if (n.kind !== 'container') {
        const extra = div.scrollHeight - fh;
        if (extra > 0.5) { n.h = Math.ceil((n.h + extra * (shapeOf(n) === 'diamond' || n.kind === 'triangle' ? 2 : shapeOf(n) === 'ellipse' && n.kind === 'text' ? 1.5 : 1)) / 4) * 4; placeParts(n, g); renderEdgesOf(new Set([id])); renderOverlay(); }
      }
      centrar();
    };
    div.addEventListener('input', grow);
    const finish = (commit) => {
      div.classList.remove('is-escribiendo');
      div.style.paddingTop = '';
      div.removeEventListener('input', grow);
      div.removeEventListener('blur', onBlur);
      div.removeEventListener('keydown', onKey);
      const text = div.innerText.replace(/\n$/, '');
      const h = n.h;
      S.editing = null;
      S.doc = restore(before);
      const m0 = node(id), it = inboxItem(n);
      const old = it ? it.text : n.text || '';
      const delMapa = S.mapaNuevo === id;
      if (delMapa) S.mapaNuevo = null;
      if ((m0?.kind === 'text' || delMapa) && !text.trim()) { // un texto vacío (o la forma recién hecha con Tab) no se queda
        S.doc.nodes = S.doc.nodes.filter((x) => x.id !== id);
        if (delMapa) S.doc.edges = S.doc.edges.filter((e) => e.to !== id && e.from !== id);
        S.sel.delete(id);
        changed();
      } else if (commit && m0 && (text !== old || h !== m0.h)) {
        record();
        const m = node(id);
        if (!it) m.text = text;
        m.h = Math.max(m.h, h);
        if (it && text.trim() && text !== old) { m.text = text; saveInboxText(it, text); }
        changed();
      } else renderAll();
      svg.focus({ preventScroll: true });
    };
    const onBlur = () => finish(true);
    const mapa = S.mapaNuevo === id;  // hecha con Tab / Mayús + Intro: Intro sigue el mapa
    const onKey = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); finish(true); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(true); }
      const lleno = div.innerText.trim() !== '';
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); finish(true); if (lleno && node(id)) crearConectado(id, 'hijo'); }
      else if (mapa && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); finish(true); if (lleno && node(id)) crearConectado(id, 'hermano'); }
    };
    div.addEventListener('blur', onBlur);
    div.addEventListener('keydown', onKey);
  }

  function editLabel(id) {
    const e = edge(id);
    if (!e || e.locked) return;
    S.sel = new Set([id]);
    renderAll();
    const geo = edgeGeom(e), r = svg.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    const ta = document.createElement('textarea');
    ta.className = 'edge-label-editor';
    ta.rows = 1;
    ta.value = e.label || '';
    ta.setAttribute('aria-label', 'Etiqueta del conector');
    ta.placeholder = 'Etiqueta';
    ta.style.left = r.left - wr.left + S.view.x + geo.mid.x * S.view.zoom + 'px';
    ta.style.top = r.top - wr.top + S.view.y + geo.mid.y * S.view.zoom + 'px';
    wrap.appendChild(ta);
    ta.focus(); ta.select();
    let finished = false;
    const done = (commit) => {
      if (finished) return; // quitar el campo provoca un blur: solo se termina una vez
      finished = true;
      const v = ta.value.trim();
      ta.remove();
      const ed = edge(id);
      if (commit && ed && v !== (ed.label || '')) { record(); const m = edge(id); if (v) m.label = v; else delete m.label; changed(); }
      svg.focus({ preventScroll: true });
    };
    ta.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); done(false); }
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); done(true); }
    });
    ta.addEventListener('blur', () => done(true));
  }

  /* ---------- Enlace con el Inbox (en los dos sentidos) ---------- */
  async function saveInboxText(it, text) {
    try { await Items.update(it.id, { text }); } catch (err) { toast(err?.message || 'No se pudo cambiar el elemento', { type: 'error' }); }
  }
  async function toggleInboxDone(nodeId) {
    const n = node(nodeId), it = n && inboxItem(n);
    if (!it) return;
    const done = it.done;
    try {
      await Items.setDone(it.id, !done);
      toast(done ? 'Reabierta' : 'Hecha', { type: 'info', duration: 1400 });
    } catch (err) { toast(err?.message || 'No se pudo cambiar el estado', { type: 'error' }); }
  }

  /* ---------- Selección ---------- */
  function expandGroups(ids) {
    const out = new Set(ids);
    S.doc.nodes.forEach((n) => { if (n.group && [...ids].some((id) => node(id)?.group === n.group)) out.add(n.id); });
    return out;
  }
  function setSelection(ids) {
    S.sel = expandGroups(ids);
    renderAll();
  }
  function hitTarget(target) {
    const g = target.closest?.('[data-id]');
    if (!g || !world.contains(g)) return null;
    const id = g.dataset.id;
    if (node(id)) return { kind: 'node', id };
    if (edge(id)) return { kind: 'edge', id };
    if (stroke(id)) return { kind: 'stroke', id };
    return null;
  }
  function nodeAt(p, exclude) {
    for (let i = S.doc.nodes.length - 1; i >= 0; i--) {
      const n = S.doc.nodes[i];
      if (n.id !== exclude && p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h) return n;
    }
    return null;
  }
  function nearSide(n, p) {
    let best = null, bd = 18 / S.view.zoom;
    Object.keys(SIDES).forEach((side) => { const q = sidePoint(n, side), d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = side; } });
    return best;
  }

  /* ---------- Gestos (ratón, lápiz y táctil) ---------- */
  function onPointerDown(e) {
    if (S.editing && e.target.closest('.node-text[contenteditable="true"]')) return;
    e.preventDefault(); // sin selección de texto ni cambio de foco nativo (lo gestionamos aquí)
    if (S.editing) document.activeElement?.blur();
    svg.focus({ preventScroll: true });
    if (e.button === 2) return;  // botón derecho: lo resuelve el menú contextual (sin capturar el puntero)
    S.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { svg.setPointerCapture(e.pointerId); } catch {}
    if (S.pointers.size === 2) { startPinch(); return; }
    if (S.pointers.size > 2) return;
    const p = toWorld(e.clientX, e.clientY);
    const fila = e.target.closest('[data-fila]');
    if (fila && S.tool === 'select' && e.button === 0) {
      S.pointers.delete(e.pointerId);
      S.lastDown = null;
      marcarFila(fila);
      return;
    }
    const fichaAct = e.target.closest('[data-ficha-act]');
    if (fichaAct && S.tool === 'select' && e.button === 0) {
      S.pointers.delete(e.pointerId);
      S.lastDown = null;
      accionFicha(fichaAct, e);
      return;
    }
    const check = e.target.closest('[data-check]');
    if (check && S.tool === 'select') { S.pointers.delete(e.pointerId); toggleInboxDone(check.dataset.check); return; }
    const stepBtn = e.target.closest('[data-step-check], [data-step-hide], [data-step-show], [data-step-hide-all]');
    if (stepBtn && S.tool === 'select') { S.pointers.delete(e.pointerId); if (!stepBtn.disabled) stepAction(stepBtn); return; }
    const rutaBtn = e.target.closest('[data-ruta-act]');
    if (rutaBtn && S.tool === 'select') { S.pointers.delete(e.pointerId); S.lastDown = null; RutaLienzo.accion(rutaBtn, node(rutaBtn.dataset.node)); return; }
    const handle = e.target.closest('[data-handle]');
    const anchor = e.target.closest('[data-anchor]');
    const endpoint = e.target.closest('[data-endpoint]');
    const hit = hitTarget(e.target);
    const touch = e.pointerType === 'touch';
    // Doble clic/toque propio: el nativo se pierde porque la forma se repinta al seleccionarla
    const now = performance.now(), last = S.lastDown;
    S.lastDown = { t: now, id: hit?.id || null, x: e.clientX, y: e.clientY };
    if (last && now - last.t < 420 && last.id === (hit?.id || null) && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 8 && S.tool === 'select' && !handle && !anchor && !endpoint) {
      S.lastDown = null;
      S.pointers.delete(e.pointerId);
      onDblClick(e, hit);
      return;
    }

    if (S.pincel && S.tool === 'select' && e.button === 0 && !S.space) {
      S.pointers.delete(e.pointerId);
      if (hit) { S.sel = expandGroups(new Set([hit.id])); pasteStyle(); } else pincel(false);
      return;
    }
    if (e.button === 1 || S.tool === 'hand' || S.space) return startPan(e);
    if (S.tool === 'pen') { S.gesture = { type: 'pen', points: [[p.x, p.y]], width: r1((S.penWidth || 3) / S.view.zoom), perfecto: LapizPerfecto.activo() }; if (S.gesture.perfecto) LapizPerfecto.empieza(); return; }
    if (S.tool === 'eraser') { S.gesture = { type: 'erase', before: snapshot() }; eraseAt(e); return; }
    if (DEFAULTS[S.tool] && !hit) { S.gesture = { type: 'create', kind: S.tool, start: p, rect: null }; return; }
    if (endpoint) {
      const ed = selectedEdges()[0];
      S.gesture = { type: 'reattach', id: ed.id, end: endpoint.dataset.endpoint, before: snapshot(), toNode: null, toSide: null };
      return;
    }
    if (S.tool === 'arrow' || S.tool === 'line' || anchor) {
      const from = anchor ? anchor.dataset.anchor : (hit?.kind === 'node' ? hit.id : null);
      S.gesture = { type: 'connect', line: S.tool === 'line' && !anchor, from, fromSide: anchor?.dataset.side || null, start: anchor ? sidePoint(node(from), anchor.dataset.side) : p, to: p, toNode: null, toSide: null };
      return;
    }
    if (handle) return startResize(handle.dataset.handle, p);
    if (hit) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        const next = new Set(S.sel);
        const ids = expandGroups(new Set([hit.id]));
        const on = next.has(hit.id);
        ids.forEach((id) => (on ? next.delete(id) : next.add(id)));
        S.sel = next;
        renderAll();
        return;
      }
      if (!S.sel.has(hit.id)) setSelection(new Set([hit.id]));
      startMove(p);
      return;
    }
    // Vacío: en táctil desplaza, con ratón selecciona por área
    if (touch) return startPan(e);
    if (!e.shiftKey) setSelection(new Set());
    S.gesture = { type: 'marquee', start: p, rect: null, base: new Set(S.sel) };
  }

  function startMove(p) {
    const orig = { nodes: {}, strokes: {}, edges: {} };
    const free = (x) => S.sel.has(x.id) && !x.locked;
    S.doc.nodes.forEach((n) => { if (free(n)) orig.nodes[n.id] = { x: n.x, y: n.y }; });
    // Un contenedor arrastra lo que tiene dentro
    S.doc.nodes.filter((c) => esCaja(c) && orig.nodes[c.id]).forEach((c) => {
      S.doc.nodes.forEach((n) => { if (!orig.nodes[n.id] && !n.locked && n.x >= c.x && n.y >= c.y && n.x + n.w <= c.x + c.w && n.y + n.h <= c.y + c.h) orig.nodes[n.id] = { x: n.x, y: n.y }; });
      S.doc.strokes.forEach((s) => { if (!s.locked && s.points.every(([x, y]) => x >= c.x && y >= c.y && x <= c.x + c.w && y <= c.y + c.h)) S.sel.has(s.id) || (orig.strokes[s.id] = clone(s.points)); });
    });
    S.doc.strokes.forEach((s) => { if (free(s)) orig.strokes[s.id] = clone(s.points); });
    S.doc.edges.forEach((e) => { if (free(e)) orig.edges[e.id] = { p1: e.p1 && [...e.p1], p2: e.p2 && [...e.p2] }; });
    const ids = new Set(Object.keys(orig.nodes));
    if (!ids.size && !Object.keys(orig.strokes).length && !Object.keys(orig.edges).length) { S.gesture = null; return; }
    const edgeIds = S.doc.edges.filter((e) => ids.has(e.from) || ids.has(e.to) || orig.edges[e.id]).map((e) => e.id);
    // Guías inteligentes: bordes y centros de las demás formas
    const box = ids.size ? (() => { let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity; ids.forEach((id) => { const n = node(id); x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + n.w); y2 = Math.max(y2, n.y + n.h); }); return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }; })() : null;
    const cands = { x: [], y: [] };
    if (box) S.doc.nodes.forEach((n) => {
      if (ids.has(n.id)) return;
      [n.x, n.x + n.w / 2, n.x + n.w].forEach((v) => cands.x.push({ v, a: n.y, b: n.y + n.h }));
      [n.y, n.y + n.h / 2, n.y + n.h].forEach((v) => cands.y.push({ v, a: n.x, b: n.x + n.w }));
    });
    S.gesture = { type: 'move', start: p, before: snapshot(), orig, ids, edgeIds, box, cands, moved: false, guides: null };
  }
  function guideSnap(G, dx, dy) {
    const T = GUIDE_PX / S.view.zoom, b = G.box;
    const best = (axis, d) => {
      const mv = axis === 'x' ? [b.x + d, b.x + b.w / 2 + d, b.x + b.w + d] : [b.y + d, b.y + b.h / 2 + d, b.y + b.h + d];
      let hit = null;
      G.cands[axis].forEach((c) => mv.forEach((m) => { const diff = c.v - m; if (Math.abs(diff) < T && (!hit || Math.abs(diff) < Math.abs(hit.diff))) hit = { diff, c }; }));
      return hit;
    };
    const hx = best('x', dx), hy = best('y', dy);
    if (hx) dx += hx.diff;
    if (hy) dy += hy.diff;
    const guides = [];
    if (hx) { const y1 = Math.min(hx.c.a, b.y + dy), y2 = Math.max(hx.c.b, b.y + b.h + dy); guides.push({ x1: hx.c.v, x2: hx.c.v, y1: y1 - 12, y2: y2 + 12 }); }
    if (hy) { const x1 = Math.min(hy.c.a, b.x + dx), x2 = Math.max(hy.c.b, b.x + b.w + dx); guides.push({ x1: x1 - 12, x2: x2 + 12, y1: hy.c.v, y2: hy.c.v }); }
    return { dx, dy, gx: !!hx, gy: !!hy, guides };
  }

  function startPan(e) {
    S.anim = null;
    S.gesture = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: S.view.x, vy: S.view.y };
    wrap.classList.add('is-panning');
  }
  function startPinch() {
    const [a, b] = [...S.pointers.values()];
    S.gesture = { type: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v0: { ...S.view } };
  }
  function startResize(h, p) {
    const nodes = selectedNodes();
    const box = nodes.length === 1 ? { x: nodes[0].x, y: nodes[0].y, w: nodes[0].w, h: nodes[0].h } : contentBounds(new Set(nodes.map((n) => n.id)));
    S.gesture = { type: 'resize', h, start: p, box, before: snapshot(), orig: nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h, fs: style(n, 'fontSize'), set: n.fontSize !== undefined })) };
  }

  function onPointerMove(e) {
    if (S.pointers.has(e.pointerId)) S.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const G = S.gesture;
    const p = toWorld(e.clientX, e.clientY);
    if (G && quick && !quick.hidden && G.type !== 'pan' && G.type !== 'pinch') { quick.hidden = true; quick._key = ''; }  // al mover o dibujar, fuera; vuelve al soltar
    if (!G) { // hover: muestra los puntos de conexión
      const n = nodeAt(p);
      const id = n?.id || null;
      if (id !== S.hover && !e.target.closest('[data-anchor]')) { S.hover = id; renderOverlay(); }
      return;
    }
    if (G.type === 'pinch') {
      const [a, b] = [...S.pointers.values()];
      if (!b) return;
      const d = Math.hypot(a.x - b.x, a.y - b.y), c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const r = svg.getBoundingClientRect();
      const z = clamp(G.v0.zoom * d / G.d0, MIN_ZOOM, MAX_ZOOM);
      const wx = (G.c0.x - r.left - G.v0.x) / G.v0.zoom, wy = (G.c0.y - r.top - G.v0.y) / G.v0.zoom;
      S.view = { zoom: z, x: c.x - r.left - wx * z, y: c.y - r.top - wy * z };
      applyView(); renderOverlay();
      return;
    }
    if (G.type === 'pan') {
      S.view.x = G.vx + (e.clientX - G.sx);
      S.view.y = G.vy + (e.clientY - G.sy);
      applyView(); renderOverlay();
      return;
    }
    if (G.type === 'move') {
      let dx = p.x - G.start.x, dy = p.y - G.start.y;
      if (!G.moved && Math.hypot(dx, dy) * S.view.zoom < 3) return;
      G.moved = true;
      G.guides = null;
      if (S.snap && !e.altKey && G.box) { // con la cuadrícula apagada, o con Alt: ni guías ni cuadrícula
        const g = guideSnap(G, dx, dy);
        dx = g.dx; dy = g.dy; G.guides = g.guides;
        const o = G.orig.nodes[G.ids.values().next().value];  // la cuadrícula se aplica a la primera forma en el eje sin guía
        if (!g.gx) dx = snapTo(o.x + dx) - o.x;
        if (!g.gy) dy = snapTo(o.y + dy) - o.y;
      }
      for (const [id, o] of Object.entries(G.orig.nodes)) { const n = node(id), g = nodeEls.get(id); n.x = o.x + dx; n.y = o.y + dy; g.setAttribute('transform', `translate(${n.x} ${n.y})`); g._sig = null; }
      for (const [id, pts] of Object.entries(G.orig.strokes)) { const s = stroke(id); s.points = pts.map(([x, y]) => [x + dx, y + dy]); renderStroke(s, strokeEls.get(id)); }
      for (const [id, o] of Object.entries(G.orig.edges)) { const ed = edge(id); if (o.p1) ed.p1 = [o.p1[0] + dx, o.p1[1] + dy]; if (o.p2) ed.p2 = [o.p2[0] + dx, o.p2[1] + dy]; }
      G.edgeIds.forEach((id) => renderEdge(edge(id), edgeEls.get(id))); // conectores en tiempo real
      renderOverlay();
      return;
    }
    if (G.type === 'resize') {
      const { box, h } = G;
      let x1 = box.x, y1 = box.y, x2 = box.x + box.w, y2 = box.y + box.h;
      const px = S.snap && !e.altKey ? snapTo(p.x) : p.x, py = S.snap && !e.altKey ? snapTo(p.y) : p.y;
      const minW = 30 / S.view.zoom, minH = 24 / S.view.zoom;
      if (h.includes('w')) x1 = Math.min(px, x2 - minW);
      if (h.includes('e')) x2 = Math.max(px, x1 + minW);
      if (h.includes('n')) y1 = Math.min(py, y2 - minH);
      if (h.includes('s')) y2 = Math.max(py, y1 + minH);
      if (e.shiftKey && h.length === 2) { // proporcional
        const k = Math.max((x2 - x1) / box.w, (y2 - y1) / box.h);
        if (h.includes('w')) x1 = x2 - box.w * k; else x2 = x1 + box.w * k;
        if (h.includes('n')) y1 = y2 - box.h * k; else y2 = y1 + box.h * k;
      }
      const sx = (x2 - x1) / box.w, sy = (y2 - y1) / box.h;
      G.orig.forEach((o) => {
        const n = node(o.id);
        n.x = x1 + (o.x - box.x) * sx; n.y = y1 + (o.y - box.y) * sy;
        n.w = Math.max(minW, o.w * sx); n.h = Math.max(minH, o.h * sy);
        // Por una esquina, el texto escala con la forma (por un lado solo se recoloca)
        if (h.length === 2 && !n.fitText) { const fs = r1(clamp(o.fs * Math.min(sx, sy), 4, 400)); if (o.set || Math.abs(fs - o.fs) > 0.05) n.fontSize = fs; }
        renderNode(n, nodeEls.get(o.id));
      });
      renderEdgesOf(new Set(G.orig.map((o) => o.id)));
      renderOverlay();
      return;
    }
    if (G.type === 'marquee') {
      const x = Math.min(G.start.x, p.x), y = Math.min(G.start.y, p.y), w = Math.abs(p.x - G.start.x), hgt = Math.abs(p.y - G.start.y);
      G.rect = { x, y, width: w, height: hgt };
      const inside = new Set(G.base);
      S.doc.nodes.forEach((n) => { if (n.x < x + w && n.x + n.w > x && n.y < y + hgt && n.y + n.h > y) inside.add(n.id); });
      S.doc.strokes.forEach((s) => { if (s.points.some(([px2, py2]) => px2 >= x && px2 <= x + w && py2 >= y && py2 <= y + hgt)) inside.add(s.id); });
      S.doc.edges.forEach((ed) => { if (!ed.from && !ed.to && [ed.p1, ed.p2].every((q) => q && q[0] >= x && q[0] <= x + w && q[1] >= y && q[1] <= y + hgt)) inside.add(ed.id); });
      S.sel = expandGroups(inside);
      S.doc.nodes.forEach((n) => nodeEls.get(n.id)?.classList.toggle('is-selected', S.sel.has(n.id)));
      renderOverlay();
      return;
    }
    if (G.type === 'connect' || G.type === 'reattach') {
      const ed = G.type === 'reattach' ? edge(G.id) : null;
      const other = ed ? (G.end === 's' ? ed.to : ed.from) : G.from;
      const target = nodeAt(p, other);
      G.to = p;
      const prevNode = G.toNode, prevSide = G.toSide;
      G.toNode = target ? target.id : null;
      G.toSide = target ? nearSide(target, p) : null;
      if (G.toNode !== prevNode || G.toSide !== prevSide) G.snapAt = target ? performance.now() : 0;
      if (ed) {
        const [k, pk] = G.end === 's' ? ['from', 'p1'] : ['to', 'p2'];
        if (target) { ed[k] = target.id; if (G.toSide) ed[k + 'Side'] = G.toSide; else delete ed[k + 'Side']; delete ed[pk]; }
        else { delete ed[k]; delete ed[k + 'Side']; ed[pk] = [p.x, p.y]; }
        renderEdge(ed, edgeEls.get(ed.id));
      }
      renderOverlay();
      return;
    }
    if (G.type === 'create') {
      const x = Math.min(G.start.x, p.x), y = Math.min(G.start.y, p.y);
      G.rect = { x, y, width: Math.abs(p.x - G.start.x), height: Math.abs(p.y - G.start.y) };
      renderOverlay();
      return;
    }
    if (G.type === 'pen' && G.perfecto) { LapizPerfecto.mueve(G, e); renderOverlay(); return; }
    if (G.type === 'pen') {
      const last = G.points[G.points.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) * S.view.zoom > 2) {
        G.points.push([r1(p.x), r1(p.y)]);
        // I-3 · Quieto al final del trazo: si se parece a una forma, se enseña ya convertida (al soltar se queda así)
        if (G.shape) G.shape = null;
        clearTimeout(G.holdT);
        G.holdT = setTimeout(() => {
          if (S.gesture !== G) return;
          G.shape = recognizeStroke(G.points);
          if (G.shape) { G.shapeAt = performance.now(); renderOverlay(); }
        }, 550);
      }
      renderOverlay();
      return;
    }
    if (G.type === 'erase') eraseAt(e);
  }

  function eraseAt(e) {
    const t = document.elementFromPoint(e.clientX, e.clientY);
    const hit = t && hitTarget(t);
    if (!hit || item(hit.id)?.locked) return;
    removeIds(new Set([hit.id]), false);
    renderAll();
  }

  function onPointerUp(e) {
    S.pointers.delete(e.pointerId);
    const G = S.gesture;
    if (!G) return;
    if (G.type === 'pinch') { if (S.pointers.size < 2) S.gesture = null; return; }
    S.gesture = null;
    wrap.classList.remove('is-panning');
    const p = toWorld(e.clientX, e.clientY);
    if (G.type === 'move' || G.type === 'resize' || G.type === 'reattach' || G.type === 'erase') {
      if (recordFrom(G.before)) { changed(); if (G.type === 'reattach' && G.toNode) flashEdge(G.id); } else renderAll();
      return;
    }
    if (G.type === 'marquee') { renderAll(); return; }
    if (G.type === 'connect') {
      const target = G.toNode && node(G.toNode);
      const far = Math.hypot(p.x - G.start.x, p.y - G.start.y) * S.view.zoom > 12;
      if ((!target && !far) || (target && G.from === target.id)) { renderOverlay(); return; }
      record();
      const ed = { id: uid('e'), ...S.lineDefaults, ...sketchNewEdge(), width: r1(S.lineDefaults.width / S.view.zoom) };
      if (G.line) { ed.endHead = 'none'; ed.startHead = 'none'; }  // herramienta Línea: sin puntas
      if (G.from) { ed.from = G.from; if (G.fromSide) ed.fromSide = G.fromSide; } else ed.p1 = [G.start.x, G.start.y];
      if (target) { ed.to = target.id; if (G.toSide) ed.toSide = G.toSide; } else ed.p2 = [p.x, p.y];
      S.doc.edges.push(ed);
      S.sel = new Set([ed.id]);
      changed();
      if (target) flashEdge(ed.id);
      if ((S.tool === 'arrow' || S.tool === 'line') && !S.lockTool) setTool('select');
      // Mapa conceptual: entre dos conceptos, la flecha pide la palabra que los une («es un», «causa»…)
      if (target?.kind === 'concepto' && node(G.from)?.kind === 'concepto') requestAnimationFrame(() => editLabel(ed.id));
      return;
    }
    if (G.type === 'create') {
      record();
      const big = G.rect && G.rect.width * S.view.zoom > 12 && G.rect.height * S.view.zoom > 12;
      const d = scaled(G.kind);
      const n = big ? addNode(G.kind, G.rect.x, G.rect.y, { w: Math.max(40 / S.view.zoom, G.rect.width), h: Math.max(30 / S.view.zoom, G.rect.height) })
        : addNode(G.kind, G.start.x - d.w / 2, G.start.y - d.h / 2);
      if (S.snap && big) { n.w = Math.max(GRID * 2, snapTo(n.w)); n.h = Math.max(GRID, snapTo(n.h)); }
      changed();
      if (!S.lockTool) setTool('select');
      startEdit(n.id);
      return;
    }
    if (G.type === 'pen' && G.perfecto) { LapizPerfecto.suelta(G, p); return; }
    if (G.type === 'pen') {
      clearTimeout(G.holdT);
      if (G.shape) { shapeFromStroke(G.shape); return; }
      if (G.points.length > 1) {
        record();
        S.doc.strokes.push({ id: uid('s'), points: G.points, color: S.penColor || '#cdd6f4', width: G.width });
        changed();
      } else renderOverlay();
    }
  }

  /* I-2 · Una luz recorre el conector una vez al unirlo a una forma (en la capa de efectos: ni se guarda ni se exporta) */
  function flashEdge(id) {
    if (window.Mov?.reduce?.()) return;
    const e = edge(id);
    if (!e) return;
    const z = S.view.zoom;
    const path = el('path', { d: edgeGeom(e).d, class: 'edge-flash', fill: 'none', stroke: e.color || '#89b4fa', 'stroke-width': Math.max(3, (e.width || 2) * 1.8) / z, pathLength: 100 }, fx);
    path.animate([{ strokeDashoffset: 118 }, { strokeDashoffset: -18 }], { duration: 620, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' }).onfinish = () => path.remove();
  }

  /* I-3 · Trazo a mano → forma. Se compara el trazo con una línea, un rectángulo, una elipse y un rombo (error medio
     normalizado) y se queda con la que mejor encaja si el error es pequeño; si no, sigue siendo un trazo. */
  function recognizeStroke(pts) {
    if (pts.length < 4) return null;
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
    if (Math.hypot(w, h) * S.view.zoom < 36) return null;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const [f, l] = [pts[0], pts[pts.length - 1]];
    const span = Math.hypot(l[0] - f[0], l[1] - f[1]);
    if (span / len > 0.9) return { kind: 'line', p1: f, p2: l };  // casi recto de punta a punta
    if (span > 0.3 * Math.max(w, h) || w * S.view.zoom < 16 || h * S.view.zoom < 16) return null;  // abierto o demasiado plano
    const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2, m = Math.min(rx, ry);
    const mean = (fn) => pts.reduce((a, q) => a + fn(q[0], q[1]), 0) / pts.length;
    const errs = {
      ellipse: mean((px, py) => Math.abs(Math.hypot((px - cx) / rx, (py - cy) / ry) - 1)),
      rect: mean((px, py) => Math.min(Math.abs(px - x), Math.abs(px - x - w), Math.abs(py - y), Math.abs(py - y - h)) / m),
      diamond: mean((px, py) => Math.abs(Math.abs(px - cx) / rx + Math.abs(py - cy) / ry - 1)),
    };
    const [kind, err] = Object.entries(errs).sort((a, b) => a[1] - b[1])[0];
    return err < (kind === 'rect' ? 0.1 : 0.13) ? { kind, x, y, w, h } : null;
  }
  function shapeFromStroke(f) {
    record();
    const c = S.penColor || '#cdd6f4';
    if (f.kind === 'line') {
      const ed = { id: uid('e'), ...S.lineDefaults, ...sketchNewEdge(), color: c, width: r1(S.lineDefaults.width / S.view.zoom), p1: f.p1, p2: f.p2, startHead: 'none', endHead: 'none', route: 'straight' };
      S.doc.edges.push(ed);
      S.sel = new Set([ed.id]);
    } else {
      const n = addNode(f.kind, r1(f.x), r1(f.y), { w: r1(f.w), h: r1(f.h), stroke: c, fill: /^#[0-9a-f]{6}$/i.test(c) ? `${c}1f` : DEFAULTS[f.kind].fill }, false);
      S.sel = new Set([n.id]);
    }
    changed();
    toast('Trazo convertido en forma (Ctrl + Z lo deshace)', { type: 'info', duration: 1600 });
  }

  function onDblClick(e, hit = hitTarget(e.target)) {
    if (hit?.kind === 'node' && esFicha(node(hit.id))) {  // en una ficha, lo que está debajo: una fila, la cifra o el título
      const filaTxt = e.target.closest?.('[data-fila-txt]');
      if (filaTxt) editarFila(hit.id, Number(filaTxt.dataset.filaTxt));
      else if (e.target.closest?.('[data-ficha-cifra]')) editarCifra(hit.id);
      else editarTituloFicha(hit.id);
      return;
    }
    if (hit?.kind === 'node') { startEdit(hit.id); return; }
    if (hit?.kind === 'edge') { editLabel(hit.id); return; }
    if (!hit && S.tool === 'select') { // doble clic en vacío: un cuadro de texto
      const p = toWorld(e.clientX, e.clientY);
      const d = scaled('text');
      record();
      const n = addNode('text', p.x - 12 / S.view.zoom, p.y - d.h / 2);
      changed();
      startEdit(n.id);
    }
  }

  function onWheel(e) {
    e.preventDefault();
    S.anim = null;
    if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.pow(0.998, e.deltaY * (e.deltaMode === 1 ? 20 : 1)));
    else { S.view.x -= e.deltaX; S.view.y -= e.deltaY; applyView(); renderOverlay(); }
  }

  /* ---------- Operaciones sobre la selección ---------- */
  function removeIds(ids, withRecord = true) {
    ids = new Set([...ids].filter((id) => !item(id)?.locked));
    if (!ids.size) { if (withRecord && S.sel.size) toast('Lo seleccionado está bloqueado', { type: 'info' }); return; }
    if (withRecord) record();
    S.doc.nodes = S.doc.nodes.filter((n) => !ids.has(n.id));
    S.doc.strokes = S.doc.strokes.filter((s) => !ids.has(s.id));
    S.doc.edges = S.doc.edges.filter((e) => !ids.has(e.id) && !ids.has(e.from) && !ids.has(e.to));
    S.sel = new Set([...S.sel].filter((id) => !ids.has(id)));
    if (withRecord) changed();
  }
  function selectionPayload() {
    const ids = S.sel;
    return clone({
      nodes: S.doc.nodes.filter((n) => ids.has(n.id)),
      strokes: S.doc.strokes.filter((s) => ids.has(s.id)),
      edges: S.doc.edges.filter((e) => ids.has(e.id) || (ids.has(e.from) && ids.has(e.to))),
    });
  }
  // Inserta una copia con identificadores nuevos centrada en `at`. scale: para que una plantilla
  // se vea a tamaño normal con cualquier zoom; inView: la mete en lo visible.
  function insertPayload(payload, at, { scale = 1, inView = false } = {}) {
    const map = {};
    const b = contentBoundsOf(payload);
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    let dx = at ? at.x - cx : 0, dy = at ? at.y - cy : 0;
    if (inView) { const k = keepInView({ x: cx + dx - (b.w * scale) / 2, y: cy + dy - (b.h * scale) / 2, w: b.w * scale, h: b.h * scale }); dx += k.dx; dy += k.dy; }
    const tx = (x) => cx + (x - cx) * scale + dx, ty = (y) => cy + (y - cy) * scale + dy;
    const groups = {};
    record();
    const fresh = new Set();
    payload.nodes.forEach((n) => {
      const id = uid('n'); map[n.id] = id; fresh.add(id);
      const copy = { ...n, id, x: tx(n.x), y: ty(n.y), w: n.w * scale, h: n.h * scale };
      if (scale !== 1) { copy.fontSize = r1(style(n, 'fontSize') * scale); copy.strokeWidth = r1(style(n, 'strokeWidth') * scale); }
      if (n.group) copy.group = groups[n.group] ||= uid('g');
      if (esCaja(n)) S.doc.nodes.unshift(copy); else S.doc.nodes.push(copy);
    });
    payload.strokes.forEach((s) => { const id = uid('s'); fresh.add(id); S.doc.strokes.push({ ...s, id, width: r1((s.width || 3) * scale), points: s.points.map(([x, y]) => [tx(x), ty(y)]) }); });
    payload.edges.forEach((e) => {
      if ((e.from && !map[e.from]) || (e.to && !map[e.to])) return;
      const id = uid('e'); fresh.add(id);
      const copy = { ...e, id, width: r1((e.width || 2) * scale) };
      if (e.from) copy.from = map[e.from]; else delete copy.from;
      if (e.to) copy.to = map[e.to]; else delete copy.to;
      if (e.p1) copy.p1 = [tx(e.p1[0]), ty(e.p1[1])];
      if (e.p2) copy.p2 = [tx(e.p2[0]), ty(e.p2[1])];
      S.doc.edges.push(copy);
    });
    S.sel = fresh;
    changed();
    return fresh.size;
  }
  function contentBoundsOf(p) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const add = (x, y) => { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); };
    p.nodes.forEach((n) => { add(n.x, n.y); add(n.x + n.w, n.y + n.h); });
    p.strokes.forEach((s) => s.points.forEach(([x, y]) => add(x, y)));
    p.edges.forEach((e) => [e.p1, e.p2].forEach((pt) => pt && add(pt[0], pt[1])));
    return x1 === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  function viewCenter() {
    const r = svg.getBoundingClientRect();
    return toWorld(r.left + r.width / 2, r.top + r.height / 2);
  }
  function copy() {
    if (!S.sel.size) return;
    S.clipboard = selectionPayload();
    S.pasteCount = 0;
    try { localStorage.setItem('board-clipboard', JSON.stringify(S.clipboard)); } catch {}
    toast('Copiado', { type: 'info', duration: 1200 });
  }
  function paste() {
    let payload = S.clipboard;
    if (!payload) { try { payload = JSON.parse(localStorage.getItem('board-clipboard') || 'null'); } catch {} }
    if (!payload) return;
    S.pasteCount++;
    const b = contentBoundsOf(payload);
    insertPayload(payload, { x: b.x + b.w / 2 + 24 * S.pasteCount, y: b.y + b.h / 2 + 24 * S.pasteCount });
  }
  function duplicate() {
    if (!S.sel.size) return;
    const payload = selectionPayload();
    const b = contentBoundsOf(payload);
    insertPayload(payload, { x: b.x + b.w / 2 + GRID * 2, y: b.y + b.h / 2 + GRID * 2 });
  }
  function nudge(dx, dy) {
    const free = (x) => S.sel.has(x.id) && !x.locked;
    if (![...S.doc.nodes, ...S.doc.strokes, ...S.doc.edges].some(free)) return;
    record();
    S.doc.nodes.forEach((n) => { if (free(n)) { n.x += dx; n.y += dy; } });
    S.doc.strokes.forEach((s) => { if (free(s)) s.points = s.points.map(([x, y]) => [x + dx, y + dy]); });
    S.doc.edges.forEach((e) => { if (free(e)) { if (e.p1) e.p1 = [e.p1[0] + dx, e.p1[1] + dy]; if (e.p2) e.p2 = [e.p2[0] + dx, e.p2[1] + dy]; } });
    changed();
  }
  function group() {
    const nodes = selectedNodes();
    if (nodes.length < 2) { toast('Selecciona al menos dos formas para agrupar', { type: 'info' }); return; }
    record();
    const gid = uid('g');
    nodes.forEach((n) => { n.group = gid; });
    changed();
    toast('Agrupadas: se mueven juntas', { type: 'info', duration: 1600 });
  }
  function ungroup() {
    const nodes = selectedNodes().filter((n) => n.group);
    if (!nodes.length) return;
    record();
    nodes.forEach((n) => { delete n.group; });
    changed();
  }
  function align(how) {
    const nodes = selectedNodes().filter((n) => !n.locked);
    if (nodes.length < 2) { toast('Selecciona al menos dos formas sin bloquear', { type: 'info' }); return; }
    const b = contentBounds(new Set(nodes.map((n) => n.id)));
    record();
    nodes.forEach((n) => {
      if (how === 'left') n.x = b.x;
      if (how === 'center') n.x = b.x + b.w / 2 - n.w / 2;
      if (how === 'right') n.x = b.x + b.w - n.w;
      if (how === 'top') n.y = b.y;
      if (how === 'middle') n.y = b.y + b.h / 2 - n.h / 2;
      if (how === 'bottom') n.y = b.y + b.h - n.h;
    });
    changed();
  }
  function distribute(axis) {
    const nodes = selectedNodes().filter((n) => !n.locked);
    if (nodes.length < 3) { toast('Selecciona al menos tres formas para distribuir', { type: 'info' }); return; }
    record();
    const pos = axis === 'h' ? 'x' : 'y', size = axis === 'h' ? 'w' : 'h';
    nodes.sort((a, b) => a[pos] - b[pos]);
    const first = nodes[0], last = nodes[nodes.length - 1];
    const total = nodes.reduce((acc, n) => acc + n[size], 0);
    const gap = (last[pos] + last[size] - first[pos] - total) / (nodes.length - 1);
    let cur = first[pos];
    nodes.forEach((n) => { n[pos] = cur; cur += n[size] + gap; });
    changed();
  }

  // Cambia una propiedad en toda la selección (panel de propiedades). Lo de los conectores
  // y el lápiz se recuerda para los siguientes.
  function setProp(prop, value) {
    const nodes = selectedNodes(), edges = selectedEdges(), strokes = S.doc.strokes.filter((s) => S.sel.has(s.id));
    if (!nodes.length && !edges.length && !strokes.length) { // sin selección: valores para lo próximo que se dibuje
      if (prop === 'stroke') { S.lineDefaults.color = value; S.penColor = value; }
      if (prop === 'pen') S.penColor = value;
      if (['route', 'startHead', 'endHead', 'dash'].includes(prop)) S.lineDefaults[prop] = value;
      if (prop === 'sketch') setSketchNew(value === '1');
      renderProps();
      return;
    }
    record();
    const all = [...nodes, ...edges, ...strokes];
    if (prop === 'locked') { const on = !all.every((x) => x.locked); all.forEach((x) => { if (on) x.locked = true; else delete x.locked; }); changed(); return; }
    nodes.forEach((n) => {
      if (prop === 'fill') n.fill = value === 'none' ? 'none' : n.kind === 'sticky' || n.kind === 'inbox' ? value : value + '33';
      if (prop === 'stroke') { n.stroke = value; if (value !== 'none' && !style(n, 'strokeWidth')) n.strokeWidth = r1(2 / S.view.zoom); }
      if (prop === 'color') n.color = value;
      if (prop === 'strokeWidth') n.strokeWidth = +value;
      if (prop === 'dash') { if (value === 'solid') delete n.dash; else n.dash = value; }
      if (prop === 'dir' && n.kind === 'triangle') { if (value === 'n') delete n.dir; else n.dir = value; }
      if (prop === 'fontSize') n.fontSize = clamp(+value || style(n, 'fontSize'), 4, 400);
      if (prop === 'fitText') { if (value) n.fitText = true; else delete n.fitText; }
      if (prop === 'kind' && GEOMETRICAS.has(n.kind) && GEOMETRICAS.has(value)) { n.kind = value; if (value !== 'triangle') { delete n.dir; delete n.apex; } }
      if (prop === 'indicador' && n.kind === 'progreso') n.indicador = value;
      if (prop === 'sketch' && canSketch(n)) { if (value === '1') n.sketch = 1; else delete n.sketch; }
      if (prop === 'fillStyle' && canSketch(n)) { if (value === 'solid') delete n.fillStyle; else n.fillStyle = value; }
      if (prop === 'frame' && n.kind === 'text') {
        if (value === 'none') delete n.frame;
        else {
          // primera vez con marco: borde y relleno suaves para que se vea (luego se cambian con lo de siempre)
          if (!n.frame && style(n, 'stroke') === 'none' && style(n, 'fill') === 'none') {
            n.stroke = '#89b4fa'; n.fill = '#89b4fa26'; n.strokeWidth = r1(2 / S.view.zoom);
          }
          n.frame = value;
          // el texto queda dentro: la caja crece si se queda corta para la forma
          if (value === 'diamond' || value === 'ellipse') { n.h = Math.max(n.h, Math.round(n.w * (value === 'diamond' ? 0.6 : 0.5))); }
        }
      }
    });
    edges.forEach((e) => {
      if (prop === 'stroke' && value !== 'none') e.color = value;
      if (prop === 'color') e.labelColor = value;
      if (prop === 'strokeWidth') e.width = +value;
      if (prop === 'dash') { e.dash = value; delete e.dashed; }
      if (prop === 'route') e.route = value;
      if (prop === 'sketch') { if (value === '1') e.sketch = 1; else delete e.sketch; }
      if (prop === 'startHead') e.startHead = value;
      if (prop === 'endHead') { e.endHead = value; delete e.head; }
      if (prop === 'label') { if (String(value).trim()) e.label = String(value).trim(); else delete e.label; }
      if (prop === 'reverse') { [e.from, e.to] = [e.to, e.from]; [e.fromSide, e.toSide] = [e.toSide, e.fromSide]; [e.p1, e.p2] = [e.p2, e.p1]; Object.keys(e).forEach((k) => e[k] === undefined && delete e[k]); }
    });
    strokes.forEach((s) => {
      if (prop === 'stroke' && value !== 'none') s.color = value;
      if (prop === 'strokeWidth') s.width = +value;
    });
    if (prop === 'stroke' && value !== 'none') { S.lineDefaults.color = value; S.penColor = value; }
    if (prop === 'sketch') setSketchNew(value === '1');  // como en las herramientas de dibujo: lo siguiente sale igual
    if (edges.length && ['strokeWidth', 'dash', 'route', 'startHead', 'endHead'].includes(prop)) S.lineDefaults[prop === 'strokeWidth' ? 'width' : prop] = prop === 'strokeWidth' ? +value * S.view.zoom : value;
    changed();
  }
  // Compatibilidad: colores por destino (tests y atajos)
  function applyColor(target, color) { setProp({ fill: 'fill', stroke: 'stroke', text: 'color', pen: 'pen' }[target], color); }
  function copyStyle() {
    const n = selectedNodes()[0];
    const e = !n && selectedEdges()[0];
    if (!n && !e) { toast('Selecciona una forma o un conector', { type: 'info' }); return; }
    S.style = n ? { kind: 'node', fill: style(n, 'fill'), stroke: style(n, 'stroke'), color: style(n, 'color'), fontSize: style(n, 'fontSize'), strokeWidth: style(n, 'strokeWidth'), dash: n.dash, sketch: n.sketch, fillStyle: n.fillStyle }
      : { kind: 'edge', stroke: e.color, width: e.width, dash: eDash(e), route: eRoute(e), startHead: eHead(e, 'start'), endHead: eHead(e, 'end'), sketch: e.sketch };
    pincel(true);
    toast('Estilo copiado: haz clic en lo que quieras pintar (Esc termina)', { type: 'info', duration: 2200 });
  }
  function pasteStyle() {
    if (!S.style || !S.sel.size) return;
    const st = S.style;
    record();
    S.doc.nodes.forEach((n) => {
      if (!S.sel.has(n.id)) return;
      if (st.kind === 'node') { ['fill', 'stroke', 'color', 'fontSize', 'strokeWidth'].forEach((k) => { if (st[k] != null) n[k] = st[k]; }); if (st.dash) n.dash = st.dash; else delete n.dash; }
      if (canSketch(n)) { if (st.sketch) n.sketch = 1; else delete n.sketch; if (st.kind === 'node') { if (st.fillStyle) n.fillStyle = st.fillStyle; else delete n.fillStyle; } }
      else if (st.stroke) n.stroke = st.stroke;
    });
    S.doc.edges.forEach((e) => {
      if (!S.sel.has(e.id)) return;
      if (st.stroke && st.stroke !== 'none') e.color = base(st.stroke);
      if (st.sketch) e.sketch = 1; else delete e.sketch;
      if (st.kind === 'edge') { Object.assign(e, { width: st.width, dash: st.dash, route: st.route, startHead: st.startHead, endHead: st.endHead }); delete e.dashed; delete e.head; }
    });
    changed();
  }
  function bringTo(front) {
    if (!S.sel.size) return;
    record();
    const sel = S.doc.nodes.filter((n) => S.sel.has(n.id)), rest = S.doc.nodes.filter((n) => !S.sel.has(n.id));
    S.doc.nodes = front ? [...rest, ...sel] : [...sel, ...rest];
    changed();
  }

  // Un puesto hacia delante o hacia atrás (entre las formas que se tocan con la selección, como en cualquier editor)
  function bringStep(front) {
    const sel = selectedNodes();
    if (!sel.length) return;
    record();
    const ns = S.doc.nodes, solapa = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const orden = front ? [...sel].reverse() : sel;
    orden.forEach((n) => {
      const i = ns.indexOf(n);
      let j = i;
      do j += front ? 1 : -1; while (j >= 0 && j < ns.length && (S.sel.has(ns[j].id) || !solapa(n, ns[j])));
      if (j < 0 || j >= ns.length) j = front ? ns.length - 1 : 0;
      ns.splice(i, 1);
      ns.splice(j, 0, n);
    });
    changed();
  }
  // Une las formas elegidas en cadena, en el orden en que se leen (izquierda → derecha; si están en columna, arriba → abajo)
  function conectarEnCadena() {
    const ns = selectedNodes().filter((n) => !esCaja(n));
    if (ns.length < 2) return;
    const b = contentBounds(S.sel), enColumna = b && b.h > b.w;
    ns.sort((a, c) => (enColumna ? a.y - c.y || a.x - c.x : a.x - c.x || a.y - c.y));
    record();
    for (let i = 1; i < ns.length; i++) {
      if (S.doc.edges.some((e) => e.from === ns[i - 1].id && e.to === ns[i].id)) continue;
      S.doc.edges.push({ id: uid('e'), ...S.lineDefaults, ...sketchNewEdge(), width: r1(S.lineDefaults.width / S.view.zoom), from: ns[i - 1].id, to: ns[i].id });
    }
    changed();
  }

  const esEnlace = (n) => n?.kind === 'enlace';
  const enlaceVivo = (n) => window.LienzoPaneles?.dato(n.tipo, n.ref) || null;
  function abrirEnlace(n) { const url = enlaceVivo(n)?.url || n?.url; if (url) window.open(url, '_blank', 'noopener'); }
  const panelAbierto = (k) => !!window.LienzoPaneles?.abierto(k);
  function togglePanel(k) { window.LienzoPaneles?.alternar(k); }

  /* ---------- Esquema escrito (W): «Browser → CDN → API → Postgres y Redis y Cola -> Worker» ----------
     Cada línea es una cadena; las flechas son →, ->, =>, ⇒. Un tramo con varias cosas («A y B», «A and B», «A, B»)
     abre ramas hacia abajo, y lo que sigue sale de la última (en el ejemplo, Worker cuelga de Cola). Entre corchetes,
     «[A, B] → C», todas van a C. «A -(causa)-> B» pone la etiqueta en la flecha. «(texto)» es una elipse, «{texto}» un
     rombo y lo demás una caja. Un nombre repetido (en otra línea) es la misma caja: así se escriben grafos. */
  const FLECHA = /\s*(?:-\(([^)]*)\)->|-\(([^)]*)\)→|->|→|=>|⇒|⟶|-->)\s*/;
  function leerEsquema(texto) {
    const cajas = new Map(), orden = [], flechas = [];
    const caja = (bruto) => {
      let t = bruto.trim(), forma = 'rect';
      const m = t.match(/^\((.+)\)$/) || t.match(/^\{(.+)\}$/) || t.match(/^\[(.+)\]$/);
      if (m) { forma = t[0] === '(' ? 'ellipse' : t[0] === '{' ? 'diamond' : 'rect'; t = m[1].trim(); }
      if (!t) return null;
      const clave = t.toLocaleLowerCase('es');
      if (!cajas.has(clave)) { cajas.set(clave, { clave, texto: t, forma }); orden.push(clave); }
      return clave;
    };
    for (const linea of texto.split(/\n+/)) {
      if (!linea.trim()) continue;
      const partes = linea.split(FLECHA);  // [tramo, etiqueta?, etiqueta?, tramo, …]
      let previo = null;
      for (let i = 0; i < partes.length; i += 3) {
        const tramo = (partes[i] || '').trim();
        const etiqueta = i > 0 ? (partes[i - 2] || partes[i - 1] || '').trim() : '';
        const todos = /^\[.*\]$/.test(tramo) && /,|\s(?:y|and|e)\s/i.test(tramo);
        const nombres = (todos ? tramo.slice(1, -1) : tramo).split(/\s*,\s*|\s+(?:y|and|e|&|\+)\s+/i).map(caja).filter(Boolean);
        if (!nombres.length) continue;
        if (previo) previo.desde.forEach((de) => nombres.forEach((a) => { if (de !== a && !flechas.some((f) => f.de === de && f.a === a)) flechas.push({ de, a, etiqueta }); }));
        previo = { desde: todos ? nombres : [nombres[nombres.length - 1]] };
      }
    }
    return { cajas: orden.map((k) => cajas.get(k)), flechas };
  }
  // Colocación: la cadena principal va a la derecha; las ramas, en fila debajo de su origen, y siguen hacia abajo
  function colocarEsquema(E, origen) {
    const z = S.view.zoom, fs = 16 / z, pad = 20 / z, gx = 70 / z, gy = 70 / z;
    const tam = new Map(E.cajas.map((c) => {
      const w = clamp(measure(c.texto, fs, 500) + pad * 2.4, 110 / z, 260 / z);
      const lineas = wrapLines(c.texto, w - pad * 2, fs, 500).length;
      return [c.clave, { w: snapTo(w) || w, h: Math.max(56 / z, lineas * fs * 1.3 + pad * 1.6) * (c.forma === 'diamond' ? 1.5 : 1) }];
    }));
    const hijos = new Map(E.cajas.map((c) => [c.clave, []])), padres = new Map(E.cajas.map((c) => [c.clave, 0]));
    E.flechas.forEach((f) => { hijos.get(f.de).push(f.a); padres.set(f.a, padres.get(f.a) + 1); });
    const sitio = new Map(), puesto = new Set();
    // Ancho que necesita una rama que baja (su caja o la fila de sus hijos, lo mayor)
    const ancho = (k, visto = new Set()) => {
      if (visto.has(k)) return tam.get(k).w;
      visto.add(k);
      const hs = hijos.get(k).filter((h) => !visto.has(h));
      if (hs.length <= 1) return Math.max(tam.get(k).w, hs.length ? ancho(hs[0], visto) : 0);
      return Math.max(tam.get(k).w, hs.reduce((t, h) => t + ancho(h, visto), 0) + gx * 0.5 * (hs.length - 1));
    };
    const poner = (k, x, y, dir) => {  // x, y = centro
      if (puesto.has(k)) return;
      puesto.add(k);
      sitio.set(k, { x, y });
      const hs = hijos.get(k).filter((h) => !puesto.has(h)), t = tam.get(k);
      if (hs.length === 1) {
        const h = hs[0], th = tam.get(h);
        if (dir === 'derecha') poner(h, x + t.w / 2 + gx + th.w / 2, y, 'derecha');
        else poner(h, x, y + t.h / 2 + gy + th.h / 2, 'abajo');
      } else if (hs.length > 1) {
        const ws = hs.map((h) => ancho(h)), total = ws.reduce((a, b) => a + b, 0) + gx * 0.5 * (hs.length - 1);
        let cx = x - total / 2;
        const fila = y + t.h / 2 + gy + Math.max(...hs.map((h) => tam.get(h).h)) / 2;
        hs.forEach((h, i) => { poner(h, cx + ws[i] / 2, fila, 'abajo'); cx += ws[i] + gx * 0.5; });
      }
    };
    let y = origen.y;
    E.cajas.filter((c) => !padres.get(c.clave)).concat(E.cajas).forEach((c) => {
      if (puesto.has(c.clave)) return;
      const antes = sitio.size;
      poner(c.clave, origen.x + tam.get(c.clave).w / 2, y, 'derecha');
      if (sitio.size > antes) {  // la siguiente cadena suelta, debajo de todo lo puesto
        const bajo = Math.max(...[...sitio].map(([k, p]) => p.y + tam.get(k).h / 2));
        y = bajo + gy * 1.6;
      }
    });
    return { sitio, tam };
  }
  function crearEsquema(texto, origen) {
    const E = leerEsquema(texto);
    if (!E.cajas.length) return 0;
    const { sitio, tam } = colocarEsquema(E, origen);
    // Si cae encima de lo que ya hay, el esquema entero baja bajo todo el contenido (y la vista lo sigue)
    const caja = (k) => { const p = sitio.get(k), t = tam.get(k); return { x: p.x - t.w / 2, y: p.y - t.h / 2, w: t.w, h: t.h }; };
    const cajas = E.cajas.map((c) => caja(c.clave));
    const choca = cajas.some((a) => S.doc.nodes.some((n) => a.x < n.x + n.w && a.x + a.w > n.x && a.y < n.y + n.h && a.y + a.h > n.y));
    const todo = contentBounds();
    if (choca && todo) {
      const x1 = Math.min(...cajas.map((a) => a.x)), y1 = Math.min(...cajas.map((a) => a.y));
      const dx = todo.x - x1, dy = todo.y + todo.h + 80 / S.view.zoom - y1;
      sitio.forEach((p) => { p.x += dx; p.y += dy; });
    }
    record();
    const ids = new Map(), nuevos = new Set();
    E.cajas.forEach((c) => {
      const p = sitio.get(c.clave), t = tam.get(c.clave);
      const n = addNode(c.forma, p.x - t.w / 2, p.y - t.h / 2, { w: t.w, h: t.h, text: c.texto }, false);
      ids.set(c.clave, n.id);
      nuevos.add(n.id);
    });
    E.flechas.forEach((f) => {
      const ed = { id: uid('e'), ...S.lineDefaults, ...sketchNewEdge(), route: 'orthogonal', width: r1(S.lineDefaults.width / S.view.zoom), from: ids.get(f.de), to: ids.get(f.a) };
      if (f.etiqueta) ed.label = f.etiqueta;
      S.doc.edges.push(ed);
      nuevos.add(ed.id);
    });
    S.sel = nuevos;
    changed();
    const b = contentBounds(nuevos), v = viewBounds(40);
    if (b && (b.x < v.x || b.y < v.y || b.x + b.w > v.x + v.w || b.y + b.h > v.y + v.h)) fit(true, nuevos);
    document.dispatchEvent(new CustomEvent('board:inserted'));
    return E.cajas.length;
  }
  function abrirEsquema(punto = null) {
    if (!S.boardId) { toast('Crea primero un tablero', { type: 'info' }); return; }
    if (document.querySelector('.esquema-pop')) { document.querySelector('.esquema-pop textarea').focus(); return; }
    const pop = document.createElement('div');
    pop.className = 'esquema-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Esquema escrito');
    pop.innerHTML = `<label class="esquema-tit" for="esquemaTxt">${icon('wand-sparkles', 'icon-sm')}Escribe el esquema</label>
      <textarea id="esquemaTxt" class="textarea" rows="3" spellcheck="false" placeholder="Browser → CDN → Next.js → API → Postgres y Redis y Cola -> Worker"></textarea>
      <p class="esquema-ayuda tiny muted" id="esquemaAyuda">Flechas: → o ->. Varias a la vez: «y», «and» o comas. Una línea por cadena; «(elipse)», «{rombo}», «A -(etiqueta)-> B».</p>
      <div class="esquema-pie"><span class="tiny muted tabular" data-cuenta aria-live="polite"></span><span class="grow"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-cancelar>Cancelar</button>
        <button type="button" class="btn btn-primary btn-sm" data-crear disabled>Crear <kbd>Intro</kbd></button></div>`;
    $('#boardWrap').appendChild(pop);
    const ta = pop.querySelector('textarea'), cuenta = pop.querySelector('[data-cuenta]'), crear = pop.querySelector('[data-crear]');
    ta.setAttribute('aria-describedby', 'esquemaAyuda');
    const leer = () => {
      const E = leerEsquema(ta.value);
      crear.disabled = !E.cajas.length;
      cuenta.textContent = E.cajas.length ? `${plural(E.cajas.length, 'caja')} · ${plural(E.flechas.length, 'flecha')}` : '';
    };
    const cerrar = () => { pop.remove(); svg.focus({ preventScroll: true }); };
    const hacer = () => {
      const v = viewBounds(), izq = panelAbierto('formas') ? 270 / S.view.zoom : 0;
      const origen = punto || { x: v.x + izq + (v.w - izq) * 0.06, y: v.y + v.h * 0.22 };
      if (crearEsquema(ta.value, origen)) cerrar();
    };
    ta.addEventListener('input', leer);
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
      else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!crear.disabled) hacer(); }
    });
    pop.addEventListener('pointerdown', (e) => e.stopPropagation());
    pop.querySelector('[data-cancelar]').addEventListener('click', cerrar);
    crear.addEventListener('click', hacer);
    if (!reduceMotion()) pop.animate([{ opacity: 0, translate: '-50% -8px' }, { opacity: 1, translate: '-50% 0' }], { duration: 200, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    ta.focus();
  }

  /* ---------- Menú contextual (clic derecho, tecla Menú o Mayús + F10) ----------
     Lo que se puede hacer con lo que hay debajo: colores, forma, letra, orden, lo propio de cada ficha, tarjeta o
     conector, y en un hueco vacío, añadir algo justo ahí. Cada fila es una acción; las filas con varios botones son
     grupos (forma, letra, orden, alinear…). Flechas para moverse, Esc cierra. */
  let ctx = null;
  function cerrarCtx(foco = true) {
    if (!ctx) return;
    const { el: m, limpiar } = ctx;
    ctx = null;
    limpiar();
    if (!reduceMotion() && m.animate) m.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(0.97)' }], { duration: 110, easing: 'ease-in' }).finished.then(() => m.remove(), () => m.remove());
    else m.remove();
    if (foco) svg.focus({ preventScroll: true });
  }
  function ctxSecciones(punto) {
    const nodes = selectedNodes(), edges = selectedEdges(), strokes = S.doc.strokes.filter((x) => S.sel.has(x.id));
    const formas = nodes.filter((n) => !deRuta(n)), uno = S.sel.size === 1 ? item([...S.sel][0]) : null;
    const n1 = uno && node(uno.id) ? uno : null, e1 = uno && edge(uno.id) ? uno : null;
    const locked = S.sel.size && [...nodes, ...edges, ...strokes].every((x) => x.locked);
    const F = (label, ic, run, { keys = '', danger = false, disabled = false, pressed = null } = {}) => ({ label, ic, run, keys, danger, disabled, pressed });
    const G = (label, botones) => ({ grupo: label, botones });  // botones: [titulo, icono o texto, run, pulsado]
    const secs = [];
    if (!S.sel.size) {  // hueco vacío
      const aqui = (k) => () => insertShape(k, punto, true);
      secs.push([
        ...(S.clipboard ? [F('Pegar aquí', 'clipboard-list', () => { paste(); const b = contentBounds(S.sel); if (b) { record(); const dx = punto.x - (b.x + b.w / 2), dy = punto.y - (b.y + b.h / 2); selectedNodes().forEach((n) => { n.x += dx; n.y += dy; }); changed(); } }, { keys: 'Ctrl V' })] : []),
        G('Añadir aquí', [['Caja', 'square', aqui('rect')], ['Texto', 'type', aqui('text')], ['Nota adhesiva', 'sticky-note', aqui('sticky')], ['Lista con casillas', 'list-checks', aqui('lista')], ['Progreso', 'chart-column', aqui('progreso')], ['Concepto', 'waypoints', aqui('concepto')]]),
        F('Esquema escrito…', 'wand-sparkles', () => abrirEsquema(punto), { keys: 'W' }),
      ]);
      secs.push([
        F('Seleccionar todo', 'scan', () => setSelection(new Set([...S.doc.nodes, ...S.doc.edges, ...S.doc.strokes].map((x) => x.id))), { keys: 'Ctrl A', disabled: !S.doc.nodes.length && !S.doc.edges.length && !S.doc.strokes.length }),
        F('Ajustar a la pantalla', 'scan-search', () => fit(), { keys: '⇧ 1' }),
        F('Cuadrícula', 'grid-3x3', toggleSnap, { keys: 'G', pressed: S.snap }),
        F('Minimapa', 'map', alternarMinimapa, { keys: 'M', pressed: S.minimap }),
        F('Formas y plantillas', 'shapes', () => togglePanel('formas'), { keys: 'B', pressed: panelAbierto('formas') }),
        F('Elementos del panel', 'panel-bottom', () => togglePanel('elementos'), { keys: 'I', pressed: panelAbierto('elementos') }),
      ]);
      return secs;
    }
    // Lo propio de lo que hay debajo
    const propio = [];
    if (n1 && n1.kind === 'lista') {
      const fs = filasLista(n1), todas = fs.length && fs.every((f) => f.hecha);
      propio.push(F('Añadir una fila', 'plus', () => editarFila(n1.id, fs.length, true)));
      if (fs.length) propio.push(F(todas ? 'Desmarcar todas' : 'Marcar todas', 'check-check', () => { record(); fs.forEach((f) => { f.hecha = !todas; }); changed(); }));
      if (fs.some((f) => f.hecha)) propio.push(F('Quitar las hechas', 'eraser', () => { record(); n1.filas = fs.filter((f) => !f.hecha); ajustarFicha(n1); changed(); }));
    }
    if (n1 && n1.kind === 'progreso') {
      const auto = progresoAuto(n1);
      propio.push(G('Indicador', [['Barra', 'chart-column', () => setProp('indicador', 'barra'), n1.indicador !== 'anillo'], ['Anillo', 'circle-dot', () => setProp('indicador', 'anillo'), n1.indicador === 'anillo']]));
      if (!auto) propio.push(F('Cambiar la cifra', 'pencil', () => editarCifra(n1.id)), F('Volver a cero', 'rotate-ccw', () => { record(); n1.hecho = 0; changed(); }, { disabled: !n1.hecho }));
    }
    if (n1 && (n1.kind === 'lista' || n1.kind === 'progreso')) propio.push(F('Cambiar el título', 'type', () => editarTituloFicha(n1.id)));
    if (n1 && n1.kind === 'inbox') {
      const it = inboxItem(n1);
      if (it) {
        propio.push(F(it.done ? 'Reabrir' : 'Marcar como hecha', it.done ? 'rotate-ccw' : 'circle-check', () => toggleInboxDone(n1.id)));
        propio.push(F('Abrir en Tareas', 'external-link', () => { location.href = `/tareas?item=${it.id}`; }));
      }
    }
    if (n1 && esEnlace(n1)) propio.push(F('Abrir', 'external-link', () => abrirEnlace(n1)));
    if (n1 && deRuta(n1)) {
      const paso = n1.kind === 'video' && n1.video?.startsWith('~');
      propio.push(F(paso ? 'Abrir o renombrar el paso' : n1.kind === 'video' ? 'Ver en YouTube' : n1.kind === 'rama' ? 'Renombrar la rama' : 'Revisar la hoja de ruta', paso ? 'list-checks' : n1.kind === 'video' ? 'youtube' : 'route', () => RutaLienzo.abrir(n1, revisarRuta)));
      if (n1.kind !== 'ruta') propio.push(F('Revisar la hoja de ruta…', 'route', revisarRuta));
      propio.push(F('Dependencias siempre a la vista', 'spline', alternarDeps, { pressed: depsTodas() }));
    }
    if (n1 && !esFicha(n1) && !deRuta(n1) && !esEnlace(n1)) propio.push(F(n1.kind === 'inbox' ? 'Cambiar el texto' : 'Escribir', 'pencil', () => startEdit(n1.id), { keys: 'Intro' }));
    if (e1) {
      propio.push(F('Etiqueta', 'pencil', () => editLabel(e1.id), { keys: 'Intro' }));
      propio.push(G('Enrutado', ROUTES.map(([v, t, ic]) => [t, ic, () => setProp('route', v), eRoute(e1) === v])));
      propio.push(G('Tipo', DASHES.map(([v, t]) => [t, `dash:${v}`, () => setProp('dash', v), eDash(e1) === v])));
      propio.push(F('Invertir sentido', 'arrow-left-right', () => setProp('reverse')));
    }
    if (propio.length) secs.push(propio);
    // Estilo
    const estilo = [];
    if (formas.length || edges.length || strokes.length) estilo.push({ colores: true });
    const geos = formas.filter((n) => GEOMETRICAS.has(n.kind));
    if (geos.length && geos.length === formas.length) {
      const k = common(geos.map((n) => n.kind));
      estilo.push(G('Forma', [['Rectángulo', 'square', 'box'], ['Redondeado', 'square-dashed', 'rect'], ['Elipse', 'circle', 'ellipse'], ['Rombo', 'diamond', 'diamond'], ['Triángulo', 'triangle', 'triangle'], ['Hexágono', 'hexagon', 'hexagono']]
        .map(([t, ic, v]) => [t, ic, () => setProp('kind', v), k === v])));
    }
    if (formas.length) {
      const fs = common(formas.map((n) => Math.round(style(n, 'fontSize') * S.view.zoom)));
      estilo.push(G('Letra', QUICK_SIZES.map(([t, label, px]) => [label, `txt:${t}`, () => setProp('fontSize', r1(px / S.view.zoom)), fs === px])));
    }
    const sk = [...formas.filter(canSketch), ...edges];
    if (sk.length) estilo.push(F('Trazo a mano', 'signature', () => setProp('sketch', sk.every((x) => x.sketch) ? '0' : '1'), { pressed: sk.every((x) => x.sketch) }));
    estilo.push(F('Copiar estilo', 'paintbrush', copyStyle, { keys: 'Ctrl Alt C' }));
    if (S.style) estilo.push(F('Pegar estilo', 'replace', pasteStyle, { keys: 'Ctrl Alt V' }));
    secs.push(estilo);
    // Colocar
    const colocar = [];
    if (nodes.length) colocar.push(G('Orden', [['Al fondo', 'send-to-back', () => bringTo(false)], ['Bajar uno', 'chevrons-down', () => bringStep(false)], ['Subir uno', 'chevrons-up', () => bringStep(true)], ['Al frente', 'bring-to-front', () => bringTo(true)]]));
    if (nodes.length > 1) {
      colocar.push(G('Alinear', [['A la izquierda', 'arrow-left', () => align('left')], ['Al centro', 'columns-2', () => align('center')], ['A la derecha', 'arrow-right', () => align('right')], ['Arriba', 'arrow-up', () => align('top')], ['En medio', 'minus', () => align('middle')], ['Abajo', 'arrow-down', () => align('bottom')]]));
      colocar.push(F('Conectar en cadena', 'move-right', conectarEnCadena));
      colocar.push(F('Agrupar', 'group', group, { keys: 'Ctrl G' }));
    }
    if (nodes.some((n) => n.group)) colocar.push(F('Desagrupar', 'ungroup', ungroup, { keys: 'Ctrl ⇧ G' }));
    if (n1 && !esCaja(n1) && !deRuta(n1)) colocar.push(F('Forma conectada a la derecha', 'git-branch-plus', () => crearConectado(n1.id, 'hijo'), { keys: 'Tab' }));
    if (colocar.length) secs.push(colocar);
    // Siempre
    secs.push([
      F('Duplicar', 'copy-plus', duplicate, { keys: 'Ctrl D' }),
      F('Copiar', 'copy', copy, { keys: 'Ctrl C' }),
      F(locked ? 'Desbloquear' : 'Bloquear', locked ? 'lock-open' : 'lock', () => setProp('locked'), { keys: 'L' }),
      F('Todas las propiedades', 'sliders-horizontal', () => setPropsOpen(true)),
      F('Eliminar', 'trash-2', () => removeIds(new Set(S.sel)), { keys: 'Supr', danger: true }),
    ]);
    return secs;
  }
  function abrirCtx(cx, cy, punto) {
    cerrarCtx(false);
    const m = document.createElement('div');
    m.className = 'board-ctx';
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', S.sel.size ? 'Acciones de la selección' : 'Acciones del lienzo');
    const acciones = [];
    const boton = (run, extra) => { acciones.push(run); return `data-ctx="${acciones.length - 1}" ${extra}`; };
    const ico = (v) => (v.startsWith('dash:') ? dashIcon(v.slice(5)) : v.startsWith('txt:') ? `<span class="board-ctx-txt">${v.slice(4)}</span>` : icon(v, 'icon-sm'));
    const colorAhora = common([...selectedNodes().filter((n) => !deRuta(n)).map((n) => base(style(n, n.kind === 'text' ? 'color' : 'fill'))), ...selectedEdges().map((e) => e.color || LINE_DEFAULTS.color)]);
    m.innerHTML = ctxSecciones(punto).filter((sec) => sec.length).map((sec) => `<div class="board-ctx-sec" role="group">${sec.map((f) => {
      if (f.colores) return `<div class="board-ctx-colores" role="group" aria-label="Color">${QUICK_COLORS.map((c) => `<button type="button" role="menuitemradio" class="swatch" style="--c:${c}" aria-checked="${colorAhora === c}" aria-label="Color ${PALETTE.find(([, h]) => h === c)?.[0] || c}" title="${PALETTE.find(([, h]) => h === c)?.[0] || c}" ${boton(() => quickColor(c))}></button>`).join('')}</div>`;
      if (f.grupo) return `<div class="board-ctx-grupo" role="group" aria-label="${escapeHtml(f.grupo)}"><span class="board-ctx-glabel">${escapeHtml(f.grupo)}</span><span class="board-ctx-gbtns">${f.botones.map(([t, ic, run, on]) => `<button type="button" role="menuitem" class="tool-btn" title="${escapeHtml(t)}" aria-label="${escapeHtml(t)}"${on === undefined ? '' : ` aria-pressed="${!!on}"`} ${boton(run)}>${ico(ic)}</button>`).join('')}</span></div>`;
      return `<button type="button" role="${f.pressed === null ? 'menuitem' : 'menuitemcheckbox'}" class="board-ctx-item${f.danger ? ' is-danger' : ''}"${f.pressed === null ? '' : ` aria-checked="${!!f.pressed}"`} ${f.disabled ? 'disabled' : ''} ${boton(f.run)}>${icon(f.ic, 'icon-sm')}<span>${escapeHtml(f.label)}</span>${f.pressed ? `<span class="board-ctx-ok">${icon('check', 'icon-sm')}</span>` : ''}${f.keys ? `<kbd>${escapeHtml(f.keys)}</kbd>` : ''}</button>`;
    }).join('')}</div>`).join('');
    if (quick) { quick.hidden = true; quick._key = ''; }
    (isFull() ? $('#boardArea') : document.body).appendChild(m);
    const w = m.offsetWidth, h = m.offsetHeight;
    const x = Math.max(8, Math.min(cx, innerWidth - w - 8)), y = Math.max(8, cy + h > innerHeight - 8 ? cy - h : cy);
    m.style.left = `${Math.round(x)}px`;
    m.style.top = `${Math.round(Math.max(8, Math.min(y, innerHeight - h - 8)))}px`;
    m.style.transformOrigin = `${cx - x}px ${cy - y}px`;
    if (!reduceMotion()) m.animate([{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    const focos = () => [...m.querySelectorAll('button:not(:disabled)')];
    m.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ctx]');
      if (!b || b.disabled) return;
      const run = acciones[Number(b.dataset.ctx)];
      cerrarCtx(true);
      run?.();
    });
    m.addEventListener('pointerdown', (e) => e.stopPropagation());
    m.addEventListener('contextmenu', (e) => e.preventDefault());
    const onKey = (e) => {
      const fs = focos(), i = fs.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrarCtx(true); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); fs[(i + 1) % fs.length]?.focus(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); fs[(i - 1 + fs.length) % fs.length]?.focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); e.stopPropagation(); fs[e.key === 'Home' ? 0 : fs.length - 1]?.focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); cerrarCtx(true); }
      else e.stopPropagation();  // las letras no llegan a los atajos del tablero
    };
    const fuera = (e) => { if (!m.contains(e.target)) cerrarCtx(false); };
    const rueda = () => cerrarCtx(false);
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => document.addEventListener('pointerdown', fuera, true));
    wrap.addEventListener('wheel', rueda, { passive: true });
    window.addEventListener('resize', rueda);
    ctx = { el: m, limpiar: () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', fuera, true); wrap.removeEventListener('wheel', rueda); window.removeEventListener('resize', rueda); } };
    (m.querySelector('.board-ctx-item:not(:disabled)') || focos()[0])?.focus({ preventScroll: true });
  }
  // Mismo color que la barra corta: relleno suave en las formas, color en textos, conectores y trazos
  function quickColor(c) {
    const nodes = selectedNodes().filter((n) => !deRuta(n));
    record();
    nodes.forEach((n) => { if (n.kind === 'text') n.color = c; else { n.fill = n.kind === 'sticky' || n.kind === 'inbox' ? c : c + '33'; n.stroke = c; } });
    S.doc.edges.forEach((x) => { if (S.sel.has(x.id)) x.color = c; });
    S.doc.strokes.forEach((x) => { if (S.sel.has(x.id)) x.color = c; });
    changed();
  }

  /* ---------- Panel de propiedades (contextual) ---------- */
  function common(values) { const s = new Set(values); return s.size === 1 ? [...s][0] : undefined; }
  function renderProps() {
    if (!props) return;
    const nodes = selectedNodes(), edges = selectedEdges(), strokes = S.doc.strokes.filter((s) => S.sel.has(s.id));
    const mode = S.propsMode, open = mode === 'sheet' ? S.sheetOpen : S.propsOpen;
    const some = S.sel.size > 0 && !S.editing;
    const show = open && (mode === 'docked' || some); // acoplado se ve siempre; flotante y hoja, solo con selección
    $('#btnProps')?.setAttribute('aria-pressed', String(open));
    renderQuick(some && !show);
    if (!show) { props.hidden = true; props._key = ''; return; }
    const key = some ? JSON.stringify([nodes, edges, strokes, !!S.style]) : 'vacío' + JSON.stringify(S.lineDefaults) + S.editing;
    props.hidden = false;
    if (key === props._key) return;
    props._key = key;
    const focusKey = props.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    props.innerHTML = some ? propsHtml(nodes, edges, strokes) : emptyPropsHtml();
    if (focusKey) props.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus();
    placeProps();
  }
  /* ---------- Barra corta (tanda 6): lo de cada día junto a la selección ----------
     Color (relleno de las formas, color de las líneas), tamaño de letra S/M/L, trazo a mano, pincel (copiar estilo y
     pintar con clic) y «Más» para el panel completo. Va encima de lo seleccionado, o debajo si no cabe */
  const QUICK_COLORS = ['#89b4fa', '#94e2d5', '#a6e3a1', '#f9e2af', '#fab387', '#f38ba8', '#cba6f7', '#cdd6f4'];
  const QUICK_SIZES = [['S', 'Letra pequeña', 13], ['M', 'Letra normal', 16], ['L', 'Letra grande', 24]];
  function renderQuick(on) {
    if (!quick) return;
    if (!on || S.gesture || S.editing) { quick.hidden = true; quick._key = ''; return; }
    const nodes = selectedNodes(), edges = selectedEdges(), strokes = S.doc.strokes.filter((x) => S.sel.has(x.id));
    const formas = nodes.filter((n) => !deRuta(n));
    if (!formas.length && !edges.length && !strokes.length) { quick.hidden = true; return; }
    const z = S.view.zoom;
    const colorAhora = common([...formas.map((n) => base(style(n, n.kind === 'text' ? 'color' : 'fill'))), ...edges.map((e) => e.color || LINE_DEFAULTS.color), ...strokes.map((x) => x.color || '#cdd6f4')]);
    const fs = formas.length ? common(formas.map((n) => Math.round(style(n, 'fontSize') * z))) : undefined;
    const sk = [...formas.filter(canSketch), ...edges];
    const skOn = sk.length && sk.every((x) => x.sketch);
    const key = JSON.stringify([colorAhora, fs, skOn, !!S.pincel, formas.length, sk.length]);
    if (key !== quick._key) {
      quick._key = key;
      quick.innerHTML = QUICK_COLORS.map((c) => `<button type="button" class="swatch quick-swatch" data-quick-color="${c}" style="--c:${c}" aria-pressed="${colorAhora === c}" aria-label="Color ${PALETTE.find(([, h]) => h === c)?.[0] || c}" title="${PALETTE.find(([, h]) => h === c)?.[0] || c}"></button>`).join('')
        + (formas.length ? `<span class="toolbar-sep" aria-hidden="true"></span>${QUICK_SIZES.map(([t, label, px]) => `<button type="button" class="tool-btn quick-size" data-quick-size="${px}" aria-pressed="${fs === px}" title="${label}" aria-label="${label}">${t}</button>`).join('')}` : '')
        + `<span class="toolbar-sep" aria-hidden="true"></span>`
        + (sk.length ? `<button type="button" class="tool-btn" data-quick="sketch" aria-pressed="${!!skOn}" title="Trazo a mano" aria-label="Trazo a mano">${icon('signature')}</button>` : '')
        + `<button type="button" class="tool-btn" data-quick="pincel" aria-pressed="${!!S.pincel}" title="Pincel: copia este estilo y pinta con clic lo que quieras (Esc termina)" aria-label="Pincel (copiar estilo)" aria-keyshortcuts="Control+Alt+C">${icon('paintbrush')}</button>`
        + `<button type="button" class="tool-btn" data-quick="mas" title="Todas las propiedades" aria-label="Todas las propiedades">${icon('sliders-horizontal')}</button>`;
    }
    quick.hidden = false;
    placeQuick();
  }
  function placeQuick() {
    if (!quick || quick.hidden) return;
    const b = contentBounds(S.sel);
    if (!b) { quick.hidden = true; return; }
    const r = svg.getBoundingClientRect(), br = body.getBoundingClientRect(), z = S.view.zoom;
    const ox = r.left - br.left, oy = r.top - br.top;
    const cx = ox + S.view.x + (b.x + b.w / 2) * z, top = oy + S.view.y + b.y * z, bottom = oy + S.view.y + (b.y + b.h) * z;
    const w = quick.offsetWidth, h = quick.offsetHeight;
    let y = top - h - 12;
    if (y < oy + 8) y = Math.min(bottom + 12, oy + r.height - h - 8);
    const x = Math.max(ox + 8, Math.min(cx - w / 2, ox + r.width - w - 8));
    quick.style.left = `${Math.round(x)}px`;
    quick.style.top = `${Math.round(y)}px`;
  }
  function wireQuick() {
    quick.addEventListener('pointerdown', (e) => e.stopPropagation());
    quick.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.quickColor) quickColor(b.dataset.quickColor);
      else if (b.dataset.quickSize) setProp('fontSize', r1(Number(b.dataset.quickSize) / S.view.zoom));
      else if (b.dataset.quick === 'sketch') setProp('sketch', b.getAttribute('aria-pressed') === 'true' ? '0' : '1');
      else if (b.dataset.quick === 'pincel') { if (S.pincel) pincel(false); else copyStyle(); }
      else if (b.dataset.quick === 'mas') setPropsOpen(true);
      svg.focus({ preventScroll: true });
    });
  }
  /* Pincel: tras copiar un estilo, cada clic en una forma, conector o trazo se lo pone; Esc o un clic en vacío lo deja */
  function pincel(on) {
    S.pincel = !!on;
    wrap?.classList.toggle('is-pincel', S.pincel);
    if (quick) quick._key = '';
    renderProps();
  }

  // Flotante, el panel nunca tapa lo seleccionado: si la selección queda debajo, pasa al otro lado
  function placeProps() {
    if (!props || props.hidden || S.propsMode !== 'float') return;
    const b = contentBounds(S.sel);
    if (!b) return;
    const r = svg.getBoundingClientRect(), z = S.view.zoom;
    const sel = { l: r.left + S.view.x + b.x * z, r: r.left + S.view.x + (b.x + b.w) * z };
    const w = props.offsetWidth + 24;
    const hitsRight = sel.r > r.right - w, hitsLeft = sel.l < r.left + w;
    const left = props.classList.contains('at-left');
    if (!left && hitsRight && !hitsLeft) props.classList.add('at-left');
    else if (left && hitsLeft && !hitsRight) props.classList.remove('at-left');
  }
  function emptyPropsHtml() {
    const d = S.lineDefaults;
    return `<header class="props-head"><h2>Propiedades</h2>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="close" aria-label="Cerrar el panel de propiedades" title="Cerrar">${icon('x', 'icon-sm')}</button></header>
      <p class="props-empty">${S.editing ? 'Termina de escribir (Esc) para cambiar el estilo.' : 'Selecciona una forma, un conector o un trazo para cambiar su estilo.'}</p>
      <section class="props-sec"><h3>Lo próximo que dibujes</h3>
        <div class="props-row"><span class="props-label">Trazo</span>${segRow('sketch', SKETCH, S.sketchNew ? '1' : '0', 'Trazo de lo nuevo')}</div></section>
      <section class="props-sec"><h3>Conectores nuevos</h3>${swatchRow('stroke', d.color, false)}
        <div class="props-row"><span class="props-label">Enrutado</span>${segRow('route', ROUTES, d.route, 'Enrutado')}</div>
        <div class="props-row"><span class="props-label">Tipo</span>${segRow('dash', DASHES, d.dash, 'Tipo de línea')}</div>
        <div class="props-grid">${headSelect('startHead', d.startHead, 'Inicio')}${headSelect('endHead', d.endHead, 'Fin')}</div></section>`;
  }
  function swatchRow(prop, current, allowNone) {
    const b = (hex, name, extra = '') => `<button type="button" class="swatch${extra}" data-prop="${prop}" data-value="${hex}" data-focus-key="${prop}:${hex}" style="--c:${hex}" aria-label="${name}" title="${name}" aria-pressed="${current === hex}"></button>`;
    return `<div class="swatches">${allowNone ? b('none', 'Sin color', ' swatch-none') : ''}${PALETTE.map(([name, hex]) => b(hex, name)).join('')}</div>`;
  }
  const dashIcon = (v) => `<svg class="dash-icon" viewBox="0 0 30 10" aria-hidden="true"><path d="M2 5 H28" stroke="currentColor" stroke-width="2" stroke-linecap="round" ${v === 'dashed' ? 'stroke-dasharray="6 4"' : v === 'dotted' ? 'stroke-dasharray="0 4.5"' : ''}/></svg>`;
  function segRow(prop, options, current, label) {
    const inner = (v, text, ic) => (prop === 'dash' ? dashIcon(v) + `<span class="sr-only">${text}</span>` : ic ? icon(ic, 'icon-sm') + `<span class="sr-only">${text}</span>` : text);
    return `<div class="segmented props-seg" role="group" aria-label="${label}">${options.map(([v, text, ic]) =>
      `<button type="button" data-prop="${prop}" data-value="${v}" data-focus-key="${prop}:${v}" aria-pressed="${String(current) === String(v)}" title="${text}">${inner(v, text, ic)}</button>`).join('')}</div>`;
  }
  function headSelect(prop, current, label) {
    return `<label class="props-field"><span>${label}</span><select class="select input-sm" data-prop="${prop}" data-focus-key="${prop}">${current === undefined ? '<option value="" selected>Varias</option>' : ''}${HEADS.map(([v, t]) => `<option value="${v}"${current === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  }
  function propsHtml(nodes, edges, strokes) {
    const count = nodes.length + edges.length + strokes.length;
    const lines = [...edges, ...strokes];
    let h = `<header class="props-head"><h2>${count === 1 ? (nodes.length ? 'Forma' : edges.length ? 'Conector' : 'Trazo') : count + ' elementos'}</h2>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="close" aria-label="Cerrar el panel de propiedades" title="Cerrar">${icon('x', 'icon-sm')}</button></header>`;
    const sk = nodes.filter(canSketch);
    if (nodes.length) {
      const filled = sk.filter((n) => style(n, 'fill') !== 'none');
      h += `<section class="props-sec"><h3>Relleno</h3>${swatchRow('fill', common(nodes.map((n) => base(style(n, 'fill')))), true)}
        ${filled.length ? `<div class="props-row"><span class="props-label">Estilo</span>${segRow('fillStyle', FILLS, common(filled.map((n) => n.fillStyle || 'solid')), 'Estilo del relleno')}</div>` : ''}</section>`;
    }
    const strokeVals = [...nodes.map((n) => base(style(n, 'stroke'))), ...edges.map((e) => e.color || LINE_DEFAULTS.color), ...strokes.map((s) => s.color || '#cdd6f4')];
    const widthVals = [...nodes.map((n) => style(n, 'strokeWidth')), ...edges.map((e) => e.width || 2), ...strokes.map((s) => s.width || 3)];
    const dashVals = [...nodes.map((n) => n.dash || 'solid'), ...edges.map(eDash)];
    h += `<section class="props-sec"><h3>${nodes.length && !lines.length ? 'Borde' : lines.length && !nodes.length ? 'Línea' : 'Borde y línea'}</h3>${swatchRow('stroke', common(strokeVals), nodes.length > 0 && !lines.length)}
      <div class="props-row"><span class="props-label">Grosor</span>${segRow('strokeWidth', WIDTHS.map((w) => [w, String(w)]), common(widthVals), 'Grosor')}</div>
      ${dashVals.length ? `<div class="props-row"><span class="props-label">Tipo</span>${segRow('dash', DASHES.map(([v, t]) => [v, t]), common(dashVals), 'Tipo de línea')}</div>` : ''}
      ${sk.length || edges.length ? `<div class="props-row"><span class="props-label">Trazo</span>${segRow('sketch', SKETCH, common([...sk, ...edges].map((x) => (x.sketch ? '1' : '0'))), 'Trazo')}</div>` : ''}</section>`;
    if (nodes.length && nodes.every((n) => n.kind === 'triangle')) h += `<section class="props-sec"><div class="props-row"><span class="props-label">Apunta</span>${segRow('dir', TRI_DIRS, common(nodes.map((n) => n.dir || 'n')), 'Hacia dónde apunta')}</div></section>`;
    if (nodes.length && nodes.every((n) => n.kind === 'text')) {
      const cur = common(nodes.map((n) => n.frame || 'none'));
      h += `<section class="props-sec"><h3>Marco</h3><div class="segmented props-seg props-frames" role="group" aria-label="Marco del texto">${FRAMES.map(([v, t]) =>
        `<button type="button" data-prop="frame" data-value="${v}" data-focus-key="frame:${v}" aria-pressed="${cur === v}" title="${t}">${v === 'none' ? icon('type', 'icon-sm') : shapeIcon(v)}<span class="sr-only">${t}</span></button>`).join('')}</div></section>`;
    }
    if (nodes.length) {
      const fs = common(nodes.map((n) => style(n, 'fontSize')));
      const fit = nodes.every((n) => n.fitText);
      h += `<section class="props-sec"><h3>Texto</h3>${swatchRow('color', common(nodes.map((n) => style(n, 'color'))), false)}
        <div class="props-row"><span class="props-label">Tamaño</span><div class="stepper">
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="font-dec" aria-label="Letra más pequeña" ${fit ? 'disabled' : ''}>${icon('minus', 'icon-sm')}</button>
          <input type="number" class="input input-sm tabular" min="4" max="400" step="1" data-prop="fontSize" data-focus-key="fontSize" aria-label="Tamaño de letra" value="${fs !== undefined ? Math.round(fs * 10) / 10 : ''}" placeholder="—" ${fit ? 'disabled' : ''}>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="font-inc" aria-label="Letra más grande" ${fit ? 'disabled' : ''}>${icon('plus', 'icon-sm')}</button></div></div>
        ${nodes.some(esFicha) ? '' : `<label class="props-check"><input type="checkbox" data-prop="fitText" data-focus-key="fitText" ${fit ? 'checked' : ''}> Ajustar texto a la caja</label>`}</section>`;
    }
    if (edges.length) {
      const one = edges.length === 1 ? edges[0] : null;
      h += `<section class="props-sec"><h3>Conector</h3>
        <div class="props-row"><span class="props-label">Enrutado</span>${segRow('route', ROUTES, common(edges.map(eRoute)), 'Enrutado')}</div>
        <div class="props-grid">${headSelect('startHead', common(edges.map((e) => eHead(e, 'start'))), 'Inicio')}${headSelect('endHead', common(edges.map((e) => eHead(e, 'end'))), 'Fin')}</div>
        ${one ? `<label class="props-field"><span>Etiqueta</span><input type="text" class="input input-sm" maxlength="200" data-prop="label" data-focus-key="label" value="${escapeHtml(one.label || '')}" placeholder="Doble clic en el conector"></label>` : ''}
        <button type="button" class="btn btn-sm" data-act="reverse">${icon('arrow-left-right', 'icon-sm')}Invertir sentido</button></section>`;
    }
    const locked = [...nodes, ...edges, ...strokes].every((x) => x.locked);
    h += `<section class="props-sec props-actions">
      <button type="button" class="btn btn-sm" data-act="lock" aria-pressed="${locked}" data-focus-key="lock">${icon(locked ? 'lock' : 'lock-open', 'icon-sm')}${locked ? 'Desbloquear' : 'Bloquear'}</button>
      <button type="button" class="btn btn-sm" data-act="copy-style">${icon('copy', 'icon-sm')}Copiar estilo</button>
      <button type="button" class="btn btn-sm" data-act="paste-style" ${S.style ? '' : 'disabled'}>${icon('replace', 'icon-sm')}Pegar estilo</button>
      ${nodes.length ? `<button type="button" class="btn btn-sm" data-act="front">${icon('bring-to-front', 'icon-sm')}Al frente</button>
      <button type="button" class="btn btn-sm" data-act="back">${icon('send-to-back', 'icon-sm')}Al fondo</button>` : ''}</section>`;
    return h;
  }
  function wireProps() {
    props.addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.prop) { setProp(b.dataset.prop, b.dataset.value); return; }
      const act = b.dataset.act;
      if (act === 'close') { setPropsOpen(false); svg.focus({ preventScroll: true }); }
      if (act === 'lock') setProp('locked');
      if (act === 'reverse') setProp('reverse');
      if (act === 'copy-style') { copyStyle(); props._key = ''; renderProps(); }
      if (act === 'paste-style') pasteStyle();
      if (act === 'front' || act === 'back') bringTo(act === 'front');
      if (act === 'font-dec' || act === 'font-inc') {
        const f = selectedNodes().map((n) => style(n, 'fontSize'));
        if (!f.length) return;
        const steps = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80, 96, 128];
        const cur = Math.max(...f), z = S.view.zoom, screen = cur * z;
        const next = act === 'font-inc' ? steps.find((s) => s > screen + 0.5) ?? screen * 1.25 : [...steps].reverse().find((s) => s < screen - 0.5) ?? screen / 1.25;
        setProp('fontSize', r1(next / z));
      }
    });
    props.addEventListener('change', (ev) => {
      const t = ev.target;
      if (!t.dataset.prop || (t.tagName === 'SELECT' && !t.value)) return;
      setProp(t.dataset.prop, t.type === 'checkbox' ? t.checked : t.value);
    });
    props.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); svg.focus({ preventScroll: true }); } });
  }
  // En hoja (tablero estrecho) el panel solo se abre a petición y no se recuerda
  function setPropsOpen(on) {
    if (S.propsMode === 'sheet') S.sheetOpen = on;
    else { S.propsOpen = on; recordarPanel('tablero.panel-propiedades', on); }
    renderProps();
  }
  const propsOpenNow = () => (S.propsMode === 'sheet' ? S.sheetOpen : S.propsOpen);

  /* ---------- Paleta («Plantilla» en el panel lateral) y plantillas ---------- */
  // De serie: el catálogo compartido con la galería (plantillas-catalogo.js, clave «c:…») y, aparte, las que se
  // construyen para una tarea (también como tablero de una tarea, desde su menú)
  const CATALOGO = window.PlantillasCatalogo?.tablero || [];
  const BUILTIN = [
    { name: 'Proyecto (versiones y estado)', build: () => buildItemDoc(null, 'proyecto') },
    { name: 'Plan de ejecución', build: () => buildItemDoc(null, 'plan') },
    { name: 'Estudio de un tema (de una tarea)', build: () => buildItemDoc(null, 'estudio') },
  ];
  function tpl(nodes, links, route) {
    const ns = nodes.map(([kind, x, y, w, h, text, color, extra]) => {
      const n = { id: uid('n'), kind, x, y, w, h, text, ...(extra || {}) };
      if (color) { n.stroke = color; n.fill = kind === 'sticky' ? color : color + '33'; }
      return n;
    });
    return { nodes: ns, strokes: [], edges: links.map(([a, b, label]) => ({ id: uid('e'), from: ns[a].id, to: ns[b].id, color: '#89b4fa', width: 2, endHead: 'arrow', ...(route ? { route } : {}), ...(label ? { label } : {}) })) };
  }
  let myTemplates = [];
  async function loadTemplates() {
    try { myTemplates = (await api('/api/board-templates', { quiet: true })).templates; } catch { myTemplates = []; }
    renderTemplateList();
  }
  /* «Mi día»: lo de hoy ya puesto. Agenda en orden de reloj (eventos y bloques de las rutinas, con su hora delante),
     las tareas de hoy y lo atrasado como tarjetas vivas (se marcan en el tablero) y sitio libre para escribir y dibujar */
  async function buildMiDia() {
    await Items.ready();
    const pad = (n) => String(n).padStart(2, '0');
    const d0 = new Date(), hoy = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`;
    let entries = [];
    try { entries = (await api(`/api/calendar/entries?start=${hoy}&end=${hoy}&contexto=todo`, { quiet: true })).entries; } catch { /* sin agenda: solo las tareas */ }
    const nodes = [], CARD = 64;
    const N = (kind, x, y, w, h, text, c, extra = {}) => {
      const n = { id: uid('n'), kind, x, y, w, h, text, ...(c ? { stroke: c, fill: kind === 'sticky' ? c : c + '33' } : {}), ...extra };
      if (kind === 'container') nodes.unshift(n); else nodes.push(n);
      return n;
    };
    const card = (it, x, y, w, extra = {}) => N('inbox', x, y, w, CARD, it.text, null, { inboxId: it.id, itemType: it.type, stroke: TYPE_COLORS[it.type] || TYPE_COLORS.tarea, ...extra });
    const titulo = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).format(d0);
    N('text', 0, 0, 760, 72, `Mi día · ${titulo}`, null, { fontSize: 28 });
    // Agenda: lo que tiene hora, en orden
    const agenda = entries.filter((e) => !e.all_day && e.start?.length > 10 && !e.done).sort((a, b) => a.start.localeCompare(b.start));
    const y0 = 90, top = y0 + 50;
    let y = top;
    agenda.forEach((e) => {
      N('text', 10, y + 18, 64, 28, e.start.slice(11, 16), null, { fontSize: 15, color: '#a6adc8' });
      const it = e.item_id && Items.get(e.item_id);
      if (it) card(it, 80, y, 290, it.parent_id ? { parentLabel: e.routine_title || Items.get(it.parent_id)?.text.split('\n')[0] } : {});
      else N('rect', 80, y, 290, CARD, e.title, e.kind === 'event' ? '#89b4fa' : '#cba6f7');
      y += CARD + 14;
    });
    if (!agenda.length) { N('text', 20, y, 340, 40, 'Nada con hora hoy', null, { fontSize: 15, color: '#a6adc8' }); y += 54; }
    // Tareas de hoy (sin hora) y lo atrasado
    const tareas = Items.state.items.filter((it) => !it.parent_id && !it.done && it.type !== 'rutina' && it.due_date && it.due_date <= hoy && !(it.due_date === hoy && it.due_time))
      .sort((a, b) => a.due_date.localeCompare(b.due_date));
    let yt = top;
    tareas.forEach((it) => { card(it, 410, yt, 280); yt += CARD + 14; });
    if (!tareas.length) { N('text', 420, yt, 260, 40, 'Ninguna tarea para hoy', null, { fontSize: 15, color: '#a6adc8' }); yt += 54; }
    const H = Math.max(y, yt, top + 420) - y0 + 20;
    N('container', 0, y0, 380, H, 'Agenda', '#89b4fa');
    N('container', 400, y0, 300, H, 'Tareas de hoy', '#94e2d5');
    N('container', 720, y0, 560, H, 'Escribir y dibujar', '#f9e2af');
    N('sticky', 740, top, 240, 120, 'Lo más importante hoy…', '#f9e2af');
    N('sticky', 1000, top, 260, 120, 'Notas sueltas…', '#cba6f7');
    return { nodes, strokes: [], edges: [] };
  }
  async function templatePayload(key) {
    if (key === 'midia') return buildMiDia();
    if (key.startsWith('c:')) { const t = CATALOGO.find((x) => x.key === key.slice(2)); return t && tpl(t.nodes, t.links, t.route); }
    if (key.startsWith('b')) return BUILTIN[+key.slice(1)]?.build();
    const t = myTemplates.find((x) => String(x.id) === key.slice(1));
    try { return t && JSON.parse(t.data); } catch { return null; }
  }
  async function insertTemplate(key, at = viewCenter()) {
    const payload = await templatePayload(key);
    if (!payload || !S.boardId) { if (!S.boardId) toast('Crea primero un tablero', { type: 'info' }); return; }
    payload.edges ||= []; payload.strokes ||= [];
    insertPayload(payload, at, { scale: 1 / S.view.zoom, inView: true });
    document.dispatchEvent(new CustomEvent('board:inserted'));
  }
  /* ---------- Rutinas en el tablero ---------- */
  // Una rutina de verdad como flujo: cabecera con su hora y duración y sus pasos como tarjetas
  // enlazadas (se marcan desde el tablero: marcar el último marca la rutina)
  async function insertRoutine() {
    if (!S.boardId) { toast('Crea primero un tablero', { type: 'info' }); return; }
    await Items.ready();
    const rutinas = Items.state.items.filter((i) => i.type === 'rutina' && !i.parent_id);
    if (!rutinas.length) { toast('Aún no tienes rutinas: crea una desde «Plantillas» en el grupo Rutinas', { type: 'info' }); return; }
    const picked = await uiPick({ title: 'Poner una rutina en el tablero', placeholder: 'Busca una rutina',
      load: () => rutinas.map((r) => ({ id: r.id, label: r.text.split('\n')[0], sub: `${r.repeat_text || 'Cada día'}${r.due_time ? ` · ${r.due_time}` : ''} · ${Items.children(r.id).length} pasos`, icon: 'repeat' })) });
    if (!picked) return;
    const r = Items.get(picked.id), steps = Items.children(r.id);
    const mins = steps.reduce((a, k) => a + (k.duration_min || 0), 0);
    const head = { id: uid('n'), kind: 'rect', x: 0, y: 0, w: 240, h: 64, stroke: TYPE_COLORS.rutina, fill: TYPE_COLORS.rutina + '33',
      text: `${r.text.split('\n')[0]}${r.due_time ? ` · ${r.due_time}` : ''}${mins ? ` · ${mins} min` : ''}` };
    const d = DEFAULTS.inbox;
    const nodes = [head, ...steps.map((k, i) => ({ id: uid('n'), kind: 'inbox', x: 10, y: 100 + i * (d.h + 30), w: d.w, h: d.h, text: k.text,
      inboxId: k.id, itemType: 'rutina', parentLabel: r.text.split('\n')[0], stroke: TYPE_COLORS.rutina }))];
    const edges = nodes.slice(1).map((n, i) => ({ id: uid('e'), from: nodes[i].id, to: n.id, color: '#cba6f7', width: 2, endHead: 'arrow' }));
    insertPayload({ nodes, strokes: [], edges }, viewCenter(), { scale: 1 / S.view.zoom, inView: true });
    document.dispatchEvent(new CustomEvent('board:inserted'));
  }
  /* ---------- Tablero de una tarea ---------- */
  // Una tarea o idea puede tener su propio tablero (boards.item_id): se crea desde una plantilla con la
  // tarea y sus pasos como tarjetas vivas (se marcan desde el tablero) y se abre desde su menú.
  const ITEM_TEMPLATES = [
    { key: 'proyecto', label: 'Proyecto', sub: 'Ideas, por hacer, en curso y hecho; versiones v0.1, v0.2… con cambios y errores', icon: 'git-branch' },
    { key: 'plan', label: 'Plan de ejecución', sub: 'Objetivo, pasos en orden, comprobación y decisiones', icon: 'workflow' },
    { key: 'estudio', label: 'Estudio de un tema', sub: 'Temario, conceptos clave, dudas, recursos y resumen', icon: 'graduation-cap' },
    { key: 'vacio', label: 'Solo la tarea y sus pasos', sub: 'En una columna, para empezar en limpio', icon: 'list-checks' },
  ];
  // it = la tarea (o null: la plantilla suelta, con pasos de ejemplo)
  function buildItemDoc(it, key) {
    const d = DEFAULTS.inbox, color = it ? TYPE_COLORS[it.type] || TYPE_COLORS.tarea : '#94e2d5';
    const title = it ? it.text.split('\n')[0] : { proyecto: 'Proyecto', plan: 'Objetivo', estudio: 'Tema' }[key] || 'Tarea';
    const steps = it ? Items.children(it.id) : [];
    const nodes = [], edges = [];
    const N = (kind, x, y, w, h, text, c, extra = {}) => {
      const n = { id: uid('n'), kind, x, y, w, h, text, ...(c ? { stroke: c, fill: kind === 'sticky' ? c : c + '33' } : {}), ...extra };
      if (kind === 'container') nodes.unshift(n); else nodes.push(n);
      return n;
    };
    const E = (a, b, label, route) => edges.push({ id: uid('e'), from: a.id, to: b.id, color: '#89b4fa', width: 2, endHead: 'arrow', ...(label ? { label } : {}), ...(route ? { route } : {}) });
    const head = it ? N('inbox', 0, 0, 300, d.h, it.text, null, { inboxId: it.id, itemType: it.type, stroke: color }) : N('rect', 0, 0, 300, 70, title, color);
    // los pasos: tarjetas vivas de la tarea, o rectángulos de ejemplo en la plantilla suelta
    const stepNode = (k, i, x, y) => (k ? N('inbox', x, y, d.w, d.h, k.text, null, { inboxId: k.id, itemType: k.type, parentLabel: title, stroke: color })
      : N('rect', x, y, d.w, 56, `Paso ${i + 1}`));
    const list = steps.length ? steps : [null, null, null];
    const stepH = (k) => (k ? d.h : 56);
    const column = (x, y0, gap = 24) => { let y = y0; return list.map((k, i) => { const n = stepNode(k, i, x, y); y += stepH(k) + gap; return n; }); };
    const colH = list.reduce((a, k) => a + stepH(k) + 16, 0) + 70;

    if (key === 'proyecto') {
      const H = Math.max(320, colH), y = 140;
      const cols = [['Ideas', '#fab387'], ['Por hacer', '#89b4fa'], ['En curso', '#f9e2af'], ['Hecho', '#a6e3a1']];
      cols.forEach(([t, c], i) => N('container', i * 260, y, 240, H, t, c));
      let yTodo = y + 50, yDone = y + 50;
      list.forEach((k, i) => {
        if (k?.done) { stepNode(k, i, 3 * 260 + 10, yDone); yDone += stepH(k) + 16; }
        else { stepNode(k, i, 260 + 10, yTodo); yTodo += stepH(k) + 16; }
      });
      N('sticky', 10, y + 50, 220, 120, 'Ideas sueltas…', '#fab387');
      const yv = y + H + 70;
      N('text', 0, yv - 62, 300, 52, 'Versiones', null, { fontSize: 20 });
      const vs = [['v0.1 · lo mínimo que funciona', '#89b4fa'], ['v0.2 · mejoras', '#89b4fa'], ['v1.0 · estable', '#a6e3a1']]
        .map(([t, c], i) => N('rect', i * 260, yv, 220, 70, t, c));
      vs.slice(1).forEach((v, i) => E(vs[i], v));
      N('sticky', 0, yv + 110, 380, 170, 'Cambios\n· ', '#f9e2af');
      N('sticky', 410, yv + 110, 380, 170, 'Errores conocidos\n· ', '#f38ba8');
    } else if (key === 'plan') {
      const ns = column(40, 130);
      E(head, ns[0]); ns.slice(1).forEach((n, i) => E(ns[i], n));
      const last = ns[ns.length - 1], yq = last.y + last.h + 50;
      const q = N('diamond', 40, yq, 220, 110, '¿Funciona?', '#f9e2af');
      const ok = N('ellipse', 60, yq + 170, 180, 64, 'Hecho', '#a6e3a1');
      const fix = N('rect', 330, yq + 20, 200, 70, 'Ajustar y repetir', '#f38ba8');
      E(last, q); E(q, ok, 'Sí'); E(q, fix, 'No'); E(fix, ns[0], 'repetir', 'orthogonal');
      N('container', 600, 0, 300, 300, 'Decisiones', '#cba6f7');
      N('sticky', 620, 50, 260, 120, 'Qué decidí y por qué…', '#cba6f7');
      N('container', 600, 330, 300, 240, 'Riesgos y dudas', '#f38ba8');
    } else if (key === 'estudio') {
      const H = Math.max(300, colH), y = 140;
      N('container', 0, y, 240, H, 'Temario', '#89b4fa');
      column(10, y + 50, 16);
      [['Conceptos clave', '#94e2d5', 'Definiciones, fórmulas…'], ['Dudas', '#f38ba8', '¿…?'], ['Recursos', '#cba6f7', 'Apuntes, libros, vídeos, enlaces']]
        .forEach(([t, c, hint], i) => { const x = (i + 1) * 260; N('container', x, y, 240, H, t, c); N('sticky', x + 10, y + 50, 220, 130, hint, c); });
      N('sticky', 0, y + H + 40, 1000, 160, 'Resumen en mis palabras…', '#f9e2af');
    } else {
      const ns = column(20, 130);
      E(head, ns[0]); ns.slice(1).forEach((n, i) => E(ns[i], n));
    }
    return { nodes, strokes: [], edges };
  }
  async function openForItem(id) {
    await Items.ready();
    const it = Items.get(id);
    if (!it) { toast('Esa tarea ya no existe', { type: 'info' }); return; }
    const own = S.boards.find((b) => b.item_id === id);
    if (own) { await switchBoard(own.id); document.dispatchEvent(new CustomEvent('board:inserted')); return; }
    const title = it.text.split('\n')[0];
    const picked = await uiPick({ title: `Tablero de «${title.slice(0, 60)}»`, placeholder: 'Elige cómo empezar', confirmLabel: 'Crear el tablero',
      load: () => ITEM_TEMPLATES.map((t) => ({ id: t.key, label: t.label, sub: t.sub, icon: t.icon })) });
    if (!picked) return;
    let r;
    try {
      r = await api('/api/boards', { method: 'POST', body: { name: title.slice(0, 200), item_id: id, data: JSON.stringify({ format: 2, ...buildItemDoc(it, picked.id) }) } });
    } catch { return; }
    if (!S.boards.some((b) => b.id === r.id)) S.boards.unshift({ id: r.id, name: title, item_id: id });
    try { localStorage.removeItem('board-view:' + r.id); } catch {}
    await switchBoard(r.id);
    document.dispatchEvent(new CustomEvent('board:inserted'));  // en móvil, la hoja se aparta para verlo
    toast(`Tablero de «${title.slice(0, 40)}» creado`);
  }
  // Lo seleccionado (de arriba abajo) pasa a ser una rutina con esos pasos («Ducha · 10 min» → 10 min)
  async function routineFromSelection() {
    const sel = S.doc.nodes.filter((n) => S.sel.has(n.id) && n.kind !== 'container' && (inboxItem(n)?.text || n.text || '').trim())
      .sort((a, b) => (a.y - b.y) || (a.x - b.x));
    // las elipses son el inicio y el fin del flujo: no son pasos, pero la hora del inicio es la de la rutina
    const marks = sel.filter((n) => n.kind === 'ellipse'), ns = sel.filter((n) => n.kind !== 'ellipse');
    const time = marks.map((n) => (n.text || '').match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)).find(Boolean);
    if (!ns.length) { toast('Selecciona en el tablero las formas que serán los pasos (de arriba abajo)', { type: 'info' }); return; }
    const texts = ns.map((n) => (inboxItem(n)?.text || n.text).split('\n')[0].trim().replace(/\s*·\s*(\d+\s*(min|h))\s*$/i, ' $1'));
    const due = time ? `${time[1].padStart(2, '0')}:${time[2]}` : '';
    const name = (await uiPrompt('Crear una rutina con la selección', { label: 'Nombre de la rutina', value: 'Mi rutina', confirmLabel: 'Crear',
      message: `${texts.length} paso${texts.length === 1 ? '' : 's'}: ${texts.slice(0, 4).join(' · ')}${texts.length > 4 ? '…' : ''}${due ? `, empieza a las ${due}` : ''}. Se repite cada día; cámbialo luego en Tareas.` }))?.trim();
    if (!name) return;
    try {
      const { id } = await api('/api/items', { method: 'POST', body: { text: name, type: 'rutina', ...(due ? { due_time: due } : {}) } });
      for (const t of texts) await api('/api/items', { method: 'POST', body: { text: t, parent_id: id }, quiet: true });
    } catch { return; }
    await Items.load();
    toast(`Rutina «${name}» creada con ${texts.length} pasos`);
  }

  function shapeIcon(kind) {
    const a = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"';
    const body = {
      box: `<rect x="5" y="6" width="30" height="18" ${a}/>`,
      rect: `<rect x="5" y="6" width="30" height="18" rx="5" ${a}/>`,
      ellipse: `<ellipse cx="20" cy="15" rx="15" ry="9.5" ${a}/>`,
      diamond: `<path d="M20 3 L35 15 L20 27 L5 15 Z" ${a}/>`,
      triangle: `<path d="M20 4 L35 26 H5 Z" ${a}/>`,
      lista: `<path d="M5 9 l3 3 5 -6 M17 9 H35 M17 21 H35" ${a}/><rect x="5" y="17" width="8" height="8" rx="2" ${a}/>`,
      progreso: `<circle cx="20" cy="15" r="10" opacity=".3" ${a}/><path d="M20 5 a10 10 0 1 1 -10 10" ${a}/>`,
      concepto: `<rect x="5" y="5" width="30" height="20" rx="6" ${a}/><path d="M11 12 H29 M13 18 H27" ${a}/>`,
      hexagono: `<path d="M4 15 L12 4 H28 L36 15 L28 26 H12 Z" ${a}/>`,
      sticky: `<path d="M8 5 H32 V19 L26 25 H8 Z M26 25 V19 H32" ${a}/>`,
      text: `<text x="20" y="21" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor">Aa</text>`,
      container: `<rect x="4" y="4" width="32" height="22" rx="3" ${a}/><path d="M4 10 H36" ${a}/>`,
      line: `<path d="M6 24 L34 6" ${a}/>`,
      arrow: `<path d="M6 24 L33 7 M25 6.5 L33 7 L30 14.5" ${a}/>`,
    }[kind];
    return `<svg class="shape-icon" viewBox="0 0 40 30" aria-hidden="true">${body}</svg>`;
  }
  const tileA11y = 'role="button" tabindex="0" aria-roledescription="forma" aria-description="Intro para añadirla en el centro del tablero; arrástrala para colocarla donde quieras"';
  function renderPalette() {
    const pal = $('#shapePalette');
    if (!pal) return;
    pal.innerHTML = SHAPES.map(([k, label]) => `<div class="shape-tile" data-shape="${k}" ${tileA11y} aria-label="${label}" title="${label}: clic para añadir, arrastra para colocar">${shapeIcon(k)}<span>${label}</span></div>`).join('');
    Sortable.create(pal, { group: 'board-palette', items: '.shape-tile', keyboard: false, label: 'Formas', accepts: () => 'Suelta la forma en el tablero', onDrop() {} });
    $('#templateSave')?.addEventListener('click', saveTemplate);
    $('#routineToBoard')?.addEventListener('click', insertRoutine);
    $('#routineFromSel')?.addEventListener('click', routineFromSelection);
    for (const list of [pal]) {  // las plantillas: la galería atiende su clic y su teclado (plantillas.js)
      if (!list) continue;
      list.addEventListener('click', (ev) => {
        const del = ev.target.closest('[data-del-template]');
        if (del) { ev.stopPropagation(); deleteTemplate(+del.dataset.delTemplate); return; }
        activateTile(ev.target.closest('.shape-tile, .tpl-tile'));
      });
      list.addEventListener('keydown', (ev) => {
        if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('.shape-tile, .tpl-tile')) { ev.preventDefault(); activateTile(ev.target); }
      });
    }
  }
  function activateTile(t) {
    if (!t) return;
    if (t.dataset.shape) insertShape(t.dataset.shape);
    else if (t.dataset.template) insertTemplate(t.dataset.template);
  }
  // La pestaña «Plantilla» del panel lateral enseña la galería común (plantillas.js) en su pestaña Tablero: clic para
  // ponerla en el centro, o arrastrarla al sitio (las tarjetas son .tpl-tile con data-template, como las formas)
  function renderTemplateList() {
    const list = $('#templateList');
    if (!list || !window.Plantillas) return;
    if (!list.dataset.mounted) {
      list.dataset.mounted = '1';
      Plantillas.mount(list, { tab: 'tablero', embedded: true, onTablero: (key) => insertTemplate(key) });
    } else Plantillas.refresh(list);
  }
  function openTemplates(anchor) {
    const items = [{ label: 'Galería de plantillas…', icon: 'layout-template', onClick: () => window.Plantillas?.open({ tab: 'tablero' }) }, { separator: true },
      { label: 'Mi día (con lo de hoy)', icon: 'sun', onClick: () => insertTemplate('midia') },
      ...CATALOGO.map((t) => ({ label: t.name, icon: 'layout-grid', onClick: () => insertTemplate('c:' + t.key) })),
      ...BUILTIN.map((t, i) => ({ label: t.name, icon: 'layout-grid', onClick: () => insertTemplate('b' + i) }))];
    if (myTemplates.length) items.push({ separator: true }, ...myTemplates.map((t) => ({ label: t.name, icon: 'bookmark', onClick: () => insertTemplate('u' + t.id) })));
    items.push({ separator: true }, { label: 'Poner una rutina en el tablero…', icon: 'repeat', onClick: insertRoutine },
      { label: 'Crear una rutina con la selección…', icon: 'list-checks', onClick: routineFromSelection },
      { separator: true }, { label: 'Guardar la selección como plantilla', icon: 'save', onClick: saveTemplate },
      { label: 'Guardar el tablero entero como plantilla', icon: 'save', onClick: () => saveTemplate(true) });
    openMenu(anchor, items, { align: 'start' });
  }
  async function saveTemplate(entero = false) {
    entero = entero === true;
    if (!entero && !S.sel.size) { toast('Selecciona primero lo que quieres guardar (o guarda el tablero entero desde el menú de plantillas)', { type: 'info' }); return; }
    if (entero && !S.doc.nodes.length) { toast('El tablero está vacío', { type: 'info' }); return; }
    const board = S.boards.find((x) => x.id === S.boardId);
    const name = (await uiPrompt(entero ? 'Guardar el tablero como plantilla' : 'Guardar como plantilla', { label: 'Nombre', value: entero ? board?.name || '' : '', confirmLabel: 'Guardar' }))?.trim();
    if (!name) return;
    const payload = entero ? clone({ nodes: S.doc.nodes, strokes: S.doc.strokes, edges: S.doc.edges }) : selectionPayload();
    await api('/api/board-templates', { method: 'POST', body: { name, data: JSON.stringify(payload) } });
    toast('Plantilla guardada en «Mis plantillas»');
    loadTemplates();
  }
  async function deleteTemplate(id) {
    const t = myTemplates.find((x) => x.id === id);
    if (!t || !(await uiConfirm(`¿Borrar la plantilla «${t.name}»?`, 'Lo que ya insertaste en los tableros no cambia.', { confirmLabel: 'Borrar', danger: true }))) return;
    const res = await api(`/api/board-templates/${id}`, { method: 'DELETE' });
    undoToast('Plantilla en la papelera', res, loadTemplates);
    loadTemplates();
  }

  /* ---------- Exportar (PNG, SVG, JSON) e importar JSON ---------- */
  function exportSvg() {
    const b0 = contentBounds();
    if (!b0) return null;
    let x1 = b0.x, y1 = b0.y, x2 = b0.x + b0.w, y2 = b0.y + b0.h;
    S.doc.edges.forEach((e) => { edgeGeom(e).pts.forEach((p) => { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }); });
    const pad = 32;
    x1 -= pad; y1 -= pad; x2 += pad; y2 += pad;
    const bg = getComputedStyle(wrap).backgroundColor;
    const out = document.createElementNS(NS, 'svg');
    attrs(out, { xmlns: NS, viewBox: `${x1} ${y1} ${x2 - x1} ${y2 - y1}`, width: Math.round(x2 - x1), height: Math.round(y2 - y1), 'font-family': getComputedStyle(document.body).fontFamily });
    const fondo = el('rect', { x: x1, y: y1, width: x2 - x1, height: y2 - y1, fill: bg }, out);
    const d = el('defs', {}, out);
    defs.querySelectorAll('marker, pattern.hatch').forEach((m) => d.appendChild(m.cloneNode(true)));
    const prevSel = S.sel, prevEdit = S.editing;
    S.sel = new Set(); S.editing = null;
    renderAll(); // sin resaltado de selección
    for (const layer of [layers.strokes, layers.edges, layers.nodes]) {
      const c = layer.cloneNode(true);
      const origs = [...layer.querySelectorAll('*')], copies = [...c.querySelectorAll('*')];
      copies.forEach((n, i) => {
        const o = origs[i], cls = n.getAttribute('class') || '';
        if (/edge-hit|stroke-hit|node-check-hit/.test(cls)) { n.remove(); return; }
        if (/node-parent|edge-label-bg/.test(cls)) { const cs = getComputedStyle(o); n.setAttribute('fill', cs.fill); if (cls.includes('node-parent')) n.setAttribute('font-style', cs.fontStyle); }
        if (n.tagName === 'foreignObject') { const m = node(o.closest('[data-id]')?.dataset.id); n.replaceWith(m && deRuta(m) ? RutaLienzo.aSvg(m, el, wrapLines) : foToText(n, o.firstChild)); }
      });
      c.querySelectorAll('[data-fila]').forEach(fila => { fila.removeAttribute('tabindex'); fila.removeAttribute('data-fila'); });
      c.querySelectorAll('[data-id]').forEach((g) => { g.removeAttribute('data-id'); g.removeAttribute('class'); });
      out.appendChild(c);
    }
    S.sel = prevSel; S.editing = prevEdit;
    renderAll();
    // Lienzo claro: lo exportado se ve igual que en pantalla (la misma inversión, como filtro SVG)
    if (canvasLight()) {
      const f = el('filter', { id: 'lienzoClaro', 'color-interpolation-filters': 'sRGB' }, d);
      const ct = el('feComponentTransfer', {}, f);
      ['R', 'G', 'B'].forEach((c) => el('feFunc' + c, { type: 'table', tableValues: '0.93 0.07' }, ct));
      el('feColorMatrix', { type: 'hueRotate', values: '180' }, f);
      const g = el('g', { filter: 'url(#lienzoClaro)' });
      [...out.childNodes].filter((n) => n !== d && n !== fondo).forEach((n) => g.appendChild(n));
      // Las miniaturas se invierten antes (al revés que el grupo) para salir como son
      const inv = el('filter', { id: 'sinInvertir', 'color-interpolation-filters': 'sRGB' }, d);
      el('feColorMatrix', { type: 'hueRotate', values: '180' }, inv);
      const ic = el('feComponentTransfer', {}, inv);
      ['R', 'G', 'B'].forEach((c) => el('feFunc' + c, { type: 'linear', slope: '-1.163', intercept: '1.081' }, ic));
      g.querySelectorAll('image').forEach((i) => i.setAttribute('filter', 'url(#sinInvertir)'));
      out.appendChild(g);
    }
    return new XMLSerializer().serializeToString(out);
  }
  // El texto vive en foreignObject (HTML); al exportar pasa a <text> con sus líneas medidas,
  // así el SVG es autónomo y el PNG no queda «manchado» para el lienzo
  function foToText(fo, div) {
    const cs = getComputedStyle(div), fs = parseFloat(cs.fontSize), lh = fs * 1.3, weight = cs.fontWeight;
    const x = +fo.getAttribute('x'), y = +fo.getAttribute('y'), w = +fo.getAttribute('width'), h = +fo.getAttribute('height');
    const start = div.classList.contains('align-start') || div.classList.contains('align-title');
    const vcenter = !div.classList.contains('align-start');
    const lines = wrapLines((div.classList.contains('node-concepto') || div.classList.contains('node-enl') ? div.innerText : div.textContent) || '', w, fs, weight).slice(0, Math.max(1, Math.floor((h + 1) / lh)));
    const top = vcenter ? y + (h - lines.length * lh) / 2 : y;
    const t = el('text', { 'font-size': fs, 'font-weight': weight, fill: cs.color, 'text-anchor': start ? 'start' : 'middle',
      'text-decoration': cs.textDecorationLine !== 'none' ? cs.textDecorationLine : null, opacity: cs.opacity !== '1' ? cs.opacity : null });
    lines.forEach((l, i) => { el('tspan', { x: start ? x : x + w / 2, y: top + i * lh + (lh - fs) / 2 + fs * 0.82 }, t).textContent = l; });
    return t;
  }
  function fileName(ext) {
    const b = S.boards.find((x) => x.id === S.boardId);
    return ((b?.name || 'tablero').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'tablero') + '.' + ext;
  }
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function exportAs(kind) {
    if (kind === 'json') { download(new Blob([JSON.stringify(S.doc, null, 2)], { type: 'application/json' }), fileName('json')); return; }
    if (S.doc.nodes.some(deRuta)) await RutaLienzo.precargar(S.doc.nodes);
    const str = exportSvg();
    if (!str) { toast('El tablero está vacío', { type: 'info' }); return; }
    if (kind === 'svg') { download(new Blob([str], { type: 'image/svg+xml' }), fileName('svg')); return; }
    const url = URL.createObjectURL(new Blob([str], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const k = Math.min(2, 8000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      download(blob, fileName('png'));
    } catch { toast('No se pudo generar el PNG', { type: 'error' }); }
    finally { URL.revokeObjectURL(url); }
  }
  function importJson() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.hidden = true;
    document.body.appendChild(input);
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        const num = (v) => Number.isFinite(v);
        const payload = {
          nodes: (data.nodes || []).filter((n) => n && n.id && DEFAULTS[n.kind] && [n.x, n.y, n.w, n.h].every(num)),
          edges: (data.edges || []).filter((e) => e && e.id && (e.from || Array.isArray(e.p1)) && (e.to || Array.isArray(e.p2))),
          strokes: (data.strokes || []).filter((s) => s && s.id && Array.isArray(s.points)),
        };
        const total = payload.nodes.length + payload.edges.length + payload.strokes.length;
        if (!total) throw new Error('vacío');
        insertPayload(payload, viewCenter());
        toast(`Importados ${total} elementos (Ctrl+Z para deshacer)`);
        fit();
      } catch { toast('El archivo no es un tablero válido (JSON exportado desde aquí)', { type: 'error' }); }
    });
    input.click();
  }

  /* ---------- Herramientas y barra ---------- */
  let toolPill = null;
  function setTool(t) {
    S.tool = t;
    document.querySelectorAll('[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === t);
      b.setAttribute('aria-pressed', String(b.dataset.tool === t));
    });
    // La baldosa de la herramienta elegida se desliza hasta ella (también con los atajos de teclado)
    const bar = document.querySelector('.board-tools');
    if (bar && window.Mov) {
      if (!toolPill) { toolPill = Mov.glide(bar, { className: 'glide-pill tool-pill', axis: 'x' }); bar.classList.add('has-glide'); }
      toolPill.to(bar.querySelector(`[data-tool="${CSS.escape(t)}"]`));
    }
    wrap.dataset.tool = t;
    LapizPerfecto.herramienta(t);
    S.hover = null;
    renderOverlay();
  }
  function updateToolbarState() {
    const n = S.sel.size;
    document.querySelectorAll('[data-needs-selection]').forEach((b) => { b.disabled = !n; });
    $('#btnUndo').disabled = !S.past.length;
    $('#btnRedo').disabled = !S.future.length;
    $('#btnMinimap').setAttribute('aria-pressed', String(S.minimap));
  }

  function openArrangeMenu(anchor) {
    const sel = [...S.sel].map(item).filter(Boolean);
    const locked = sel.length && sel.every((x) => x.locked);
    openMenu(anchor, [
      { label: 'Alinear a la izquierda', icon: 'arrow-left', onClick: () => align('left') },
      { label: 'Centrar en horizontal', icon: 'columns-2', onClick: () => align('center') },
      { label: 'Alinear a la derecha', icon: 'arrow-right', onClick: () => align('right') },
      { label: 'Alinear arriba', icon: 'chevron-up', onClick: () => align('top') },
      { label: 'Centrar en vertical', icon: 'minus', onClick: () => align('middle') },
      { label: 'Alinear abajo', icon: 'chevron-down', onClick: () => align('bottom') },
      { separator: true },
      { label: 'Distribuir en horizontal', icon: 'arrow-up-down', onClick: () => distribute('h') },
      { label: 'Distribuir en vertical', icon: 'arrow-up-down', onClick: () => distribute('v') },
      { separator: true },
      { label: 'Agrupar (Ctrl+G)', icon: 'group', onClick: group },
      { label: 'Desagrupar (Ctrl+Shift+G)', icon: 'ungroup', onClick: ungroup },
      { label: 'Traer al frente', icon: 'bring-to-front', onClick: () => bringTo(true) },
      { label: 'Enviar al fondo', icon: 'send-to-back', onClick: () => bringTo(false) },
      sel.length && { separator: true },
      sel.length && { label: locked ? 'Desbloquear (L)' : 'Bloquear (L)', icon: locked ? 'lock-open' : 'lock', onClick: () => setProp('locked') },
    ].filter(Boolean), { align: 'start' });
  }

  /* ---------- Mantener la herramienta (Q) ---------- */
  function toggleLockTool() {
    S.lockTool = !S.lockTool;
    $('#btnLockTool')?.setAttribute('aria-pressed', String(S.lockTool));
    toast(S.lockTool ? 'La herramienta se mantiene después de dibujar (Q para soltarla)' : 'Después de dibujar se vuelve a Seleccionar', { type: 'info', duration: 1600 });
  }

  /* ---------- Menú de acciones («/») y ayuda de atajos («?») ----------
     Una sola lista: todo lo que se puede hacer en el tablero con su atajo, con buscador. */
  const foldTxt = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  function actionsList() {
    const sel = S.sel.size > 0, many = S.sel.size > 1, board = !!S.boardId;
    const A = (group, label, keys, ic, run, enabled = true) => ({ group, label, keys, icon: ic, run, enabled: !!enabled });
    const tool = (t) => () => setTool(t);
    const style = (prop, v) => () => { if (sel) setProp(prop, v); else if (prop === 'sketch') { setSketchNew(v === '1'); renderProps(); } };
    return [
      A('Herramientas', 'Seleccionar y mover', ['V', '1'], 'mouse-pointer-2', tool('select')),
      A('Herramientas', 'Desplazar el lienzo', ['H', 'Espacio'], 'hand', tool('hand')),
      A('Herramientas', 'Caja', ['R', '2'], 'square', tool('rect')),
      A('Herramientas', 'Rombo', ['D', '3'], 'diamond', tool('diamond')),
      A('Herramientas', 'Óvalo', ['O', '4'], 'circle', tool('ellipse')),
      A('Herramientas', 'Conector (flecha)', ['A', '5'], 'move-right', tool('arrow')),
      A('Herramientas', 'Línea', ['L', '6'], 'minus', tool('line')),
      A('Herramientas', 'Lápiz (quieto al acabar: trazo → forma)', ['P', '7'], 'pencil', tool('pen')),
      ...LapizPerfecto.acciones().map(([label, keys, ic, run]) => A('Herramientas', label, keys, ic, run)),
      A('Herramientas', 'Texto', ['T', '8'], 'type', tool('text')),
      A('Herramientas', 'Nota adhesiva', ['S', '9'], 'sticky-note', tool('sticky')),
      A('Herramientas', 'Borrador', ['E'], 'eraser', tool('eraser')),
      A('Herramientas', S.lockTool ? 'Soltar la herramienta tras dibujar' : 'Mantener la herramienta tras dibujar', ['Q'], S.lockTool ? 'lock-open' : 'lock', toggleLockTool),
      ...NUEVAS_FORMAS.map(([kind, label, ic]) => A('Formas', 'Añadir ' + label.toLowerCase(), [], ic, () => insertShape(kind), board)),
      A('Edición', 'Deshacer', ['Ctrl', 'Z'], 'undo-2', undo, S.past.length),
      A('Edición', 'Rehacer', ['Ctrl', 'Shift', 'Z'], 'redo-2', redo, S.future.length),
      A('Edición', 'Seleccionar todo', ['Ctrl', 'A'], 'scan', () => setSelection(new Set([...S.doc.nodes, ...S.doc.edges, ...S.doc.strokes].map((x) => x.id))), board),
      A('Edición', 'Duplicar', ['Ctrl', 'D'], 'copy', duplicate, sel),
      A('Edición', 'Copiar', ['Ctrl', 'C'], 'copy', copy, sel),
      A('Edición', 'Pegar', ['Ctrl', 'V'], 'clipboard-paste', paste, board),
      A('Edición', 'Eliminar', ['Supr'], 'trash-2', () => removeIds(new Set(S.sel)), sel),
      A('Edición', esFicha(node([...S.sel][0]) || {}) ? 'Editar la ficha' : 'Editar el texto', ['Enter'], 'pencil', () => { const id = [...S.sel][0]; if (node(id)) startEdit(id); else if (edge(id)) editLabel(id); }, S.sel.size === 1),
      A('Edición', 'Forma conectada a la derecha (hija)', ['Tab'], 'git-branch-plus', () => crearConectado([...S.sel][0], 'hijo'), S.sel.size === 1 && node([...S.sel][0])),
      A('Edición', 'Forma conectada debajo (hermana)', ['Shift', 'Enter'], 'list-plus', () => crearConectado([...S.sel][0], 'hermano'), S.sel.size === 1 && node([...S.sel][0])),
      A('Edición', 'Mover un poco (Shift: una casilla)', ['←', '→', '↑', '↓'], 'move', () => {}, false),
      A('Edición', 'Agrupar', ['Ctrl', 'G'], 'group', group, many),
      A('Edición', 'Desagrupar', ['Ctrl', 'Shift', 'G'], 'ungroup', ungroup, sel),
      A('Edición', 'Bloquear o desbloquear', ['L'], 'lock', () => setProp('locked'), sel),
      A('Edición', 'Traer al frente', [], 'bring-to-front', () => bringTo(true), sel),
      A('Edición', 'Enviar al fondo', [], 'send-to-back', () => bringTo(false), sel),
      A('Organizar', 'Alinear a la izquierda', [], 'arrow-left', () => align('left'), many),
      A('Organizar', 'Centrar en horizontal', [], 'columns-2', () => align('center'), many),
      A('Organizar', 'Alinear arriba', [], 'chevron-up', () => align('top'), many),
      A('Organizar', 'Distribuir en horizontal', [], 'arrow-left-right', () => distribute('h'), S.sel.size > 2),
      A('Organizar', 'Distribuir en vertical', [], 'arrow-up-down', () => distribute('v'), S.sel.size > 2),
      A('Estilo', 'Trazo a mano', [], 'signature', style('sketch', '1')),
      A('Estilo', 'Trazo limpio', [], 'minus', style('sketch', '0')),
      A('Estilo', 'Relleno sólido', [], 'square', style('fillStyle', 'solid'), sel),
      A('Estilo', 'Relleno rayado', [], 'paint-bucket', style('fillStyle', 'hachure'), sel),
      A('Estilo', 'Relleno cruzado', [], 'paint-bucket', style('fillStyle', 'cross'), sel),
      A('Estilo', 'Copiar estilo', ['Ctrl', 'Alt', 'C'], 'copy', copyStyle, sel),
      A('Estilo', 'Pegar estilo', ['Ctrl', 'Alt', 'V'], 'replace', pasteStyle, sel && S.style),
      A('Vista', 'Ajustar todo a la pantalla', ['Shift', '1'], 'scan', () => fit()),
      A('Vista', 'Encuadrar la selección', ['Shift', '2'], 'scan-search', () => fit(true, S.sel), sel),
      A('Vista', 'Acercar', ['+'], 'zoom-in', () => zoomCenter(1.2)),
      A('Vista', 'Alejar', ['-'], 'zoom-out', () => zoomCenter(1 / 1.2)),
      A('Vista', 'Zoom al 100 %', ['0'], 'search', () => zoomCenter(1 / S.view.zoom)),
      A('Vista', 'Lienzo: oscuro, claro o como el panel', ['Alt', 'Shift', 'D'], 'sun-moon', cycleCanvas),
      A('Vista', S.snap ? 'Quitar la cuadrícula y su ajuste' : 'Cuadrícula y ajuste', ['G'], 'grid-3x3', toggleSnap),
      A('Vista', S.minimap ? 'Ocultar el minimapa' : 'Ver el minimapa', ['M'], 'map', alternarMinimapa),
      ...(RUTA ? [] : [
        A('Vista', panelAbierto('formas') ? 'Ocultar las formas y plantillas' : 'Ver las formas y plantillas', ['B'], 'shapes', () => togglePanel('formas')),
        A('Vista', panelAbierto('elementos') ? 'Ocultar los elementos del panel' : 'Ver los elementos del panel (tareas, eventos, proyectos, notas…)', ['I'], 'panel-bottom', () => togglePanel('elementos')),
      ]),
      A('Formas', 'Esquema escrito (A → B → C y D)', ['W'], 'wand-sparkles', () => abrirEsquema(), board),
      A('Vista', 'Panel de propiedades', [], 'sliders-horizontal', () => setPropsOpen(!propsOpenNow())),
      A('Vista', isFull() ? 'Salir de pantalla completa' : 'Pantalla completa', ['F'], isFull() ? 'minimize-2' : 'maximize-2', () => toggleFullscreen()),
      A('Tablero', 'Hoja de ruta: revisar ramas, orden y dependencias', [], 'route', revisarRuta, window.RutaLienzo?.ruta),
      A('Tablero', 'Nueva hoja de ruta (a mano)…', [], 'route', nuevaHojaRuta, !RUTA && window.Rutas?.crear),
      A('Vista', depsTodas() ? 'Hoja de ruta: dependencias tenues (solo las del vídeo elegido)' : 'Hoja de ruta: dependencias siempre a la vista', [], 'spline', alternarDeps, window.RutaLienzo?.ruta),
      ...(window.RutaLienzo?.ruta ? Object.entries({ visto: 'Marcar como visto', quiero: 'Marcar como «Quiero verlo»', pendiente: 'Marcar como pendiente' })
        .map(([estado, label]) => A('Tablero', `Vídeo: ${label.toLowerCase()}`, [], Rutas.ESTADOS[estado][1], () => RutaLienzo.marcar([...S.sel].map(node), estado), [...S.sel].some((id) => node(id)?.kind === 'video'))) : []),
      A('Tablero', 'Nuevo tablero', [], 'plus', newBoard),
      A('Tablero', 'Exportar como PNG', [], 'image-down', () => exportAs('png'), board),
      A('Tablero', 'Exportar como SVG', [], 'download', () => exportAs('svg'), board),
      A('Tablero', 'Exportar como JSON', [], 'file-json', () => exportAs('json'), board),
      A('Tablero', 'Importar JSON…', [], 'file-up', importJson, board),
      A('Tablero', 'Este menú de acciones', ['/'], 'command', () => {}, false),
      A('Tablero', 'Atajos de todo el panel', [], 'keyboard', () => window.Palette?.help()),
    ];
  }
  function openActions({ help = false } = {}) {
    if (document.querySelector('dialog.board-actions[open]')) return;
    const all = actionsList();
    const dlg = document.createElement('dialog');
    dlg.className = 'modal modal-sm board-actions';
    dlg.setAttribute('aria-labelledby', 'baTitle');
    dlg.innerHTML = `<div class="modal-header"><h2 id="baTitle">${help ? 'Atajos del tablero' : 'Acciones del tablero'}</h2>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body ba-body">
        <label class="sr-only" for="baInput">Buscar una acción</label>
        <div class="ba-search">${icon('search', 'icon-sm')}<input id="baInput" class="input" type="text" autocomplete="off" spellcheck="false" placeholder="Busca una acción o un atajo…"
          role="combobox" aria-expanded="true" aria-controls="baList" aria-autocomplete="list"></div>
        <ul class="ba-list" id="baList" role="listbox" aria-label="Acciones"></ul>
        <p class="ba-foot tiny subtle"><kbd>↑</kbd> <kbd>↓</kbd> para moverte · <kbd>Enter</kbd> para hacerla · <kbd>/</kbd> abre este menú y <kbd>?</kbd> la ayuda</p>
      </div>`;
    document.body.appendChild(dlg);
    wireAllDialogs?.();
    const input = dlg.querySelector('#baInput'), list = dlg.querySelector('#baList');
    let shown = [], active = 0;
    const paint = () => {
      const q = foldTxt(input.value).trim();
      shown = all.filter((a) => !q || foldTxt(`${a.label} ${a.group} ${a.keys.join(' ')}`).includes(q));
      active = Math.max(0, shown.findIndex((a) => a.enabled));
      let last = '';
      list.innerHTML = shown.length ? shown.map((a, i) => {
        const head = a.group !== last ? `<li class="ba-group" role="presentation">${escapeHtml(a.group)}</li>` : '';
        last = a.group;
        return `${head}<li class="ba-item" role="option" id="ba-${i}" data-i="${i}" aria-disabled="${!a.enabled}" aria-selected="${i === active}">
          ${icon(a.icon, 'icon-sm')}<span class="ba-label">${escapeHtml(a.label)}</span>
          ${a.keys.length ? `<span class="ba-keys">${a.keys.map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join('')}</span>` : ''}</li>`;
      }).join('') : '<li class="ba-empty" role="presentation">Nada coincide</li>';
      input.setAttribute('aria-activedescendant', shown.length ? `ba-${active}` : '');
    };
    const mark = () => {
      list.querySelectorAll('.ba-item').forEach((li) => li.setAttribute('aria-selected', String(Number(li.dataset.i) === active)));
      input.setAttribute('aria-activedescendant', `ba-${active}`);
      list.querySelector(`#ba-${active}`)?.scrollIntoView({ block: 'nearest' });
    };
    const runIt = (i) => {
      const a = shown[i];
      if (!a || !a.enabled) return;
      closeModal(dlg);
      setTimeout(() => { svg.focus({ preventScroll: true }); a.run(); }, 0);
    };
    input.addEventListener('input', paint);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        for (let n = 0, i = active; n < shown.length; n++) { i = (i + dir + shown.length) % shown.length; if (shown[i].enabled) { active = i; break; } }
        mark();
      }
      if (e.key === 'Enter') { e.preventDefault(); runIt(active); }
    });
    list.addEventListener('click', (e) => { const li = e.target.closest('.ba-item'); if (li) runIt(Number(li.dataset.i)); });
    paint();
    openModal(dlg, { focus: '#baInput', onClose: () => dlg.remove() });
  }

  /* ---------- Pantalla completa ----------
     El lienzo ocupa la ventana y nada queda encima de él: el zoom pasa a una barra al pie, el minimapa al pie del panel de
     propiedades (o, con el panel cerrado, aparece solo al moverse) y el resto de la página se aparta (board.css). */
  const isFull = () => $('#boardArea').classList.contains('fullscreen');
  const RUTA = Number(document.getElementById('inboxLayout')?.dataset.ruta) || null;  // página /ruta/<id> (tanda 6)
  function toggleFullscreen(on = !isFull()) {
    const area = $('#boardArea'), b = $('#btnFullscreen');
    if (on === isFull()) return;
    area.classList.toggle('fullscreen', on);
    document.body.classList.toggle('tablero-completo', on);
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Salir de pantalla completa (F o Esc)' : 'Pantalla completa (F)';
    b.querySelector('use').setAttribute('href', b.querySelector('use').getAttribute('href').replace(/#.*/, on ? '#i-minimize-2' : '#i-maximize-2'));
    if (!reduceMotion()) area.animate?.([{ opacity: 0.4, transform: on ? 'scale(0.985)' : 'scale(1.01)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    setTimeout(() => { applyView(); renderOverlay(); }, 50);
  }
  let miniTimer = 0;
  function showMinimap() {
    if (!isFull() || !mini) return;
    mini.classList.add('is-on');
    clearTimeout(miniTimer);
    miniTimer = setTimeout(() => mini.classList.remove('is-on'), 1600);
  }

  /* ---------- Teclado ---------- */
  function onKeyDown(e) {
    if (S.editing) return;
    const inField = /input|textarea|select/i.test(e.target.tagName) || e.target.isContentEditable;
    if (inField || document.querySelector('dialog[open]')) return;
    const ae = document.activeElement;
    // También desde la barra de herramientas y la de zoom (tras pulsar una herramienta), salvo Enter y Espacio, que son del botón
    const boardFocused = wrap.contains(ae) || ae === document.body || (!!ae?.closest?.('.board-float, .board-tools, .board-bar-tools') && e.key !== 'Enter' && e.key !== ' ');
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.target.closest?.('[data-fila]')) {
      if (e.key === 'Enter' || e.key === ' ') { handled(); marcarFila(e.target.closest('[data-fila]'), true); }
      return;
    }
    if (boardFocused && !mod && !e.altKey && LapizPerfecto.tecla(e)) { handled(); return; }
    // F entra y sale de la pantalla completa, también con el foco en sus barras o en el panel de propiedades
    if (k === 'f' && !mod && !e.altKey && !e.shiftKey && (boardFocused || $('#boardArea').contains(ae))) { handled(); if (!e.repeat) toggleFullscreen(); return; }
    if (!boardFocused || props.contains(ae)) return;
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {  // el menú contextual desde el teclado: junto a la selección
      handled();
      const b = contentBounds(S.sel), r = svg.getBoundingClientRect();
      const p = b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : viewCenter();
      abrirCtx(r.left + S.view.x + p.x * S.view.zoom, r.top + S.view.y + p.y * S.view.zoom, p);
      return;
    }
    if (e.key === ' ' && !S.space) { S.space = true; wrap.classList.add('is-space'); handled(); return; }
    if (mod && k === 'z') { handled(); e.shiftKey ? redo() : undo(); return; }
    if (mod && k === 'y') { handled(); redo(); return; }
    if (mod && k === 'c' && e.altKey) { handled(); copyStyle(); return; }
    if (mod && k === 'v' && e.altKey) { handled(); pasteStyle(); return; }
    if (mod && k === 'c') { handled(); copy(); return; }
    if (mod && k === 'x') { handled(); copy(); removeIds(new Set(S.sel)); return; }
    if (mod && k === 'v') { handled(); paste(); return; }
    if (mod && k === 'd') { handled(); duplicate(); return; }
    if (mod && k === 'a') { handled(); setSelection(new Set([...S.doc.nodes, ...S.doc.edges, ...S.doc.strokes].map((x) => x.id))); return; }
    if (mod && k === 'g') { handled(); e.shiftKey ? ungroup() : group(); return; }
    if (mod && (k === '/' || e.code === 'Slash')) { handled(); openActions(); return; }
    if (mod) return;
    if (e.altKey && e.shiftKey && e.code === 'KeyD') { handled(); cycleCanvas(); return; }
    if (e.altKey) return;
    if (e.key === '/') { handled(); openActions(); return; }
    if (e.key === '?') { handled(); openActions({ help: true }); return; }
    if (e.shiftKey && e.code === 'Digit1') { handled(); fit(); return; }
    if (e.shiftKey && e.code === 'Digit2') { handled(); if (S.sel.size) fit(true, S.sel); else toast('Selecciona algo para encuadrarlo', { type: 'info', duration: 1400 }); return; }
    const num = !e.shiftKey && /^(Digit|Numpad)[1-9]$/.test(e.code) ? Number(e.code.slice(-1)) : 0;
    if (num) { handled(); setTool(NUM_TOOLS[num - 1]); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { handled(); removeIds(new Set(S.sel)); return; }
    if (e.key === 'Escape' && S.pincel) { handled(); pincel(false); return; }
    if (e.key === 'Escape') { handled(); if (isFull() && !S.sel.size && S.tool === 'select' && !S.gesture) { toggleFullscreen(false); return; } setSelection(new Set()); setTool('select'); return; }
    const solo = S.sel.size === 1 ? [...S.sel][0] : null;
    if (e.key === 'Tab' && !e.shiftKey && solo && node(solo)) { handled(); crearConectado(solo, 'hijo'); return; }
    if (e.key === 'Enter' && e.shiftKey && solo && node(solo)) { handled(); crearConectado(solo, 'hermano'); return; }
    if (e.key === 'Enter' && S.sel.size === 1) { const id = [...S.sel][0]; handled(); if (node(id)) startEdit(id); else if (edge(id)) editLabel(id); return; }
    const step = e.shiftKey ? GRID : 2;
    const arrows = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
    if (arrows[k] && S.sel.size) { handled(); nudge(...arrows[k]); return; }
    if (e.shiftKey && k !== '+') return;  // Shift + letra: libre (las mayúsculas no cambian de herramienta)
    if (TOOL_KEYS[k]) { handled(); setTool(TOOL_KEYS[k]); return; }
    if (k === 'l') { handled(); if (S.sel.size) setProp('locked'); else setTool('line'); return; }
    if (k === 'q') { handled(); toggleLockTool(); return; }
    if (k === '0') { handled(); zoomCenter(1 / S.view.zoom); return; }
    if (k === '+' || k === '=') { handled(); zoomCenter(1.2); return; }
    if (k === '-') { handled(); zoomCenter(1 / 1.2); return; }
    if (k === 'g') { handled(); toggleSnap(); return; }
    if (k === 'b' && !RUTA) { handled(); togglePanel('formas'); return; }
    if (k === 'i' && !RUTA) { handled(); togglePanel('elementos'); return; }
    if (k === 'w') { handled(); abrirEsquema(); return; }
    if (k === 'm') { handled(); alternarMinimapa(); }
  }
  function onKeyUp(e) { if (e.key === ' ') { S.space = false; wrap.classList.remove('is-space'); } }

  /* ---------- Tableros (lista, crear, renombrar, borrar) ---------- */
  async function loadBoards() {
    const data = await api('/api/boards', { quiet: true });
    S.boards = data.boards;
    renderTabs();
    if (RUTA) {  // /ruta/<id>: su tablero (si se borró, se vuelve a dibujar) y a pantalla completa
      let bid = Number($('#inboxLayout').dataset.board) || null;
      if (!bid) {
        try { bid = (await api(`/api/rutas/${RUTA}/tablero`, { method: 'POST', body: {} })).board_id; } catch { return; }
        S.boards = (await api('/api/boards', { quiet: true })).boards;
      }
      await switchBoard(bid);
      toggleFullscreen(true);
      return;
    }
    let wanted = Number(new URLSearchParams(location.search).get('esquema')) || null;  // /inbox?esquema=<id> (desde un proyecto)
    if (!wanted) try { wanted = Number(localStorage.getItem('board-current')); } catch {}
    const target = S.boards.find((b) => b.id === wanted) || inContext()[0] || S.boards[0];
    if (target) await switchBoard(target.id);
    else { S.boardId = null; S.doc = emptyDoc(); renderAll(); }
  }
  // Esquemas del contexto activo (el abierto siempre se ve); con Proyectos, agrupados por proyecto
  const inContext = () => S.boards.filter((b) => !window.Ctx || Ctx.match(b));
  function renderTabs() {
    const sel = $('#boardSelect');
    const list = inContext();
    const cur = S.boards.find((b) => b.id === S.boardId);
    if (cur && !list.includes(cur)) list.unshift(cur);
    const opt = (b) => `<option value="${b.id}"${b.id === S.boardId ? ' selected' : ''}>${escapeHtml(b.name)}</option>`;
    const groups = new Map();
    list.forEach((b) => {
      const g = b.proyecto_nombre ? `#${b.proyecto}` : b.asignatura ? b.asignatura : '';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(b);
    });
    sel.innerHTML = !list.length ? `<option value="">${S.boards.length ? 'Ninguno en este contexto' : 'Sin tableros'}</option>`
      : groups.size === 1 && groups.has('') ? list.map(opt).join('')
        : [...groups.entries()].map(([g, bs]) => (g ? `<optgroup label="${escapeHtml(g)}">${bs.map(opt).join('')}</optgroup>` : bs.map(opt).join(''))).join('');
    sel.disabled = !list.length;
  }
  document.addEventListener('contexto:changed', () => {
    renderTabs();
    const list = inContext();
    if (S.boardId && !list.some((b) => b.id === S.boardId) && list[0]) switchBoard(list[0].id);
  });
  async function setBoardContext() {
    const b = S.boards.find((x) => x.id === S.boardId);
    if (!b || !window.Ctx) return;
    await Ctx.load();
    const dlg = crearModalFormulario(`¿De qué es «${b.name}»?`, `
      <label class="field"><span class="field-label">Contexto, asignatura o proyecto</span>
        <select class="select" name="where">${Ctx.whereOptions(b)}</select></label>`, { id: 'bcForm' });
    dlg.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const w = Ctx.whereToPatch(e.target.where.value);
      const r = await api(`/api/boards/${b.id}/contexto`, { method: 'PATCH', body: w.contexto ? { ...w, proyecto_id: 0, asignatura_id: 0 } : w });
      closeModal(dlg);
      const fresh = (await api('/api/boards', { quiet: true })).boards;
      S.boards = fresh;
      renderTabs();
      toast(r.proyecto_id ? 'Esquema del proyecto' : r.asignatura_id ? 'Esquema de la asignatura' : `Esquema de ${Ctx.label(r.contexto)}`);
      // Un tablero vacío que pasa a ser de un proyecto o una asignatura empieza ya con lo suyo
      if ((r.proyecto_id || r.asignatura_id) && !S.doc.nodes.length && !S.doc.strokes.length) rellenarEsquema({ avisar: false });
    });
    openModal(dlg, { focus: 'select', onClose: () => dlg.remove() });
  }
  async function switchBoard(id) {
    if (S.conflict && S.boardId !== id) { renderTabs(); resolveConflict(); return; }  // antes, decidir qué versión queda
    if (S.dirty) await save();
    if (S.conflict) { renderTabs(); return; }
    const data = await api(`/api/boards/${id}`);
    let doc;
    try { doc = JSON.parse(data.data || '{}'); } catch { doc = {}; }
    if (doc.format !== 2) doc = emptyDoc(); // el servidor ya convierte el formato antiguo al leer
    LapizPerfecto.olvidar();
    S.boardId = id;
    S.doc = { format: 2, nodes: doc.nodes || [], edges: doc.edges || [], strokes: doc.strokes || [] };
    S.rev = Number.isInteger(data.rev) ? data.rev : null;
    S.hasPrev = !!data.has_prev;
    S.conflict = null; S.forceNext = false;
    statusEl.textContent = '';
    paintItemLink(data.item_id);
    S.sel = new Set(); S.past = []; S.future = []; pool = new Map();
    if (!RUTA) try { localStorage.setItem('board-current', String(id)); } catch {}
    renderTabs();
    for (const map of [nodeEls, edgeEls, strokeEls]) { map.forEach((g) => g.remove()); map.clear(); }
    S.fadeIn = false;  // al abrir un tablero todo aparece de golpe; luego, lo nuevo entra con suavidad
    renderAll();
    S.fadeIn = true;
    if (window.RutaLienzo?.tablero(S.doc, renderSoon)) RutaLienzo.entrada(S.doc, nodeEls, layers.edges);
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('board-view:' + id) || 'null'); } catch {}
    if (saved && Number.isFinite(saved.zoom)) { S.view = saved; applyView(); renderOverlay(); } else { fit(false); if (window.RutaLienzo?.ruta) principioDeRuta(); }
  }
  // Una hoja de ruta larga no se lee entera: se abre por el principio, a un tamaño legible (el minimapa enseña el resto)
  function principioDeRuta() {
    const n = S.doc.nodes.find((x) => x.kind === 'ruta');
    if (!n || S.view.zoom >= 0.5) return;
    const zoom = isMobile() ? 0.6 : 0.5;
    S.view = { x: 20 - n.x * zoom, y: 20 - n.y * zoom, zoom };
    applyView();
    renderOverlay();
  }
  // Si el tablero es de una tarea, la barra lleva a ella
  function paintItemLink(itemId) {
    const a = $('#boardItemLink');
    if (!a) return;
    if (itemId && !Items.state.loaded) { Items.ready().then(() => paintItemLink(itemId)).catch(() => {}); return; }
    const it = itemId && Items.get(itemId);
    a.hidden = !it;
    if (!it) return;
    a.href = `/tareas?item=${it.id}`;
    a.querySelector('[data-item-title]').textContent = it.text.split('\n')[0];
  }
  async function newBoardFrom(key) {
    const payload = await templatePayload(key);
    if (!payload) { toast('Esa plantilla ya no existe', { type: 'info' }); return; }
    const sugerido = key === 'midia' ? `Mi día · ${new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}` : key.startsWith('c:') ? CATALOGO.find((t) => t.key === key.slice(2))?.name : myTemplates.find((t) => 'u' + t.id === key)?.name;
    const name = (await uiPrompt('Nuevo tablero con la plantilla', { label: 'Nombre del tablero', value: sugerido || '', confirmLabel: 'Crear' }))?.trim();
    if (!name) return;
    const where = window.Ctx ? { contexto: Ctx.forNew() } : {};
    const r = await api('/api/boards', { method: 'POST', body: { name, ...where } });
    S.boards.unshift({ id: r.id, name, contexto: where.contexto || 'puntual' });
    await switchBoard(r.id);
    insertTemplate(key);
  }
  async function newBoard() {
    const name = (await uiPrompt('Nuevo tablero', { label: 'Nombre', confirmLabel: 'Crear' }))?.trim();
    if (!name) return;
    const where = window.Ctx ? { contexto: Ctx.forNew() } : {};
    const r = await api('/api/boards', { method: 'POST', body: { name, ...where } });
    S.boards.unshift({ id: r.id, name, contexto: where.contexto || 'puntual' });
    await switchBoard(r.id);
  }
  // «Nuevo»: un tablero en blanco, el esquema ya rellenado de un proyecto o una asignatura, o una hoja de ruta hecha a
  // mano (ramas con vídeos, enlaces o pasos)
  function menuNuevo(anchor) {
    openMenu(anchor, [
      { label: 'Tablero en blanco', icon: 'layout-dashboard', onClick: newBoard },
      { label: 'Esquema de un proyecto…', icon: 'rocket', onClick: () => nuevoEsquemaDe('proyecto') },
      { label: 'Esquema de una asignatura…', icon: 'graduation-cap', onClick: () => nuevoEsquemaDe('asignatura') },
      { label: 'Hoja de ruta…', icon: 'route', onClick: nuevaHojaRuta },
    ]);
  }
  /* Esquema ya rellenado (app/esquema_auto.py): la cabecera con el enlace vivo, un bloque por versión o por tema unidos
     por flechas y dentro las tareas como tarjetas vivas (con sus pasos). Todo son piezas normales del lienzo. */
  async function nuevoEsquemaDe(tipo) {
    const proy = tipo === 'proyecto';
    const elegido = await uiPick({
      title: proy ? 'Esquema de un proyecto' : 'Esquema de una asignatura', placeholder: proy ? 'Buscar un proyecto…' : 'Buscar una asignatura…',
      confirmLabel: 'Crear el esquema', empty: proy ? 'No hay proyectos' : 'No hay asignaturas',
      load: async () => (proy
        ? (await api('/api/proyectos', { quiet: true })).proyectos.map((p) => ({ id: p.id, label: p.nombre, sub: `${p.progreso ?? 0} % · ${p.tareas_abiertas} abiertas`, icon: 'rocket' }))
        : (await api('/api/uni', { quiet: true })).asignaturas.filter((a) => !a.archivada).map((a) => ({ id: a.id, label: a.nombre, sub: a.codigo || '', icon: 'graduation-cap' }))),
    });
    if (!elegido) return;
    const r = await api('/api/boards', { method: 'POST', body: { name: `${elegido.label} · esquema`.slice(0, 200), rellenar: true, [proy ? 'proyecto_id' : 'asignatura_id']: elegido.id } });
    S.boards = (await api('/api/boards', { quiet: true })).boards;
    await switchBoard(r.id);
    fit(true);
  }
  // Lo que falte del proyecto o la asignatura del tablero, debajo de lo que ya hay (lo que ya está no se repite)
  async function rellenarEsquema({ avisar = true } = {}) {
    const b = S.boards.find((x) => x.id === S.boardId);
    if (!b?.proyecto_id && !b?.asignatura_id) return;
    let doc;
    try { doc = await api(`/api/boards/esquema-auto?${b.proyecto_id ? `proyecto_id=${b.proyecto_id}` : `asignatura_id=${b.asignatura_id}`}`); } catch { return; }
    if (b.id !== S.boardId) return;
    const hay = new Set([...S.doc.nodes, ...S.doc.edges].map((x) => x.id));
    const tarjetas = new Set(S.doc.nodes.filter((n) => n.inboxId).map((n) => n.inboxId));
    const nodos = doc.nodes.filter((n) => !hay.has(n.id) && !(n.inboxId && tarjetas.has(n.inboxId)));
    if (!nodos.length) { if (avisar) toast('Ya está todo en el tablero', { type: 'info' }); return; }
    const vivos = new Set([...hay, ...nodos.map((n) => n.id)]);
    const flechas = doc.edges.filter((e) => !hay.has(e.id) && vivos.has(e.from) && vivos.has(e.to));
    const caja = contentBounds();
    if (caja) {
      const dx = caja.x - Math.min(...nodos.map((n) => n.x)), dy = caja.y + caja.h + 160 - Math.min(...nodos.map((n) => n.y));
      nodos.forEach((n) => { n.x += dx; n.y += dy; });
    }
    record();
    S.doc.nodes = [...nodos.filter((n) => n.kind === 'container'), ...S.doc.nodes, ...nodos.filter((n) => n.kind !== 'container')];
    S.doc.edges.push(...flechas);
    S.sel = new Set();
    changed();
    fit(true, new Set(nodos.map((n) => n.id)));
    if (avisar) toast(`${b.proyecto_id ? 'Proyecto' : 'Asignatura'} en el tablero`, { type: 'success', duration: 1600 });
  }
  async function nuevaHojaRuta() {
    if (!window.Rutas?.crear) return;
    const h = await Rutas.crear();
    if (!h?.board_id) return;
    S.boards = (await api('/api/boards', { quiet: true })).boards;
    await switchBoard(h.board_id);
    Rutas.revisar(h.id, { alDibujar: refreshFromServer });  // para empezar a añadir pasos ya
  }
  function boardMenu(anchor) {
    if (!S.boardId) return;
    openMenu(anchor, [
      { label: 'Renombrar', icon: 'pencil', onClick: async () => {
        const b = S.boards.find((x) => x.id === S.boardId);
        const name = (await uiPrompt('Renombrar tablero', { value: b?.name || '', confirmLabel: 'Guardar' }))?.trim();
        if (!name) return;
        await api(`/api/boards/${S.boardId}`, { method: 'PATCH', body: { name } });
        b.name = name; renderTabs();
      } },
      { label: 'Contexto o proyecto…', icon: 'layers', onClick: setBoardContext },
      ...(() => { const b = S.boards.find((x) => x.id === S.boardId); return b?.proyecto_id || b?.asignatura_id
        ? [{ label: b.proyecto_id ? 'Rellenar con el proyecto' : 'Rellenar con la asignatura', icon: 'wand-sparkles', onClick: () => rellenarEsquema() }] : []; })(),
      { separator: true },
      { label: 'Exportar como PNG', icon: 'image-down', onClick: () => exportAs('png') },
      { label: 'Exportar como SVG', icon: 'download', onClick: () => exportAs('svg') },
      { label: 'Exportar como JSON', icon: 'file-json', onClick: () => exportAs('json') },
      { label: 'Importar JSON…', icon: 'file-up', onClick: importJson },
      { separator: true },
      { label: 'Deshacer último guardado', icon: 'history', onClick: undoLastSave },
      { label: 'Vaciar el tablero', icon: 'eraser', onClick: async () => {
        if (!(await uiConfirm('¿Vaciar el tablero?', 'Puedes deshacerlo con Ctrl+Z mientras no cierres la página.', { confirmLabel: 'Vaciar', danger: true }))) return;
        record(); S.doc = emptyDoc(); S.sel = new Set(); changed();
      } },
      { label: 'Eliminar tablero', icon: 'trash-2', danger: true, onClick: async () => {
        const b = S.boards.find((x) => x.id === S.boardId);
        if (!(await uiConfirm(`¿Eliminar «${b?.name}»?`, 'Irá a la papelera con todo su contenido: podrás restaurarlo durante 30 días.', { confirmLabel: 'Eliminar', danger: true }))) return;
        const id = S.boardId;
        const res = await api(`/api/boards/${id}`, { method: 'DELETE' });
        S.dirty = false;
        S.conflict = null;
        S.boardId = null;
        await loadBoards();
        undoToast('Tablero en la papelera', res, async () => { await loadBoards(); if (S.boards.some((x) => x.id === id)) await switchBoard(id); });
      } },
    ]);
  }

  /* ---------- Soltar en el tablero: elementos del Inbox y formas o plantillas de la paleta ---------- */
  function setupDrop() {
    Sortable.addDropTarget(wrap, {
      accepts: () => (S.boardId ? true : 'Crea primero un tablero'),
      onDrop: (ctx) => {
        const p = toWorld(ctx.point.x, ctx.point.y);
        if (ctx.from?.group === 'board-palette') {
          if (ctx.item.dataset.shape) insertShape(ctx.item.dataset.shape, p, true);
          else if (ctx.item.dataset.template) insertTemplate(ctx.item.dataset.template, p);
          return;
        }
        const it = Items.get(Number(ctx.id));
        if (it) ponerItem(it, p);
      },
    });
  }
  // Una tarea, idea o rutina como tarjeta del lienzo (con sus pasos dentro), centrada en p
  function ponerItem(it, p) {
    record();
    const parent = it.parent_id ? Items.get(it.parent_id) : null;
    const d = scaled('inbox');
    if (Items.children(it.id).length) d.w = r1(d.w * 1.25);  // con pasos: el bloque entero, y que se lean
    // Queda centrada donde se suelta (sin saltos); el ajuste a la cuadrícula se aplica al moverla después
    const n = { id: uid('n'), kind: 'inbox', x: p.x - d.w / 2, y: p.y - d.h / 2, ...d, text: it.text,
      inboxId: it.id, itemType: it.type, parentLabel: parent ? parent.text : '' };
    const fit = cardHeight(n, it);
    if (fit && fit > n.h) { n.y += (n.h - fit) / 2; n.h = fit; }
    const k = keepInView(n);
    n.x += k.dx; n.y += k.dy;
    n.stroke = TYPE_COLORS[it.type] || TYPE_COLORS.tarea;
    S.doc.nodes.push(n);
    S.sel = new Set([n.id]);
    changed();
    return n;
  }
  /* Lo que llega del panel «Elementos» (lienzo-paneles.js): una tarea, idea o rutina es su tarjeta de siempre; lo demás
     (evento, proyecto, asignatura, tema, nota) una tarjeta que enlaza con su página. Sin punto, al centro de la vista */
  function soltarElemento(dato, cx, cy) {
    if (!S.boardId) { toast('Crea primero un tablero', { type: 'info' }); return null; }
    const p = cx === undefined || cx === null ? viewCenter() : toWorld(cx, cy);
    if (dato.item) { const it = Items.get(Number(dato.id)); return it ? ponerItem(it, p) : null; }
    const T = window.LienzoPaneles?.TIPOS?.[dato.tipo];
    record();
    const d = scaled('enlace');
    const n = { id: uid('n'), kind: 'enlace', x: p.x - d.w / 2, y: p.y - d.h / 2, ...d, tipo: dato.tipo, ref: dato.id, text: dato.titulo, sub: dato.sub || '', url: dato.url, stroke: T?.color || '#89b4fa' };
    const k = keepInView(n);
    n.x += k.dx; n.y += k.dy;
    S.doc.nodes.push(n);
    S.sel = new Set([n.id]);
    changed();
    return n;
  }

  /* ---------- Arranque ---------- */
  function wire() {
    svg.addEventListener('pointerdown', onPointerDown);
    svg.addEventListener('pointermove', onPointerMove);
    svg.addEventListener('pointerup', onPointerUp);
    svg.addEventListener('pointercancel', onPointerUp);
    svg.addEventListener('pointerleave', () => { if (!S.gesture && S.hover) { S.hover = null; renderOverlay(); } });
    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (S.editing) return;
      const h = hitTarget(document.elementFromPoint(e.clientX, e.clientY) || e.target);
      if (h && !S.sel.has(h.id)) setSelection(expandGroups(new Set([h.id])));
      else if (!h) setSelection(new Set());
      abrirCtx(e.clientX, e.clientY, toWorld(e.clientX, e.clientY));
    });
    document.addEventListener('keydown', onKeyDown);
    // «/» y «?» los usa también el panel (búsqueda y ayuda): con el tablero enfocado, mandan los del tablero
    document.addEventListener('keydown', (e) => { if ((e.key === '/' || e.key === '?') && !e.ctrlKey && !e.metaKey && !e.altKey) onKeyDown(e); }, true);
    document.addEventListener('keyup', onKeyUp);
    $('#btnLockTool')?.addEventListener('click', toggleLockTool);
    $('#btnEsquema')?.addEventListener('click', () => abrirEsquema());
    $('#btnCanvas')?.addEventListener('click', cycleCanvas);
    $('#btnActions')?.addEventListener('click', () => openActions());
    document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
    $('#btnUndo').addEventListener('click', undo);
    $('#btnRedo').addEventListener('click', redo);
    $('#btnDuplicate')?.addEventListener('click', duplicate);
    $('#btnDelete')?.addEventListener('click', () => removeIds(new Set(S.sel)));
    $('#btnProps').addEventListener('click', () => {
      setPropsOpen(!propsOpenNow());
      if (propsOpenNow() && !S.sel.size && S.propsMode !== 'docked') toast('Selecciona algo para ver sus propiedades', { type: 'info', duration: 1600 });
    });
    $('#btnArrange').addEventListener('click', (e) => openArrangeMenu(e.currentTarget));
    $('#btnTemplates').addEventListener('click', (e) => openTemplates(e.currentTarget));
    $('#btnFit').addEventListener('click', () => fit());
    $('#btnZoomIn').addEventListener('click', () => zoomCenter(1.2));
    $('#btnZoomOut').addEventListener('click', () => zoomCenter(1 / 1.2));
    $('#btnZoomReset').addEventListener('click', () => zoomCenter(1 / S.view.zoom));
    $('#btnSnap').addEventListener('click', toggleSnap);
    $('#btnMinimap').addEventListener('click', alternarMinimapa);
    $('#btnNewBoard').addEventListener('click', (e) => menuNuevo(e.currentTarget));
    $('#btnRuta')?.addEventListener('click', revisarRuta);
    $('#btnBoardMenu').addEventListener('click', (e) => boardMenu(e.currentTarget));
    $('#boardSelect').addEventListener('change', (e) => switchBoard(Number(e.target.value)));
    $('#btnFullscreen').addEventListener('click', () => toggleFullscreen());
    // Minimapa: clic o arrastre para mover la vista
    mini.addEventListener('pointerdown', (e) => {
      const move = (ev) => {
        const m = mini._map, r = mini.getBoundingClientRect();
        if (!m) return;
        const wx = (ev.clientX - r.left - m.ox) / m.k, wy = (ev.clientY - r.top - m.oy) / m.k;
        const sr = svg.getBoundingClientRect();
        S.view.x = sr.width / 2 - wx * S.view.zoom; S.view.y = sr.height / 2 - wy * S.view.zoom;
        applyView(); renderOverlay();
      };
      move(e);
      mini.setPointerCapture(e.pointerId);
      mini.addEventListener('pointermove', move);
      mini.addEventListener('pointerup', () => mini.removeEventListener('pointermove', move), { once: true });
    });
    new ResizeObserver(() => { applyView(); renderOverlay(); }).observe(wrap);
    // Panel según el ancho del tablero: acoplado a la derecha si sobra sitio (nada queda tapado),
    // flotante si hay algo menos y hoja inferior si es estrecho
    new ResizeObserver(() => {
      const w = $('#boardArea').clientWidth;
      const mode = w >= 900 ? 'docked' : w >= 560 && !isMobile() ? 'float' : 'sheet';
      if (mode === S.propsMode) return;
      S.propsMode = mode;
      body.classList.toggle('props-docked', mode === 'docked');
      body.classList.toggle('props-sheet', mode === 'sheet');
      props.classList.remove('at-left');
      props._key = '';
      renderProps();
    }).observe($('#boardArea'));
    // Los cambios del Inbox (hecho, editado…) se reflejan en sus tarjetas (la firma de cada tarjeta incluye su elemento)
    document.addEventListener('items:changed', () => { if (!S.editing) renderAll(); });
    wireProps();
  }

  buildDom();
  applyCanvas();
  applySnap();
  window.Prefs?.ready?.then(() => { applyCanvas(); applySnap(); }).catch(() => {});
  LapizPerfecto.montar({ S, GRID, el, wrap, fx, els: { node: nodeEls, edge: edgeEls, stroke: strokeEls }, node, edge, stroke, style, record, changed, makeNode, scaled, uid, r1, snapTo, padOf,
    shapeOf, measure, wrapLines, edgeGeom, nodeAt, nearSide, sketchNewEdge, flashEdge, markerFor, toWorld, setTool, esCaja, deRuta, esFicha });
  wire();
  setupDrop();
  renderPalette();
  setTool('select');
  applyView();
  loadBoards().then(() => {
    // /inbox?tablero=<id de la tarea>: abre (o crea) el tablero de esa tarea
    const want = Number(new URLSearchParams(location.search).get('tablero'));
    if (want) { history.replaceState(null, '', '/inbox'); openForItem(want); }
    // /inbox?plantilla=<clave>: desde la galería en otra página, un tablero nuevo con esa plantilla
    const plantilla = new URLSearchParams(location.search).get('plantilla');
    if (plantilla) { history.replaceState(null, '', '/inbox'); newBoardFrom(plantilla); }
  }).catch(() => { statusEl.textContent = 'No se pudo cargar'; });
  loadTemplates();

  window.Tablero = { soltar: soltarElemento, renderAll: () => { if (!S.editing) renderAll(); } };
  // Para los tests de navegador
  window.__board = { state: S, newBoardFrom, save, undoLastSave, toWorld, fit, applyView, undo, redo, align, distribute, group, applyColor, setProp, renderAll, edgeGeom, exportSvg, insertShape, insertTemplate, openForItem, buildItemDoc };
})();
