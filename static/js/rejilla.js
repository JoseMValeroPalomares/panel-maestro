/* ==========================================================================
   rejilla.js — la «vista de la R» como módulo común (window.Rejilla): tarjetas con su tamaño y su SITIO. La usan
   Tareas, Proyectos y Universidad (las tarjetas de item-list.js) y Economía (sus paneles).

   Cada lista es una rejilla fina: 10 pistas por cada columna de tarjetas normales y filas de 4 px. Cada tarjeta tiene
   un ancho (en pistas, de media columna en media columna: encaja sin medir) y un sitio propio {x: pista, y: fila}: lo
   que se coloca se queda ahí (tanda 6; antes era `dense` y todo se recolocaba). Si una tarjeta crece o se pone otra
   encima, las de debajo se apartan hacia abajo; nunca suben solas («Juntar los huecos» lo hace a petición). Lo que no
   tiene sitio guardado (una tarea nueva) va al primer hueco donde quepa. Todo va en variables CSS (--tracks, --card-x,
   --card-y, --card-w, --card-h, --card-rows) que solo usa la rejilla activa (.rj-libre): la lista y el móvil no se enteran.
   Tamaños en Prefs[clave] = { id: { w: pistas, h: px } }; sitios en Prefs[clave + '-sitios'] = { lista: { id: {x, y} } },
   donde «lista» es el ámbito de la página (`ambito`) más la lista (grupo, subgrupo, nota…).

     const r = Rejilla.crear({
       host: () => elemento,            dónde escuchar (agarres, teclado)
       activa: () => bool,              si la rejilla está puesta (además, solo desde 768 px)
       clave: 'tareas-sizes',           preferencia de los tamaños (los sitios, en la misma + '-sitios')
       ambito: () => 'p12',             de qué página son los sitios (la misma tarea puede estar en varias)
       listas: '.il-list',              las rejillas (cada una con su --tracks)
       tarjetas: '.il-list > .il-item', las tarjetas
       idDe: (li) => li.dataset.id,     su clave
       existe: (id) => bool,            para olvidar lo que ya no está (opcional)
       porDefecto: (id) => ({ w: 'todo' }),  tamaño de partida (opcional; 'todo' = todo el ancho)
       asas: false,                     pon tú los agarres [data-resize] (true = los añade la rejilla)
       mover: false,                    true: cada tarjeta lleva un asa para cambiarla de sitio (Economía); las de
                                        item-list.js se arrastran con su asa de siempre (sortable.js, opción `libre`)
       orden: 'clave',                  orden de partida de lo que aún no tiene sitio (opcional)
     })
     r.init(); r.layout(); r.menuItems(it); r.reset(id); r.recolocarTodo(); r.activa(); r.libre (para Sortable/ItemList)
   Botón «Recolocar» común: r.boton(el) lo enseña solo con la cuadrícula puesta (se revisa en cada layout) y llama a r.recolocarTodo().
   ========================================================================== */
