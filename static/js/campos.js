/* ==========================================================================
   campos.js — controles propios para los campos del panel (`window.Campos`): ninguna lista, fecha, hora, número ni
   color usa ya el control del sistema. Se aplica solo, a todo lo que aparezca en la página (MutationObserver):

     select (sin multiple ni size)  → botón + lista propia (con buscador si es larga), teclado de combobox
     input[type=date]               → botón con la fecha en palabras + calendario y atajos (Hoy, Mañana, Lunes…)
     input[type=time]               → botón con la hora + reloj de esfera (hora y luego minutos, se arrastra la aguja)
     input[type=number]             → el mismo campo con − y +, y se arrastra en horizontal para cambiar el valor
     input[type=color]              → muestra + paleta del tema y tono/luz propios

   El control original se QUEDA en la página, oculto (`.campo-nativo`), y sigue llevando el valor y los eventos: todo
   el código que lee `.value`, escucha `change`/`input` o rellena las opciones sigue igual. Escribir `.value` desde el
   código repinta el control propio. `data-nativo` deja un campo como estaba.

   En los botones de fecha y hora: ↑/↓ cambian el valor sin abrir nada (un día; 5 min, Mayús = 1 h) y arrastrar en
   horizontal también (sin soltar el ratón se ve cómo cambia). Con el teclado: Intro, Espacio o Alt+↓ abren; Esc
   cierra y devuelve el foco. Todo con el movimiento común y sin él con «reducir movimiento».
   ========================================================================== */
