/* ==========================================================================
   rutas-lienzo.js — los nodos de una hoja de ruta en el tablero del Inbox (window.RutaLienzo)

   board.js dibuja tres tipos de nodo propios: 'ruta' (cabecera del canal), 'rama' (un bloque, que es un contenedor) y
   'video'. En el tablero solo se guarda qué son y dónde están; el título, el número, el progreso y el estado salen de la
   hoja (Rutas.hoja), así que cambian solos. Aquí está su HTML, sus acciones, sus animaciones y cómo se exportan.
   ========================================================================== */
(function () {
  'use strict';
  const TIPOS = new Set(['ruta', 'rama', 'video']);
  const CABECERA = 100;         // alto de la cabecera de un bloque (app/ruta_lienzo.py)
  const REFRESCO_MS = 60e3;     // con la hoja a la vista, por si la extensión marca algo en otra ventana
  const es = (n) => TIPOS.has(n.kind);
  const hoja = (n) => window.Rutas?.hoja(n.ruta);
  const esc = (t) => escapeHtml(t ?? '');
  const video = (n) => hoja(n)?.videos.find((v) => v.id === n.video);
  const rama = (n) => hoja(n)?.ramas.find((r) => r.id === n.rama);
  const pct = (x) => (x?.total ? Math.round((x.vistos / x.total) * 1000) / 10 : 0);
  let rutaId = null, refrescar = () => {};

  // Lo que cambia sin que cambie el tablero: board.js repinta el nodo cuando cambia esta firma
  function firma(n) {
    const h = hoja(n);
    if (!h) return '|sin';
    if (n.kind === 'ruta') return `|${h.titulo}${h.vistos}/${h.total}${h.ramas.length}${h.imagen}${h.a_mano}`;
    if (n.kind === 'rama') { const r = rama(n); return r ? `|${r.nombre}${r.vistos}/${r.total}${r.siguiente}${r.siguiente_necesita.join()}` : '|no'; }
    const v = video(n);
    return v ? `|${v.titulo}${v.num}${v.estado}${v.miniatura}${v.url}${rama(n)?.color}${rama(n)?.siguiente === v.id}` : '|no';
  }
  const barra = (n, x, color) => `<span class="rl-bar" data-pct="${pct(x)}"><span style="width:${pct(x)}%${color ? `;background:${color}` : ''}"></span></span>`;

  function html(n) {
    const h = hoja(n);
    if (n.kind === 'ruta') {
      return `${h?.imagen?.startsWith('/static/') ? `<img class="rl-avatar" src="${esc(h.imagen)}" alt="" draggable="false">` : `<span class="rl-avatar rl-avatar-x">${icon('route')}</span>`}
        <span class="rl-canal"><strong>${esc(h?.titulo || n.text)}</strong>${h ? barra(n, h) : ''}
        <span class="rl-sub tabular">${h ? `<span data-cifra>${h.vistos} de ${h.total} ${h.a_mano ? 'hechos' : 'vistos'}</span> · ${plural(h.ramas.filter((r) => r.id).length, 'rama')}` : 'Hoja de ruta'}</span></span>`;
    }
    if (n.kind === 'rama') {
      const r = rama(n), sig = r?.siguiente && h.videos.find((v) => v.id === r.siguiente);
      const antes = r?.siguiente_necesita.map((id) => h.videos.find((v) => v.id === id)?.titulo).filter(Boolean)[0];
      const pie = !r ? '' : !r.id ? 'Muévelos a una rama desde «Hoja de ruta»' : !r.total ? (h.a_mano ? 'Vacía: añade pasos desde «Hoja de ruta»' : 'Aún sin vídeos') : !sig ? 'Rama completada' : antes ? `Siguiente: ${sig.titulo}. Antes: ${antes}` : `Siguiente: ${sig.titulo}`;
      return `<span class="rl-rama-t"><strong>${esc(r?.nombre || n.text)}</strong>${r ? `<span class="rl-n tabular" data-cifra>${r.vistos} de ${r.total}</span>` : ''}</span>
        ${r?.id ? barra(n, r, r.color) : ''}<span class="rl-pie">${esc(pie)}</span>`;
    }
    const v = video(n), estado = v?.estado || 'pendiente', sig = v && rama(n)?.siguiente === v.id;
    const num = v ? v.num : n.num, paso = v?.tipo === 'paso' || n.video?.startsWith('~');
    const b = (act, on, ic, label) => `<button type="button" tabindex="-1" class="rl-b" data-ruta-act="${act}" data-node="${esc(n.id)}" aria-pressed="${on}" aria-label="${label}" title="${label}">${icon(ic)}</button>`;
    if (paso) {  // un paso escrito a mano: sin miniatura, su número grande en el color de la rama
      return `<span class="rl-min rl-min-paso" style="--rama:${esc(rama(n)?.color || '#89b4fa')}">${icon(v?.url ? 'link' : 'list-checks')}${num ? `<span class="rl-paso-n tabular">${num}</span>` : ''}</span>
      <span class="rl-t">${esc(v?.titulo || n.text)}</span>
      <span class="rl-pie rl-estado"><span class="rl-dot"></span><span class="rl-estado-t">${sig && estado === 'pendiente' ? 'Siguiente' : estado === 'visto' ? 'Hecho' : estado === 'quiero' ? 'Para más tarde' : 'Pendiente'}</span>
        ${v ? b('visto', estado === 'visto', estado === 'visto' ? 'circle-check-big' : 'circle', estado === 'visto' ? 'Marcar como no hecho' : 'Marcar como hecho') : ''}</span>`;
    }
    return `<span class="rl-min">${v?.miniatura ? `<img src="${esc(v.miniatura)}" alt="" decoding="async" draggable="false">` : `<span class="rl-min-x">${icon('youtube')}</span>`}
        ${num ? `<span class="rl-num tabular">${num}</span>` : ''}${v?.duracion_s ? `<span class="rl-dur tabular">${Rutas.duracion(v.duracion_s)}</span>` : ''}</span>
      <span class="rl-t">${esc(v?.titulo || n.text)}</span>
      <span class="rl-pie rl-estado"><span class="rl-dot"></span><span class="rl-estado-t">${sig && estado !== 'quiero' ? 'Siguiente' : Rutas.ESTADOS[estado][0]}</span>
        ${v ? `${estado === 'visto' ? '' : b('quiero', estado === 'quiero', estado === 'quiero' ? 'bookmark-check' : 'bookmark-plus', estado === 'quiero' ? 'Quitar de «Para más tarde»' : 'Quiero verlo')}${b('visto', estado === 'visto', estado === 'visto' ? 'circle-check-big' : 'circle', estado === 'visto' ? 'Marcar como no visto' : 'Marcar como visto')}` : ''}</span>`;
  }
  function clases(n) {
    const v = n.kind === 'video' && video(n), r = n.kind === 'rama' && rama(n);
    return `rl rl-${n.kind}${v?.tipo === 'paso' ? ' is-paso' : ''}${v ? ` is-${v.estado}${rama(n)?.siguiente === v.id ? ' is-siguiente' : ''}` : ''}${r && r.total && r.vistos === r.total ? ' is-completa' : ''}`;
  }
  function etiqueta(n) {
    if (n.kind === 'ruta') { const h = hoja(n); return `Hoja de ruta: ${h ? `${h.titulo}, ${h.vistos} de ${h.total} vistos` : n.text}`; }
    if (n.kind === 'rama') { const r = rama(n); return `Rama: ${r ? `${r.nombre}, ${r.vistos} de ${r.total} vistos` : n.text}`; }
    const v = video(n);
    if (v?.tipo === 'paso') return `Paso${v.num ? ` ${v.num}` : ''}: ${v.titulo} (${v.estado === 'visto' ? 'hecho' : Rutas.ESTADOS[v.estado][0].toLowerCase()})`;
    return `Vídeo${v?.num ? ` ${v.num}` : ''}: ${v?.titulo || n.text}${v ? ` (${Rutas.ESTADOS[v.estado][0].toLowerCase()})` : ''}`;
  }
  const alto = (n) => (n.kind === 'rama' ? Math.min(n.h, CABECERA) : n.h);

  /* ---------- Transiciones: el nodo se repinta entero, así que se anima desde cómo estaba ---------- */
  const previo = new Map();  // id de nodo → { estado, pct, cifra }
  function animar(n, div) {
    const v = n.kind === 'video' ? video(n) : null;
    const bar = div.querySelector('.rl-bar'), cifra = div.querySelector('[data-cifra]');
    const ahora = { estado: v?.estado, pct: bar ? Number(bar.dataset.pct) : null, cifra: cifra?.textContent };
    const antes = previo.get(n.id);
    if (hoja(n)) previo.set(n.id, ahora);
    if (!antes || !window.Mov || Mov.reduce()) return;
    if (bar && antes.pct !== null && antes.pct !== ahora.pct) bar.firstElementChild.animate([{ width: `${antes.pct}%` }, { width: `${ahora.pct}%` }], { duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    if (cifra && antes.cifra && antes.cifra !== ahora.cifra) { cifra.textContent = antes.cifra; Mov.roll(cifra, ahora.cifra); }
    if (v && antes.estado && antes.estado !== ahora.estado) {
      const visto = ahora.estado === 'visto', img = div.querySelector('.rl-min img');
      if (img && (visto || antes.estado === 'visto')) img.animate([{ filter: visto ? 'none' : 'saturate(0.35) brightness(0.6)' }, { filter: visto ? 'saturate(0.35) brightness(0.6)' : 'none' }], { duration: 420, easing: 'ease-out' });
      div.querySelector(`[data-ruta-act="${ahora.estado === 'quiero' ? 'quiero' : 'visto'}"]`)?.animate([{ scale: '0.6' }, { scale: '1' }], { duration: 420, easing: getComputedStyle(document.documentElement).getPropertyValue('--spring-bote').trim() || 'ease-out' });
    }
  }
  // Al abrir la hoja, los bloques aparecen uno tras otro (una vez: el tablero ya se puede usar desde el primer momento)
  function entrada(doc, els, lineas) {
    if (!window.Mov || Mov.reduce()) return;
    const bloques = doc.nodes.filter((n) => n.kind === 'rama').map((n) => n.id);
    const cuando = (n) => (n.kind === 'ruta' ? 0 : 40 + Math.min(Math.max(0, bloques.indexOf(n.kind === 'rama' ? n.id : `ruta_b:${n.rama}`)), 10) * 28);
    doc.nodes.filter(es).forEach((n) => els.get(n.id)?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: cuando(n) + (n.kind === 'video' ? 50 : 0), easing: 'ease-out', fill: 'backwards' }));
    lineas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 340, easing: 'ease-out', fill: 'backwards' });
  }

  /* ---------- Acciones ---------- */
  function accion(b, n) {
    const v = n && video(n);
    if (!v) return;
    const que = b.dataset.rutaAct, a = v.estado === que ? 'pendiente' : que;
    Rutas.marcar(n.ruta, v.id, a).catch(() => {});  // api() ya avisa, y la hoja vuelve a como estaba
  }
  async function marcar(nodos, estado) {
    for (const n of nodos) if (n && video(n) && video(n).estado !== estado) await Rutas.marcar(n.ruta, n.video, estado).catch(() => {});
  }
  // Doble clic o Intro: el vídeo (o el enlace del paso) se abre, un paso sin enlace se renombra, la rama también y la
  // cabecera abre la revisión
  function abrir(n, revisar) {
    const v = n.kind === 'video' && video(n);
    if (v?.tipo === 'paso') { if (v.url) window.open(v.url, '_blank', 'noopener'); else Rutas.renombrarVideo(n.ruta, v); }
    else if (n.kind === 'video') window.open(`https://www.youtube.com/watch?v=${n.video}`, '_blank', 'noopener');
    else if (n.kind === 'rama' && rama(n)?.id) Rutas.renombrar(n.ruta, rama(n));
    else revisar();
  }

  /* ---------- La hoja del tablero abierto ---------- */
  function tablero(doc, alCambiar) {
    refrescar = alCambiar;
    const id = doc.nodes.find((n) => es(n) && n.ruta)?.ruta || null;
    if (id !== rutaId) previo.clear();
    rutaId = id;
    boton();
    if (id) Rutas.cargar(id).catch((e) => { if (e.status === 404 && rutaId === id) { rutaId = null; boton(); } });
    return id;
  }
  function boton() {
    const b = document.getElementById('btnRuta'), h = Rutas.hoja(rutaId);
    if (!b) return;
    b.hidden = !rutaId;
    if (!h) return;
    const n = b.querySelector('[data-ruta-n]'), t = `${h.vistos}/${h.total}`;
    b.setAttribute('aria-label', `Hoja de ruta: ${h.vistos} de ${h.total} vistos. Revisar ramas, orden y dependencias`);
    if (n.textContent !== t) Mov.roll(n, t);
  }
  document.addEventListener('ruta:changed', (e) => { if (e.detail.id === rutaId) { boton(); refrescar(); } });
  onDataChange(/^\/api\/(resources|rutas)/, () => { if (rutaId) Rutas.cargar(rutaId).catch(() => {}); });
  setInterval(() => { if (rutaId && !document.hidden) Rutas.cargar(rutaId).catch(() => {}); }, REFRESCO_MS);

  /* ---------- Exportar: SVG sin HTML, con las miniaturas dentro ---------- */
  const datos = new Map();  // url → data:
  async function precargar(nodos) {
    const urls = new Set(nodos.filter(es).map((n) => (n.kind === 'ruta' ? hoja(n)?.imagen : video(n)?.miniatura)).filter((u) => u?.startsWith('/static/') && !datos.has(u)));
    await Promise.all([...urls].map(async (u) => {
      try {
        const blob = await (await fetch(u)).blob();
        datos.set(u, await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(blob); }));
      } catch { /* sin esa miniatura */ }
    }));
  }
  function aSvg(n, el, partir) {
    const h = hoja(n), g = el('g', {}), texto = '#cdd6f4', suave = '#a6adc8';
    const escribe = (t, x, y, w, fs, { peso = 400, color = texto, max = 1, fin = false } = {}) => {
      const lineas = partir(t, w, fs, peso), t1 = el('text', { 'font-size': fs, 'font-weight': peso, fill: color, 'text-anchor': fin ? 'end' : null }, g);
      lineas.slice(0, max).forEach((l, i) => { el('tspan', { x, y: y + i * fs * 1.3 }, t1).textContent = lineas.length > max && i === max - 1 ? `${l.replace(/.{1,2}$/, '')}…` : l; });
    };
    const img = (u, x, y, w, alto2, r) => {
      const id = `c-${n.id.replace(/[^\w-]/g, '_')}`, clip = el('clipPath', { id }, g);
      el('rect', { x, y, width: w, height: alto2, rx: r }, clip);
      el('image', { href: datos.get(u), x, y, width: w, height: alto2, preserveAspectRatio: 'xMidYMid slice', 'clip-path': `url(#${id})`, ...(u && video(n)?.estado === 'visto' ? { opacity: 0.45 } : {}) }, g);
    };
    const bar = (x, y, w, v, color) => { el('rect', { x, y, width: w, height: 6, rx: 3, fill: '#7f849c', opacity: 0.6 }, g); if (pct(v)) el('rect', { x, y, width: (w * pct(v)) / 100, height: 6, rx: 3, fill: color }, g); };
    if (n.kind === 'ruta') {
      if (datos.get(h?.imagen)) img(h.imagen, 24, (n.h - 92) / 2, 92, 92, 46);
      escribe(h?.titulo || n.text, 140, 56, n.w - 170, 30, { peso: 700 });
      if (h) { bar(140, 74, Math.min(520, n.w - 170), h, '#a6e3a1'); escribe(`${h.vistos} de ${h.total} vistos`, 140, 106, n.w - 170, 15, { color: suave }); }
    } else if (n.kind === 'rama') {
      const r = rama(n);
      escribe(r?.nombre || n.text, 20, 36, n.w - 130, 20, { peso: 650 });
      if (r) escribe(`${r.vistos} de ${r.total}`, n.w - 20, 35, 100, 14, { color: suave, fin: true });
      if (r?.id) bar(20, 50, n.w - 40, r, r.color);
      const sig = h?.videos.find((v) => v.id === r?.siguiente);
      if (sig) escribe(`Siguiente: ${sig.titulo}`, 20, 78, n.w - 40, 13, { color: suave });
    } else {
      const v = video(n), am = (n.w * 112) / 200;
      if (datos.get(v?.miniatura)) img(v.miniatura, 0, 0, n.w, am, 10);
      if (v?.num || n.num) { el('rect', { x: 8, y: 8, width: 26, height: 20, rx: 6, fill: '#11111b', opacity: 0.85 }, g); el('text', { x: 21, y: 22.5, 'font-size': 12, 'font-weight': 700, fill: texto, 'text-anchor': 'middle' }, g).textContent = v?.num || n.num; }
      escribe(v?.titulo || n.text, 10, am + 18, n.w - 20, 13, { peso: 600, max: 3 });
      const c = { visto: '#a6e3a1', quiero: '#f9e2af', pendiente: '#9399b2' }[v?.estado || 'pendiente'];
      el('circle', { cx: 14, cy: n.h - 14, r: 4, fill: c }, g);
      escribe(v ? Rutas.ESTADOS[v.estado][0] : '', 24, n.h - 10, n.w - 40, 11.5, { color: suave });
    }
    return g;
  }

  window.RutaLienzo = { es, firma, html, clases, etiqueta, alto, animar, entrada, accion, marcar, abrir, tablero, precargar, aSvg, color: (n) => (video(n)?.estado === 'visto' ? '#a6e3a1' : null), get ruta() { return rutaId; } };
})();
