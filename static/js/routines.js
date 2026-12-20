/* ==========================================================================
   routines.js — rutinas por pasos (window.Routines)
     Routines.openTemplates()   crear una rutina desde una plantilla (de serie o tuya), con la
                                hora, la repetición y los pasos editables antes de crearla
     Routines.saveTemplate(id)  guardar una rutina (con sus pasos) como plantilla
     Routines.run(id)           hacerla paso a paso: el paso actual con su temporizador,
                                Intro = hecho, S = saltar, Espacio = pausa. Si el siguiente tiene una
                                hora que aún no ha llegado, no empieza solo: hasta entonces hay tiempo libre.
                                Cada paso pone en marcha el contador (timer.js) y su tiempo queda en el paso
   Datos: /api/routine-templates (app/routine_templates.py); los pasos se marcan con Items.setDone
   (marcar el último marca la rutina, app/routines.py).
   ========================================================================== */
(function () {
  'use strict';
  const esc = (s) => escapeHtml(String(s ?? ''));
  const hm = (t) => `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  const toMin = (v) => (v ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5)) : null);
  const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);

  function dialog(cls, html) {
    const dlg = document.createElement('dialog');
    dlg.className = `modal ${cls}`;
    dlg.innerHTML = html;
    document.body.appendChild(dlg);
    wireAllDialogs();
    return dlg;
  }

  /* ---------- Plantillas ---------- */
  // `key`: abrir directamente el formulario de esa plantilla (desde la galería común, plantillas.js)
  async function openTemplates({ key } = {}) {
    let list;
    try { list = (await api('/api/routine-templates', { quiet: true })).plantillas; } catch { toast('No se pudieron cargar las plantillas', { type: 'error' }); return; }
    const dlg = dialog('rt-dialog', `<div class="modal-header"><h2>Nueva rutina desde una plantilla</h2>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body" data-rt-body></div>
      <div class="modal-footer" data-rt-foot hidden></div>`);
    const body = dlg.querySelector('[data-rt-body]'), foot = dlg.querySelector('[data-rt-foot]');

    const paintList = () => {
      foot.hidden = true;
      body.innerHTML = `<p class="small muted">Elige una y ajusta la hora, los días y los pasos antes de crearla. Guarda las tuyas desde el menú «…» de una rutina.</p>
        <ul class="rt-cards">${list.map((t) => `<li><button type="button" class="rt-card" data-key="${esc(t.key)}">
          <span class="tile tile-sm" data-section="tareas" aria-hidden="true">${icon(t.icon, 'icon-sm')}</span>
          <span class="rt-card-main"><span class="rt-card-title">${esc(t.title)}${t.builtin ? '' : ' <span class="tag">Tuya</span>'}</span>
            <span class="tiny muted">${esc(t.repeat_text)}${t.due_time ? ` · ${t.due_time}` : ''} · ${plural(t.steps.length, 'paso')}${t.total_min ? ` · ${fmtMin(t.total_min)}` : ''}</span>
            <span class="tiny subtle rt-card-steps">${t.steps.slice(0, 4).map((s) => esc(s.title)).join(' · ')}${t.steps.length > 4 ? ' …' : ''}</span></span>
          ${icon('chevron-right', 'icon-sm')}</button>
          ${t.builtin ? '' : `<button type="button" class="btn btn-ghost btn-icon btn-sm rt-card-del" data-del="${t.id}" aria-label="Borrar la plantilla «${esc(t.title)}»" title="Borrar la plantilla">${icon('trash-2', 'icon-sm')}</button>`}</li>`).join('')}</ul>`;
    };

    const paintForm = (t) => {
      let steps = t.steps.map((s) => ({ title: s.title, duration_min: s.duration_min || '', at: s.at || '', days: s.days || null }));
      foot.hidden = false;
      foot.innerHTML = `<button type="button" class="btn" data-back>${icon('chevron-left', 'icon-sm')}Volver</button><span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancelar</button><button type="submit" form="rtForm" class="btn btn-primary">Crear rutina</button>`;
      body.innerHTML = `<form id="rtForm" class="stack">
        <label class="field"><span class="field-label">Nombre</span><input name="title" class="input" maxlength="300" value="${esc(t.title)}" required></label>
        <label class="field"><span class="field-label">Empieza a las</span><input name="due_time" type="time" class="input" value="${esc(t.due_time || '')}"></label>
        ${dayPicker({ rule: t.repeat, legend: 'Se repite', note: everyNote(t.repeat, t.repeat_text) })}
        <fieldset class="rt-steps"><legend class="field-label">Pasos <span class="tiny muted" data-total></span></legend>
          <ol class="rt-step-list" data-steps></ol>
          <button type="button" class="btn btn-ghost btn-sm" data-add-step>${icon('plus', 'icon-sm')}Añadir un paso</button></fieldset>
      </form>`;
      const f = body.querySelector('form'), ol = body.querySelector('[data-steps]');
      const paintSteps = () => {
        ol.innerHTML = steps.map((s, i) => {
          return `<li class="rt-step-row"><label class="sr-only" for="rtA${i}">Hora del paso ${i + 1}</label><input id="rtA${i}" class="input input-sm tabular" data-i="${i}" data-k="at" type="text" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="Hora" value="${esc(s.at)}">
            <label class="sr-only" for="rtS${i}">Paso ${i + 1}</label><input id="rtS${i}" class="input input-sm" data-i="${i}" data-k="title" maxlength="300" value="${esc(s.title)}" placeholder="Paso">
            <label class="sr-only" for="rtD${i}">Minutos del paso ${i + 1}</label><input id="rtD${i}" class="input input-sm tabular rt-step-min" data-i="${i}" data-k="duration_min" type="number" min="0" max="600" value="${esc(s.duration_min)}" placeholder="min">
            <button type="button" class="btn btn-ghost btn-icon btn-sm" data-rm="${i}" aria-label="Quitar el paso ${i + 1}">${icon('x', 'icon-sm')}</button></li>`;
        }).join('');
        paintTotal();
      };
      const paintTotal = () => {
        const total = steps.reduce((a, s) => a + (Number(s.duration_min) || 0), 0);
        body.querySelector('[data-total]').textContent = total ? `· ${fmtMin(total)}` : '';
      };
      paintSteps();
      // al escribir solo cambia el dato: no se repinta el campo con el foco
      ol.addEventListener('input', (e) => {
        const inp = e.target.closest('[data-i]');
        if (!inp) return;
        steps[Number(inp.dataset.i)][inp.dataset.k] = inp.value;
        if (inp.dataset.k === 'duration_min') paintTotal();
      });
      ol.addEventListener('focusout', (e) => {
        if (e.target.dataset.k !== 'at') return;
        const at = parseTime(e.target.value);
        if (at !== null) { e.target.value = at; steps[Number(e.target.dataset.i)].at = at; }
      });
      // cambiar la hora de la rutina desplaza todos los pasos, sin tener que recalcularlos a mano
      let start = f.due_time.value;
      f.due_time.addEventListener('change', () => {
        const from = toMin(start), to = toMin(f.due_time.value);
        if (from != null && to != null) steps.forEach((s) => { if (parseTime(s.at)) s.at = hm(toMin(parseTime(s.at)) + to - from + 1440); });
        start = f.due_time.value;
        paintSteps();
      });
      ol.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-rm]');
        if (rm) { steps.splice(Number(rm.dataset.rm), 1); paintSteps(); }
      });
      body.querySelector('[data-add-step]').addEventListener('click', () => {
        const last = steps.findLast((s) => s.at);
        steps.push({ title: '', duration_min: 10, at: last ? hm(toMin(last.at) + (Number(last.duration_min) || 0)) : f.due_time.value, days: null });
        paintSteps();
        ol.querySelector(`#rtS${steps.length - 1}`)?.focus();
      });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const repeat = repeatFromDays(f, t.repeat);
        if (!repeat) { toast('Elige al menos un día', { type: 'info' }); return; }
        const bad = steps.findIndex((s) => parseTime(s.at) === null);
        if (bad >= 0) { toast('Escribe la hora como 17:30', { type: 'info' }); body.querySelector(`#rtA${bad}`)?.focus(); return; }
        const btn = foot.querySelector('[type=submit]');
        btn.classList.add('is-loading');
        let res;
        try {
          res = await api('/api/routine-templates/apply', { method: 'POST', body: {
            key: t.key, title: f.title.value.trim(), due_time: f.due_time.value, repeat,
            steps: steps.filter((s) => s.title.trim()).map((s) => ({ title: s.title.trim(), duration_min: Number(s.duration_min) || null, due_time: parseTime(s.at), days: s.days })),
          } });
        } catch { btn.classList.remove('is-loading'); return; }
        closeModal(dlg);
        const n = res.sin_hora.length;
        toast(n ? `Rutina «${f.title.value.trim()}» creada: ${n === 1 ? 'un paso se ha quedado' : `${n} pasos se han quedado`} sin hora porque ${n === 1 ? 'chocaba' : 'chocaban'} con otros bloques` : `Rutina «${f.title.value.trim()}» creada`, { type: n ? 'info' : 'success', duration: n ? 6000 : 3600 });
        await Items.load();
      });
      foot.querySelector('[data-back]').addEventListener('click', paintList);
      f.title.focus();
    };

    body.addEventListener('click', async (e) => {
      const del = e.target.closest('[data-del]');
      if (del) {
        if (!(await uiConfirm('¿Borrar esta plantilla?', 'Las rutinas que ya creaste con ella no cambian.', { confirmLabel: 'Borrar', danger: true }))) return;
        const res = await api(`/api/routine-templates/${del.dataset.del}`, { method: 'DELETE' });
        list = list.filter((t) => String(t.id) !== del.dataset.del || t.builtin);
        paintList();
        undoToast('Plantilla en la papelera', res, async () => {
          try { list = (await api('/api/routine-templates', { quiet: true })).plantillas; paintList(); } catch {}
        });
        return;
      }
      const card = e.target.closest('[data-key]');
      if (card) paintForm(list.find((t) => t.key === card.dataset.key));
    });
    const elegida = key && list.find((t) => t.key === key);
    if (elegida) paintForm(elegida); else paintList();
    openModal(dlg, { onClose: () => dlg.remove() });
  }

  async function saveTemplate(id) {
    const it = Items.get(id);
    if (!it) return;
    if (!Items.children(id).length && !(await uiConfirm('Esta rutina no tiene pasos', '¿Guardarla igualmente como plantilla?', { confirmLabel: 'Guardar' }))) return;
    const name = await uiPrompt('Guardar como plantilla', { label: 'Nombre', value: it.text.split('\n')[0].slice(0, 120), confirmLabel: 'Guardar' });
    if (!name?.trim()) return;
    await api('/api/routine-templates', { method: 'POST', body: { item_id: id, name: name.trim() } });
    toast('Plantilla guardada: la tienes en «Plantillas» del grupo Rutinas');
  }

  /* ---------- Paso a paso ---------- */
  // `paso`: empezar por ese paso en concreto (menú ⋯ de un paso), aunque su hora aún no haya llegado
  function run(id, { paso = null } = {}) {
    const routine = Items.get(id);
    if (!routine) return;
    let steps = Items.children(id).filter((s) => s.today !== false);  // solo los bloques de hoy, en orden de reloj
    if (!steps.length) { toast('Añade pasos a la rutina para hacerla paso a paso', { type: 'info' }); return; }
    const pedido = paso == null ? -1 : steps.findIndex((s) => s.id === Number(paso));
    let cur = pedido >= 0 ? pedido : Math.max(0, steps.findIndex((s) => !s.done));
    let left = null, timer = null, paused = false, busy = false, waiting = false;
    const dlg = dialog('rt-run', `<div class="modal-header"><h2>${icon('play', 'icon-sm')}${esc(routine.text.split('\n')[0])}</h2>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body" data-run-body aria-live="polite"></div>`);
    const body = dlg.querySelector('[data-run-body]');
    const stop = () => { clearInterval(timer); timer = null; };
    const tick = () => {
      if (paused || left == null) return;
      left = Math.max(0, left - 1);
      const el = body.querySelector('[data-left]');
      if (el) { el.textContent = clock(left); el.classList.toggle('is-over', left === 0); }
      if (left === 0) { stop(); navigator.vibrate?.([120, 80, 120]); toast('Tiempo del paso cumplido', { type: 'info', duration: 2000 }); }
    };
    const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
    // `force`: lo pide quien usa el diálogo; si no, un paso cuya hora no ha llegado espera
    const startTimer = (force = false) => {
      stop();
      const s = steps[cur];
      waiting = !force && !!s?.due_time && toMin(s.due_time) > nowMin();
      left = !waiting && s?.duration_min ? s.duration_min * 60 : null;
      paused = false;
      if (left) timer = setInterval(tick, 1000);
      // El contador en marcha (timer.js) sigue al paso actual: se ve en la barra aunque se cierre este diálogo
      if (!waiting && s && !s.done && window.Timer && Timer.current?.item_id !== s.id) Timer.start({ item_id: s.id, prevista_min: s.duration_min || null });
    };
    const timerOnStep = () => !!window.Timer && Timer.current?.item_id === steps[cur]?.id;

    // Movimiento del paso a paso (order-tracking): la línea se colorea hasta el paso actual, la selección viaja por la
    // lista, el paso recién hecho se llena y dibuja su ✓, la barra y la cuenta avanzan desde donde estaban
    const antes = { pct: null, fill: null, cur: null, txt: null, hechos: null };
    const pill = window.Mov ? Mov.glide(body, { className: 'glide-pill rt-run-pill' }) : null;
    if (pill) dlg.classList.add('has-glide');
    const moverse = (pct, txt) => {
      const vivo = window.Mov && !Mov.reduce();
      const list = body.querySelector('.rt-run-list'), curEl = list?.querySelector('.is-current');
      const fill = curEl ? curEl.parentElement.offsetTop : 0;
      if (list) list.style.setProperty('--rt-recorrido', `${fill}px`);
      if (vivo && list && antes.fill != null && antes.fill !== fill) {
        list.animate([{ '--rt-recorrido': `${antes.fill}px` }, { '--rt-recorrido': `${fill}px` }], { duration: 560, easing: 'cubic-bezier(0.3, 1.1, 0.5, 1)' });
      }
      const bar = body.querySelector('.rt-run-progress .meter > span');
      if (vivo && bar && antes.pct != null && antes.pct !== pct) bar.animate([{ width: `${antes.pct}%` }, { width: `${pct}%` }], { duration: 520, easing: 'cubic-bezier(0.3, 1.1, 0.5, 1)' });
      const n = body.querySelector('.rt-run-count');
      if (n && antes.txt != null && antes.txt !== txt && window.Mov) { n.textContent = antes.txt; Mov.roll(n, txt); }
      if (antes.hechos) steps.forEach((x, i) => {
        if (x.done && !antes.hechos.has(x.id)) body.querySelector(`[data-go="${i}"] .rt-run-dot`)?.classList.add('is-just-done');
      });
      if (vivo && antes.cur != null && antes.cur !== cur) {
        body.querySelector('.rt-run-now')?.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      }
      pill?.to(curEl);
      Object.assign(antes, { pct, fill, cur, txt, hechos: new Set(steps.filter((x) => x.done).map((x) => x.id)) });
    };

    const paint = () => {
      const done = steps.filter((s) => s.done).length;
      const all = done === steps.length;
      const pct = Math.round(done / steps.length * 100);
      if (all) {
        stop();
        const r = Items.get(id);
        pill?.hide();
        body.innerHTML = `<div class="rt-run-done"><span class="rt-run-done-icon" aria-hidden="true">${icon('circle-check')}</span>
          <h3>Rutina hecha</h3><p class="muted">${r?.streak?.actual ? `Racha de ${r.streak.actual} ${r.streak.actual === 1 ? 'día' : 'días'}.` : 'Primer día de la racha.'}</p>
          <button type="button" class="btn btn-primary" data-close>Cerrar</button></div>`;
        body.querySelector('[data-close]').focus();
        return;
      }
      const s = steps[cur];
      body.innerHTML = `<div class="rt-run-progress"><span class="meter" aria-hidden="true"><span style="width:${pct}%"></span></span>
          <span class="tiny muted tabular rt-run-count">${done} de ${plural(steps.length, 'paso')}</span></div>
        <section class="rt-run-now" aria-label="${waiting ? 'Paso siguiente' : 'Paso actual'}">
          <span class="tiny muted">${waiting ? `Libre hasta las ${s.due_time}` : `Paso ${cur + 1}${s.duration_min ? ` · ${fmtMin(s.duration_min)}` : ''}`}</span>
          <h3 class="rt-run-title">${esc(s.text.split('\n')[0])}</h3>
          ${left != null ? `<p class="rt-run-clock tabular" data-left>${clock(left)}</p>` : ''}
          <div class="rt-run-actions">
            ${waiting ? `<button type="button" class="btn btn-primary" data-run-act="now">${icon('play', 'icon-sm')}Empezar ahora</button>` : ''}
            <button type="button" class="btn ${waiting ? '' : 'btn-primary'}" data-run-act="done">${icon('check', 'icon-sm')}Hecho${waiting ? '' : ' <kbd>Intro</kbd>'}</button>
            <button type="button" class="btn" data-run-act="skip">${icon('skip-forward', 'icon-sm')}Saltar</button>
            ${left != null ? `<button type="button" class="btn btn-ghost" data-run-act="pause" aria-pressed="${paused}">${icon(paused ? 'play' : 'pause', 'icon-sm')}${paused ? 'Seguir' : 'Pausa'}</button>` : ''}
          </div></section>
        <ol class="rt-run-list">${steps.map((x, i) => `<li><button type="button" class="rt-run-step${x.done ? ' is-done' : ''}${i === cur ? ' is-current' : ''}" data-go="${i}" ${i === cur ? 'aria-current="step"' : ''}>
          <span class="rt-run-dot" aria-hidden="true">${x.done ? icon('check', 'icon-sm') : i + 1}</span><span class="grow">${esc(x.text.split('\n')[0])}</span>
          ${x.duration_min ? `<span class="tiny muted tabular">${fmtMin(x.duration_min)}</span>` : ''}<span class="sr-only">${x.done ? '(hecho)' : ''}</span></button></li>`).join('')}</ol>`;
      body.querySelector('[data-run-act="now"], [data-run-act="done"]').focus({ preventScroll: true });
      moverse(pct, `${done} de ${plural(steps.length, 'paso')}`);
    };

    const nextOpen = (from) => {
      for (let k = 1; k <= steps.length; k++) { const i = (from + k) % steps.length; if (!steps[i].done) return i; }
      return from;
    };
    async function markDone() {
      if (busy) return;
      busy = true;
      const s = steps[cur];
      const counting = timerOnStep();
      try { await Items.setDone(s.id, true); } catch { busy = false; return; }
      if (counting) await Timer.complete({ marcar: false, quiet: true });  // su tiempo queda en el paso
      steps = Items.children(id).filter((x) => x.today !== false);  // tras recargar: el estado real (y la rutina, si era el último)
      cur = nextOpen(cur);
      busy = false;
      startTimer();
      paint();
    }
    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-run-act], [data-go]');
      if (!b) return;
      if (b.dataset.go != null) { cur = Number(b.dataset.go); if (steps[cur].done) return; startTimer(true); paint(); return; }
      const act = b.dataset.runAct;
      if (act === 'done') markDone();
      if (act === 'now') { startTimer(true); paint(); }
      if (act === 'skip') { cur = nextOpen(cur); startTimer(); paint(); }
      if (act === 'pause') { paused = !paused; if (timerOnStep()) (paused ? Timer.pause() : Timer.resume()); paint(); }
    });
    dlg.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter' && !e.target.closest('[data-go], [data-close], [data-run-act="skip"], [data-run-act="pause"], [data-run-act="now"]')) { e.preventDefault(); markDone(); }
      else if (e.key === 's' || e.key === 'S') { e.preventDefault(); cur = nextOpen(cur); startTimer(); paint(); }
      else if (e.key === ' ' && left != null && !e.target.closest('button')) { e.preventDefault(); paused = !paused; if (timerOnStep()) (paused ? Timer.pause() : Timer.resume()); paint(); }
    });
    startTimer(pedido >= 0);
    paint();
    openModal(dlg, { focus: '[data-run-act="done"]', onClose: () => { stop(); dlg.remove(); } });
    pill?.refresh();  // al pintar por primera vez el diálogo aún no se veía
  }

  window.Routines = { openTemplates, saveTemplate, run };
})();