(function () {
  'use strict';
  const SEL = 'select:not([multiple]):not([size]):not([data-nativo]), input:is([type=date],[type=time],[type=number],[type=color],[data-campo-hora]):not([data-nativo])';
  const esc = (s) => escapeHtml(String(s ?? ''));
  const pad = (n) => String(n).padStart(2, '0');
  const plegar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const isoDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fechaDe = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? new Date(`${s}T12:00`) : null);
  const hoy = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; };
  const masDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const mesAno = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
  const DIAS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const corto = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  const conAno = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  let uid = 0;
  const nuevoId = (p) => `${p}-${++uid}`;

  /* ---------- El control original: oculto, pero el valor y los eventos siguen siendo suyos ---------- */
  const PROTO = { select: Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value'),
    selectIdx: Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex'),
    input: Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value') };
  function vigilarValor(el, pintar) {
    const d = el.tagName === 'SELECT' ? PROTO.select : PROTO.input;
    Object.defineProperty(el, 'value', { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, v); pintar(); } });
    if (el.tagName === 'SELECT') {
      Object.defineProperty(el, 'selectedIndex', { configurable: true, get() { return PROTO.selectIdx.get.call(this); }, set(v) { PROTO.selectIdx.set.call(this, v); pintar(); } });
    }
    el.addEventListener('change', pintar);
    el.addEventListener('input', pintar);
  }
  function emitir(el, v, { final = true } = {}) {
    const d = el.tagName === 'SELECT' ? PROTO.select : PROTO.input;
    if (d.get.call(el) === v && final) { el.dispatchEvent(new Event('change', { bubbles: true })); return; }
    d.set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    if (final) el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // Nombre accesible del control propio: las etiquetas del original (o su aria-label, title o placeholder)
  function nombrar(el, ctl, valorId) {
    const ids = [...(el.labels || [])].map((l) => { if (!l.id) l.id = nuevoId('campo-l'); return l.id; });
    if (el.getAttribute('aria-labelledby')) ids.unshift(...el.getAttribute('aria-labelledby').split(/\s+/));
    if (ids.length) ctl.setAttribute('aria-labelledby', [...ids, valorId].filter(Boolean).join(' '));
    else ctl.setAttribute('aria-label', el.getAttribute('aria-label') || el.title || el.placeholder || el.name || 'Campo');
    if (el.getAttribute('aria-describedby')) ctl.setAttribute('aria-describedby', el.getAttribute('aria-describedby'));
  }
  // El original no recibe el foco (una etiqueta que lo pulse lo manda al propio) y copia disabled/hidden/required
  function enlazar(el, ctl, pintar) {
    el.classList.add('campo-nativo');
    el.setAttribute('aria-hidden', 'true');
    el.tabIndex = -1;
    el.addEventListener('focus', () => ctl.focus());
    if (document.activeElement === el) ctl.focus({ preventScroll: true });  // la página devolvió el foco antes de mejorarlo
    const sync = () => {
      ctl.disabled = el.disabled;
      ctl.hidden = el.hidden;
      ctl.toggleAttribute('aria-required', el.required);
      if (el.getAttribute('aria-invalid')) ctl.setAttribute('aria-invalid', el.getAttribute('aria-invalid'));
      ctl.title = el.title || '';
    };
    sync();
    new MutationObserver(() => { sync(); pintar(); }).observe(el, { attributes: true, attributeFilter: ['disabled', 'hidden', 'required', 'aria-invalid', 'title', 'min', 'max'], childList: true, subtree: true, characterData: true });
  }
  // Las clases de tamaño del original van al propio (input-sm, grow…); el aspecto base es el de .input/.select
  function clasesDe(el, base) {
    const fuera = new Set(['campo-nativo', 'select', 'input', 'checkbox']);
    return [base, ...[...el.classList].filter((c) => !fuera.has(c))].join(' ');
  }

  /* ---------- Ventana flotante común (top layer: también sobre los diálogos abiertos) ---------- */
  let POP = null, ABIERTO = null;
  function pop() {
    if (POP) return POP;
    POP = document.createElement('div');
    POP.className = 'campo-pop';
    POP.setAttribute('popover', 'manual');
    document.body.append(POP);
    document.addEventListener('pointerdown', (e) => {
      if (!ABIERTO || POP.contains(e.target) || ABIERTO.ctl.contains(e.target)) return;
      cerrar(false);
    }, true);
    window.addEventListener('resize', () => ABIERTO && colocar());
    document.addEventListener('scroll', (e) => { if (ABIERTO && !POP.contains(e.target)) colocar(); }, true);
    POP.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(true); }
      if (e.key === 'Tab') { cerrar(false); }
    });
    return POP;
  }
  function colocar() {
    if (!ABIERTO) return;
    const r = ABIERTO.ctl.getBoundingClientRect();
    const w = Math.max(POP.offsetWidth, ABIERTO.ancho ? r.width : 0);
    const h = POP.offsetHeight;
    const vw = innerWidth, vh = innerHeight, m = 8;
    let left = Math.min(Math.max(m, r.left), vw - w - m);
    let top = r.bottom + 6;
    if (top + h > vh - m && r.top - h - 6 > m) top = r.top - h - 6;
    top = Math.max(m, Math.min(top, vh - h - m));
    POP.style.left = `${Math.round(left)}px`;
    POP.style.top = `${Math.round(top)}px`;
    if (ABIERTO.ancho) POP.style.minWidth = `${Math.round(r.width)}px`;
  }
  // Con un diálogo modal abierto, lo que queda fuera de él es inerte: la ventana flotante tiene que ir DENTRO del
  // diálogo del campo (si no, el clic atraviesa hasta el diálogo, o a su fondo, que lo cierra)
  function anfitrion(ctl) {
    const modales = [...document.querySelectorAll('dialog:modal')];
    return ctl.closest('dialog:modal') || modales[modales.length - 1] || document.body;
  }
  function abrir(estado, html, alAbrir) {
    pop();
    if (ABIERTO) cerrar(false);
    const casa = anfitrion(estado.ctl);
    if (POP.parentNode !== casa) casa.append(POP);
    ABIERTO = estado;
    POP.className = `campo-pop campo-pop-${estado.tipo}`;
    POP.style.minWidth = '';
    POP.innerHTML = html;
    try { POP.showPopover(); } catch { /* sin popover: queda flotando igual */ }
    POP.hidden = false;
    estado.ctl.setAttribute('aria-expanded', 'true');
    colocar();
    alAbrir?.(POP);
    // Nace del botón del campo (Mov.morph); si no se puede, la entrada corta de siempre
    if (window.Mov && !Mov.reduce() && !Mov.morph?.(POP, estado.ctl, { duration: 380 })) {
      POP.animate([{ opacity: 0, transform: 'translateY(-4px) scale(0.98)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    }
  }
  function cerrar(devolverFoco) {
    if (!ABIERTO) return;
    const { ctl } = ABIERTO;
    ctl.setAttribute('aria-expanded', 'false');
    ctl.removeAttribute('aria-activedescendant');
    ABIERTO = null;
    try { POP.hidePopover(); } catch { /* nada */ }
    POP.hidden = true;
    POP.innerHTML = '';
    if (devolverFoco) ctl.focus({ preventScroll: true });
  }

  // Rejilla con foco móvil (flechas, Inicio/Fin) dentro de una zona: los botones [data-celda] por columnas
  function rejilla(zona, cols, alElegir) {
    const celdas = () => [...zona.querySelectorAll('[data-celda]:not(:disabled)')];
    zona.addEventListener('keydown', (e) => {
      const cs = celdas(), i = cs.indexOf(document.activeElement);
      if (i < 0) return;
      const salto = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
      let j = null;
      if (salto) j = Math.min(cs.length - 1, Math.max(0, i + salto));
      if (e.key === 'Home') j = 0;
      if (e.key === 'End') j = cs.length - 1;
      if (j !== null) { e.preventDefault(); cs.forEach((c) => { c.tabIndex = -1; }); cs[j].tabIndex = 0; cs[j].focus(); }
    });
    zona.addEventListener('click', (e) => { const c = e.target.closest('[data-celda]'); if (c && !c.disabled) alElegir(c); });
  }

  /* ---------- Arrastrar en horizontal para cambiar un valor (fecha, hora, número) ---------- */
  function arrastrable(nodo, { paso, cambiar, puede = () => true, alEmpezar, alTerminar }) {
    nodo.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !puede(e)) return;
      const x0 = e.clientX, y0 = e.clientY;
      let activo = false, ultimo = 0;
      const mover = (ev) => {
        const dx = ev.clientX - x0;
        if (!activo) {
          if (Math.abs(dx) < 5 || Math.abs(dx) < Math.abs(ev.clientY - y0)) return;
          activo = true;
          nodo.setPointerCapture?.(e.pointerId);
          nodo.classList.add('is-arrastrando');
          alEmpezar?.();
        }
        ev.preventDefault();
        const n = Math.trunc(dx / paso);
        if (n !== ultimo) { cambiar(n - ultimo, false); ultimo = n; }
      };
      const fin = () => {
        nodo.removeEventListener('pointermove', mover);
        nodo.removeEventListener('pointerup', fin);
        nodo.removeEventListener('pointercancel', fin);
        if (!activo) return;
        nodo.classList.remove('is-arrastrando');
        nodo.dataset.arrastrado = '1';  // el clic que llega al soltar no abre nada
        setTimeout(() => { delete nodo.dataset.arrastrado; }, 0);
        cambiar(0, true);
        alTerminar?.();
      };
      nodo.addEventListener('pointermove', mover);
      nodo.addEventListener('pointerup', fin);
      nodo.addEventListener('pointercancel', fin);
    });
  }

  /* ================= Lista (select) ================= */
  function lista(el) {
    const ctl = document.createElement('button');
    ctl.type = 'button';
    ctl.className = clasesDe(el, el.classList.contains('select') ? 'select campo-boton' : 'campo-boton is-plano');
    ctl.setAttribute('role', 'combobox');
    ctl.setAttribute('aria-haspopup', 'listbox');
    ctl.setAttribute('aria-expanded', 'false');
    const valId = nuevoId('campo-v');
    ctl.innerHTML = `<span class="campo-valor" id="${valId}"></span>`;
    const pintar = () => {
      const o = el.selectedOptions?.[0];
      ctl.querySelector('.campo-valor').textContent = o ? o.textContent.trim() : '';
      ctl.classList.toggle('is-vacio', !o || o.value === '');
    };
    el.after(ctl);
    nombrar(el, ctl, valId);
    enlazar(el, ctl, pintar);
    vigilarValor(el, pintar);
    pintar();
    const opciones = () => [...el.querySelectorAll('option')].filter((o) => !o.hidden);
    const elegir = (o) => { if (!o || o.disabled) return; emitir(el, o.value); cerrar(true); };
    function abrirLista(filtro = '') {
      const ops = opciones();
      const largo = ops.length > 12;
      const listId = nuevoId('campo-lb');
      const pintarOps = (q) => {
        const f = plegar;
        let grupo = null, html = '';
        ops.forEach((o, i) => {
          if (q && !f(o.textContent).includes(f(q))) return;
          const g = o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : null;
          if (g !== grupo) { grupo = g; if (g) html += `<div class="campo-lb-grupo" role="presentation">${esc(g)}</div>`; }
          html += `<div class="campo-op${o.selected ? ' is-elegida' : ''}${o.disabled ? ' is-off' : ''}" role="option" id="${listId}-${i}" data-i="${i}" aria-selected="${o.selected}" ${o.disabled ? 'aria-disabled="true"' : ''}>
            <span class="campo-op-txt">${esc(o.textContent.trim()) || '&nbsp;'}</span>${o.selected ? icon('check', 'icon-sm campo-op-ok') : ''}</div>`;
        });
        return html || '<p class="campo-lb-nada">Nada coincide</p>';
      };
      abrir({ tipo: 'lista', ctl, ancho: true }, `${largo ? `<div class="campo-lb-buscar">${icon('search', 'icon-sm')}<input class="campo-lb-q" type="search" placeholder="Buscar…" aria-label="Buscar en la lista" aria-controls="${listId}" autocomplete="off" data-nativo></div>` : ''}
        <div class="campo-lb" role="listbox" id="${listId}" tabindex="-1">${pintarOps(filtro)}</div>`, (P) => {
        ctl.setAttribute('aria-controls', listId);
        const lb = P.querySelector('.campo-lb');
        let activa = ops.findIndex((o) => o.selected);
        const marcar = (i, ver = true) => {
          const nodos = [...lb.querySelectorAll('.campo-op:not(.is-off)')];
          if (!nodos.length) return;
          const actual = lb.querySelector(`[data-i="${i}"]`) && !lb.querySelector(`[data-i="${i}"]`).classList.contains('is-off') ? i : Number(nodos[0].dataset.i);
          activa = actual;
          lb.querySelectorAll('.is-activa').forEach((n) => n.classList.remove('is-activa'));
          const n = lb.querySelector(`[data-i="${actual}"]`);
          n.classList.add('is-activa');
          ctl.setAttribute('aria-activedescendant', n.id);
          lb.setAttribute('aria-activedescendant', n.id);
          if (ver) n.scrollIntoView({ block: 'nearest' });
        };
        marcar(activa < 0 ? 0 : activa);
        const mover = (paso) => {
          const nodos = [...lb.querySelectorAll('.campo-op:not(.is-off)')].map((n) => Number(n.dataset.i));
          const k = nodos.indexOf(activa);
          marcar(nodos[Math.min(nodos.length - 1, Math.max(0, (k < 0 ? 0 : k) + paso))]);
        };
        const teclas = (e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); mover(1); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); mover(-1); }
          else if (e.key === 'Home' && e.target === lb) { e.preventDefault(); mover(-1e6); }
          else if (e.key === 'End' && e.target === lb) { e.preventDefault(); mover(1e6); }
          else if (e.key === 'PageDown') { e.preventDefault(); mover(8); }
          else if (e.key === 'PageUp') { e.preventDefault(); mover(-8); }
          else if (e.key === 'Enter' || (e.key === ' ' && e.target === lb)) { e.preventDefault(); elegir(ops[activa]); }
          else if (!largo && e.key.length === 1 && /\S/.test(e.key)) {  // escribir salta a la primera que empieza así
            const f = plegar;
            const i = ops.findIndex((o, k) => k > activa && f(o.textContent.trim()).startsWith(f(e.key)));
            const j = i >= 0 ? i : ops.findIndex((o) => f(o.textContent.trim()).startsWith(f(e.key)));
            if (j >= 0) marcar(j);
          }
        };
        lb.addEventListener('click', (e) => { const n = e.target.closest('.campo-op'); if (n) elegir(ops[Number(n.dataset.i)]); });
        lb.addEventListener('pointermove', (e) => { const n = e.target.closest('.campo-op:not(.is-off)'); if (n && Number(n.dataset.i) !== activa) marcar(Number(n.dataset.i), false); });
        lb.addEventListener('keydown', teclas);
        const q = P.querySelector('.campo-lb-q');
        if (q) {
          q.value = filtro;
          q.addEventListener('input', () => { lb.innerHTML = pintarOps(q.value.trim()); marcar(-1); });
          q.addEventListener('keydown', teclas);
          q.focus();
        } else lb.focus({ preventScroll: true });
      });
    }
    ctl.addEventListener('click', () => { if (ABIERTO?.ctl === ctl) cerrar(true); else abrirLista(); });
    ctl.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key) || (e.altKey && e.key === 'ArrowDown')) { e.preventDefault(); abrirLista(); }
    });
    return ctl;
  }

  /* ================= Fecha ================= */
  function fecha(el) {
    const ctl = document.createElement('button');
    ctl.type = 'button';
    ctl.className = clasesDe(el, 'input campo-boton campo-fecha');
    ctl.setAttribute('aria-haspopup', 'dialog');
    ctl.setAttribute('aria-expanded', 'false');
    const valId = nuevoId('campo-v');
    ctl.innerHTML = `${icon('calendar', 'icon-sm campo-ico')}<span class="campo-valor" id="${valId}"></span>`;
    const vacio = el.dataset.vacio || el.placeholder || 'Sin fecha';
    const pintar = () => {
      const d = fechaDe(el.value);
      const t = isoDe(hoy());
      let txt = vacio;
      if (d) {
        const n = Math.round((d - new Date(`${t}T12:00`)) / 864e5);
        txt = n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : n === -1 ? 'Ayer' : (d.getFullYear() === hoy().getFullYear() ? corto : conAno).format(d);
      }
      ctl.querySelector('.campo-valor').textContent = txt;
      ctl.classList.toggle('is-vacio', !d);
    };
    el.after(ctl);
    nombrar(el, ctl, valId);
    enlazar(el, ctl, pintar);
    vigilarValor(el, pintar);
    pintar();
    const dentro = (d) => { const s = isoDe(d); return (!el.min || s >= el.min) && (!el.max || s <= el.max); };
    const poner = (d, final = true) => { if (d && !dentro(d)) return; emitir(el, d ? isoDe(d) : '', { final }); };
    let vista = null;
    function calendarioHTML() {
      const sel = fechaDe(el.value), t = isoDe(hoy());
      const primero = new Date(vista.getFullYear(), vista.getMonth(), 1, 12);
      const ini = masDias(primero, -((primero.getDay() + 6) % 7));
      let celdas = '';
      for (let k = 0; k < 42; k++) {
        const d = masDias(ini, k), s = isoDe(d);
        const fuera = d.getMonth() !== vista.getMonth();
        celdas += `<button type="button" class="campo-dia${fuera ? ' is-fuera' : ''}${s === t ? ' is-hoy' : ''}${sel && s === isoDe(sel) ? ' is-elegida' : ''}" data-celda data-dia="${s}"
          tabindex="${sel ? (s === isoDe(sel) ? 0 : -1) : s === t ? 0 : -1}" aria-label="${conAno.format(d)}" ${sel && s === isoDe(sel) ? 'aria-pressed="true"' : ''} ${dentro(d) ? '' : 'disabled'}>${d.getDate()}</button>`;
      }
      const lunes = masDias(hoy(), ((8 - hoy().getDay()) % 7) || 7);
      const atajos = [['Hoy', hoy()], ['Mañana', masDias(hoy(), 1)], [`Lunes ${lunes.getDate()}`, lunes], ['En una semana', masDias(hoy(), 7)]]
        .filter(([, d]) => dentro(d));
      return `<div class="campo-cal" role="group" aria-label="Elegir fecha">
        <div class="campo-atajos">${atajos.map(([l, d]) => `<button type="button" class="chip chip-sm" data-atajo="${isoDe(d)}" aria-pressed="${!!sel && isoDe(sel) === isoDe(d)}">${esc(l)}</button>`).join('')}
          ${!el.required && el.value ? `<button type="button" class="chip chip-sm campo-quitar" data-atajo="">${icon('x', 'icon-sm')}Quitar</button>` : ''}</div>
        <div class="campo-cal-cab">
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-mes="-1" aria-label="Mes anterior">${icon('chevron-left', 'icon-sm')}</button>
          <span class="campo-cal-mes" aria-live="polite">${mesAno.format(vista).replace(' de ', ' ')}</span>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-mes="1" aria-label="Mes siguiente">${icon('chevron-right', 'icon-sm')}</button>
        </div>
        <div class="campo-cal-sem" aria-hidden="true">${DIAS.map((d) => `<span>${d}</span>`).join('')}</div>
        <div class="campo-cal-dias">${celdas}</div></div>`;
    }
    function abrirCal() {
      vista = fechaDe(el.value) || hoy();
      const repintar = (foco) => {
        POP.querySelector('.campo-cal').outerHTML = calendarioHTML();
        enganchar(foco);
      };
      const enganchar = (foco) => {
        const zona = POP.querySelector('.campo-cal-dias');
        rejilla(zona, 7, (c) => { poner(fechaDe(c.dataset.dia)); cerrar(true); });
        zona.addEventListener('keydown', (e) => {
          if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); vista = new Date(vista.getFullYear(), vista.getMonth() + (e.key === 'PageDown' ? 1 : -1), 1, 12); repintar(true); }
        });
        POP.querySelectorAll('[data-mes]').forEach((b) => b.addEventListener('click', () => { vista = new Date(vista.getFullYear(), vista.getMonth() + Number(b.dataset.mes), 1, 12); repintar(false); POP.querySelector(`[data-mes="${b.dataset.mes}"]`)?.focus(); }));
        POP.querySelectorAll('[data-atajo]').forEach((b) => b.addEventListener('click', () => { poner(fechaDe(b.dataset.atajo)); cerrar(true); }));
        if (foco) (POP.querySelector('.campo-dia[tabindex="0"]:not(:disabled)') || POP.querySelector('.campo-dia:not(:disabled)'))?.focus();
      };
      abrir({ tipo: 'fecha', ctl }, calendarioHTML(), () => enganchar(true));
    }
    ctl.addEventListener('click', () => { if (ctl.dataset.arrastrado) return; if (ABIERTO?.ctl === ctl) cerrar(true); else abrirCal(); });
    ctl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (e.altKey) { abrirCal(); return; }
        poner(masDias(fechaDe(el.value) || hoy(), (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 7 : 1)));
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !el.required) { e.preventDefault(); poner(null); }
    });
    let base = null;
    arrastrable(ctl, { paso: 14, alEmpezar: () => { cerrar(false); base = fechaDe(el.value) || hoy(); },
      cambiar: (n, final) => { base = masDias(base, n); poner(base, final); } });
    return ctl;
  }

  /* ================= Hora ================= */
  /* Un campo de texto con `data-campo-hora` (las horas que antes se escribían) es igual: guarda «HH:MM» en el texto.
     Sus clases son enganches del código de su página, así que el botón NO las copia: su aspecto sale de
     `data-campo-clase` (o el de un campo normal) y `data-campo-sin-icono` quita el reloj. */
  const hhmm = (v) => { const t = window.parseTime ? parseTime(v) : (/^\d{2}:\d{2}/.test(v || '') ? v.slice(0, 5) : ''); return t || ''; };
  function hora(el) {
    const ctl = document.createElement('button');
    ctl.type = 'button';
    const texto = el.type !== 'time';
    const aspecto = el.dataset.campoClase ? `campo-boton campo-hora ${el.dataset.campoClase}` : 'input campo-boton campo-hora';
    ctl.className = texto ? aspecto + (el.classList.contains('input-sm') ? ' input-sm' : '') : clasesDe(el, aspecto);
    ctl.setAttribute('aria-haspopup', 'dialog');
    ctl.setAttribute('aria-expanded', 'false');
    const valId = nuevoId('campo-v');
    ctl.innerHTML = `${el.hasAttribute('data-campo-sin-icono') ? '' : icon('clock', 'icon-sm campo-ico')}<span class="campo-valor tabular" id="${valId}"></span>`;
    const vacio = el.dataset.vacio || el.placeholder || 'Sin hora';
    const pintar = () => {
      const v = hhmm(el.value);
      ctl.querySelector('.campo-valor').textContent = v || vacio;
      ctl.classList.toggle('is-vacio', !v);
    };
    el.after(ctl);
    nombrar(el, ctl, valId);
    enlazar(el, ctl, pintar);
    vigilarValor(el, pintar);
    pintar();
    const paso = () => Math.max(1, Math.round((Number(el.step) || 300) / 60));  // minutos
    const mins = () => { const v = hhmm(el.value); return v ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5)) : null; };
    const poner = (m, final = true) => {
      if (m === null) { emitir(el, '', { final }); return; }
      m = ((Math.round(m) % 1440) + 1440) % 1440;
      emitir(el, `${pad(Math.floor(m / 60))}:${pad(m % 60)}`, { final });
    };
    /* Reloj de esfera: primero la hora (fuera 00–11, dentro 12–23) y luego los minutos. Se pulsa o se arrastra la aguja;
       al soltar en la hora pasa a los minutos y al soltar en los minutos se cierra. Con el teclado, la esfera es un
       control deslizante: flechas, Re Pág / Av Pág (una hora o 15 min), Inicio/Fin e Intro para seguir. */
    const R_FUERA = 0.82, R_DENTRO = 0.55;  // radios de los anillos, en fracción del radio de la esfera
    function relojHTML(etapa) {
      const m = mins(), h = m === null ? null : Math.floor(m / 60), mm = m === null ? null : m % 60;
      const marcas = etapa === 'h'
        ? Array.from({ length: 24 }, (_, k) => {
          const dentro = k >= 12;
          return `<span class="campo-marca tabular${dentro ? ' is-dentro' : ''}${k < 7 || k > 22 ? ' is-noche' : ''}${k === h ? ' is-elegida' : ''}" style="--a:${(k % 12) * 30}deg;--r:${dentro ? R_DENTRO : R_FUERA}" aria-hidden="true">${pad(k)}</span>`;
        }).join('')
        : Array.from({ length: 12 }, (_, k) => `<span class="campo-marca tabular${k * 5 === mm ? ' is-elegida' : ''}" style="--a:${k * 30}deg;--r:${R_FUERA}" aria-hidden="true">${pad(k * 5)}</span>`).join('');
      const etiqueta = etapa === 'h' ? 'Hora' : 'Minutos';
      const ahora = etapa === 'h' ? h : mm;
      return `<div class="campo-reloj" role="group" aria-label="Elegir hora" data-etapa="${etapa}">
        <div class="campo-reloj-cab">
          <span class="campo-reloj-valor tabular"><button type="button" class="campo-reloj-parte" data-ir="h" aria-pressed="${etapa === 'h'}" aria-label="Cambiar la hora">${h === null ? '--' : pad(h)}</button><span aria-hidden="true">:</span><button type="button" class="campo-reloj-parte" data-ir="m" aria-pressed="${etapa === 'm'}" aria-label="Cambiar los minutos">${mm === null ? '--' : pad(mm)}</button></span>
          ${!el.required && m !== null ? `<button type="button" class="chip chip-sm campo-quitar" data-quitar aria-label="Quitar la hora" title="Quitar la hora">${icon('x', 'icon-sm')}</button>` : ''}</div>
        <div class="campo-esfera" tabindex="0" role="slider" aria-label="${etiqueta}" aria-valuemin="0" aria-valuemax="${etapa === 'h' ? 23 : 59}"
          aria-valuenow="${ahora ?? ''}" aria-valuetext="${m === null ? 'Sin hora' : `${pad(h)}:${pad(mm)}`}" title="${etapa === 'h' ? 'Toca o arrastra la hora · dentro, de 12 a 23' : 'Arrastra para afinar el minuto'}">
          <span class="campo-aguja${ahora === null ? ' is-vacia' : ''}" aria-hidden="true"></span><span class="campo-centro" aria-hidden="true"></span>${marcas}</div></div>`;
    }
    function abrirReloj(etapa0 = 'h') {
      let etapa = etapa0, giro = null;  // giro: ángulo acumulado de la aguja (sin dar la vuelta larga al pasar de 359 a 0)
      const pasoMin = () => Math.max(1, paso());
      const colocarAguja = (animar) => {
        const esf = POP.querySelector('.campo-esfera'), aguja = esf?.querySelector('.campo-aguja');
        if (!aguja) return;
        const m = mins();
        const v = m === null ? null : etapa === 'h' ? Math.floor(m / 60) : m % 60;
        aguja.classList.toggle('is-vacia', v === null);
        if (v === null) return;
        const ang = etapa === 'h' ? (v % 12) * 30 : v * 6;
        if (giro === null) giro = ang; else giro += ((ang - giro) % 360 + 540) % 360 - 180;
        aguja.classList.toggle('is-sin-giro', !animar);
        aguja.style.setProperty('--giro', `${giro}deg`);
        aguja.style.setProperty('--largo', etapa === 'h' && v >= 12 ? R_DENTRO : R_FUERA);
        const sel = pad(v);
        esf.querySelectorAll('.campo-marca').forEach((x) => x.classList.toggle('is-elegida', x.textContent === sel && (etapa === 'h' || v % 5 === 0)));
        esf.setAttribute('aria-valuenow', v);
        esf.setAttribute('aria-valuetext', `${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
        const [ph, pm] = POP.querySelectorAll('.campo-reloj-parte');
        if (ph) ph.textContent = pad(Math.floor(m / 60));
        if (pm) pm.textContent = pad(m % 60);
      };
      // De un punto de la esfera al valor: ángulo desde las 12 y, en las horas, qué anillo (por la distancia al centro)
      const valorEn = (esf, x, y) => {
        const r = esf.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const ang = (Math.atan2(x - cx, cy - y) * 180 / Math.PI + 360) % 360;
        if (etapa === 'h') {
          const dentro = Math.hypot(x - cx, y - cy) < (r.width / 2) * (R_FUERA + R_DENTRO) / 2;
          return (Math.round(ang / 30) % 12) + (dentro ? 12 : 0);
        }
        const p = pasoMin();
        return (Math.round(ang / 6 / p) * p) % 60;
      };
      const ponerParte = (v, final) => {
        const m = mins();
        if (etapa === 'h') poner(v * 60 + (m === null ? 0 : m % 60), final);
        else poner((m === null ? 9 * 60 : Math.floor(m / 60) * 60) + v, final);
        colocarAguja(true);
      };
      const cambiarEtapa = (nueva, foco = true) => {
        if (nueva === etapa && POP.querySelector('.campo-esfera')) return;
        const vieja = POP.querySelector('.campo-reloj');
        etapa = nueva; giro = null;
        vieja.outerHTML = relojHTML(etapa);
        enganchar();
        colocarAguja(false);
        if (window.Mov && !Mov.reduce()) {
          POP.querySelectorAll('.campo-marca').forEach((x, i) => x.animate([{ opacity: 0, scale: '0.6' }, { opacity: 1, scale: '1' }],
            { duration: 260, delay: (i % 12) * 12, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }));
        }
        if (foco) POP.querySelector('.campo-esfera')?.focus({ preventScroll: true });
      };
      const terminar = () => { cerrar(true); };
      function enganchar() {
        const esf = POP.querySelector('.campo-esfera');
        esf.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          esf.focus({ preventScroll: true });
          esf.setPointerCapture?.(e.pointerId);
          esf.classList.add('is-arrastrando');
          ponerParte(valorEn(esf, e.clientX, e.clientY), false);
          const mover = (ev) => ponerParte(valorEn(esf, ev.clientX, ev.clientY), false);
          const soltar = (ev) => {
            esf.removeEventListener('pointermove', mover);
            esf.removeEventListener('pointerup', soltar);
            esf.removeEventListener('pointercancel', soltar);
            esf.classList.remove('is-arrastrando');
            if (ev.type === 'pointercancel') return;
            ponerParte(valorEn(esf, ev.clientX, ev.clientY), true);
            if (etapa === 'h') setTimeout(() => cambiarEtapa('m'), 140); else setTimeout(terminar, 160);
          };
          esf.addEventListener('pointermove', mover);
          esf.addEventListener('pointerup', soltar);
          esf.addEventListener('pointercancel', soltar);
        });
        esf.addEventListener('keydown', (e) => {
          const m = mins(), v = m === null ? null : etapa === 'h' ? Math.floor(m / 60) : m % 60;
          const tope = etapa === 'h' ? 24 : 60, p = etapa === 'h' ? 1 : pasoMin();
          const salto = { ArrowUp: p, ArrowRight: p, ArrowDown: -p, ArrowLeft: -p, PageUp: etapa === 'h' ? 3 : 15, PageDown: etapa === 'h' ? -3 : -15 }[e.key];
          if (salto) {
            e.preventDefault();
            const base = v ?? (etapa === 'h' ? 9 : 0);
            ponerParte(((Math.round(base / p) * p + salto) % tope + tope) % tope, true);
          } else if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            ponerParte(e.key === 'Home' ? 0 : tope - p, true);
          } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (v === null) ponerParte(etapa === 'h' ? 9 : 0, true);
            if (etapa === 'h') cambiarEtapa('m'); else terminar();
          }
        });
        POP.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => cambiarEtapa(b.dataset.ir)));
        POP.querySelector('[data-quitar]')?.addEventListener('click', () => { poner(null); cerrar(true); });
      }
      abrir({ tipo: 'hora', ctl }, relojHTML(etapa), () => {
        enganchar();
        colocarAguja(false);
        POP.querySelector('.campo-esfera')?.focus({ preventScroll: true });
      });
    }
    ctl.addEventListener('click', () => { if (ctl.dataset.arrastrado) return; if (ABIERTO?.ctl === ctl) cerrar(true); else abrirReloj(); });
    // Escribir cifras pone la hora: «9» = 09:00, «930» = 09:30, «1830» = 18:30 (como el control del sistema). Mientras
    // se escribe solo se ve (evento input); se confirma (change) con Intro, al salir o tras una pausa; Esc lo deshace.
    let cifras = '', tCifras = null, antes = null;
    const confirmar = () => {
      clearTimeout(tCifras);
      if (antes === null) return;
      cifras = ''; antes = null;
      emitir(el, el.value);
    };
    ctl.addEventListener('blur', confirmar);
    ctl.addEventListener('keydown', (e) => {
      if (/^\d$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (antes === null) antes = el.value;
        clearTimeout(tCifras);
        cifras = (cifras + e.key).slice(-4);
        tCifras = setTimeout(confirmar, 1500);
        const h = cifras.length <= 2 ? Number(cifras) : Number(cifras.slice(0, -2)), m = cifras.length <= 2 ? 0 : Number(cifras.slice(-2));
        if (h < 24 && m < 60) poner(h * 60 + m, false);
        return;
      }
      if (antes !== null && e.key === 'Enter') { e.preventDefault(); confirmar(); return; }
      if (antes !== null && e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        clearTimeout(tCifras);
        emitir(el, antes, { final: false });
        cifras = ''; antes = null;
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (e.altKey) { abrirReloj(); return; }
        const p = e.shiftKey ? 60 : Math.max(5, paso());
        const m = mins();
        poner(m === null ? 9 * 60 : Math.round(m / p) * p + (e.key === 'ArrowUp' ? p : -p));
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !el.required) { e.preventDefault(); poner(null); }
    });
    let base = null;
    arrastrable(ctl, { paso: 8, alEmpezar: () => { cerrar(false); base = mins() ?? 9 * 60; },
      cambiar: (n, final) => { base += n * Math.max(5, paso()); poner(base, final); } });
    return ctl;
  }

  /* ================= Número: − valor +, y arrastrar ================= */
  function numero(el) {
    const caja = document.createElement('span');
    caja.className = clasesDe(el, 'campo-num');
    el.before(caja);
    const menos = document.createElement('button'), mas = document.createElement('button');
    [menos, mas].forEach((b, k) => {
      b.type = 'button';
      b.tabIndex = -1;  // con el teclado ya están ↑/↓ en el propio campo
      b.className = 'campo-num-btn';
      b.innerHTML = icon(k ? 'plus' : 'minus', 'icon-sm');
      b.setAttribute('aria-label', k ? 'Sumar' : 'Restar');
    });
    caja.append(menos, el, mas);
    // Un <label> que envuelve el campo se asocia a lo primero que lleva dentro, y ahora eso es «−»: pulsar el rótulo
    // restaba uno y el campo se quedaba sin nombre. Con `for` vuelve a ser el del campo.
    const rotulo = caja.closest('label');
    if (rotulo && !rotulo.htmlFor) {
      if (!el.id) el.id = nuevoId('campo-n');
      rotulo.htmlFor = el.id;
    }
    el.classList.add('campo-num-in');
    el.dataset.campo = '1';
    const decimales = () => ((String(el.step || '1').split('.')[1] || '').length);
    const paso = () => (el.step && el.step !== 'any' ? Number(el.step) : 1);
    const limitar = (v) => {
      if (el.min !== '' && v < Number(el.min)) v = Number(el.min);
      if (el.max !== '' && v > Number(el.max)) v = Number(el.max);
      return Number(v.toFixed(decimales()));
    };
    const sumar = (n, final = true) => {
      const actual = el.value === '' ? (el.min !== '' && Number(el.min) > 0 ? Number(el.min) - paso() : 0) : Number(el.value);
      emitir(el, String(limitar(actual + n * paso())), { final });
    };
    const sync = () => { menos.disabled = mas.disabled = el.disabled || el.readOnly; caja.hidden = el.hidden; };
    sync();
    new MutationObserver(sync).observe(el, { attributes: true, attributeFilter: ['disabled', 'readonly', 'hidden'] });
    // Mantener pulsado repite
    [[menos, -1], [mas, 1]].forEach(([b, s]) => {
      let t = null;
      const parar = () => { clearTimeout(t); t = null; };
      b.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        e.preventDefault();
        sumar(s);
        const repetir = (ms) => { t = setTimeout(() => { sumar(s); repetir(Math.max(40, ms * 0.8)); }, ms); };
        repetir(380);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, parar));
      b.addEventListener('click', (e) => e.preventDefault());
    });
    arrastrable(el, { paso: 10, puede: () => document.activeElement !== el && !el.disabled && !el.readOnly,
      alEmpezar: () => caja.classList.add('is-arrastrando'), alTerminar: () => caja.classList.remove('is-arrastrando'),
      cambiar: (n, final) => { if (n) sumar(n, final); else emitir(el, el.value, { final: true }); } });
    return caja;
  }

  /* ================= Color ================= */
  const PALETA = ['#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#ec4899', '#f43f5e', '#78716c', '#64748b'];
  const hexAHsl = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return [210, 70, 55];
    const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, Math.round(l * 100)];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [Math.round(h * 60), Math.round(s * 100), Math.round(l * 100)];
  };
  const hslAHex = (h, s, l) => {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, '0');
    return `#${f(0)}${f(8)}${f(4)}`;
  };
  function color(el) {
    const ctl = document.createElement('button');
    ctl.type = 'button';
    ctl.className = clasesDe(el, 'campo-boton campo-color');
    ctl.setAttribute('aria-haspopup', 'dialog');
    ctl.setAttribute('aria-expanded', 'false');
    const valId = nuevoId('campo-v');
    ctl.innerHTML = `<span class="campo-muestra" aria-hidden="true"></span><span class="campo-valor tabular" id="${valId}"></span>`;
    const pintar = () => {
      ctl.querySelector('.campo-muestra').style.background = el.value || '#000000';
      ctl.querySelector('.campo-valor').textContent = (el.value || '').toUpperCase();
    };
    el.after(ctl);
    nombrar(el, ctl, valId);
    enlazar(el, ctl, pintar);
    vigilarValor(el, pintar);
    pintar();
    function abrirColor() {
      let [h, s, l] = hexAHsl(el.value);
      const html = () => `<div class="campo-paleta" role="group" aria-label="Elegir color">
        <div class="campo-muestras">${PALETA.map((c) => `<button type="button" class="campo-sw${c === el.value ? ' is-elegida' : ''}" data-celda data-c="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="${c === el.value}" tabindex="${c === el.value ? 0 : -1}"></button>`).join('')}</div>
        <label class="campo-desliz"><span class="tiny muted">Tono</span><input type="range" min="0" max="359" value="${h}" data-k="h" data-nativo class="campo-tono"></label>
        <label class="campo-desliz"><span class="tiny muted">Intensidad</span><input type="range" min="0" max="100" value="${s}" data-k="s" data-nativo></label>
        <label class="campo-desliz"><span class="tiny muted">Luz</span><input type="range" min="5" max="95" value="${l}" data-k="l" data-nativo></label></div>`;
      abrir({ tipo: 'color', ctl }, html(), (P) => {
        rejilla(P.querySelector('.campo-muestras'), 8, (c) => { emitir(el, c.dataset.c); cerrar(true); });
        P.querySelectorAll('input[type=range]').forEach((r) => {
          r.addEventListener('input', () => { ({ h, s, l } = { h, s, l, [r.dataset.k]: Number(r.value) }); emitir(el, hslAHex(h, s, l), { final: false }); });
          r.addEventListener('change', () => emitir(el, hslAHex(h, s, l)));
        });
        (P.querySelector('.campo-sw[tabindex="0"]') || P.querySelector('.campo-sw')).tabIndex = 0;
        (P.querySelector('.campo-sw[tabindex="0"]'))?.focus();
      });
    }
    ctl.addEventListener('click', () => { if (ABIERTO?.ctl === ctl) cerrar(true); else abrirColor(); });
    return ctl;
  }

  /* ---------- Aplicar a todo lo que haya y a lo que llegue ---------- */
  function mejorar(raiz = document) {
    const lista_ = raiz.matches?.(SEL) ? [raiz] : [];
    raiz.querySelectorAll?.(SEL).forEach((el) => lista_.push(el));
    lista_.forEach((el) => {
      if (el.dataset.campo || el.closest('[data-nativo], .campo-pop')) return;
      el.dataset.campo = '1';
      try {
        if (el.tagName === 'SELECT') lista(el);
        else if (el.type === 'date') fecha(el);
        else if (el.type === 'time' || el.hasAttribute('data-campo-hora')) hora(el);
        else if (el.type === 'number') numero(el);
        else if (el.type === 'color') color(el);
      } catch (e) { console.error('campos.js', e); }
    });
  }
  let pendiente = false;
  const nuevos = new Set();
  const mo = new MutationObserver((muts) => {
    muts.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) nuevos.add(n); }));
    if (pendiente || !nuevos.size) return;
    pendiente = true;
    queueMicrotask(() => {
      pendiente = false;
      const ns = [...nuevos];
      nuevos.clear();
      ns.forEach((n) => { if (n.isConnected) mejorar(n); });
    });
  });
  function arrancar() {
    mejorar(document);
    mo.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();

  window.Campos = { mejorar, cerrar: () => cerrar(false) };
})();
