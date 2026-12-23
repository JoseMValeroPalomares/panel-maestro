/* =====================================================================
   Comidas · mover, intercambiar y copiar platos del plan (comidas/plan_deshacer.py)
   Arrastrando a otra comida o a un día, con Alt + flechas sobre el plato o con «Mover o copiar a…».
   Usa lo de comidas.js (planState, DIAS, FRANJAS…) y sortable.js. Se carga antes que comidas.js, que lo llama al pintar:
   aquí arriba del todo no se puede usar nada suyo, solo dentro de las funciones.
   ===================================================================== */

// Un plato del plan por su comida y su id de adicional (null = el principal), con dónde está
function platoDelPlan(planId, itemId) {
  for (const d of DIAS) {
    for (const [franja, slot] of Object.entries(planState?.dias[d.key].comidas || {})) {
      if (slot?.plan_id !== planId) continue;
      const plato = slot.platos.find((p) => (p.item_id ?? null) === (itemId ?? null));
      if (plato) return { ...plato, dia: d.key, franja, slot };
    }
  }
  return null;
}
const platoDe = (el) => platoDelPlan(Number(el.dataset.plan), el.dataset.item ? Number(el.dataset.item) : null);
// «a la cena del martes», «al desayuno del lunes»
const aHueco = (dia, franja) => `${conArticulo(franja)} del ${DIAS.find((d) => d.key === dia).full.toLowerCase()}`;

async function moverPlato(p, destino, copiar = false) {
  const { dia, franja } = destino, sem = destino.semana || semana();
  const r = await api(`${API}/weekly-plan/mover`, { method: 'POST', body: { plan_id: p.plan_id, item_id: p.item_id ?? null, semana: sem, dia, franja, copiar } });
  const lugar = aHueco(dia, franja) + (sem === semana() ? '' : ' de otra semana');
  avisoPlan({
    movido: `«${p.nombre}» pasa ${lugar}`,
    copiado: `«${p.nombre}» copiado ${lugar}`,
    anadido: `«${p.nombre}» se suma ${lugar}`,
    intercambiado: `«${p.nombre}» y «${r.con}» se cambian el sitio`,
  }[r.accion], r);
  await loadPlan();
  return r;
}

/* ---------- Arrastrar ---------- */
let arrastreN = 0;
function prepararArrastre(raiz) {
  if (!window.Sortable) return;
  raiz.querySelectorAll('[data-platos]').forEach((ul) => Sortable.create(ul, {
    // Cada comida es su propio grupo: las demás no abren hueco, son destinos enteros (abajo)
    items: 'li', group: `plan-${++arrastreN}`, id: (li) => li.dataset.item || li.dataset.plan, keyboard: false,
    accepts: (ctx) => (ctx.index === ctx.fromIndex ? true : 'Suéltalo en otra comida'),
    onDrop: () => {},
  }));
  raiz.querySelectorAll('[data-hueco]').forEach((el) => {
    // «martes|cena» = esa comida; «martes|» (la cabecera del día) = la misma comida de ese día
    const [dia, f] = el.dataset.hueco.split('|');
    const destino = (ctx) => { const p = platoDe(ctx.item); return p && { p, dia, franja: f || p.franja }; };
    Sortable.addDropTarget(el, {
      accepts: (ctx) => {
        const d = ctx.item.dataset.plan && destino(ctx);
        if (!d) return 'Aquí no';
        return franjaOff(d.franja, dia) && !planState.dias[dia].comidas[d.franja]?.platos?.length
          ? `Sin ${(FRANJA_LABEL[d.franja] || d.franja).toLowerCase()} ese día` : true;
      },
      onDrop: async (ctx) => {
        const d = destino(ctx);
        if (d && !(d.p.dia === dia && d.p.franja === d.franja)) await moverPlato(d.p, d);
      },
    });
  });
}

/* ---------- Alt + flechas: a otro día (← →) o a otra comida del día (↑ ↓) ---------- */
document.addEventListener('keydown', async (e) => {
  const el = e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.target.closest?.('#tab-plan [data-act="recipe"]');
  const paso = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!el || !paso) return;
  e.preventDefault();
  const p = platoDe(el);
  if (!p) return;
  const enDia = !!el.closest('#dayPanel');
  let dia = p.dia, franja = p.franja;
  if (paso[0]) dia = DIAS[DIAS.findIndex((d) => d.key === dia) + paso[0]]?.key;
  else {  // la siguiente comida que ese día no esté quitada
    const visibles = franjasActivas().filter((f) => f.key === franja || !franjaOff(f.key, dia) || planState.dias[dia].comidas[f.key]?.platos?.length);
    franja = visibles[visibles.findIndex((f) => f.key === franja) + paso[1]]?.key;
  }
  if (!dia || !franja) return;
  if (enDia) selectedDia = dia;
  await moverPlato(p, { dia, franja });
  const platos = [...document.querySelectorAll(`${enDia ? '#dayPanel' : '#plannerGrid'} [data-act="recipe"][data-meal="${p.meal_id}"]`)];
  platos.find((x) => { const q = platoDe(x); return q?.dia === dia && q.franja === franja; })?.focus();
});

