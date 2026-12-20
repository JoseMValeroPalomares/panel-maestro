/* ==========================================================================
   categorias.js — categorías de tareas (`window.Categorias`): títulos sin casilla que agrupan tareas en Tareas (sueltas),
   en un proyecto y en una asignatura. API: /api/secciones (app/secciones.py; «sección» es el nombre antiguo).

     Categorias.de({ proyecto_id, asignatura_id })   → las de ese sitio, en su orden (sin nada: las sueltas de Tareas)
     Categorias.get(id) · Categorias.nombre(id)
     Categorias.crear(sitio, { version_id, mover, despues_de })  → pide el nombre y la crea (null si se cancela)
     Categorias.menu(boton, id, { versiones, alCambiar })          → renombrar, subir, bajar, versión, borrar
     Categorias.elegir(boton, sitio, { actual, ids, alElegir })   → menú para llevar una tarea o varias a una
     Categorias.meter(ids, id)                                      → varias tareas a una categoría (0 = ninguna)
     Categorias.ruta(it, P)   → [{ tipo: 'cat'|'ver', id }] dónde se ve una tarea de un proyecto (misma regla que
                                el servidor): categoría dentro de versión, versión dentro de categoría o al revés.

   Las categorías vienen con la lista común (`Items.state.secciones`), así que todo lo que pinta tareas las tiene ya.
   ========================================================================== */
