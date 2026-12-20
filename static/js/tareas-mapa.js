/* ==========================================================================
   tareas-mapa.js — vista «Mapa» de Tareas y de Proyectos: de dónde sale cada tarea y qué lleva dentro, en un árbol que
   se lee de izquierda a derecha (origen → [categoría / versión →] tarea → subtareas) y en el que todo se completa con
   su casilla. Sustituyó al grafo 3D de Tareas y al esquema de Proyectos.

     const mapa = TareasMapa.montar(host, { ramas, elegido, abrir(id, el), marcar(id), menuGrupo?(clave, boton),
                                            categoria?(id, boton) });
     ramas: [{ id, titulo, icono, color, sub?, tareas: [item], grupos?: [grupo] }]
     grupo: { clave, titulo, icono, color?, sub?, menu?, tareas: [item], grupos?: [grupo], vacio? }  (se anidan)
     Los pasos de cada tarea se leen con Items.children. Con `menuGrupo`, cada grupo con `menu` lleva su botón ⋯; con
     `categoria`, cada tarea un botón para llevarla a otra categoría.
     mapa.seleccionar(id) · mapa.centrar(id) · mapa.destruir()

   Solo HTML y CSS (las líneas son bordes, items.css «Mapa de Tareas»): listas anidadas con su nombre y botones, se usa
   con el teclado (Tab, Espacio en la casilla, Intro en el nombre) y se adapta al móvil apilándose.
   ========================================================================== */
