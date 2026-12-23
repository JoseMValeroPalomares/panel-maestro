/* ==========================================================================
   hoja-vinculos.js — tareas ↔ celdas de una hoja de cálculo (window.HojaVinculos). Servidor: app/hojas.py
   (`/api/hojas/vinculos`; al completar una tarea, `items.set_done` → `hojas.al_completar` aplica la acción).

     HojaVinculos.chips(it)            → HTML de los chips de la tarjeta («Hechos · LED: 3»), o ''
     HojaVinculos.abrir(id, anchor)    el menú del chip: cambiar el valor ahí mismo, abrir la hoja, quitar
     HojaVinculos.dialogo({ item, hoja_id, rango, proyecto_id })   vincular (con mini rejilla para elegir la celda)
     HojaVinculos.porFilas(hoja)       «Una tarea por fila…» desde la hoja

   Acciones al completar: marcar (casilla), sumar o restar un número, poner un valor. Al volver a pendiente se deshace.
   Lo usan item-list.js (Tareas, Inbox, Proyectos, Universidad) y hoja.js. El motor (hoja-motor.js) se carga solo
   cuando hace falta pintar una hoja: su dirección va en `data-motor` de este script.
   ========================================================================== */
(function () {
  'use strict';
  const esc = escapeHtml;
  const MOTOR = document.currentScript?.dataset.motor || '/static/js/hoja-motor.js';
  const ACCIONES = [['marcar', 'Marcar', 'square-check'], ['sumar', 'Sumar', 'plus'], ['restar', 'Restar', 'minus'], ['poner', 'Poner', 'pencil']];
  let porItem = new Map();
  let porId = new Map();
  let cargado = null;

  async function cargar() {
    try {
      const r = await api('/api/hojas/vinculos?todos=1', { quiet: true });
      porItem = new Map();
      porId = new Map();
      for (const v of r.vinculos) {
        porId.set(v.id, v);
        if (!porItem.has(v.item_id)) porItem.set(v.item_id, []);
        porItem.get(v.item_id).push(v);
      }
    } catch { /* sin vínculos no pasa nada: las tarjetas salen sin chip */ }
  }
  function recargar({ repintar = true } = {}) {
    cargado = cargar().then(() => { if (repintar) document.dispatchEvent(new CustomEvent('hojas:vinculos')); });
    return cargado;
  }
  // Completar una tarea cambia la hoja en el servidor: se vuelve a leer un poco después (una sola vez por ráfaga)
  let espera = 0;
  document.addEventListener('items:changed', () => {
    if (!porItem.size) return;
    clearTimeout(espera);
    espera = setTimeout(() => recargar(), 450);
  });

  function motor() {
    if (window.HojaMotor) return Promise.resolve(window.HojaMotor);
    return new Promise((ok, mal) => {
      const s = Object.assign(document.createElement('script'), { src: MOTOR });
      s.onload = () => ok(window.HojaMotor);
      s.onerror = () => mal(new Error('No se pudo cargar el motor de las hojas'));
      document.head.appendChild(s);
    });
  }

  /* ---------- Cómo se ve un valor ---------- */
  function valorTexto(x, tipo) {
    if (x === null || x === undefined || x === '') return '—';
    if (typeof x === 'boolean') return x ? 'sí' : 'no';
    if (typeof x === 'number') {
      if (tipo === 'moneda') return x.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
      if (tipo === 'porcentaje') return x.toLocaleString('es-ES', { style: 'percent', maximumFractionDigits: 2 });
      return x.toLocaleString('es-ES', { maximumFractionDigits: 4 });
    }
    const s = String(x);
    if (s.startsWith('=')) return 'ƒ';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.split('-').reverse().join('/');
    return s.length > 24 ? `${s.slice(0, 23)}…` : s;
  }
  const nombreDe = (v) => [v.etiquetas?.columna, v.etiquetas?.fila].filter(Boolean).join(' · ') || `${v.hoja} ${v.rango}`;
  function accionTexto(v) {
    if (v.accion === 'marcar') return 'al completarla se marca';
    if (v.accion === 'sumar') return `al completarla suma ${v.valor || 1}`;
    if (v.accion === 'restar') return `al completarla resta ${v.valor || 1}`;
    return `al completarla pone «${v.valor || ''}»`;
  }

  function chips(it) {
    const vs = porItem.get(it.id);
    if (!vs?.length) return '';
    return vs.map((v) => {
      const valores = Object.values(v.celdas);
      const uno = valores.length === 1;
      let dentro;
      if (uno && (v.accion === 'marcar' || typeof valores[0] === 'boolean')) {
        dentro = `<span class="hjv-casilla${valores[0] === true ? ' is-on' : ''}" aria-hidden="true">${valores[0] === true ? icon('check', 'icon-xs') : ''}</span>${esc(nombreDe(v))}`;
      } else if (uno) dentro = `${esc(nombreDe(v))}: <strong class="tabular">${esc(valorTexto(valores[0], v.tipo))}</strong>`;
      else dentro = `${esc(nombreDe(v))} <span class="tabular">(${valores.length})</span>`;
      return `<button type="button" class="il-chip il-chip-btn hjv-chip no-drag" data-hoja-vinc="${v.id}" aria-haspopup="menu"
        title="Hoja «${esc(v.hoja)}», ${esc(v.rango)}: ${esc(accionTexto(v))}. Pulsa para cambiarla">${icon('sheet', 'icon-sm')}${dentro}</button>`;
    }).join('');
  }

  /* ---------- Cambiar la celda desde la tarea ---------- */
  async function poner(v, celdas) {
    try {
      await api(`/api/hojas/${v.hoja_id}/cambios`, { method: 'POST', body: { celdas } });
      await recargar();
    } catch { /* api ya avisa */ }
  }
  const urlHoja = (v) => `/herramientas/hojas/${v.hoja_id}`;
  function abrir(id, anchor) {
    const v = porId.get(id);
    if (!v) return;
    const refs = Object.keys(v.celdas);
    const valores = Object.values(v.celdas);
    const uno = refs.length === 1 ? refs[0] : null;
    const actual = uno ? valores[0] : null;
    const formula = typeof actual === 'string' && actual.startsWith('=');
    const items = [];
    if (uno && !formula) {
      if (v.accion === 'marcar' || typeof actual === 'boolean') {
        items.push({ label: actual === true ? 'Desmarcar en la hoja' : 'Marcar en la hoja', icon: actual === true ? 'square' : 'square-check', onClick: () => poner(v, { [uno]: actual !== true }) });
      } else {
        const n = typeof actual === 'number' ? actual : Number(String(actual ?? '0').replace(',', '.')) || 0;
        items.push(
          { label: `Sumar 1 (queda en ${valorTexto(n + 1, v.tipo)})`, icon: 'plus', onClick: () => poner(v, { [uno]: n + 1 }) },
          { label: `Restar 1 (queda en ${valorTexto(n - 1, v.tipo)})`, icon: 'minus', onClick: () => poner(v, { [uno]: n - 1 }) },
        );
      }
      items.push({ label: 'Escribir otro valor…', icon: 'pencil', onClick: async () => {
        const t = await uiPrompt(`${nombreDe(v)} (${uno})`, { value: actual === null || actual === undefined ? '' : String(actual).replace('.', ','), confirmLabel: 'Guardar' });
        if (t === null || t === undefined) return;
        const m = await motor().catch(() => null);
        poner(v, { [uno]: m ? m.entrada(t, v.tipo || 'auto') : t });
      } });
    } else if (formula) items.push({ label: 'Es una fórmula: se cambia en la hoja', icon: 'square-function', disabled: true });
    items.push(
      { label: `Abrir «${v.hoja}»`, icon: 'external-link', onClick: () => { location.href = urlHoja(v); } },
      { label: 'Cambiar el vínculo…', icon: 'link', onClick: () => dialogo({ vinculo: v }) },
      { separator: true },
      { label: 'Quitar el vínculo', icon: 'unlink', danger: true, onClick: async () => {
        await api(`/api/hojas/vinculos/${v.id}`, { method: 'DELETE' });
        toast('Vínculo quitado (la hoja no cambia)');
        recargar();
      } },
    );
    openMenu(anchor, items);
  }

  /* ---------- Diálogo: vincular una tarea a una celda o un rango ---------- */
  async function dialogo({ item = null, hoja_id = null, rango = '', proyecto_id = null, vinculo = null } = {}) {
    if (vinculo) { item = { id: vinculo.item_id, text: vinculo.item?.texto || '' }; hoja_id = vinculo.hoja_id; rango = vinculo.rango; }
    proyecto_id ??= item?.proyecto_id ?? null;
    let hojas = [], M;
    try {
      [hojas, M] = await Promise.all([api('/api/hojas').then((r) => r.hojas), motor()]);
    } catch { return; }
    if (!hojas.length) {
      const crear = await uiConfirm('Todavía no hay hojas', 'Crea una hoja de cálculo (en el proyecto, pestaña «Hojas», o en Herramientas) y vuelve a vincular.', { confirmLabel: 'Ir a Hojas' });
      if (crear) location.href = '/herramientas/hojas';
      return;
    }
    // Las del proyecto de la tarea, primero
    hojas.sort((a, b) => (b.proyecto_id === proyecto_id) - (a.proyecto_id === proyecto_id) || a.orden - b.orden);
    hoja_id ||= hojas[0].id;
    const dlg = document.createElement('dialog');
    dlg.className = 'modal modal-lg hjv-dialogo';
    dlg.setAttribute('aria-labelledby', 'hjvT');
    const accion0 = vinculo?.accion || 'marcar';
    dlg.innerHTML = `<form method="dialog">
      <div class="modal-header"><h2 id="hjvT">${vinculo ? 'Cambiar el vínculo' : 'Vincular a una hoja'}</h2></div>
      <div class="modal-body hjv-cuerpo">
        ${item ? `<p class="hjv-tarea">${icon('square-check', 'icon-sm')}<span>${esc(item.text.split('\n')[0])}</span></p>`
          : `<label class="field"><span class="label">Tarea</span><button type="button" class="btn hjv-elegir-tarea" data-elegir-tarea>${icon('search', 'icon-sm')}<span>Elegir tarea…</span></button></label>`}
        <div class="hjv-fila">
          <label class="field hjv-hoja"><span class="label">Hoja</span><select class="select" name="hoja">${hojas.map((h) => `<option value="${h.id}" ${h.id === hoja_id ? 'selected' : ''}>${esc(h.nombre)}${h.proyecto ? ` · ${esc(h.proyecto)}` : ''}</option>`).join('')}</select></label>
          <label class="field hjv-rango"><span class="label">Celda o rango</span><input class="input tabular" name="rango" value="${esc(rango)}" placeholder="C5 o C2:C9" autocomplete="off" spellcheck="false" required></label>
        </div>
        <div class="hjv-mini" role="grid" aria-label="Elige la celda: pulsa o arrastra" tabindex="0"></div>
        <fieldset class="hjv-acciones"><legend class="label">Al completar la tarea</legend>
          <div class="segmented" role="radiogroup">${ACCIONES.map(([k, l, ic]) => `<button type="button" role="radio" data-accion="${k}" aria-checked="${k === accion0}">${icon(ic, 'icon-sm')}${l}</button>`).join('')}</div>
          <label class="field hjv-valor"><span class="label">Valor</span><input class="input" name="valor" value="${esc(vinculo?.valor || '')}" autocomplete="off"></label>
        </fieldset>
        <p class="hjv-resumen small muted" aria-live="polite"></p>
      </div>
      <div class="modal-footer"><button type="button" class="btn" data-role="cancel">Cancelar</button><button type="submit" class="btn btn-primary">${vinculo ? 'Guardar' : 'Vincular'}</button></div>
    </form>`;
    document.body.appendChild(dlg);
    wireAllDialogs(document.body);  // sin esto, openModal no llama a onClose
    const form = dlg.querySelector('form');
    const mini = dlg.querySelector('.hjv-mini');
    const inRango = form.rango, inValor = form.valor;
    let accion = accion0, doc = null, libro = null;
    let accionManual = !!vinculo;  // hasta que se elige a mano, la acción sigue a lo que hay en la celda
    let ancla = null;

    const pintarResumen = () => {
      const t = { marcar: 'se marca la casilla', sumar: `se suma ${inValor.value || 1}`, restar: `se resta ${inValor.value || 1}`, poner: `se escribe «${inValor.value}»` }[accion];
      dlg.querySelector('.hjv-resumen').textContent = `Al completarla, en ${inRango.value || '…'} ${t}. Si vuelve a pendiente, se deshace.`;
      dlg.querySelector('.hjv-valor').hidden = accion === 'marcar';
      inValor.placeholder = accion === 'poner' ? 'Hecho' : '1';
    };
    const rangoActual = () => {
      const [a, b] = inRango.value.toUpperCase().replace(/\$/g, '').split(':').map((x) => M.parseRef(x));
      if (!a) return null;
      const z = b || a;
      return { c1: Math.min(a.c, z.c), r1: Math.min(a.r, z.r), c2: Math.max(a.c, z.c), r2: Math.max(a.r, z.r) };
    };
    function pintarMini() {
      if (!doc) { mini.innerHTML = skeletonRows(4); return; }
      const g = rangoActual();
      let ultF = 1, ultC = 1;
      for (const k of Object.keys(doc.celdas)) { const p = M.parseRef(k); ultF = Math.max(ultF, p.r); ultC = Math.max(ultC, p.c); }
      ultF = Math.min(doc.filas, Math.max(ultF + 2, g ? g.r2 + 1 : 0, 8), 120);
      ultC = Math.min(doc.ncols, Math.max(ultC + 1, g ? g.c2 : 0, 4), 26);
      let h = `<table><thead><tr><th></th>${Array.from({ length: ultC }, (_, i) => `<th scope="col">${M.colLetras(i + 1)}</th>`).join('')}</tr></thead><tbody>`;
      for (let r = 1; r <= ultF; r++) {
        h += `<tr><th scope="row">${r}</th>`;
        for (let c = 1; c <= ultC; c++) {
          const k = M.ref(c, r);
          const dentro = g && c >= g.c1 && c <= g.c2 && r >= g.r1 && r <= g.r2;
          const ocupada = porHoja(hoja_id).has(k) && !(vinculo && celdasVinculo(vinculo).has(k));
          const val = libro.valor(k);
          const txt = typeof val === 'boolean' ? (val ? '✓' : '·') : libro.mostrar(k);
          h += `<td data-c="${c}" data-r="${r}" class="${dentro ? 'is-sel' : ''}${ocupada ? ' is-vinc' : ''}${r === 1 && doc.cabecera !== false ? ' is-cab' : ''}${typeof val === 'boolean' ? ' is-bool' : ''}" title="${k}">${esc(txt)}</td>`;
        }
        h += '</tr>';
      }
      mini.innerHTML = h + '</tbody></table>';
    }
    async function cargarHoja() {
      doc = null;
      pintarMini();
      try {
        const d = await api(`/api/hojas/${hoja_id}`);
        doc = d.datos;
        libro = M.libro(doc);
        if (!inRango.value) inRango.value = sugerir(doc, M, item?.text || '');
      } catch { mini.innerHTML = `<p class="small muted">No se pudo leer la hoja.</p>`; return; }
      pintarMini();
      accionSegunCelda();
      pintarResumen();
      mini.querySelector('td.is-sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    // Casilla o booleano → marcar; número → sumar; texto → poner (salvo que se haya elegido a mano)
    function accionSegunCelda() {
      if (accionManual || !doc) return;
      const g = rangoActual();
      if (!g) return;
      const k = M.ref(g.c1, g.r1);
      const t = doc.estilos?.[k]?.tipo || doc.cols?.[M.colLetras(g.c1)]?.tipo || 'auto';
      const v = libro.valor(k);
      const a = t === 'casilla' || typeof v === 'boolean' ? 'marcar'
        : ['numero', 'moneda', 'porcentaje'].includes(t) || typeof v === 'number' ? 'sumar'
          : v === null ? accion : 'poner';
      if (a !== accion) ponAccion(a);
    }
    function ponAccion(k) {
      accion = k;
      dlg.querySelectorAll('[data-accion]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.accion === k)));
      pintarResumen();
    }
    // Elegir en la mini rejilla: pulsar = una celda; arrastrar o Mayús = rango
    mini.addEventListener('pointerdown', (e) => {
      const td = e.target.closest('td[data-c]');
      if (!td) return;
      e.preventDefault();
      const p = { c: +td.dataset.c, r: +td.dataset.r };
      if (!(e.shiftKey && ancla)) ancla = p;
      const fin = e.shiftKey ? p : ancla;
      ponRango(ancla, fin);
      const mov = (ev) => {
        const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.hjv-mini td[data-c]');
        if (t) ponRango(ancla, { c: +t.dataset.c, r: +t.dataset.r });
      };
      const sube = () => { window.removeEventListener('pointermove', mov); window.removeEventListener('pointerup', sube); };
      window.addEventListener('pointermove', mov);
      window.addEventListener('pointerup', sube);
    });
    function ponRango(a, b) {
      const k1 = M.ref(Math.min(a.c, b.c), Math.min(a.r, b.r)), k2 = M.ref(Math.max(a.c, b.c), Math.max(a.r, b.r));
      inRango.value = k1 === k2 ? k1 : `${k1}:${k2}`;
      pintarMini();
      accionSegunCelda();
      pintarResumen();
    }
    // Con el teclado: flechas mueven la celda elegida (Mayús amplía)
    mini.addEventListener('keydown', (e) => {
      const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (!d || !doc) return;
      e.preventDefault();
      const g = rangoActual() || { c1: 1, r1: 1, c2: 1, r2: 1 };
      const base = e.shiftKey ? { c: g.c2, r: g.r2 } : { c: g.c1, r: g.r1 };
      const n = { c: Math.max(1, Math.min(doc.ncols, base.c + d[0])), r: Math.max(1, Math.min(doc.filas, base.r + d[1])) };
      if (e.shiftKey) ponRango({ c: g.c1, r: g.r1 }, n); else { ancla = n; ponRango(n, n); }
    });
    inRango.addEventListener('input', () => { pintarMini(); accionSegunCelda(); pintarResumen(); });
    inValor.addEventListener('input', pintarResumen);
    form.hoja.addEventListener('change', () => { hoja_id = Number(form.hoja.value); inRango.value = ''; cargarHoja(); });
    dlg.querySelectorAll('[data-accion]').forEach((b) => b.addEventListener('click', () => { accionManual = true; ponAccion(b.dataset.accion); }));
    dlg.querySelector('[data-elegir-tarea]')?.addEventListener('click', async (e) => {
      const elegida = await elegirTarea(proyecto_id);
      if (!elegida) return;
      item = { id: elegida.id, text: elegida.label };
      e.target.closest('button').querySelector('span').textContent = elegida.label;
    });
    dlg.querySelector('[data-role=cancel]').addEventListener('click', () => closeModal(dlg));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!item) { toast('Elige la tarea', { type: 'error' }); return; }
      const body = { hoja_id, rango: inRango.value.trim(), accion, valor: accion === 'marcar' ? null : (inValor.value.trim() || (accion === 'poner' ? '' : '1')) };
      if (accion === 'poner' && !body.valor) { toast('Escribe qué se pone', { type: 'error' }); inValor.focus(); return; }
      try {
        if (vinculo) await api(`/api/hojas/vinculos/${vinculo.id}`, { method: 'PATCH', body });
        else await api('/api/hojas/vinculos', { method: 'POST', body: { item_id: item.id, ...body } });
      } catch { return; }
      toast(vinculo ? 'Vínculo guardado' : 'Tarea vinculada a la hoja', { type: 'success' });
      closeModal(dlg);
      recargar();
      document.dispatchEvent(new CustomEvent('hojas:cambio', { detail: { hoja_id } }));
    });
    pintarResumen();
    openModal(dlg, { focus: item ? '[name=rango]' : '[data-elegir-tarea]', onClose: () => dlg.remove() });
    cargarHoja();
  }
  const porHoja = (hid) => new Set([...porId.values()].filter((v) => v.hoja_id === hid).flatMap((v) => Object.keys(v.celdas)));
  const celdasVinculo = (v) => new Set(Object.keys(v.celdas));
  // La fila cuyo nombre (columna A) sale en el texto de la tarea, y en ella la columna de casillas (o la primera
  // numérica); si ninguna fila coincide, la primera casilla sin marcar
  const plano = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  function sugerir(doc, M, texto) {
    const cols = Object.entries(doc.cols || {});
    const colCasilla = cols.find(([, c]) => c.tipo === 'casilla')?.[0];
    // De las columnas de números, la que dice cuánto se lleva hecho («Hechos», «Soldados»…) o la última
    const nums = cols.filter(([, c]) => c.tipo === 'numero').map(([l]) => l).sort();
    const colNum = nums.find((l) => /hech|sold|mont|termin|complet|listo|done/i.test(String(doc.celdas[`${l}1`] ?? ''))) || nums.pop();
    const t = plano(texto);
    let mejor = null;
    for (let r = doc.cabecera !== false ? 2 : 1; r <= doc.filas; r++) {
      const n = plano(doc.celdas[`A${r}`]);
      if (n.length >= 2 && !n.startsWith('=') && t.includes(n) && (!mejor || n.length > mejor.n.length)) mejor = { r, n };
    }
    const esFx = (k) => String(doc.celdas[k] ?? '').startsWith('=');
    const col = [colCasilla, colNum].find((l) => l && mejor && !esFx(`${l}${mejor.r}`));
    if (mejor && col) return `${col}${mejor.r}`;
    if (!colCasilla) return mejor ? `B${mejor.r}` : '';
    for (let r = 2; r <= doc.filas; r++) {
      const k = `${colCasilla}${r}`;
      if (doc.celdas[`A${r}`] !== undefined && doc.celdas[k] !== true && !String(doc.celdas[k] ?? '').startsWith('=')) return k;
    }
    return M.ref(M.colNum(colCasilla), 2);
  }
  async function elegirTarea(proyecto_id) {
    return uiPick({
      title: 'Tarea que cambia la hoja', placeholder: 'Buscar tarea…',
      load: async () => {
        const items = window.Items?.state?.loaded ? Items.state.items : (await api('/api/items')).items;
        return items.filter((i) => i.type === 'tarea' && !i.done && (!proyecto_id || i.proyecto_id === proyecto_id))
          .map((i) => ({ id: i.id, label: i.text.split('\n')[0].slice(0, 120), icon: 'square-check', sub: i.proyecto_nombre || i.proyecto || '' }));
      },
      empty: 'No hay tareas pendientes',
    });
  }

  /* ---------- «Una tarea por fila…» (desde la hoja) ---------- */
  async function porFilas({ hoja_id, doc, proyecto_id, seleccion }) {
    const M = await motor();
    let ultima = 1;
    for (const k of Object.keys(doc.celdas)) ultima = Math.max(ultima, M.parseRef(k).r);
    const desde = seleccion && seleccion.r1 > 1 ? seleccion.r1 : 2;
    const hasta = seleccion && seleccion.r2 > desde ? seleccion.r2 : ultima;
    const letras = Array.from({ length: doc.ncols }, (_, i) => M.colLetras(i + 1));
    const cab = (l) => (doc.cabecera !== false && typeof doc.celdas[`${l}1`] === 'string' ? ` · ${doc.celdas[`${l}1`]}` : '');
    const colCasilla = Object.entries(doc.cols || {}).find(([, c]) => c.tipo === 'casilla')?.[0] || '';
    const colSel = seleccion && seleccion.c1 === seleccion.c2 && seleccion.c1 > 1 ? M.colLetras(seleccion.c1) : colCasilla;
    const opciones = (sel, vacia) => `${vacia ? `<option value="">${vacia}</option>` : ''}${letras.map((l) => `<option value="${l}" ${l === sel ? 'selected' : ''}>${l}${esc(cab(l))}</option>`).join('')}`;
    const dlg = document.createElement('dialog');
    dlg.className = 'modal modal-md';
    dlg.setAttribute('aria-labelledby', 'hjvFT');
    dlg.innerHTML = `<form method="dialog">
      <div class="modal-header"><h2 id="hjvFT">Una tarea por fila</h2></div>
      <div class="modal-body hjv-cuerpo">
        <p class="small muted">Crea una tarea por cada fila con nombre${proyecto_id ? ' en el proyecto de la hoja' : ''}. Al completarla, cambia su celda.</p>
        <div class="hjv-fila">
          <label class="field"><span class="label">Nombre en la columna</span><select class="select" name="titulo">${opciones('A')}</select></label>
          <label class="field hjv-num"><span class="label">Desde la fila</span><input class="input tabular" type="number" name="desde" min="1" max="2000" value="${desde}"></label>
          <label class="field hjv-num"><span class="label">Hasta</span><input class="input tabular" type="number" name="hasta" min="1" max="2000" value="${hasta}"></label>
        </div>
        <label class="field"><span class="label">Texto de cada tarea ({} = el nombre)</span><input class="input" name="plantilla" value="Soldar {}" maxlength="200" autocomplete="off"></label>
        <div class="hjv-fila">
          <label class="field"><span class="label">Columna que cambia</span><select class="select" name="columna">${opciones(colSel, 'Ninguna (solo crear)')}</select></label>
          <label class="field"><span class="label">Y hace</span><select class="select" name="accion">${ACCIONES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
          <label class="field hjv-num"><span class="label">Valor</span><input class="input" name="valor" placeholder="1" autocomplete="off"></label>
        </div>
        <p class="hjv-resumen small muted" aria-live="polite"></p>
      </div>
      <div class="modal-footer"><button type="button" class="btn" data-role="cancel">Cancelar</button><button type="submit" class="btn btn-primary">Crear tareas</button></div>
    </form>`;
    document.body.appendChild(dlg);
    wireAllDialogs(document.body);  // sin esto, openModal no llama a onClose
    const f = dlg.querySelector('form');
    const resumen = () => {
      const filas = [];
      for (let r = +f.desde.value; r <= +f.hasta.value && filas.length < 400; r++) {
        const v = doc.celdas[`${f.titulo.value}${r}`];
        if (v !== undefined && v !== '' && typeof v !== 'boolean' && !String(v).startsWith('=')) filas.push(String(v));
      }
      const ej = filas[0] ? (f.plantilla.value.includes('{}') ? f.plantilla.value.replace('{}', filas[0]) : `${f.plantilla.value} ${filas[0]}`) : '';
      dlg.querySelector('.hjv-resumen').textContent = filas.length ? `${filas.length} ${filas.length === 1 ? 'tarea' : 'tareas'}; la primera: «${ej}».` : 'No hay nombres en esas filas.';
      f.valor.closest('.field').hidden = f.accion.value === 'marcar' || !f.columna.value;
      f.accion.closest('.field').hidden = !f.columna.value;
      dlg.querySelector('[type=submit]').disabled = !filas.length;
    };
    if (doc.cols?.[colSel]?.tipo && doc.cols[colSel].tipo !== 'casilla') f.accion.value = ['numero', 'moneda'].includes(doc.cols[colSel].tipo) ? 'sumar' : 'poner';
    f.addEventListener('input', resumen);
    f.addEventListener('change', resumen);
    dlg.querySelector('[data-role=cancel]').addEventListener('click', () => closeModal(dlg));
    let creadas = 0;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = {
        titulo: f.titulo.value, desde: +f.desde.value, hasta: +f.hasta.value, plantilla: f.plantilla.value || '{}',
        columna: f.columna.value || null, accion: f.accion.value,
        valor: f.accion.value === 'marcar' ? null : (f.valor.value.trim() || (f.accion.value === 'poner' ? 'Hecho' : '1')),
      };
      try { creadas = (await api(`/api/hojas/${hoja_id}/tareas`, { method: 'POST', body })).count; } catch { return; }
      closeModal(dlg);
    });
    resumen();
    openModal(dlg, { focus: '[name=plantilla]', onClose: () => {
      dlg.remove();
      if (creadas) { toast(`${creadas} ${creadas === 1 ? 'tarea creada' : 'tareas creadas'}${proyecto_id ? ' en el proyecto' : ''}`, { type: 'success' }); window.Items?.load?.(); recargar(); document.dispatchEvent(new CustomEvent('hojas:cambio', { detail: { hoja_id } })); }
    } });
  }

  // Los chips abren su menú (delegado: sirve para cualquier lista que los pinte)
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-hoja-vinc]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    abrir(Number(b.dataset.hojaVinc), b);
  }, true);

  window.HojaVinculos = {
    chips, abrir, dialogo, porFilas, recargar, motor, accionTexto,
    get listo() { return cargado; },
    de: (itemId) => porItem.get(itemId) || [],
  };
  recargar();
})();
