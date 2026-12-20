/* ============================================================
   Grafo de notas (vis-network y Grafo3D)
   Los colores salen de los tokens del tema y se recalculan al cambiarlo.
   Depende de ui.js (icon, api, toast, uiConfirm…)
   ============================================================ */
let network = null;
let espacio = null;
let modoGrafo = 'normal';
const posicionesPlanas = new Map();
// Durante un plegado o recolocado, recordar el destino real aunque cambie la vista a mitad del gesto.
let posicionesEnTransito = null;
let haloActivo = null;
let cancelarHalo = null;
let sobreNodo = null;
let nodesDS = null;
let edgesDS = null;
let editMode = false;
let ctrlDown = false;
let linkSource = null;
let rawData = { nodes: [], edges: [] };
let panelNodeId = null;
let statusFilter = 'all';
let colorMode = 'status'; // 'status' | 'stale'
let orphanHighlight = false;
let collapsedCats = new Set();
let panelReturn = null;        // botón de la lista desde el que se abrió la ficha (U-3)
const movedNodes = new Set();   // nodos arrastrados a mano desde la última vez que se guardó: pasan a «fijados»

const STATUS_LABELS = { 'por-escribir': 'Por escribir', 'en-desarrollo': 'En desarrollo', 'consolidado': 'Consolidado', 'indice': 'Índice' };
// Colores de categoría del tema activo (--cat-0…9): vis-network necesita el valor, no la variable
const catPalette = () => { const cs = getComputedStyle(document.documentElement); return Array.from({ length: 10 }, (_, i) => cs.getPropertyValue(`--cat-${i}`).trim()); };
// El lienzo necesita el color resuelto (no var(--…)): el mismo índice que en Notas y Baúl (ui.js:categoryIndex)
function categoryColor(cat) {
  return catPalette()[categoryIndex(cat)];
}

/* Paleta del lienzo a partir de los tokens CSS */
function themePalette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name) => cs.getPropertyValue(name).trim();
  return {
    text: v('--text'), text2: v('--text-2'), bg: v('--bg'), elev: v('--bg-elev'),
    separator: v('--separator-strong'), accent: v('--accent'), warning: v('--warning'), danger: v('--danger'),
    status: { 'por-escribir': v('--st-draft'), 'en-desarrollo': v('--st-wip'), 'consolidado': v('--st-done'), 'indice': v('--st-index') },
  };
}
const alpha = (hex, a) => {
  const h = hex.replace('#', '');
  if (h.length !== 6) return hex;
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
};

/* ============================================================
   CARGA
   ============================================================ */
async function initGraph() {
  try {
    rawData = await api('/api/graph', { quiet: true });
    document.getElementById('btnAutoUndo').hidden = !rawData.hay_deshacer;
  } catch {
    showState(document.getElementById('loadingOverlay'), loadFailed('No se pudo cargar el grafo'), () => location.reload());
    return;
  }
  if (!rawData.nodes.some(n => n.type === 'note')) {
    document.getElementById('loadingOverlay').innerHTML = emptyState({ iconName: 'waypoints', title: 'Aún no hay notas', text: 'Crea notas y enlázalas con [[Nombre]] para ver tu mapa de conceptos.' });
    return;
  }
  await Prefs.ready;
  const modo = Prefs.get(claveModo(), 'normal');
  mostrarModo(modo === 'galaxia' || modo === 'cerebro' ? modo : 'normal');
}

/* Quita las categorías sin nada visible dentro (p. ej. con el filtro de estado). Las plegadas se quedan siempre:
   sus hijos están ocultos a propósito y es la única forma de volver a desplegarlas. */
function pruneEmptyCategories(nodes, edges, keepIds = new Set()) {
  const noteIds = new Set(nodes.filter(n => n.type === 'note').map(n => n.id));
  const catIds = new Set(nodes.filter(n => n.type === 'category').map(n => n.id));
  let changed = true;
  while (changed) {
    changed = false;
    catIds.forEach(catId => {
      if (keepIds.has(catId)) return;
      if (!edges.some(e => e.from === catId && (noteIds.has(e.to) || catIds.has(e.to)))) { catIds.delete(catId); changed = true; }
    });
  }
  const keep = new Set([...noteIds, ...catIds]);
  return { nodes: nodes.filter(n => keep.has(n.id)), edges: edges.filter(e => keep.has(e.from) && keep.has(e.to)) };
}

/* Notas sin ninguna conexión nota-nota (solo su enlace de categoría) */
function computeOrphanIds() {
  const connected = new Set();
  rawData.edges.forEach(e => { if (e.type === 'auto' || e.type === 'manual') { connected.add(e.from); connected.add(e.to); } });
  return rawData.nodes.filter(n => n.type === 'note' && !connected.has(n.id)).map(n => n.id);
}

function showLoading(show) { document.getElementById('loadingOverlay').hidden = !show; }

/* La vista (centro y zoom) se recuerda entre visitas, aparte en el móvil y en el escritorio (Prefs, servidor).
   Al repintar (plegar, filtros, tema) se conserva la que hay en pantalla: solo se encuadra si no hay ninguna. */
const isPhone = () => matchMedia('(max-width: 767px)').matches;
const viewKey = () => (isPhone() ? 'grafo-vista-movil' : 'grafo-vista');
let keepView = null;
let viewTimer = null;
function currentView() {
  const p = network.getViewPosition();
  return { x: Math.round(p.x), y: Math.round(p.y), scale: Math.round(network.getScale() * 1000) / 1000 };
}
function savedView() {
  const v = Prefs.get(viewKey(), null);
  return v && [v.x, v.y, v.scale].every(Number.isFinite) && v.scale > 0.02 && v.scale < 10 ? v : null;
}
// Mientras la página termina de colocarse (leyenda, filtros) el lienzo cambia de alto y vis-network reescala la
// vista: la restaurada se vuelve a aplicar en cada cambio de tamaño hasta que se toque el grafo o pase un momento
let pinnedView = null;
const applyView = (v) => network.moveTo({ position: { x: v.x, y: v.y }, scale: v.scale, animation: false });
function userMovedView() { pinnedView = null; saveView(); }
function saveView() {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => { viewTimer = null; if (network) Prefs.set(viewKey(), currentView()); }, 400);
}

/* Botón «Encuadrar todo»: vuelve a ver el grafo entero (y esa pasa a ser la vista guardada) */
function fitAll() {
  if (espacio) return espacio.encuadrar();
  if (!network) return;
  const still = Mov.reduce();
  network.fit({ animation: still ? false : { duration: 400, easingFunction: 'easeInOutQuad' }, minZoomLevel: isPhone() ? 0.12 : 0.15, maxZoomLevel: 1.2 });
  if (still) saveView();
}