(function () {
  'use strict';
  const esc = (s) => escapeHtml(String(s ?? ''));
  const corta = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  const pad = (n) => String(n).padStart(2, '0');
  const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

  function fecha(it) {
    if (!it.due_date) return '';
    const d = it.due_date === hoy() ? 'Hoy' : corta.format(new Date(`${it.due_date}T12:00`));
    return `${it.limite ? 'Antes de ' : ''}${d}${it.due_time ? ` · ${it.due_time}` : ''}`;
  }
  const casilla = (it, cls = '') => `<button type="button" class="card-check${it.done ? ' done' : ''}${cls}" role="checkbox" aria-checked="${!!it.done}"
    data-marcar="${it.id}" aria-label="${it.done ? 'Volver a pendiente' : 'Completar'}: ${esc(it.text)}"
    ${it.type === 'rutina' && !it.today ? 'disabled title="Hoy no toca"' : ''}>${icon('check', 'icon-sm')}</button>`;

  let OP = {};
  function nodoHTML(it) {
    const hijos = Items.children(it.id);
    const hechos = hijos.filter((h) => h.done).length;
    const f = fecha(it);
    const tarde = !it.done && it.due_date && it.due_date < hoy();
    const meta = [
      f && `<span class="tm-meta-dato${tarde ? ' is-tarde' : ''}">${icon(it.limite ? 'hourglass' : 'calendar', 'icon-sm')}${esc(f)}</span>`,
      it.priority === 'alta' && `<span class="tm-meta-dato is-alta">${icon('flag', 'icon-sm')}Alta</span>`,
      hijos.length && `<span class="tm-meta-dato tabular">${icon('list-checks', 'icon-sm')}${hechos}/${hijos.length}</span>`,
    ].filter(Boolean).join('');
    const pasos = hijos.length ? `<ol class="tm-pasos" aria-label="Subtareas de ${esc(it.text)}">${hijos.map((h) => `
        <li class="tm-paso${h.done ? ' is-done' : ''}" data-id="${h.id}">${casilla(h, ' small-check')}
          <button type="button" class="tm-paso-txt" data-abrir="${h.id}">${esc(h.text)}</button></li>`).join('')}</ol>` : '';
    return `<li class="tm-tarea${hijos.length ? ' has-pasos' : ''}" data-id="${it.id}">
        <div class="tm-nodo${it.done ? ' is-done' : ''}${it.priority === 'alta' ? ' is-alta' : ''}" data-type="${it.type}">
          ${casilla(it)}
          <div class="tm-nodo-cuerpo">
            <span class="tm-nodo-linea"><button type="button" class="tm-nodo-txt" data-abrir="${it.id}">${esc(it.text)}</button>
              ${OP.categoria && !it.parent_id && it.origin !== 'nota' ? `<button type="button" class="btn btn-ghost btn-icon btn-sm tm-cat" data-categoria="${it.id}" aria-label="Llevar «${esc(it.text.split('\n')[0].slice(0, 40))}» a una categoría" title="Llevar a una categoría">${icon('folder-input', 'icon-sm')}</button>` : ''}</span>
            ${meta ? `<div class="tm-meta tiny">${meta}</div>` : ''}
            ${hijos.length ? `<span class="tm-barra" aria-hidden="true"><i style="width:${Math.round(hechos / hijos.length * 100)}%"></i></span>` : ''}
          </div>
        </div>${pasos}</li>`;
  }

  // Todas las tareas de un grupo (con las de sus grupos de dentro), para contar
  const todas = (g) => [...(g.tareas || []), ...(g.grupos || []).flatMap(todas)];
  const cuenta = (g) => {
    const t = todas(g), h = t.filter((x) => x.done).length;
    return g.sub || (h ? `${h} de ${t.length} hechas` : t.length ? plural(t.length, 'tarea') : (g.vacio || 'Vacía'));
  };
  function origenHTML(g, grupo) {
    return `<div class="tm-origen${grupo ? ' is-grupo' : ''}">
        <span class="tm-origen-ico" aria-hidden="true">${icon(g.icono || 'folder', 'icon-sm')}</span>
        <span class="tm-origen-txt"><b>${esc(g.titulo)}</b><span class="tiny muted tabular">${esc(cuenta(g))}</span></span>
        ${grupo && g.menu && OP.menuGrupo ? `<button type="button" class="btn btn-ghost btn-icon btn-sm tm-grupo-menu" data-grupo-menu="${esc(g.clave)}" aria-label="Opciones de «${esc(g.titulo)}»" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>` : ''}
      </div>`;
  }
  // Lo de dentro de una rama o un grupo: primero sus grupos (categorías, versiones), luego sus tareas sueltas
  function hijosHTML(g) {
    const hijos = [...(g.grupos || []).map(grupoHTML), ...(g.tareas || []).map(nodoHTML)];
    return hijos.length ? `<ol class="tm-tareas" aria-label="Dentro de ${esc(g.titulo)}">${hijos.join('')}</ol>` : '';
  }
  function grupoHTML(g) {
    const dentro = hijosHTML(g);
    return `<li class="tm-grupo${dentro ? '' : ' is-vacio'}" data-grupo="${esc(g.clave)}" ${g.color ? `style="--c:${g.color}"` : ''}>
        ${origenHTML(g, true)}${dentro}</li>`;
  }
  function ramaHTML(r) {
    return `<section class="tm-rama" aria-label="${esc(r.titulo)}" style="--c:${r.color}">
      ${origenHTML(r, false)}${hijosHTML(r)}
    </section>`;
  }

  function montar(host, op) {
    OP = op;
    host.innerHTML = `<div class="tm" aria-label="Mapa de tareas">${op.ramas.map(ramaHTML).join('')}</div>`;
    const raiz = host.firstElementChild;
    const onClick = (e) => {
      const m = e.target.closest('[data-marcar]');
      if (m && !m.disabled) {
        m.classList.toggle('done');  // al momento; el repintado lo confirma
        op.marcar(Number(m.dataset.marcar));
        return;
      }
      const gm = e.target.closest('[data-grupo-menu]');
      if (gm) { op.menuGrupo?.(gm.dataset.grupoMenu, gm); return; }
      const c = e.target.closest('[data-categoria]');
      if (c) { op.categoria?.(Number(c.dataset.categoria), c); return; }
      const a = e.target.closest('[data-abrir]');
      if (a) op.abrir(Number(a.dataset.abrir), a);
    };
    raiz.addEventListener('click', onClick);
    const api = {
      seleccionar(id) {
        raiz.querySelectorAll('.is-elegido').forEach((n) => n.classList.remove('is-elegido'));
        if (!id) return;
        raiz.querySelector(`[data-id="${id}"] > :is(.tm-nodo, .tm-paso-txt)`)?.classList.add('is-elegido');
        raiz.querySelector(`.tm-paso[data-id="${id}"]`)?.classList.add('is-elegido');
      },
      centrar(id) {
        const n = raiz.querySelector(`[data-id="${id}"]`);
        n?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: window.Mov && !Mov.reduce() ? 'smooth' : 'auto' });
      },
      destruir() { raiz.removeEventListener('click', onClick); host.replaceChildren(); },
    };
    if (op.elegido) api.seleccionar(op.elegido);
    return api;
  }

  window.TareasMapa = { montar };
})();
