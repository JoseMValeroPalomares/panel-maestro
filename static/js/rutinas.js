/* ==========================================================================
   rutinas.js — horario de uno o siete días y edición de los bloques del día
   Semana (por defecto, `rutinas.vista` en Prefs): el calendario de la semana solo con las rutinas (calendar.js con
   hide evento/tarea, sin crear al arrastrar en vacío y con el horario de las propias rutinas); arrastrar un bloque le
   cambia la hora y pulsar un día abre su línea. Las rutinas son una guía: se siguen en el orden que se quiera y
   marcarlas es opcional (no hay «pendientes» que reclamen nada).
   Datos: GET /api/routines/day?date= (app/calendar.py). Un bloque es un paso de la rutina con su
   duración, su inicio y su fin (se cambian en la propia línea; ninguna hora depende de otra, así que puede
   haber huecos libres, y el servidor rechaza lo que se solapa) y, si hace falta, sus propios días
   («Universidad, de lunes a viernes»). Arrastrar un bloque a otro sitio le da la hora de ese sitio
   (POST /api/routines/{id}/place). Las tareas e ideas se asocian a un bloque (PATCH /api/items/{id} {routine_step}).
   Escrituras con /api/items (las mismas reglas que Tareas e Inbox).
   ========================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => escapeHtml(String(s ?? ''));
  const DOW = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const DOW_LONG = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const hhmm = (t) => `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`;
  const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}` : `${m} min`);
  const toMin = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);
  const endMin = (s) => (s.end ? toMin(s.end) : toMin(s.at));
  const MIN_GAP = 15;  // un hueco más corto no se anuncia

  const params = new URLSearchParams(location.search);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  // la semana que se ve: de lunes a domingo de la semana del día elegido
  let day = params.get('dia') ? parse(params.get('dia')) : today;
  // Semana tipo o un día: lo que pida la URL; si no, lo último que se usó (de entrada, la semana)
  let vista = params.get('vista') === 'semana' ? 'semana' : params.get('dia') || params.get('vista') === 'dia' ? 'dia' : null;
  let data = null, calHorario = null;

  /* ---------- Selector: la semana entera o un día ---------- */
  function paintDays() {
    const monday = new Date(day); monday.setDate(day.getDate() - ((day.getDay() + 6) % 7));
    $('rtVista').querySelector('[data-actual]').setAttribute('aria-pressed', String(vista === 'dia'));
    $('rtVista').querySelector('[data-semana]').setAttribute('aria-pressed', String(vista === 'semana'));
    $('rtDays').hidden = vista === 'semana';
    $('rtDays').innerHTML = DOW.map((l, i) => {
        const d = new Date(monday); d.setDate(monday.getDate() + i);
        const k = iso(d);
        return `<button type="button" data-day="${k}" aria-pressed="${vista === 'dia' && k === iso(day)}" title="${DOW_LONG[i]} ${d.getDate()}"
          class="${k === iso(today) ? 'is-today' : ''}"><span aria-hidden="true">${l}</span><span class="sr-only">${DOW_LONG[i]} ${d.getDate()}</span></button>`;
      }).join('');
  }
  function verDia(k) {
    if (vista === 'dia' && k !== iso(day)) dirNav = k > iso(day) ? 1 : -1;
    day = parse(k);
    vista = 'dia';
    window.Prefs?.set?.('rutinas.vista', 'dia');
    history.replaceState(null, '', iso(day) === iso(today) ? `${location.pathname}?vista=dia` : `?dia=${iso(day)}`);
    load();
  }
  document.querySelectorAll('[data-periodo]').forEach(btn => btn.addEventListener('click', () => {
    const salto = Number(btn.dataset.periodo);
    if (vista === 'dia') dirNav = salto || (iso(today) > iso(day) ? 1 : iso(today) < iso(day) ? -1 : 0);
    day = new Date(salto ? day : today);
    day.setDate(day.getDate() + salto * (vista === 'semana' ? 7 : 1));
    history.replaceState(null, '', `?vista=${vista}&dia=${iso(day)}`);
    load();
  }));
  $('rtVista').addEventListener('click', (e) => {
    if (e.target.closest('[data-actual]')) { verDia(iso(day)); return; }
    if (e.target.closest('[data-semana]')) {
      vista = 'semana';
      window.Prefs?.set?.('rutinas.vista', 'semana');
      history.replaceState(null, '', `?vista=semana&dia=${iso(day)}`);
      load();
      return;
    }
  });
  // R / Mayús + R: Día ↔ Semana (ui.js)
  teclaVistas(() => {
    $('rtVista').querySelector(vista === 'semana' ? '[data-actual]' : '[data-semana]').click();
    avisarVista(vista === 'semana' ? 'Semana' : 'Día');
  });
  $('rtDays').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (b) verDia(b.dataset.day);
  });

  /* El calendario es el mismo en Día y Semana. La columna de edición por pasos se
     mantiene en Día para cambiar la repetición, las clases y las tareas vinculadas. */
  function horario(entries) {
    const conHora = entries.filter(e => !e.all_day);
    if (!conHora.length) return { start: 7, end: 22 };
    const inicio = Math.min(...conHora.map(e => toMin(e.start.slice(11, 16))));
    const fin = Math.max(...conHora.map(e => e.end.slice(0, 10) !== e.day ? 1440 : toMin(e.end.slice(11, 16))));
    return { start: Math.max(0, Math.floor((inicio - 30) / 60)), end: Math.min(24, Math.ceil((fin + 30) / 60)) };
  }

  function pintarHorario(cal) {
    if (!cal.el.isConnected) return;
    const semana = cal.view === 'week';
    const entradas = cal.entries;
    const cuenta = lista => ({ total: lista.length, done: lista.filter(e => e.done).length });
    progreso(cal.title(), entradas.length ? cuenta(entradas) : null,
      cal.view + iso(cal.range()[0]));
    $('rtHorario').hidden = !entradas.length;
    const rejilla = cal.el.querySelector('.cal-grid');
    const hoy = rejilla.querySelector('.cal-dayhead.is-today');
    if (semana && hoy && cal.el.dataset.inicio !== iso(cal.range()[0])) {
      cal.el.scrollLeft = hoy.offsetLeft - (cal.el.clientWidth - hoy.offsetWidth) / 2;
    }
    cal.el.dataset.inicio = semana ? iso(cal.range()[0]) : '';
    if (semana) {
      $('rtPage').hidden = !!entradas.length;
      $('rtPage').innerHTML = entradas.length ? '' : `<section class="panel rp-empty">${emptyState({ iconName: 'calendar-range', title: 'Tu semana tipo, de un vistazo',
        text: 'Crea una rutina por día o una que se repita para verla en el horario.', compact: true })}
        <div class="rp-empty-actions"><button type="button" class="btn btn-primary" data-act="templates">${icon('layout-template', 'icon-sm')}Empezar con «Mi día»</button>
        <button type="button" class="btn" data-act="new">${icon('plus', 'icon-sm')}Crear una vacía</button></div></section>`;
    }
    cal.el.querySelectorAll('.cal-dayhead').forEach(b => {
      const fecha = b.dataset.goto;
      const lista = entradas.filter(e => e.day === fecha);
      const { total, done } = cuenta(lista);
      b.querySelector('.cal-dow').textContent = DOW_LONG[(parse(fecha).getDay() + 6) % 7];
      const resumen = total ? `${done}/${total} · ${Math.round(done / total * 100)} %` : 'Sin rutinas';
      b.insertAdjacentHTML('beforeend', `<span class="rt-recuento tiny tabular">${resumen}</span>`);
      const col = cal.el.querySelector(`.cal-col[data-day="${fecha}"]`);
      let fin = null;
      for (const e of lista.filter(x => !x.all_day).sort((a, b) => a.start.localeCompare(b.start))) {
        const inicio = toMin(e.start.slice(11, 16));
        const hasta = e.end.slice(0, 10) === fecha ? toMin(e.end.slice(11, 16)) : 1440;
        const bloque = col.querySelector(`.cal-ev[data-key="${CSS.escape(e.key)}"]`);
        if (bloque) {
          const hora = bloque.querySelector('.cal-time');
          const duracion = semana ? `${hasta - inicio}′` : fmtMin(hasta - inicio);
          hora.textContent = e.start.slice(11, 16) + ' · ' + duracion;
          bloque.title = cal.describe(e) + ' · ' + fmtMin(hasta - inicio);
        }
        if (fin !== null && inicio - fin >= MIN_GAP && cal.y(inicio) - cal.y(fin) >= 18) {
          col.insertAdjacentHTML('beforeend', `<span class="rt-libre tiny muted" style="top:${cal.y((inicio + fin) / 2)}px">Libre ${fmtMin(inicio - fin)}</span>`);
        }
        fin = Math.max(fin || 0, hasta);
      }
    });
  }

  function cargarHorario() {
    const view = vista === 'semana' ? 'week' : 'day';
    if (!calHorario) {
      calHorario = Calendar.mount($('rtHorario'), {
        view, date: iso(day), hide: ['event', 'task'], contexto: 'todo', noCreate: true,
        routinesBg: false, checks: true, pila: true, hours: horario, swipe: false, onChange: pintarHorario, onGoto: verDia,
      });
    } else {
      calHorario.view = view;
      if (iso(calHorario.date) !== iso(day)) calHorario.keepScroll = null;
      calHorario.date = new Date(day);
      calHorario.load();
    }
  }

  // Día: el resumen de la izquierda (rtMapa) y las tarjetas salen de los mismos datos y se pintan a la vez, con una
  // sola transición hacia el lado al que se va. Semana: el calendario de las rutinas.
  let dirNav = 0;
  async function load() {
    if (!vista) {
      await Prefs.ready;
      vista ||= Prefs.get('rutinas.vista', 'semana') || 'semana';
    }
    paintDays();
    document.body.classList.toggle('rt-is-semana', vista === 'semana');
    $('rtPage').hidden = vista === 'semana';
    $('rtHorario').hidden = vista !== 'semana';
    $('rtMapa').hidden = vista !== 'dia';
    if (vista === 'semana') { data = null; cargarHorario(); return; }
    await cargarDetalle();
  }

  let peticionDia = 0;
  async function cargarDetalle() {
    const peticion = ++peticionDia;
    try {
      const detalle = await api(`/api/routines/day?date=${iso(day)}`, { quiet: true });
      if (vista !== 'dia' || peticion !== peticionDia) return;
      data = detalle;
      render();
    } catch {
      if (vista === 'dia' && peticion === peticionDia) showState($('rtPage'), loadFailed('No se pudieron cargar las rutinas', true), load);
    }
  }
  document.addEventListener('calendar:refresh', () => { if (vista === 'dia') cargarDetalle(); });

  /* Anillo del día junto a la fecha: al marcar un bloque avanza contando el porcentaje (sin pasarse y volver); al
     completar el día se dibuja un ✓ y pasa a verde. Al cambiar de día se pone en su sitio sin animar. */
  let progFecha = null;
  function progreso(texto, cuenta, fecha) {
    const sub = $('rtSub');
    if (!sub.querySelector('.mv-ring')) {
      sub.innerHTML = `${Mov.ringHTML('rt-prog')}<span class="rt-prog-pct tabular" aria-hidden="true"></span><span class="rt-sub-n tabular"></span><span class="rt-sub-text"></span>`;
    }
    const ring = sub.querySelector('.mv-ring'), pct = sub.querySelector('.rt-prog-pct');
    const largo = cuenta ? `${texto} · ${cuenta.done} de ${plural(cuenta.total, 'bloque hecho', 'bloques hechos')}` : texto;
    // La cuenta va entera; la fecha detrás, que es lo que se corta si falta sitio
    sub.querySelector('.rt-sub-n').textContent = cuenta ? `${cuenta.done} de ${cuenta.total} hechos` : '';
    sub.querySelector('.rt-sub-text').textContent = cuenta ? `· ${texto}` : texto;
    sub.title = largo;  // en la cabecera el texto va corto; entero, al pasar por encima
    ring.hidden = pct.hidden = !cuenta;
    const otroDia = progFecha !== fecha;
    progFecha = fecha;
    if (!cuenta) { ring._ringV = null; return; }
    // Al cambiar de día se pone en su sitio sin animar; el mismo día, el arco avanza con muelle y el % cuenta con él
    Mov.ring(ring, cuenta.done / cuenta.total, { jump: otroDia, onUpdate: (v) => { pct.textContent = `${Math.round(v * 100)} %`; } });
  }

  function render() {
    const isToday = data.date === data.today;
    const past = data.date < data.today;
    const nowMin = toMin(data.now);
    // un bloque = un paso, o la rutina entera si no tiene pasos (como en el calendario de la semana)
    const pasosDia = data.rutinas.flatMap((r) => (r.steps.length ? r.steps : [r]));
    progreso(parse(data.date).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '').replaceAll('.', ''),
      pasosDia.length ? { total: pasosDia.length, done: pasosDia.filter((x) => x.done).length } : null, 'day' + data.date);
    pintarMapa(isToday, nowMin);
    const dir = dirNav;
    dirNav = 0;
    if (dir && window.Mov && !Mov.reduce()) {
      ['rtMapa', 'rtPage'].forEach((id, i) => $(id).animate([{ opacity: 0, transform: `translateX(${dir * 18}px)` }, { opacity: 1, transform: 'none' }],
        { duration: 240, delay: i * 30, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }));
    }
    if (!data.rutinas.length && !data.otras.length) {
      $('rtPage').innerHTML = `<section class="panel rp-empty">${emptyState({ iconName: 'repeat', title: 'Organiza tu día en bloques',
        text: 'Una rutina es lo que haces siempre: levantarte, desayunar, la universidad… Pon cada bloque a la hora que quieras, deja huecos libres entre ellos y haz que toque solo algunos días.', compact: true })}
        <div class="rp-empty-actions"><button type="button" class="btn btn-primary" data-act="templates">${icon('layout-template', 'icon-sm')}Empezar con «Mi día»</button>
        <button type="button" class="btn" data-act="new">${icon('plus', 'icon-sm')}Crear una vacía</button></div></section>`;
      return;
    }

    // Cada clase va en la primera rutina cuyo horario la contiene; las demás, en su propia tarjeta
    const owner = new Map();
    (data.clases || []).forEach((c) => {
      const r = data.rutinas.find((x) => {
        const t = x.steps.filter((s) => s.at);
        return t.length && t[0].at <= c.at && c.at < (t[t.length - 1].end || t[t.length - 1].at);
      });
      if (r) owner.set(c, r.id);
    });
    const card = (r) => {
      const first = r.steps.find((s) => s.at), last = [...r.steps].reverse().find((s) => s.at);
      const range = first ? `${first.at}${last && (last.end || last.at) !== first.at ? `–${last.end || last.at}` : ''}` : (r.due_time || '');
      const hecho = r.steps.filter((s) => s.done).length;
      const current = isToday ? r.steps.findIndex((s) => !s.done && s.at && toMin(s.at) <= nowMin && nowMin < (s.end ? toMin(s.end) : toMin(s.at) + 1)) : -1;
      const next = isToday ? r.steps.findIndex((s) => !s.done) : -1;
      // Las clases (eventos del calendario) que caen dentro de esta rutina van en su sitio, como bloques fijos
      const mine = (data.clases || []).filter((c) => owner.get(c) === r.id);
      const seq = [...r.steps.map((s, i) => ({ s, i })), ...mine.map((c) => ({ c }))]
        .sort((a, b) => ((a.s || a.c).at || '99:99').localeCompare((b.s || b.c).at || '99:99'));
      const line = seq.flatMap((x, k) => {
        const prev = k ? (seq[k - 1].s || seq[k - 1].c) : null;
        return [gapHTML(r, prev, x.s || x.c), x.c ? classHTML(x.c) : step(r, x.s, x.i === current, x.i === next && current < 0, past || isToday)];
      }).join('');
      return `<section class="panel rp-card${r.done ? ' is-done' : ''}" data-rid="${r.id}" aria-labelledby="rp-h-${r.id}">
        <header class="rp-head">
          <div class="rp-head-main">
            <h2 id="rp-h-${r.id}" class="rp-title"><span data-inline data-act="rename" tabindex="0" role="button" title="Cambiar el nombre" aria-label="${esc(r.title)}: cambiar el nombre">${esc(r.title)}</span></h2>
            <p class="rp-meta tiny muted">${range ? `<span class="tabular">${range}</span> · ` : ''}<span data-inline data-act="when" tabindex="0" role="button" title="Cambiar los días y la hora (p. ej. «L X V 18:00»)" aria-label="${esc(r.repeat_text)}: cambiar los días y la hora">${esc(r.repeat_text)}</span>${r.steps.length ? ` · ${hecho} de ${r.steps.length}` : ''}${r.streak?.actual ? ` · <span class="rp-streak">${icon('flame', 'icon-sm')}${r.streak.actual}</span>` : ''}</p>
          </div>
          ${isToday && r.steps.length && !r.done ? `<button type="button" class="btn btn-tinted btn-sm" data-act="run">${icon('play', 'icon-sm')}Empezar</button>` : ''}
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="routine-menu" aria-label="Acciones de «${esc(r.title)}»" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>
        </header>
        ${r.steps.length ? `<ol class="rp-line">${line}</ol>`
          : '<p class="small muted rp-none">Este día no tiene bloques. Añade el primero aquí abajo.</p>'}
        ${r.tasks.length ? `<div class="rp-loose"><span class="tiny muted">Asociadas a la rutina</span>${tasksHTML(r.tasks)}</div>` : ''}
        <form class="rp-add" data-add="${r.id}">
          <label class="sr-only" for="rp-add-${r.id}">Nuevo bloque de «${esc(r.title)}»</label>
          <input id="rp-add-${r.id}" class="input input-sm" maxlength="300" placeholder="Nuevo bloque: «ducha 10m», «18:30 cenar 30m»; pega una lista para varios" autocomplete="off">
          <label class="sr-only" for="rp-add-at-${r.id}">Hora del bloque nuevo</label>
          <input id="rp-add-at-${r.id}" class="input input-sm rp-add-at tabular" type="text" inputmode="numeric" maxlength="5" autocomplete="off" name="at" placeholder="Inicio" data-campo-hora data-campo-clase="input rp-add-at" data-vacio="Inicio">
          <label class="sr-only" for="rp-add-end-${r.id}">Hora de fin del bloque nuevo</label>
          <input id="rp-add-end-${r.id}" class="input input-sm rp-add-at tabular" type="text" inputmode="numeric" maxlength="5" autocomplete="off" name="end" placeholder="Fin" data-campo-hora data-campo-clase="input rp-add-at" data-vacio="Fin">
          <button type="submit" class="btn btn-ghost btn-sm">${icon('plus', 'icon-sm')}Añadir</button>
        </form>
        ${r.otros_dias.length ? `<p class="rp-other tiny muted">Otros días: ${r.otros_dias.map((s) => `<button type="button" class="link-btn" data-step="${s.id}" data-act="edit-step">${esc(s.title)}</button> (${esc((s.days_text || '').toLowerCase())})`).join(' · ')}</p>` : ''}
      </section>`;
    };
    const act = document.activeElement;  // el botón de la hora (campos.js) va justo detrás de su campo
    const active = act?.closest?.('.rp-time-input') || (act?.classList?.contains('rp-hora-btn') ? act.previousElementSibling : null);
    const focused = active && `[data-step="${active.closest('[data-step]').dataset.step}"] [data-time="${active.dataset.time}"]`;
    const otras = data.otras.length ? `<p class="small muted rp-others">No tocan este día: ${data.otras.map((o) => `<b>${esc(o.title)}</b> (${esc(o.repeat_text.toLowerCase())})`).join(' · ')}</p>` : '';
    const sueltas = (data.clases || []).filter((c) => !owner.has(c));
    const clasesCard = sueltas.length ? `<section class="panel rp-card rp-classes" aria-labelledby="rp-h-clases"><header class="rp-head"><div class="rp-head-main">
        <h2 id="rp-h-clases" class="rp-title">Clases</h2><p class="rp-meta tiny muted">Del calendario · se cambian en <a href="/universidad">Universidad → Horario</a></p></div></header>
        <ol class="rp-line">${sueltas.map(classHTML).join('')}</ol></section>` : '';
    // Hay rutinas, pero ninguna toca este día: lo dice como estado vacío (antes quedaba solo la línea de «No tocan»)
    const vacio = !data.rutinas.length && !sueltas.length ? `<section class="panel rp-empty">${emptyState({ iconName: 'repeat',
      title: isToday ? 'Hoy no toca ninguna rutina' : 'Este día no toca ninguna rutina', text: 'Elige otro día arriba o crea una rutina para este.', compact: true })}
      <div class="rp-empty-actions"><button type="button" class="btn" data-act="new">${icon('plus', 'icon-sm')}Nueva rutina</button></div></section>` : '';
    $('rtPage').innerHTML = vacio + clasesCard + data.rutinas.map(card).join('') + otras;
    if (focused) {  // poner varias horas seguidas con Tab; lo que se esté escribiendo no se pierde al repintar
      const nuevo = $('rtPage').querySelector(focused);
      if (nuevo) { if (active.value !== active.defaultValue) nuevo.value = active.value; nuevo.focus(); }
    }
    liveRail();
    // Arrastrar (o Alt + flechas): el bloque toma la hora del sitio donde cae
    $('rtPage').querySelectorAll('[data-rid] .rp-line').forEach((ol) => {  // las clases no se arrastran
      const rid = Number(ol.closest('[data-rid]').dataset.rid);
      Sortable.create(ol, {
        group: `rp-${rid}`, items: '.rp-step', handle: '[data-drag-handle]', label: `los bloques de «${data.rutinas.find((x) => x.id === rid)?.title || ''}»`,
        id: (el) => el.dataset.step, data: { rid },
        onDrop: (ctx) => place(stepOf(Number(ctx.id)), ctx.beforeId ? Number(ctx.beforeId) : null),
      });
    });
  }

  /* ---------- Día: resumen de la izquierda («Tu día») ----------
     Una fila por rutina (y por clase suelta) en orden de reloj, con su franja, cuántos bloques lleva hechos y una barra
     de progreso; entre medias, los huecos libres y la marca de «ahora». Pulsar una fila lleva a su tarjeta. Sustituye a la
     rejilla de horas, donde una rutina de minutos quedaba diminuta en una esquina de un día entero. */
  function pintarMapa(isToday, nowMin) {
    const filas = [];
    data.rutinas.forEach((r) => {
      const t = r.steps.filter((x) => x.at);
      const a = t.length ? toMin(t[0].at) : toMin(r.due_time);
      const b = t.length ? Math.max(...t.map((x) => endMin(x) || toMin(x.at) + 1)) : a;
      const bloques = r.steps.length ? r.steps : [r];
      filas.push({ r, a, b: Math.max(b ?? 0, a !== null && r.duration_min ? a + r.duration_min : 0) || b, hechos: bloques.filter((x) => x.done).length, total: bloques.length });
    });
    (data.clases || []).forEach((c) => {
      if (filas.some((f) => f.r && f.a !== null && f.a <= toMin(c.at) && toMin(c.at) < f.b)) return;  // va dentro de su rutina
      filas.push({ c, a: toMin(c.at), b: c.end ? toMin(c.end) : toMin(c.at) + 60 });
    });
    filas.sort((x, y) => (x.a ?? 1e4) - (y.a ?? 1e4));
    const hechos = filas.reduce((t, f) => t + (f.hechos || 0), 0), total = filas.reduce((t, f) => t + (f.total || 0), 0);
    let html = '', prevFin = null, marcada = !isToday;
    const ahora = () => `<li class="rt-mapa-ahora" aria-label="Ahora, ${hhmm(nowMin)}"><span class="tabular">${hhmm(nowMin)}</span></li>`;
    filas.forEach((f) => {
      if (f.a !== null && prevFin !== null && f.a - prevFin >= MIN_GAP) {
        if (!marcada && nowMin < f.a) { html += ahora(); marcada = true; }
        html += `<li class="rt-mapa-libre tiny muted">Libre ${fmtMin(f.a - prevFin)}</li>`;
      }
      if (!marcada && f.a !== null && nowMin < f.a) { html += ahora(); marcada = true; }
      const rango = f.a === null ? 'Sin hora' : `${hhmm(f.a)}${f.b > f.a ? `–${hhmm(f.b)}` : ''}`;
      if (f.c) {
        html += `<li><a class="rt-mapa-fila is-clase" href="/universidad?asignatura=${f.c.asignatura_id || ''}" style="--c:${f.c.color && window.Ctx ? Ctx.color(f.c.color) : 'var(--tile-universidad)'}">
          <span class="rt-mapa-hora tabular">${rango}</span><span class="rt-mapa-titulo">${esc(f.c.title)}</span><span class="rt-mapa-meta tiny muted">Clase${f.c.location ? ` · ${esc(f.c.location)}` : ''}</span></a></li>`;
      } else {
        const curso = isToday && f.a !== null && f.a <= nowMin && nowMin < f.b;
        const pct = f.total ? Math.round(f.hechos / f.total * 100) : 0;
        html += `<li><button type="button" class="rt-mapa-fila${f.r.done ? ' is-done' : ''}${curso ? ' is-now' : ''}" data-mapa="${f.r.id}" aria-label="${esc(f.r.title)}, ${rango}, ${f.hechos} de ${f.total} hechos">
          <span class="rt-mapa-hora tabular">${rango}</span><span class="rt-mapa-titulo">${esc(f.r.title)}${curso ? ' <span class="tag rt-mapa-tag">Ahora</span>' : ''}</span>
          <span class="rt-mapa-meta tiny muted tabular">${f.hechos}/${f.total}${f.a !== null && f.b > f.a ? ` · ${fmtMin(f.b - f.a)}` : ''}</span>
          <span class="rt-mapa-barra" aria-hidden="true"><i style="width:${pct}%"></i></span></button></li>`;
      }
      if (f.a !== null) prevFin = Math.max(prevFin ?? 0, f.b);
    });
    if (!marcada && filas.length) html += ahora();
    $('rtMapa').innerHTML = `<div class="rt-mapa-cab"><h2 class="rt-mapa-h">Tu día</h2><span class="tiny muted tabular">${total ? `${hechos} de ${total}` : ''}</span></div>
      ${filas.length ? `<ol class="rt-mapa-lista">${html}</ol>` : '<p class="small muted rt-mapa-nada">Nada este día.</p>'}
      <button type="button" class="rt-mapa-nueva" data-act="new">${icon('plus', 'icon-sm')}Nueva rutina</button>`;
  }
  $('rtMapa').addEventListener('click', (e) => {
    const f = e.target.closest('[data-mapa]');
    if (f) {
      const card = $('rtPage').querySelector(`[data-rid="${f.dataset.mapa}"]`);
      if (!card) return;
      card.scrollIntoView({ behavior: window.Mov && !Mov.reduce() ? 'smooth' : 'auto', block: 'start' });
      card.classList.remove('is-senalada'); void card.offsetWidth; card.classList.add('is-senalada');
      return;
    }
    if (e.target.closest('[data-act="new"]')) nuevaRutina();
  });

  /* R-2 · Línea del día viva (como la de «ahora» del calendario, C-4): hoy, la vía de cada bloque se colorea hasta la hora
     actual y el bloque en curso se rellena de izquierda a derecha según lo que lleva; avanza cada minuto, parado con la
     pestaña oculta. Otro día, nada. */
  function liveRail() {
    clearInterval(liveRail.t);
    if (data.date !== data.today) return;
    const pinta = () => {
      if (document.hidden) return;
      const n = new Date(), now = n.getHours() * 60 + n.getMinutes();
      $('rtPage').querySelectorAll('[data-rid] .rp-step[data-step]').forEach((li) => {
        const st = stepOf(Number(li.dataset.step));
        if (!st?.at) return;
        const a = toMin(st.at), b = Math.max(endMin(st), a + 1);
        li.style.setProperty('--rail', `${now <= a ? 0 : now >= b ? 100 : Math.round(((now - a) / (b - a)) * 100)}%`);
        li.classList.toggle('is-live', now >= a && now < b && !st.done && !st.skipped);
      });
    };
    pinta();
    liveRail.t = setInterval(pinta, 60000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && data) liveRail(); });

  // El hueco entre dos bloques seguidos; no se anuncia si lo ocupa un bloque de otra rutina
  function gapHTML(r, prev, s) {
    if (!prev?.at || !s.at) return '';
    const from = endMin(prev), to = toMin(s.at);
    if (to - from < MIN_GAP) return '';
    const taken = data.rutinas.some((o) => o.id !== r.id && o.steps.some((x) => x.at && toMin(x.at) < to && endMin(x) > from))
      || (data.clases || []).some((c) => c !== s && c !== prev && toMin(c.at) < to && endMin(c) > from);
    return taken ? '' : `<li class="rp-gap"><span class="rp-rail" aria-hidden="true"></span><span class="tiny muted">Libre ${fmtMin(to - from)}</span></li>`;
  }

  // Una clase: bloque fijo (viene del calendario); se edita en Universidad → Horario
  function classHTML(c) {
    return `<li class="rp-class" style="--subj:${c.color && window.Ctx ? Ctx.color(c.color) : 'var(--tile-universidad)'}">
      <span class="rp-time"><span class="tabular rp-fixed-time">${esc(c.at)}</span>${c.end ? `<span class="tabular rp-fixed-time">${esc(c.end)}</span>` : ''}</span>
      <span class="rp-rail" aria-hidden="true"><span class="rp-dot">${icon('school', 'icon-sm')}</span></span>
      <div class="rp-body"><div class="rp-row">
        <a class="rp-step-title" href="/universidad?asignatura=${c.asignatura_id || ''}" title="Clase (calendario)">${esc(c.title)}</a>
        ${c.location ? `<span class="tiny muted">${icon('map-pin', 'icon-sm')}${esc(c.location)}</span>` : ''}
        <span class="grow"></span><span class="tag">Clase</span>
        <span class="tiny muted tabular rp-dur">${c.end ? fmtMin(toMin(c.end) - toMin(c.at)) : ''}</span></div></div></li>`;
  }

  function step(r, s, isNow, isNext, canCheck) {
    return `<li class="rp-step${s.done ? ' is-done' : ''}${s.skipped ? ' is-skipped' : ''}${isNow ? ' is-now' : ''}${isNext ? ' is-next' : ''}" data-step="${s.id}">
      <span class="rp-time">${timeInput(s, 'start')}${s.at ? timeInput(s, 'end') : ''}</span>
      <span class="rp-rail" aria-hidden="true"><span class="rp-dot">${s.skipped ? icon('skip-forward', 'icon-sm') : s.done ? icon('check', 'icon-sm') : ''}</span></span>
      <div class="rp-body">
        <div class="rp-row">
          <button type="button" class="rp-grip" data-drag-handle aria-label="Mover «${esc(s.title)}» (Alt + flechas)" title="Arrastra para colocarlo: toma la hora de ese sitio">${icon('grip-vertical', 'icon-sm')}</button>
          ${canCheck ? `<button type="button" class="card-check small-check is-routine${s.done ? ' done' : ''}" data-act="check" role="checkbox" aria-checked="${s.done}" aria-label="${s.done ? 'Desmarcar' : 'Hecho'}: ${esc(s.title)}">${icon('check', 'icon-sm')}</button>` : ''}
          <button type="button" class="rp-step-title" data-act="rename-step" title="Cambiar el nombre (el resto, en ⋯ → Editar el bloque)">${esc(s.title)}</button>
          ${s.clash ? `<span class="tag rp-clash" title="Se solapa con «${esc(s.clash)}»">Se solapa</span>` : ''}
          ${s.skipped ? '<span class="tag">Saltado</span>' : isNow ? '<span class="tag rp-now">Ahora</span>' : isNext ? '<span class="tag">Siguiente</span>' : ''}
          <span class="grow"></span>
          <span class="tiny muted tabular rp-dur">${s.duration_min ? fmtMin(s.duration_min) : ''}${s.days_text ? ` · ${esc(s.days_text.toLowerCase())}` : ''}</span>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="step-menu" aria-label="Acciones del bloque «${esc(s.title)}»" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>
        </div>
        ${s.tasks.length ? tasksHTML(s.tasks) : ''}
      </div></li>`;
  }

  const timeInput = (s, field) => {
    const start = field === 'start';
    return `<input type="text" name="${start ? 'hora' : 'fin'}" inputmode="numeric" maxlength="5" autocomplete="off" class="rp-time-input tabular" data-time="${field}"
      data-campo-hora data-campo-clase="rp-hora-btn" data-campo-sin-icono data-vacio="${start ? 'Hora' : 'Fin'}"
      value="${esc((start ? s.at : s.end) || '')}" placeholder="${start ? 'Hora' : 'Fin'}" aria-label="${start ? 'Hora' : 'Hora de fin'} de «${esc(s.title)}»"
      title="${start ? (s.at ? 'Cambiar la hora' : 'Sin hora: ponle una') : '¿A qué hora acaba?'}">`;
  };

  function tasksHTML(list) {
    return `<ul class="rp-tasks">${list.map((t) => `<li class="rp-task${t.done ? ' is-done' : ''}" data-task="${t.id}">
      <button type="button" class="card-check small-check${t.done ? ' done' : ''}" data-act="task-done" role="checkbox" aria-checked="${t.done}" aria-label="${t.done ? 'Volver a pendiente' : 'Marcar como hecha'}: ${esc(t.text)}">${icon('check', 'icon-sm')}</button>
      <a class="rp-task-text" href="/tareas?item=${t.id}">${t.type === 'idea' ? icon('lightbulb', 'icon-sm') : ''}${esc(t.text)}</a>
      ${t.due_date ? `<span class="tiny muted tabular">${parse(t.due_date).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</span>` : ''}
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-act="unlink" aria-label="Quitar «${esc(t.text)}» de este bloque" title="Quitar del bloque">${icon('x', 'icon-sm')}</button></li>`).join('')}</ul>`;
  }

  /* ---------- Acciones ---------- */
  const routineOf = (el) => data.rutinas.find((r) => r.id === Number(el.closest('[data-rid]')?.dataset.rid));
  const stepOf = (id) => data.rutinas.flatMap((r) => [...r.steps, ...r.otros_dias].map((s) => ({ ...s, rid: r.id }))).find((s) => s.id === id);
  const patch = (id, body) => api(`/api/items/${id}`, { method: 'PATCH', body });

  $('rtPage').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const r = routineOf(el);
    const sid = Number(el.closest('[data-step]')?.dataset.step);
    const tid = Number(el.closest('[data-task]')?.dataset.task);
    if (act === 'templates') { Routines.openTemplates({ key: 'b:dia' }); return; }
    if (act === 'new') { newRoutine(); return; }
    if (act === 'run') { await Items.ready(); Routines.run(r.id); return; }
    if (act === 'routine-menu') { routineMenu(r, el); return; }
    if (act === 'check') {
      const s = stepOf(sid);
      el.classList.toggle('done', !s.done);
      try {
        if (s.skipped) await api(`/api/routines/${sid}/skip`, { method: 'POST', body: { day: data.date, skip: false } });
        else await patch(sid, { done: !s.done, day: data.date });
      } catch {}
      load();
      return;
    }
    if (act === 'edit-step') { editStep(stepOf(sid)); return; }
    if (act === 'rename-step') { renameStep(stepOf(sid), el); return; }
    if (act === 'rename') { renameRoutine(r, el); return; }
    if (act === 'when') { editWhen(r, el); return; }
    if (act === 'step-menu') { stepMenu(stepOf(sid), el); return; }
    if (act === 'task-done') {
      const t = [...(r?.tasks || []), ...(r?.steps || []).flatMap((s) => s.tasks)].find((x) => x.id === tid);
      try { await patch(tid, { done: !t.done }); } catch {}
      load();
      return;
    }
    if (act === 'unlink') { try { await patch(tid, { routine_step: 0 }); } catch {} load(); }
  });

  // Minutos de un inicio a un fin; un fin anterior al inicio es del día siguiente
  const minutesTo = (start, end) => (toMin(end) - toMin(start) + 1440) % 1440;

  // Se guarda al salir del campo o con Intro. Inicio vacío: sin hora; fin vacío: sin duración. Cambiar el inicio conserva
  // la duración (el fin se mueve con él); cambiar el fin cambia la duración
  async function setTime(input) {
    const s = stepOf(Number(input.closest('[data-step]')?.dataset.step));
    if (!s) return;
    const start = input.dataset.time === 'start';
    const had = (start ? s.due_time : s.end) || '', at = parseTime(input.value);
    if (at === null) toast('Escribe la hora como 17:30', { type: 'info' });
    input.value = at ?? had;
    if (at === null || at === had) return;
    if (!start && at === s.due_time) { toast('El fin tiene que ser después del inicio', { type: 'info' }); input.value = had; return; }
    try { await patch(s.id, start ? { due_time: at } : { duration_min: at ? minutesTo(s.due_time, at) : 0 }); } catch { input.value = had; return; }
    load();
  }
  $('rtPage').addEventListener('focusout', (e) => { if (e.target.matches('.rp-time-input')) setTime(e.target); });
  $('rtPage').addEventListener('change', (e) => { if (e.target.matches('.rp-time-input')) setTime(e.target); });  // elegida en el reloj o arrastrando
  $('rtPage').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.rp-time-input')) { e.preventDefault(); e.target.blur(); }
  });

  // Nuevo bloque: con Inicio/Fin escritos, como siempre; si no, la línea entiende «18:30 cenar 30m» (POST …/pasos)
  async function addSteps(rid, text, input) {
    input.disabled = true;
    let res;
    try { res = await api(`/api/routines/${rid}/pasos`, { method: 'POST', body: { pasos: text } }); } catch { input.disabled = false; return false; }
    input.disabled = false;
    if (res.sin_hora?.length) toast(`Sin hora (chocaba con otro bloque): ${res.sin_hora.join(', ')}`, { type: 'info' });
    else if (res.ids.length > 1) toast(`${res.ids.length} bloques añadidos`);
    return true;
  }
  $('rtPage').addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-add]');
    if (!f) return;
    e.preventDefault();
    const input = f.querySelector('input');
    const text = input.value.trim();
    if (!text) return;
    if (!f.at.value.trim() && !f.end.value.trim()) {
      if (await addSteps(f.dataset.add, text, input)) { input.value = ''; await load(); document.getElementById(`rp-add-${f.dataset.add}`)?.focus(); }
      return;
    }
    const at = parseTime(f.at.value), end = parseTime(f.end.value);
    if (at === null || end === null) { toast('Escribe la hora como 17:30', { type: 'info' }); (at === null ? f.at : f.end).focus(); return; }
    if (end && !at) { toast('Pon también a qué hora empieza', { type: 'info' }); f.at.focus(); return; }
    if (end && end === at) { toast('El fin tiene que ser después del inicio', { type: 'info' }); f.end.focus(); return; }
    input.disabled = true;
    const times = { ...(at ? { due_time: at } : {}), ...(end ? { duration_min: minutesTo(at, end) } : {}) };
    try { await api('/api/items', { method: 'POST', body: { text, parent_id: Number(f.dataset.add), ...times } }); } catch { input.disabled = false; return; }
    await load();
    document.getElementById(`rp-add-${f.dataset.add}`)?.focus();
  });
  // Pegar una lista (varias líneas) en «Nuevo bloque» crea un bloque por línea
  $('rtPage').addEventListener('paste', async (e) => {
    const input = e.target.closest?.('[data-add] input:not([name])');
    const text = e.clipboardData?.getData('text') || '';
    if (!input || !/\n\s*\S/.test(text.trim())) return;
    e.preventDefault();
    const rid = input.closest('[data-add]').dataset.add;
    if (await addSteps(rid, text, input)) { await load(); document.getElementById(`rp-add-${rid}`)?.focus(); }
  });

  /* ---------- Un campo en el sitio: nombre de la rutina, nombre del bloque, días y hora ---------- */
  function renameRoutine(r, el) {
    Rapido.inline(el, { value: r.title, label: `Nombre de «${r.title}»`, onSave: async (v) => { await patch(r.id, { text: v }); load(); } });
  }
  function renameStep(s, el) {
    Rapido.inline(el, { value: s.title, label: `Nombre del bloque «${s.title}»`, onSave: async (v) => { await patch(s.id, { text: v }); load(); } });
  }
  // «L X V 18:00»: lo que se escribe en la línea rápida, para cambiar los días y la hora sin abrir el diálogo
  const LETTERS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  function whenText(r) {
    const rule = r.repeat || { freq: 'daily' };
    const days = rule.freq === 'weekly' ? rule.days.map((d) => LETTERS[d]).join(' ') : rule.freq === 'interval' ? `cada ${rule.every} días` : 'cada día';
    return `${days}${r.due_time ? ` ${r.due_time}` : ''}`;
  }
  function editWhen(r, el) {
    Rapido.inline(el, {
      value: whenText(r), label: `Días y hora de «${r.title}» (p. ej. L X V 18:00)`, width: '13em',
      onSave: async (v) => {
        const { preview: p } = await api('/api/routines/rapida', { method: 'POST', body: { text: `x ${v}`, dry_run: true } });
        if (p.title !== 'X') { toast(`No entiendo «${p.title.slice(2) || v}»: escribe los días y la hora, p. ej. «L X V 18:00»`, { type: 'info' }); throw new Error('no'); }
        await patch(r.id, { repeat: p.repeat, due_time: p.due_time || '' });
        load();
      },
    });
  }
  $('rtPage').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-inline]')) { e.preventDefault(); e.target.click(); }
  });

  function routineMenu(r, anchor) {
    openMenu(anchor, [
      { label: 'Editar la rutina…', icon: 'pencil', onClick: () => editRoutine(r) },
      { label: 'Añadir un bloque', icon: 'plus', onClick: () => document.getElementById(`rp-add-${r.id}`)?.focus() },
      { label: 'Guardar como plantilla…', icon: 'layout-template', onClick: async () => { await Items.ready(); Routines.saveTemplate(r.id); } },
      { label: 'Ver en Tareas', icon: 'list-todo', onClick: () => { location.href = `/tareas?item=${r.id}`; } },
      { separator: true },
      { label: 'Eliminar la rutina', icon: 'trash-2', danger: true, onClick: () => removeItem(r.id, `«${r.title}» y sus bloques`) },
    ]);
  }

  function stepMenu(s, anchor) {
    const r = data.rutinas.find((x) => x.id === s.rid);
    // Empezar este paso: el paso a paso de la rutina desde aquí, con su contador (solo hoy y si no está hecho ni saltado)
    const empezable = data.date === data.today && !s.done && !s.skipped && s.on !== false;
    openMenu(anchor, [
      empezable && { label: 'Empezar este paso', icon: 'play', onClick: async () => { await Items.ready(); Routines.run(s.rid, { paso: s.id }); } },
      empezable && { separator: true },
      { label: 'Asociar una tarea…', icon: 'link', onClick: () => attachTask(s) },
      { label: 'Nueva tarea en este bloque…', icon: 'square-check', onClick: () => newTaskIn(s) },
      { label: 'Editar el bloque…', icon: 'pencil', onClick: () => editStep(s) },
      { label: 'Duplicar el bloque', icon: 'copy', onClick: () => duplicateStep(r, s) },
      s.on !== false && { label: s.skipped ? 'No saltarlo' : `Saltar ${data.date === data.today ? 'hoy' : 'este día'}`, icon: 'skip-forward', onClick: () => skipStep(s) },
      s.due_time && { label: 'Quitar la hora', icon: 'clock', onClick: () => clearTime(s) },
      { separator: true },
      s.on !== false && { label: 'Subir', icon: 'chevron-up', onClick: () => moveStep(r, s, -1) },
      s.on !== false && { label: 'Bajar', icon: 'chevron-down', onClick: () => moveStep(r, s, 1) },
      s.on !== false && { separator: true },
      { label: 'Eliminar el bloque', icon: 'trash-2', danger: true, onClick: () => removeItem(s.id, `«${s.title}»`) },
    ].filter(Boolean));
  }

  // Saltar un bloque ese día: cuenta como resuelto para la rutina, pero no como hecho
  async function skipStep(s) {
    try { await api(`/api/routines/${s.id}/skip`, { method: 'POST', body: { day: data.date, skip: !s.skipped } }); } catch { return; }
    toast(s.skipped ? `«${s.title}» ya no está saltado` : `«${s.title}» saltado ${data.date === data.today ? 'hoy' : 'ese día'}`);
    load();
  }

  async function clearTime(s) {
    try { await patch(s.id, { due_time: '' }); } catch { return; }
    load();
  }

  // Duplicar: la copia va justo debajo, con la misma duración y días pero sin hora (a la misma, chocaría)
  async function duplicateStep(r, s) {
    try {
      const { id } = await api('/api/items', { method: 'POST', body: { text: s.title, parent_id: r.id } });
      await patch(id, { duration_min: s.duration_min || 0, step_days: s.days || [] });
      const order = await stepOrder(r.id);
      const after = order[order.indexOf(s.id) + 1];
      await api(`/api/items/${id}/move`, { method: 'POST', body: { target: 'rutinas', parent_id: r.id, before_id: after && after !== id ? after : null } });
    } catch { return; }
    toast(`«${s.title}» duplicado`);
    load();
  }

  async function removeItem(id, what) {
    if (!(await uiConfirm(`¿Eliminar ${what}?`, 'Irá a la papelera durante 30 días.', { confirmLabel: 'Eliminar', danger: true }))) return;
    try { await api(`/api/items/${id}`, { method: 'DELETE' }); } catch { return; }
    toast('En la papelera');
    load();
  }

  function moveStep(r, s, delta) {
    const i = r.steps.findIndex((x) => x.id === s.id), j = i + delta;
    if (i < 0 || j < 0 || j >= r.steps.length) return;
    return place(s, delta < 0 ? r.steps[j].id : r.steps[j + 1]?.id ?? null);
  }

  // Colocar un bloque en la línea: toma la hora de ese sitio. Si no cabe, se pregunta antes de mover los siguientes
  async function place(s, before) {
    const url = `/api/routines/${s.id}/place`, body = { before_id: before, day: data.date };
    try {
      let res = await api(url, { method: 'POST', body });
      if (res.status === 'no_cabe') {
        const [first, ...rest] = res.mover;
        const who = rest.length ? `«${first}» y ${rest.length === 1 ? 'el siguiente' : `los ${rest.length} siguientes`}` : `«${first}»`;
        if (await uiConfirm(`«${s.title}» no cabe ahí`, `Para hacerle sitio, ${who} empezaría${rest.length ? 'n' : ''} ${fmtMin(res.minutos)} más tarde.`, { confirmLabel: 'Mover' })) {
          res = await api(url, { method: 'POST', body: { ...body, push: true } });
        }
      }
      if (res.status === 'success' && res.at && res.at !== s.at) toast(`«${s.title}» a las ${res.at}`);
    } catch {}
    load();
  }
  async function stepOrder(rid) {
    await Items.load();
    return Items.children(rid).map((k) => k.id);
  }

  /* ---------- Diálogos ---------- */
  function dialog(title, body) {
    const dlg = crearModalFormulario(title, body, { id: 'rtDlgForm', claseFormulario: 'form-pro' });
    // Ctrl+Intro guarda desde cualquier campo
    dlg.querySelector('form').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.requestSubmit(); } });
    return dlg;
  }
  const row = (iconName, html) => `<div class="form-row"><span class="form-row-ico" aria-hidden="true">${icon(iconName, 'icon-sm')}</span><div class="form-row-body stack-sm">${html}</div></div>`;
  const DURS = [[5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [60, '1 h'], [90, '1 h 30'], [120, '2 h']];

  function editStep(s) {
    const dlg = dialog('Bloque', `
      <label class="sr-only" for="rpStepTitle">Nombre</label>
      <input id="rpStepTitle" name="title" class="input form-title" maxlength="300" required placeholder="Nombre del bloque" value="${esc(s.title)}">
      ${row('clock', `<div class="form-line"><label class="tiny muted" for="rpStepAt">Empieza</label><input id="rpStepAt" name="at" type="time" class="input input-sm" value="${esc(s.due_time || '')}">
          <label class="tiny muted" for="rpStepEnd">Acaba</label><input id="rpStepEnd" name="end" type="time" class="input input-sm" value="${esc(s.end || '')}">
          <button type="button" class="link-btn tiny" data-clear-at>Sin hora</button></div>
        <p class="tiny muted">Sin hora, el bloque no ocupa sitio en el día y lo haces cuando te venga bien.</p>`)}
      ${row('timer', `<div class="form-line"><label class="sr-only" for="rpStepDur">Duración en minutos</label>
          <input id="rpStepDur" name="dur" type="number" class="input input-sm tabular" style="width:6em" min="0" max="1440" step="5" value="${s.duration_min || ''}" placeholder="—"><span class="tiny muted">min</span></div>
        <div class="chips" role="group" aria-label="Duración">${DURS.map(([m, l]) => `<button type="button" class="chip chip-sm" data-dur="${m}" aria-pressed="${s.duration_min === m}">${l}</button>`).join('')}</div>`)}
      ${row('calendar', `${dayPicker({ days: s.days, legend: 'Días en que toca' })}<p class="tiny muted">Con todos marcados, los mismos días que la rutina.</p>`)}`);
    const f = dlg.querySelector('form');
    dlg.querySelector('[data-clear-at]').addEventListener('click', () => { f.at.value = ''; f.end.value = ''; f.at.focus(); });
    // Inicio, fin y duración van juntos: el fin sale de los otros dos, y escribir el fin da la duración
    const syncChips = () => dlg.querySelectorAll('[data-dur]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.dur === f.dur.value)));
    const syncEnd = () => { f.end.value = f.at.value && Number(f.dur.value) ? hhmm(toMin(f.at.value) + Number(f.dur.value)) : ''; };
    dlg.querySelectorAll('[data-dur]').forEach((b) => b.addEventListener('click', () => { f.dur.value = b.dataset.dur; syncChips(); syncEnd(); }));
    f.dur.addEventListener('input', () => { syncChips(); syncEnd(); });
    f.at.addEventListener('change', syncEnd);
    f.end.addEventListener('change', () => {
      if (!f.at.value || !f.end.value) return;
      f.dur.value = minutesTo(f.at.value, f.end.value) || '';
      syncChips();
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const days = readDays(dlg);
      if (!days.length) { toast('Elige al menos un día', { type: 'info' }); return; }
      try {
        await patch(s.id, { text: f.title.value.trim(), duration_min: Number(f.dur.value) || 0, due_time: f.at.value, step_days: days.length === 7 ? [] : days });
      } catch { return; }
      closeModal(dlg);
      load();
    });
    openModal(dlg, { focus: 'input[name=title]', onClose: () => dlg.remove() });
  }

  function editRoutine(r) {
    const dlg = dialog('Rutina', `
      <label class="sr-only" for="rpRtTitle">Nombre</label>
      <input id="rpRtTitle" name="title" class="input form-title" maxlength="300" required placeholder="Nombre de la rutina" value="${esc(r.title)}">
      ${row('clock', `<div class="form-line"><label class="tiny muted" for="rpRtAt">Hora de la rutina</label><input id="rpRtAt" name="at" type="time" class="input input-sm" value="${esc(r.due_time || '')}"></div>
        <p class="tiny muted">Para el calendario y los avisos si sus bloques no tienen hora. No mueve los que sí la tienen.</p>`)}
      ${row('repeat', dayPicker({ rule: r.repeat, legend: 'Se repite', note: everyNote(r.repeat, r.repeat_text) }))}`);
    const f = dlg.querySelector('form');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const repeat = repeatFromDays(dlg, r.repeat);
      if (!repeat) { toast('Elige al menos un día', { type: 'info' }); return; }
      const body = { text: f.title.value.trim(), due_time: f.at.value, repeat };
      try { await patch(r.id, body); } catch { return; }
      closeModal(dlg);
      load();
    });
    openModal(dlg, { focus: 'input[name=title]', onClose: () => dlg.remove() });
  }

  /* ---------- Nueva rutina: un diálogo con la franja en un eje y los pasos uno a uno ----------
     Nombre, días (L M X J V S D), la franja arrastrando sobre el eje del día (con las otras rutinas de fondo para ver
     los huecos) y cada paso en su fila con su propio eje, que abarca solo la franja de la rutina. Un paso nuevo empieza
     donde acaba el anterior; si se sale, la franja crece. Mover la franja mueve los pasos con ella. Intro en el nombre
     de un paso añade el siguiente; borrar el nombre vacío lo quita. Guarda con POST /api/routines/rapida
     (titulo_literal: el nombre tal cual). */
  const SUGERIDOS = [['Beber agua', 2], ['Ducha', 10], ['Vestirse', 5], ['Desayunar', 15], ['Estirar', 10], ['Meditar', 10], ['Leer', 20], ['Planificar el día', 5], ['Recoger', 10], ['Lavarse los dientes', 3]];
  const DUR_PASO = 10;
  function nuevaRutina() {
    const ahora = new Date();
    const base = Math.min(23 * 60, (ahora.getHours() + 1) * 60);
    const st = { inicio: base, fin: base + 30, pasos: [], seq: 0 };
    const dlg = document.createElement('dialog');
    dlg.className = 'modal modal-formulario cal-form rt-nueva';
    dlg.setAttribute('aria-label', 'Nueva rutina');
    dlg.innerHTML = `<form class="cal-form-body" id="rtNuevaForm" autocomplete="off" novalidate>
        <div class="cal-form-head">
          <span class="cal-form-pill rt-nueva-pill"><i class="choice-dot" aria-hidden="true"></i><span>Nueva rutina</span></span>
          <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button>
        </div>
        <label class="sr-only" for="rtnNombre">Nombre de la rutina</label>
        <input id="rtnNombre" name="title" class="cal-form-title" maxlength="300" required placeholder="Nombre de la rutina…">
        <div class="rt-nueva-dias">${dayPicker({ legend: 'Días', hideLegend: true })}</div>
        <section class="rt-nueva-franja" aria-labelledby="rtnFranjaH">
          <div class="rt-nueva-cab"><span class="cal-form-ico" aria-hidden="true">${icon('clock', 'icon-sm')}</span>
            <h3 id="rtnFranjaH" class="rt-nueva-h">Franja</h3><b class="tabular rt-nueva-hora" data-franja-txt></b><span class="tiny muted tabular" data-franja-dur></span></div>
          <div data-eje-rutina></div>
          <div class="rt-nueva-dia"><span class="tiny muted" id="rtnDiaL">Día completo</span><div data-eje-dia></div></div>
        </section>
        <section class="rt-nueva-pasos" aria-labelledby="rtnPasosH">
          <div class="rt-nueva-cab"><span class="cal-form-ico" aria-hidden="true">${icon('list-ordered', 'icon-sm')}</span>
            <h3 id="rtnPasosH" class="rt-nueva-h">Pasos</h3><span class="tiny muted tabular" data-pasos-total></span></div>
          <ol class="rt-pasos" data-pasos></ol>
          <button type="button" class="rt-paso-add" data-add-paso>${icon('plus', 'icon-sm')}Añadir paso</button>
          <div class="rt-sugeridos" role="group" aria-label="Pasos habituales">${SUGERIDOS.map(([n, m]) => `<button type="button" class="chip chip-sm" data-sugerido="${esc(n)}" data-min="${m}">${esc(n)} <span class="muted tabular">${m}′</span></button>`).join('')}</div>
        </section>
      </form>
      <div class="modal-footer cal-form-foot">
        <span class="tiny muted cal-form-esc hide-mobile"><kbd>Esc</kbd> para cerrar</span>
        <button type="button" class="btn btn-ghost btn-sm" data-plantillas>${icon('layout-template', 'icon-sm')}Desde una plantilla</button>
        <span class="spacer"></span>
        <button type="button" class="btn btn-ghost" data-close>Cancelar</button>
        <button type="submit" form="rtNuevaForm" class="btn btn-primary" data-guardar>Crear rutina</button>
      </div>`;
    document.body.appendChild(dlg);
    wireAllDialogs();
    const f = dlg.querySelector('form'), lista = dlg.querySelector('[data-pasos]');
    const fin24 = EjeTiempo.fin24;
    const total = () => st.pasos.reduce((t, p) => t + (p.fin - p.inicio), 0);
    function pintarCab() {
      dlg.querySelector('[data-franja-txt]').textContent = `${hhmm(st.inicio)} – ${fin24(st.fin)}`;
      dlg.querySelector('[data-franja-dur]').textContent = fmtMin(st.fin - st.inicio);
      dlg.querySelector('[data-pasos-total]').textContent = st.pasos.length ? `${plural(st.pasos.length, 'paso')} · ${fmtMin(total())}` : 'Opcional';
      st.pasos.forEach((p) => {
        const li = lista.querySelector(`[data-paso="${p.id}"]`);
        if (li) li.querySelector('[data-paso-hora]').textContent = `${hhmm(p.inicio)}–${fin24(p.fin)} · ${fmtMin(p.fin - p.inicio)}`;
      });
    }
    // El eje de la franja se acerca a ella (unas horas alrededor, para poder afinar) y se recoloca al soltar; la tira de
    // debajo es el día entero: arrastrar o tocar allí lleva la franja lejos
    const ventana = (a, b) => {
      let lo = Math.max(0, Math.floor((a - 120) / 60) * 60), hi = Math.min(1440, Math.ceil((b + 120) / 60) * 60);
      if (hi - lo < 300) { if (lo === 0) hi = Math.min(1440, lo + 300); else lo = Math.max(0, hi - 300); }
      return [lo, hi];
    };
    let ejeDia = null;
    const recolocar = () => { const [lo, hi] = ventana(st.inicio, st.fin); ejeRutina.rango(lo, hi); };
    // La franja: moverla arrastra los pasos; estrecharla los encaja dentro
    const [lo0, hi0] = ventana(st.inicio, st.fin);
    const ejeRutina = EjeTiempo.crear(dlg.querySelector('[data-eje-rutina]'), {
      desde: lo0, hasta: hi0, inicio: st.inicio, fin: st.fin, paso: 5, minimo: 5, marcas: 30, etiqueta: 'Franja de la rutina',
      onCambio: (a, b, { final } = {}) => {
        const d = a - st.inicio;
        const movida = d !== 0 && b - st.fin === d;
        st.inicio = a; st.fin = b;
        ejeDia?.set(a, b);
        st.pasos.forEach((p) => {
          if (movida) { p.inicio += d; p.fin += d; }
          const largo = Math.min(p.fin - p.inicio, b - a);
          if (p.inicio < a) p.inicio = a;
          if (p.inicio + largo > b) p.inicio = b - largo;
          p.fin = p.inicio + Math.max(5, largo);
          p.eje.rango(a, b);
          p.eje.set(p.inicio, p.fin);
        });
        pintarCab();
        if (final) recolocar();  // al soltar (o con el teclado), el eje se recentra alrededor de la franja
      },
    });
    ejeDia = EjeTiempo.crear(dlg.querySelector('[data-eje-dia]'), {
      desde: 0, hasta: 1440, inicio: st.inicio, fin: st.fin, paso: 15, minimo: 5, marcas: 180, compacto: true, etiqueta: 'Franja en el día completo',
      onCambio: (a, b, { final } = {}) => { if (a !== st.inicio || b !== st.fin) { ejeRutina.set(a, b); if (final) recolocar(); } },
    });
    function anadirPaso(nombre = '', minutos = DUR_PASO, foco = true) {
      const desde = st.pasos.length ? Math.max(...st.pasos.map((p) => p.fin)) : st.inicio;
      const inicio = Math.min(desde, 1440 - 5), fin = Math.min(1440, inicio + minutos);
      if (fin > st.fin) { ejeRutina.set(st.inicio, fin); recolocar(); }  // la franja crece hasta el paso nuevo
      const p = { id: ++st.seq, inicio, fin };
      lista.insertAdjacentHTML('beforeend', `<li class="rt-paso" data-paso="${p.id}">
          <span class="rt-paso-n tabular" aria-hidden="true"></span>
          <label class="sr-only" for="rtnPaso${p.id}">Nombre del paso</label>
          <input id="rtnPaso${p.id}" class="rt-paso-nombre" maxlength="300" placeholder="Nombre del paso…" value="${esc(nombre)}" data-paso-nombre>
          <span class="rt-paso-hora tiny muted tabular" data-paso-hora></span>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-quitar-paso aria-label="Quitar este paso">${icon('x', 'icon-sm')}</button>
          <div class="rt-paso-eje" data-paso-eje></div></li>`);
      const li = lista.lastElementChild;
      p.eje = EjeTiempo.crear(li.querySelector('[data-paso-eje]'), {
        desde: st.inicio, hasta: st.fin, inicio: p.inicio, fin: p.fin, paso: 1, minimo: 1, marcas: st.fin - st.inicio > 90 ? 30 : st.fin - st.inicio > 30 ? 10 : 5,
        compacto: true, etiqueta: 'Tiempo del paso', onCambio: (a, b) => { p.inicio = a; p.fin = b; pintarCab(); },
      });
      st.pasos.push(p);
      numerar();
      pintarCab();
      if (foco) li.querySelector('[data-paso-nombre]').focus();
      if (window.Mov && !Mov.reduce()) li.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      return li;
    }
    function quitarPaso(id) {
      const i = st.pasos.findIndex((p) => p.id === id);
      if (i < 0) return;
      st.pasos[i].eje.destruir();
      st.pasos.splice(i, 1);
      const li = lista.querySelector(`[data-paso="${id}"]`);
      const antes = li.previousElementSibling;
      li.remove();
      numerar();
      pintarCab();
      (antes?.querySelector('[data-paso-nombre]') || dlg.querySelector('[data-add-paso]')).focus();
    }
    function numerar() { [...lista.children].forEach((li, i) => { li.querySelector('.rt-paso-n').textContent = i + 1; }); }

    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-add-paso]')) { anadirPaso(); return; }
      const q = e.target.closest('[data-quitar-paso]');
      if (q) { quitarPaso(Number(q.closest('[data-paso]').dataset.paso)); return; }
      const sug = e.target.closest('[data-sugerido]');
      if (sug) { anadirPaso(sug.dataset.sugerido, Number(sug.dataset.min), false); return; }
      if (e.target.closest('[data-plantillas]')) { closeModal(dlg); Plantillas.open({ tab: 'rutina' }); }
    });
    lista.addEventListener('keydown', (e) => {
      const input = e.target.closest('[data-paso-nombre]');
      if (!input) return;
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); if (input.value.trim()) anadirPaso(); }
      else if (e.key === 'Backspace' && !input.value) { e.preventDefault(); quitarPaso(Number(input.closest('[data-paso]').dataset.paso)); }
    });
    f.title.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); f.requestSubmit(); } });
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); f.requestSubmit(); } });

    // De fondo, lo que ya hay ese día (para ver los huecos)
    const fondoDe = (d) => [...(d.rutinas || []).map((r) => {
      const t = r.steps.filter((x) => x.at);
      return t.length ? { a: toMin(t[0].at), b: Math.max(...t.map((x) => endMin(x) || toMin(x.at) + 1)), titulo: r.title } : null;
    }), ...(d.clases || []).map((c) => ({ a: toMin(c.at), b: c.end ? toMin(c.end) : toMin(c.at) + 60, titulo: c.title }))].filter(Boolean);
    (data && vista === 'dia' ? Promise.resolve(data) : api(`/api/routines/day?date=${iso(day)}`, { quiet: true })).then((d) => {
      if (!dlg.isConnected) return;
      const fondo = fondoDe(d);
      ejeRutina.fondo(fondo);
      ejeDia.fondo(fondo);
      // Sin tocar nada aún: la franja empieza en el primer hueco libre desde la próxima hora
      let a = st.inicio;
      for (let k = 0; k < 48 && fondo.some((x) => x.a < a + 30 && x.b > a); k++) a = Math.min(1410, Math.ceil(Math.max(...fondo.filter((x) => x.a < a + 30 && x.b > a).map((x) => x.b)) / 5) * 5);
      if (!st.pasos.length && a !== st.inicio) { ejeRutina.set(a, a + 30); recolocar(); }
    }).catch(() => {});

    let guardando = false;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (guardando) return;
      const nombre = f.title.value.trim();
      if (!nombre) { toast('Escribe el nombre de la rutina', { type: 'info' }); f.title.focus(); return; }
      const repeat = repeatFromDays(dlg);
      if (!repeat) { toast('Elige al menos un día', { type: 'info' }); return; }
      const pasos = st.pasos.map((p) => ({ ...p, nombre: lista.querySelector(`[data-paso="${p.id}"] [data-paso-nombre]`).value.trim() })).filter((p) => p.nombre)
        .sort((x, y) => x.inicio - y.inicio);
      const body = { text: nombre, titulo_literal: true, repeat, due_time: hhmm(st.inicio),
        pasos: pasos.map((p) => `${hhmm(p.inicio)}-${hhmm(p.fin)} ${p.nombre}`).join('\n'), ...(pasos.length ? {} : { duracion: st.fin - st.inicio }) };
      guardando = true;
      const boton = dlg.querySelector('[data-guardar]');
      boton.classList.add('is-loading');
      let res;
      try { res = await api('/api/routines/rapida', { method: 'POST', body }); } catch { return; } finally { guardando = false; boton.classList.remove('is-loading'); }
      if (res.status === 'error') { toast(res.message, { type: 'error' }); return; }
      toast(res.sin_hora?.length ? `Rutina creada; sin hora (chocaban con otro bloque): ${res.sin_hora.join(', ')}` : `Rutina «${res.preview.title}» creada`,
        { type: res.sin_hora?.length ? 'info' : 'success' });
      closeModal(dlg);
      load();
    });
    pintarCab();
    openModal(dlg, { focus: '#rtnNombre', onClose: () => { ejeRutina.destruir(); ejeDia.destruir(); st.pasos.forEach((p) => p.eje.destruir()); dlg.remove(); } });
  }
  const newRoutine = nuevaRutina;
  // «N»: nueva rutina (si no es la tecla de captura)
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key.toLowerCase() !== 'n' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (/^(input|textarea|select)$/i.test(t.tagName) || t.isContentEditable || document.querySelector('dialog[open]')) return;
    if (Prefs.get('capture-key', 'c') === 'n') return;
    e.preventDefault();
    nuevaRutina();
  });

  async function attachTask(s) {
    await Items.ready();
    const picked = await uiPick({
      title: `Asociar a «${s.title}»`, placeholder: 'Busca una tarea o idea',
      load: () => Items.state.items.filter((i) => i.type !== 'rutina' && !i.done && i.routine_step !== s.id)
        .map((i) => ({ id: i.id, label: i.text.split('\n')[0], sub: i.routine_label ? `Ahora en ${i.routine_label}` : (i.parent_id ? 'Paso' : ''), icon: i.type === 'idea' ? 'lightbulb' : 'square-check' })),
    });
    if (!picked) return;
    try { await patch(picked.id, { routine_step: s.id }); } catch { return; }
    load();
  }
  async function newTaskIn(s) {
    const text = await uiPrompt(`Nueva tarea en «${s.title}»`, { label: 'Tarea', placeholder: 'Estudiar el tema 3', confirmLabel: 'Crear' });
    if (!text?.trim()) return;
    try {
      const { id } = await api('/api/items', { method: 'POST', body: { text: text.trim() } });
      await patch(id, { routine_step: s.id });
    } catch { return; }
    load();
  }

  $('rtTemplates').addEventListener('click', () => Plantillas.open({ tab: 'rutina' }));
  $('rtNew').addEventListener('click', newRoutine);
  // lo que cambie en otra pestaña o en un diálogo (plantillas, paso a paso…) se ve aquí
  onDataChange(/^\/api\/(items|routines|routine-templates)/, () => load());
  load();
})();
