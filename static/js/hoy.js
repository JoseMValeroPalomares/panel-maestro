/* ==========================================================================
   hoy.js — «Hoy», el resumen de todo (Uso real, tanda 2)
     Ahora:      lo que está en marcha (el contador), o el bloque de ahora (evento, tarea con hora o paso de la rutina)
                 y lo siguiente; el pomodoro es un modo del contador (timer.js) con su esfera (esfera.js)
     Tu día:     la semana en una tira y el día elegido en una línea: eventos y tareas destacados, la rutina como guía
                 tenue (orden libre: cualquier paso se puede empezar; marcarlo es opcional) y la marca de «ahora»
     Al lado:    tareas de hoy (y atrasadas), lo que vence en 7 días, proyectos en curso y tu semana
     Abajo:      repaso, comida, dinero y rendimiento (lo vacío se resume en una línea)
   Datos: /api/today (siempre «todo») y /api/calendar/entries de la semana para la tira y la línea.
   ========================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => escapeHtml(String(s ?? ''));
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const DOW = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const PRESETS = [[25, 5], [50, 10], [90, 15]];  // los mismos que las teclas 6 · 7 · 8 del mando del ESP32
  const KIND_ICON = { task: 'square-check', idea: 'lightbulb', examen: 'school', entrega: 'flag', version: 'milestone', proyecto: 'rocket' };

  let data = null, semana = [], dia = null, verAntes = false, esfera = null;
  const hoy = () => data?.date || iso(new Date());
  const ahoraMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
  const empty = (t) => `<p class="small muted hoy-empty">${esc(t)}</p>`;

  function check(e, extra = '') {
    return `<button type="button" class="card-check small-check${e.done ? ' done' : ''}${e.kind === 'routine' ? ' is-routine' : ''}${extra}" data-check="${esc(e.key || 't' + e.id)}"
      role="checkbox" aria-checked="${!!e.done}" aria-label="${e.done ? 'Desmarcar' : 'Marcar'}: ${esc(e.title)}">${icon('check', 'icon-sm')}</button>`;
  }

  // «x/y» en la cabecera de una tarjeta: un anillo que avanza con muelle y la cifra que rueda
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

  /* ---------- Ahora (y el pomodoro) ---------- */
  const entriesDe = (d) => semana.filter((e) => (e.day || e.start.slice(0, 10)) === d || (e.all_day && e.start.slice(0, 10) <= d && (e.end || e.start).slice(0, 10) >= d && e.kind === 'event'));
  const timedDe = (d) => entriesDe(d).filter((e) => !e.all_day && e.start.slice(0, 10) === d).sort((a, b) => a.start.localeCompare(b.start) || rank(a) - rank(b));
  const rank = (e) => (e.kind === 'event' ? 0 : e.kind === 'task' ? 1 : 2);  // a la misma hora, lo del calendario manda sobre la guía
  const hrefDe = (e) => (e.kind === 'event' ? `/calendario?dia=${e.start.slice(0, 10)}` : e.kind === 'routine' ? `/rutinas?dia=${e.day}` : `/tareas?item=${e.item_id}`);

  function ahoraYDespues() {
    const now = ahoraMin(), lista = timedDe(hoy());
    const enCurso = lista.filter((e) => toMin(e.start.slice(11, 16)) <= now && now < (e.end ? toMin(e.end.slice(11, 16)) : toMin(e.start.slice(11, 16)) + 15) && !(e.kind !== 'event' && e.done))
      .sort((a, b) => rank(a) - rank(b))[0] || null;
    const despues = lista.find((e) => toMin(e.start.slice(11, 16)) > now && !(e.kind !== 'event' && e.done)) || null;
    return { enCurso, despues };
  }

  function presetActual() {
    const v = window.Prefs?.get?.('pomodoro.preset');
    return PRESETS.find(([w, b]) => `${w}+${b}` === v) || PRESETS[0];
  }

  function paintAhora() {
    if (!data) return;
    const cur = window.Timer?.current;
    const { enCurso, despues } = ahoraYDespues();
    const box = $('hoyAhoraMain');
    const now = ahoraMin();
    const falta = (e) => { const m = toMin(e.start.slice(11, 16)) - now; return m < 60 ? `en ${m} min` : `en ${fmtMin(m)}`; };
    const quedan = (e) => (e.end ? fmtMin(Math.max(1, toMin(e.end.slice(11, 16)) - now)) : '');
    const queEs = (e) => (e.kind === 'event' ? ({ examen: 'Examen', entrega: 'Entrega', clase: 'Clase' }[e.type] || 'Evento') : e.kind === 'routine' ? (e.routine_title ? `Guía · ${e.routine_title}` : 'Rutina') : 'Tarea');
    const siguiente = despues ? `<a class="hoy-despues" href="${hrefDe(despues)}">${icon('arrow-right', 'icon-sm')}<span>Después: <b>${esc(despues.title)}</b></span>
        <span class="tabular muted">${despues.start.slice(11, 16)} · ${falta(despues)}</span></a>` : '';
    let html;
    if (cur) {
      const f = Timer.fase(cur);
      html = `<span class="hoy-eyebrow${cur.estado === 'marcha' ? ' is-live' : ''}">${cur.estado === 'marcha' ? 'En marcha' : 'En pausa'}</span>
        <p class="hoy-ahora-title">${cur.href ? `<a href="${esc(cur.href)}">${esc(cur.titulo)}</a>` : esc(cur.titulo)}</p>
        <p class="hoy-ahora-meta small muted">${f ? `Pomodoro ${cur.pomodoro.trabajo} + ${cur.pomodoro.descanso} · vuelta ${f.vuelta} · ` : ''}<span data-hoy-total>${Timer.human(Timer.elapsed())}</span> en total</p>
        <div class="hoy-ahora-actions">
          <button type="button" class="btn btn-sm" data-hoy="${cur.estado === 'marcha' ? 'pausar' : 'seguir'}">${icon(cur.estado === 'marcha' ? 'pause' : 'play', 'icon-sm')}${cur.estado === 'marcha' ? 'Pausar' : 'Seguir'}</button>
          ${cur.tipo !== 'libre' ? `<button type="button" class="btn btn-sm btn-ghost" data-hoy="completar">${icon('check', 'icon-sm')}Completar</button>` : ''}
        </div>${siguiente}`;
    } else if (enCurso) {
      html = `<span class="hoy-eyebrow">Ahora · ${esc(queEs(enCurso))}</span>
        <p class="hoy-ahora-title"><a href="${hrefDe(enCurso)}">${esc(enCurso.title)}</a></p>
        <p class="hoy-ahora-meta small muted tabular">${enCurso.start.slice(11, 16)}–${(enCurso.end || '').slice(11, 16)}${quedan(enCurso) ? ` · quedan ${quedan(enCurso)}` : ''}${enCurso.location ? ` · ${esc(enCurso.location)}` : ''}</p>
        ${enCurso.kind !== 'event' ? `<div class="hoy-ahora-actions"><button type="button" class="btn btn-sm btn-tinted" data-hoy="empezar" data-item="${enCurso.item_id}">${icon('play', 'icon-sm')}Empezar</button></div>` : ''}
        ${siguiente}`;
    } else {
      html = `<span class="hoy-eyebrow">Ahora</span>
        <p class="hoy-ahora-title">Nada programado</p>
        <p class="hoy-ahora-meta small muted">${despues ? 'Hueco libre hasta lo siguiente.' : 'El resto del día está libre.'}</p>${siguiente}`;
    }
    box.innerHTML = html;

    // Pomodoro: presets y el botón que lo pone en marcha sobre lo de ahora (o pregunta con qué)
    const [w, b] = presetActual();
    const p = cur?.pomodoro;
    const activo = (pw, pb) => (p ? p.trabajo === pw && p.descanso === pb : pw === w && pb === b);
    $('hoyPomo').innerHTML = `<span class="hoy-pomo-label small">${icon('hourglass', 'icon-sm')}Pomodoro</span>
      <div class="segmented" role="group" aria-label="Minutos de trabajo y descanso">${PRESETS.map(([pw, pb]) => `<button type="button" data-preset="${pw}+${pb}" aria-pressed="${activo(pw, pb)}"><span class="tabular">${pw} + ${pb}</span></button>`).join('')}</div>
      ${p ? `<button type="button" class="btn btn-sm btn-ghost" data-hoy="pomo-quitar">${icon('timer-off', 'icon-sm')}Quitar</button>`
        : `<button type="button" class="btn btn-sm btn-primary" data-hoy="pomo">${icon('play', 'icon-sm')}${cur ? 'Pasar a pomodoro' : 'Concentrarme'}</button>`}`;
    $('hoyAhora').classList.toggle('has-esfera', !!p);
    $('hoyEsfera').hidden = !p;
    if (p) {
      if (!esfera) esfera = Esfera.mount($('hoyEsfera'), leerEsfera);
      esfera.estado(cur.estado === 'marcha' ? 'running' : 'paused');
    } else if (esfera) {
      esfera.estado('stopped');
    }
  }

  function leerEsfera() {
    const cur = window.Timer?.current;
    const f = cur && Timer.fase(cur);
    if (!f) return null;
    return { fase: f.fase, queda: f.queda, total: f.total, run: cur.estado === 'marcha' ? 'running' : 'paused' };
  }

  /* ---------- Tu día: tira de la semana y línea del día ---------- */
  function paintTira() {
    const lunes = parse(hoy()); lunes.setDate(lunes.getDate() - ((lunes.getDay() + 6) % 7));
    $('hoyTira').innerHTML = DOW.map((l, i) => {
      const d = new Date(lunes); d.setDate(lunes.getDate() + i);
      const k = iso(d), list = entriesDe(k);
      const marcas = list.filter((e) => e.kind !== 'routine').length;
      const fuerte = list.some((e) => e.kind === 'event' && (e.type === 'examen' || e.type === 'entrega'));
      return `<button type="button" class="hoy-tira-dia${k === hoy() ? ' is-today' : ''}${k < hoy() ? ' is-past' : ''}" data-dia="${k}" aria-pressed="${k === dia}"
        aria-label="${esc(d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' }))}${marcas ? `: ${plural(marcas, 'cosa')}` : ''}">
        <span class="hoy-tira-dow" aria-hidden="true">${l}</span><span class="hoy-tira-num tabular" aria-hidden="true">${d.getDate()}</span>
        <span class="hoy-tira-marca${fuerte ? ' is-fuerte' : ''}" aria-hidden="true">${marcas ? '<i></i>'.repeat(Math.min(3, marcas)) : ''}</span></button>`;
    }).join('');
    $('hoyDiaLink').href = `/calendario?vista=day&dia=${dia}`;
  }

  function filaDia(e, { past, esHoy }) {
    const guia = e.kind === 'routine';
    const t0 = e.start.slice(11, 16), t1 = (e.end || '').slice(11, 16);
    const marker = guia ? '<span class="hoy-guia-dot" aria-hidden="true"></span>'
      : e.kind === 'event' ? `<span class="hoy-dot" data-type="${esc(e.type)}" aria-hidden="true"></span>` : check(e);
    const titulo = guia ? `<span class="hoy-title">${esc(e.title)}</span>` : `<a class="hoy-title" href="${hrefDe(e)}">${esc(e.title)}</a>`;
    const dur = e.end ? toMin(t1) - toMin(t0) : 0;
    const meta = e.kind === 'event' ? (e.location || '') : guia && dur > 0 ? fmtMin(dur) : '';
    const enMarcha = !!e.item_id && e.kind !== 'event' && window.Timer?.current?.item_id === e.item_id;
    return `<li class="hoy-row hoy-linea-row${guia ? ' is-guia' : ''}${enMarcha ? ' is-running' : ''}${past ? ' is-past' : ''}${e.done ? ' is-done' : ''}" data-type="${esc(e.type)}" data-kind="${e.kind}">
      <span class="hoy-time tabular">${t0}${t1 && !guia ? `<span class="hoy-time-end"><span class="hide-mobile">–</span>${t1}</span>` : ''}</span>
      ${marker}${titulo}${meta ? `<span class="tiny muted hoy-meta">${esc(meta)}</span>` : ''}${window.Ctx && !guia ? Ctx.chip(e, { link: false }) : ''}
      ${enMarcha ? '<span class="tag hoy-tag-live">En marcha</span>' : ''}${guia ? `<span class="hoy-guia-acts">${esHoy && !e.done && !enMarcha ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-empezar="${e.item_id}" aria-label="Empezar «${esc(e.title)}»" data-tip="Empezar con el contador">${icon('play', 'icon-sm')}</button>` : ''}${check(e, ' is-optional')}</span>` : ''}</li>`;
  }

  function paintDia() {
    if (!dia) return;
    paintTira();
    const esHoy = dia === hoy(), now = ahoraMin();
    const list = entriesDe(dia);
    // las tareas de hoy sin hora ya están en su tarjeta: aquí solo las de otros días
    const todoElDia = list.filter((e) => e.all_day && !(e.kind === 'task' && (esHoy || e.done)));
    const timed = timedDe(dia);
    const fin = (e) => (e.end ? toMin(e.end.slice(11, 16)) : toMin(e.start.slice(11, 16)) + 15);
    const pasado = (e) => (dia < hoy() ? true : esHoy && fin(e) <= now);
    const antes = esHoy ? timed.filter(pasado) : [];
    const plegar = esHoy && antes.length > 3 && !verAntes;
    const filas = [];
    if (plegar) {
      filas.push(`<li class="hoy-antes"><button type="button" class="link-btn small" data-ver-antes aria-expanded="false">${icon('chevron-down', 'icon-sm')}Lo de antes (${antes.length})</button></li>`);
    }
    let marca = !esHoy;
    timed.forEach((e) => {
      if (plegar && antes.includes(e)) return;
      if (!marca && toMin(e.start.slice(11, 16)) > now) {
        marca = true;
        filas.push(`<li class="hoy-ahora-linea" aria-label="Ahora, ${pad(Math.floor(now / 60))}:${pad(now % 60)}"><span class="tabular">${pad(Math.floor(now / 60))}:${pad(now % 60)}</span></li>`);
      }
      filas.push(filaDia(e, { past: pasado(e), esHoy }));
    });
    if (!marca && timed.length) filas.push(`<li class="hoy-ahora-linea"><span class="tabular">${pad(Math.floor(now / 60))}:${pad(now % 60)}</span></li>`);
    const chips = todoElDia.map((e) => `<li class="hoy-chip${e.done ? ' is-done' : ''}" data-kind="${e.kind}" data-type="${esc(e.type)}">${e.kind === 'event' ? '<span class="hoy-dot" aria-hidden="true"></span>' : e.kind === 'routine' ? '<span class="hoy-guia-dot" aria-hidden="true"></span>' : ''}<a href="${hrefDe(e)}">${esc(e.title)}</a></li>`).join('');
    const guia = timed.filter((e) => e.kind === 'routine');
    const nombreRutina = [...new Set(guia.map((e) => e.routine_title).filter(Boolean))].join(' · ');
    $('hoyDia').innerHTML = (timed.length || todoElDia.length) ? `
      ${chips ? `<ul class="hoy-chips" aria-label="Todo el día">${chips}</ul>` : ''}
      ${nombreRutina ? `<p class="tiny muted hoy-guia-nota"><span class="hoy-guia-dot" aria-hidden="true"></span>En tenue, la guía «${esc(nombreRutina)}»: empieza cualquier paso cuando quieras; marcarlo es opcional.</p>` : ''}
      ${filas.length ? `<ul class="hoy-list hoy-linea">${filas.join('')}</ul>` : ''}`
      : empty(esHoy ? 'Nada en el calendario hoy.' : 'Nada en el calendario este día.');
  }

  async function loadSemana() {
    const lunes = parse(hoy()); lunes.setDate(lunes.getDate() - ((lunes.getDay() + 6) % 7));
    const domingo = new Date(lunes); domingo.setDate(lunes.getDate() + 6);
    try { semana = (await api(`/api/calendar/entries?start=${iso(lunes)}&end=${iso(domingo)}&contexto=todo`, { quiet: true })).entries; } catch {
      showState($('hoyDia'), loadFailed('No se pudo cargar el día', true), loadSemana);
      return;
    }
    dia ||= hoy();
    paintDia();
    paintAhora();
  }

  /* ---------- Tarjetas del lado ---------- */
  function fechaCorta(d) {
    const dt = parse(d), man = parse(hoy()); man.setDate(man.getDate() + 1);
    if (d === iso(man)) return 'Mañana';
    const s = dt.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function paintSide() {
    const tareas = data.tareas.filter((t) => t.all_day);
    cuenta($('hoyTareasCount'), tareas.filter((t) => t.done).length, tareas.length, 'tareas de hoy hechas');
    $('hoyTareas').innerHTML = (tareas.length || data.atrasadas.length) ? `
      ${tareas.length ? `<ul class="hoy-list">${tareas.map((t) => `<li class="hoy-row${t.done ? ' is-done' : ''}">${check(t)}<a class="hoy-title" href="/tareas?item=${t.item_id}">${esc(t.title)}</a>${window.Ctx ? Ctx.chip(t, { link: false }) : ''}</li>`).join('')}</ul>` : ''}
      ${data.atrasadas.length ? `<h3 class="hoy-h3" id="hoyLateH">Atrasadas <span class="tabular">${data.atrasadas.length}</span></h3><ul class="late-list hoy-late-list" aria-labelledby="hoyLateH">${Atrasadas.rows(data.atrasadas)}</ul>` : ''}`
      : empty('Nada con fecha de hoy.');
    const lateRow = $('hoyTareas').querySelector('.late-row');
    if (lateRow) { Atrasadas.current(lateRow); Atrasadas.wire($('hoyTareas')); }

    // Vence en 7 días, agrupado por día
    const porDia = {};
    data.vence.forEach((v) => (porDia[v.date] ||= []).push(v));
    $('hoyVence').innerHTML = data.vence.length ? Object.entries(porDia).map(([d, list]) => `<h3 class="hoy-h3">${esc(fechaCorta(d))}</h3>
      <ul class="hoy-list">${list.map((v) => `<li class="hoy-row hoy-vence-row" data-kind="${v.kind}" data-type="${esc(v.type || '')}">
        <span class="hoy-vence-ic" aria-hidden="true">${icon(KIND_ICON[v.type] || KIND_ICON[v.kind] || 'calendar', 'icon-sm')}</span>
        <a class="hoy-title" href="${esc(v.href)}">${esc(v.title)}</a>${window.Ctx ? Ctx.chip(v, { link: false }) : ''}
        ${v.time ? `<span class="tiny muted tabular">${v.time}</span>` : ''}</li>`).join('')}</ul>`).join('')
      : empty('Nada vence en los próximos 7 días.');

    // Proyectos en curso: avance, versión abierta y lo siguiente
    const pr = data.proyectos.slice(0, 5);
    $('hoyProyectos').innerHTML = pr.length ? `<ul class="hoy-proy">${pr.map((p) => `<li class="hoy-proy-row">
        <div class="hoy-proy-top"><span class="ctx-dot" style="background:${window.Ctx ? Ctx.color(p.color) : 'var(--text-3)'}" aria-hidden="true"></span>
          <a class="hoy-proy-name" href="/proyectos/${encodeURIComponent(p.slug)}">${esc(p.nombre)}</a>
          ${p.version ? `<span class="tag tabular" title="Versión abierta${p.version.fecha_objetivo ? `, para el ${esc(p.version.fecha_objetivo)}` : ''}">${esc(p.version.nombre)} · ${p.version.hechas}/${p.version.total}</span>` : ''}
          <span class="tiny muted tabular hoy-proy-pct">${p.progreso} %</span></div>
        <span class="hoy-bar" role="progressbar" aria-label="Avance de ${esc(p.nombre)}" aria-valuenow="${p.progreso}" aria-valuemin="0" aria-valuemax="100"><span style="width:${p.progreso}%"></span></span>
        <p class="tiny muted hoy-proy-next">${p.siguiente.length ? `${p.siguiente[0].en_curso ? 'En curso' : 'Siguiente'}: <a href="/tareas?item=${p.siguiente[0].id}">${esc(p.siguiente[0].title)}</a>` : 'Nada pendiente: ¿cerrar o pausar?'}</p></li>`).join('')}</ul>
      ${data.proyectos.length > pr.length ? `<a class="tiny" href="/proyectos">Y ${plural(data.proyectos.length - pr.length, 'más', 'más')}</a>` : ''}`
      : empty('Ningún proyecto en curso.');

    // Tu semana (lo esencial de la Revisión): lo hecho por día y el tiempo medido con el contador
    const s = data.semana, dias = Object.entries(s.por_dia);
    const max = Math.max(1, ...dias.map(([, v]) => v.hechas + v.rutinas));
    const horas = s.segundos >= 60 ? Timer.human(s.segundos) : '';
    $('hoySemana').innerHTML = `<p class="small"><b class="tabular">${s.hechas}</b> ${s.hechas === 1 ? 'completada' : 'completadas'} · <b class="tabular">${s.rutinas}</b> ${s.rutinas === 1 ? 'paso de rutina' : 'pasos de rutina'}${horas ? ` · <b class="tabular">${horas}</b> con el contador` : ''}</p>
      <div class="hoy-sem-bars" role="img" aria-label="Hecho por día: ${dias.map(([, v], i) => `${DOW[i]} ${v.hechas + v.rutinas}`).join(', ')}">
        ${dias.map(([d, v], i) => `<div class="hoy-sem-day${d === hoy() ? ' is-today' : ''}${d > hoy() ? ' is-future' : ''}" title="${esc(fechaCorta(d))}: ${plural(v.hechas, 'completada')}, ${plural(v.rutinas, 'paso de rutina', 'pasos de rutina')}${v.segundos >= 60 ? `, ${Timer.human(v.segundos)} medidos` : ''}">
          <span class="hoy-sem-bar" style="height:${Math.round((v.hechas + v.rutinas) / max * 100)}%"></span><span class="hoy-sem-dow">${DOW[i]}</span></div>`).join('')}</div>
      ${s.top.length ? `<p class="tiny muted hoy-sem-top">Más tiempo: ${s.top.map((t) => `${esc(t.titulo)} (${Timer.human(t.segundos)})`).join(' · ')}</p>` : ''}`;
  }

  /* ---------- Abajo: repaso, comida, dinero, rendimiento ---------- */
  function paintMas() {
    const c = data.comida;
    if (!c) $('hoyComida').innerHTML = empty('No se pudo leer el plan de comidas.');
    else if (!c.comidas.length) $('hoyComida').innerHTML = empty('Nada planificado para hoy.');
    else {
      const pct = (k) => Math.min(100, Math.round((c.total[k] || 0) / (c.objetivo[k] || 1) * 100));
      $('hoyComida').innerHTML = `<ul class="hoy-meals">${c.comidas.map((m) => `<li><span class="hoy-meal-name">${esc(m.nombre)}</span>
          <span class="hoy-meal-platos">${m.platos.map((p) => esc(p.nombre)).join(' · ')}</span></li>`).join('')}</ul>
        <div class="hoy-macro"><span class="tiny muted">Energía</span><span class="tabular small"><b>${Math.round(c.total.kcal || 0)}</b> / ${Math.round(c.objetivo.kcal || 0)} kcal</span>
          <span class="hoy-bar" role="progressbar" aria-label="Energía" aria-valuenow="${pct('kcal')}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct('kcal')}%"></span></span></div>`;
    }
    const m = data.dinero, eur = (n) => n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
    $('hoyDineroCard').hidden = !m || (!m.hoy && !m.mes);
    if (m) {
      $('hoyDinero').innerHTML = `<div class="hoy-money"><div><span class="tiny muted">Hoy</span><b class="tabular">${eur(m.hoy)}</b></div>
          <div><span class="tiny muted">Este mes</span><b class="tabular">${eur(m.mes)}</b></div></div>`;
    }
    const f = data.flashcards;
    $('hoyRepaso').innerHTML = f.pendientes ? `<p class="small"><b class="tabular">${f.pendientes}</b> tarjeta${f.pendientes === 1 ? '' : 's'} de ${f.notas} nota${f.notas === 1 ? '' : 's'}.</p>
      <a class="btn btn-tinted btn-sm" href="/?flashcards=1">${icon('layers', 'icon-sm')}Repasar ahora</a>` : empty('Nada que repasar hoy.');
    // Lo vacío no es una rejilla de «no hay nada»: se junta en una línea con su enlace
    const quiet = [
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
      ${alerta ? `<p class="small hoy-rend-alert"><b>${esc(alerta.titulo)}.</b> ${esc(alerta.texto)}</p>` : ''}`
      : `<p class="small muted">Aún no has registrado el día.</p>
         <a class="btn btn-tinted btn-sm" href="/rendimiento?registrar=1">${icon('pencil', 'icon-sm')}Registrar el día</a>`;
  }

  /* ---------- Cabecera y carga ---------- */
  function render() {
    const d = parse(data.date);
    const fecha = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    // En el móvil el mes va abreviado («Sábado, 28 nov»): la fecha entera no cabe junto a las acciones
    const corta = matchMedia('(max-width: 767px)').matches ? d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' }).replace(/\.$/, '') : fecha;
    $('hoyTitle').textContent = corta.charAt(0).toUpperCase() + corta.slice(1);
    if (corta === fecha) $('hoyTitle').removeAttribute('title'); else $('hoyTitle').title = fecha.charAt(0).toUpperCase() + fecha.slice(1);
    const tareas = data.tareas.filter((t) => !t.done).length, eventos = data.eventos.length, vence = data.vence.length;
    const partes = [
      tareas ? plural(tareas, 'tarea pendiente', 'tareas pendientes') : '',
      eventos ? plural(eventos, 'evento') : '',
      data.atrasadas.length ? plural(data.atrasadas.length, 'atrasada') : '',
      vence ? `${vence} ${vence === 1 ? 'cosa vence' : 'cosas vencen'} esta semana` : '',
    ].filter(Boolean);
    const sub = partes.length ? partes.join(' · ') : (data.hechas_hoy ? `Todo hecho por hoy · ${plural(data.hechas_hoy, 'hecha')}` : 'Día despejado');
    if ($('hoySub').textContent !== sub) $('hoySub').textContent = sub;  // región viva: solo se anuncia si cambia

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
    paintSide();
    paintMas();
    paintAhora();
  }

  async function load() {
    loadRend();
    try { data = await api('/api/today?contexto=todo', { quiet: true }); } catch {
      ['hoyTareas', 'hoyVence', 'hoyProyectos', 'hoySemana', 'hoyComida', 'hoyRepaso'].forEach((id) => { $(id).innerHTML = '<p class="small muted">No disponible ahora mismo.</p>'; });
      showState($('hoyAhoraMain'), loadFailed('No se pudo cargar el día', true), load);
      return;
    }
    render();
    loadSemana();
  }

  /* ---------- Acciones ---------- */
  async function marcar(b) {
    const key = b.dataset.check;
    const entry = [...semana, ...data.tareas].find((x) => x.key === key);
    const done = b.getAttribute('aria-checked') !== 'true';
    b.classList.toggle('done', done);
    b.setAttribute('aria-checked', String(done));
    try {
      if (entry?.kind === 'routine') await api(`/api/routines/${entry.item_id}/check`, { method: 'POST', body: { day: entry.day, done } });
      else await api(`/api/items/${entry ? entry.item_id : Number(key.slice(1))}`, { method: 'PATCH', body: { done } });
      if (done && entry?.kind !== 'routine') toast('Hecha', { type: 'info', duration: 1500 });
    } catch {}
    await Items.load().catch(() => {});
    load();
  }

  async function pomodoroAhora() {
    const [trabajo, descanso] = presetActual();
    const cur = Timer.current;
    if (cur) { await Timer.pomodoro({ trabajo, descanso }); return; }
    const { enCurso } = ahoraYDespues();
    if (enCurso && enCurso.kind !== 'event' && enCurso.item_id) await Timer.start({ item_id: enCurso.item_id, pomodoro: { trabajo, descanso } });
    else await Timer.pick({ pomodoro: { trabajo, descanso } });
  }

  document.querySelector('.hoy').addEventListener('click', async (e) => {
    const bk = e.target.closest('[data-backup-now]');
    if (bk) {
      bk.disabled = true;
      bk.classList.add('is-loading');
      try { await api('/api/backups/run', { method: 'POST' }); toast('Copia hecha'); window.Status?.refresh?.(); } catch { bk.disabled = false; }
      bk.classList.remove('is-loading');
      load();
      return;
    }
    const t = e.target.closest('[data-dia]');
    if (t) { dia = t.dataset.dia; verAntes = false; paintDia(); return; }
    if (e.target.closest('[data-ver-antes]')) { verAntes = true; paintDia(); return; }
    const pre = e.target.closest('[data-preset]');
    if (pre) {
      const [w, b] = pre.dataset.preset.split('+').map(Number);
      await window.Prefs?.set?.('pomodoro.preset', pre.dataset.preset);
      if (Timer.current?.pomodoro) await Timer.pomodoro({ trabajo: w, descanso: b });
      paintAhora();
      return;
    }
    const emp = e.target.closest('[data-empezar]');
    if (emp) { await Timer.start({ item_id: Number(emp.dataset.empezar) }); return; }
    const a = e.target.closest('[data-hoy]');
    if (a) {
      const act = a.dataset.hoy;
      if (act === 'pausar') await Timer.pause();
      else if (act === 'seguir') await Timer.resume();
      else if (act === 'completar') await Timer.complete();
      else if (act === 'empezar') await Timer.start({ item_id: Number(a.dataset.item) });
      else if (act === 'pomo') await pomodoroAhora();
      else if (act === 'pomo-quitar') await Timer.pomodoro({ apagar: true });
      paintAhora();
      return;
    }
    const b = e.target.closest('[data-check]');
    if (b) marcar(b);
  });

  document.addEventListener('timer:changed', () => { paintAhora(); if (data && dia) paintDia(); });
  document.addEventListener('timer:fase', paintAhora);
  document.addEventListener('atrasadas:changed', () => { if (data) load(); });
  onDataChange(/^\/api\/(items|calendar|routines|notes|capture|proyectos)|^\/comidas\/api/, load);
  // Cada minuto: «ahora», la marca de la línea y el tiempo total del contador (sin repintar si la pestaña no se ve)
  setInterval(() => {
    if (document.hidden || !data) return;
    if (iso(new Date()) !== data.date) { dia = null; load(); return; }
    paintAhora();
    if (dia === hoy()) paintDia();
  }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && data) { paintAhora(); if (dia === hoy()) paintDia(); } });
  load();
})();
