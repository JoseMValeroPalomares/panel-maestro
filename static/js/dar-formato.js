/* ==========================================================================
   dar-formato.js — la ventana de «Dar formato» (window.DarFormato)

   Enseña lo que formato.js cambiaría en la nota abierta, cambio a cambio y con cada uno marcado, o el resultado ya
   pintado; nada se toca hasta pulsar «Aplicar». Arriba se apagan tipos enteros (se recuerda en la preferencia
   notas.formato). Todo pasa en el navegador: sin IA y sin red, así que también vale para las notas cifradas abiertas.

     DarFormato.abrir({ texto, titulo, pintar(contenedor, md), aplicar(md, n), ia: fn | null })
   ========================================================================== */
(function () {
  'use strict';
  const PREF = 'notas.formato', CONTEXTO = 48;
  const TIPOS = {
    titulo: ['Título', 'heading-2'], lista: ['Lista', 'list'], negrita: ['Negrita', 'bold'], formula: ['Fórmula', 'sigma'],
    codigo: ['Código', 'code'], tabla: ['Tabla', 'table'], aviso: ['Aviso', 'quote'], parrafo: ['Párrafo', 'menu'], limpieza: ['Limpieza', 'wand-sparkles'],
  };
  let dlg = null, opts = null, partes = [], vista = 'cambios';

  function montar() {
    dlg = document.createElement('dialog');
    dlg.className = 'modal modal-lg df-modal';
    dlg.setAttribute('aria-labelledby', 'dfTitle');
    dlg.innerHTML = `
      <div class="modal-header"><div><h2 id="dfTitle">Dar formato</h2><p class="modal-sub">Solo cambia la forma: tus palabras se quedan como están.</p></div>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body df-body">
        <div class="df-top"><div class="chips df-reglas" role="group" aria-label="Qué decorar"></div>
          <div class="segmented df-vista" role="group" aria-label="Vista">
            <button type="button" data-vista="cambios">Cambios</button><button type="button" data-vista="resultado">Resultado</button></div></div>
        <div class="df-cambios"></div>
        <div class="prose df-resultado" hidden></div>
      </div>
      <div class="modal-footer"><span class="tiny muted df-cuenta" role="status"></span><span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancelar</button>
        <button type="button" class="btn btn-primary df-ok">${icon('check', 'icon-sm')}<span></span></button></div>`;
    document.body.appendChild(dlg);
    wireAllDialogs();
    dlg.addEventListener('change', (e) => {
      const i = e.target.dataset.df;
      if (i === undefined) return;
      partes.filter((p) => p.tipo && (i === 'limpieza' ? p.tipo === 'limpieza' : p === partes[+i])).forEach((p) => { p.fuera = !e.target.checked; });
      contar();
    });
    dlg.addEventListener('click', (e) => {
      const regla = e.target.closest('[data-regla]'), v = e.target.closest('[data-vista]');
      if (v) { vista = v.dataset.vista; ver(); }
      if (e.target.closest('[data-df-ia]')) { closeModal(dlg); opts.ia(); }
      if (!regla) return;
      const sin = new Set(apagadas()), id = regla.dataset.regla;
      if (!sin.delete(id)) sin.add(id);
      Prefs.set(PREF, [...sin]);
      calcular();
      dlg.querySelector(`[data-regla="${id}"]`)?.focus();
    });
    dlg.querySelector('.df-ok').addEventListener('click', () => {
      const n = aceptados(), texto = resultado();
      closeModal(dlg);
      opts.aplicar(texto, n);
    });
  }
  const apagadas = () => { const v = Prefs.get(PREF, []); return Array.isArray(v) ? v.filter((x) => Formato.REGLAS.some((r) => r.id === x)) : []; };
  const resultado = () => Formato.unir(partes, (p) => !p.fuera);
  // Los retoques de limpieza van juntos en una sola casilla
  const aceptados = () => partes.filter((p) => p.tipo && p.tipo !== 'limpieza' && !p.fuera).length + (partes.some((p) => p.tipo === 'limpieza' && !p.fuera) ? 1 : 0);
  const cuantos = () => partes.filter((p) => p.tipo && p.tipo !== 'limpieza').length + (partes.some((p) => p.tipo === 'limpieza') ? 1 : 0);

  /* Una sola versión del trozo: lo que se añade resaltado, lo que se quita tachado y, entre cambios, solo el contexto */
  function diferencia(p) {
    const trocea = (ls) => ls.join('\n').replace(/^\n+|\n+$/g, '').match(/\n|[^\S\n]+|\*\*|#+|\$+|`+|[\p{L}\p{N}]+|./gu) || [];
    const x = trocea(p.antes), y = trocea(p.despues);
    const ops = [];
    const pon = (t, s) => { const u = ops.at(-1); if (u?.t === t) u.s += s; else ops.push({ t, s }); };
    let ini = 0, fx = x.length, fy = y.length;
    while (ini < fx && ini < fy && x[ini] === y[ini]) pon('=', x[ini++]);
    while (fx > ini && fy > ini && x[fx - 1] === y[fy - 1]) { fx--; fy--; }
    const a = x.slice(ini, fx), b = y.slice(ini, fy), n = a.length, m = b.length, w = m + 1;
    if (n * m > 3_000_000) { pon('-', a.join('')); pon('+', b.join('')); } else {
      const L = new Uint16Array((n + 1) * w);
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      let i = 0, j = 0;
      while (i < n || j < m) {
        if (i < n && j < m && a[i] === b[j]) { pon('=', a[i++]); j++; } else if (j < m && (i >= n || L[i * w + j + 1] >= L[(i + 1) * w + j])) pon('+', b[j++]); else pon('-', a[i++]);
      }
    }
    x.slice(fx).forEach((s) => pon('=', s));
    const corta = (s, k) => {
      if (s.length <= CONTEXTO * 2 + 12) return s;
      const ult = k === ops.length - 1, pri = k === 0;
      const cab = s.slice(0, CONTEXTO).replace(/\S*$/, ''), cola = s.slice(-CONTEXTO).replace(/^\S*/, '');
      return pri ? `…${cola}` : ult ? `${cab}…` : `${cab}…${cola}`;
    };
    // Lo quitado antes que lo añadido; y lo que no se ve lleva su signo: ¶ salto, · espacio (este, solo si es el retoque)
    for (let k = 0; k + 1 < ops.length; k++) if (ops[k].t === '+' && ops[k + 1].t === '-') { [ops[k], ops[k + 1]] = [ops[k + 1], ops[k]]; k++; }
    const signo = (s) => escapeHtml(s.replace(/​/g, '')).replace(/^ +$/, (e) => (p.tipo === 'limpieza' ? '·'.repeat(e.length) : '')).replace(/\n+/g, '¶<br>');
    return ops.map((o, k) => (o.t === '=' ? escapeHtml(corta(o.s, k)).replace(/\n+/g, '<br>')
      : signo(o.s) && `<${o.t === '+' ? 'ins' : 'del'}>${signo(o.s)}</${o.t === '+' ? 'ins' : 'del'}>`)).join('');
  }
  const bloque = (p) => {
    if (p.tipo !== 'codigo' && p.tipo !== 'tabla') return `<p class="df-dif">${diferencia(p)}</p>`;
    return `<pre class="df-dif df-pre">${escapeHtml(p.despues.join('\n').replace(/^\n+|\n+$/g, ''))}</pre>`;
  };

  function calcular() {
    const { texto, titulo } = opts, sin = apagadas();
    const nuevo = Formato.dar(texto, { titulo, sin });
    partes = Formato.partes(texto, nuevo);
    // Solo se ofrecen los tipos que hacen algo en esta nota (y los apagados que lo harían)
    const utiles = Formato.REGLAS.filter((r) => (sin.includes(r.id) ? Formato.dar(texto, { titulo, sin: sin.filter((x) => x !== r.id) }) !== nuevo : Formato.dar(texto, { titulo, sin: [...sin, r.id] }) !== nuevo));
    dlg.querySelector('.df-reglas').innerHTML = utiles.map((r) => `<button type="button" class="chip" data-regla="${r.id}" aria-pressed="${!sin.includes(r.id)}" title="${escapeHtml(r.ayuda)}">${escapeHtml(r.nombre)}</button>`).join('');
    const limpias = partes.filter((p) => p.tipo === 'limpieza'), visibles = limpias.filter((p) => [...p.antes, ...p.despues].some((l) => l.trim()) && diferencia(p).includes('<'));
    const grandes = /\S+/.test(nuevo) && !/^##+ /m.test(nuevo) && (nuevo.match(/\S+/g) || []).length > 300;
    const aviso = grandes ? `<p class="callout df-aviso">Es una nota larga sin apartados, y aquí no se inventan títulos.${opts.ia ? ' La IA sí puede proponértelos. <button type="button" class="btn btn-sm" data-df-ia>Corregir con IA</button>' : ''}</p>` : '';
    const casilla = (i, t, cuerpo, marcada, extra = '') => `<li class="df-row"><label class="df-label"><input type="checkbox" class="checkbox" data-df="${i}"${marcada ? ' checked' : ''}>
      <span class="df-tipo">${icon(TIPOS[t][1], 'icon-sm')}${TIPOS[t][0]}${extra}</span></label>${cuerpo}</li>`;
    const filas = partes.map((p, i) => (p.tipo && p.tipo !== 'limpieza' ? casilla(i, p.tipo, bloque(p), !p.fuera) : '')).join('');
    const limpieza = limpias.length ? casilla('limpieza', 'limpieza', visibles.length
      ? `<details class="df-mas"><summary>${icon('chevron-right', 'icon-sm')}Espacios, comas y mayúsculas en ${plural(visibles.length, 'sitio')}</summary>${visibles.map(bloque).join('')}</details>`
      : '<p class="df-dif muted">Líneas en blanco de más o de menos.</p>', true) : '';
    dlg.querySelector('.df-cambios').innerHTML = cuantos()
      ? `${aviso}<ul class="df-list">${filas}${limpieza}</ul>`
      : `${emptyState({ iconName: 'circle-check', title: sin.length && utiles.length ? 'Nada con lo que has dejado encendido' : 'Ya tiene buen formato', text: sin.length && utiles.length ? 'Enciende arriba lo que quieras decorar.' : 'No hay nada que decorar en esta nota.', compact: true })}${aviso}`;
    ver();
  }
  function ver() {
    const hay = cuantos() > 0;
    if (!hay) vista = 'cambios';
    dlg.querySelector('.df-vista').hidden = !hay;
    dlg.querySelectorAll('[data-vista]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vista === vista)));
    const r = dlg.querySelector('.df-resultado');
    r.hidden = vista !== 'resultado';
    dlg.querySelector('.df-cambios').hidden = vista !== 'cambios';
    if (r.hidden) r.innerHTML = ''; else opts.pintar(r, resultado());
    dlg.querySelector('.df-body').scrollTop = 0;
    contar();
  }
  function contar() {
    const n = aceptados(), total = cuantos(), b = dlg.querySelector('.df-ok');
    dlg.querySelector('.df-cuenta').textContent = total ? `${n} de ${plural(total, 'cambio')}` : '';
    b.hidden = !total;
    b.disabled = !n;
    b.lastElementChild.textContent = n ? `Aplicar ${n}` : 'Aplicar';
  }

  function abrir(options) {
    opts = options;
    vista = 'cambios';
    if (!dlg) montar();
    calcular();
    openModal(dlg, { focus: cuantos() ? '.df-ok' : '.modal-close' });
  }
  window.DarFormato = { abrir };
})();
