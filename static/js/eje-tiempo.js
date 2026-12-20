/* ==========================================================================
   eje-tiempo.js — elegir una franja horaria arrastrando sobre un eje, sin escribir minutos: `EjeTiempo.crear(host, op)`.
   Lo usa el formulario de Nueva rutina (rutinas.js): la franja de la rutina en un eje del día entero y, en cada paso, un
   eje que solo abarca la franja de la rutina (más precisión donde hace falta).

     const eje = EjeTiempo.crear(host, {
       desde: 0, hasta: 1440,          // lo que abarca el eje (minutos del día)
       inicio: 480, fin: 510,          // la franja elegida
       paso: 5,                        // iman (minutos)
       minimo: 5,                      // duración mínima
       marcas: 60,                     // cada cuánto una raya (y etiqueta si cabe)
       fondo: [{ a, b, titulo }],      // otras cosas ese día (tenues, para ver los huecos)
       etiqueta: 'Franja de la rutina',
       compacto: false,                // sin etiquetas de horas (ejes de los pasos)
       onCambio: (inicio, fin, { final }) => {},   // final = al soltar (o con el teclado)
     });
     eje.set(inicio, fin) · eje.get() → { inicio, fin } · eje.rango(desde, hasta) · eje.fondo(lista) · eje.destruir()

   Con el ratón o el dedo: arrastrar la franja la mueve, sus bordes la estiran, y arrastrar en un hueco del eje dibuja una
   nueva. Con el teclado: cada borde es un deslizador (← → de 5 en 5 min, Mayús = 30 min, Inicio/Fin) y la franja entera
   se mueve con ← → cuando tiene el foco. Sin DOM ajeno: todo vive dentro de `host`.
   ========================================================================== */
