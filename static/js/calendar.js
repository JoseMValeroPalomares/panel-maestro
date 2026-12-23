/* ==========================================================================
   calendar.js — el calendario del Panel (window.Calendar)
     Calendar.mount(el, { view: 'week' | '3d' | 'day' | 'month' | 'agenda', date, compact, days, hide: ['routine'],
                          noCreate, hours: { start, end }, routinesBg, checks, onGoto(dia) })
     (hide: tipos de entrada que no se pintan: 'event', 'task' o 'routine'; noCreate: arrastrar en vacío no crea nada;
      hours: horario fijo o función de las entradas; swipe: false para una rejilla con desplazamiento horizontal; routinesBg: false = las rutinas como un bloque más; checks: false = bloques sin casilla; pila: los bloques seguidos se apilan en vez de repartirse en columnas)
   Las rutinas son la guía del día (Uso real): en Día, 3 días y Semana van de fondo tenue, a lo ancho de la columna y
   por debajo de eventos y tareas, que dejan a la vista una franja a la izquierda con el color de la rutina.

   Datos: GET /api/calendar/entries (app/calendar.py): eventos, tareas con fecha (bloques
   de tiempo si tienen hora) y rutinas de cada día, con el mismo formato. Escrituras:
     - eventos: /api/calendar/events
     - tareas: Items.update (fecha, hora, duración: el bloque ES la tarea)
     - rutinas: marcar el día (/api/routines/{id}/check) o cambiar su hora (Items.update)
   Gestos (ratón y dedo; con el dedo, pulsación larga): arrastrar mueve, el borde inferior
   redimensiona, arrastrar en vacío crea, clic edita. Una tarea o idea de la lista de la
   izquierda (o de cualquier [data-cal-drag-item]) soltada en la rejilla crea un bloque.
   Con el dedo, deslizar en horizontal pasa al periodo anterior o siguiente.
   Teclado: ←/→ periodo, T hoy, D/3/S/M/A vista (fuera de campos de texto).
   ========================================================================== */