(function () {
  'use strict';
  const S = () => Items.state.secciones || [];
  const mismoSitio = (c, sitio = {}) => (c.proyecto_id || null) === (sitio.proyecto_id || null)
    && (c.asignatura_id || null) === (sitio.asignatura_id || null);
  const de = (sitio) => S().filter((c) => mismoSitio(c, sitio)).sort((a, b) => a.orden - b.orden || a.id - b.id);
  const get = (id) => S().find((c) => c.id === Number(id)) || null;
  const nombre = (id) => get(id)?.nombre || '';
  const sitioDe = (it) => ({ proyecto_id: it.proyecto_id || null, asignatura_id: it.asignatura_id || null });
  const recargar = () => Items.load().catch(() => {});

  async function crear(sitio = {}, { version_id = null, mover = [], despues_de = null, nombre: sugerido = '' } = {}) {
    const n = (await uiPrompt('Nueva categoría', {
      label: 'Nombre', value: sugerido, confirmLabel: 'Crear',
      message: mover.length ? `Se llevará ${mover.length === 1 ? 'la tarea elegida' : `las ${mover.length} tareas elegidas`}.` : 'Un título para agrupar tareas debajo.',
    }))?.trim();
    if (!n) return null;
    const r = await api('/api/secciones', { method: 'POST', body: {
      nombre: n, ...(sitio.proyecto_id ? { proyecto_id: sitio.proyecto_id } : {}), ...(sitio.asignatura_id ? { asignatura_id: sitio.asignatura_id } : {}),
      ...(version_id ? { version_id } : {}), ...(despues_de != null ? { despues_de } : {}), mover,
    } });
    await recargar();
    return r;
  }

  async function renombrar(c) {
    const n = (await uiPrompt('Renombrar la categoría', { label: 'Nombre', value: c.nombre, confirmLabel: 'Guardar' }))?.trim();
    if (!n || n === c.nombre) return;
    await api(`/api/secciones/${c.id}`, { method: 'PATCH', body: { nombre: n } });
    await recargar();
  }

  // Subir o bajar entre las de su mismo sitio (y, en un proyecto, de su mismo nivel: misma versión o ninguna)
  async function mover(c, paso) {
    const hermanas = de(c).filter((x) => (x.version_id || null) === (c.version_id || null));
    const i = hermanas.findIndex((x) => x.id === c.id), j = i + paso;
    if (i < 0 || j < 0 || j >= hermanas.length) return;
    [hermanas[i], hermanas[j]] = [hermanas[j], hermanas[i]];
    await api('/api/secciones/orden', { method: 'POST', body: { ids: hermanas.map((x) => x.id) } });
    await recargar();
  }

  async function borrar(c) {
    const n = Items.state.items.filter((i) => i.seccion_id === c.id && !i.parent_id).length;
    const r = await api(`/api/secciones/${c.id}`, { method: 'DELETE' });
    await recargar();
    undoToast(n ? `«${c.nombre}» borrada: ${plural(n, 'tarea')} sin categoría` : `«${c.nombre}» borrada`, r, recargar);
  }

  function menu(boton, id, { versiones = [], alCambiar = () => {} } = {}) {
    const c = get(id);
    if (!c) return;
    const hermanas = de(c).filter((x) => (x.version_id || null) === (c.version_id || null));
    const i = hermanas.findIndex((x) => x.id === c.id);
    const hecho = (fn) => async () => { try { await fn(); alCambiar(); } catch { /* el toast ya lo dice */ } };
    const conVersiones = versiones.some((v) => v.seccion_id === c.id);
    const items = [
      { label: 'Renombrar', icon: 'pencil', onClick: hecho(() => renombrar(c)) },
      { label: 'Subir', icon: 'arrow-up', disabled: i <= 0, onClick: hecho(() => mover(c, -1)) },
      { label: 'Bajar', icon: 'arrow-down', disabled: i >= hermanas.length - 1, onClick: hecho(() => mover(c, 1)) },
    ];
    if (c.proyecto_id && versiones.length && !conVersiones) {
      items.push({ separator: true });
      if (c.version_id) items.push({ label: 'Sacar de su versión', icon: 'arrow-up-left', onClick: hecho(async () => { await api(`/api/secciones/${c.id}`, { method: 'PATCH', body: { version_id: 0 } }); await recargar(); }) });
      versiones.filter((v) => v.id !== c.version_id && !v.seccion_id).forEach((v) => items.push({
        label: `Meter en ${v.nombre}`, icon: 'milestone',
        onClick: hecho(async () => { await api(`/api/secciones/${c.id}`, { method: 'PATCH', body: { version_id: v.id } }); await recargar(); }),
      }));
    }
    items.push({ separator: true }, { label: 'Borrar la categoría', icon: 'trash-2', danger: true, onClick: hecho(() => borrar(c)) });
    openMenu(boton, items.filter((x, k, a) => !(x.separator && (k === 0 || a[k - 1].separator))), { align: 'end' });
  }

  async function meter(ids, id) {
    ids = [...ids].filter((x) => !Items.get(x)?.parent_id);
    if (!ids.length) return;
    if (ids.length === 1) await Items.update(ids[0], { seccion_id: Number(id) || 0 });
    else await Items.bulk(ids, 'seccion', { value: id ? String(id) : '' });
    await recargar();
  }

  function elegir(boton, sitio, { actual = null, ids = [], alElegir = null, versiones = [] } = {}) {
    const lista = de(sitio);
    const vname = (vid) => versiones.find((v) => v.id === vid)?.nombre;
    const fin = async (id) => { if (alElegir) await alElegir(id); else await meter(ids, id); };
    openMenu(boton, [
      ...lista.map((c) => ({
        label: c.version_id && vname(c.version_id) ? `${c.nombre} · ${vname(c.version_id)}` : c.nombre,
        icon: 'folder', checked: c.id === actual, onClick: () => fin(c.id),
      })),
      ...(lista.length ? [{ separator: true }] : []),
      ...(actual ? [{ label: 'Sin categoría', icon: 'folder-x', onClick: () => fin(0) }] : []),
      { label: 'Nueva categoría…', icon: 'folder-plus', onClick: async () => {
        const c = await crear(sitio, { mover: alElegir ? [] : ids });
        if (c && alElegir) await alElegir(c.id);
      } },
    ], { align: 'start' });
  }

  /* Dónde se ve una tarea de un proyecto (P = { secciones, versiones }), de fuera adentro:
     - categoría dentro de una versión → [versión (y su categoría, si la tiene), categoría]
     - categoría del proyecto → [categoría] (y la versión si está dentro de esa categoría)
     - sin categoría, con versión → [categoría de la versión si la tiene, versión]
     - nada → [] */
  function ruta(it, P) {
    const vs = P.versiones || [];
    const ver = (vid) => vs.find((v) => v.id === vid) || null;
    const deVersion = (v) => [...(v.seccion_id && get(v.seccion_id) ? [{ tipo: 'cat', id: v.seccion_id }] : []), { tipo: 'ver', id: v.id }];
    const c = it.seccion_id ? get(it.seccion_id) : null;
    const v = it.version_id ? ver(it.version_id) : null;
    if (c && c.version_id && ver(c.version_id)) return [...deVersion(ver(c.version_id)), { tipo: 'cat', id: c.id }];
    if (c) return [{ tipo: 'cat', id: c.id }, ...(v && v.seccion_id === c.id ? [{ tipo: 'ver', id: v.id }] : [])];
    if (v) return deVersion(v);
    return [];
  }

  window.Categorias = { de, get, nombre, sitioDe, crear, renombrar, borrar, menu, meter, elegir, ruta, recargar };
})();