/* ---------- Elegir comida: «Mover o copiar a…» y «Al plan…» ---------- */
// Devuelve { semana, dia, franja, copiar } o null. `desde` = el plato que se mueve; sin él, es uno nuevo para el plan
function elegirHueco({ titulo, desde = null, franja = 'comida' }) {
  return new Promise((resolve) => {
    const lunes = [0, 7].map((n) => { const d = new Date(currentWeekMonday); d.setDate(d.getDate() + n); return d; });
    const i0 = desde ? DIAS.findIndex((d) => d.key === desde.dia) : DIAS.findIndex((d) => d.key === selectedDia);
    const sig = desde ? i0 + 1 : i0;  // lo normal: las sobras, al día siguiente
    const chips = (name, ops, elegido) => ops.map(([v, html, titulo2]) => `<label class="choice-chip"${titulo2 ? ` title="${escapeHtml(titulo2)}"` : ''}><input type="radio" name="${name}" value="${v}"${String(v) === String(elegido) ? ' checked' : ''}><span>${html}</span></label>`).join('');
    const grupo = (ic, legend, html) => `<fieldset class="form-row"><legend class="sr-only">${legend}</legend><span class="form-row-ico" aria-hidden="true">${icon(ic, 'icon-sm')}</span><div class="form-row-body choice-chips">${html}</div></fieldset>`;
    const dlg = crearModalFormulario(titulo, `
      ${desde ? grupo('move', 'Qué hacer', chips('accion', [['mover', 'Mover'], ['copiar', 'Copiar y dejarlo donde está']], 'mover')) : ''}
      ${grupo('calendar-range', 'Semana', chips('sem', lunes.map((l, i) => [i, rangoSemana(l)]), sig > 6 ? 1 : 0))}
      ${grupo('calendar', 'Día', chips('dia', DIAS.map((d) => [d.key, d.label, d.full]), DIAS[sig % 7].key))}
      ${grupo('utensils-crossed', 'Comida', chips('franja', FRANJAS.map((f) => [f.key, escapeHtml(f.label)]), desde?.franja || franja))}
      <p class="small muted hueco-hay" role="status"></p>`, { claseFormulario: 'form-pro', guardar: desde ? 'Mover' : 'Añadir' });
    const form = dlg.querySelector('form'), hay = dlg.querySelector('.hueco-hay'), ok = dlg.querySelector('[type=submit]');
    let elegido = null;
    const leer = () => {
      const f = new FormData(form);
      return { semana: fmtDate(lunes[Number(f.get('sem'))]), dia: f.get('dia'), franja: f.get('franja'), copiar: f.get('accion') === 'copiar' };
    };
    const pintar = () => {
      const d = leer(), aqui = d.semana === semana();
      const mismo = !!desde && aqui && d.dia === desde.dia && d.franja === desde.franja;
      const platos = aqui ? planState?.dias[d.dia].comidas[d.franja]?.platos || [] : [];
      ok.textContent = desde ? (d.copiar ? 'Copiar' : 'Mover') : 'Añadir';
      ok.disabled = mismo;
      hay.textContent = mismo ? 'Ya está ahí: elige otro día u otra comida.'
        : !platos.length ? ''
          : desde && !d.copiar && platos.length === 1 && desde.slot.platos.length === 1 ? `Se cambia por «${platos[0].nombre}».`
            : `Se suma a lo que hay: ${platos.map((x) => x.nombre).join(', ')}.`;
    };
    form.addEventListener('change', pintar);
    form.addEventListener('submit', (e) => { e.preventDefault(); elegido = leer(); closeModal(dlg); });
    pintar();
    openModal(dlg, { onClose: () => { dlg.remove(); resolve(elegido); }, focus: '[name=dia]:checked' });
  });
}
async function moverConDialogo(p) {
  const d = await elegirHueco({ titulo: `Mover o copiar «${p.nombre}»`, desde: p });
  if (d) await moverPlato(p, d, d.copiar);
}
async function ponerEnPlan(meal) {
  const d = await elegirHueco({ titulo: `«${meal.nombre}», al plan`, franja: FRANJAS.some((f) => f.key === meal.franja) ? meal.franja : 'comida' });
  if (!d) return;
  await api(`${API}/weekly-plan/slots`, { method: 'POST', body: { semana: d.semana, dia: d.dia, franja: d.franja, meal_id: meal.id } });
  await loadPlan();
  toast(`«${meal.nombre}» en el plan`, { action: { label: 'Ver', onClick: () => irADia(d.semana, d.dia) } });
}

/* ---------- Menú de un plato del plan (botón derecho; también dentro del «…» de la comida) ---------- */
function menuDePlato(p) {
  return [
    { label: 'Ver la receta', icon: 'book-open', onClick: () => openRecipe(p.meal_id, { plan_id: p.plan_id, item_id: p.item_id ?? null, gramos: p.gramos }) },
    { label: 'Mover o copiar a…', icon: 'move', onClick: () => moverConDialogo(p) },
    { label: 'Añadir a la compra', icon: 'shopping-cart', onClick: () => addPlatosToShopping([p]) },
    { separator: true },
    { label: 'Quitar del plan', icon: 'x', danger: true, onClick: () => removePlato(p.kind, p.plan_id, p.item_id ?? null) },
  ];
}
document.addEventListener('contextmenu', (e) => {
  const el = e.target.closest?.('#tab-plan [data-act="recipe"]');
  if (!el) return;
  // En táctil, mantener pulsado es arrastrar
  if (e.pointerType === 'touch' || window.Sortable?.dragging) { e.preventDefault(); return; }
  const p = platoDe(el);
  if (!p || e.shiftKey) return;
  e.preventDefault();
  openMenu(el, menuDePlato(p), { align: 'start' });
});