(function () {
  'use strict';

  const HOUR = 48;          // px por hora en los calendarios pequeños (notas); en la página, ver hourFor()
  const SIZE_KEY = 'calendar-hour-size';  // altura de cada hora: normal, tall (alta) o fit (que quepa todo el horario)
  // Horario visible en Día/3 días/Semana (Prefs, se recuerda): lo de fuera se avisa en la columna
  const HOURS_KEY = 'calendar-hours';
  const hoursPref = () => { const h = window.Prefs?.get(HOURS_KEY, null) || {}; const a = Math.max(0, Math.min(23, h.start ?? 8)); return { start: a, end: Math.max(a + 1, Math.min(24, h.end ?? 22)) }; };
  const SNAP = 15;          // minutos
  const DAY_MS = 86400000;
  const DOW = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const VIEW_LABEL = { day: 'Día', '3d': '3 días', week: 'Semana', month: 'Mes', agenda: 'Agenda' };
  const KIND_LABEL = { evento: 'Evento', examen: 'Examen', entrega: 'Entrega', bloque: 'Bloque', clase: 'Clase' };
  // Color de su asignatura o proyecto (static/js/contexto.js); sin él, el del tipo (calendar.css)
  const tint = (e) => (e.color && /^cat-\d$/.test(e.color) ? `--c: var(--${e.color});` : '');
  const esc = (s) => escapeHtml(s);

  /* ---------- Fechas (siempre locales, «AAAA-MM-DD» / «AAAA-MM-DDTHH:MM») ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => new Date(s.length > 10 ? s : s + 'T00:00');
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
  const minutes = (s) => (s.length > 10 ? Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) : 0);
  const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const at = (day, m) => `${day}T${hhmm(Math.max(0, Math.min(1439, m)))}`;
  const todayIso = () => iso(new Date());
  const fmtDay = (d, opts) => d.toLocaleDateString('es-ES', opts);
  const snap = (m) => Math.round(m / SNAP) * SNAP;

  function entryRange(e) {
    const s = parse(e.start);
    let end = e.end ? parse(e.end) : (e.all_day ? addDays(s, 1) : new Date(+s + 3600000));
    if (e.all_day && e.end && e.end.length === 10 && +end <= +s) end = addDays(s, 1);
    return [s, end];
  }
  // Días (AAAA-MM-DD) que ocupa una entrada. Con hora y menos de 24 h, solo el que empieza: una tarea a las 23:59 (o una
  // noche de 22:00 a 2:00) es de su día, no una barra que se mete en el siguiente
  function daysOf(e) {
    const [s, end] = entryRange(e);
    if (!e.all_day && end - s < 86400000) return [iso(s)];
    const out = [];
    let d = new Date(s.getFullYear(), s.getMonth(), s.getDate());
    const last = e.all_day ? addDays(end, -1) : new Date(+end - 1);
    while (+d <= +last && out.length < 62) { out.push(iso(d)); d = addDays(d, 1); }
    return out.length ? out : [iso(s)];
  }

  // Lo de varios días primero (y siempre en el mismo orden, para que sus piezas queden a la misma altura cada día),
  // luego lo de todo el día y lo demás por hora
  const spanLen = (e) => daysOf(e).length;
  function spanSort(list) {
    return [...list].sort((x, y) => (spanLen(y) > 1) - (spanLen(x) > 1) || (spanLen(x) > 1 && spanLen(y) > 1 ? x.start.localeCompare(y.start) || spanLen(y) - spanLen(x) || String(x.key).localeCompare(String(y.key)) : 0)
      || (y.all_day - x.all_day) || x.start.localeCompare(y.start));
  }

  /* ---------- Peticiones compartidas (V-2) ----------
     Varios calendarios a la vez (Estudio: mes y agenda; la página y su minicalendario) pedían cada uno lo suyo. Si ya hay
     en vuelo una petición del mismo contexto que cubre el rango, se reutiliza filtrando con las reglas del servidor
     (app/calendar.py:entries). Nunca tras una escritura: api.writes o un cambio anunciado invalidan lo que ya volaba. */
  const inflight = [];
  let changes = 0;
  document.addEventListener('panel:changed', () => { changes++; });
  const generation = () => (window.api?.writes || 0) + changes;
  function inRange(e, lo, hiEx) {
    if (e.day) return e.day >= lo && e.day < hiEx;                        // rutinas y clases: una entrada por día
    if (e.kind === 'task') return e.start.slice(0, 10) >= lo && e.start.slice(0, 10) < hiEx;
    return e.start < hiEx && (e.end == null ? e.start >= lo : e.end > lo);  // eventos: fin exclusivo
  }
  function fetchEntries(a, b, ctx) {
    const lo = iso(a), hi = iso(b), gen = generation();
    const hit = inflight.find((r) => r.ctx === ctx && r.gen === gen && r.lo <= lo && r.hi >= hi);
    if (hit) {
      const hiEx = iso(addDays(b, 1));
      return hit.p.then((d) => ({ ...d, from: lo, to: hi, entries: structuredClone(d.entries.filter((e) => inRange(e, lo, hiEx))) }));
    }
    const req = { ctx, lo, hi, gen };
    req.p = api(`/api/calendar/entries?start=${lo}&end=${hi}&contexto=${encodeURIComponent(ctx)}`, { quiet: true })
      .finally(() => inflight.splice(inflight.indexOf(req), 1));
    inflight.push(req);
    return req.p;
  }

  /* ---------- Componente ---------- */
  const instances = new Set();
  let dragItem = null;  // tarea arrastrada desde una lista externa

  class Cal {
    constructor(el, opts = {}) {
      this.el = el;
      this.compact = !!opts.compact;
      this.view = opts.view || (window.matchMedia('(max-width: 767px)').matches ? '3d' : 'week');
      this.days = opts.days || (this.compact ? 7 : 14);
      this.date = opts.date ? parse(opts.date) : new Date();
      this.entries = [];
      this.onChange = opts.onChange;
      this.hide = new Set(opts.hide || []);
      this.noCreate = !!opts.noCreate;
      this.hoursOpt = opts.hours || null;
      this.routinesBg = opts.routinesBg !== false;
      this.checks = opts.checks !== false;
      this.pila = !!opts.pila;
      this.onGoto = opts.onGoto || null;  // pulsar la cabecera de un día: por defecto, la vista de ese día
      // Contexto: la página del calendario sigue al activo (Ctx); los bloques de las notas lo ven todo
      this.followCtx = opts.contexto === undefined && !this.compact && !!window.Ctx;
      this.ctx = opts.contexto || 'todo';
      if (this.followCtx) {
        this.ctx = Ctx.active();
        document.addEventListener('contexto:changed', () => { this.ctx = Ctx.active(); this.load(); });
      }
      el.classList.add('cal', `cal-${this.compact ? 'compact' : 'full'}`);
      el.innerHTML = `<div class="cal-body" aria-live="polite"><div class="skeleton skeleton-card"></div></div>`;
      el.addEventListener('click', (e) => this.onClick(e));
      el.addEventListener('pointerdown', (e) => this.onPointerDown(e));
      el.addEventListener('dragover', (e) => this.onDragOver(e));
      el.addEventListener('drop', (e) => this.onDrop(e));
      el.addEventListener('keydown', (e) => this.onKey(e));
      // C-6 · Pasar por (o enfocar) una pieza de algo de varios días enciende todas sus piezas y sus días, uno tras otro
      const lit = (e) => this.litSpan(e.target.closest?.('.cal-chip.is-span'));
      el.addEventListener('pointerover', lit);
      el.addEventListener('focusin', lit);
      el.addEventListener('pointerleave', () => this.litSpan(null));
      el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget)) this.litSpan(null); });
      if (!this.compact && opts.swipe !== false) this.swipe();
      instances.add(this);
      if (this.followCtx && Prefs.ready) {
        const fresh = () => { if (this.ctx !== Ctx.active() || !this.requested) { this.ctx = Ctx.active(); this.load(); } };
        // Con preferencias en caché se pinta ya y, si las del servidor traen otro contexto, se recarga. En la primera
        // visita (sin caché) aún no se sabe el contexto: se espera a ellas para no pedirlo dos veces (V-2)
        if (Prefs.cached) this.load();
        Prefs.ready.catch(() => {}).then(fresh);
      } else this.load();
    }

    litSpan(chip) {
      const key = chip?.dataset.key || null;
      if (key === this.litKey) return;
      this.litKey = key;
      this.el.querySelectorAll('.is-span-lit').forEach((x) => x.classList.remove('is-span-lit'));
      if (!key) return;
      this.el.querySelectorAll(`.cal-chip.is-span[data-key="${CSS.escape(key)}"]`).forEach((c, i) => {
        const cell = c.closest('.cal-mcell, .cal-allday-cell');
        [c, cell].forEach((x) => { if (x) { x.style.setProperty('--span-i', String(Math.min(i, 12))); x.classList.add('is-span-lit'); } });
      });
    }

    /* ---------- Rango visible ---------- */
    range() {
      const d = this.date;
      if (this.view === 'day') return [d, d];
      if (this.view === '3d') return [d, addDays(d, 2)];
      if (this.view === 'week') { const m = monday(d); return [m, addDays(m, 6)]; }
      if (this.view === 'agenda') return [d, addDays(d, this.days - 1)];
      const first = new Date(d.getFullYear(), d.getMonth(), 1);
      const start = monday(first);
      return [start, addDays(start, 41)];
    }

    title() {
      const [a, b] = this.range();
      if (this.view === 'day') return fmtDay(a, { weekday: 'long', day: 'numeric', month: 'long' });
      if (this.view === 'month') return fmtDay(this.date, { month: 'long', year: 'numeric' });
      const same = a.getMonth() === b.getMonth();
      return `${fmtDay(a, { day: 'numeric', ...(same ? {} : { month: 'short' }) })} – ${fmtDay(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    }

    setView(v) { this.view = v; this.load(); }
    go(delta) {
      this.navDir = Math.sign(delta);  // la ola de entrada viene de este lado (animateIn)
      if (delta === 0) this.date = new Date();
      else if (this.view === 'day') this.date = addDays(this.date, delta);
      else if (this.view === '3d') this.date = addDays(this.date, 3 * delta);
      else if (this.view === 'agenda') this.date = addDays(this.date, this.days * delta);
      else if (this.view === 'month') this.date = new Date(this.date.getFullYear(), this.date.getMonth() + delta, 1);
      else this.date = addDays(this.date, 7 * delta);
      this.load();
    }
    goTo(day) { this.navDir = Math.sign(parse(day) - this.date); this.date = parse(day); this.load(); }

    // Con el dedo: deslizar en horizontal (sin pulsación larga) cambia de periodo
    swipe() {
      let s = null;
      this.el.addEventListener('pointerdown', (e) => { s = e.pointerType === 'touch' ? { x: e.clientX, y: e.clientY, t: Date.now() } : null; });
      this.el.addEventListener('pointerup', (e) => {
        if (!s || this.el.classList.contains('is-dragging') || this.el.querySelector('.cal-inline')) { s = null; return; }
        const dx = e.clientX - s.x, dy = e.clientY - s.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy) && Date.now() - s.t < 700) this.go(dx < 0 ? 1 : -1);
        s = null;
      });
    }

    async load() {
      const solicitud = this.solicitud = Symbol();
      this.requested = true;
      const [a, b] = this.range();
      try {
        const data = await fetchEntries(a, b, this.ctx);
        if (solicitud !== this.solicitud) return;
        this.entries = data.entries.filter((e) => !this.hide.has(e.kind));
        // un pintado anterior (al llegar las preferencias) no sabía aún qué hay: la primera vez se coloca con los datos
        if (!this.placed) { this.placed = true; this.keepScroll = null; }
        this.loads = (this.loads || 0) + 1;  // datos nuevos (calendario.js refresca entonces los puntos del minicalendario)
      } catch {
        if (solicitud !== this.solicitud) return;
        showState(this.el.querySelector('.cal-body'), loadFailed('No se pudo cargar el calendario', true), () => this.load());
        return;
      }
      this.render();
    }

    /* ---------- Pintado ---------- */
    render(focoAnterior) {
      const body = this.el.querySelector('.cal-body') || this.el;
      const foco = focoAnterior || (body.contains(document.activeElement) && document.activeElement.dataset.key);
      const scroller = body.querySelector('.cal-scroll');
      const keep = this.keepScroll !== undefined ? this.keepScroll : scroller ? scroller.scrollTop : null;
      this.keepScroll = undefined;
      body.innerHTML = this.view === 'month' ? this.monthHTML() : this.view === 'agenda' ? this.agendaHTML() : this.gridHTML();
      const sc = body.querySelector('.cal-scroll');
      if (sc && !this.compact) {
        const tabbar = document.querySelector('.tabbar')?.offsetHeight || 0;
        const avail = window.innerHeight - sc.getBoundingClientRect().top - tabbar - 20;
        const next = this.hourFor(sc, avail);
        if (Math.abs(next - this.hour) > 1 && !this.refitting) {
          this.keepScroll = keep === null ? null : keep * next / this.hour;  // misma hora a la vista
          this.hour = next;
          this.refitting = true;
          this.render(foco);
          this.refitting = false;
          return;
        }
        sc.style.maxHeight = `${Math.max(320, avail)}px`;
        // la barra de desplazamiento no debe descuadrar la cabecera respecto a las columnas
        sc.parentElement.style.setProperty('--scrollbar', `${sc.offsetWidth - sc.clientWidth}px`);
      }
      if (sc) sc.scrollTop = keep ?? this.firstScroll();
      // Movimiento solo al cambiar de vista o de periodo (o la primera vez), no al refrescar los datos
      const clave = `${this.view}|${iso(this.range()[0])}`;
      if (!this.compact && clave !== this.renderedKey) this.animateIn(body, this.renderedKey === undefined);
      this.renderedKey = clave;
      this.liveNow(body);
      this.onChange?.(this);
      // La respuesta del servidor puede reemplazar el SVG antes de que acabe el trazo.
      if (this.marcada) body.querySelector('.tick-draw.is-drawing')?.style.setProperty('--tick-delay', `-${performance.now() - this.marcada.inicio}ms`);
      if (foco) body.querySelector(`button[data-key="${CSS.escape(foco)}"]`)?.focus({ preventScroll: true });
      this.el.dispatchEvent(new CustomEvent('cal:rendered', { bubbles: true }));
    }

    /* Entrada: la primera vez, hoy se rodea con un anillo que se traza (.ring-draw); al cambiar de periodo, los días
       llegan en ola diagonal desde el lado hacia el que se va (elastic-calendar) */
    animateIn(body, primera) {
      if (!window.Mov || Mov.reduce()) return;
      if (primera) body.querySelectorAll('.cal-mcell.is-today .cal-mnum, .cal-dayhead.is-today .cal-dnum').forEach((n) => n.classList.add('ring-draw'));
      if (primera) { this.skeletonToEvents(body); return; }
      const dir = this.navDir || 1;
      this.navDir = 0;
      const ease = getComputedStyle(document.documentElement).getPropertyValue('--spring-suave').trim() || 'ease-out';
      const ola = (els, fila, col, maxF, maxC) => els.forEach((el, i) => {
        const f = fila(i), c = col(i);
        const paso = dir > 0 ? f + c : (maxF - f) + (maxC - c);
        el.animate([{ opacity: 0, transform: `translate(${dir * 14}px, ${dir * 6}px) scale(0.97)` }, { opacity: 1, transform: 'none' }],
          { duration: 420, easing: ease, delay: Math.min(paso, 14) * 16, fill: 'backwards' });
      });
      const cells = [...body.querySelectorAll('.cal-mcell')];
      if (cells.length) { ola(cells, (i) => Math.floor(i / 7), (i) => i % 7, 5, 6); return; }
      const cols = [...body.querySelectorAll('.cal-col')];
      if (cols.length) {
        const heads = [...body.querySelectorAll('.cal-dayhead')], alls = [...body.querySelectorAll('.cal-allday-cell')];
        [cols, heads, alls].forEach((g) => ola(g, () => 0, (i) => i * 2, 0, (g.length - 1) * 2));
        return;
      }
      Mov.stagger(body.querySelectorAll('.cal-aday'), [{ opacity: 0, transform: `translateY(${dir * 8}px)` }, { opacity: 1, transform: 'none' }], { each: 30, duration: 360 });
    }

    /* C-5 · Primera carga de Día, 3 días o Semana: cada bloque nace como una barra gris de esqueleto desde arriba de su
       columna, se desliza y se estira hasta su hora y toma su color. Solo la primera vez (con la vista ya pintada, nada). */
    skeletonToEvents(body) {
      const evs = [...body.querySelectorAll('.cal-col .cal-ev')];
      if (!evs.length || evs.length > 60) return;
      const ease = getComputedStyle(document.documentElement).getPropertyValue('--spring-suave').trim() || 'ease-out';
      const sc = body.querySelector('.cal-scroll'), vis = sc ? [sc.scrollTop, sc.scrollTop + sc.clientHeight] : [0, 1e9];
      evs.forEach((ev, i) => {
        const top = ev.offsetTop, h = ev.offsetHeight;
        if (top > vis[1] || top + h < vis[0]) return;  // lo que no se ve no se anima
        const desde = Math.max(vis[0], top - 90) - top;  // sale de un poco más arriba (de lo visible)
        ev.animate([
          { transform: `translateY(${desde}px) scaleY(${Math.min(1, 22 / Math.max(h, 1)).toFixed(3)})`, filter: 'saturate(0) brightness(1.25)', opacity: 0.55, offset: 0 },
          { filter: 'saturate(0) brightness(1.25)', opacity: 0.8, offset: 0.45 },
          { transform: 'none', filter: 'none', opacity: 1 },
        ], { duration: 620, delay: Math.min(i, 12) * 28, easing: ease, fill: 'backwards' });
      });
    }

    /* Línea de «ahora» viva: avanza cada minuto y el bloque en curso se rellena hasta la hora actual (daily-plan);
       al acabar un bloque deja de rellenarse. Un solo temporizador por calendario, parado con la pestaña oculta. */
    liveNow(body) {
      const pinta = () => {
        if (document.hidden || !body.isConnected) return;
        const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes(), today = todayIso();
        const line = body.querySelector(`.cal-col[data-day="${today}"] .cal-now`);
        if (line) { line.style.top = `${this.y(nowMin)}px`; const l = line.querySelector('.cal-now-label'); if (l) l.textContent = hhmm(nowMin); }
        const ahora = `${today}T${hhmm(nowMin)}`;
        body.querySelectorAll('.cal-ev').forEach((ev) => {
          const e = this.entries.find((x) => x.key === ev.dataset.key);
          const curso = e && !e.all_day && e.start <= ahora && e.end && ahora < e.end && e.start.slice(0, 10) === today;
          ev.classList.toggle('is-now', !!curso);
          if (curso) {
            const fin = e.end.slice(0, 10) === today ? minutes(e.end) : 1440;
            ev.style.setProperty('--prog', String(Math.round((nowMin - minutes(e.start)) / Math.max(1, fin - minutes(e.start)) * 100)));
          }
        });
      };
      pinta();
      clearInterval(this.nowTimer);
      if (body.querySelector('.cal-now')) this.nowTimer = setInterval(pinta, 60000);
    }

    /* Altura de una hora: la franja no debe ser mucho más ancha que alta, así que crece con el ancho de la
       columna (entre un mínimo legible y un máximo). «fit» reparte la pantalla para ver todo el horario. */
    hourFor(sc, avail) {
      // En Rutinas se dibujan pasos de pocos minutos, en lugar de una única franja de fondo.
      if (!this.routinesBg) {
        const cortos = this.entries.some((e) => !e.all_day && e.end && parse(e.end) - parse(e.start) < 5 * 60000);
        return cortos ? 240 : 120;  // 20 px por cada cinco o diez minutos
      }
      const size = window.Prefs?.get(SIZE_KEY, 'normal');
      if (size === 'fit') return Math.round(Math.max(34, Math.min(72, avail / (this.h1 - this.h0))));
      const col = sc.querySelector('.cal-col')?.offsetWidth || 0;
      const phone = window.innerWidth < 768;
      const [min, max] = size === 'tall' ? [96, phone ? 110 : 150] : [72, phone ? 84 : 110];
      return Math.round(Math.max(min, Math.min(max, col / (size === 'tall' ? 1.5 : 2))));
    }

    /* minutos desde medianoche → px dentro de la rejilla (y al revés), según el horario visible */
    y(min) { return (min - this.h0 * 60) / 60 * this.hour; }
    minAt(y) { return y / this.hour * 60 + this.h0 * 60; }

    firstScroll() {
      const [a, b] = this.range(), t = todayIso();
      let m = 7 * 60;
      if (this.routinesBg && t >= iso(a) && t <= iso(b)) { const n = new Date(); m = n.getHours() * 60 + n.getMinutes() - 90; }
      else {
        const timed = this.entries.filter((e) => !e.all_day).map((e) => minutes(e.start));
        if (timed.length) m = Math.min(...timed) - (this.routinesBg ? 30 : 10);
      }
      return Math.max(0, this.y(m));
    }

    iconoCasilla(e) {
      if (e.done && e.kind === 'routine' && !this.routinesBg) {
        return Mov.tick(this.marcada?.key === e.key && performance.now() - this.marcada.inicio < 340 && !Mov.reduce() ? 'is-drawing' : '');
      }
      return icon(e.done ? 'circle-check' : 'circle', 'icon-sm');
    }

    // Un único botón por entrada. Intro abre el editor y Espacio cambia el estado de la casilla.
    casilla(e) {
      if (!this.checks || e.kind === 'event') return '';
      return `<span class="cal-check" data-cal-check="${esc(e.key)}" aria-hidden="true" aria-checked="${e.done}" title="${e.done ? 'Desmarcar' : 'Marcar'}: ${esc(e.title)}">${this.iconoCasilla(e)}</span>`;
    }

    etiqueta(e, cls = '') {
      // En la continuación de un evento de varios días el título está oculto.
      if (cls.includes('is-span') && !cls.includes('is-span-start')) return `aria-label="${esc(this.describe(e))}"`;
      const casilla = this.checks && e.kind !== 'event';
      const ayuda = casilla ? ' Espacio para cambiar el estado. Intro para editar.' : '';
      return `aria-description="${esc(this.describe(e))}${ayuda}"${casilla ? ' aria-keyshortcuts="Space"' : ''}`;
    }

    chip(e, extra = '', cls = '') {
      const n = /is-span-n(\d+)/.exec(cls)?.[1];  // primera pieza de una fila: el título se extiende por sus N días
      const done = (e.done ? ' is-done' : '') + cls;
      const t = e.all_day ? '' : `<span class="cal-time tabular">${e.start.slice(11, 16)}${this.view === 'agenda' && e.end ? `–${e.end.slice(11, 16)}` : ''}</span>`;
      const loc = this.view === 'agenda' && e.location ? `<span class="cal-loc">${icon('map-pin', 'icon-sm')}${esc(e.location)}</span>` : '';
      return `<button type="button" class="cal-chip${done}" data-key="${esc(e.key)}" data-kind="${e.kind}" data-type="${esc(e.type)}" ${extra} style="${tint(e)}${n ? `--span-n:${n};` : ''}"
        ${this.etiqueta(e, cls)}>${this.casilla(e)}${t}<span class="cal-title">${esc(e.title)}</span>${loc}</button>`;
    }

    describe(e) {
      const what = e.kind === 'event' ? KIND_LABEL[e.type] || 'Evento' : e.step ? `${e.routine_title}` : e.kind === 'routine' ? 'Rutina' : e.type === 'idea' ? 'Idea' : 'Tarea';
      const when = e.all_day ? 'todo el día' : `de ${e.start.slice(11, 16)} a ${(e.end || '').slice(11, 16)}`;
      return `${what}: ${e.title}, ${fmtDay(parse(e.start), { weekday: 'long', day: 'numeric', month: 'long' })}, ${when}${e.location ? `, en ${e.location}` : ''}${e.done ? ' (hecho)' : ''}`;
    }

    /* C-6 · Lo que dura varios días se pinta por piezas, una por fila (semana) con los extremos redondeados solo donde
       empieza y acaba; el título va en la primera pieza de cada fila. `col` = columna del día en su fila, `last` = la última. */
    spanCls(e, d, col, last) {
      const ds = daysOf(e);
      if (ds.length < 2) return '';
      const start = d === ds[0] || col === 0, end = d === ds[ds.length - 1] || col === last;
      const n = start ? Math.min(ds.length - ds.indexOf(d), last - col + 1) : 0;
      return ` is-span${start ? ` is-span-start is-span-n${n}` : ''}${end ? ' is-span-end' : ''}`;
    }

    gridHTML() {
      const { start: h0, end: h1 } = typeof this.hoursOpt === 'function' ? this.hoursOpt(this.entries) : this.hoursOpt || hoursPref();
      this.h0 = h0; this.h1 = h1;
      this.hour = this.hour || HOUR;
      const lo = h0 * 60, hi = h1 * 60;
      const [a, b] = this.range();
      const days = [];
      for (let d = new Date(a); +d <= +b; d = addDays(d, 1)) days.push(iso(d));
      const today = todayIso();
      const allDay = Object.fromEntries(days.map((d) => [d, []]));
      const timed = Object.fromEntries(days.map((d) => [d, []]));
      this.entries.forEach((e) => {
        if (e.all_day) daysOf(e).forEach((d) => allDay[d]?.push(e));
        else (timed[e.start.slice(0, 10)] || []).push(e);
      });
      const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
      const cols = days.map((d) => {
        // lo que cae fuera del horario visible no se pinta: se avisa arriba o abajo de la columna
        const before = timed[d].filter((e) => (e.end && e.end.slice(0, 10) === d ? minutes(e.end) : 1440) <= lo);
        const after = timed[d].filter((e) => minutes(e.start) >= hi);
        const visible = timed[d].filter((e) => !before.includes(e) && !after.includes(e));
        // Rutinas de fondo: fuera del reparto en columnas (no quitan ancho a los eventos)
        const fondo = this.routinesBg ? visible.filter((e) => e.kind === 'routine') : [];
        // Los pasos muy cortos también ocupan los 18 px mínimos de su casilla.
        // pila (Rutinas): los pasos seguidos no se reparten en columnas por medir menos que su alto mínimo; cada uno
        // baja lo justo para no tapar al anterior (la hora escrita sigue siendo la suya)
        const laid = layout(visible.filter((e) => !fondo.includes(e)), this.routinesBg || this.pila ? 0 : Math.ceil(20 * 60 / this.hour));
        let piso = -1e9;
        const out = (list, where) => list.length ? `<button type="button" class="cal-out cal-out-${where}" data-key="${esc(list[0].key)}" title="${esc(list.map((e) => `${e.start.slice(11, 16)} ${e.title}`).join('\n'))}"
          aria-label="${list.length} fuera del horario visible (${where === 'top' ? 'antes' : 'después'}): ${esc(list.map((e) => e.title).join(', '))}">${icon(where === 'top' ? 'chevron-up' : 'chevron-down', 'icon-sm')}${list.length}</button>` : '';
        return `<div class="cal-col${d === today ? ' is-today' : ''}${isWeekend(d) ? ' is-weekend' : ''}" data-day="${d}" role="group" aria-label="${esc(fmtDay(parse(d), { weekday: 'long', day: 'numeric', month: 'long' }))}">
          ${fondo.map((e) => {
            const s0 = Math.max(lo, minutes(e.start));
            const endM = Math.min(hi, e.end && e.end.slice(0, 10) === d ? minutes(e.end) : 1440);
            const h = Math.max(10, (endM - s0) / 60 * this.hour - 1);
            return `<div class="cal-ev is-step is-bg${e.done ? ' is-done' : ''}${h < 30 ? ' is-short' : ''}${h < 20 ? ' is-tiny' : ''}" data-key="${esc(e.key)}" data-kind="${e.kind}" data-type="${esc(e.type)}"
              style="top:${this.y(s0)}px;height:${h}px;left:0;width:100%">
              <button type="button" class="cal-ev-main" data-key="${esc(e.key)}" aria-label="${esc(this.describe(e))}">
                <span class="cal-title">${esc(e.title)}</span>${h >= 30 ? `<span class="cal-time tabular">${e.start.slice(11, 16)}</span>` : ''}</button>
              <span class="cal-resize" data-resize="${esc(e.key)}" aria-hidden="true"></span></div>`;
          }).join('')}
          ${laid.map(({ e, col, cols: n }) => {
            const s0 = Math.max(lo, minutes(e.start));
            const endM = Math.min(hi, e.end && e.end.slice(0, 10) === d ? minutes(e.end) : 1440);
            // Dejar una franja de rutina solo si coincide con el evento.
            const inset = col === 0 && fondo.some((r) => r.start < e.end && r.end > e.start) ? 10 : 0;
            let top = this.y(s0);
            const h = Math.max(18, (endM - s0) / 60 * this.hour - 2);
            if (this.pila) { if (n === 1) top = Math.max(top, piso + 1); piso = Math.max(piso, top + h); }
            return `<div class="cal-ev${e.done ? ' is-done' : ''}${h < 40 ? ' is-short' : ''}${h < 26 ? ' is-tiny' : ''}${e.step ? ' is-step' : ''}" data-key="${esc(e.key)}" data-kind="${e.kind}" data-type="${esc(e.type)}"
              style="${tint(e)}top:${top}px;height:${h}px;left:calc(${col / n * 100}% + ${inset + 2}px);width:calc(${100 / n}% - ${inset + 4}px)">
              <button type="button" class="cal-ev-main" data-key="${esc(e.key)}" ${this.etiqueta(e)}>
                ${this.casilla(e)}
                <span class="cal-title">${esc(e.title)}</span>
                <span class="cal-time tabular">${e.start.slice(11, 16)}<span class="cal-fin">–${(e.end || '').slice(11, 16)}</span></span>
                ${e.location ? `<span class="cal-loc">${esc(e.location)}</span>` : ''}</button>
              <span class="cal-resize" data-resize="${esc(e.key)}" aria-hidden="true"></span></div>`;
          }).join('')}
          ${d === today && nowMin >= lo && nowMin <= hi ? `<div class="cal-now" style="top:${this.y(nowMin)}px" aria-hidden="true"><span class="cal-now-label tabular">${hhmm(nowMin)}</span></div>` : ''}
          ${out(before, 'top')}${out(after, 'bottom')}
        </div>`;
      }).join('');
      const head = days.map((d) => {
        const dt = parse(d);
        const inicial = DOW[(dt.getDay() + 6) % 7];
        const corto = fmtDay(dt, { weekday: 'short' }).replace('.', '');
        const nombre = this.followCtx
          ? `<span class="cal-dow cal-inicial">${inicial}</span><span class="cal-dow cal-corto">${corto}</span><span class="cal-dow cal-largo">${fmtDay(dt, { weekday: 'long' })}</span>`
          : `<span class="cal-dow">${this.view === 'week' ? inicial : corto}</span>`;
        return `<button type="button" class="cal-dayhead${d === today ? ' is-today' : ''}" data-goto="${d}" aria-description="Ver el ${esc(fmtDay(dt, { weekday: 'long', day: 'numeric', month: 'long' }))}">
          ${nombre}<span class="cal-dnum tabular">${dt.getDate()}</span></button>`;
      }).join('');
      const alls = days.map((d, i) => `<div class="cal-allday-cell${isWeekend(d) ? ' is-weekend' : ''}" data-day="${d}" data-allday>${spanSort(allDay[d]).map((e) => this.chip(e, '', this.spanCls(e, d, i, days.length - 1))).join('')}</div>`).join('');
      const hours = Array.from({ length: h1 - h0 + 1 }, (_, i) => `<span class="cal-hour tabular${i ? '' : ' is-first'}" style="top:${i * this.hour}px">${h0 + i < 24 && i < h1 - h0 ? hhmm((h0 + i) * 60) : ''}</span>`).join('');
      return `<div class="cal-grid" data-days="${days.length}" style="--days:${days.length};--hour:${this.hour}px;--span:${h1 - h0}">
        <div class="cal-head"><span class="cal-gutter"></span>${head}</div>
        <div class="cal-allday" role="group" aria-label="Todo el día"><span class="cal-gutter"></span>${alls}</div>
        <div class="cal-scroll" tabindex="-1"><div class="cal-hours">${hours}</div><div class="cal-cols">${cols}</div></div>
      </div>`;
    }

    monthHTML() {
      const [a] = this.range();
      const month = this.date.getMonth();
      const today = todayIso();
      const byDay = {};
      // las rutinas se repiten (a menudo cada día): en el mes taparían los eventos; se ven en día, semana y agenda
      this.entries.filter((e) => e.kind !== 'routine').forEach((e) => daysOf(e).forEach((d) => (byDay[d] ||= []).push(e)));
      const narrow = window.matchMedia('(max-width: 767px)').matches;
      let html = `<div class="cal-month"><div class="cal-mhead">${DOW.map((d) => `<span>${d}</span>`).join('')}</div><div class="cal-mgrid">`;
      for (let i = 0; i < 42; i++) {
        const dt = addDays(a, i), d = iso(dt);
        const list = spanSort(byDay[d] || []);
        const max = this.compact ? 2 : 3;
        if (narrow) {  // móvil: puntos de color (el texto no cabe); tocar el día lo abre
          html += `<button type="button" class="cal-mcell cal-mcell-dots${dt.getMonth() !== month ? ' is-out' : ''}${d === today ? ' is-today' : ''}${isWeekend(d) ? ' is-weekend' : ''}" data-goto="${d}"
            aria-label="${esc(fmtDay(dt, { weekday: 'long', day: 'numeric', month: 'long' }))}${list.length ? `: ${list.length} ${list.length === 1 ? 'cosa' : 'cosas'}` : ''}">
            <span class="cal-mnum tabular">${dt.getDate()}</span>
            <span class="cal-mdots" aria-hidden="true">${list.slice(0, 4).map((e) => `<i data-kind="${e.kind}" data-type="${esc(e.type)}" style="${tint(e)}"${e.done ? ' class="is-done"' : ''}></i>`).join('')}${list.length > 4 ? `<b class="tiny">+${list.length - 4}</b>` : ''}</span></button>`;
          continue;
        }
        html += `<div class="cal-mcell${dt.getMonth() !== month ? ' is-out' : ''}${d === today ? ' is-today' : ''}${isWeekend(d) ? ' is-weekend' : ''}" data-day="${d}" data-allday>
          <button type="button" class="cal-mnum tabular" data-goto="${d}" aria-label="Ver el ${esc(fmtDay(dt, { weekday: 'long', day: 'numeric', month: 'long' }))}">${dt.getDate()}</button>
          ${list.slice(0, max).map((e) => this.chip(e, '', this.spanCls(e, d, i % 7, 6))).join('')}
          ${list.length > max ? `<button type="button" class="cal-more tiny" data-goto="${d}">+${list.length - max} más</button>` : ''}</div>`;
      }
      return html + '</div></div>';
    }

    /* Agenda: los bloques de cada rutina (a menudo una docena al día) van plegados en una línea con su horario y lo
       hecho, en el sitio del primero; se despliegan con un toque. Así los eventos del día no se pierden entre ellos. */
    agendaItems(list) {
      const groups = {};
      list.forEach((e) => { if (e.kind === 'routine' && e.routine_id) (groups[e.routine_id] ||= []).push(e); });
      const shown = new Set();
      return list.map((e) => {
        const g = e.kind === 'routine' && e.routine_id ? groups[e.routine_id] : null;
        if (!g || g.length < 3 || this.compact) return `<li>${this.chip(e)}</li>`;
        if (shown.has(e.routine_id)) return '';
        shown.add(e.routine_id);
        const timed = g.filter((x) => !x.all_day);
        const span = timed.length ? `${timed[0].start.slice(11, 16)}–${(timed[timed.length - 1].end || timed[timed.length - 1].start).slice(11, 16)}` : '';
        const done = g.filter((x) => x.done).length;
        return `<li><details class="cal-agroup" data-kind="routine"><summary>${icon('repeat', 'icon-sm')}
            <span class="cal-agroup-title">${esc(e.routine_title || e.title)}</span>
            <span class="tiny muted tabular">${plural(g.length, 'bloque')}${span ? ` · ${span}` : ''} · ${done}/${g.length} ${g.length === 1 ? 'hecho' : 'hechos'}</span>
            ${icon('chevron-down', 'icon-sm cal-agroup-chev')}</summary>
          <ul class="cal-alist">${g.map((x) => `<li>${this.chip(x)}</li>`).join('')}</ul></details></li>`;
      }).join('');
    }

    agendaHTML() {
      const [a, b] = this.range();
      const byDay = {};
      this.entries.forEach((e) => (byDay[e.start.slice(0, 10)] ||= []).push(e));
      const out = [];
      let empty = 0;
      const gap = () => { if (empty && !this.compact) out.push(`<p class="cal-agap tiny subtle">${empty === 1 ? 'Un día libre' : `${empty} días libres`}</p>`); empty = 0; };
      for (let d = new Date(a); +d <= +b; d = addDays(d, 1)) {
        const k = iso(d), list = (byDay[k] || []).sort((x, y) => (y.all_day - x.all_day) || x.start.localeCompare(y.start));
        const isToday = k === todayIso();
        if (!list.length && !isToday) { empty++; continue; }
        gap();
        out.push(`<section class="cal-aday${isToday ? ' is-today' : ''}" data-day="${k}">
          <h3 class="cal-ahead"><button type="button" class="cal-adate" data-goto="${k}" aria-label="Ver el ${esc(fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' }))}">
            <span class="cal-adnum tabular">${d.getDate()}</span><span class="cal-adow">${esc(`${fmtDay(d, { weekday: 'short' })} · ${fmtDay(d, { month: 'short' })}`.replace(/\./g, ''))}</span></button></h3>
          ${list.length ? `<ul class="cal-alist">${this.agendaItems(list)}</ul>` : '<p class="cal-anone tiny subtle">Nada hoy</p>'}</section>`);
      }
      if (out.length) gap();
      return `<div class="cal-agenda">${out.join('') || `<p class="small muted">Nada en los próximos ${this.days} días.</p>`}</div>`;
    }

    entry(key) { return this.entries.find((e) => e.key === key); }

    /* ---------- Escrituras ---------- */
    async save(e, start, end, allDay) {
      try {
        if (e.kind === 'event') {
          await api(`/api/calendar/events/${e.id}`, { method: 'PATCH', body: { start, end, all_day: allDay } });
        } else if (e.kind === 'task') {
          const dur = !allDay && end ? Math.max(15, Math.round((parse(end) - parse(start)) / 60000)) : 0;
          await api(`/api/items/${e.item_id}`, { method: 'PATCH', body: { due_date: start.slice(0, 10), due_time: allDay ? '' : start.slice(11, 16), ...(allDay ? {} : { duration_min: dur }) } });
        } else if (e.kind === 'routine') {
          if (start.slice(0, 10) !== e.day) toast('Una rutina se repite: aquí solo cambia su hora', { type: 'info' });
          const dur = !allDay && end ? Math.max(5, Math.round((parse(end) - parse(start)) / 60000)) : 0;
          await api(`/api/items/${e.item_id}`, { method: 'PATCH', body: { due_time: allDay ? '' : start.slice(11, 16), ...(allDay ? {} : { duration_min: dur }) } });
        }
      } catch { /* api() avisa */ }
      refreshAll();
    }

    async toggle(e) {
      e.done = !e.done;
      this.marcada = e.done && e.kind === 'routine' && !this.routinesBg ? { key: e.key, inicio: performance.now() } : null;
      this.render();
      try {
        if (e.kind === 'routine') await api(`/api/routines/${e.item_id}/check`, { method: 'POST', body: { day: e.day, done: e.done } });
        else await api(`/api/items/${e.item_id}`, { method: 'PATCH', body: { done: e.done } });
        if (e.done && e.kind === 'routine') toast('Hecha · suma a la racha', { type: 'info', duration: 1600 });
      } catch { e.done = !e.done; this.render(); }
      refreshAll();
    }

    /* ---------- Gestos ---------- */
    pointToSlot(x, y) {
      const cols = [...this.el.querySelectorAll('.cal-col')];
      const col = cols.find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; }) || null;
      if (!col) return null;
      const r = col.getBoundingClientRect();
      return { day: col.dataset.day, min: snap(Math.max(this.h0 * 60, Math.min(this.h1 * 60 - SNAP, this.minAt(y - r.top)))) };
    }
    pointToDay(x, y) {
      const cell = document.elementsFromPoint(x, y).find((n) => n.matches?.('[data-allday]'));
      return cell?.dataset.day || null;
    }

    onPointerDown(ev) {
      if (ev.button !== 0 || ev.target.closest('[data-cal-check], [data-goto], .cal-out, .cal-inline')) return;  // .cal-inline: «Más…» lo volvía a crear
      const resize = ev.target.closest('[data-resize]');
      const evEl = ev.target.closest('.cal-ev, .cal-chip');
      const colEl = ev.target.closest('.cal-col');
      const alldayEl = ev.target.closest('[data-allday]');
      if (!resize && !evEl && !colEl && !alldayEl) return;
      if (this.noCreate && !resize && !evEl) return;
      const touch = ev.pointerType === 'touch';
      const start = { x: ev.clientX, y: ev.clientY, t: Date.now() };
      let mode = null, timer = null, moved = false, ghost = null, lift = null;
      const e = evEl || resize ? this.entry((resize || evEl).dataset.key || resize.dataset.resize) : null;
      if (e?.recurring) return;  // una clase que se repite: se cambia en su editor (toda la serie), no arrastrando un día
      const begin = () => {
        if (resize) mode = 'resize';
        else if (e) mode = 'move';
        else if (colEl) mode = 'create';
        else mode = 'create-day';
        this.el.classList.add('is-dragging');
        if (touch) navigator.vibrate?.(10);
      };
      if (touch) timer = setTimeout(begin, 380); else begin();
      const slot0 = this.pointToSlot(ev.clientX, ev.clientY);
      const onMove = (m) => {
        const dx = m.clientX - start.x, dy = m.clientY - start.y;
        if (!mode) { if (Math.hypot(dx, dy) > 8) { clearTimeout(timer); cleanup(); } return; }  // con el dedo: desplazamiento normal
        if (Math.hypot(dx, dy) < 4 && !moved) return;
        moved = true;
        m.preventDefault();
        const slot = this.pointToSlot(m.clientX, m.clientY);
        if (mode === 'move' && e) {
          lift ||= liftGhost(evEl, start.x, start.y);
          lift.follow(m.clientX, m.clientY);
        }
        if (mode === 'move' && e && !e.all_day && slot) {
          const dur = (parse(e.end || e.start) - parse(e.start)) / 60000 || 60;
          const grab = minutes(e.start) + 0;
          const off = slot0 ? slot0.min - grab : 0;
          const s = snap(slot.min - off);
          ghost = { start: at(slot.day, s), end: at(slot.day, s + dur), all_day: false };
          lift.time(this.dropMark(ghost));
        } else if (mode === 'move' && e) {  // chip de todo el día (o de mes): a otro día
          const day = this.pointToDay(m.clientX, m.clientY);
          if (slot && !day) {
            ghost = { start: at(slot.day, slot.min), end: at(slot.day, slot.min + 60), all_day: false };
            lift.time(this.dropMark(ghost));
          } else if (day) {
            this.dropMark(null);
            const shift = (parse(day) - parse(e.start.slice(0, 10))) / DAY_MS;
            ghost = e.all_day ? { start: day, end: e.end ? iso(addDays(parse(e.end), shift)) : null, all_day: true }
              : { start: day + e.start.slice(10), end: e.end ? iso(addDays(parse(e.end), shift)) + e.end.slice(10) : null, all_day: false };
          }
          this.el.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop'));
          if (day) this.el.querySelector(`[data-allday][data-day="${day}"]`)?.classList.add('is-drop');
        } else if (mode === 'resize' && e && slot) {
          const s = minutes(e.start);
          ghost = { start: e.start, end: at(e.start.slice(0, 10), Math.max(s + SNAP, slot.min + SNAP)), all_day: false };
          this.preview(e, ghost);
        } else if (mode === 'create' && slot0 && slot) {
          const a = Math.min(slot0.min, slot.min), b = Math.max(slot0.min, slot.min) + SNAP;
          ghost = { start: at(slot0.day, a), end: at(slot0.day, b) };
          this.selection(slot0.day, a, b);
        }
      };
      const onUp = async (u) => {
        clearTimeout(timer);
        cleanup();
        this.el.classList.remove('is-dragging');
        const dropCell = this.el.querySelector('.is-drop');
        this.el.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop'));
        if (!mode) return;
        if (u.type === 'pointercancel') ghost = null;  // Esc o gesto interrumpido: no se guarda nada
        if (lift) {  // aterriza en la marca (o en el día), y el evento ya está allí cuando el fantasma se va
          const mark = ghost && this.el.querySelector('.cal-drop');
          let to, placed = false;
          if (mark && !e.all_day && evEl.classList.contains('cal-ev')) {  // el bloque ya en su franja nueva
            this.preview(e, ghost);
            to = evEl.getBoundingClientRect();
            placed = true;
          } else if (mark) to = mark.getBoundingClientRect();
          else if (ghost && dropCell && evEl.classList.contains('cal-chip')) {  // ficha a otro día: se coloca ya allí
            dropCell.insertBefore(evEl, dropCell.querySelector(':scope > .cal-more'));
            to = evEl.getBoundingClientRect();
            placed = true;
          } else if (ghost && dropCell) {
            const c = dropCell.getBoundingClientRect();
            to = { left: c.left + 3, top: c.top + 3, width: c.width - 6, height: 22 };
          }
          if (placed) evEl.classList.remove('is-origin');  // ya está en su sitio nuevo: asoma bajo el fantasma que se funde
          this.dropMark(null);
          await lift.land(to);
        }
        if (moved && ghost && e && (mode === 'move' || mode === 'resize')) { this.save(e, ghost.start, ghost.end, ghost.all_day); return; }
        if (moved && mode === 'create' && ghost) { this.createAt(ghost.start, ghost.end, false); return; }
        if (!moved && e) { u.preventDefault(); openEditor(e, this); return; }
        if (!moved && mode === 'create' && slot0) { this.createAt(at(slot0.day, slot0.min), at(slot0.day, slot0.min + 60), false); return; }
        if (!moved && mode === 'create-day' && alldayEl && this.onGoto && this.view === 'month') { this.onGoto(alldayEl.dataset.day); return; }  // /calendario: el hueco de un día abre su ventana
        if (!moved && mode === 'create-day' && alldayEl) this.createAt(alldayEl.dataset.day, null, true);
      };
      // Esc durante el arrastre: vuelve a su sitio sin cambiar nada
      const onKey = (k) => {
        if (k.key !== 'Escape' || !moved) return;
        k.preventDefault(); k.stopPropagation();
        const resizing = mode === 'resize' && ghost;
        onUp({ type: 'pointercancel', preventDefault() {} });
        this.el.querySelector('.cal-sel')?.remove();
        if (resizing) refreshAll();  // un cambio de tamaño a medias se deshace repintando
      };
      window.addEventListener('keydown', onKey, true);
      // Con el dedo, tras la pulsación larga el gesto es un arrastre: no se desplaza la página
      const noScroll = (t) => { if (mode) t.preventDefault(); };
      if (touch) window.addEventListener('touchmove', noScroll, { passive: false });
      const cleanup = () => {
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('touchmove', noScroll);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      if (!touch) ev.preventDefault();
    }

    preview(e, g) {
      const node = this.el.querySelector(`.cal-ev[data-key="${CSS.escape(e.key)}"]`);
      const col = this.el.querySelector(`.cal-col[data-day="${g.start.slice(0, 10)}"]`);
      if (!node || !col) return;
      if (node.parentElement !== col) col.appendChild(node);
      node.style.top = `${this.y(minutes(g.start))}px`;
      node.style.height = `${Math.max(18, (minutes(g.end) - minutes(g.start)) / 60 * this.hour - 2)}px`;
      node.style.left = '2px';
      node.style.width = 'calc(100% - 4px)';
      node.querySelector('.cal-time').textContent = `${g.start.slice(11, 16)}–${g.end.slice(11, 16)}`;
      node.classList.add('is-moving');
    }

    // Marca de destino de un arrastre: el hueco donde caerá, con su hora; se desliza de una franja a otra
    dropMark(g) {
      let mark = this.el.querySelector('.cal-drop');
      const col = g && this.el.querySelector(`.cal-col[data-day="${g.start.slice(0, 10)}"]`);
      if (!col) { mark?.remove(); return; }
      const top = this.y(minutes(g.start));
      const height = Math.max(18, (minutes(g.end) - minutes(g.start)) / 60 * this.hour - 2);
      if (!mark || mark.parentElement !== col) {
        mark?.remove();
        col.insertAdjacentHTML('beforeend', '<div class="cal-drop" aria-hidden="true"></div>');
        mark = col.querySelector('.cal-drop');
        mark.style.transition = 'none';  // al cambiar de día aparece ya en su hora, sin venir desde arriba
        mark.style.translate = `0 ${top}px`;
        void mark.offsetHeight;
        mark.style.transition = '';
      }
      mark.style.height = `${height}px`;
      mark.style.translate = `0 ${top}px`;
      return `${g.start.slice(11, 16)}–${g.end.slice(11, 16)}`;
    }

    selection(day, a, b) {
      this.el.querySelector('.cal-sel')?.remove();
      const col = this.el.querySelector(`.cal-col[data-day="${day}"]`);
      col?.insertAdjacentHTML('beforeend', `<div class="cal-sel" style="top:${this.y(a)}px;height:${(b - a) / 60 * this.hour}px"><span class="tabular">${hhmm(a)}–${hhmm(b)}</span></div>`);
    }

    // Crear donde se ha hecho clic o se ha arrastrado: la franja queda marcada y se abre el formulario único
    createAt(start, end, allDay) {
      if (!allDay) this.selection(start.slice(0, 10), minutes(start), minutes(end));
      openCreator({ start, end, all_day: allDay }, this);
      const quitar = () => this.el.querySelector('.cal-sel')?.remove();
      document.querySelector('dialog.cal-form:last-of-type')?.addEventListener('close', quitar, { once: true });
    }

    /* Soltar una tarea o idea (arrastrada desde una lista) → bloque de tiempo enlazado */
    onDragOver(ev) {
      if (!dragItem) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      const slot = this.pointToSlot(ev.clientX, ev.clientY);
      const day = slot ? null : this.pointToDay(ev.clientX, ev.clientY);
      this.el.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop'));
      if (slot) this.selection(slot.day, slot.min, slot.min + 60);
      else if (day) this.el.querySelector(`[data-allday][data-day="${day}"]`)?.classList.add('is-drop');
    }
    async onDrop(ev) {
      if (!dragItem) return;
      ev.preventDefault();
      const id = dragItem;
      dragItem = null;
      this.el.querySelector('.cal-sel')?.remove();
      this.el.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop'));
      const slot = this.pointToSlot(ev.clientX, ev.clientY);
      const day = slot ? slot.day : this.pointToDay(ev.clientX, ev.clientY);
      if (!day) return;
      await scheduleItem(id, day, slot ? hhmm(slot.min) : '', 60);
    }

    onClick(ev) {
      const check = ev.target.closest('[data-cal-check]');
      if (check) { ev.preventDefault(); ev.stopPropagation(); const e = this.entry(check.dataset.calCheck); if (e) this.toggle(e); return; }
      const go = ev.target.closest('[data-goto]');
      if (go && this.onGoto) { this.onGoto(go.dataset.goto); return; }
      if (go && !this.compact) { this.date = parse(go.dataset.goto); this.view = 'day'; this.load(); return; }
      if (go && this.compact) { location.href = `/calendario?dia=${go.dataset.goto}`; return; }
      const outside = ev.target.closest('.cal-out');  // aviso «fuera del horario»: abre lo que tapa
      if (outside) { const e = this.entry(outside.dataset.key); if (e) openEditor(e, this); return; }
      const chip = ev.target.closest('.cal-chip, .cal-ev-main');
      if (chip && ev.detail === 0) { const e = this.entry(chip.dataset.key); if (e) openEditor(e, this); }  // teclado (Enter/Espacio)
    }

    onKey(ev) {
      const t = ev.target;
      if (/^(input|textarea|select)$/i.test(t.tagName) || t.isContentEditable || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === ' ' && t.closest('.cal-chip, .cal-ev-main')) {
        const e = this.entry(t.closest('[data-key]').dataset.key);
        if (e && e.kind !== 'event') { ev.preventDefault(); this.toggle(e); }
      }
    }
  }

  /* Arrastrar con peso, como sortable.js: el evento se levanta en un fantasma que sigue al puntero (con muelle y ladeo
     según la velocidad), su sitio queda marcado y, al soltar, aterriza en la marca de destino. */
  function liftGhost(src, x0, y0) {
    const r = src.getBoundingClientRect();
    const g = src.cloneNode(true);
    g.removeAttribute('id');
    g.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    g.classList.remove('is-moving', 'is-now', 'is-drop');
    g.classList.add('cal-ghost');
    g.setAttribute('aria-hidden', 'true');
    Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    document.body.appendChild(g);
    window.Sonido?.play('coger');
    src.classList.add('is-origin');
    const dx = x0 - r.left, dy = y0 - r.top;
    const calm = !window.Mov || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const easing = getComputedStyle(document.documentElement).getPropertyValue('--spring').trim() || 'ease-out';
    let lean = null, vx = 0, lastX = x0, lastT = performance.now(), leanT = 0;
    if (!calm) {
      lean = Mov.spring({ k: 180, c: 16, eps: 0.05, onUpdate: (v) => g.style.setProperty('--lean', `${v.toFixed(2)}deg`) });
      g.animate([{ scale: '1', boxShadow: 'var(--shadow-1)' }, { scale: '1.04' }], { duration: 320, easing });
    }
    const done = () => { lean?.stop(); clearTimeout(leanT); g.remove(); src.classList.remove('is-origin'); };
    return {
      follow(x, y) {
        g.style.translate = `${x - dx - r.left}px ${y - dy - r.top}px`;
        if (!lean) return;
        const now = performance.now(), dt = Math.max(8, now - lastT);
        vx = 0.7 * vx + 0.3 * ((x - lastX) / dt * 1000);
        lastX = x; lastT = now;
        lean.to(Math.max(-7, Math.min(7, vx * 0.008)));
        clearTimeout(leanT);
        leanT = setTimeout(() => { vx = 0; lean?.to(0); }, 90);
      },
      // Vuela a `to` (el rectángulo de pantalla donde ya está el evento) o, sin él, de vuelta a su sitio, y se funde
      // con él al llegar. Solo translate, scale y opacidad (regla de movimiento de DESIGN.md).
      async land(to = r) {
        window.Sonido?.play('soltar');
        lean?.stop();
        clearTimeout(leanT);
        if (!calm) {
          const sx = to.width / r.width, sy = to.height / r.height;
          g.style.transformOrigin = '0 0';
          await g.animate([
            { translate: g.style.translate || '0 0', scale: '1.04', opacity: 0.97 },
            { opacity: 0.97, offset: 0.7 },
            { translate: `${to.left - r.left}px ${to.top - r.top}px`, scale: `${sx} ${sy}`, rotate: '0deg', opacity: 0 },
          ], { duration: 280, easing, fill: 'forwards' }).finished.catch(() => {});
        }
        done();
      },
      drop: done,
      // La hora a la que caerá, escrita en el propio fantasma (la marca de debajo solo enseña el hueco)
      time(text) { const t = g.querySelector('.cal-time'); if (t && text) t.textContent = text; },
    };
  }

  function isWeekend(day) { const g = parse(day).getDay(); return g === 0 || g === 6; }

  // Columnas para entradas que se solapan en un día
  function layout(list, minutosMinimos) {
    const items = [...list].sort((a, b) => a.start.localeCompare(b.start) || (b.end || '').localeCompare(a.end || ''));
    const out = [];
    let group = [], groupEnd = '';
    const flush = () => {
      const cols = [];
      group.forEach((g) => {
        let c = cols.findIndex((endAt) => endAt <= g.e.start);
        if (c < 0) { c = cols.length; cols.push(''); }
        cols[c] = g.fin;
        g.col = c;
      });
      group.forEach((g) => { g.cols = cols.length; out.push(g); });
      group = [];
    };
    items.forEach((e) => {
      if (group.length && e.start >= groupEnd) flush();
      const minimo = minutosMinimos ? at(e.day, minutes(e.start) + minutosMinimos) : e.start;
      const fin = e.end > minimo ? e.end : minimo;
      group.push({ e, fin });
      if (fin > groupEnd) groupEnd = fin;
    });
    if (group.length) flush();
    return out;
  }

  function refreshAll() {
    instances.forEach((c) => { if (c.el.isConnected) c.load(); else instances.delete(c); });
    if (window.Items?.state?.loaded) Items.load();
    document.dispatchEvent(new CustomEvent('calendar:refresh'));  // lo que pinta el calendario fuera de una rejilla (calendario-dia.js)
  }
  // Cambios hechos en otra pestaña (o en la lista de tareas de esta página)
  onDataChange(/^\/api\/(calendar|items|routines|inbox|capture)/, refreshAll);

  /* ---------- Programar una tarea (bloque de tiempo) ---------- */
  async function scheduleItem(id, day, time, dur = 60) {
    const it = window.Items?.get(id);
    try {
      await api(`/api/items/${id}`, { method: 'PATCH', body: { due_date: day, due_time: time, ...(time ? { duration_min: dur } : {}) } });
      toast(time ? `Bloque de ${dur} min el ${fmtDay(parse(day), { weekday: 'long', day: 'numeric' })} a las ${time}` : 'Con fecha', { type: 'info', duration: 2200 });
    } catch { return; }
    refreshAll();
    return it;
  }
  document.addEventListener('dragstart', (e) => {
    const src = e.target.closest?.('[data-cal-drag-item]');
    if (!src) return;
    dragItem = Number(src.dataset.calDragItem);
    e.dataTransfer.setData('text/plain', src.textContent.trim());
    e.dataTransfer.effectAllowed = 'move';
  });
  document.addEventListener('dragend', () => { dragItem = null; document.querySelectorAll('.cal-sel').forEach((n) => n.remove()); });

  /* ---------- Formulario único (crear y editar), el mismo en todo el calendario ----------
     Lo abren: pulsar o arrastrar en una franja, el hueco de todo el día, la ventana del día, «C» / «N» en /calendario y
     pulsar algo que ya existe. Diseño de Referencia/Calendario: píldora con el tipo y el día, título grande, tarjeta de
     cuándo y filas con icono (tipo, dónde va, lugar, aviso) y notas. Al crear, el título se lee mientras se escribe
     («examen de física 9:00 2h @gabd», /api/calendar/dia/crear en seco): rellena hora, tipo y asignatura que no hayas
     tocado tú, y se guarda el título limpio. Crear una tarea va a /api/items (con fecha y, si la hay, hora). */
  const NEW_TYPES = ['evento', 'examen', 'entrega', 'clase', 'tarea'];
  const TYPE_LABEL = { ...KIND_LABEL, tarea: 'Tarea', idea: 'Idea', rutina: 'Rutina' };
  const AVISOS = [[-1, 'Según su tipo'], [0, 'A la hora'], [15, '15 min antes'], [60, '1 h antes'], [1440, '1 día antes']];
  const shortDay = (d) => parse(d).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');

  function openEditor(e, cal) {
    const isEvent = e.kind === 'event';
    const isNew = !!e.isNew;
    const day = e.start.slice(0, 10), t0 = e.all_day ? '09:00' : e.start.slice(11, 16), t1 = e.all_day ? '10:00' : (e.end || '').slice(11, 16) || '10:00';
    // Todo el día: el fin guardado es exclusivo; en el formulario se muestra el último día
    const lastDay = e.all_day && e.end && e.end.length === 10 && e.end > day ? iso(addDays(parse(e.end), -1)) : day;
    const editable = isEvent || isNew;  // título, tipo, dónde y lugar; de una tarea o rutina existente solo el cuándo y el aviso
    const tipos = isNew ? NEW_TYPES : Object.keys(KIND_LABEL).filter((k) => k !== 'bloque' || e.type === 'bloque');
    let tipo = isEvent || isNew ? (tipos.includes(e.type) ? e.type : 'evento') : e.type;
    const what = () => (isNew ? `Nuevo ${TYPE_LABEL[tipo].toLowerCase()}` : e.kind === 'routine' ? 'Rutina' : TYPE_LABEL[tipo] || 'Tarea');
    const nombre = isNew ? 'Nuevo evento' : what();  // nombre accesible fijo de la ventana
    const aviso = e.reminder_min ?? (isNew && window.Rapido ? Rapido.defaults.get('eventos', 'aviso', -1) : -1);
    const dlg = document.createElement('dialog');
    dlg.className = 'modal modal-formulario cal-form cal-editor';
    dlg.setAttribute('aria-label', nombre);
    dlg.innerHTML = `<form class="cal-form-body" id="calEdForm" autocomplete="off">
        <div class="cal-form-head">
          <span class="cal-form-pill" data-pill data-kind="${tipo === 'tarea' || !isEvent && !isNew ? 'task' : 'event'}" data-type="${esc(tipo)}"><i class="choice-dot" aria-hidden="true"></i><span data-pill-text></span></span>
          <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button>
        </div>
        ${editable ? `<label class="sr-only" for="calEdTitle">Título</label>
          <input id="calEdTitle" name="title" class="cal-form-title" maxlength="300" required placeholder="Añade un título…" value="${esc(e.title || '')}">`
          : `<p class="cal-form-title is-static">${e.routine_title ? `<span class="tiny muted">${esc(e.routine_title)} ›</span> ` : ''}${esc(e.title)}${e.repeat_text ? `<span class="tiny muted"> · ${esc(e.repeat_text)}</span>` : ''}</p>`}
        ${isNew ? '<p class="cal-form-hint small" data-hint aria-live="polite" hidden></p>' : ''}
        <div class="cal-form-when">
          <span class="cal-form-ico" aria-hidden="true">${icon('clock', 'icon-sm')}</span>
          <div class="cal-form-when-body">
            <div class="cal-form-line">
              <label class="sr-only" for="calEdDay">${e.kind === 'routine' ? 'Día (solo este)' : 'Día'}</label>
              <input id="calEdDay" name="day" type="date" class="input input-sm" value="${e.recurring ? e.series_start.slice(0, 10) : day}" ${e.kind === 'routine' ? 'disabled' : ''} ${e.recurring ? 'title="Primer día de la serie"' : ''}>
              <span class="cal-form-times" data-timed>
                <label class="sr-only" for="calEdT0">Empieza</label><input id="calEdT0" name="t0" type="time" class="input input-sm" step="300" value="${t0}">
                <span class="muted" aria-hidden="true">–</span>
                <label class="sr-only" for="calEdT1">Termina</label><input id="calEdT1" name="t1" type="time" class="input input-sm" step="300" value="${t1}">
              </span>
              ${isEvent || isNew ? `<span class="cal-form-times" data-allday-only><label class="tiny muted" for="calEdDayEnd">hasta el</label><input id="calEdDayEnd" name="day_end" type="date" class="input input-sm" value="${lastDay}"></span>` : ''}
            </div>
            <div class="cal-form-line is-end">
              <span class="tiny muted tabular" data-dur-live aria-live="polite"></span>
              <span class="grow"></span>
              <label class="switch-row small"><span>Todo el día</span><input type="checkbox" class="switch" name="all_day" ${e.all_day ? 'checked' : ''}></label>
            </div>
          </div>
        </div>
        ${e.recurring ? `<p class="tiny muted">${icon('repeat', 'icon-sm')} ${esc(e.repeat_text || 'Se repite')}${e.repeat_until ? ` hasta el ${esc(e.repeat_until.split('-').reverse().join('/'))}` : ''}. Los cambios valen para todos los días.</p>` : ''}
        <div class="cal-form-rows">
          ${editable ? `<div class="cal-form-row"><span class="cal-form-ico" aria-hidden="true">${icon('palette', 'icon-sm')}</span>
            <div class="cal-form-tipos" role="radiogroup" aria-label="Tipo">${tipos.map((k) => `<label class="cal-form-tipo" data-kind="${k === 'tarea' ? 'task' : 'event'}" data-type="${k}" title="${TYPE_LABEL[k]}">
              <input type="radio" name="kind" value="${k}" ${tipo === k ? 'checked' : ''}><i class="choice-dot" aria-hidden="true"></i><span>${TYPE_LABEL[k]}</span></label>`).join('')}</div></div>` : ''}
          ${editable && window.Ctx ? `<div class="cal-form-row"><span class="cal-form-ico" aria-hidden="true">${icon('layers', 'icon-sm')}</span><label class="cal-form-label" for="calEdWhere">Dónde va</label>
            <select id="calEdWhere" name="where" class="select input-sm cal-form-select"></select></div>` : ''}
          ${editable ? `<div class="cal-form-row" data-solo-evento><span class="cal-form-ico" aria-hidden="true">${icon('map-pin', 'icon-sm')}</span>
            <label class="sr-only" for="calEdLoc">Lugar</label><input id="calEdLoc" name="location" class="cal-form-plain" maxlength="300" value="${esc(e.location || '')}" placeholder="Añadir ubicación o enlace de videollamada…"></div>` : ''}
          <div class="cal-form-row"><span class="cal-form-ico" aria-hidden="true">${icon('bell', 'icon-sm')}</span><label class="cal-form-label" for="calEdAviso">Aviso</label>
            <select id="calEdAviso" name="reminder" class="select input-sm cal-form-select">${AVISOS.map(([v, l]) => `<option value="${v}" ${aviso === v || (v === -1 && ![0, 15, 60, 1440].includes(aviso)) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        </div>
        ${editable ? `<label class="sr-only" for="calEdNotes">Notas</label><textarea id="calEdNotes" name="notes" class="textarea cal-form-notes" rows="3" maxlength="20000" placeholder="Notas o descripción…">${esc(e.notes || '')}</textarea>` : ''}
        ${e.source && e.source !== 'panel' ? `<p class="tiny muted">${icon('refresh-cw', 'icon-sm')} Llegó desde ${e.source === 'icloud' ? 'iCloud' : 'el ESP32'}; los cambios se sincronizan.</p>` : ''}
      </form>
      <div class="modal-footer cal-form-foot">
        <span class="tiny muted cal-form-esc hide-mobile"><kbd>Esc</kbd> para cerrar</span>
        ${!isNew && isEvent ? `<button type="button" class="btn btn-ghost btn-sm cal-form-del" data-del>${icon('trash-2', 'icon-sm')}${e.recurring ? 'Borrar la serie' : 'Borrar'}</button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-dup aria-label="Duplicar" title="Duplicar (crea una copia; puedes cambiarle el día)">${icon('copy', 'icon-sm')}</button>` : ''}
        ${!isEvent && !isNew ? `<a class="btn btn-ghost btn-sm" href="${e.step ? `/rutinas?dia=${e.day}` : `/tareas?item=${e.item_id}`}">${icon('external-link', 'icon-sm')}Abrir</a>
          <button type="button" class="btn btn-ghost btn-sm" data-check>${icon(e.done ? 'rotate-ccw' : 'check', 'icon-sm')}${e.done ? 'Desmarcar' : 'Hecha'}</button>` : ''}
        <span class="spacer"></span>
        <button type="button" class="btn btn-ghost" data-close>Cancelar</button>
        <button type="submit" form="calEdForm" class="btn btn-primary" data-guardar></button>
      </div>`;
    document.body.appendChild(dlg);
    wireAllDialogs();
    const f = dlg.querySelector('form');
    if (f.where) Ctx.fillWhere(f.where, isNew && !e.contexto && !e.asignatura_id && !e.proyecto_id ? { contexto: Ctx.forNew() } : e);
    const toMin = (v) => (v ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5)) : 0);
    const fmtDur = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
    // Píldora, botón de guardar y lo que solo tiene un evento: siguen al tipo y al día
    const paintTipo = () => {
      const pill = dlg.querySelector('[data-pill]');
      pill.dataset.type = tipo;
      pill.dataset.kind = tipo === 'tarea' || (!isEvent && !isNew) ? 'task' : 'event';
      dlg.querySelector('[data-pill-text]').textContent = `${what()} · ${shortDay(f.day.value || day)}`;
      dlg.querySelector('[data-guardar]').textContent = isNew ? `Guardar ${TYPE_LABEL[tipo].toLowerCase()}` : 'Guardar';
      dlg.querySelectorAll('[data-solo-evento]').forEach((n) => { n.hidden = tipo === 'tarea'; });
    };
    const syncTimed = () => {
      dlg.querySelectorAll('[data-timed]').forEach((n) => { n.hidden = f.all_day.checked; });
      dlg.querySelectorAll('[data-allday-only]').forEach((n) => { n.hidden = !f.all_day.checked || tipo === 'tarea'; });
      paintDur();
    };
    // Cambiar el inicio mueve también el fin (se conserva la duración)
    let dur = Math.max(15, toMin(t1) - toMin(t0)) || 60;
    const live = dlg.querySelector('[data-dur-live]');
    function paintDur() {
      const d = toMin(f.t1.value) - toMin(f.t0.value);
      live.textContent = f.all_day.checked ? (tipo === 'tarea' ? 'Sin hora' : '') : d > 0 ? fmtDur(d) : '';
    }
    const tocado = { tiempo: !isNew, tipo: !isNew || !!e.type && e.type !== 'evento', donde: !isNew || !!(e.asignatura_id || e.proyecto_id) };
    f.all_day.addEventListener('change', () => { tocado.tiempo = true; syncTimed(); });
    f.t0.addEventListener('change', () => { tocado.tiempo = true; if (f.t0.value) f.t1.value = hhmm(Math.min(1439, toMin(f.t0.value) + dur)); paintDur(); });
    f.t1.addEventListener('change', () => { tocado.tiempo = true; const d = toMin(f.t1.value) - toMin(f.t0.value); if (d > 0) dur = d; paintDur(); });
    f.day.addEventListener('change', () => { if (f.day_end && f.day_end.value < f.day.value) f.day_end.value = f.day.value; paintTipo(); if (isNew) leer(); });
    f.where?.addEventListener('change', () => { tocado.donde = true; });
    dlg.querySelectorAll('input[name=kind]').forEach((r) => r.addEventListener('change', () => { tipo = r.value; tocado.tipo = true; paintTipo(); syncTimed(); if (isNew) leer(); }));
    paintTipo();
    syncTimed();

    // Al crear: lo que dice el título (hora, tipo, asignatura) rellena lo que no hayas tocado
    let leido = null;
    const hint = dlg.querySelector('[data-hint]');
    const leer = isNew && window.Rapido ? Rapido.preview(async () => {
      const texto = f.title.value.trim();
      if (!texto) return null;
      return api('/api/calendar/dia/crear', { method: 'POST', body: { fecha: f.day.value || day, texto, tipo: tocado.tipo ? tipo : null, dry_run: true }, quiet: true }).catch(() => null);
    }, (r) => {
      leido = r && r.status === 'success' ? r : null;
      const chips = [];
      if (leido && !leido.all_day && !tocado.tiempo) {
        f.all_day.checked = false;
        f.t0.value = leido.start.slice(11, 16);
        f.t1.value = (leido.end || '').slice(11, 16) || hhmm(Math.min(1439, toMin(f.t0.value) + 60));
        dur = Math.max(15, toMin(f.t1.value) - toMin(f.t0.value));
        if (leido.otro_dia) f.day.value = leido.fecha;
        chips.push({ icon: 'clock', text: leido.otro_dia ? `${shortDay(leido.fecha)} · ${leido.cuando}` : leido.cuando });
        syncTimed();
      }
      if (leido?.tipo_sugerido && !tocado.tipo && leido.tipo_sugerido !== tipo) {
        tipo = leido.tipo_sugerido;
        const r2 = f.querySelector(`input[name=kind][value="${tipo}"]`);
        if (r2) r2.checked = true;
        chips.push({ icon: 'palette', text: TYPE_LABEL[tipo] });
      }
      const ctx = leido?.asignatura ? { v: `a:${leido.asignatura.id}`, n: leido.asignatura.nombre, i: 'graduation-cap' } : leido?.proyecto ? { v: `p:${leido.proyecto.id}`, n: leido.proyecto.nombre, i: 'square-kanban' } : null;
      if (ctx && f.where && !tocado.donde && [...f.where.options].some((o) => o.value === ctx.v)) { f.where.value = ctx.v; chips.push({ icon: ctx.i, text: ctx.n, kind: 'plain' }); }
      paintTipo();
      hint.hidden = !chips.length;
      hint.innerHTML = chips.length ? `<span class="muted">Entendido:</span> ${Rapido.chips(chips)}` : '';
    }, 250) : () => {};
    if (isNew) f.title.addEventListener('input', () => { if (!f.title.value.trim()) { leer.cancel?.(); leido = null; hint.hidden = true; } else leer(); });

    // Ctrl+Intro guarda desde cualquier campo (también desde las notas)
    f.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); f.requestSubmit(); } });
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const boton = dlg.querySelector('[data-guardar]');
      if (boton.disabled) return;
      const allDay = f.all_day.checked;
      const d = e.kind === 'routine' ? day : f.day.value;
      const start = allDay ? d : `${d}T${f.t0.value || '09:00'}`;
      let end = allDay ? (f.day_end && f.day_end.value > d ? iso(addDays(parse(f.day_end.value), 1)) : null) : `${d}T${f.t1.value || f.t0.value}`;
      if (!allDay && end <= start) end = at(d, minutes(start) + 60);
      const reminder = Number(f.reminder.value);
      // El título limpio: sin la hora ni la @asignatura que ya están en sus campos
      const escrito = f.title?.value.trim() || '';
      const title = isNew && leido?.titulo && escrito ? leido.titulo : escrito;
      const where = f.where && window.Ctx ? Ctx.whereToPatch(f.where.value) : null;
      boton.disabled = true;
      try {
        if (isNew && tipo === 'tarea') {
          await api('/api/items', { method: 'POST', body: { text: title, type: 'tarea', due_date: d, ...(allDay ? {} : { due_time: f.t0.value || '09:00', duration_min: Math.max(5, minutes(end) - minutes(start)) }),
            details: f.notes.value || null, reminder_min: reminder < 0 ? null : reminder, ...(where || {}) } });
          window.Rapido?.defaults.set('eventos', 'aviso', reminder);
          toast(`Tarea: ${title}`, { type: 'success', duration: 2200 });
        } else if (isEvent || isNew) {
          const body = { title, start, end, all_day: allDay, kind: tipo, notes: f.notes.value, location: f.location.value.trim(), reminder_min: reminder };
          if (where) {
            if (isNew) Object.assign(body, where);
            else if (f.where.value !== Ctx.whereOf(e)) Object.assign(body, where.contexto ? { contexto: where.contexto, asignatura_id: 0, proyecto_id: 0 } : where);
          }
          if (isNew) {
            await api('/api/calendar/events', { method: 'POST', body: { ...body, reminder_min: reminder < 0 ? null : reminder } });
            window.Rapido?.defaults.set('eventos', 'aviso', reminder);  // el aviso de lo nuevo se recuerda (P-3)
          } else await api(`/api/calendar/events/${e.id}`, { method: 'PATCH', body: { ...body, end: body.end ?? '' } });  // '' = fin por defecto
        } else {
          await cal.save(e, start, end, allDay);
          await api(`/api/items/${e.item_id}`, { method: 'PATCH', body: { reminder_min: reminder }, quiet: true });
        }
      } catch { boton.disabled = false; return; }
      closeModal(dlg);
      refreshAll();
    });
    dlg.querySelector('[data-del]')?.addEventListener('click', async () => {
      const r = await api(`/api/calendar/events/${e.id}`, { method: 'DELETE' });
      closeModal(dlg);
      refreshAll();
      toast('Evento en la papelera', { action: { label: 'Deshacer', onClick: async () => { await api(`/api/trash/brain/${r.trash}/restore`, { method: 'POST' }); refreshAll(); } } });
    });
    dlg.querySelector('[data-dup]')?.addEventListener('click', () => {
      closeModal(dlg);
      openEditor({ ...e, id: null, key: null, uid: null, source: 'panel', isNew: true, title: f.title.value, type: tipo }, cal);
    });
    dlg.querySelector('[data-check]')?.addEventListener('click', () => { closeModal(dlg); cal.toggle(e); });
    if (isNew && e.title) leer();
    // Con el título ya puesto el foco va al primer campo que falta (el lugar); una tarea existente, a la hora
    openModal(dlg, { focus: !editable ? 'input[name=t0]' : isNew && e.title && !e.location ? 'input[name=location]' : 'input[name=title]', onClose: () => dlg.remove() });
  }

  // Crear desde cualquier parte del calendario: el mismo formulario, ya con el día y la franja
  function openCreator({ day, start, end, all_day: allDay = false, title = '', type = 'evento', ...rest } = {}, cal = null) {
    const d = day || (start || iso(new Date())).slice(0, 10);
    let s = start, en = end;
    if (!allDay && !s) {  // sin franja: la próxima hora en punto (hoy) o las 9:00
      const now = new Date();
      const h = d === iso(now) ? Math.min(23, now.getHours() + 1) : 9;
      s = at(d, h * 60);
      en = at(d, Math.min(1439, h * 60 + 60));
    }
    openEditor({ kind: 'event', type, isNew: true, title, start: allDay ? d : s, end: allDay ? null : en, all_day: allDay, ...rest }, cal);
  }

  /* ---------- Bloques de código ```calendario en las notas ---------- */
  // ```calendario
  // vista: semana | mes | agenda | día
  // días: 7
  // ```
  function mountEmbeds(root) {
    // La nota se repinta a menudo: los calendarios de la vez anterior ya no están en la página
    instances.forEach((c) => { if (c.compact && !c.el.isConnected) instances.delete(c); });
    root.querySelectorAll('pre > code.language-calendario, pre > code.lang-calendario').forEach((code) => {
      const pre = code.parentElement;
      const conf = Object.fromEntries(code.textContent.split('\n').map((l) => l.split(':').map((x) => x.trim().toLowerCase())).filter((p) => p.length === 2));
      const view = { semana: 'week', mes: 'month', agenda: 'agenda', dia: 'day', día: 'day' }[conf.vista] || 'agenda';
      const host = document.createElement('div');
      host.className = 'cal-embed';
      host.innerHTML = `<div class="cal-embed-head">${icon('calendar', 'icon-sm')}<span class="grow">Calendario</span><a class="tiny" href="/calendario">Abrir</a></div><div></div>`;
      pre.replaceWith(host);
      new Cal(host.lastElementChild, { view, compact: true, days: Math.max(1, Math.min(31, parseInt(conf['días'] || conf.dias || '7', 10) || 7)) });
    });
  }

  // Horario visible: se guarda y repinta todos los calendarios de la página
  function setHourSize(size) {
    window.Prefs?.set(SIZE_KEY, size);
    instances.forEach((c) => { if (c.el.isConnected && !c.compact) c.render(); });
  }
  function setHours(start, end) {
    window.Prefs?.set(HOURS_KEY, { start, end });
    instances.forEach((c) => { if (c.el.isConnected) { c.hour = HOUR; c.render(); } });
  }
  // Al cambiar el tamaño de la ventana, la altura de las horas se vuelve a calcular
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => instances.forEach((c) => { if (c.el.isConnected && !c.compact && c.view !== 'month' && c.view !== 'agenda') c.render(); }), 200);
  });
  document.addEventListener('prefs:changed', () => instances.forEach((c) => { if (c.el.isConnected && c.view !== 'month' && c.view !== 'agenda') c.render(); }));

  window.Calendar = {
    mount: (el, opts) => new Cal(el, opts), mountEmbeds, refreshAll, scheduleItem, openEditor, openCreator, fetchEntries,
    VIEW_LABEL, iso, parse, addDays, hours: hoursPref, setHours, setHourSize,
    get hourSize() { return window.Prefs?.get(SIZE_KEY, 'normal') || 'normal'; },
  };
})();
