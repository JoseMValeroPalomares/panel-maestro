/* ==========================================================================
   hojas.js — listas de hojas de cálculo y abrir una (window.Hojas). La rejilla: hoja.js; el motor: hoja-motor.js.

     Hojas.panel(caja, { proyecto_id, proyecto, alAbrir })   la lista (o la hoja abierta) de un proyecto
       → { poner(otraCaja), abrir(id), cerrar(), destruir(), id }     poner = reengancharla tras repintar la página
     En Herramientas → Hojas se registra sola: `/herramientas/hojas` = todas, `/herramientas/hojas/<id>` = una.

   Se crean en blanco o desde una plantilla (PLANTILLAS: componentes de un proyecto, presupuesto, seguimiento).
   Borrar va a la papelera (rows.hoja) con deshacer.
   ========================================================================== */
(function () {
  'use strict';
  const M = window.HojaMotor;
  const esc = escapeHtml;

  // Plantillas: la fila 1 es la cabecera; las fórmulas de la columna «Listo» ya cuentan solas
  const filas = (n, f) => Object.fromEntries(Array.from({ length: n }, (_, i) => f(i + 2)).flat());
  const PLANTILLAS = [
    { id: 'blanco', nombre: 'En blanco', icono: 'sheet', texto: 'Ocho columnas y cuarenta filas.' },
    {
      id: 'componentes', nombre: 'Componentes', icono: 'cpu', texto: 'Qué hace falta, cuántos y cuántos están hechos. Ideal para vincular tareas.',
      doc: () => ({
        celdas: {
          A1: 'Componente', B1: 'Cantidad', C1: 'Hechos', D1: 'Listo', E1: 'Notas', G1: 'Progreso', G2: '=SI.ERROR(SUMA(C:C)/SUMA(B:B);0)',
          ...filas(30, (r) => [[`D${r}`, `=SI(B${r}="";"";C${r}>=B${r})`]]),
        },
        cols: { A: { ancho: 200 }, B: { tipo: 'numero' }, C: { tipo: 'numero' }, D: { tipo: 'casilla', ancho: 80 }, E: { ancho: 220 }, G: { tipo: 'porcentaje' } },
        filas: 40, ncols: 8, cabecera: true,
      }),
    },
    {
      id: 'presupuesto', nombre: 'Presupuesto', icono: 'wallet', texto: 'Conceptos con importe, lo pagado y lo que queda.',
      doc: () => ({
        celdas: {
          A1: 'Concepto', B1: 'Categoría', C1: 'Importe', D1: 'Pagado', F1: 'Total', G1: '=SUMA(C:C)',
          F2: 'Pagado', G2: '=SUMAR.SI(D:D;VERDADERO;C:C)', F3: 'Falta', G3: '=G1-G2',
        },
        cols: { A: { ancho: 220 }, B: { ancho: 140 }, C: { tipo: 'moneda' }, D: { tipo: 'casilla', ancho: 80 }, G: { tipo: 'moneda' } },
        estilos: { F1: { b: 1 }, F2: { b: 1 }, F3: { b: 1 } },
        filas: 40, ncols: 8, cabecera: true,
      }),
    },
    {
      id: 'seguimiento', nombre: 'Seguimiento', icono: 'list-checks', texto: 'Cosas con fecha, estado y casilla de hecho.',
      doc: () => ({
        celdas: { A1: 'Qué', B1: 'Fecha', C1: 'Estado', D1: 'Hecho', F1: 'Hechas', G1: '=CONTAR.SI(D:D;VERDADERO)&" de "&CONTARA(A:A)-1' },
        cols: { A: { ancho: 240 }, B: { tipo: 'fecha' }, C: { ancho: 140 }, D: { tipo: 'casilla', ancho: 80 } },
        filas: 40, ncols: 8, cabecera: true,
      }),
    },
  ];

  const cuando = (s) => {
    if (!s) return '';
    const d = new Date(s.replace(' ', 'T'));
    const dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    if (dias <= 0) return `hoy, ${d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
    if (dias === 1) return 'ayer';
    if (dias < 7) return `hace ${dias} días`;
    return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  };

  // Miniatura: las primeras celdas tal como están escritas (las fórmulas, con su resultado si no salen de la muestra)
  function miniatura(h) {
    const L = M.libro({ celdas: h.muestra, cols: h.cols, filas: 6 });
    let t = '<table class="hjl-mini" aria-hidden="true">';
    for (let r = 1; r <= 4; r++) {
      t += '<tr>';
      for (let c = 1; c <= 4; c++) {
        const k = M.ref(c, r);
        const raw = h.muestra[k];
        let txt = raw === undefined ? '' : L.mostrar(k);
        if (h.cols?.[M.colLetras(c)]?.tipo === 'casilla' && typeof L.valor(k) === 'boolean') txt = L.valor(k) ? '✓' : '·';
        t += `<td${r === 1 ? ' class="is-cab"' : ''}>${esc(String(txt).slice(0, 14))}</td>`;
      }
      t += '</tr>';
    }
    return t + '</table>';
  }

  function tarjeta(h, { conProyecto }) {
    return `<li class="hjl-card" data-hoja="${h.id}">
      <a class="hjl-link" href="/herramientas/hojas/${h.id}" data-abrir="${h.id}">
        <span class="hjl-prev">${miniatura(h)}</span>
        <span class="hjl-info">
          <span class="hjl-nombre">${esc(h.nombre)}</span>
          <span class="hjl-meta small muted">
            ${conProyecto && h.proyecto ? `<span class="hjl-proy">${icon('rocket', 'icon-xs')}${esc(h.proyecto)}</span>` : ''}
            <span class="tabular">${h.celdas} ${h.celdas === 1 ? 'celda' : 'celdas'}</span>
            ${h.vinculos ? `<span class="hjl-vinc" title="Tareas que cambian esta hoja al completarse">${icon('link', 'icon-xs')}${h.vinculos}</span>` : ''}
            <span>${esc(cuando(h.cambiada))}</span>
          </span>
        </span>
      </a>
      <button type="button" class="btn btn-ghost btn-icon btn-sm hjl-mas" data-menu="${h.id}" aria-label="Opciones de ${esc(h.nombre)}" aria-haspopup="menu">${icon('ellipsis')}</button>
    </li>`;
  }

  /* ---------- Elegir plantilla y nombre ---------- */
  function nueva({ proyecto_id = null } = {}) {
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'modal modal-md';
      dlg.setAttribute('aria-labelledby', 'hjNuevaT');
      dlg.innerHTML = `<form method="dialog" class="hjl-nueva">
        <div class="modal-header"><h2 id="hjNuevaT">Nueva hoja de cálculo</h2></div>
        <div class="modal-body">
          <label class="field"><span class="label">Nombre</span><input class="input" name="nombre" required maxlength="120" autocomplete="off" placeholder="Componentes del reloj"></label>
          <fieldset class="hjl-plantillas"><legend class="label">Empezar con</legend>
            ${PLANTILLAS.map((p, i) => `<label class="hjl-plantilla"><input type="radio" name="plantilla" value="${p.id}"${i === (proyecto_id ? 1 : 0) ? ' checked' : ''}>
              <span class="hjl-plantilla-ic">${icon(p.icono)}</span><span><strong>${esc(p.nombre)}</strong><span class="small muted">${esc(p.texto)}</span></span></label>`).join('')}
          </fieldset>
        </div>
        <div class="modal-footer"><button type="button" class="btn" data-role="cancel">Cancelar</button><button type="submit" class="btn btn-primary">Crear</button></div>
      </form>`;
      document.body.appendChild(dlg);
      wireAllDialogs(document.body);  // sin esto, openModal no llama a onClose
      let hecho = null;
      const form = dlg.querySelector('form');
      dlg.querySelector('[data-role=cancel]').addEventListener('click', () => closeModal(dlg));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const nombre = form.nombre.value.trim();
        if (!nombre) return;
        const p = PLANTILLAS.find((x) => x.id === form.plantilla.value);
        try {
          const r = await api('/api/hojas', { method: 'POST', body: { nombre, proyecto_id, ...(p.doc ? { datos: p.doc() } : {}) } });
          hecho = r.id;
          closeModal(dlg);
        } catch { /* el toast ya lo dice */ }
      });
      openModal(dlg, { focus: 'input[name=nombre]', onClose: () => { dlg.remove(); resolve(hecho); } });
    });
  }

  async function menu(boton, h, recargar, { proyectos = null } = {}) {
    const items = [
      { label: 'Renombrar', icon: 'pencil', onClick: async () => {
        const n = await uiPrompt('Nombre de la hoja', { value: h.nombre, confirmLabel: 'Guardar' });
        if (n && n.trim() && n.trim() !== h.nombre) { await api(`/api/hojas/${h.id}`, { method: 'PATCH', body: { nombre: n.trim() } }); recargar(); }
      } },
      { label: 'Duplicar', icon: 'copy', onClick: async () => { await api(`/api/hojas/${h.id}/duplicar`, { method: 'POST' }); toast('Hoja duplicada'); recargar(); } },
    ];
    if (proyectos) {
      items.push({ label: 'Llevar a un proyecto…', icon: 'rocket', onClick: async () => {
        const v = await uiPick({
          title: 'Proyecto de la hoja', placeholder: 'Buscar proyecto…',
          load: () => [{ id: 0, label: 'Ninguno (hoja suelta)', icon: 'sheet' }, ...proyectos.map((p) => ({ id: p.id, label: p.nombre, icon: 'rocket' }))],
        });
        if (!v) return;
        await api(`/api/hojas/${h.id}`, { method: 'PATCH', body: { proyecto_id: v.id } });
        recargar();
      } });
    }
    items.push({ separator: true }, { label: 'Borrar', icon: 'trash-2', danger: true, onClick: async () => {
      const r = await api(`/api/hojas/${h.id}`, { method: 'DELETE' });
      undoToast(`«${h.nombre}» a la papelera`, r, recargar);
      recargar();
    } });
    openMenu(boton, items);
  }

  /* ---------- Lista ---------- */
  async function lista(caja, { proyecto_id = null, alAbrir, proyectos = null, vacio } = {}) {
    caja.innerHTML = `<div class="hjl"><div class="hjl-cab">
        <p class="small muted hjl-ayuda">${proyecto_id ? 'Las hojas de este proyecto. Una tarea puede marcar o cambiar celdas al completarse.' : 'Todas tus hojas: las sueltas y las de cada proyecto.'}</p>
        <button type="button" class="btn btn-primary btn-sm" data-nueva-hoja aria-keyshortcuts="N">${icon('plus', 'icon-sm')}Nueva hoja</button>
      </div><div class="hjl-cuerpo">${skeletonRows(3)}</div></div>`;
    const cuerpo = caja.querySelector('.hjl-cuerpo');
    const recargar = () => lista(caja, { proyecto_id, alAbrir, proyectos, vacio });
    caja.querySelector('[data-nueva-hoja]').addEventListener('click', async () => {
      const id = await nueva({ proyecto_id });
      if (id) alAbrir(id);
    });
    let hojas;
    try { hojas = (await api(`/api/hojas${proyecto_id ? `?proyecto_id=${proyecto_id}` : ''}`)).hojas; } catch { cuerpo.innerHTML = emptyState({ iconName: 'sheet', title: 'No se pudieron cargar las hojas' }); return; }
    if (!hojas.length) {
      cuerpo.innerHTML = emptyState({ iconName: 'sheet', title: 'Sin hojas todavía', text: vacio || 'Crea una para llevar cuentas, listas de piezas o presupuestos.' });
      return;
    }
    const grupos = [];
    if (proyecto_id) grupos.push(['', hojas]);
    else {
      const sueltas = hojas.filter((h) => !h.proyecto_id);
      if (sueltas.length) grupos.push(['Sueltas', sueltas]);
      const porProy = new Map();
      hojas.filter((h) => h.proyecto_id).forEach((h) => { if (!porProy.has(h.proyecto)) porProy.set(h.proyecto, []); porProy.get(h.proyecto).push(h); });
      for (const [n, hs] of porProy) grupos.push([n, hs]);
    }
    cuerpo.innerHTML = grupos.map(([t, hs]) => `${t ? `<h2 class="hjl-grupo">${t === 'Sueltas' ? icon('sheet', 'icon-sm') : icon('rocket', 'icon-sm')}${esc(t)}</h2>` : ''}
      <ul class="hjl-cards">${hs.map((h) => tarjeta(h, { conProyecto: false })).join('')}</ul>`).join('');
    window.Mov?.stagger?.(cuerpo.querySelectorAll('.hjl-card'));
    cuerpo.addEventListener('click', (e) => {
      const a = e.target.closest('[data-abrir]');
      if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); alAbrir(Number(a.dataset.abrir)); return; }
      const m = e.target.closest('[data-menu]');
      if (m) menu(m, hojas.find((h) => h.id === Number(m.dataset.menu)), recargar, { proyectos });
    });
  }

  /* ---------- Una hoja abierta (con su cabecera) ---------- */
  // `barra` (Herramientas): «Hojas» y el proyecto van junto al título de la página y la hoja se queda con ese alto
  async function abrirEn(caja, id, { volver, cambiarTitulo, barra } = {}) {
    caja.innerHTML = `<div class="hja"><div class="hja-cab">
        ${volver ? `<button type="button" class="btn btn-ghost btn-sm" data-volver>${icon('arrow-left', 'icon-sm')}Hojas</button>` : ''}
        <h2 class="hja-nombre"><button type="button" class="hja-renombrar" title="Cambiar el nombre"></button></h2>
        <span class="hja-proy small muted"></span>
      </div><div class="hja-hoja"></div></div>`;
    caja.querySelector('[data-volver]')?.addEventListener('click', volver);
    const proy = caja.querySelector('.hja-proy');
    if (barra) {
      barra(...[caja.querySelector('[data-volver]'), proy].filter(Boolean));
      caja.querySelector('.hja-cab').hidden = true;
    }
    let h;
    try {
      h = await Hoja.montar(caja.querySelector('.hja-hoja'), id, { menuMas: () => [] });
    } catch (e) {
      caja.querySelector('.hja-hoja').innerHTML = emptyState({ iconName: 'sheet', title: e.status === 404 ? 'Esta hoja ya no existe' : 'No se pudo abrir la hoja', text: e.status === 404 ? 'Puede que esté en la papelera.' : '' });
      return null;
    }
    const nombre = caja.querySelector('.hja-renombrar');
    const ponNombre = (n) => { nombre.textContent = n; cambiarTitulo?.(n); };
    ponNombre(h.nombre);
    if (h.proyecto) proy.innerHTML = `${icon('rocket', 'icon-xs')}<a href="/proyectos/${esc(h.proyecto.slug)}?pestana=hojas">${esc(h.proyecto.nombre)}</a>`;
    nombre.addEventListener('click', async () => {
      const n = await uiPrompt('Nombre de la hoja', { value: nombre.textContent, confirmLabel: 'Guardar' });
      if (n && n.trim()) { await api(`/api/hojas/${id}`, { method: 'PATCH', body: { nombre: n.trim() } }); ponNombre(n.trim()); }
    });
    return h;
  }

  /* ---------- Panel reutilizable (pestaña «Hojas» de un proyecto) ---------- */
  function panel(caja, { proyecto_id, abierta = null, alCambiar } = {}) {
    const el = document.createElement('div');
    el.className = 'hjp';
    caja.replaceChildren(el);
    let hoja = null, id = null;
    const p = {
      proyecto_id,
      get abierta() { return id; },
      poner(otra) { if (el.parentNode !== otra) otra.replaceChildren(el); },
      async abrir(hid) {
        hoja?.destruir();
        id = hid;
        alCambiar?.(hid);
        hoja = await abrirEn(el, hid, { volver: () => p.cerrar() });
      },
      cerrar() {
        hoja?.destruir();
        hoja = null;
        id = null;
        alCambiar?.(null);
        lista(el, { proyecto_id, alAbrir: (hid) => p.abrir(hid), vacio: 'Crea una para llevar la lista de piezas, cantidades o costes. Luego, desde una tarea, «Al completarla» puede marcar una casilla o sumar a una celda.' });
      },
      destruir() { hoja?.destruir(); hoja = null; el.remove(); },
    };
    if (abierta) p.abrir(abierta); else p.cerrar();
    return p;
  }

  /* ---------- Herramientas → Hojas ---------- */
  if (window.Herramientas) {
    let actual = null;
    let proyectos = null;
    Herramientas.registrar('hojas', {
      async montar(root, { elemento }) {
        actual?.destruir();
        actual = null;
        Herramientas.acciones();
        Herramientas.barra();
        if (elemento) {
          document.body.classList.add('hoja-abierta');
          actual = await abrirEn(root, elemento, {
            volver: () => Herramientas.ir('/herramientas/hojas'),
            cambiarTitulo: (n) => Herramientas.titulo(n),
            barra: Herramientas.barra,
          });
          return;
        }
        document.body.classList.remove('hoja-abierta');
        Herramientas.titulo('Hojas de cálculo');
        if (!proyectos) { try { proyectos = (await api('/api/proyectos')).proyectos || []; } catch { proyectos = []; } }
        lista(root, { alAbrir: (id) => Herramientas.ir(`/herramientas/hojas/${id}`), proyectos });
      },
    });
  }

  window.Hojas = { panel, lista, nueva, abrirEn, PLANTILLAS };
})();
