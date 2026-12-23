/* ==========================================================================
   hoja.js — la rejilla de una hoja de cálculo (window.Hoja). Fórmulas y formatos: hoja-motor.js; servidor:
   app/hojas.py. La usan Herramientas → Hojas (hojas.js) y la pestaña «Hojas» de cada proyecto (proyectos.js).

     const h = await Hoja.montar(el, id, { alTitulo, volver })   pinta y edita la hoja `id` dentro de `el`
     h.destruir()                                               guarda lo pendiente y suelta los eventos

   Teclado (como Excel): flechas (Mayús amplía, Ctrl salta al borde), Intro/Tab, F2 o escribir para editar,
   Supr borra, Ctrl+C/X/V (texto separado por tabuladores: va y viene de Excel y Sheets), Ctrl+Z/Y, Ctrl+B/I,
   Espacio marca una casilla, Ctrl+F busca. El cuadradito de la esquina de la selección rellena arrastrando.
   Guardar: cada cambio es un documento nuevo; la diferencia con el anterior va a `POST …/cambios` (celda a celda,
   sin pisar lo que otro haya tocado). Al volver a la pestaña o cada 20 s se mira si la hoja cambió fuera (una tarea
   vinculada que se completó).
   ========================================================================== */
(function () {
  'use strict';
  const M = window.HojaMotor;
  const FILA_H = 30;
  const CAB_W = 46;
  const ANCHO = 120;
  const TIPOS = [['auto', 'Automático', 'wand-sparkles'], ['texto', 'Texto', 'type'], ['numero', 'Número', 'hash'],
    ['moneda', 'Moneda (€)', 'euro'], ['porcentaje', 'Porcentaje', 'percent'], ['fecha', 'Fecha', 'calendar'], ['casilla', 'Casilla', 'square-check']];
  const copia = (d) => JSON.parse(JSON.stringify(d));
  const L = M.colLetras;
  const R = (c, r) => `${L(c)}${r}`;

  async function montar(host, id, opts = {}) {
    const datos = await api(`/api/hojas/${id}`);
    let doc = datos.datos;
    let rev = datos.rev;
    let vinculos = datos.vinculos || [];
    let libro = M.libro(doc);
    const deshacer = [], rehacer = [];
    let pend = null, guardando = false, temporizador = 0;
    let sel = { c: 1, r: 1, c2: 1, r2: 1 };  // (c, r) = la activa; (c2, r2) = la otra esquina
    let editando = null;  // { c, r, input, original }
    let buscar = '';

    host.innerHTML = `<div class="hj" tabindex="-1">
      <div class="hj-barra" role="toolbar" aria-label="Formato y acciones de la hoja">
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="deshacer" title="Deshacer (Ctrl+Z)" aria-label="Deshacer">${icon('undo-2')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="rehacer" title="Rehacer (Ctrl+Y)" aria-label="Rehacer">${icon('redo-2')}</button>
        <span class="hj-sep" aria-hidden="true"></span>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="b" title="Negrita (Ctrl+B)" aria-label="Negrita" aria-pressed="false">${icon('bold')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="i" title="Cursiva (Ctrl+I)" aria-label="Cursiva" aria-pressed="false">${icon('italic')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="al" title="Alineación" aria-label="Alineación">${icon('align-left')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="fondo" title="Color de fondo" aria-label="Color de fondo">${icon('paint-bucket')}</button>
        <span class="hj-sep" aria-hidden="true"></span>
        <button type="button" class="btn btn-ghost btn-sm hj-tipo" data-h="tipo" title="Tipo de la columna" aria-haspopup="menu">${icon('wand-sparkles', 'icon-sm')}<span>Automático</span>${icon('chevron-down', 'icon-sm')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="dec-" title="Menos decimales" aria-label="Menos decimales">${icon('minus')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="dec+" title="Más decimales" aria-label="Más decimales">${icon('plus')}</button>
        <span class="hj-sep" aria-hidden="true"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-h="insertar" aria-label="Insertar" aria-haspopup="menu">${icon('between-horizontal-start', 'icon-sm')}<span class="hide-mobile">Insertar</span></button>
        <button type="button" class="btn btn-ghost btn-sm" data-h="ordenar" aria-label="Ordenar" aria-haspopup="menu">${icon('arrow-down-up', 'icon-sm')}<span class="hide-mobile">Ordenar</span></button>
        <span class="grow"></span>
        <label class="hj-buscar search" hidden>${icon('search')}<input class="input input-sm" type="search" placeholder="Buscar en la hoja…" aria-label="Buscar en la hoja"><span class="small muted tabular hj-buscar-n"></span></label>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="buscar" title="Buscar (Ctrl+F)" aria-label="Buscar en la hoja">${icon('search')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-h="mas" title="Más: importar, exportar, tareas" aria-label="Más acciones de la hoja" aria-haspopup="menu">${icon('ellipsis')}</button>
      </div>
      <div class="hj-formula">
        <span class="hj-ref tabular" aria-label="Celda activa"></span>
        <span class="hj-fx" aria-hidden="true">${icon('square-function', 'icon-sm')}</span>
        <input class="hj-fx-input" aria-label="Contenido de la celda" autocomplete="off" spellcheck="false">
        <span class="hj-fx-error small" role="alert"></span>
        <span class="hj-estado small muted" role="status" aria-live="polite"></span>
      </div>
      <div class="hj-rejilla" role="grid" aria-label="Hoja de cálculo" aria-multiselectable="true" tabindex="0">
        <table class="hj-tabla"><colgroup></colgroup><thead></thead><tbody></tbody></table>
        <div class="hj-sel" aria-hidden="true"><span class="hj-asa" title="Arrastra para rellenar"></span></div>
        <div class="hj-refs" aria-hidden="true"></div>
      </div>
    </div>`;
    const raiz = host.querySelector('.hj');
    const q = (s) => raiz.querySelector(s);
    const rejilla = q('.hj-rejilla'), tabla = q('.hj-tabla'), colgroup = tabla.querySelector('colgroup');
    const thead = tabla.querySelector('thead'), tbody = tabla.querySelector('tbody');
    const marco = q('.hj-sel'), capaRefs = q('.hj-refs'), fx = q('.hj-fx-input'), refEl = q('.hj-ref');
    const estado = q('.hj-estado');

    /* ---------- Medidas ---------- */
    const ancho = (c) => doc.cols?.[L(c)]?.ancho || ANCHO;
    const tipo = (c) => doc.cols?.[L(c)]?.tipo || 'auto';
    const tipoDe = (c, r) => doc.estilos?.[R(c, r)]?.tipo || tipo(c);  // la celda puede tener formato propio
    let primeraCol = new Map();  // fila → primera columna con algo (una casilla vacía se enseña si hay datos a su izquierda)
    const izq = (c) => { let x = CAB_W; for (let k = 1; k < c; k++) x += ancho(k); return x; };
    const cabecera = () => doc.cabecera !== false;
    const filaY = (r) => FILA_H + (r - 1) * FILA_H;  // bajo la fila de letras
    const vinculoDe = new Map();
    function indexarVinculos() {
      vinculoDe.clear();
      for (const v of vinculos) {
        let cs;
        try { cs = celdasDe(v.rango); } catch { cs = []; }
        cs.forEach((k) => { if (!vinculoDe.has(k)) vinculoDe.set(k, []); vinculoDe.get(k).push(v); });
      }
    }
    function celdasDe(rango) {
      const [a, b] = rango.split(':').map(M.parseRef);
      const out = [];
      if (!b) return [R(a.c, a.r)];
      for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) out.push(R(c, r));
      return out;
    }
    indexarVinculos();

    /* ---------- Pintar (filas virtualizadas: solo las que se ven y un margen) ---------- */
    let visibles = [0, 0];
    function pintarCabecera() {
      colgroup.innerHTML = `<col style="width:${CAB_W}px">` + Array.from({ length: doc.ncols }, (_, i) => `<col style="width:${ancho(i + 1)}px">`).join('');
      tabla.style.width = `${izq(doc.ncols + 1)}px`;
      thead.innerHTML = `<tr class="hj-letras"><th class="hj-esquina" scope="col"><button type="button" class="hj-todo" aria-label="Seleccionar toda la hoja" title="Todo"></button></th>${
        Array.from({ length: doc.ncols }, (_, i) => {
          const c = i + 1, t = tipo(c);
          return `<th scope="col" class="hj-col" data-col="${c}" aria-label="Columna ${L(c)}${t !== 'auto' ? `, ${TIPOS.find((x) => x[0] === t)?.[1]}` : ''}"><span class="hj-col-in">${L(c)}${t !== 'auto' ? icon(TIPOS.find((x) => x[0] === t)[2], 'icon-xs hj-col-tipo') : ''}</span><span class="hj-col-borde" data-borde="${c}" title="Arrastra para cambiar el ancho; doble clic, ajustar"></span></th>`;
        }).join('')}</tr>`;
    }
    function td(c, r) {
      const k = R(c, r);
      const raw = doc.celdas[k];
      const v = libro.valor(k);
      const t = tipoDe(c, r);
      const est = doc.estilos?.[k] || {};
      const cls = ['hj-c'];
      if (M.esErr(v)) cls.push('is-err');
      else if (typeof v === 'number') cls.push('is-num');
      if (est.b) cls.push('is-b');
      if (est.i) cls.push('is-i');
      if (est.al) cls.push(`al-${est.al}`);
      if (typeof raw === 'string' && raw.startsWith('=')) cls.push('is-fx');
      const vs = vinculoDe.get(k);
      if (vs) cls.push('is-vinc');
      if (buscar && String(libro.mostrar(k)).toLowerCase().includes(buscar)) cls.push('is-hallado');
      const estilo = est.fondo ? ` style="--fondo:${escapeHtml(est.fondo)}"` : '';
      const titulo = vs ? ` title="${escapeHtml(vs.map((x) => `Tarea: ${x.item?.texto || ''} (${accionTexto(x)})`).join('\n'))}"` : '';
      let dentro;
      if (t === 'casilla' && (typeof v === 'boolean' || (raw === undefined && primeraCol.get(r) < c))) {
        dentro = `<span class="hj-check${v === true ? ' is-on' : ''}" role="checkbox" aria-checked="${v === true}" aria-label="${k}">${v === true ? icon('check', 'icon-xs') : ''}</span>`;
      } else dentro = escapeHtml(libro.mostrar(k));
      return `<td class="${cls.join(' ')}" data-c="${c}" data-r="${r}" role="gridcell"${estilo}${titulo}>${dentro}</td>`;
    }
    function filaHtml(r) {
      let h = `<tr data-r="${r}"${r === 1 && cabecera() ? ' class="is-cab"' : ''}><th scope="row" class="hj-fila" data-fila="${r}">${r}</th>`;
      for (let c = 1; c <= doc.ncols; c++) h += td(c, r);
      return h + '</tr>';
    }
    function pintar(forzar = false) {
      const alto = rejilla.clientHeight || 600;
      const desde = Math.max(1, Math.floor(rejilla.scrollTop / FILA_H) - 10);
      const hasta = Math.min(doc.filas, desde + Math.ceil(alto / FILA_H) + 20);
      if (!forzar && visibles[0] === desde && visibles[1] === hasta) return;
      visibles = [desde, hasta];
      let h = '';
      // La fila 1 de cabecera se queda arriba (sticky) aunque se haya desplazado: siempre se pinta
      const cabFija = cabecera() && desde > 1;
      if (cabFija) h += filaHtml(1).replace('<tr ', '<tr data-fija ');
      if (desde > 1) h += `<tr class="hj-hueco" aria-hidden="true"><td colspan="${doc.ncols + 1}" style="height:${(desde - 1 - (cabFija ? 1 : 0)) * FILA_H}px"></td></tr>`;
      for (let r = desde; r <= hasta; r++) h += filaHtml(r);
      if (hasta < doc.filas) h += `<tr class="hj-hueco" aria-hidden="true"><td colspan="${doc.ncols + 1}" style="height:${(doc.filas - hasta) * FILA_H}px"></td></tr>`;
      tbody.innerHTML = h;
      colocarSel();
    }
    function repintarTodo() {
      libro = M.libro(doc);
      primeraCol = new Map();
      for (const k of Object.keys(doc.celdas)) { const p = M.parseRef(k); if (!(primeraCol.get(p.r) <= p.c)) primeraCol.set(p.r, p.c); }
      pintarCabecera();
      pintar(true);
      barraEstado();
    }
    rejilla.addEventListener('scroll', () => requestAnimationFrame(() => pintar()), { passive: true });
    const ro = new ResizeObserver(() => pintar());
    ro.observe(rejilla);

    /* ---------- Selección ---------- */
    const norm = () => ({ c1: Math.min(sel.c, sel.c2), r1: Math.min(sel.r, sel.r2), c2: Math.max(sel.c, sel.c2), r2: Math.max(sel.r, sel.r2) });
    function colocarSel() {
      const s = norm();
      const x = izq(s.c1), y = filaY(s.r1);
      marco.style.transform = `translate(${x}px, ${y}px)`;
      marco.style.width = `${izq(s.c2 + 1) - x}px`;
      marco.style.height = `${(s.r2 - s.r1 + 1) * FILA_H}px`;
      marco.classList.toggle('is-varias', s.c1 !== s.c2 || s.r1 !== s.r2);
      thead.querySelectorAll('.hj-col').forEach((th) => th.classList.toggle('is-sel', +th.dataset.col >= s.c1 && +th.dataset.col <= s.c2));
      tbody.querySelectorAll('.hj-fila').forEach((th) => th.classList.toggle('is-sel', +th.dataset.fila >= s.r1 && +th.dataset.fila <= s.r2));
      tbody.querySelectorAll('.hj-c.is-activa').forEach((el) => el.classList.remove('is-activa'));
      const act = tbody.querySelector(`.hj-c[data-c="${sel.c}"][data-r="${sel.r}"]`);
      act?.classList.add('is-activa');
      if (act) rejilla.setAttribute('aria-activedescendant', '');
    }
    function alCambiarSel() {
      colocarSel();
      const k = R(sel.c, sel.r);
      const s = norm();
      refEl.textContent = s.c1 === s.c2 && s.r1 === s.r2 ? k : `${R(s.c1, s.r1)}:${R(s.c2, s.r2)}`;
      if (!editando) fx.value = libro.editar(k);
      const err = libro.error(k);
      q('.hj-fx-error').textContent = err ? `Fórmula: ${err}` : '';
      const t = tipoDe(sel.c, sel.r);
      const tt = TIPOS.find((x) => x[0] === t);
      q('[data-h="tipo"]').innerHTML = `${icon(tt[2], 'icon-sm')}<span>${tt[1]}</span>${icon('chevron-down', 'icon-sm')}`;
      const est = doc.estilos?.[k] || {};
      q('[data-h="b"]').setAttribute('aria-pressed', String(!!est.b));
      q('[data-h="i"]').setAttribute('aria-pressed', String(!!est.i));
      barraEstado();
    }
    function mover(dc, dr, ampliar = false, saltar = false) {
      let c = ampliar ? sel.c2 : sel.c, r = ampliar ? sel.r2 : sel.r;
      if (saltar) {
        const lleno = (cc, rr) => doc.celdas[R(cc, rr)] !== undefined;
        const paso = () => { c += dc; r += dr; };
        if (lleno(c, r) && lleno(c + dc, r + dr)) { while (c + dc >= 1 && r + dr >= 1 && c + dc <= doc.ncols && r + dr <= doc.filas && lleno(c + dc, r + dr)) paso(); }
        else { paso(); while (c >= 1 && r >= 1 && c <= doc.ncols && r <= doc.filas && !lleno(c, r)) paso(); }
      } else { c += dc; r += dr; }
      c = Math.max(1, Math.min(doc.ncols, c));
      r = Math.max(1, Math.min(doc.filas, r));
      if (ampliar) { sel.c2 = c; sel.r2 = r; } else sel = { c, r, c2: c, r2: r };
      verCelda(ampliar ? sel.c2 : sel.c, ampliar ? sel.r2 : sel.r);
      alCambiarSel();
    }
    function verCelda(c, r) {
      const top = filaY(r), bottom = top + FILA_H;
      const fija = FILA_H * (cabecera() && r > 1 ? 2 : 1);
      if (top - fija + FILA_H < rejilla.scrollTop + FILA_H) rejilla.scrollTop = Math.max(0, top - fija);
      else if (bottom > rejilla.scrollTop + rejilla.clientHeight) rejilla.scrollTop = bottom - rejilla.clientHeight;
      const x = izq(c), x2 = x + ancho(c);
      if (x - CAB_W < rejilla.scrollLeft) rejilla.scrollLeft = x - CAB_W;
      else if (x2 > rejilla.scrollLeft + rejilla.clientWidth) rejilla.scrollLeft = x2 - rejilla.clientWidth;
      pintar();
    }
    function barraEstado() {
      const s = norm();
      if (s.c1 === s.c2 && s.r1 === s.r2) {
        const vs = vinculoDe.get(R(s.c1, s.r1));
        estadoSel(vs ? vs.map((v) => `«${v.item?.texto?.split('\n')[0].slice(0, 40) || 'Tarea'}»${v.item?.hecha ? ' (hecha)' : ''}: ${accionTexto(v)}`).join(' · ') : '');
        return;
      }
      const nums = [];
      let n = 0;
      for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) {
        const v = libro.valor(R(c, r));
        if (v !== null && v !== '') n++;
        if (typeof v === 'number') nums.push(v);
      }
      const f = (x) => M.formatear(Math.round(x * 100) / 100, { ...(doc.cols?.[L(s.c1)] || {}), dec: undefined });
      estadoSel(nums.length ? `Suma ${f(nums.reduce((a, b) => a + b, 0))} · Media ${f(nums.reduce((a, b) => a + b, 0) / nums.length)} · ${n} con datos` : `${n} con datos`);
    }
    let textoGuardado = '';
    function estadoSel(t) { estado.textContent = t || textoGuardado; }
    function avisar(t) { textoGuardado = t; if (!estado.textContent || /Guard|Cambi|Sin conex/.test(estado.textContent)) estado.textContent = t; }

    /* ---------- Cambios: documento nuevo → diferencia → servidor ---------- */
    function aplicar(nuevo, { historial = true } = {}) {
      const viejo = doc;
      if (historial) { deshacer.push(copia(viejo)); if (deshacer.length > 200) deshacer.shift(); rehacer.length = 0; }
      doc = nuevo;
      encolar(diferencia(viejo, nuevo));
      repintarTodo();
      alCambiarSel();
    }
    function diferencia(a, b) {
      const d = { celdas: {}, cols: {}, estilos: {}, meta: {} };
      for (const k of new Set([...Object.keys(a.celdas || {}), ...Object.keys(b.celdas || {})])) {
        if (JSON.stringify(a.celdas?.[k]) !== JSON.stringify(b.celdas?.[k])) d.celdas[k] = b.celdas?.[k] ?? null;
      }
      for (const k of new Set([...Object.keys(a.estilos || {}), ...Object.keys(b.estilos || {})])) {
        if (JSON.stringify(a.estilos?.[k]) !== JSON.stringify(b.estilos?.[k])) {
          d.estilos[k] = b.estilos?.[k] ?? null;  // el servidor sustituye el estilo entero
        }
      }
      for (const k of new Set([...Object.keys(a.cols || {}), ...Object.keys(b.cols || {})])) {
        if (JSON.stringify(a.cols?.[k]) !== JSON.stringify(b.cols?.[k])) d.cols[k] = b.cols?.[k] ? { tipo: 'auto', ...b.cols[k] } : null;
      }
      for (const k of ['filas', 'ncols', 'cabecera']) if (a[k] !== b[k]) d.meta[k] = b[k];
      return d;
    }
    function encolar(d) {
      pend ||= { celdas: {}, cols: {}, estilos: {}, meta: {} };
      for (const p of ['celdas', 'cols', 'estilos', 'meta']) Object.assign(pend[p], d[p]);
      avisar('Cambios sin guardar…');
      clearTimeout(temporizador);
      temporizador = setTimeout(guardar, 500);
    }
    async function guardar() {
      if (guardando || !pend) return;
      guardando = true;
      const envio = pend;
      pend = null;
      try {
        const r = await api(`/api/hojas/${id}/cambios`, { method: 'POST', body: { ...envio, base_rev: rev }, quiet: true });
        rev = r.rev;
        if (r.datos) {  // alguien más guardó entre medias: lo suyo y lo nuestro ya están mezclados en el servidor
          doc = r.datos;
          if (pend) for (const [k, v] of Object.entries(pend.celdas)) { if (v === null) delete doc.celdas[k]; else doc.celdas[k] = v; }
          repintarTodo();
        }
        avisar('Guardado');
      } catch (e) {
        pend = pend ? { celdas: { ...envio.celdas, ...pend.celdas }, cols: { ...envio.cols, ...pend.cols }, estilos: { ...envio.estilos, ...pend.estilos }, meta: { ...envio.meta, ...pend.meta } } : envio;
        avisar(e.status ? `No se pudo guardar: ${e.message}` : 'Sin conexión: se reintentará');
        clearTimeout(temporizador);
        temporizador = setTimeout(guardar, 5000);
      } finally {
        guardando = false;
        if (pend) { clearTimeout(temporizador); temporizador = setTimeout(guardar, 300); }
      }
    }
    // ¿Cambió fuera? (una tarea vinculada que se completó, otro dispositivo)
    async function refrescar() {
      if (pend || guardando || editando || document.hidden) return;
      let d;
      try { d = await api(`/api/hojas/${id}`, { quiet: true }); } catch { return; }
      if (pend || editando) return;
      vinculos = d.vinculos || [];
      indexarVinculos();
      if (d.rev !== rev) { rev = d.rev; doc = d.datos; repintarTodo(); alCambiarSel(); avisar('Actualizada'); }
      else pintar(true);
    }
    const intervalo = setInterval(refrescar, 20000);
    const alVincular = (e) => { if (!e.detail?.hoja_id || e.detail.hoja_id === id) refrescar(); };
    document.addEventListener('hojas:cambio', alVincular);
    const alVolver = () => { if (!document.hidden) refrescar(); };
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('focus', alVolver);

    /* ---------- Editar celdas ---------- */
    function poner(cambios) {  // { 'A1': valor|null } → documento nuevo
      const n = copia(doc);
      for (const [k, v] of Object.entries(cambios)) { if (v === null || v === undefined || v === '') delete n.celdas[k]; else n.celdas[k] = v; }
      // La hoja crece sola si se escribe en el borde
      for (const k of Object.keys(cambios)) { const p = M.parseRef(k); if (p.r >= n.filas) n.filas = Math.min(2000, p.r + 10); if (p.c > n.ncols) n.ncols = Math.min(104, p.c); }
      aplicar(n);
    }
    function empezarEdicion(texto = null) {
      if (editando) return;
      const k = R(sel.c, sel.r);
      const original = libro.editar(k);
      const input = document.createElement('input');
      input.className = 'hj-editor';
      input.setAttribute('aria-label', `Editar ${k}`);
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.value = texto ?? original;
      input.style.transform = `translate(${izq(sel.c)}px, ${filaY(sel.r)}px)`;
      input.style.width = `${Math.max(ancho(sel.c), 160)}px`;
      rejilla.appendChild(input);
      editando = { c: sel.c, r: sel.r, input, original };
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.addEventListener('input', () => { fx.value = input.value; pintarRefs(input.value); });
      input.addEventListener('keydown', teclaEditor);
      input.addEventListener('blur', () => setTimeout(() => { if (editando?.input === input && document.activeElement !== fx) terminarEdicion(true); }, 0));
      fx.value = input.value;
      pintarRefs(input.value);
    }
    function terminarEdicion(guardarlo, mov = null) {
      if (!editando) return;
      const { c, r, input, original } = editando;
      const texto = input.value;
      editando = null;
      input.remove();
      capaRefs.innerHTML = '';
      if (guardarlo && texto !== original) {
        const nuevo = M.entrada(texto, tipoDe(c, r));
        poner({ [R(c, r)]: nuevo });
      }
      rejilla.focus({ preventScroll: true });
      if (mov) mover(...mov); else alCambiarSel();
    }
    function teclaEditor(e) {
      if (e.key === 'Enter') { e.preventDefault(); terminarEdicion(true, [0, e.shiftKey ? -1 : 1]); }
      else if (e.key === 'Tab') { e.preventDefault(); terminarEdicion(true, [e.shiftKey ? -1 : 1, 0]); }
      else if (e.key === 'Escape') { e.preventDefault(); terminarEdicion(false); }
    }
    // Barra de fórmula: lo mismo que la celda
    fx.addEventListener('focus', () => { if (!editando) { empezarEdicion(); fx.focus(); } });
    fx.addEventListener('input', () => { if (editando) { editando.input.value = fx.value; pintarRefs(fx.value); } });
    fx.addEventListener('keydown', (e) => { if (editando) teclaEditor(e); });
    // Al pulsarla, el foco pasa un instante por la celda (empezarEdicion) y vuelve: eso no es salir de la barra
    fx.addEventListener('blur', () => setTimeout(() => { if (editando && ![editando.input, fx].includes(document.activeElement)) terminarEdicion(true); }, 0));

    // Mientras se escribe una fórmula, sus referencias se ven de colores en la rejilla
    const COLORES = ['var(--c-event, #89b4fa)', 'var(--success)', 'var(--warning)', 'var(--c-routine, #cba6f7)', 'var(--danger)'];
    function pintarRefs(texto) {
      capaRefs.innerHTML = '';
      if (!texto.startsWith('=')) return;
      M.refs(texto).forEach((g, i) => {
        const r2 = Math.min(g.r2, doc.filas), c2 = Math.min(g.c2, doc.ncols);
        const b = document.createElement('span');
        b.style.cssText = `transform:translate(${izq(g.c1)}px,${filaY(g.r1)}px);width:${izq(c2 + 1) - izq(g.c1)}px;height:${(r2 - g.r1 + 1) * FILA_H}px;--ref:${COLORES[i % COLORES.length]}`;
        capaRefs.appendChild(b);
      });
    }
    // Con una fórmula a medias tras un operador o «(», pulsar una celda (o arrastrar) mete su referencia
    function admiteRef() {
      const inp = editando?.input;
      if (!inp || !inp.value.startsWith('=')) return false;
      const antes = inp.value.slice(0, inp.selectionStart ?? inp.value.length);
      return /[=(+\-*/^&;,<>:]\s*$/.test(antes) || /[A-Z]{1,2}\d+(:[A-Z]{1,2}\d+)?$/i.test(antes) && editando.refPuesta;
    }

    /* ---------- Ratón ---------- */
    let arrastre = null;
    rejilla.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('.hj-editor')) return;
      const borde = e.target.closest('[data-borde]');
      if (borde) { empezarAncho(e, +borde.dataset.borde); return; }
      if (e.target.closest('.hj-asa')) { empezarRelleno(e); return; }
      if (e.target.closest('.hj-todo')) { sel = { c: 1, r: 1, c2: doc.ncols, r2: doc.filas }; alCambiarSel(); return; }
      const th = e.target.closest('.hj-col');
      if (th) { const c = +th.dataset.col; if (editando) terminarEdicion(true); sel = e.shiftKey ? { ...sel, c2: c, r2: doc.filas } : { c, r: 1, c2: c, r2: doc.filas }; arrastre = { col: true }; alCambiarSel(); return; }
      const fr = e.target.closest('.hj-fila');
      if (fr) { const r = +fr.dataset.fila; if (editando) terminarEdicion(true); sel = e.shiftKey ? { ...sel, r2: r, c2: doc.ncols } : { c: 1, r, c2: doc.ncols, r2: r }; arrastre = { fila: true }; alCambiarSel(); return; }
      const cel = e.target.closest('.hj-c');
      if (!cel) return;
      const c = +cel.dataset.c, r = +cel.dataset.r;
      if (admiteRef()) {  // meter la referencia en la fórmula a medias
        e.preventDefault();
        const inp = editando.input;
        const p = inp.selectionStart ?? inp.value.length;
        let antes = inp.value.slice(0, p);
        if (editando.refPuesta) antes = antes.replace(/[A-Z]{1,2}\d+(:[A-Z]{1,2}\d+)?$/i, '');
        inp.value = antes + R(c, r) + inp.value.slice(p);
        const fin = (antes + R(c, r)).length;
        inp.setSelectionRange(fin, fin);
        editando.refPuesta = { c, r, ini: antes.length };
        fx.value = inp.value;
        pintarRefs(inp.value);
        arrastre = { ref: true };
        return;
      }
      if (editando) terminarEdicion(true);
      if (tipoDe(c, r) === 'casilla' && e.target.closest('.hj-check')) {
        e.preventDefault();
        sel = { c, r, c2: c, r2: r };
        alternarCasillas();
        return;
      }
      // En una pantalla táctil, tocar la celda que ya estaba elegida la edita (el doble toque amplía la página)
      if (e.pointerType === 'touch' && sel.c === c && sel.r === r && sel.c2 === c && sel.r2 === r) { empezarEdicion(); return; }
      if (e.shiftKey) { sel.c2 = c; sel.r2 = r; } else sel = { c, r, c2: c, r2: r };
      if (e.pointerType === 'touch') { alCambiarSel(); return; }  // arrastrar con el dedo desplaza la hoja
      arrastre = { celdas: true };
      rejilla.setPointerCapture?.(e.pointerId);
      alCambiarSel();
      rejilla.focus({ preventScroll: true });
    });
    rejilla.addEventListener('pointermove', (e) => {
      if (!arrastre || arrastre.ancho || arrastre.relleno) return;
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.hj-c, .hj-col, .hj-fila');
      if (!el) return;
      if (arrastre.ref && el.matches('.hj-c') && editando?.refPuesta) {
        const a = editando.refPuesta, c = +el.dataset.c, r = +el.dataset.r;
        const inp = editando.input;
        const txt = c === a.c && r === a.r ? R(c, r) : `${R(Math.min(a.c, c), Math.min(a.r, r))}:${R(Math.max(a.c, c), Math.max(a.r, r))}`;
        const resto = inp.value.slice(a.ini).replace(/^[A-Z]{1,2}\d+(:[A-Z]{1,2}\d+)?/i, '');
        inp.value = inp.value.slice(0, a.ini) + txt + resto;
        inp.setSelectionRange(a.ini + txt.length, a.ini + txt.length);
        fx.value = inp.value;
        pintarRefs(inp.value);
        return;
      }
      if (arrastre.celdas && el.matches('.hj-c')) { sel.c2 = +el.dataset.c; sel.r2 = +el.dataset.r; alCambiarSel(); }
      else if (arrastre.col && el.dataset.col) { sel.c2 = +el.dataset.col; alCambiarSel(); }
      else if (arrastre.fila && el.dataset.fila) { sel.r2 = +el.dataset.fila; alCambiarSel(); }
    });
    const soltar = () => { if (arrastre?.ref) editando?.input.focus(); arrastre = null; };
    rejilla.addEventListener('pointerup', soltar);
    rejilla.addEventListener('pointercancel', soltar);
    rejilla.addEventListener('dblclick', (e) => {
      const borde = e.target.closest('[data-borde]');
      if (borde) { autoAncho(+borde.dataset.borde); return; }
      const th = e.target.closest('.hj-col');
      if (th) { menuColumna(th, +th.dataset.col); return; }
      if (e.target.closest('.hj-c') && !e.target.closest('.hj-check')) empezarEdicion();
    });
    rejilla.addEventListener('contextmenu', (e) => {
      const th = e.target.closest('.hj-col');
      const fr = e.target.closest('.hj-fila');
      const cel = e.target.closest('.hj-c');
      if (!th && !fr && !cel) return;
      e.preventDefault();
      const punto = ancla(e.clientX, e.clientY);
      if (th) { const c = +th.dataset.col; if (c < Math.min(sel.c, sel.c2) || c > Math.max(sel.c, sel.c2)) sel = { c, r: 1, c2: c, r2: doc.filas }; alCambiarSel(); menuColumna(punto, c); return; }
      if (fr) { const r = +fr.dataset.fila; if (r < Math.min(sel.r, sel.r2) || r > Math.max(sel.r, sel.r2)) sel = { c: 1, r, c2: doc.ncols, r2: r }; alCambiarSel(); menuFila(punto, r); return; }
      const c = +cel.dataset.c, r = +cel.dataset.r, s = norm();
      if (c < s.c1 || c > s.c2 || r < s.r1 || r > s.r2) { sel = { c, r, c2: c, r2: r }; alCambiarSel(); }
      menuCelda(punto);
    });

    // El menú del clic derecho nace donde se pulsó: un ancla de 1 px que, al recibir el foco de vuelta, lo da a la rejilla
    function ancla(x, y) {
      let a = raiz.querySelector('.hj-ancla');
      if (!a) {
        a = document.createElement('span');
        a.className = 'hj-ancla';
        a.tabIndex = -1;
        a.addEventListener('focus', () => rejilla.focus({ preventScroll: true }));
        raiz.appendChild(a);
      }
      a.style.left = `${x}px`;
      a.style.top = `${y}px`;
      return a;
    }

    /* Ancho de columna: arrastrar el borde; doble clic, a lo que mide lo escrito */
    function empezarAncho(e, c) {
      e.preventDefault();
      const x0 = e.clientX, w0 = ancho(c);
      arrastre = { ancho: true };
      const mov = (ev) => {
        const w = Math.max(40, Math.min(800, Math.round(w0 + ev.clientX - x0)));
        doc.cols = { ...doc.cols, [L(c)]: { ...(doc.cols?.[L(c)] || {}), ancho: w } };
        pintarCabecera();
        colocarSel();
      };
      const fin = () => {
        window.removeEventListener('pointermove', mov);
        window.removeEventListener('pointerup', fin);
        arrastre = null;
        const w = ancho(c);
        doc.cols[L(c)].ancho = w0;  // aplicar() lo pone de verdad (y entra en el historial)
        const n = copia(doc);
        n.cols[L(c)] = { ...n.cols[L(c)], ancho: w };
        if (w !== w0) aplicar(n);
      };
      window.addEventListener('pointermove', mov);
      window.addEventListener('pointerup', fin);
    }
    function autoAncho(c) {
      const medidor = document.createElement('span');
      medidor.className = 'hj-medidor';
      raiz.appendChild(medidor);
      let w = 40;
      for (let r = 1; r <= Math.min(doc.filas, 400); r++) {
        const t = libro.mostrar(R(c, r));
        if (!t) continue;
        medidor.textContent = t;
        w = Math.max(w, medidor.offsetWidth + 20);
      }
      medidor.remove();
      const n = copia(doc);
      n.cols = { ...n.cols, [L(c)]: { ...(n.cols?.[L(c)] || {}), ancho: Math.min(480, w) } };
      aplicar(n);
    }

    /* Rellenar arrastrando la esquina: copia (las fórmulas se desplazan) o sigue la serie de números */
    function empezarRelleno(e) {
      e.preventDefault();
      e.stopPropagation();
      const s0 = norm();
      arrastre = { relleno: true };
      let destino = { ...s0 };
      const sombra = document.createElement('div');
      sombra.className = 'hj-relleno';
      rejilla.appendChild(sombra);
      const mov = (ev) => {
        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.hj-c');
        if (!el) return;
        const c = +el.dataset.c, r = +el.dataset.r;
        // Hacia donde más se aleja: abajo/arriba o a los lados
        const dr = r > s0.r2 ? r - s0.r2 : r < s0.r1 ? r - s0.r1 : 0;
        const dc = c > s0.c2 ? c - s0.c2 : c < s0.c1 ? c - s0.c1 : 0;
        destino = Math.abs(dr) >= Math.abs(dc)
          ? { c1: s0.c1, c2: s0.c2, r1: Math.min(s0.r1, r), r2: Math.max(s0.r2, r) }
          : { r1: s0.r1, r2: s0.r2, c1: Math.min(s0.c1, c), c2: Math.max(s0.c2, c) };
        sombra.style.cssText = `transform:translate(${izq(destino.c1)}px,${filaY(destino.r1)}px);width:${izq(destino.c2 + 1) - izq(destino.c1)}px;height:${(destino.r2 - destino.r1 + 1) * FILA_H}px`;
      };
      const fin = () => {
        window.removeEventListener('pointermove', mov);
        window.removeEventListener('pointerup', fin);
        sombra.remove();
        arrastre = null;
        if (destino.r1 === s0.r1 && destino.r2 === s0.r2 && destino.c1 === s0.c1 && destino.c2 === s0.c2) return;
        rellenar(s0, destino);
      };
      window.addEventListener('pointermove', mov);
      window.addEventListener('pointerup', fin);
    }
    function rellenar(s0, d) {
      const cambios = {};
      const vertical = d.c1 === s0.c1 && d.c2 === s0.c2;
      const lineas = vertical ? [s0.c1, s0.c2] : [s0.r1, s0.r2];
      for (let l = lineas[0]; l <= lineas[1]; l++) {
        const origen = [];
        const n0 = vertical ? s0.r1 : s0.c1, n1 = vertical ? s0.r2 : s0.c2;
        for (let i = n0; i <= n1; i++) origen.push({ i, raw: doc.celdas[vertical ? R(l, i) : R(i, l)] });
        // Serie: todo números (o uno solo que no es casilla) con paso constante
        const nums = origen.map((o) => (typeof o.raw === 'number' ? o.raw : null));
        const serie = origen.length > 1 && nums.every((x) => x !== null) && nums.every((x, k) => k < 2 || x - nums[k - 1] === nums[1] - nums[0]);
        const paso = serie ? nums[1] - nums[0] : 0;
        const desde = vertical ? d.r1 : d.c1, hasta = vertical ? d.r2 : d.c2;
        for (let i = desde; i <= hasta; i++) {
          if (i >= n0 && i <= n1) continue;
          const k = ((i - n0) % origen.length + origen.length) % origen.length;
          const o = origen[k];
          let v = o.raw;
          if (serie) v = nums[nums.length - 1] + paso * (i - n1);
          else if (typeof v === 'string' && v.startsWith('=')) v = M.desplazar(v, vertical ? 0 : i - o.i, vertical ? i - o.i : 0);
          cambios[vertical ? R(l, i) : R(i, l)] = v ?? null;
        }
      }
      sel = { c: d.c1, r: d.r1, c2: d.c2, r2: d.r2 };
      poner(cambios);
    }

    /* ---------- Teclado ---------- */
    rejilla.addEventListener('keydown', (e) => {
      if (editando || e.target !== rejilla) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key;
      const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[k];
      if (dir) { e.preventDefault(); mover(dir[0], dir[1], e.shiftKey, ctrl); return; }
      if (k === 'Enter') { e.preventDefault(); if (e.shiftKey) mover(0, -1); else empezarEdicion(); return; }
      if (k === 'Tab') { e.preventDefault(); mover(e.shiftKey ? -1 : 1, 0); return; }
      if (k === 'F2') { e.preventDefault(); empezarEdicion(); return; }
      if (k === 'Home') { e.preventDefault(); sel = ctrl ? { c: 1, r: 1, c2: 1, r2: 1 } : { c: 1, r: sel.r, c2: 1, r2: sel.r }; verCelda(sel.c, sel.r); alCambiarSel(); return; }
      if (k === 'PageDown' || k === 'PageUp') { e.preventDefault(); mover(0, (k === 'PageDown' ? 1 : -1) * Math.floor(rejilla.clientHeight / FILA_H), e.shiftKey); return; }
      if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); borrarSel(); return; }
      if (k === ' ' && tipoDe(sel.c, sel.r) === 'casilla') { e.preventDefault(); alternarCasillas(); return; }
      if (ctrl && (k === 'z' || k === 'Z')) { e.preventDefault(); if (e.shiftKey) volver(rehacer, deshacer); else volver(deshacer, rehacer); return; }
      if (ctrl && (k === 'y' || k === 'Y')) { e.preventDefault(); volver(rehacer, deshacer); return; }
      if (ctrl && (k === 'b' || k === 'B')) { e.preventDefault(); estilo('b'); return; }
      if (ctrl && (k === 'i' || k === 'I')) { e.preventDefault(); estilo('i'); return; }
      if (ctrl && (k === 'a' || k === 'A')) { e.preventDefault(); sel = { c: 1, r: 1, c2: doc.ncols, r2: doc.filas }; alCambiarSel(); return; }
      if (ctrl && (k === 'f' || k === 'F')) { e.preventDefault(); abrirBuscar(); return; }
      if (!ctrl && !e.altKey && k.length === 1) { e.preventDefault(); empezarEdicion(k); }
    });
    // Las teclas que usa la rejilla (va después de su manejador) no llegan a los atajos de la página (C captura, / busca, 1–8 pestañas…)
    rejilla.addEventListener('keydown', (e) => { if (e.defaultPrevented) e.stopPropagation(); });
    function volver(de, a) {
      if (!de.length) return;
      a.push(copia(doc));
      const viejo = doc;
      doc = de.pop();
      encolar(diferencia(viejo, doc));
      repintarTodo();
      sel = { c: Math.min(sel.c, doc.ncols), r: Math.min(sel.r, doc.filas), c2: Math.min(sel.c2, doc.ncols), r2: Math.min(sel.r2, doc.filas) };
      alCambiarSel();
    }
    function borrarSel() {
      const s = norm(), cambios = {};
      for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) if (doc.celdas[R(c, r)] !== undefined) cambios[R(c, r)] = null;
      if (Object.keys(cambios).length) poner(cambios);
    }
    function alternarCasillas() {
      const s = norm(), cambios = {};
      const todas = [];
      for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) if (tipoDe(c, r) === 'casilla' && !String(doc.celdas[R(c, r)] ?? '').startsWith('=')) todas.push(R(c, r));
      const marcar = !todas.every((k) => doc.celdas[k] === true);
      todas.forEach((k) => { cambios[k] = marcar; });
      if (todas.length) poner(cambios);
    }
    function estilo(clave, valor) {
      const s = norm(), n = copia(doc);
      n.estilos ||= {};
      const actual = n.estilos[R(sel.c, sel.r)]?.[clave];
      const v = valor !== undefined ? valor : (actual ? 0 : 1);
      for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) {
        const k = R(c, r);
        const e = { ...(n.estilos[k] || {}), [clave]: v };
        Object.keys(e).forEach((x) => { if (!e[x]) delete e[x]; });
        if (Object.keys(e).length) n.estilos[k] = e; else delete n.estilos[k];
      }
      aplicar(n);
    }

    /* ---------- Copiar y pegar (texto con tabuladores: Excel, Sheets, LibreOffice) ---------- */
    let portapapeles = null;  // lo copiado aquí, con sus fórmulas (para desplazarlas al pegar)
    function textoSel() {
      const s = norm(), filas = [];
      for (let r = s.r1; r <= s.r2; r++) {
        const f = [];
        for (let c = s.c1; c <= s.c2; c++) { const t = libro.mostrar(R(c, r)); f.push(/[\t\n"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t); }
        filas.push(f.join('\t'));
      }
      return filas.join('\n');
    }
    function alCopiar(e, cortar) {
      if (editando || document.activeElement !== rejilla) return;
      e.preventDefault();
      const s = norm();
      const texto = textoSel();
      const crudo = [];
      for (let r = s.r1; r <= s.r2; r++) { const f = []; for (let c = s.c1; c <= s.c2; c++) f.push(doc.celdas[R(c, r)]); crudo.push(f); }
      portapapeles = { texto, crudo, c: s.c1, r: s.r1 };
      e.clipboardData.setData('text/plain', texto);
      if (cortar) borrarSel();
      avisar(cortar ? 'Cortado' : 'Copiado');
    }
    function alPegar(e) {
      if (editando || document.activeElement !== rejilla) return;
      e.preventDefault();
      const texto = e.clipboardData.getData('text/plain');
      if (!texto) return;
      const propio = portapapeles && portapapeles.texto === texto.replace(/\r\n/g, '\n');
      const filas = propio ? portapapeles.crudo : parseTSV(texto);
      const cambios = {};
      const s = norm();
      // Una sola celda copiada y varias elegidas: se repite en todas
      const repetir = filas.length === 1 && filas[0].length === 1;
      const r2 = repetir ? s.r2 : s.r1 + filas.length - 1;
      const c2 = repetir ? s.c2 : s.c1 + Math.max(...filas.map((f) => f.length)) - 1;
      for (let r = s.r1; r <= r2; r++) for (let c = s.c1; c <= c2; c++) {
        const fi = repetir ? 0 : r - s.r1, ci = repetir ? 0 : c - s.c1;
        let v = filas[fi]?.[ci];
        if (v === undefined) continue;
        if (propio) { if (typeof v === 'string' && v.startsWith('=')) v = M.desplazar(v, c - portapapeles.c - ci, r - portapapeles.r - fi); }
        else v = M.entrada(v, tipoDe(c, r));
        cambios[R(c, r)] = v ?? null;
      }
      sel = { c: s.c1, r: s.r1, c2, r2 };
      poner(cambios);
    }
    const copiar = (e) => alCopiar(e, false), cortar = (e) => alCopiar(e, true);
    document.addEventListener('copy', copiar);
    document.addEventListener('cut', cortar);
    document.addEventListener('paste', alPegar);

    /* ---------- Menús ---------- */
    function menuColumna(anchor, c) {
      const t = tipo(c);
      openMenu(anchor, [
        ...TIPOS.map(([k, l, ic]) => ({ label: l, icon: ic, checked: t === k, onClick: () => ponerTipo(k) })),
        { separator: true },
        { label: 'Insertar columna a la izquierda', icon: 'between-vertical-start', onClick: () => estructura('col', Math.min(sel.c, sel.c2), false) },
        { label: 'Insertar columna a la derecha', icon: 'between-vertical-start', onClick: () => estructura('col', Math.max(sel.c, sel.c2) + 1, false) },
        { label: 'Ordenar A → Z', icon: 'arrow-down-a-z', onClick: () => ordenar(c, 1) },
        { label: 'Ordenar Z → A', icon: 'arrow-down-z-a', onClick: () => ordenar(c, -1) },
        { label: 'Ajustar el ancho', icon: 'move-horizontal', onClick: () => autoAncho(c) },
        { separator: true },
        { label: quitarTexto('col'), icon: 'trash-2', danger: true, onClick: () => estructura('col', Math.min(sel.c, sel.c2), true) },
      ]);
    }
    function menuFila(anchor) {
      openMenu(anchor, [
        { label: 'Insertar fila encima', icon: 'between-horizontal-start', onClick: () => estructura('fila', Math.min(sel.r, sel.r2), false) },
        { label: 'Insertar fila debajo', icon: 'between-horizontal-start', onClick: () => estructura('fila', Math.max(sel.r, sel.r2) + 1, false) },
        { separator: true },
        { label: quitarTexto('fila'), icon: 'trash-2', danger: true, onClick: () => estructura('fila', Math.min(sel.r, sel.r2), true) },
      ]);
    }
    function menuCelda(anchor) {
      openMenu(anchor, [
        { label: 'Copiar', icon: 'copy', onClick: () => { navigator.clipboard?.writeText(textoSel()); avisar('Copiado'); } },
        { label: 'Vaciar', icon: 'eraser', onClick: borrarSel },
        { separator: true },
        { label: 'Insertar fila encima', icon: 'between-horizontal-start', onClick: () => estructura('fila', Math.min(sel.r, sel.r2), false) },
        { label: 'Insertar columna a la izquierda', icon: 'between-vertical-start', onClick: () => estructura('col', Math.min(sel.c, sel.c2), false) },
        { label: quitarTexto('fila'), icon: 'trash-2', danger: true, onClick: () => estructura('fila', Math.min(sel.r, sel.r2), true) },
        { label: quitarTexto('col'), icon: 'trash-2', danger: true, onClick: () => estructura('col', Math.min(sel.c, sel.c2), true) },
        ...(window.HojaVinculos ? [{ separator: true },
          { label: 'Vincular a una tarea…', icon: 'link', onClick: () => HojaVinculos.dialogo({ hoja_id: id, rango: rangoSel(), proyecto_id: datos.proyecto_id }) },
          { label: 'Una tarea por fila…', icon: 'list-plus', onClick: tareasPorFila }] : []),
        ...(opts.menuCelda ? [{ separator: true }, ...opts.menuCelda(api_publica)] : []),
      ]);
    }
    const rangoSel = () => { const x = norm(); return x.c1 === x.c2 && x.r1 === x.r2 ? R(x.c1, x.r1) : `${R(x.c1, x.r1)}:${R(x.c2, x.r2)}`; };
    async function tareasPorFila() {
      await guardar();
      HojaVinculos.porFilas({ hoja_id: id, doc, proyecto_id: datos.proyecto_id, seleccion: norm() });
    }
    function quitarTexto(eje) {
      const s = norm();
      const n = eje === 'col' ? s.c2 - s.c1 + 1 : s.r2 - s.r1 + 1;
      return eje === 'col' ? (n > 1 ? `Quitar ${n} columnas` : `Quitar la columna ${L(s.c1)}`) : (n > 1 ? `Quitar ${n} filas` : `Quitar la fila ${s.r1}`);
    }
    function estructura(eje, en, quitar) {
      const s = norm();
      const n = quitar ? (eje === 'col' ? s.c2 - s.c1 + 1 : s.r2 - s.r1 + 1) : 1;
      if (quitar && (eje === 'col' ? doc.ncols : doc.filas) - n < 1) { toast('Una hoja necesita al menos una fila y una columna', { type: 'error' }); return; }
      aplicar(M.ajustar(copia(doc), { eje, en, n, quitar }));
      avisar(quitar ? 'Quitado (Ctrl+Z lo devuelve)' : 'Insertado');
    }
    // Con columnas enteras elegidas (pulsando su letra), el formato es de la columna; si no, de esas celdas
    const columnasEnteras = () => { const x = norm(); return x.r1 === 1 && x.r2 === doc.filas; };
    function ponerTipo(t) {
      const s = norm(), n = copia(doc);
      n.cols ||= {};
      n.estilos ||= {};
      const enteras = columnasEnteras();
      const reinterpretar = (k, r) => {  // lo escrito como texto se lee con el tipo nuevo («3,5» pasa a número)
        const raw = n.celdas[k];
        if (t === 'casilla' || typeof raw !== 'string' || raw.startsWith('=') || (r === 1 && n.cabecera !== false)) return;
        const v = M.entrada(raw, t);
        if (v !== null) n.celdas[k] = v;
      };
      for (let c = s.c1; c <= s.c2; c++) {
        if (enteras) {
          const col = { ...(n.cols[L(c)] || {}) };
          if (t === 'auto') delete col.tipo; else col.tipo = t;
          if (Object.keys(col).length) n.cols[L(c)] = col; else delete n.cols[L(c)];
          for (let r = 1; r <= n.filas; r++) {
            const k = R(c, r);
            if (n.estilos[k]?.tipo) { const e = { ...n.estilos[k] }; delete e.tipo; delete e.dec; if (Object.keys(e).length) n.estilos[k] = e; else delete n.estilos[k]; }
            reinterpretar(k, r);
          }
        } else {
          for (let r = s.r1; r <= s.r2; r++) {
            const k = R(c, r), e = { ...(n.estilos[k] || {}) };
            if (t === tipo(c) || t === 'auto') delete e.tipo; else e.tipo = t;
            if (Object.keys(e).length) n.estilos[k] = e; else delete n.estilos[k];
            reinterpretar(k, r);
          }
        }
      }
      aplicar(n);
      if (!enteras && s.r2 - s.r1 < doc.filas - 1) avisar(s.c1 === s.c2 && s.r1 === s.r2 ? 'Formato de esta celda (para toda la columna, pulsa su letra)' : 'Formato de estas celdas');
    }
    function decimales(d) {
      const s = norm(), n = copia(doc);
      n.cols ||= {};
      n.estilos ||= {};
      const base = (f) => (Number.isInteger(f.dec) ? f.dec : (f.tipo === 'moneda' ? 2 : 0));
      if (columnasEnteras()) {
        for (let c = s.c1; c <= s.c2; c++) { const col = { ...(n.cols[L(c)] || {}) }; col.dec = Math.max(0, Math.min(10, base(col) + d)); n.cols[L(c)] = col; }
      } else {
        for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) {
          const k = R(c, r), e = { ...(n.estilos[k] || {}) };
          const f = { ...(n.cols[L(c)] || {}), ...e };
          e.dec = Math.max(0, Math.min(10, base(f) + d));
          n.estilos[k] = e;
        }
      }
      aplicar(n);
    }
    function ordenar(c, sentido) {
      const n = copia(doc);
      const primera = n.cabecera !== false ? 2 : 1;
      let ultima = 0;
      for (const k of Object.keys(n.celdas)) ultima = Math.max(ultima, M.parseRef(k).r);
      if (ultima <= primera) return;
      const filas = [];
      for (let r = primera; r <= ultima; r++) filas.push({ r, v: libro.valor(R(c, r)) });
      filas.sort((a, b) => {
        const va = a.v, vb = b.v;
        if (va === null && vb === null) return a.r - b.r;
        if (va === null) return 1;  // las vacías, al final siempre
        if (vb === null) return -1;
        return sentido * M.comparar(va, vb) || a.r - b.r;
      });
      const celdas = {}, estilos = {};
      for (const [k, v] of Object.entries(n.celdas)) { if (M.parseRef(k).r < primera || M.parseRef(k).r > ultima) celdas[k] = v; }
      for (const [k, v] of Object.entries(n.estilos || {})) { if (M.parseRef(k).r < primera || M.parseRef(k).r > ultima) estilos[k] = v; }
      filas.forEach((f, i) => {
        const nueva = primera + i;
        for (let cc = 1; cc <= n.ncols; cc++) {
          const raw = n.celdas[R(cc, f.r)];
          if (raw !== undefined) celdas[R(cc, nueva)] = typeof raw === 'string' && raw.startsWith('=') ? M.desplazar(raw, 0, nueva - f.r) : raw;
          if (n.estilos?.[R(cc, f.r)]) estilos[R(cc, nueva)] = n.estilos[R(cc, f.r)];
        }
      });
      n.celdas = celdas;
      n.estilos = estilos;
      aplicar(n);
      avisar(`Ordenada por la columna ${L(c)}`);
    }

    /* ---------- Buscar ---------- */
    const cajaBuscar = q('.hj-buscar'), inputBuscar = cajaBuscar.querySelector('input');
    function abrirBuscar() {
      cajaBuscar.hidden = false;
      inputBuscar.focus();
      inputBuscar.select();
    }
    let hallados = [], hallado = -1;
    inputBuscar.addEventListener('input', () => {
      buscar = inputBuscar.value.trim().toLowerCase();
      hallados = [];
      if (buscar) for (let r = 1; r <= doc.filas; r++) for (let c = 1; c <= doc.ncols; c++) if (String(libro.mostrar(R(c, r))).toLowerCase().includes(buscar)) hallados.push([c, r]);
      hallado = -1;
      cajaBuscar.querySelector('.hj-buscar-n').textContent = buscar ? `${hallados.length}` : '';
      pintar(true);
    });
    inputBuscar.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { inputBuscar.value = ''; inputBuscar.dispatchEvent(new Event('input')); cajaBuscar.hidden = true; rejilla.focus(); }
      if (e.key === 'Enter' && hallados.length) {
        e.preventDefault();
        hallado = (hallado + (e.shiftKey ? -1 : 1) + hallados.length) % hallados.length;
        const [c, r] = hallados[hallado];
        sel = { c, r, c2: c, r2: r };
        verCelda(c, r);
        alCambiarSel();
      }
    });

    /* ---------- Importar y exportar ---------- */
    function parseTSV(texto, sep = '\t') {
      const filas = [];
      let fila = [], campo = '', comillas = false;
      const t = texto.replace(/\r\n?/g, '\n');
      for (let i = 0; i < t.length; i++) {
        const ch = t[i];
        if (comillas) {
          if (ch === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else comillas = false; } else campo += ch;
        } else if (ch === '"' && campo === '') comillas = true;
        else if (ch === sep) { fila.push(campo); campo = ''; }
        else if (ch === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = ''; }
        else campo += ch;
      }
      if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila); }
      return filas;
    }
    function exportarCSV() {
      let ultF = 1, ultC = 1;
      for (const k of Object.keys(doc.celdas)) { const p = M.parseRef(k); ultF = Math.max(ultF, p.r); ultC = Math.max(ultC, p.c); }
      const lineas = [];
      for (let r = 1; r <= ultF; r++) {
        const f = [];
        for (let c = 1; c <= ultC; c++) {
          const v = libro.valor(R(c, r));
          let t = M.esErr(v) ? v.error : typeof v === 'number' ? String(v).replace('.', ',') : typeof v === 'boolean' ? (v ? 'VERDADERO' : 'FALSO') : (v ?? '');
          if (typeof doc.celdas[R(c, r)] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(doc.celdas[R(c, r)])) t = libro.mostrar(R(c, r));
          f.push(/[;"\n]/.test(t) ? `"${String(t).replace(/"/g, '""')}"` : t);
        }
        lineas.push(f.join(';'));
      }
      descargar(new Blob(['\ufeff' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${datos.nombre}.csv`);
    }
    function descargar(blob, nombre) {
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: nombre.replace(/[\\/:*?"<>|]/g, '_') });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    function importarCSV() {
      const inp = Object.assign(document.createElement('input'), { type: 'file', accept: '.xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      inp.addEventListener('change', async () => {
        const f = inp.files[0];
        if (!f) return;
        if (/\.xlsx$/i.test(f.name)) { importarXlsx(f); return; }
        const texto = (await f.text()).replace(/^\ufeff/, '');
        const primera = texto.split('\n')[0];
        const sep = ['\t', ';', ','].map((s) => [s, primera.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
        const filas = parseTSV(texto, sep);
        if (Object.keys(doc.celdas).length && !(await uiConfirm('¿Sustituir lo que hay en la hoja?', `Se cargan ${filas.length} filas de «${f.name}». Ctrl+Z lo deshace.`, { confirmLabel: 'Sustituir' }))) return;
        const n = { ...copia(doc), celdas: {}, estilos: {} };
        filas.forEach((fila, i) => fila.forEach((v, j) => { const x = M.entrada(v, 'auto'); if (x !== null) n.celdas[R(j + 1, i + 1)] = x; }));
        n.filas = Math.min(2000, Math.max(40, filas.length + 10));
        n.ncols = Math.min(104, Math.max(n.ncols, ...filas.map((x) => x.length)));
        aplicar(n);
        avisar(`Importadas ${filas.length} filas`);
      });
      inp.click();
    }

    async function importarXlsx(f) {
      let r;
      try { r = await HojaXlsx.importar(await f.arrayBuffer()); } catch (e) { toast(e.message || 'No se pudo leer el archivo', { type: 'error' }); return; }
      const n = Object.keys(r.doc.celdas).length;
      if (Object.keys(doc.celdas).length && !(await uiConfirm('¿Sustituir lo que hay en la hoja?', `Se cargan ${n} celdas de «${f.name}». Ctrl+Z lo deshace.`, { confirmLabel: 'Sustituir' }))) return;
      aplicar({ ...copia(doc), ...r.doc });
      avisar(`Importadas ${n} celdas`);
      r.avisos.forEach((a) => toast(a));
    }
    async function exportarXlsx() {
      try { descargar(await HojaXlsx.exportar(doc, datos.nombre), `${datos.nombre}.xlsx`); } catch (e) { toast(`No se pudo crear el .xlsx: ${e.message}`, { type: 'error' }); }
    }

    /* ---------- Barra ---------- */
    const ALINEAR = [['', 'Automática', 'align-left'], ['izq', 'A la izquierda', 'align-left'], ['centro', 'Al centro', 'align-center'], ['der', 'A la derecha', 'align-right']];
    const FONDOS = [['', 'Sin color'], ['var(--c-event, #89b4fa)', 'Azul'], ['var(--success)', 'Verde'], ['var(--warning)', 'Naranja'], ['var(--danger)', 'Rojo'], ['var(--c-routine, #cba6f7)', 'Morado'], ['var(--c-idea, #f9e2af)', 'Amarillo']];
    scrollFade(q('.hj-barra'));
    q('.hj-barra').addEventListener('click', (e) => {
      const b = e.target.closest('[data-h]');
      if (!b) return;
      const h = b.dataset.h;
      if (h === 'deshacer') volver(deshacer, rehacer);
      else if (h === 'rehacer') volver(rehacer, deshacer);
      else if (h === 'b' || h === 'i') estilo(h);
      else if (h === 'al') openMenu(b, ALINEAR.map(([k, l, ic]) => ({ label: l, icon: ic, checked: (doc.estilos?.[R(sel.c, sel.r)]?.al || '') === k, onClick: () => estilo('al', k) })), { align: 'start' });
      else if (h === 'fondo') openMenu(b, FONDOS.map(([k, l]) => ({ label: l, checked: (doc.estilos?.[R(sel.c, sel.r)]?.fondo || '') === k, onClick: () => estilo('fondo', k) })), { align: 'start' });
      else if (h === 'tipo') openMenu(b, TIPOS.map(([k, l, ic]) => ({ label: l, icon: ic, checked: tipoDe(sel.c, sel.r) === k, onClick: () => ponerTipo(k) })), { align: 'start' });
      else if (h === 'dec-') decimales(-1);
      else if (h === 'dec+') decimales(1);
      else if (h === 'insertar') openMenu(b, [
        { label: 'Fila encima', icon: 'between-horizontal-start', onClick: () => estructura('fila', Math.min(sel.r, sel.r2), false) },
        { label: 'Fila debajo', icon: 'between-horizontal-start', onClick: () => estructura('fila', Math.max(sel.r, sel.r2) + 1, false) },
        { label: 'Columna a la izquierda', icon: 'between-vertical-start', onClick: () => estructura('col', Math.min(sel.c, sel.c2), false) },
        { label: 'Columna a la derecha', icon: 'between-vertical-start', onClick: () => estructura('col', Math.max(sel.c, sel.c2) + 1, false) },
        { separator: true },
        { label: quitarTexto('fila'), icon: 'trash-2', danger: true, onClick: () => estructura('fila', Math.min(sel.r, sel.r2), true) },
        { label: quitarTexto('col'), icon: 'trash-2', danger: true, onClick: () => estructura('col', Math.min(sel.c, sel.c2), true) },
      ], { align: 'start' });
      else if (h === 'ordenar') openMenu(b, [
        { label: `Por ${L(sel.c)}, de menor a mayor`, icon: 'arrow-down-a-z', onClick: () => ordenar(sel.c, 1) },
        { label: `Por ${L(sel.c)}, de mayor a menor`, icon: 'arrow-down-z-a', onClick: () => ordenar(sel.c, -1) },
      ], { align: 'start' });
      else if (h === 'buscar') { if (cajaBuscar.hidden) abrirBuscar(); else { inputBuscar.value = ''; inputBuscar.dispatchEvent(new Event('input')); cajaBuscar.hidden = true; } }
      else if (h === 'mas') openMenu(b, [
        { label: cabecera() ? 'La fila 1 es normal' : 'La fila 1 es la cabecera', icon: 'heading', onClick: () => aplicar({ ...copia(doc), cabecera: !cabecera() }) },
        { label: 'Importar Excel o CSV…', icon: 'file-input', onClick: importarCSV },
        { label: 'Descargar Excel (.xlsx)', icon: 'file-spreadsheet', onClick: exportarXlsx },
        { label: 'Descargar CSV', icon: 'file-down', onClick: exportarCSV },
        ...(window.HojaVinculos ? [{ separator: true }, { label: 'Una tarea por fila…', icon: 'list-plus', onClick: tareasPorFila }] : []),
        ...(opts.menuMas ? [{ separator: true }, ...opts.menuMas(api_publica)] : []),
        { separator: true },
        { label: 'Atajos de teclado', icon: 'keyboard', onClick: ayuda },
      ]);
    });
    function ayuda() {
      const dlg = document.createElement('dialog');
      dlg.className = 'modal modal-md';
      dlg.setAttribute('aria-labelledby', 'hjAyudaT');
      dlg.innerHTML = `<div class="modal-header"><h2 id="hjAyudaT">Atajos de la hoja</h2></div>
        <div class="modal-body"><ul class="hj-ayuda">
          <li><kbd>Flechas</kbd> moverse · <kbd>Mayús</kbd> + flechas, ampliar · <kbd>Ctrl</kbd> + flechas, al borde de los datos</li>
          <li><kbd>Intro</kbd> o <kbd>F2</kbd> editar · escribir sustituye · <kbd>Esc</kbd> deja como estaba</li>
          <li><kbd>Supr</kbd> vaciar · <kbd>Espacio</kbd> marcar una casilla</li>
          <li><kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>X</kbd> / <kbd>V</kbd> copiar, cortar y pegar (también desde Excel o Sheets)</li>
          <li><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Y</kbd> deshacer y rehacer · <kbd>Ctrl</kbd>+<kbd>B</kbd> / <kbd>I</kbd> negrita y cursiva · <kbd>Ctrl</kbd>+<kbd>F</kbd> buscar</li>
          <li>Fórmulas: <code>=SUMA(B2:B9)</code>, <code>=SI(C2;"Hecho";"Falta")</code>, <code>=CONTAR.SI(C:C;VERDADERO)</code>. Mientras escribes una, pulsa una celda (o arrastra) para meter su referencia.</li>
          <li>El cuadradito de la esquina de la selección rellena arrastrando: copia, desplaza las fórmulas y sigue las series (1, 2, 3…).</li>
          <li>Clic derecho en una celda, una letra o un número de fila: insertar, quitar, ordenar y el tipo de la columna.</li>
        </ul></div>
        <div class="modal-footer"><button type="button" class="btn btn-primary" data-role="ok">Entendido</button></div>`;
      document.body.appendChild(dlg);
      wireAllDialogs(document.body);  // sin esto, openModal no llama a onClose
      dlg.querySelector('[data-role=ok]').addEventListener('click', () => closeModal(dlg));
      openModal(dlg, { focus: '[data-role=ok]', onClose: () => { dlg.remove(); rejilla.focus({ preventScroll: true }); } });
    }

    /* ---------- Inicio ---------- */
    const api_publica = {
      get doc() { return doc; },
      get libro() { return libro; },
      get seleccion() { return norm(); },
      get id() { return id; },
      get nombre() { return datos.nombre; },
      get proyecto() { return datos.proyecto; },
      ponerVinculos(vs) { vinculos = vs; indexarVinculos(); pintar(true); },
      refrescar,
      async guardarYa() { clearTimeout(temporizador); await guardar(); },
      destruir() {
        clearInterval(intervalo);
        clearTimeout(temporizador);
        if (pend) guardar();
        ro.disconnect();
        document.removeEventListener('copy', copiar);
        document.removeEventListener('cut', cortar);
        document.removeEventListener('paste', alPegar);
        document.removeEventListener('visibilitychange', alVolver);
        document.removeEventListener('hojas:cambio', alVincular);
        window.removeEventListener('focus', alVolver);
        window.removeEventListener('beforeunload', antesDeSalir);
      },
    };
    const antesDeSalir = (e) => { if (pend || guardando) { guardar(); e.preventDefault(); } };
    window.addEventListener('beforeunload', antesDeSalir);
    repintarTodo();
    alCambiarSel();
    rejilla.focus({ preventScroll: true });
    return api_publica;
  }

  function accionTexto(v) {
    if (v.accion === 'marcar') return 'al completarla, se marca';
    if (v.accion === 'sumar') return `al completarla, suma ${v.valor || 1}`;
    if (v.accion === 'restar') return `al completarla, resta ${v.valor || 1}`;
    return `al completarla, pone «${v.valor || ''}»`;
  }

  window.Hoja = { montar, accionTexto };
})();
