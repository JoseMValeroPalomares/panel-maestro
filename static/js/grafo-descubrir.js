/* ==========================================================================
   grafo-descubrir.js — «Descubrir»: notas que hablan de lo mismo y no están enlazadas (window.GrafoDescubrir)

   El servidor las busca (app/afinidad.py) y aquí se miran una a una: enlazar (se escribe en la nota), descartar (no
   vuelve a salir) o verla en el grafo. Las líneas de puntos no son enlaces: van aparte de `rawData.edges`, así que ni
   cuentan en las estadísticas ni mueven las notas. Usa las variables y funciones de graph.js, que se carga después.
   ========================================================================== */
(function () {
  'use strict';
  const FILTROS = {
    todas: { pasa: () => true, vacio: 'No queda ninguna pareja parecida sin enlazar.' },
    sueltas: { pasa: (p) => p.suelta, vacio: 'Ninguna nota suelta se parece lo bastante a otra.' },
    areas: { pasa: (p) => p.otra_area, vacio: 'Ninguna pareja une dos áreas distintas.' },
  };
  const PREFIJO = 'oculta:';
  let datos = null, fallo = false, filtro = 'todas';
  let mirada = null;   // la que se ha pedido ver en el grafo
  let apuntada = null; // la fila con el ratón o el foco encima
  let pedido = 0;
  const $ = (id) => document.getElementById(id);
  const panel = () => $('descubrir');
  const abierto = () => !panel().hidden;
  const nota = (id) => rawData.nodes.find((n) => n.id === id);
  const parejas = () => (datos?.parejas || []).filter((p) => nota(p.a) && nota(p.b));
  const visibles = () => parejas().filter(FILTROS[filtro].pasa);
  const clave = (p) => `${p.a}|${p.b}`;
  const deClave = (k) => parejas().find((p) => clave(p) === k);

  async function cargar() {
    const n = ++pedido;
    fallo = false;
    try {
      const d = await api('/api/graph/ocultas', { quiet: true });
      if (n !== pedido) return;
      datos = d;
    } catch {
      if (n !== pedido) return;
      fallo = true;
    }
    if (mirada) mirada = deClave(clave(mirada)) || null;
    apuntada = null;
    listar();
    pintar();
    const enFicha = panelNodeId && nota(panelNodeId);
    if (enFicha) ficha(enFicha);
  }

  /* ---------- Líneas en el grafo ---------- */
  function pintar() {
    if (!nodesDS) return;
    const activa = apuntada || mirada;
    const lista = abierto() ? [...visibles()] : [];
    if (activa && !lista.includes(activa)) lista.push(activa);
    const leyenda = $('legend-oculta');
    if (leyenda) leyenda.hidden = !lista.length;
    if (espacio) { espacio.proponer(lista, activa); return; }
    if (!network) return;
    const color = themePalette().oculta;
    const quiere = new Map(lista.filter((p) => nodesDS.get(p.a) && nodesDS.get(p.b)).map((p) => {
      const suya = p === activa;
      const c = alpha(color, suya ? 1 : activa ? 0.25 : 0.7);
      return [PREFIJO + clave(p), {
        id: PREFIJO + clave(p), from: p.a, to: p.b, physics: false, width: suya ? 4 : 2, dashes: [2, 5],
        color: { color: c, highlight: color, hover: color }, arrows: { to: { enabled: false } },
        smooth: { type: 'curvedCCW', roundness: 0.12 }, selectionWidth: 1,
      }];
    }));
    edgesDS.remove(edgesDS.getIds().filter((id) => String(id).startsWith(PREFIJO) && !quiere.has(id)));
    edgesDS.update([...quiere.values()]);
  }

  function ver(p) {
    mirada = p;
    apuntada = null;
    if (abierto() && !$('node-panel').hidden) closePanel();
    mostrarNodos([p.a, p.b]);
    pintar();
    marcar();
    // Al volver a dibujar (filtro o categoría plegada), vis coloca las notas en el cuadro siguiente
    requestAnimationFrame(() => encuadrarNodos([p.a, p.b]));
  }

  /* ---------- Lista ---------- */
  const enlaceNota = (n) => `<a href="/?note=${encodeURIComponent(n.id)}" class="gd-nota"><span class="legend-swatch" style="background:${categoryColor(n.group || 'Sin categoría')}" aria-hidden="true"></span><span>${escapeHtml(n.label)}</span></a>`;
  function fila(p) {
    const a = nota(p.a), b = nota(p.b), k = escapeHtml(clave(p)), par = escapeHtml(`${a.label} y ${b.label}`);
    return `<li class="gd-fila" data-gd="${k}">
      <div class="gd-notas">${enlaceNota(a)}${enlaceNota(b)}</div>
      <p class="gd-motivo"><span class="gd-nivel" data-nivel="${p.nivel}">Parecido ${p.nivel}</span> Comparten: ${escapeHtml(p.motivos.join(', '))}</p>
      <div class="gd-botones">
        <button type="button" class="btn btn-sm btn-tinted" data-gd-hacer="enlazar" aria-label="Enlazar ${par}">${icon('link', 'icon-sm')}Enlazar</button>
        <button type="button" class="btn btn-sm btn-ghost" data-gd-hacer="ver" aria-pressed="false" aria-label="Ver en el grafo ${par}">${icon('crosshair', 'icon-sm')}Ver en el grafo</button>
        <span class="grow"></span>
        <button type="button" class="btn btn-sm btn-ghost btn-icon" data-gd-hacer="descartar" aria-label="Descartar ${par}" title="Descartar: no vuelve a salir">${icon('x', 'icon-sm')}</button>
      </div></li>`;
  }
  function listar() {
    document.querySelectorAll('[data-gd-filtro]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.gdFiltro === filtro)));
    if (!abierto()) return;
    const caja = $('descubrir-body'), cuenta = $('descubrir-count');
    if (!datos) {
      cuenta.textContent = '';
      if (fallo) showState(caja, loadFailed('No se pudieron buscar', true), cargar); else caja.innerHTML = skeletonRows(5);
      return;
    }
    const lista = visibles();
    const quitadas = datos.descartadas.filter((p) => nota(p.a) && nota(p.b));
    cuenta.textContent = lista.length > 1 ? `${lista.length} parejas, de más a menos parecidas` : lista.length ? '1 pareja' : '';
    const recordar = caja.querySelector('details')?.open;
    caja.innerHTML = (lista.length
      ? `<ul class="gd-lista">${lista.map(fila).join('')}</ul>`
      : emptyState({ iconName: 'telescope', title: 'Nada por descubrir', text: FILTROS[filtro].vacio, compact: true }))
      + (quitadas.length ? `<details class="gd-quitadas"${recordar ? ' open' : ''}><summary>${icon('chevron-right', 'icon-sm')}Descartadas <span class="badge">${quitadas.length}</span></summary>
        <ul class="gd-lista">${quitadas.map((p) => `<li class="gd-quitada"><span>${escapeHtml(nota(p.a).label)} · ${escapeHtml(nota(p.b).label)}</span>
          <button type="button" class="btn btn-sm btn-ghost btn-icon" data-gd-vuelve="${escapeHtml(clave(p))}" aria-label="Volver a proponer ${escapeHtml(`${nota(p.a).label} y ${nota(p.b).label}`)}" title="Volver a proponer">${icon('rotate-ccw', 'icon-sm')}</button></li>`).join('')}</ul></details>` : '');
    marcar();
  }
  function marcar() {
    const k = mirada && clave(mirada);
    panel().querySelectorAll('[data-gd]').forEach((li) => {
      const suya = li.dataset.gd === k;
      li.classList.toggle('gd-mirada', suya);
      li.querySelector('[data-gd-hacer="ver"]').setAttribute('aria-pressed', String(suya));
    });
  }

  /* ---------- Acciones ---------- */
  /* Tras quitar una fila, el foco pasa a la que ocupa su sitio (o al título si no quedan) */
  function recordarFoco(boton) {
    const li = boton.closest('[data-gd]');
    if (!li) return () => $('panel-title').focus();
    const i = [...li.parentElement.children].indexOf(li);
    return () => {
      const filas = panel().querySelectorAll('[data-gd]');
      (filas[Math.min(i, filas.length - 1)]?.querySelector('[data-gd-hacer="enlazar"]') || $('descubrir-title')).focus();
    };
  }
  async function pedir(boton, url, body) {
    const suyos = [...(boton.closest('li')?.querySelectorAll('button') || [boton])];
    suyos.forEach((b) => { b.disabled = true; });
    try { return await api(url, { method: 'POST', body, quiet: true }); } catch (err) {
      toast(err.message || 'No se pudo guardar', { type: 'error' });
      suyos.forEach((b) => { b.disabled = false; });
      if (err.status === 409) await actualizar();  // ya no es como se veía
      return null;
    }
  }
  const actualizar = async () => { await recargarGrafo(); await cargar(); };

  async function enlazar(p, boton) {
    const foco = recordarFoco(boton);
    const r = await pedir(boton, '/api/graph/ocultas/enlazar', { a: p.a, b: p.b });
    if (!r) return;
    if (mirada === p) mirada = null;
    await actualizar();
    foco();
    toast(`Enlazadas en «${nota(r.nota)?.label || r.nota}»`, { duration: 9000, action: { label: 'Deshacer', onClick: async () => {
      try {
        const d = await api('/api/enlaces/deshacer', { method: 'POST', body: { token: r.token }, quiet: true });
        toast(d.cambiadas.length ? 'No se ha deshecho: has cambiado la nota después' : 'Enlace deshecho', { type: 'info' });
      } catch (err) { toast(err.message || 'No se pudo deshacer', { type: 'error' }); }
      await actualizar();
    } } });
  }
  async function descartar(p, boton) {
    const foco = recordarFoco(boton);
    if (!await pedir(boton, '/api/graph/ocultas/descartar', { a: p.a, b: p.b })) return;
    if (mirada === p) mirada = null;
    await cargar();
    foco();
    toast('Descartada: no volverá a salir', { type: 'info', action: { label: 'Deshacer', onClick: () => recuperar(p) } });
  }
  async function recuperar(p) {
    try { await api('/api/graph/ocultas/descartar', { method: 'POST', body: { a: p.a, b: p.b, quitar: true }, quiet: true }); } catch (err) {
      toast(err.message || 'No se pudo recuperar', { type: 'error' });
      return;
    }
    await cargar();
  }

  /* ---------- Ficha de una nota ---------- */
  function ficha(n) {
    const suyas = parejas().filter((p) => p.a === n.id || p.b === n.id);
    $('panel-ocultas').hidden = !suyas.length;
    $('panel-ocultas-list').innerHTML = suyas.map((p) => {
      const otra = nota(p.a === n.id ? p.b : p.a), k = escapeHtml(clave(p));
      return `<li class="gd-corta" data-gd-ficha="${k}"><button type="button" class="panel-link-btn" data-gd-hacer="ver" aria-label="Ver en el grafo ${escapeHtml(otra.label)}">
          <span class="grow">${escapeHtml(otra.label)}<span class="tiny muted">${escapeHtml(p.motivos.slice(0, 3).join(', '))}</span></span></button>
        <button type="button" class="btn btn-sm btn-ghost btn-icon" data-gd-hacer="enlazar" aria-label="Enlazar con ${escapeHtml(otra.label)}" title="Enlazar">${icon('link', 'icon-sm')}</button></li>`;
    }).join('');
  }

  /* ---------- Abrir y cerrar ---------- */
  function abrir() {
    dejarSitio('descubrir');
    if (isPhone() && !$('node-panel').hidden) closePanel();
    panel().hidden = false;
    $('btnDescubrir').setAttribute('aria-expanded', 'true');
    listar();
    pintar();
    $('descubrir-title').focus();
    cargar();
  }
  function cerrar() {
    if (!abierto()) return;
    panel().hidden = true;
    $('btnDescubrir').setAttribute('aria-expanded', 'false');
    mirada = apuntada = null;
    pintar();
  }
  function alternar() {
    if (abierto()) { cerrar(); $('btnDescubrir').focus(); } else if (nodesDS) abrir();
  }

  document.addEventListener('click', (e) => {
    const f = e.target.closest('[data-gd-filtro]');
    if (f) { filtro = f.dataset.gdFiltro; mirada = apuntada = null; listar(); pintar(); $('descubrir-body').scrollTop = 0; return; }
    const vuelve = e.target.closest('[data-gd-vuelve]');
    if (vuelve) {
      const [a, b] = vuelve.dataset.gdVuelve.split('|');
      recuperar({ a, b }).then(() => $('descubrir-title').focus());
      return;
    }
    const b = e.target.closest('[data-gd-hacer]');
    const p = b && deClave(b.closest('[data-gd]')?.dataset.gd ?? b.closest('[data-gd-ficha]').dataset.gdFicha);
    if (p) ({ enlazar, descartar, ver })[b.dataset.gdHacer](p, b);
  });
  /* La fila que se mira se ilumina en el grafo sin mover la vista */
  function apuntar(e) {
    const p = deClave(e.target.closest?.('[data-gd]')?.dataset.gd) || null;
    if (p === apuntada) return;
    apuntada = p;
    pintar();
  }
  panel().addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') apuntar(e); });
  panel().addEventListener('pointerleave', () => { if (apuntada) { apuntada = null; pintar(); } });
  panel().addEventListener('focusin', apuntar);
  panel().addEventListener('focusout', (e) => { if (!panel().contains(e.relatedTarget) && apuntada) { apuntada = null; pintar(); } });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]') || !panel().contains(document.activeElement)) return;
    e.preventDefault();
    alternar();
  });

  window.GrafoDescubrir = { alternar, cerrar, pintar, ficha, cargar };
})();