const claveModo = () => isPhone() ? 'grafo-modo-movil' : 'grafo-modo';
function mostrarModo(modo) {
  modoGrafo = modo;
  document.querySelectorAll('[data-modo-grafo]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.modoGrafo === modo)));
  document.querySelectorAll('[data-plano]').forEach(b => { b.hidden = modo !== 'normal'; });
  document.getElementById('btnAutoUndo').hidden = modo !== 'normal' || !rawData.hay_deshacer;
  refreshEditBanner();
  renderGraph();
}
// R / Mayús + R: Normal → Galaxia → Cerebro en rueda (ui.js)
teclaVistas((dir) => {
  if (!nodesDS) return;
  const modos = [...document.querySelectorAll('[data-modo-grafo]')].map(b => b.dataset.modoGrafo);
  const m = vistaEnRueda(modos, modoGrafo, dir);
  Prefs.set(claveModo(), m);
  mostrarModo(m);
  avisarVista(document.querySelector(`[data-modo-grafo="${m}"]`)?.textContent.trim());
});
document.querySelectorAll('[data-modo-grafo]').forEach(b => b.addEventListener('click', () => {
  if (!nodesDS || modoGrafo === b.dataset.modoGrafo) return;
  Prefs.set(claveModo(), b.dataset.modoGrafo);
  mostrarModo(b.dataset.modoGrafo);
}));

function renderGraph() {
  const recuperarFoco = document.getElementById('graph-container').contains(document.activeElement);
  hideTooltip();
  cancelarHalo?.();
  haloActivo = null;
  plegando = false;
  espacio?.destruir();
  espacio = null;
  if (network) {
    keepView = currentView();
    if (viewTimer) { clearTimeout(viewTimer); viewTimer = null; Prefs.set(viewKey(), keepView); }
    Object.entries(network.getPositions()).forEach(([id, p]) => posicionesPlanas.set(id, posicionesEnTransito?.[id] || p));
    posicionesEnTransito = null;
    network.destroy();
    network = null;
  }
  const P = themePalette();
  const hidden = new Set();
  collapsedCats.forEach(catId => getDescendantIds(catId).forEach(id => hidden.add(id)));
  // Cada nodo oculto queda representado por su categoría plegada visible más alta
  const shownCollapsed = [...collapsedCats].filter(id => !hidden.has(id) && rawData.nodes.some(n => n.id === id));
  const holder = new Map();
  shownCollapsed.forEach(catId => getDescendantIds(catId).forEach(id => holder.set(id, catId)));
  const filtered = (statusFilter === 'all' ? rawData.nodes : rawData.nodes.filter(n => n.type === 'category' || n.status === statusFilter))
    .filter(n => !hidden.has(n.id));
  const ids = new Set(filtered.map(n => n.id));
  const { nodes, edges } = pruneEmptyCategories(filtered, rawData.edges.filter(e => ids.has(e.from) && ids.has(e.to)), new Set(shownCollapsed));
  const shownIds = new Set(nodes.map(n => n.id));
  // Conexiones de las notas plegadas con el resto: salen de su categoría (una por pareja, sin repetir)
  const passes = (id) => statusFilter === 'all' || rawData.nodes.find(n => n.id === id)?.status === statusFilter;
  const folded = new Map();
  rawData.edges.forEach(e => {
    if (e.type === 'category' || (!holder.has(e.from) && !holder.has(e.to))) return;
    if (!passes(e.from) || !passes(e.to)) return;
    const from = holder.get(e.from) || e.from, to = holder.get(e.to) || e.to;
    if (from === to || !shownIds.has(from) || !shownIds.has(to)) return;
    const key = from < to ? `${from}\u0000${to}` : `${to}\u0000${from}`;
    const prev = folded.get(key);
    if (prev) prev.count++; else folded.set(key, { id: 'plegada:' + key, from, to, type: 'folded', count: 1 });
  });
  edges.push(...folded.values());
  const orphanIds = orphanHighlight ? new Set(computeOrphanIds()) : new Set();
  const now = Date.now() / 1000;
  const font = { color: P.text, face: getComputedStyle(document.body).fontFamily, strokeWidth: 3, strokeColor: P.bg };

  // Al repintar (plegar, filtros, tema) cada nodo sigue donde estaba en pantalla: solo los nuevos usan la física
  const colores = catPalette();
  const place = (node, n) => {
    const at = posicionesPlanas.get(n.id) || (n.x != null && n.y != null ? n : null);  // lo de pantalla manda: lo arrastrado sin guardar no vuelve atrás
    if (at) Object.assign(node, { x: at.x, y: at.y, physics: false }); else node.physics = true;
    return node;
  };
  const visNodes = nodes.map(n => {
    const c = colores[categoryIndex(n.group || 'Sin categoría')];
    if (n.type === 'category') {
      const isCollapsed = collapsedCats.has(n.id);
      const node = {
        id: n.id, label: isCollapsed ? `${n.label} ＋` : n.label, title: undefined, type: 'category',
        shape: 'box', margin: { top: 6, bottom: 6, left: 10, right: 10 },
        color: { background: c, border: c, highlight: { background: c, border: P.text }, hover: { background: c, border: P.text } },
        font: { color: P.bg, size: n.depth === 0 ? 20 : 15, face: font.face, bold: { color: P.bg } },
        shapeProperties: { borderRadius: 7 }, borderWidth: isCollapsed ? 2 : 0,
        mass: n.depth === 0 ? 3 : 1.5, opacity: n.depth === 0 ? 1 : 0.88,
      };
      return place(node, n);
    }
    const status = n.status || 'por-escribir';
    let border = P.status[status], borderWidth = status === 'consolidado' ? 3 : 2;
    if (colorMode === 'stale') {
      // Verde (repasada hoy) → rojo (más de 60 días o nunca)
      const t = Math.min((now - (n.last_reviewed || 0)) / 86400 / 60, 1);
      border = `hsl(${Math.round(130 - t * 125)}, 70%, 45%)`;
      borderWidth = 3;
    }
    const isOrphan = orphanIds.has(n.id);
    let label = wrapLabel(n.label);
    if (n.due_flashcards > 0) label += `  · ${n.due_flashcards}`;
    const node = {
      id: n.id, label, type: 'note', status,
      shape: status === 'indice' ? 'diamond' : 'dot', size: status === 'indice' ? 16 : 11,
      color: {
        background: isOrphan ? alpha(P.danger, 0.18) : P.elev,
        border: isOrphan ? P.danger : border,
        highlight: { background: alpha(c, 0.25), border: P.accent },
        hover: { background: alpha(c, 0.18), border },
      },
      font: { ...font, size: 14 },
      borderWidth: isOrphan ? 3 : borderWidth, borderWidthSelected: 4,
      shapeProperties: n.fijado ? { borderDashes: [3, 3] } : { borderDashes: false },
    };
    return place(node, n);
  });

  const visEdges = edges.map(e => {
    if (e.type === 'folded') {
      return { id: e.id, from: e.from, to: e.to, color: { color: alpha(P.text2, 0.6), highlight: P.text, hover: P.text },
        width: Math.min(1 + e.count * 0.5, 4), dashes: [2, 4], smooth: { type: 'curvedCW', roundness: 0.1 },
        arrows: { to: { enabled: false } }, selectionWidth: 1, title: undefined };
    }
    if (e.type === 'category') {
      return { id: e.id, from: e.from, to: e.to, color: { color: P.separator, highlight: P.text2, hover: P.text2 }, width: 1,
        smooth: { type: 'cubicBezier', roundness: 0.4 }, arrows: { to: { enabled: false } }, selectionWidth: 1 };
    }
    const manual = e.type === 'manual';
    return {
      id: e.id, from: e.from, to: e.to,
      color: manual ? { color: P.warning, highlight: P.warning, hover: P.warning } : { color: alpha(P.accent.startsWith('#') ? P.accent : '#0066cc', 0.55), highlight: P.accent, hover: P.accent },
      width: manual ? 2 : 1.25, dashes: manual ? false : [5, 4],
      smooth: { type: 'curvedCW', roundness: 0.1 }, arrows: { to: { enabled: true, scaleFactor: 0.45 } }, selectionWidth: 2,
    };
  });

  nodesDS = new vis.DataSet(visNodes);
  edgesDS = new vis.DataSet(visEdges);
  if (panelNodeId && !shownIds.has(panelNodeId)) closePanel();
  if (linkSource && !shownIds.has(linkSource)) cancelConnect();
  if (modoGrafo !== 'normal') {
    const estilos = new Map(visNodes.map(n => [n.id, n]));
    espacio = Grafo3D.montar(document.getElementById('graph-container'), {
      modo: modoGrafo, clave: viewKey() + '-' + modoGrafo, paleta: P, todos: rawData.nodes,
      nodos: nodes.map(n => {
        const estilo = estilos.get(n.id);
        return { ...n, label: estilo.label.replaceAll('\n', ' '), color: estilo.color.border,
          grupoColor: colores[categoryIndex(n.group)] };
      }),
      enlaces: edges,
      pulsar: id => onNetworkClick({ nodes: id ? [id] : [] }),
      borrar: pedirBorrado,
      sobre: (node, pos) => node ? showTooltip({ node, pos }) : hideTooltip(),
    });
    terminarDibujo(recuperarFoco);
    return;
  }

  const options = {
    layout: { randomSeed: 42 },
    physics: {
      enabled: true, solver: 'forceAtlas2Based',
      forceAtlas2Based: { gravitationalConstant: -90, centralGravity: 0.008, springLength: 140, springConstant: 0.08, damping: 0.65, avoidOverlap: 0.7 },
      stabilization: { enabled: true, iterations: 400, updateInterval: 30, fit: false },
    },
    interaction: { hover: true, hoverConnectedEdges: true, selectConnectedEdges: false, tooltipDelay: 999999, keyboard: { enabled: true, bindToWindow: false }, zoomView: true, dragView: true, dragNodes: true },
    manipulation: { enabled: false },
  };

  network = new vis.Network(document.getElementById('graph-container'), { nodes: nodesDS, edges: edgesDS }, options);
  const red = network;
  const grupos = new Map(nodes.filter(n => n.depth === 0).map(n => [n.group, { raiz: n, miembros: [] }]));
  for (const n of nodes) grupos.get(n.group)?.miembros.push(n.id);
  red.on('beforeDrawing', ctx => dibujarHalos(ctx, red, visNodes, grupos, P));
  red.on('afterDrawing', ctx => rotularGrupos(ctx, red, grupos, font));
  red.on('zoom', hideTooltip);
  document.querySelector('#graph-container canvas').addEventListener('pointerleave', hideTooltip);
  let finished = false;
  const finish = () => {
    if (finished || network !== red) return;
    finished = true;
    network.setOptions({ physics: { enabled: false } });
    const view = keepView || savedView();
    pinnedView = null;
    keepView = null;
    if (view) {
      applyView(view);
      pinnedView = view;
      setTimeout(() => { if (network === red) pinnedView = null; }, 1500);
    }
    // sin vista guardada: encuadre con un mínimo de escala, así se leen los nombres sin acercarse (lo que sobra, se arrastra)
    else network.fit({ animation: false, minZoomLevel: isPhone() ? 0.4 : 0.6, maxZoomLevel: 1.2 });
    terminarDibujo(recuperarFoco);
  };
  network.on('stabilizationIterationsDone', finish);
  if (!nodesDS.get().some(n => n.physics !== false)) finish();
  setTimeout(finish, 2500);
  network.on('hoverNode', showTooltip);
  network.on('blurNode', hideTooltip);
  network.on('dragStart', hideTooltip);
  network.on('dragEnd', (p) => { (p.nodes || []).forEach((id) => movedNodes.add(id)); if (!(p.nodes || []).length) userMovedView(); });
  network.on('zoom', userMovedView);
  // vis-network avisa del cambio de tamaño antes de reescalar: se reaplica justo después
  network.on('resize', () => queueMicrotask(() => { if (pinnedView && network) applyView(pinnedView); }));
  network.on('animationFinished', saveView);
  network.on('click', onNetworkClick);
  network.on('oncontext', onRightClick);
}

function terminarDibujo(recuperarFoco) {
  if (recuperarFoco && document.activeElement === document.body) document.querySelector('#graph-container [tabindex]')?.focus();
  showLoading(false);
  buildLegend();
  updateStats();
  labelCanvas();
  renderNodeList();
  actualizarSeleccion();
}

// El halo se dibuja en coordenadas del mapa, por debajo de los trazos y sin tocar la física.
function dibujarHalos(ctx, red, nodos, grupos, P) {
  const pos = red.getPositions();
  const escala = red.getScale();
  ctx.save();
  function halo(p, color, radio, intensidad) {
    const luz = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, radio);
    luz.addColorStop(0, color);
    luz.addColorStop(1, alpha(color, 0));
    ctx.fillStyle = luz;
    ctx.globalAlpha = intensidad;
    ctx.fillRect(p.x - radio, p.y - radio, radio * 2, radio * 2);
  }
  // En la vista de conjunto se distinguen los anillos del diseño automático.
  // Evitar círculos enormes si se han arrastrado notas fuera del grupo.
  if (escala < 0.8) {
    for (const { raiz, miembros } of grupos.values()) {
      const p = pos[raiz.id];
      if (!p || miembros.length < 2) continue;
      let radio = 0;
      for (const id of miembros) {
        const q = pos[id];
        if (q) radio = Math.max(radio, Math.hypot(p.x - q.x, p.y - q.y));
      }
      if (radio * escala > 380 || radio > 220 * Math.sqrt(miembros.length)) continue;
      const color = nodesDS.get(raiz.id).color.border;
      halo(p, color, radio * 1.35, 0.18);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.26;
      ctx.lineWidth = 1 / escala;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radio + 10 / escala, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  for (const n of nodos) {
    const p = pos[n.id];
    if (!p) continue;
    if (n.type === 'category') halo(p, n.color.border, 110, 0.22);
    else if (escala < 0.8) {
      ctx.fillStyle = n.color.border;
      ctx.globalAlpha = 0.16;
      ctx.beginPath();
      ctx.arc(p.x, p.y, n.size + 4 / escala, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  if (haloActivo) {
    const { id, vecinos, fuerza } = haloActivo;
    for (const otro of [id, ...vecinos]) {
      const p = pos[otro];
      if (!p) continue;
      const principal = otro === id;
      const radio = (principal ? 23 : 17) + 4 / escala;
      halo(p, P.accent, radio * (2 + fuerza), fuerza * (principal ? 0.8 : 0.48));
      ctx.globalAlpha = fuerza * (principal ? 1 : 0.7);
      ctx.strokeStyle = P.accent;
      ctx.lineWidth = (principal ? 2 : 1) / escala;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radio, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Al alejarse, vis reduce también el texto. Mantener una referencia legible por grupo.
function rotularGrupos(ctx, red, grupos, font) {
  const escala = red.getScale();
  if (escala >= 0.6) return;
  ctx.save();
  ctx.scale(1 / escala, 1 / escala);
  ctx.font = '600 12px ' + font.face;
  ctx.textAlign = 'center';
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = font.strokeColor;
  ctx.fillStyle = font.color;
  const cajas = [];
  for (const { raiz } of grupos.values()) {
    const p = red.getPosition(raiz.id);
    const x = p.x * escala, y = p.y * escala - 16 * escala - 5;
    const texto = raiz.label.length > 32 ? raiz.label.slice(0, 30) + '…' : raiz.label;
    const w = ctx.measureText(texto).width / 2 + 5;
    if (cajas.some(c => Math.abs(c.x - x) < c.w + w && Math.abs(c.y - y) < 18)) continue;
    cajas.push({ x, y, w });
    ctx.strokeText(texto, x, y);
    ctx.fillText(texto, x, y);
  }
  ctx.restore();
}

function actualizarSeleccion(cambioFicha = true) {
  const elegido = linkSource || panelNodeId;
  if (espacio) return espacio.seleccionar(elegido);
  if (!network) return;
  if (cambioFicha) network.selectNodes(elegido && nodesDS.get(elegido) ? [elegido] : []);
  const id = sobreNodo || (elegido && nodesDS.get(elegido) ? elegido : null);
  if ((id && id === haloActivo?.id && !haloActivo.saliendo) || (!id && !haloActivo)) return;
  cancelarHalo?.();
  if (id && id !== haloActivo?.id) haloActivo = { id, vecinos: network.getConnectedNodes(id), fuerza: 0 };
  haloActivo.saliendo = !id;
  const inicial = haloActivo.fuerza;
  let t = 0;
  const paso = dt => {
    t = Mov.reduce() ? 1 : Math.min(1, t + dt / 0.18);
    haloActivo.fuerza = inicial + ((id ? 1 : 0) - inicial) * frena(t);
    if (!id && t === 1) haloActivo = null;
    network.redraw();
    return t < 1;
  };
  if (Mov.reduce()) paso(0); else cancelarHalo = Mov.loop(paso);
}

document.querySelectorAll('.chip[data-status]').forEach(c => c.addEventListener('click', () => setStatusFilter(c.dataset.status)));
function setStatusFilter(status) {
  statusFilter = status;
  document.querySelectorAll('.chip[data-status]').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.status === status)));
  showLoading(true);
  renderGraph();
}
function setColorMode(mode) {
  colorMode = mode;
  document.getElementById('viewBtnStatus').setAttribute('aria-pressed', String(mode === 'status'));
  document.getElementById('viewBtnStale').setAttribute('aria-pressed', String(mode === 'stale'));
  renderGraph();
}
function toggleOrphanHighlight() {
  orphanHighlight = !orphanHighlight;
  document.getElementById('chipOrphans').setAttribute('aria-pressed', String(orphanHighlight));
  renderGraph();
}

function wrapLabel(label) {
  if (!label || label.length <= 18) return label;
  const lines = [];
  let cur = '';
  for (const w of label.split(' ')) {
    if ((cur + w).trim().length > 18) { lines.push(cur.trim()); cur = w + ' '; } else cur += w + ' ';
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines.join('\n');
}

/* ============================================================
   TOOLTIP
   ============================================================ */
function showTooltip(params) {
  const node = rawData.nodes.find(n => n.id === params.node);
  if (!node) return;
  sobreNodo = node.id;
  if (network) actualizarSeleccion(false);
  const linkedIds = rawData.edges.filter(e => (e.from === node.id || e.to === node.id) && e.type !== 'category').map(e => e.from === node.id ? e.to : e.from);
  const linked = linkedIds.slice(0, 5).map(id => rawData.nodes.find(n => n.id === id)?.label).filter(Boolean);
  const tt = document.getElementById('node-tooltip');
  const status = node.status || 'por-escribir';
  document.getElementById('tt-title').innerHTML = node.type === 'note'
    ? `<span class="status-dot" data-status="${status}"></span>${node.encrypted ? icon('lock', 'icon-sm') : ''}${escapeHtml(node.label)}`
    : escapeHtml(node.label);
  document.getElementById('tt-cat').textContent = node.type === 'note' ? (node.group || '')
    : collapsedCats.has(node.id) ? 'Categoría plegada · clic para desplegar' : 'Categoría · clic para plegar';
  const meta = [];
  if (node.type === 'note') {
    if (node.due_flashcards > 0) meta.push(`${node.due_flashcards} flashcard${node.due_flashcards > 1 ? 's' : ''} pendiente${node.due_flashcards > 1 ? 's' : ''}`);
    if (node.last_reviewed) meta.push('Repasada ' + timeAgo(node.last_reviewed));
  }
  document.getElementById('tt-meta').textContent = meta.join(' · ');
  document.getElementById('tt-links').textContent = linked.length ? '→ ' + linked.join(', ') + (linkedIds.length > 5 ? '…' : '') : '';
  const pos = params.pos || network.canvasToDOM(network.getPosition(params.node));
  const stage = document.querySelector('.graph-stage').getBoundingClientRect();
  tt.hidden = false;
  const x = pos.x + tt.offsetWidth + 24 > stage.width ? pos.x - tt.offsetWidth - 16 : pos.x + 16;
  tt.style.left = Math.max(8, Math.min(x, stage.width - tt.offsetWidth - 8)) + 'px';
  tt.style.top = Math.max(8, Math.min(pos.y - 16, stage.height - tt.offsetHeight - 8)) + 'px';
  tt.classList.add('show');
}
function hideTooltip() {
  if (!sobreNodo) return;
  sobreNodo = null;
  if (network) actualizarSeleccion(false);
  const tt = document.getElementById('node-tooltip');
  tt.classList.remove('show');
  setTimeout(() => { if (!tt.classList.contains('show')) tt.hidden = true; }, 150);
}

/* ============================================================
   CLICS
   ============================================================ */
function onNetworkClick(params) {
  if (!params.nodes.length) { closePanel(); return; }
  const nodeId = params.nodes[0];
  const node = rawData.nodes.find(n => n.id === nodeId);
  if (node?.type === 'category' && !editMode) {
    // El segundo clic de un doble clic no la vuelve a desplegar (antes: plegar y desplegar de golpe)
    if (lastToggle.id === nodeId && Date.now() - lastToggle.at < 450) return;
    lastToggle = { id: nodeId, at: Date.now() };
    toggleCategoryCollapse(nodeId);
    return;
  }
  if (editMode && (ctrlDown || linkSource) && node?.type === 'note') {
    if (!linkSource) {
      linkSource = nodeId;
      actualizarSeleccion();
      refreshEditBanner();
    } else if (linkSource !== nodeId) {
      createEdge(linkSource, nodeId);
      linkSource = null;
      actualizarSeleccion();
      refreshEditBanner();
    }
    return;
  }
  if (node?.type === 'note') openPanel(node);
}

function getDescendantIds(catId) {
  const children = rawData.edges.filter(e => e.from === catId && e.type === 'category').map(e => e.to);
  return children.reduce((acc, c) => [...acc, c, ...getDescendantIds(c)], []);
}
let lastToggle = { id: null, at: 0 };
/* Plegar y desplegar como un mapa mental: al desplegar, las notas salen de su categoría hasta su sitio una tras otra
   (con fundido y frenando suave, sin rebote); al plegar, vuelven a ella y se desvanecen antes de ocultarse. Las líneas
   las siguen solas (vis las dibuja entre los nodos). Lo que no tiene posición lo sigue colocando la física. */
const MAPA = { salir: 420, volver: 220, cascada: 18, cascadaMax: 260 };
let plegando = false;
const frena = (t) => 1 - Math.pow(1 - t, 4);
function moverNodos(ids, origen, { hacia, ms, alFinal, destinoFijo, opacidad }) {
  // opacidad: la de cada nodo en reposo (las notas van al 0,88; con filtro de etiqueta, atenuadas)
  const base = opacidad || Object.fromEntries(nodesDS.get(ids).map((n) => [n.id, n.opacity ?? 1]));
  // hacia = 'fuera': de la categoría a su sitio; 'dentro': de su sitio a la categoría
  const red = network;
  const destino = destinoFijo || network.getPositions(ids);  // al salir, el sitio se lee antes de llevarlos al origen
  const t0 = performance.now();
  posicionesEnTransito = destino;
  const retraso = (i) => Math.min(i * MAPA.cascada, MAPA.cascadaMax);
  const paso = (now) => {
    if (red !== network) return;
    let quedan = false;
    nodesDS.update(ids.map((id, i) => {
      const k = Math.max(0, Math.min(1, (now - t0 - (hacia === 'fuera' ? retraso(i) : 0)) / ms));
      if (k < 1) quedan = true;
      const e = hacia === 'fuera' ? frena(k) : k * k;
      const desde = hacia === 'fuera' ? origen : destino[id], hasta = hacia === 'fuera' ? destino[id] : origen;
      return { id, x: desde.x + (hasta.x - desde.x) * e, y: desde.y + (hasta.y - desde.y) * e, opacity: base[id] * (hacia === 'fuera' ? Math.min(1, e * 1.4) : 1 - e), physics: false };
    }));
    if (quedan) requestAnimationFrame(paso);
    else if (alFinal) alFinal();
    else posicionesEnTransito = null;
  };
  requestAnimationFrame(paso);
}
function toggleCategoryCollapse(catId) {
  if (plegando) return;
  const desplegar = collapsedCats.has(catId);
  const origen = network?.getPositions([catId])[catId];
  if (!network || !origen || Mov.reduce()) {
    if (desplegar) collapsedCats.delete(catId); else collapsedCats.add(catId);
    renderGraph();
    return;
  }
  if (!desplegar) {
    // Plegar: lo que se ve de dentro vuelve a la categoría y, después, se oculta
    const visibles = new Set(nodesDS.getIds());
    const dentro = getDescendantIds(catId).filter((id) => visibles.has(id));
    if (!dentro.length) { collapsedCats.add(catId); renderGraph(); return; }
    plegando = true;
    moverNodos(dentro, origen, { hacia: 'dentro', ms: MAPA.volver, alFinal: () => {
      plegando = false;
      collapsedCats.add(catId);
      renderGraph();
    } });
    return;
  }
  // Desplegar: se repinta con todo en su sitio y lo nuevo sale de la categoría
  const antes = new Set(nodesDS.getIds());
  collapsedCats.delete(catId);
  renderGraph();
  const nuevos = nodesDS.get({ filter: (n) => !antes.has(n.id) && n.physics === false }).map((n) => n.id);
  if (!nuevos.length) return;
  // Primero en la categoría (invisibles), y en el siguiente cuadro empiezan a salir
  const sitio = network.getPositions(nuevos);
  const opacidad = Object.fromEntries(nodesDS.get(nuevos).map((n) => [n.id, n.opacity ?? 1]));
  nodesDS.update(nuevos.map((id) => ({ id, x: origen.x, y: origen.y, opacity: 0 })));
  moverNodos(nuevos, origen, { hacia: 'fuera', ms: MAPA.salir, alFinal: null, destinoFijo: sitio, opacidad });
}
async function onRightClick(params) {
  params.event.preventDefault();
  if (!editMode) return;
  pedirBorrado(network.getEdgeAt(params.pointer.DOM));
}
async function pedirBorrado(edgeId) {
  if (!editMode) return;
  const edge = edgeId != null && rawData.edges.find(e => e.id === edgeId);
  if (!edge || edge.type === 'category') return;
  if (await uiConfirm('¿Eliminar esta conexión?', '', { confirmLabel: 'Eliminar', danger: true })) deleteEdge(edgeId);
}

/* ============================================================
   PANEL DE NOTA
   ============================================================ */
function openPanel(node) {
  panelNodeId = node.id;
  actualizarSeleccion();
  const status = node.status || 'por-escribir';
  document.getElementById('panel-status').dataset.status = status;
  document.getElementById('panel-status-label').textContent = STATUS_LABELS[status] || '';
  document.getElementById('panel-title').textContent = node.label;
  document.getElementById('panel-cat').textContent = node.group || '';
  document.getElementById('panel-lock').hidden = !node.encrypted;
  const fc = document.getElementById('panel-fc');
  fc.hidden = !(node.due_flashcards > 0);
  fc.textContent = `${node.due_flashcards} flashcard(s) pendiente(s) de repaso`;
  document.getElementById('panel-link').href = `/?note=${encodeURIComponent(node.id)}`;
  const links = linksOf(node.id);
  document.getElementById('panel-links').hidden = !links.length;
  document.getElementById('panel-links-list').innerHTML = links.map((l) => `<li><button type="button" class="panel-link-btn" data-node="${escapeHtml(l.node.id)}">
      <span class="status-dot" data-status="${l.node.status || 'por-escribir'}" aria-hidden="true"></span><span class="grow">${escapeHtml(l.node.label)}</span>
      <span class="tiny subtle">${l.out ? 'enlaza a' : 'enlazada desde'}${l.manual ? ' · manual' : ''}</span></button></li>`).join('');
  markListCurrent();
  document.getElementById('panel-connect-btn').hidden = !editMode;
  updatePinButton(node);
  document.getElementById('node-panel').hidden = false;
}
function closePanel() {
  const panel = document.getElementById('node-panel');
  const hadFocus = panel.contains(document.activeElement);  // con teclado: el foco vuelve a la fila de la lista
  panel.hidden = true;
  panelNodeId = null;
  actualizarSeleccion();
  markListCurrent();
  if (hadFocus) (panelReturn?.isConnected ? panelReturn : document.getElementById('btnList')).focus();
  panelReturn = null;
}
function startConnectFrom() {
  if (!panelNodeId) return;
  linkSource = panelNodeId;
  closePanel();
  refreshEditBanner();
}
function cancelConnect() {
  linkSource = null;
  actualizarSeleccion();
  refreshEditBanner();
}
function refreshEditBanner() {
  const banner = document.getElementById('editBanner');
  banner.hidden = !editMode;
  if (!editMode) return;
  banner.innerHTML = linkSource
    ? `<strong>Nota de origen elegida.</strong><span>Toca la nota de destino para conectarlas.</span>
       <button type="button" class="btn btn-sm btn-ghost" data-call="cancelConnect">Cancelar</button>`
    : `<strong>Modo edición</strong><span>${modoGrafo === 'normal' ? 'Arrastra notas para moverlas' : 'Arrastra para girar'} · <kbd>Ctrl</kbd> + clic en dos notas para conectarlas · clic derecho en una conexión para borrarla</span>`;
}

function toggleEditMode() {
  editMode = !editMode;
  const btn = document.getElementById('btnEdit');
  btn.setAttribute('aria-pressed', String(editMode));
  btn.classList.toggle('btn-tinted', editMode);
  btn.classList.toggle('btn-ghost', !editMode);
  if (!editMode) cancelConnect();
  document.getElementById('panel-connect-btn').hidden = !editMode;
  refreshEditBanner();
}
document.addEventListener('keydown', e => { if (e.key === 'Control' || e.key === 'Meta') ctrlDown = true; if (e.key === 'Escape' && linkSource) cancelConnect(); });
document.addEventListener('keyup', e => { if (e.key === 'Control' || e.key === 'Meta') ctrlDown = false; });

/* ============================================================
   API
   ============================================================ */
async function createEdge(source, target) {
  await api('/api/graph/edges', { method: 'POST', body: { source, target } });
  const tempId = `m-${source}-${target}-${Date.now()}`;
  rawData.edges.push({ id: tempId, from: source, to: target, type: 'manual' });
  renderGraph();
  if (panelNodeId) openPanel(rawData.nodes.find(n => n.id === panelNodeId));
  toast('Notas conectadas');
}
async function deleteEdge(edgeId) {
  const edge = rawData.edges.find(e => e.id === edgeId);
  if (!edge) return;
  await api('/api/graph/edges', { method: 'DELETE', body: { source: edge.from, target: edge.to } });
  rawData.edges = rawData.edges.filter(e => e.id !== edgeId);
  renderGraph();
  if (panelNodeId) openPanel(rawData.nodes.find(n => n.id === panelNodeId));
  toast('Conexión eliminada');
}
async function saveLayout() {
  if (!network) return;
  const nodes = Object.entries({ ...network.getPositions(), ...posicionesEnTransito }).map(([id, pos]) => ({ id, x: Math.round(pos.x), y: Math.round(pos.y) }));
  const btn = document.getElementById('btnSave');
  btn.classList.add('is-loading');
  try {
    const fijados = [...movedNodes];
    await api('/api/graph/layout', { method: 'POST', body: { nodes, edges: [], fijados } });
    fijados.forEach((id) => { const n = rawData.nodes.find((x) => x.id === id); if (n) n.fijado = true; });
    movedNodes.clear();
    toast('Posiciones guardadas');
  } finally {
    btn.classList.remove('is-loading');
  }
}
async function resetLayout() {
  if (!network) return;
  const ok = await uiConfirm('Recolocar el grafo', 'Las notas se moverán con la física. Las posiciones guardadas no cambian hasta que pulses Guardar.', { confirmLabel: 'Recolocar' });
  if (!ok) return;
  nodesDS.update(nodesDS.get().map(n => ({ id: n.id, physics: true })));
  network.setOptions({ physics: { enabled: true } });
  const red = network;
  setTimeout(() => { if (red === network) red.setOptions({ physics: { enabled: false } }); }, 4000);
}

/* ============================================================
   LEYENDA Y ESTADÍSTICAS
   ============================================================ */
function buildLegend() {
  const legend = document.getElementById('legend');
  const cats = [...new Set(rawData.nodes.filter(n => n.type === 'category' && n.depth === 0).map(n => n.label))];
  legend.innerHTML =
    cats.map(c => `<span class="legend-item"><span class="legend-swatch" style="background:${categoryColor(c)};border-radius:3px"></span>${escapeHtml(c)}</span>`).join('') +
    '<span class="legend-sep"></span>' +
    Object.entries(STATUS_LABELS).map(([k, label]) => `<span class="legend-item"><span class="status-dot" data-status="${k}"></span>${label}${k === 'indice' ? ' (rombo)' : ''}</span>`).join('') +
    '<span class="legend-grow"></span>' +
    `<span class="legend-item"><svg width="24" height="6" aria-hidden="true"><line x1="0" y1="3" x2="24" y2="3" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5,4" style="color:var(--accent)"/></svg>Enlace [[ ]]</span>
     <span class="legend-item"><svg width="24" height="6" aria-hidden="true"><line x1="0" y1="3" x2="24" y2="3" stroke="currentColor" stroke-width="2" style="color:var(--warning)"/></svg>Manual</span>`;
}
function updateStats() {
  const notes = nodesDS ? nodesDS.get().filter(n => n.type === 'note').length : 0;
  const links = rawData.edges.filter(e => e.type !== 'category').length;
  const total = rawData.nodes.filter(n => n.type === 'note').length;
  document.getElementById('stats').textContent = `${notes}${notes !== total ? ' de ' + total : ''} notas · ${links} conexiones`;
}


initGraph();
document.addEventListener('themechange', () => { if (network || espacio) renderGraph(); });


/* ============================================================
   GRAFO AUTOMÁTICO (servidor: app/graph_layout.py) · fijar nodos · deshacer
   ============================================================ */
function updatePinButton(node) {
  const b = document.getElementById('panel-pin-btn');
  b.setAttribute('aria-pressed', String(!!node.fijado));
  document.getElementById('panel-pin-label').textContent = node.fijado ? 'Soltar posición' : 'Fijar posición';
}
async function togglePin() {
  const node = rawData.nodes.find((n) => n.id === panelNodeId);
  if (!node) return;
  node.fijado = !node.fijado;
  if (node.fijado && network) { const p = network.getPositions([node.id])[node.id]; if (p) await api('/api/graph/layout', { method: 'POST', body: { nodes: [{ id: node.id, x: Math.round(p.x), y: Math.round(p.y) }], edges: [] }, quiet: true }); }
  await api('/api/graph/fijar', { method: 'POST', body: { id: node.id, fijado: node.fijado } });
  movedNodes.delete(node.id);
  nodesDS.update({ id: node.id, shapeProperties: node.fijado ? { borderDashes: [3, 3] } : { borderDashes: false } });
  updatePinButton(node);
  toast(node.fijado ? 'Posición fijada: «Generar automático» puede respetarla' : 'Posición suelta', { type: 'info' });
}

async function openAutoLayout() {
  if (!rawData.nodes.length) return;
  const fijados = rawData.nodes.filter((n) => n.fijado).length + movedNodes.size;
  let dlg = document.getElementById('autoDialog');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'autoDialog';
    dlg.className = 'modal modal-sm';
    dlg.setAttribute('aria-labelledby', 'autoTitle');
    dlg.innerHTML = `<div class="modal-header"><h2 id="autoTitle">Generar grafo automático</h2>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body stack">
        <p>Se recolocan todos los nodos: la categoría mayor en el centro, las demás a su alrededor (cuanto más grande, más cerca), subcategorías en anillos por profundidad y las notas sin categoría en el anillo exterior.</p>
        <label class="check"><input type="checkbox" class="checkbox" id="autoRespect"><span><strong>Respetar nodos fijados</strong><br><span class="small muted" id="autoRespectHint"></span></span></label>
        <p class="small muted">Podrás deshacerlo con «Deshacer recolocado».</p></div>
      <div class="modal-footer"><span class="spacer"></span><button type="button" class="btn" data-close>Cancelar</button>
        <button type="button" class="btn btn-primary" id="autoGo">${icon('sparkles', 'icon-sm')}Generar</button></div>`;
    document.body.appendChild(dlg);
    wireAllDialogs();
    dlg.querySelector('#autoGo').addEventListener('click', () => { const r = dlg.querySelector('#autoRespect').checked; closeModal(dlg); runAutoLayout(r); });
  }
  dlg.querySelector('#autoRespect').checked = fijados > 0;
  dlg.querySelector('#autoRespect').disabled = fijados === 0;
  dlg.querySelector('#autoRespectHint').textContent = fijados ? `${fijados} ${fijados === 1 ? 'nodo fijado' : 'nodos fijados'} (arrastrados y guardados, o fijados desde su ficha) conservan su sitio.` : 'Aún no hay nodos fijados: arrastra uno y guarda las posiciones, o fíjalo desde su ficha.';
  openModal(dlg);
}

async function runAutoLayout(respetar) {
  const btn = document.getElementById('btnAuto');
  btn.classList.add('is-loading');
  try {
    if (respetar && movedNodes.size) await saveLayout();   // lo arrastrado pasa a fijado antes de recolocar
    const r = await api('/api/graph/auto', { method: 'POST', body: { respetar_fijados: respetar } });
    posicionesPlanas.clear();
    rawData.hay_deshacer = true;
    animateTo(r.posiciones);
    rawData.nodes.forEach((n) => { const p = r.posiciones[n.id]; if (p) { n.x = p.x; n.y = p.y; } if (!respetar) n.fijado = false; });
    if (!respetar) movedNodes.clear();
    document.getElementById('btnAutoUndo').hidden = modoGrafo !== 'normal';
    toast(`Grafo recolocado (${r.total} nodos)`, { action: { label: 'Deshacer', onClick: undoAutoLayout }, duration: 8000 });
  } finally { btn.classList.remove('is-loading'); }
}

/* Movimiento suave de todos los nodos visibles a sus nuevas posiciones y encuadre final */
function animateTo(targets) {
  if (!network) return;
  network.setOptions({ physics: { enabled: false } });
  const desde = network.getPositions();
  const ids = Object.keys(desde).filter((id) => targets[id]);
  const red = network;
  posicionesEnTransito = targets;
  const dur = Mov.reduce() ? 0 : 550;
  const t0 = performance.now();
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const paso = (now) => {
    if (network !== red) return;
    const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = ease(k);
    nodesDS.update(ids.map((id) => ({ id, x: desde[id].x + (targets[id].x - desde[id].x) * e, y: desde[id].y + (targets[id].y - desde[id].y) * e, physics: false })));
    if (k < 1) requestAnimationFrame(paso); else { posicionesEnTransito = null; fitAll(); updateStats(); }
  };
  requestAnimationFrame(paso);
}

async function undoAutoLayout() {
  try { await api('/api/graph/auto/deshacer', { method: 'POST' }); } catch { return; }
  toast('Posiciones anteriores restauradas', { type: 'info' });
  cancelarHalo?.();
  posicionesEnTransito = null;
  network?.destroy();
  network = null;
  posicionesPlanas.clear();
  movedNodes.clear();
  await initGraph();
}


/* ============================================================
   ALTERNATIVA ACCESIBLE AL LIENZO (U-3)
   El lienzo de vis-network no se puede recorrer con el teclado ni leer: lleva nombre y, al lado, una lista de las notas
   que se ven (con los mismos filtros). Elegir una la centra en el grafo y abre su ficha, que dice con qué conecta.
   ============================================================ */
const foldText = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function linksOf(id) {
  return rawData.edges.filter((e) => e.type !== 'category' && (e.from === id || e.to === id))
    .map((e) => ({ node: rawData.nodes.find((n) => n.id === (e.from === id ? e.to : e.from)), out: e.from === id, manual: e.type === 'manual' }))
    .filter((l) => l.node && l.node.type === 'note')
    .sort((a, b) => a.node.label.localeCompare(b.node.label, 'es'));
}
function labelCanvas() {
  const el = document.querySelector('#graph-container .vis-network');
  if (!el) return;
  const notes = nodesDS ? nodesDS.get().filter((n) => n.type === 'note').length : 0;
  const links = rawData.edges.filter((e) => e.type !== 'category').length;
  el.setAttribute('role', 'application');
  el.setAttribute('aria-label', `Mapa de notas: ${notes} notas y ${links} conexiones. Flechas para desplazarte, + y − para acercar. `
    + 'Para recorrer las notas una a una, usa el botón «Lista».');
}
function renderNodeList() {
  const box = document.getElementById('node-list-body');
  if (!box || document.getElementById('node-list').hidden) return;
  const q = foldText(document.getElementById('node-list-q').value.trim());
  const shown = new Set(nodesDS ? nodesDS.getIds() : []);
  const conexiones = new Map();
  for (const { from, to, type } of rawData.edges) {
    if (type === 'category') continue;
    conexiones.set(from, (conexiones.get(from) || 0) + 1);
    if (from !== to) conexiones.set(to, (conexiones.get(to) || 0) + 1);
  }
  const notes = rawData.nodes.filter((n) => n.type === 'note' && shown.has(n.id)
    && (!q || foldText(`${n.label} ${n.group || ''}`).includes(q)));
  document.getElementById('node-list-count').textContent = `${notes.length} ${notes.length === 1 ? 'nota' : 'notas'}`;
  if (!notes.length) {
    box.innerHTML = stateView({ kind: 'no-results', title: q ? 'Ninguna nota con ese texto' : 'Ninguna nota con estos filtros', compact: true });
    return;
  }
  const groups = Object.create(null);
  notes.forEach((n) => (groups[n.group || 'Sin categoría'] ||= []).push(n));
  box.innerHTML = Object.keys(groups).sort((a, b) => a.localeCompare(b, 'es')).map((g) => `<section class="node-list-section" aria-label="${escapeHtml(g)}">
      <h3 class="node-list-group"><span class="legend-swatch" style="background:${categoryColor(g)}" aria-hidden="true"></span>${escapeHtml(g)}
        <span class="tiny subtle tabular">${groups[g].length}</span></h3>
      <ul class="node-list-items">${groups[g].sort((a, b) => a.label.localeCompare(b.label, 'es')).map((n) => {
        const k = conexiones.get(n.id) || 0;
        return `<li><button type="button" class="node-list-item" data-node="${escapeHtml(n.id)}">
          <span class="status-dot" data-status="${n.status || 'por-escribir'}" aria-hidden="true"></span>
          <span class="grow">${n.encrypted ? icon('lock', 'icon-sm') + ' ' : ''}${escapeHtml(n.label)}<span class="sr-only">, ${STATUS_LABELS[n.status || 'por-escribir']}</span></span>
          ${k ? `<span class="tiny subtle tabular">${k} ${k === 1 ? 'conexión' : 'conexiones'}</span>` : ''}</button></li>`;
      }).join('')}</ul></section>`).join('');
  markListCurrent();
}
function markListCurrent() {
  document.querySelectorAll('#node-list [data-node]').forEach((b) => {
    if (b.dataset.node === panelNodeId) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
}
function toggleNodeList() {
  const box = document.getElementById('node-list');
  const open = box.hidden;
  box.hidden = !open;
  document.getElementById('btnList').setAttribute('aria-expanded', String(open));
  if (open) { renderNodeList(); document.getElementById('node-list-q').focus(); } else document.getElementById('btnList').focus();
}
function goToNode(id, from) {
  const node = rawData.nodes.find((n) => n.id === id);
  if (!node) return;
  if (linkSource && linkSource !== id) {
    onNetworkClick({ nodes: [id] });
    return;
  }
  espacio?.centrar(id);
  if (network && nodesDS?.get(id)) {
    const still = Mov.reduce();
    network.focus(id, { scale: Math.max(network.getScale(), 1), animation: still ? false : { duration: 400, easingFunction: 'easeInOutQuad' } });
  }
  openPanel(node);
  // desde la lista, el foco vuelve a esa fila al cerrar; de conexión en conexión se conserva la de origen
  if (from?.closest('#node-list')) panelReturn = from;
  document.getElementById('panel-title').focus();
}
document.getElementById('node-list-q').addEventListener('input', renderNodeList);
document.addEventListener('click', (e) => {
  const b = e.target.closest('#node-list [data-node], #panel-links [data-node]');
  if (b) goToNode(b.dataset.node, b);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (document.getElementById('node-panel').contains(document.activeElement)) { e.preventDefault(); closePanel(); }
  else if (document.getElementById('node-list').contains(document.activeElement)) {
    e.preventDefault();
    if (e.target.id === 'node-list-q' && e.target.value) { e.target.value = ''; renderNodeList(); } else toggleNodeList();
  }
});
