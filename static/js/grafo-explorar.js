/* ==========================================================================
   grafo-explorar.js — «Explorar» el grafo: viajes, estadísticas y qué escribir ahora (window.GrafoExplorar)

   El servidor hace las cuentas (app/explorar.py) y aquí cada dato se pulsa y se ve en el grafo: `enfocar` (graph.js)
   destaca unas notas y apaga el resto en las tres vistas. Se carga antes que graph.js y usa sus variables y funciones.
   ========================================================================== */
(function () {
  'use strict';
  const PAUSA = 2600;  // ms en cada nota del viaje: lo que se tarda en leer su frase
  let vista = 'viaje', datos = null, fallo = false;
  let elegido = null;          // clave del dato que se está viendo en el grafo
  const viaje = { a: null, b: null, pasos: null, i: -1, reloj: null, cargando: false, error: '' };  // i = -1: el camino entero
  let pedido = 0;
  const $ = (id) => document.getElementById(id);
  const panel = () => $('explorar');
  const abierto = () => !panel().hidden;
  const nota = (id) => rawData.nodes.find((n) => n.id === id);
  const titulo = (id) => escapeHtml(nota(id)?.label || id);
  const punto = (area) => `<span class="legend-swatch" style="background:${categoryColor(area || 'Sin categoría')}" aria-hidden="true"></span>`;
  const cuenta = (n) => n.type === 'note' && n.status !== 'indice' && n.group !== 'Plantillas';
  const vecinas = (id) => linksOf(id).map((l) => l.node).filter(cuenta).map((n) => n.id);
  const colorTema = (i) => catPalette()[i % 10];
  const pct = (x) => `${Math.round(x * 100)} %`;

  /* ---------- Qué se destaca ---------- */
  function destacar(ids, { colores = new Map(ids.map((id) => [id, null])), tramos = [], actual = null, encuadre = ids } = {}) {
    mostrarNodos(ids);
    enfocar({ colores, tramos, actual, encuadre });
    requestAnimationFrame(() => encuadrarNodos(encuadre));
  }
  function quitar() { elegido = null; if (foco) enfocar(null); }

  /* ---------- Viaje ---------- */
  const parar = () => { clearTimeout(viaje.reloj); viaje.reloj = null; };
  async function viajar(a, b) {
    parar();
    const n = ++pedido;
    Object.assign(viaje, { a, b, pasos: null, i: -1, cargando: true, error: '' });
    quitar();
    pintar();
    try {
      const r = await api(`/api/graph/viaje${a && b ? `?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}` : ''}`, { quiet: true });
      if (n !== pedido) return;
      Object.assign(viaje, { a: r.a, b: r.b, pasos: r.pasos.every((p) => nota(p.id)) ? r.pasos : [] });
    } catch (err) {
      if (n !== pedido) return;
      viaje.error = err.message || 'No se pudo buscar el camino';
    }
    viaje.cargando = false;
    pintar();
    if (!abierto() || vista !== 'viaje' || !viaje.pasos?.length) return;
    if (Mov.reduce() || viaje.pasos.length < 2) irA(-1); else { irA(0); seguir(); }
  }
  /* Se para en una nota: ilumina lo andado y encuadra el último tramo. Con -1 se ve el camino entero */
  let coloresViaje = null;
  function irA(i) {
    const ids = viaje.pasos.map((p) => p.id), hasta = i < 0 ? ids.length - 1 : i;
    if (coloresViaje?.pasos !== viaje.pasos) coloresViaje = { pasos: viaje.pasos, mapa: new Map(ids.map((id) => [id, null])) };
    viaje.i = i;
    if (i >= 0) window.Sonido?.play('paso', { tono: Sonido.escala(i) });  // cada nota del camino, un grado más arriba
    destacar(ids, {
      colores: coloresViaje.mapa, actual: i < 0 ? null : ids[i],
      tramos: ids.slice(0, hasta).map((id, k) => ({ a: id, b: ids[k + 1] })),
      encuadre: i < 0 ? ids : ids.slice(Math.max(0, i - 1), i + 1 + (i === 0)),
    });
    marcarPaso();
  }
  function seguir() {
    parar();
    viaje.reloj = setTimeout(() => {
      if (document.hidden) { seguir(); return; }
      if (viaje.i + 1 < viaje.pasos.length) { irA(viaje.i + 1); seguir(); } else { parar(); irA(-1); }
    }, PAUSA);
    marcarPaso();
  }
  function marcarPaso() {
    const caja = $('explorar-body');
    if (vista !== 'viaje' || !viaje.pasos?.length) return;
    caja.querySelectorAll('[data-gx-paso]').forEach((b) => {
      if (Number(b.dataset.gxPaso) === viaje.i) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
    const andando = !!viaje.reloj, boton = caja.querySelector('[data-gx="andar"]');
    if (boton) {
      boton.innerHTML = `${icon(andando ? 'pause' : 'play', 'icon-sm')}${andando ? 'Pausa' : 'Recorrer'}`;
      caja.querySelector('[data-gx="antes"]').disabled = viaje.i <= 0;
      caja.querySelector('[data-gx="luego"]').disabled = viaje.i === viaje.pasos.length - 1;
    }
    const actual = caja.querySelector('[aria-current="step"]')?.closest('li');
    if (actual) caja.scrollTo({ top: actual.offsetTop - caja.offsetTop - caja.clientHeight / 3, behavior: Mov.reduce() ? 'auto' : 'smooth' });
    $('explorar-dice').textContent = viaje.i < 0 ? '' : `Nota ${viaje.i + 1} de ${viaje.pasos.length}: ${nota(viaje.pasos[viaje.i].id)?.label}`;
  }
  async function elegir(punta) {
    parar();
    const it = await uiPick({ title: punta === 'a' ? '¿Desde qué nota?' : '¿Hasta qué nota?', placeholder: 'Busca una nota',
      load: () => rawData.nodes.filter((n) => cuenta(n) && n.id !== viaje[punta === 'a' ? 'b' : 'a'])
        .sort((x, y) => x.label.localeCompare(y.label, 'es')).map((n) => ({ id: n.id, label: n.label, sub: n.group, icon: 'file-text' })) });
    if (!it) { marcarPaso(); return; }
    Object.assign(viaje, { [punta]: it.id, pasos: null, error: '' });
    if (viaje.a && viaje.b) viajar(viaje.a, viaje.b); else { quitar(); pintar(); }
  }
  function htmlViaje() {
    const boton = (p, rotulo) => `<button type="button" class="gx-punta" data-gx="${p}"><span class="tiny muted">${rotulo}</span>
      <span class="gx-punta-nota">${viaje[p] ? titulo(viaje[p]) : 'Elegir nota…'}</span></button>`;
    const pasos = viaje.pasos;
    let camino = '';
    if (viaje.cargando) camino = skeletonRows(3);
    else if (viaje.error) camino = `<p class="small gx-nada">${escapeHtml(viaje.error)}</p>`;
    else if (pasos && !pasos.length) {
      camino = `<p class="small gx-nada">No hay camino entre ellas: están en partes del grafo que no se tocan. En «Descubrir» puede que haya un enlace que las una.</p>`;
    } else if (pasos) {
      camino = `<div class="gx-mandos"><strong class="small">${plural(pasos.length - 1, 'paso')}</strong><span class="grow"></span>
          <button type="button" class="btn btn-sm btn-ghost btn-icon" data-gx="antes" aria-label="Nota anterior" title="Anterior">${icon('chevron-left', 'icon-sm')}</button>
          <button type="button" class="btn btn-sm btn-tinted" data-gx="andar"></button>
          <button type="button" class="btn btn-sm btn-ghost btn-icon" data-gx="luego" aria-label="Nota siguiente" title="Siguiente">${icon('chevron-right', 'icon-sm')}</button></div>
        <ol class="gx-camino">${pasos.map((p, i) => `<li><button type="button" class="gx-paso" data-gx-paso="${i}">${punto(nota(p.id).group)}<span>${titulo(p.id)}</span></button>${'en' in p ? porque(p, pasos[i + 1].id) : ''}</li>`).join('')}</ol>`;
    }
    return `<div class="gx-puntas">${boton('a', 'Desde')}${boton('b', 'Hasta')}</div>
      <button type="button" class="btn btn-block" data-gx="azar">${icon('dices', 'icon-sm')}Sorpréndeme</button>
      ${camino || (pasos ? '' : '<p class="small muted gx-nada">Elige dos notas y verás el camino más corto que las une, con la frase que lleva de una a otra.</p>')}`;
  }
  const porque = (p, sig) => `<p class="gx-frase">${p.frase
    ? `${p.en === p.id ? '' : `<b>En «${titulo(p.en)}»:</b> `}${escapeHtml(p.frase[0])}<mark>${escapeHtml(p.frase[1])}</mark>${escapeHtml(p.frase[2])}`
    : p.motivos.length ? `Comparten: ${escapeHtml(p.motivos.join(', '))}` : `«${titulo(p.en)}» enlaza a «${titulo(p.en === p.id ? sig : p.id)}»`}</p>`;

  /* ---------- Estadísticas y por escribir ---------- */
  const dato = (clave, tituloHtml, sub, { fin = '', extra = '' } = {}) => `<li class="gx-dato"><button type="button" class="gx-fila" data-gx-dato="${escapeHtml(clave)}" aria-pressed="${clave === elegido}">
      <span class="grow"><span class="gx-nombre">${tituloHtml}</span>${sub ? `<span class="tiny muted">${sub}</span>` : ''}</span>${fin ? `<span class="tiny muted tabular">${fin}</span>` : ''}</button>${extra}</li>`;
  const seccion = (nombre, ayuda, filas, extra = '') => (filas.length ? `<section class="gx-seccion"><div class="row"><h3>${nombre}</h3><span class="grow"></span>${extra}</div>
      <p class="tiny muted">${ayuda}</p><ul class="gx-lista">${filas.join('')}</ul></section>` : '');
  function crecido(h) {
    if (h.length < 2) return '';
    const [d, n, p] = h[0], [, n1, p1] = h.at(-1), mas = (x) => (x > 0 ? `+${x}` : `${x}`);
    const dia = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long' }).format(new Date(`${d}T12:00`));
    return `<p class="tiny muted">Desde el ${dia}: ${mas(n1 - n)} notas y ${mas(p1 - p)} conexiones.</p>`;
  }
  function htmlDatos() {
    const r = datos.resumen, nf = new Intl.NumberFormat('es-ES');
    if (!r.parejas) return emptyState({ iconName: 'compass', title: 'Aún no hay conexiones', text: 'Enlaza notas con [[Nombre]] y aquí verás qué forman.', compact: true });
    const areas = (l) => l.map(escapeHtml).join(', ');
    return `<p class="small gx-resumen tabular"><b>${nf.format(r.notas)}</b> notas, <b>${nf.format(r.parejas)}</b> parejas enlazadas y <b>${nf.format(r.sueltas)}</b> notas sueltas. De una a otra hay <b>${nf.format(r.pasos)}</b> pasos de media.</p>${crecido(datos.historia)}`
      + seccion('Temas que forman tus enlaces', 'Notas más unidas entre sí que con el resto, sea cual sea su categoría.',
        datos.temas.map((t, i) => dato(`tema:${i}`, `<span class="legend-swatch" style="background:${colorTema(i)}" aria-hidden="true"></span>${t.centrales.map(titulo).join(' y ')}`, '', { fin: plural(t.notas.length, 'nota') })),
        `<button type="button" class="btn btn-sm btn-ghost" data-gx-dato="temas" aria-pressed="${elegido === 'temas'}">${icon('palette', 'icon-sm')}Ver todos</button>`)
      + seccion('Notas puente', 'Sin ellas, muchas notas quedarían lejos unas de otras.',
        datos.puentes.map((p) => dato(`puente:${p.id}`, titulo(p.id), `Une ${areas(p.areas)}`, { fin: `${pct(p.parte)} de los caminos` })))
      + seccion('Las más conectadas', 'El centro de lo que sabes.',
        datos.centrales.map((p) => dato(`central:${p.id}`, titulo(p.id), '', { fin: plural(p.enlaces, 'conexión', 'conexiones') })))
      + seccion('Entre áreas', 'Cuántas parejas enlazadas cruzan de un área a otra.',
        datos.areas.map((x, i) => dato(`areas:${i}`, `${punto(x.a)}${escapeHtml(x.a)} y ${punto(x.b)}${escapeHtml(x.b)}`, '', { fin: nf.format(x.parejas.length) })))
      + seccion('¿En otra categoría?', 'Casi todo lo que enlazan es de otra área. Puede estar bien así.',
        datos.otra_categoria.map((x) => dato(`otra:${x.id}`, titulo(x.id), `Está en ${escapeHtml(x.area)}; ${x.n} de sus ${x.total} conexiones son de ${escapeHtml(x.otra)}`)));
  }
  function htmlEscribir() {
    if (!datos.escribir.length) return emptyState({ iconName: 'circle-check', title: 'Nada pendiente', text: 'Ninguna nota por escribir está citada en otras.', compact: true });
    return `<p class="small muted gx-nada">Notas por escribir que ya citan otras, empezando por las que más falta hacen.</p><ul class="gx-lista">${datos.escribir.map((x) => dato(`escribir:${x.id}`, titulo(x.id),
      `La ${x.citan.length === 1 ? 'cita' : 'citan'} ${plural(x.citan.length, 'nota')}`,
      { extra: `<a class="btn btn-sm btn-tinted" href="/?note=${encodeURIComponent(x.id)}" aria-label="Escribir ${titulo(x.id)}">${icon('pencil', 'icon-sm')}Escribir</a>` })).join('')}</ul>`;
  }
  /* Clave del dato → qué se destaca en el grafo */
  function ver(clave) {
    const [tipo, ...resto] = clave.split(':'), id = resto.join(':');
    const con = (ids, mapa) => destacar(ids, { colores: mapa });
    if (tipo === 'temas') {
      const mapa = new Map(datos.temas.flatMap((t, i) => t.notas.map((n) => [n, colorTema(i)])));
      return con([...mapa.keys()], mapa);
    }
    if (tipo === 'tema') { const l = datos.temas[id].notas; return con(l, new Map(l.map((n) => [n, colorTema(Number(id))]))); }
    if (tipo === 'areas') {
      const l = [...new Set(datos.areas[id].parejas.flat())];
      return destacar(l, { tramos: datos.areas[id].parejas.map(([a, b]) => ({ a, b })) });
    }
    const l = [id, ...(tipo === 'escribir' ? datos.escribir.find((x) => x.id === id).citan : vecinas(id))];
    return destacar(l, { actual: id, tramos: l.slice(1).map((b) => ({ a: id, b })) });
  }

  /* ---------- Panel ---------- */
  function pintar() {
    document.querySelectorAll('[data-gx-vista]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.gxVista === vista)));
    if (!abierto()) return;
    const caja = $('explorar-body');
    if (vista === 'viaje') { caja.innerHTML = htmlViaje(); marcarPaso(); return; }
    if (!datos) {
      if (fallo) showState(caja, loadFailed('No se pudo calcular', true), cargar); else caja.innerHTML = skeletonRows(6);
      return;
    }
    caja.innerHTML = vista === 'datos' ? htmlDatos() : htmlEscribir();
  }
  async function cargar() {
    fallo = false;
    try {
      const d = await api('/api/graph/explorar', { quiet: true });
      const esta = (id) => !!nota(id);
      // Una nota creada o borrada con la página abierta: lo que no está en el grafo no se puede enseñar
      datos = { ...d, temas: d.temas.map((t) => ({ ...t, notas: t.notas.filter(esta) })),
        puentes: d.puentes.filter((x) => esta(x.id)), centrales: d.centrales.filter((x) => esta(x.id)),
        otra_categoria: d.otra_categoria.filter((x) => esta(x.id)), escribir: d.escribir.filter((x) => esta(x.id)) };
    } catch { fallo = true; }
    if (vista !== 'viaje') pintar();
  }
  function cambiar(v) {
    parar();
    vista = v;
    quitar();
    viaje.i = -1;
    pintar();
    $('explorar-body').scrollTop = 0;
    if (v === 'viaje' && viaje.pasos?.length) irA(-1);
  }
  function abrir() {
    dejarSitio('explorar');
    if (isPhone() && !$('node-panel').hidden) closePanel();
    panel().hidden = false;
    $('btnExplorar').setAttribute('aria-expanded', 'true');
    pintar();
    cargar();
    $('explorar-title').focus();
  }
  function cerrar() {
    if (!abierto()) return;
    parar();
    panel().hidden = true;
    $('btnExplorar').setAttribute('aria-expanded', 'false');
    quitar();
  }
  function alternar() {
    if (abierto()) { cerrar(); $('btnExplorar').focus(); } else if (nodesDS) { abrir(); if (vista === 'viaje' && viaje.pasos?.length) irA(-1); }
  }
  /* Desde la ficha de una nota: es el principio del viaje y se pregunta el final */
  function desdeFicha() {
    const id = panelNodeId;
    closePanel();
    if (!abierto()) abrir();
    if (vista !== 'viaje') cambiar('viaje');
    quitar();
    Object.assign(viaje, { a: id, b: null, pasos: null, error: '' });
    pintar();
    elegir('b');
  }

  const ACCIONES = {
    a: () => elegir('a'),
    b: () => elegir('b'),
    azar: () => viajar(null, null),
    antes: () => { parar(); irA(viaje.i - 1); },
    luego: () => { parar(); irA(viaje.i + 1); },
    andar: () => {
      if (viaje.reloj) { parar(); marcarPaso(); return; }
      if (viaje.i < 0 || viaje.i === viaje.pasos.length - 1) irA(0);
      seguir();
    },
  };
  panel().addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.gxVista) cambiar(b.dataset.gxVista);
    else if (b.dataset.gx) ACCIONES[b.dataset.gx]();
    else if (b.dataset.gxPaso) { parar(); irA(Number(b.dataset.gxPaso)); }
    else if (b.dataset.gxDato) {
      const clave = b.dataset.gxDato, otra = clave !== elegido;
      quitar();
      if (otra) { elegido = clave; ver(clave); }
      panel().querySelectorAll('[data-gx-dato]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.gxDato === elegido)));
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]') || !panel().contains(document.activeElement)) return;
    e.preventDefault();
    alternar();
  });

  window.GrafoExplorar = { alternar, cerrar, desdeFicha, cuenta };
})();