(function () {
  'use strict';
  const hhmm = (m) => { const v = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`; };
  const fin24 = (m) => (m >= 1440 ? '24:00' : hhmm(m));
  const dur = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
  const esc = (s) => escapeHtml(String(s ?? ''));

  function crear(host, op = {}) {
    const o = { desde: 0, hasta: 1440, inicio: 480, fin: 510, paso: 5, minimo: 5, marcas: 60, fondo: [], etiqueta: 'Franja', compacto: false, onCambio: () => {}, ...op };
    const st = { desde: o.desde, hasta: o.hasta, inicio: o.inicio, fin: o.fin, fondo: o.fondo || [] };
    host.classList.add('eje');
    host.classList.toggle('is-compacto', !!o.compacto);
    host.innerHTML = `<div class="eje-pista" data-eje-pista>
        <div class="eje-marcas" aria-hidden="true"></div>
        <div class="eje-fondo" aria-hidden="true"></div>
        <div class="eje-sel" data-eje-sel tabindex="0" role="group" aria-roledescription="franja" aria-keyshortcuts="ArrowLeft ArrowRight">
          <span class="eje-sel-txt tabular" aria-hidden="true"></span>
          <span class="eje-asa is-a" data-eje-asa="a" role="slider" tabindex="0" aria-label="${esc(o.etiqueta)}: empieza"></span>
          <span class="eje-asa is-b" data-eje-asa="b" role="slider" tabindex="0" aria-label="${esc(o.etiqueta)}: acaba"></span>
        </div>
      </div>
      ${o.compacto ? '' : '<div class="eje-horas tabular" aria-hidden="true"></div>'}`;
    const pista = host.querySelector('[data-eje-pista]'), sel = host.querySelector('[data-eje-sel]');
    const asaA = host.querySelector('[data-eje-asa="a"]'), asaB = host.querySelector('[data-eje-asa="b"]');
    const span = () => Math.max(1, st.desde === st.hasta ? 1 : st.hasta - st.desde);
    const pct = (m) => ((m - st.desde) / span()) * 100;
    const iman = (m) => Math.round(m / o.paso) * o.paso;
    const limitar = (m) => Math.min(st.hasta, Math.max(st.desde, m));

    function pintarMarcas() {
      const cada = o.marcas;
      const primera = Math.ceil(st.desde / cada) * cada;
      let rayas = '', horas = '';
      const ancho = pista.clientWidth || 400;
      const n = Math.max(1, Math.floor((st.hasta - primera) / cada) + 1);
      const saltar = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(ancho / 46))));  // etiquetas que quepan
      for (let m = primera, i = 0; m <= st.hasta; m += cada, i++) {
        rayas += `<i style="left:${pct(m)}%"${i % saltar ? '' : ' class="is-fuerte"'}></i>`;
        if (!o.compacto && i % saltar === 0) horas += `<span style="left:${pct(m)}%">${fin24(m)}</span>`;
      }
      host.querySelector('.eje-marcas').innerHTML = rayas;
      const h = host.querySelector('.eje-horas');
      if (h) h.innerHTML = horas;
    }
    function pintarFondo() {
      host.querySelector('.eje-fondo').innerHTML = st.fondo
        .filter((f) => f.b > st.desde && f.a < st.hasta)
        .map((f) => `<span style="left:${pct(Math.max(st.desde, f.a))}%;width:${pct(Math.min(st.hasta, f.b)) - pct(Math.max(st.desde, f.a))}%" title="${esc(f.titulo || '')} · ${hhmm(f.a)}–${fin24(f.b)}"></span>`).join('');
    }
    function pintarSel() {
      sel.style.left = `${pct(st.inicio)}%`;
      sel.style.width = `${Math.max(0, pct(st.fin) - pct(st.inicio))}%`;
      const txt = `${hhmm(st.inicio)}–${fin24(st.fin)}`;
      sel.querySelector('.eje-sel-txt').textContent = o.compacto ? '' : txt;
      sel.setAttribute('aria-label', `${o.etiqueta}: de ${hhmm(st.inicio)} a ${fin24(st.fin)}, ${dur(st.fin - st.inicio)}`);
      [[asaA, st.inicio, st.desde, st.fin - o.minimo], [asaB, st.fin, st.inicio + o.minimo, st.hasta]].forEach(([el, v, lo, hi]) => {
        el.setAttribute('aria-valuemin', String(lo)); el.setAttribute('aria-valuemax', String(hi));
        el.setAttribute('aria-valuenow', String(v)); el.setAttribute('aria-valuetext', fin24(v));
      });
      // con poco ancho el texto va fuera de la franja (o se oculta: el formulario ya enseña la hora)
      sel.classList.toggle('is-estrecha', sel.offsetWidth < 74);
    }
    function pintar() { pintarMarcas(); pintarFondo(); pintarSel(); }

    function poner(a, b, final) {
      let i = Math.round(a), f = Math.round(b);
      if (f - i < o.minimo) f = i + o.minimo;
      if (i < st.desde) { f += st.desde - i; i = st.desde; }
      if (f > st.hasta) { i -= f - st.hasta; f = st.hasta; }
      i = Math.max(st.desde, i);
      const cambio = i !== st.inicio || f !== st.fin;
      st.inicio = i; st.fin = f;
      pintarSel();
      if (cambio || final) o.onCambio(st.inicio, st.fin, { final: !!final });
    }

    /* ---------- Puntero: mover, estirar o dibujar ---------- */
    const minDe = (x) => { const r = pista.getBoundingClientRect(); return st.desde + ((x - r.left) / Math.max(1, r.width)) * span(); };
    pista.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const asa = e.target.closest('[data-eje-asa]');
      const enSel = !asa && e.target.closest('[data-eje-sel]');
      const m0 = minDe(e.clientX);
      const ini0 = st.inicio, fin0 = st.fin;
      const modo = asa ? asa.dataset.ejeAsa : enSel ? 'mover' : 'dibujar';
      const ancla = iman(limitar(m0));
      e.preventDefault();
      (asa || (enSel ? sel : null))?.focus({ preventScroll: true });
      pista.setPointerCapture?.(e.pointerId);
      host.classList.add('is-arrastrando');
      const mover = (ev) => {
        const m = minDe(ev.clientX);
        if (modo === 'a') poner(Math.min(iman(limitar(m)), st.fin - o.minimo), st.fin);
        else if (modo === 'b') poner(st.inicio, Math.max(iman(limitar(m)), st.inicio + o.minimo));
        else if (modo === 'mover') { const d = iman(m - m0); poner(ini0 + d, fin0 + d); }
        else { const p = iman(limitar(m)); poner(Math.min(ancla, p), Math.max(ancla, p, Math.min(ancla, p) + o.minimo)); }
      };
      const soltar = () => {
        pista.removeEventListener('pointermove', mover);
        pista.removeEventListener('pointerup', soltar);
        pista.removeEventListener('pointercancel', soltar);
        host.classList.remove('is-arrastrando');
        o.onCambio(st.inicio, st.fin, { final: true });
      };
      if (modo === 'dibujar') {  // un toque en un hueco: la franja (con su duración) salta allí
        const d = fin0 - ini0;
        poner(ancla - iman(d / 2), ancla - iman(d / 2) + d);
      }
      pista.addEventListener('pointermove', mover);
      pista.addEventListener('pointerup', soltar);
      pista.addEventListener('pointercancel', soltar);
    });

    /* ---------- Teclado ---------- */
    host.addEventListener('keydown', (e) => {
      const asa = e.target.closest('[data-eje-asa]');
      const enSel = e.target === sel;
      if (!asa && !enSel) return;
      const k = e.key;
      const salto = e.shiftKey ? 30 : o.paso;
      const d = k === 'ArrowRight' || k === 'ArrowUp' ? salto : k === 'ArrowLeft' || k === 'ArrowDown' ? -salto : 0;
      if (asa) {
        const lado = asa.dataset.ejeAsa;
        // un borde no empuja la franja: se queda en el límite del eje
        if (d) { e.preventDefault(); lado === 'a' ? poner(limitar(Math.min(st.inicio + d, st.fin - o.minimo)), st.fin, true) : poner(st.inicio, limitar(Math.max(st.fin + d, st.inicio + o.minimo)), true); }
        else if (k === 'Home') { e.preventDefault(); lado === 'a' ? poner(st.desde, st.fin, true) : poner(st.inicio, st.inicio + o.minimo, true); }
        else if (k === 'End') { e.preventDefault(); lado === 'a' ? poner(st.fin - o.minimo, st.fin, true) : poner(st.inicio, st.hasta, true); }
      } else if (d) { e.preventDefault(); poner(st.inicio + d, st.fin + d, true); }
    });

    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => { pintarMarcas(); pintarSel(); }) : null;
    ro?.observe(pista);
    pintar();
    return {
      el: host,
      get: () => ({ inicio: st.inicio, fin: st.fin }),
      set(a, b) { poner(a, b, false); },
      rango(desde, hasta) { st.desde = desde; st.hasta = Math.max(desde + o.minimo, hasta); pintar(); },
      fondo(lista) { st.fondo = lista || []; pintarFondo(); },
      destruir() { ro?.disconnect(); host.innerHTML = ''; },
    };
  }

  window.EjeTiempo = { crear, hhmm, fin24, dur };
})();