window.Rejilla = (function () {
  'use strict';
  const TRACKS_PER_COLUMN = 10;
  const SNAP = 5;              // el ancho y el sitio van de media columna en media columna
  const COLUMN_PX = 290;
  const ROW_PX = 4;
  const GAP_PX = 12;
  const MIN_TRACKS = 5;
  const MIN_HEIGHT = 64;
  const MAX_HEIGHT = 1200;
  const IMAN_PX = 20;          // a menos de esto del borde de otra tarjeta, se alinea con ella
  const KEY_ROWS = 6;          // Alt + ↑↓ mueve 24 px
  const KEY_PX = 24;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const ancho = () => matchMedia('(min-width: 768px)').matches;
  const ASAS = ['e', 's', 'se'].map((a) => `<span class="il-resize rj-asa no-drag" data-resize="${a}" aria-hidden="true" title="Arrastra para cambiar el tamaño (doble clic: el normal)"></span>`).join('');
  const VARS = ['--card-w', '--card-h', '--card-rows', '--card-x', '--card-y'];

  function crear(o) {
    const idDe = o.idDe || ((li) => li.dataset.id);
    const isActive = () => !!o.host() && o.activa() && ancho();
    const sizes = () => Prefs.get(o.clave) || {};
    const CLAVE_SITIOS = `${o.clave}-sitios`;
    const tracksOf = (list) => Number(list.style.getPropertyValue('--tracks')) || TRACKS_PER_COLUMN;
    const sizeOf = (id) => sizes()[id] || o.porDefecto?.(id) || {};
    // De media columna en media columna (los tamaños de antes, de pista en pista, se redondean al verlos)
    const anchoDe = (size, tracks) => clamp(size.w === 'todo' ? tracks : Math.round((size.w || TRACKS_PER_COLUMN) / SNAP) * SNAP || SNAP, Math.min(MIN_TRACKS, tracks), tracks);
    const listas = () => { const h = o.host(); return !h ? [] : h.matches(o.listas) ? [h] : [...h.querySelectorAll(o.listas)]; };
    const cards = () => [...(o.host()?.querySelectorAll(o.tarjetas) || [])];
    const card = (id) => cards().find((li) => String(idDe(li)) === String(id));
    const enLista = (list) => [...list.children].filter((c) => c.matches(o.tarjetas));
    const claveLista = (list) => [o.ambito?.() || '', list.dataset.target || list.id || '', list.dataset.where || '', list.dataset.note || '', list.dataset.sub || ''].join('|');

    function save(id, size) {
      const all = {};
      Object.entries(sizes()).forEach(([k, v]) => { if (!o.existe || o.existe(k)) all[k] = v; });  // fuera lo ya borrado
      if (size.w || size.h) all[id] = size; else delete all[id];
      Prefs.set(o.clave, all);
    }
    const sitios = () => { const v = Prefs.get(CLAVE_SITIOS); return v && typeof v === 'object' ? v : {}; };
    function guardarSitios(list, mapa) {
      const all = {};
      Object.entries(sitios()).forEach(([k, m]) => {
        const limpio = Object.fromEntries(Object.entries(m || {}).filter(([id]) => !o.existe || o.existe(id)));
        if (Object.keys(limpio).length) all[k] = limpio;
      });
      if (Object.keys(mapa).length) all[claveLista(list)] = mapa; else delete all[claveLista(list)];
      Prefs.set(CLAVE_SITIOS, all);
    }

    function setTracks(list) {
      const columns = Math.max(1, Math.floor((list.clientWidth + GAP_PX) / (COLUMN_PX + GAP_PX)));
      list.style.setProperty('--tracks', columns * TRACKS_PER_COLUMN);
    }

    // Ancho y alto propio; las filas que ocupa salen de lo que mide (alineada arriba: sin bucles con el observador)
    function apply(li, size) {
      const tracks = tracksOf(li.parentElement);
      const editing = !!li.querySelector('.il-editor');  // el formulario necesita su sitio, como poco el ancho normal
      const w = anchoDe(size, tracks);
      li.style.setProperty('--card-w', editing ? Math.min(tracks, Math.max(w, TRACKS_PER_COLUMN)) : w);
      const fixed = size.h && !editing;
      if (fixed) li.style.setProperty('--card-h', `${size.h}px`); else li.style.removeProperty('--card-h');
      li.classList.toggle('is-sized', !!fixed);
    }
    const filasDe = (el) => Math.ceil((el.offsetHeight + GAP_PX) / ROW_PX);

    /* ---------- Colocar: cada una en su sitio; lo que choca baja; lo que no tiene sitio, al primer hueco ----------
       `extra` = lo que se está arrastrando {el, x, y, w, rows, id}: manda sobre las demás. Devuelve los sitios. */
    function colocar(list, extra = null) {
      const T = tracksOf(list);
      const guardados = sitios()[claveLista(list)] || {};
      const fuera = extra?.id != null ? String(extra.id) : null;
      const els = enLista(list).filter((li) => String(idDe(li)) !== fuera);  // la que se mueve va aparte (`extra`)
      els.forEach((li) => apply(li, sizeOf(idDe(li))));            // primero los anchos…
      const datos = els.map((li) => ({ li, id: String(idDe(li)), w: Number(li.style.getPropertyValue('--card-w')), rows: filasDe(li) }));  // …luego lo que miden
      const puestos = [];
      const choca = (x, y, w, rows) => puestos.find((p) => x < p.x + p.w && p.x < x + w && y < p.y + p.rows && p.y < y + rows);
      const bajar = (x, y, w, rows) => { let c; while ((c = choca(x, y, w, rows))) y = c.y + c.rows; return y; };
      if (extra) {
        extra.x = clamp(extra.x, 0, Math.max(0, T - extra.w));
        puestos.push({ ...extra });
      }
      const conSitio = datos.filter((d) => guardados[d.id]).map((d) => ({ ...d, x: guardados[d.id].x, y: guardados[d.id].y }))
        .sort((a, b) => a.y - b.y || a.x - b.x);
      const orden = o.orden ? ordenActual() : null;
      const sinSitio = datos.filter((d) => !guardados[d.id]).sort((a, b) => (orden ? orden.indexOf(a.id) - orden.indexOf(b.id) : 0));
      conSitio.forEach((d) => {
        const w = Math.min(d.w, T), x = clamp(d.x, 0, T - w);
        puestos.push({ ...d, w, x, y: bajar(x, Math.max(0, d.y), w, d.rows) });
      });
      sinSitio.forEach((d) => {  // el primer hueco (de arriba abajo, de izquierda a derecha) donde quepa entera
        const w = Math.min(d.w, T);
        const ys = [...new Set([0, ...puestos.map((p) => p.y + p.rows)])].sort((a, b) => a - b);
        let sitio = null;
        for (const y of ys) {
          for (let x = 0; x + w <= T && !sitio; x += SNAP) if (!choca(x, y, w, d.rows)) sitio = { x, y };
          if (sitio) break;
        }
        puestos.push({ ...d, w, ...(sitio || { x: 0, y: bajar(0, 0, w, d.rows) }) });
      });
      list.classList.add('rj-libre');
      puestos.forEach((p) => {
        const el = p.li || p.el;
        el.classList.add('rj-pos');
        el.style.setProperty('--card-x', p.x);
        el.style.setProperty('--card-y', p.y);
        el.style.setProperty('--card-rows', p.rows);
      });
      return puestos;
    }
    const mapaDe = (puestos) => Object.fromEntries(puestos.filter((p) => p.id != null).map((p) => [String(p.id), { x: p.x, y: p.y }]));

    const widths = new WeakMap();
    let pendientes = new Set(), raf = 0, redimensionando = false;
    function recolocar(list) {  // varias en el mismo fotograma: una vez
      pendientes.add(list);
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const ls = pendientes;
        pendientes = new Set();
        // Arrastrando o cambiando un tamaño manda quien lo hace (colocarCon); recolocar aquí sin ella devolvería las
        // apartadas a su sitio y en el fotograma siguiente se volverían a apartar: parpadeo
        if (!isActive() || arrastre || redimensionando) return;
        ls.forEach((l) => { if (l.isConnected) colocar(l); });
      });
    }
    const observer = new ResizeObserver((entries) => {
      let relayout = false;
      entries.forEach(({ target }) => {
        if (!target.matches(o.listas)) { if (target.isConnected && isActive() && target.parentElement) recolocar(target.parentElement); return; }
        if (widths.get(target) !== target.clientWidth) relayout = true;
      });
      if (relayout) requestAnimationFrame(layout);
    });

    function limpiar() {
      cards().forEach((li) => {
        VARS.forEach((v) => li.style.removeProperty(v));
        li.classList.remove('is-sized', 'rj-pos');
        li.style.removeProperty('order');
        if (o.asas) li.querySelectorAll(':scope > .rj-asa').forEach((x) => x.remove());  // lo que puso la rejilla, fuera
        if (o.mover) li.querySelectorAll('[data-rj-mover]').forEach((x) => x.remove());
      });
      listas().forEach((l) => l.classList.remove('rj-libre'));
    }

    const botones = [];
    function boton(el) {
      if (!el) return;
      botones.push(el);
      el.hidden = !isActive();
      el.addEventListener('click', recolocarTodo);
    }
    function layout() {
      observer.disconnect();
      botones.forEach((b) => { b.hidden = !isActive(); });
      const host = o.host();
      if (!host) return;
      if (!isActive()) { limpiar(); return; }
      cards().forEach((li) => {
        if (o.asas && !li.querySelector(':scope > [data-resize]')) li.insertAdjacentHTML('beforeend', ASAS);
        if (o.mover && !li.querySelector(':scope [data-rj-mover]')) ponerMover(li);
      });
      listas().forEach((list) => {
        setTracks(list);
        widths.set(list, list.clientWidth);
        colocar(list);
        observer.observe(list);
      });
      cards().forEach((li) => observer.observe(li));
    }

    /* ---------- Arrastrar un borde: el ancho salta de media en media columna; las de debajo se apartan ---------- */
    function begin(e, handle) {
      const start = handle.closest(o.tarjetas);
      const id = idDe(start);
      const axis = handle.dataset.resize;
      const rect = start.getBoundingClientRect();
      const original = sizeOf(id);
      const size = { ...original };
      if (size.w === 'todo') size.w = tracksOf(start.parentElement);
      const step = () => { const list = card(id).parentElement; return (list.clientWidth + GAP_PX) / tracksOf(list); };
      fijar(start.parentElement);
      redimensionando = true;
      document.body.classList.add('is-resizing');
      document.body.dataset.resize = axis;

      const onMove = (ev) => {
        const li = card(id);
        if (!li) return;
        if (axis !== 's') {
          const T = tracksOf(li.parentElement), x = Number(li.style.getPropertyValue('--card-x')) || 0;
          const w = clamp(Math.round((ev.clientX - rect.left + GAP_PX) / step() / SNAP) * SNAP, MIN_TRACKS, T - x);
          if (w === TRACKS_PER_COLUMN && !o.porDefecto) delete size.w; else size.w = w;
        }
        if (axis !== 'e') size.h = Math.round(clamp(ev.clientY - rect.top, MIN_HEIGHT, MAX_HEIGHT) / ROW_PX) * ROW_PX;
        apply(li, size);
        colocarCon(li, size);
      };
      const finish = (keep) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey, true);
        redimensionando = false;
        document.body.classList.remove('is-resizing');
        delete document.body.dataset.resize;
        if (keep) save(id, size);
        const li = card(id);
        if (!li) return;
        apply(li, keep ? size : original);
        const puestos = colocarCon(li, keep ? size : original);
        if (keep) guardarSitios(li.parentElement, mapaDe(puestos));  // lo apartado se queda apartado
      };
      const onUp = () => finish(true);
      const onCancel = () => finish(false);
      const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); } };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
    }
    // Recoloca la lista con `li` en su sitio de ahora y mandando sobre las demás (al cambiar de tamaño o de sitio)
    function colocarCon(li, size, x = Number(li.style.getPropertyValue('--card-x')) || 0, y = Number(li.style.getPropertyValue('--card-y')) || 0) {
      apply(li, size);
      return colocar(li.parentElement, { el: li, li, id: String(idDe(li)), x, y, w: Number(li.style.getPropertyValue('--card-w')), rows: filasDe(li) });
    }

    function reset(id) {
      save(id, {});
      const li = card(id);
      if (li) colocar(li.parentElement);
    }

    // Juntar los huecos: cada una sube todo lo que pueda sin cambiar de columna (en el orden en que se ven)
    function juntar(list) {
      const actuales = enLista(list).map((li) => ({ id: String(idDe(li)), x: Number(li.style.getPropertyValue('--card-x')) || 0,
        y: Number(li.style.getPropertyValue('--card-y')) || 0, w: Number(li.style.getPropertyValue('--card-w')) || TRACKS_PER_COLUMN,
        rows: Number(li.style.getPropertyValue('--card-rows')) || 1 })).sort((a, b) => a.y - b.y || a.x - b.x);
      const puestos = [];
      actuales.forEach((d) => {
        let y = 0, c;
        while ((c = puestos.find((p) => d.x < p.x + p.w && p.x < d.x + d.w && y < p.y + p.rows && p.y < y + d.rows))) y = c.y + c.rows;
        puestos.push({ ...d, y });
      });
      guardarSitios(list, mapaDe(puestos));
      if (window.Mov) Mov.flip(enLista(list), () => colocar(list), { duration: 320 }); else colocar(list);
    }

    /* Recolocar todo (botón «Recolocar» de cada cuadrícula): olvida los sitios y vuelve a poner cada tarjeta, en el orden
       en que se ve (de arriba abajo y de izquierda a derecha), en el primer hueco donde quepa. Los tamaños no cambian. */
    function recolocarTodo() {
      if (!isActive()) return;
      const ls = listas();
      ls.forEach((list) => {
        const T = tracksOf(list);
        const actuales = enLista(list).map((li) => ({ id: String(idDe(li)), x: Number(li.style.getPropertyValue('--card-x')) || 0,
          y: Number(li.style.getPropertyValue('--card-y')) || 0, w: Math.min(T, Number(li.style.getPropertyValue('--card-w')) || TRACKS_PER_COLUMN),
          rows: Number(li.style.getPropertyValue('--card-rows')) || filasDe(li) })).sort((a, b) => a.y - b.y || a.x - b.x);
        const puestos = [];
        const choca = (x, y, w, rows) => puestos.some((p) => x < p.x + p.w && p.x < x + w && y < p.y + p.rows && p.y < y + rows);
        actuales.forEach((d) => {
          const ys = [...new Set([0, ...puestos.map((p) => p.y + p.rows)])].sort((a, b) => a - b);
          let sitio = null;
          for (const y of ys) {
            for (let x = 0; x + d.w <= T && !sitio; x += SNAP) if (!choca(x, y, d.w, d.rows)) sitio = { x, y };
            if (sitio) break;
          }
          puestos.push({ ...d, ...(sitio || { x: 0, y: Math.max(0, ...puestos.map((p) => p.y + p.rows)) }) });
        });
        guardarSitios(list, mapaDe(puestos));
      });
      const todo = () => ls.forEach((l) => colocar(l));
      if (window.Mov && !Mov.reduce()) Mov.flip(cards(), todo, { duration: 360 }); else todo();
    }

    /* ---------- Cambiar de sitio arrastrando: la sombra marca dónde caerá y las demás se apartan ---------- */
    // Dónde cae una tarjeta cuya esquina está en (cx, cy) de la pantalla: pista y fila, con imán a los bordes de las demás
    function sitioEn(list, cx, cy, w, fuera) {
      const box = list.getBoundingClientRect(), T = tracksOf(list), paso = (list.clientWidth + GAP_PX) / T;
      const x = clamp(Math.round((cx - box.left) / paso / SNAP) * SNAP, 0, Math.max(0, T - w));
      let y = Math.max(0, Math.round((cy - box.top) / ROW_PX));
      // Las demás donde estaban al empezar (las apartadas mientras tanto no cuentan: si no, el sitio bailaría)
      const fijos = sitios()[claveLista(list)] || {};
      const otras = enLista(list).filter((li) => li !== fuera && li.offsetParent && fijos[String(idDe(li))]).map((li) => {
        const f = fijos[String(idDe(li))];
        return { x: f.x, y: f.y, w: Number(li.style.getPropertyValue('--card-w')) || 0, rows: Number(li.style.getPropertyValue('--card-rows')) || 0 };
      });
      let mejor = IMAN_PX / ROW_PX;
      if (y < mejor) { mejor = y; y = 0; }
      otras.forEach((o2) => [o2.y, o2.y + o2.rows].forEach((v) => { if (Math.abs(v - y) < mejor) { mejor = Math.abs(v - y); y = v; } }));
      // Caer sobre la mitad de abajo de otra = ponerse debajo de ella; sobre la de arriba = quitarle el sitio (baja ella)
      for (let vuelta = 0; vuelta < 20; vuelta++) {
        const encima = otras.find((o2) => x < o2.x + o2.w && o2.x < x + w && y > o2.y + o2.rows / 2 && y < o2.y + o2.rows);
        if (!encima) break;
        y = encima.y + encima.rows;
      }
      return { x, y };
    }
    let arrastre = null;  // { list, sombra, id, sitio }: mientras dura, el observador no recoloca
    // Al empezar a mover algo, lo que se ve se queda como está (también lo que aún no tenía sitio guardado): así solo se
    // aparta lo que choca, y nada salta a rellenar el hueco que deja la que se va
    function fijar(list) {
      const mapa = {};
      enLista(list).forEach((li) => {
        if (!li.classList.contains('rj-pos') || !li.offsetParent) return;
        mapa[String(idDe(li))] = { x: Number(li.style.getPropertyValue('--card-x')) || 0, y: Number(li.style.getPropertyValue('--card-y')) || 0 };
      });
      guardarSitios(list, mapa);
    }
    /* Mientras se arrastra no se mueve nada más que la sombra: sobre un hueco, la sombra marca dónde caerá (si pisa
       otras, al soltar bajan); sobre otra tarjeta, ella marca si caerá encima (le quita el sitio) o debajo */
    function marcar(li, arriba) {
      o.host()?.querySelectorAll('.is-rj-destino').forEach((x) => { if (x !== li) { x.classList.remove('is-rj-destino'); delete x.dataset.rjLado; } });
      if (!li) return;
      li.classList.add('is-rj-destino');
      li.dataset.rjLado = arriba ? 'arriba' : 'abajo';
    }
    function previa(list, sombra, id, cx, cy, w, rows, fuera, px, py) {
      if (arrastre?.list !== list) { fijar(list); arrastre = { list, sombra, id, sitio: null, sobre: null, w, rows }; }
      const bajo = px == null ? null : document.elementFromPoint(px, py)?.closest(o.tarjetas);
      if (bajo && bajo !== fuera && bajo.parentElement === list) {
        const r = bajo.getBoundingClientRect(), arriba = py < r.top + r.height / 2;
        marcar(bajo, arriba);
        arrastre.sobre = { li: bajo, arriba };
        ponerSombra(sombra, destino(arrastre, tracksOf(list), false), w, rows);  // la sombra, donde caerá: encima o debajo
        return;
      }
      marcar(null);
      arrastre.sobre = null;
      const sitio = sitioEn(list, cx, cy, w, fuera);
      if (arrastre.sitio?.x === sitio.x && arrastre.sitio?.y === sitio.y) { ponerSombra(sombra, sitio, w, rows); return; }
      // Solo se mueve la sombra (puede quedar encima de otras: al soltar, esas bajan). Lo demás no se mueve mientras
      // se arrastra: si se apartase, se iría de debajo del puntero
      ponerSombra(sombra, sitio, w, rows);
      arrastre.sitio = sitio;
    }
    function ponerSombra(sombra, sitio, w, rows) {
      sombra.classList.add('rj-pos');
      sombra.style.setProperty('--card-x', sitio.x);
      sombra.style.setProperty('--card-y', sitio.y);
      sombra.style.setProperty('--card-w', w);
      sombra.style.setProperty('--card-rows', rows);
    }
    // Dónde cae al soltar: encima o debajo de la tarjeta marcada, o donde estaba la sombra (null: donde estaba)
    function destino(a, T, limpiar = true) {
      if (limpiar) marcar(null);
      if (a?.sobre) {
        const li = a.sobre.li, x = Number(li.style.getPropertyValue('--card-x')) || 0, y = Number(li.style.getPropertyValue('--card-y')) || 0;
        return { x: clamp(x, 0, Math.max(0, T - a.w)), y: a.sobre.arriba ? y : y + (Number(li.style.getPropertyValue('--card-rows')) || 0) };
      }
      return a?.sitio || null;
    }

    // Para sortable.js (opción `libre` de cada lista de item-list.js): el hueco es la sombra
    const libre = {
      activo: (list) => isActive() && !!o.host()?.contains(list) && list.matches(o.listas),
      mover(list, hueco, item, { x, y, px, py }) {
        const id = String(idDe(item));
        hueco.classList.add('rj-pos');
        const w = anchoDe(sizeOf(id), tracksOf(list));
        hueco.style.setProperty('--card-w', w);
        previa(list, hueco, id, x, y, w, Math.ceil((hueco.offsetHeight + GAP_PX) / ROW_PX), item, px, py);
      },
      quieto() { marcar(null); },
      dejar(list) {
        if (arrastre?.list === list) arrastre = null;
        marcar(null);
        if (list.isConnected && isActive()) colocar(list);
      },
      // Ya soltada en su lista: su sitio es el de la sombra (o junto a la marcada); lo apartado se queda apartado
      soltar(list, item) {
        const a = arrastre;
        arrastre = null;
        const sitio = a?.list === list ? destino(a, tracksOf(list)) : null;
        marcar(null);
        if (!sitio) { colocar(list); return; }
        const id = String(idDe(item));
        guardarSitios(list, mapaDe(colocar(list, { el: item, li: item, id, x: sitio.x, y: sitio.y, w: anchoDe(sizeOf(id), tracksOf(list)), rows: filasDe(item) })));
      },
    };

    function ponerMover(li) {
      const sitio = li.querySelector('.panel-header') || li;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-ghost btn-icon btn-sm rj-mover no-drag';
      b.dataset.rjMover = '';
      b.title = 'Arrastra para cambiarlo de sitio · Alt + flechas: de sitio · Mayús + flechas: de tamaño';
      b.setAttribute('aria-label', `Mover ${li.querySelector('h2, h3')?.textContent.trim() || 'el panel'}`);
      b.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown');
      b.innerHTML = icon('grip-vertical', 'icon-sm');
      sitio.prepend(b);
    }
    // Asa propia (Economía): la tarjeta sigue al puntero y la sombra marca dónde caerá
    function arrastrar(e, asa) {
      const li = asa.closest(o.tarjetas), list = li.parentElement, id = String(idDe(li));
      const r0 = li.getBoundingClientRect(), dx = e.clientX - r0.left, dy = e.clientY - r0.top;
      const sombra = document.createElement('div');
      sombra.className = 'rj-sombra';
      sombra.setAttribute('aria-hidden', 'true');
      sombra.style.height = `${li.offsetHeight}px`;
      const w = Number(li.style.getPropertyValue('--card-w')) || TRACKS_PER_COLUMN, rows = filasDe(li);
      sombra.style.setProperty('--card-w', w);
      list.append(sombra);
      document.body.classList.add('is-rj-moviendo');
      li.classList.add('is-rj-origen');
      const onMove = (ev) => {
        const r = li.getBoundingClientRect();
        const prev = new DOMMatrix(getComputedStyle(li).transform);
        li.style.transform = `translate(${ev.clientX - dx - (r.left - prev.m41)}px, ${ev.clientY - dy - (r.top - prev.m42)}px)`;
        previa(list, sombra, id, ev.clientX - dx, ev.clientY - dy, w, rows, li, ev.clientX, ev.clientY);
      };
      const fin = (ok) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey, true);
        document.body.classList.remove('is-rj-moviendo');
        const a = arrastre;
        arrastre = null;
        const sitio = ok ? destino(a, tracksOf(list)) : (marcar(null), null);
        const antes = li.getBoundingClientRect();
        li.style.removeProperty('transform');
        li.classList.remove('is-rj-origen');
        sombra.remove();
        if (sitio) {
          const puestos = colocar(list, { el: li, li, id, x: sitio.x, y: sitio.y, w, rows });
          guardarSitios(list, mapaDe(puestos));
        } else colocar(list);
        const despues = li.getBoundingClientRect();
        if (window.Mov && !Mov.reduce?.()) li.animate([{ transform: `translate(${antes.left - despues.left}px, ${antes.top - despues.top}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
      };
      const onUp = () => fin(true);
      const onCancel = () => fin(false);
      const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); fin(false); } };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
      onMove(e);
    }

    /* ---------- Teclado sobre la tarjeta con el foco (o su asa): Mayús + flechas, tamaño; Alt + flechas, sitio ---------- */
    function onKeyDown(e) {
      if (!isActive() || e.ctrlKey || e.metaKey) return;
      const li = e.target.matches?.(o.tarjetas) ? e.target
        : (e.target.closest?.('[data-rj-mover], [data-drag-handle]')?.closest(o.tarjetas));
      if (!li || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const id = idDe(li);
      if (e.altKey && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        const x = (Number(li.style.getPropertyValue('--card-x')) || 0) + ({ ArrowLeft: -SNAP, ArrowRight: SNAP }[e.key] || 0);
        const y = Math.max(0, (Number(li.style.getPropertyValue('--card-y')) || 0) + ({ ArrowUp: -KEY_ROWS, ArrowDown: KEY_ROWS }[e.key] || 0));
        fijar(li.parentElement);
        const puestos = colocarCon(li, sizeOf(id), x, y);
        guardarSitios(li.parentElement, mapaDe(puestos));
        li.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (!e.shiftKey || e.altKey || li !== e.target && !e.target.matches('[data-rj-mover]')) return;
      e.preventDefault();
      e.stopPropagation();
      const size = { ...sizeOf(id) };
      const dx = { ArrowLeft: -SNAP, ArrowRight: SNAP }[e.key] || 0, dy = { ArrowUp: -KEY_PX, ArrowDown: KEY_PX }[e.key] || 0;
      if (dx) {
        const w = clamp(anchoDe(size, tracksOf(li.parentElement)) + dx, MIN_TRACKS, tracksOf(li.parentElement));
        if (w === TRACKS_PER_COLUMN && !o.porDefecto) delete size.w; else size.w = w;
      }
      if (dy) size.h = clamp((size.h || li.offsetHeight) + dy, MIN_HEIGHT, MAX_HEIGHT);
      fijar(li.parentElement);
      save(id, size);
      guardarSitios(li.parentElement, mapaDe(colocarCon(li, size)));
    }

    /* ---------- Orden de partida (Economía): lo que aún no tiene sitio va en este orden ---------- */
    const ordenGuardado = () => (Array.isArray(Prefs.get(o.orden)) ? Prefs.get(o.orden) : []);
    function ordenActual() {
      const ids = cards().map((li) => String(idDe(li)));
      const g = ordenGuardado().filter((k) => ids.includes(k));
      return [...g, ...ids.filter((k) => !g.includes(k))];
    }

    function menuItems(it) {
      const size = sizes()[it.id] || {};
      if (it.parent_id || !isActive()) return [];
      const li = card(it.id);
      return [
        ...(size.w || size.h ? [{ label: 'Tamaño normal', icon: 'rotate-ccw', onClick: () => reset(it.id) }] : []),
        ...(li ? [{ label: 'Juntar los huecos de la cuadrícula', icon: 'layout-grid', onClick: () => juntar(li.parentElement) }] : []),
        ...(li ? [{ label: 'Recolocar toda la cuadrícula', icon: 'wand-sparkles', onClick: recolocarTodo }] : []),
      ];
    }

    function init() {
      const host = o.host();
      host.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !isActive()) return;
        const handle = e.target.closest?.('[data-resize]');
        if (handle) { e.preventDefault(); begin(e, handle); return; }
        const asa = o.mover && e.target.closest?.('[data-rj-mover]');
        if (asa) { e.preventDefault(); arrastrar(e, asa); }
      });
      host.addEventListener('dblclick', (e) => {
        const handle = e.target.closest?.('[data-resize]');
        if (!handle) return;
        e.stopPropagation();
        reset(idDe(handle.closest(o.tarjetas)));
      }, true);
      host.addEventListener('keydown', onKeyDown, true);
      matchMedia('(min-width: 768px)').addEventListener('change', layout);
    }

    return { init, layout, menuItems, reset, juntar, recolocarTodo, boton, activa: isActive, libre };
  }

  /* La R: recorre en rueda los modos de una página (Mayús + R, hacia atrás). Respeta G + R (llega antes, ya
     atendido), campos y diálogos abiertos. `cambiar(dir)` recibe +1 o −1; `movil`: también en el móvil (la página
     quita entonces de su rueda lo que allí no hay, como la cuadrícula). */
  // R / Mayús + R: la regla común de ui.js (teclaVistas); aquí solo se añade que sin ancho no hay cuadrícula
  function teclaR(cambiar, { cuando = () => true, movil = false } = {}) {
    window.teclaVistas((dir) => {
      cambiar(dir);
      document.activeElement?.closest?.('.il-item')?.scrollIntoView({ block: 'nearest' });
    }, { cuando: () => (movil || ancho()) && cuando() });
  }
  const rueda = (modos, actual, dir = 1) => window.vistaEnRueda(modos, actual, dir);

  return { crear, teclaR, rueda, ancho };
})();

/* Tareas: la rejilla de siempre (Prefs 'tareas-sizes', que comparten las tarjetas de Proyectos y Universidad) */
window.TareasGrid = Rejilla.crear({
  host: () => document.getElementById('itemList'), ambito: () => 'tareas',
  activa: () => !!document.querySelector('.tareas.is-matrix'),
  clave: 'tareas-sizes',
  listas: '.il-list',
  tarjetas: '.il-list > .il-item',
  existe: (id) => !!Items.get(Number(id)),
});
