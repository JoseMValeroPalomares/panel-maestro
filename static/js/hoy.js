/* hoy.js — pantalla de inicio «Hoy» (/api/today): agenda, rutinas, tareas de hoy y atrasadas,
   comida del día con sus macros y repaso de flashcards. Se marca desde aquí mismo. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => escapeHtml(s);
  let data = null;

  function check(e) {
    return `<button type="button" class="card-check small-check${e.done ? ' done' : ''}${e.kind === 'routine' ? ' is-routine' : ''}" data-check="${esc(e.key || 't' + e.id)}"
      role="checkbox" aria-checked="${!!e.done}" aria-label="${e.done ? 'Desmarcar' : 'Marcar'}: ${esc(e.title)}">${icon('check', 'icon-sm')}</button>`;
  }
  const empty = (t) => `<p class="small muted hoy-empty">${esc(t)}</p>`;

  // «x/y» en la cabecera de una tarjeta: un anillo que avanza con muelle (y dibuja ✓ al completar) y la cifra que rueda
  function cuenta(box, done, total, que) {
    if (!total) { box.replaceChildren(); return; }
    let ring = box.querySelector('.mv-ring'), n = box.querySelector('.hoy-count-n');
    const nuevo = !ring;
    if (nuevo) {
      box.innerHTML = `${Mov.ringHTML('hoy-ring')}<span class="hoy-count-n"></span>`;
      ring = box.querySelector('.mv-ring'); n = box.querySelector('.hoy-count-n');
    }
    box.title = `${done} de ${total} ${que}`;
    Mov.ring(ring, done / total, { jump: nuevo });
    Mov.roll(n, `${done}/${total}`);
  }

  function render() {
    const d = new Date(data.date + 'T00:00');
    const fecha = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    // En el móvil el mes va abreviado («Sábado, 28 nov»): la fecha entera no cabe junto a las acciones
    const corta = matchMedia('(max-width: 767px)').matches ? d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' }).replace(/\.$/, '') : fecha;
    $('hoyTitle').textContent = corta.charAt(0).toUpperCase() + corta.slice(1);
    if (corta === fecha) $('hoyTitle').removeAttribute('title'); else $('hoyTitle').title = fecha.charAt(0).toUpperCase() + fecha.slice(1);
    const pend = data.rutinas.filter((r) => !r.done).length + data.tareas.filter((t) => !t.done).length;
    const hechas = `${data.hechas_hoy} hecha${data.hechas_hoy === 1 ? '' : 's'}`;
    $('hoySub').textContent = pend ? `${pend} cosa${pend === 1 ? '' : 's'} por hacer hoy · ${hechas}` : (data.hechas_hoy ? `Todo hecho por hoy · ${hechas}` : 'Día despejado');

    const agenda = [...data.eventos, ...data.tareas.filter((t) => !t.all_day)].sort((a, b) => (b.all_day - a.all_day) || a.start.localeCompare(b.start));
    const now = data.now;
    $('hoyAgenda').innerHTML = agenda.length ? `<ul class="hoy-list">${agenda.map((e) => {
      const past = !e.all_day && (e.end || e.start) < now;
      const curr = !e.all_day && e.start <= now && now < (e.end || e.start);
      return `<li class="hoy-row${past ? ' is-past' : ''}${curr ? ' is-now' : ''}" data-type="${esc(e.type)}">
        <span class="hoy-time tabular">${e.all_day ? 'Todo el día' : `${e.start.slice(11, 16)}–${(e.end || '').slice(11, 16)}`}</span>
        ${e.kind === 'task' ? check(e) : `<span class="hoy-dot" aria-hidden="true"></span>`}
        <a class="hoy-title" href="${e.kind === 'event' ? `/calendario?dia=${data.date}` : `/tareas?item=${e.item_id}`}">${esc(e.title)}</a>${window.Ctx ? Ctx.chip(e, { link: false }) : ''}
        ${curr ? '<span class="tag">Ahora</span>' : ''}</li>`;
    }).join('')}</ul>` : empty('Sin eventos ni bloques hoy.');

    cuenta($('hoyRutinasCount'), data.rutinas.filter((r) => r.done).length, data.rutinas.length, 'rutinas hechas');
    cuenta($('hoyTareasCount'), data.tareas.filter((t) => t.done).length, data.tareas.length, 'tareas de hoy hechas');
    $('hoyRutinas').innerHTML = data.rutinas.length ? `<ul class="hoy-list">${data.rutinas.map((r) => {
      const it = window.Items?.get(r.item_id);
      const steps = r.steps || [];
      return `<li class="hoy-row${r.done ? ' is-done' : ''}">${check(r)}<span class="hoy-title">${esc(r.title)}${steps.length ? ` <span class="tiny muted tabular">${steps.filter((x) => x.done).length}/${steps.length}</span>` : ''}</span>
        ${r.all_day ? '' : `<span class="tiny muted tabular">${r.start.slice(11, 16)}</span>`}
        ${it?.streak?.actual ? `<span class="hoy-streak tabular" title="Racha">${icon('flame', 'icon-sm')}${it.streak.actual}</span>` : ''}
        ${steps.length && !r.done ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-run="${r.item_id}" aria-label="Empezar «${esc(r.title)}» paso a paso" title="Empezar paso a paso">${icon('play', 'icon-sm')}</button>` : ''}</li>`;
    }).join('')}</ul>` : `<p class="hoy-empty small muted">Ninguna rutina toca hoy. <button type="button" class="link-btn" data-rt-templates>Crear una desde una plantilla</button></p>`;

    const tareas = data.tareas.filter((t) => t.all_day);
    $('hoyTareas').innerHTML = (tareas.length || data.atrasadas.length) ? `
      ${tareas.length ? `<ul class="hoy-list">${tareas.map((t) => `<li class="hoy-row${t.done ? ' is-done' : ''}">${check(t)}<a class="hoy-title" href="/tareas?item=${t.item_id}">${esc(t.title)}</a>${window.Ctx ? Ctx.chip(t, { link: false }) : ''}</li>`).join('')}</ul>` : ''}
      ${data.atrasadas.length ? `<h3 class="hoy-h3" id="hoyLateH">Atrasadas <span class="tabular">${data.atrasadas.length}</span></h3><ul class="late-list hoy-late-list" aria-labelledby="hoyLateH">${Atrasadas.rows(data.atrasadas)}</ul>` : ''}`
      : empty('Nada con fecha de hoy.');
    const lateRow = $('hoyTareas').querySelector('.late-row');
    if (lateRow) { Atrasadas.current(lateRow); Atrasadas.wire($('hoyTareas')); }

    const c = data.comida;
    if (!c) $('hoyComida').innerHTML = empty('No se pudo leer el plan de comidas.');
    else if (!c.comidas.length) $('hoyComida').innerHTML = `${empty('Aún no hay nada planificado para hoy.')}<a class="btn btn-sm" href="/comidas/">${icon('plus', 'icon-sm')}Planificar</a>`;
    else {
      const pct = (k) => Math.min(100, Math.round((c.total[k] || 0) / (c.objetivo[k] || 1) * 100));
      $('hoyComida').innerHTML = `<ul class="hoy-meals">${c.comidas.map((m) => `<li><span class="hoy-meal-name">${esc(m.nombre)}</span>
          <span class="hoy-meal-platos">${m.platos.map((p) => esc(p.nombre)).join(' · ')}</span><span class="tiny muted tabular">${Math.round(m.kcal)} kcal</span></li>`).join('')}</ul>
        <div class="hoy-macros">${[['kcal', 'Energía', 'kcal'], ['proteinas', 'Proteína', 'g'], ['carbohidratos', 'Hidratos', 'g'], ['grasas', 'Grasa', 'g']].map(([k, l, u]) =>
          `<div class="hoy-macro${k !== 'proteinas' && (c.total[k] || 0) > (c.objetivo[k] || Infinity) * 1.1 ? ' is-over' : ''}"><span class="tiny muted">${l}</span><span class="tabular"><b>${Math.round(c.total[k] || 0)}</b> / ${Math.round(c.objetivo[k] || 0)} ${u}</span>
            <span class="hoy-bar" role="progressbar" aria-label="${l}" aria-valuenow="${pct(k)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct(k)}%"></span></span></div>`).join('')}</div>`;
    }

    // Lo siguiente del día: el próximo evento, bloque o paso de rutina que aún no ha empezado
    const next = [
      ...agenda.filter((e) => !e.all_day && !e.done).map((e) => ({ at: e.start.slice(11, 16), title: e.title, href: e.kind === 'event' ? `/calendario?dia=${data.date}` : `/tareas?item=${e.item_id}` })),
      ...data.rutinas.flatMap((r) => (r.steps?.length ? r.steps.filter((x) => !x.done && x.at).map((x) => ({ at: x.at, title: x.title, sub: r.title, href: `/rutinas?dia=${data.date}` }))
        : (!r.done && !r.all_day ? [{ at: r.start.slice(11, 16), title: r.title, href: `/rutinas?dia=${data.date}` }] : []))),
    ].filter((x) => x.at > now.slice(11, 16)).sort((a, b) => a.at.localeCompare(b.at))[0];
    const nx = $('hoyNext');
    nx.hidden = !next;
    if (next) {
      const mins = (Number(next.at.slice(0, 2)) * 60 + Number(next.at.slice(3))) - (Number(now.slice(11, 13)) * 60 + Number(now.slice(14, 16)));
      const falta = mins < 60 ? `en ${mins} min` : `en ${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}`;
      nx.href = next.href;
      nx.innerHTML = `${icon('clock', 'icon-sm')}<span>A continuación: <b>${esc(next.title)}</b>${next.sub ? ` <span class="muted">· ${esc(next.sub)}</span>` : ''}</span>
        <span class="tabular muted">${next.at} · ${falta}</span>`;
    }

    // Copias: solo cuando no están al día (antigua, error o ninguna)
    const cp = data.copias, box = $('hoyCopias');
    box.hidden = !cp;
    if (cp) {
      const text = cp.health === 'sin-copias' ? 'Todavía no hay ninguna copia de seguridad.'
        : cp.health === 'error' ? `Falló la última copia${cp.error ? `: ${cp.error}` : '.'}`
          : `La última copia de seguridad tiene ${Math.round(cp.age_h / 24) >= 2 ? `${Math.round(cp.age_h / 24)} días` : `${Math.round(cp.age_h)} horas`}.`;
      box.innerHTML = `${icon('triangle-alert', 'icon-sm')}<span class="hoy-alert-text">${esc(text)}</span>
        <span class="hoy-alert-actions"><button type="button" class="btn btn-sm" data-backup-now>Hacer copia ahora</button>
        <a class="btn btn-sm btn-ghost" href="/backups">Ver copias</a></span>`;
    }

    // Dinero (si se usa Economía): lo gastado hoy y en el mes
    const m = data.dinero, eur = (n) => n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
    $('hoyDineroCard').hidden = !m;
    if (m) {
      $('hoyDinero').innerHTML = `<div class="hoy-money"><div><span class="tiny muted">Hoy</span><b class="tabular">${eur(m.hoy)}</b></div>
          <div><span class="tiny muted">Este mes</span><b class="tabular">${eur(m.mes)}</b></div></div>
        ${m.ultimos.length ? `<ul class="hoy-list">${m.ultimos.map((u) => `<li class="hoy-row"><span class="hoy-title">${esc(u.concepto)}</span><span class="tabular">${eur(u.importe)}</span></li>`).join('')}</ul>` : ''}
        <p class="tiny muted hoy-money-hint">Apunta un gasto escribiendo arriba «g: 4,50 café».</p>`;
    }

    const f = data.flashcards;
    $('hoyRepaso').innerHTML = f.pendientes ? `<p><b class="tabular">${f.pendientes}</b> tarjeta${f.pendientes === 1 ? '' : 's'} de ${f.notas} nota${f.notas === 1 ? '' : 's'} para repasar hoy.</p>
      <a class="btn btn-tinted btn-sm" href="/?flashcards=1">${icon('layers', 'icon-sm')}Repasar ahora</a>` : empty('Ninguna flashcard pendiente hoy.');

    // Un día tranquilo no es una rejilla de «no hay nada»: las tarjetas vacías se juntan en una línea con su enlace
    const quiet = [
      [!(tareas.length || data.atrasadas.length), 'hoyTareas', 'nada con fecha', '/tareas', 'Tareas'],
      [!!c && !c.comidas.length, 'hoyComida', 'comida sin planificar', '/comidas/', 'Planificar'],
      [!f.pendientes, 'hoyRepaso', 'nada que repasar', '', ''],
    ];
    const line = [];
    quiet.forEach(([isEmpty, id, text, href, link]) => {
      $(id).closest('.hoy-card').hidden = isEmpty;
      if (isEmpty) line.push(href ? `${text} (<a href="${href}">${link}</a>)` : text);
    });
    $('hoyQuiet').hidden = !line.length;
    $('hoyQuiet').innerHTML = line.length ? `${icon('circle-check', 'icon-sm')}<span>También hoy: ${line.join(' · ')}.</span>` : '';
  }

  // Rendimiento: los cuatro semáforos del día y la alerta más grave (app/rendimiento.py)
  const NIVEL = { verde: ['Bien', 'circle-check'], ambar: ['Atención', 'triangle-alert'], rojo: ['Alerta', 'octagon-alert'], gris: ['Sin datos', 'circle-dashed'] };
  const LUCES = [['metabolico', 'Metabólico'], ['codificacion', 'Codificación'], ['sueno', 'Sueño'], ['rotacion', 'Rotación']];
  async function loadRend() {
    let p;
    try { p = await api('/api/rendimiento/panel', { quiet: true }); } catch { showState($('hoyRend'), loadFailed('No se pudo cargar Rendimiento', true), loadRend); return; }
    const alerta = p.alertas.find((a) => a.nivel === 'rojo') || p.alertas[0];
    $('hoyRend').innerHTML = p.registrado ? `<ul class="hoy-lights">${LUCES.map(([k, t]) => {
        const s = p.semaforos[k], [label, ic] = NIVEL[s.nivel];
        return `<li class="hoy-light"><span class="hoy-light-name">${t}</span><span class="rd-status" data-nivel="${s.nivel}" title="${esc(s.frase)}">${icon(ic, 'icon-sm')}${label}</span></li>`;
      }).join('')}</ul>
      ${alerta ? `<p class="small hoy-rend-alert"><b>${esc(alerta.titulo)}.</b> ${esc(alerta.texto)}</p>` : '<p class="small muted">Ninguna regla salta hoy.</p>'}`
      : `<p class="small muted">Aún no has registrado el día: dos minutos, con lo habitual ya relleno.</p>
         <a class="btn btn-tinted btn-sm" href="/rendimiento?registrar=1">${icon('pencil', 'icon-sm')}Registrar el día</a>`;
  }

  async function load() {
    loadRend();
    try { data = await api(`/api/today?contexto=${encodeURIComponent(window.Ctx ? Ctx.active() : 'todo')}`, { quiet: true }); } catch {
      // Sin el resumen del día no hay agenda, rutinas, tareas ni comida: lo dice una vez y ofrece reintentar
      ['hoyRutinas', 'hoyTareas', 'hoyComida', 'hoyRepaso'].forEach((id) => { $(id).innerHTML = '<p class="small muted">No disponible ahora mismo.</p>'; });
      showState($('hoyAgenda'), loadFailed('No se pudo cargar el día', true), load);
      return;
    }
    render();
  }

  document.addEventListener('contexto:changed', () => load());
  document.addEventListener('atrasadas:changed', () => { if (data) load(); });  // una acción sobre una atrasada (aquí o en la hoja)
  window.Prefs?.ready?.then(() => { if (data && data.contexto !== Ctx.active()) load(); }).catch(() => {});

  document.querySelector('.hoy').addEventListener('click', async (e) => {
    if (e.target.closest('[data-rt-templates]')) { Plantillas.open({ tab: 'rutina' }); return; }
    const bk = e.target.closest('[data-backup-now]');
    if (bk) {
      bk.disabled = true;
      bk.classList.add('is-loading');
      try { await api('/api/backups/run', { method: 'POST' }); toast('Copia hecha'); window.Status?.refresh?.(); } catch { bk.disabled = false; }
      bk.classList.remove('is-loading');
      load();
      return;
    }
    const run = e.target.closest('[data-run]');
    if (run) { await Items.ready(); Routines.run(Number(run.dataset.run)); return; }
    const b = e.target.closest('[data-check]');
    if (!b) return;
    const key = b.dataset.check;
    const all = [...data.rutinas, ...data.tareas];
    const entry = all.find((x) => x.key === key);
    const done = b.getAttribute('aria-checked') !== 'true';
    b.classList.toggle('done', done);
    b.setAttribute('aria-checked', String(done));
    try {
      if (entry?.kind === 'routine') await api(`/api/routines/${entry.item_id}/check`, { method: 'POST', body: { day: data.date, done } });
      else await api(`/api/items/${entry ? entry.item_id : Number(key.slice(1))}`, { method: 'PATCH', body: { done } });
      if (done) toast(entry?.kind === 'routine' ? 'Hecha · suma a la racha' : 'Hecha', { type: 'info', duration: 1500 });
    } catch {}
    await Items.load().catch(() => {});
    load();
  });
  onDataChange(/^\/api\/(items|calendar|routines|notes|capture)|^\/comidas\/api/, load);
  Items.ready().then(render).catch(() => {});
  load();
})();
