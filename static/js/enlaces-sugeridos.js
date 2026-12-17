/* ==========================================================================
   enlaces-sugeridos.js — notas que mencionan a otras sin enlazarlas (window.EnlacesSugeridos)

   El servidor decide qué viene a cuento (app/autoenlace.py) y aquí se revisa: lo recomendado sale marcado, el resto de
   menciones queda plegado y sin marcar, y nada se toca hasta pulsar «Enlazar». Se enlaza la primera mención de cada una
   tal como está escrita. Deshacer devuelve las notas a como estaban; «No enlazar» recuerda la decisión.

     EnlacesSugeridos.abrir({ nota: {id, title} | null, hecho })   null = las de todas las notas
   ========================================================================== */
(function () {
  'use strict';
  const POR_TANDA = 40;
  let dlg = null, opts = null, seq = 0;

  function montar() {
    dlg = document.createElement('dialog');
    dlg.className = 'modal modal-lg es-modal';
    dlg.setAttribute('aria-labelledby', 'esTitle');
    dlg.innerHTML = `
      <div class="modal-header"><div><h2 id="esTitle">Enlaces sugeridos</h2><p class="modal-sub"></p></div>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body es-body"></div>
      <div class="modal-footer"><button type="button" class="btn btn-ghost es-todas">Ver todas las notas</button><span class="spacer"></span>
        <button type="button" class="btn" data-close>Cerrar</button>
        <button type="button" class="btn btn-primary es-ok" disabled>Enlazar</button></div>`;
    document.body.appendChild(dlg);
    wireAllDialogs();
    dlg.addEventListener('change', contar);
    dlg.querySelector('.es-ok').addEventListener('click', aplicar);
    dlg.querySelector('.es-todas').addEventListener('click', () => { opts.nota = null; cargar(); });
    dlg.addEventListener('click', (e) => {
      const no = e.target.closest('[data-es-no]');
      if (no) { descartar(no); return; }
      const vuelve = e.target.closest('[data-es-vuelve]');
      if (vuelve) api('/api/enlaces/descartar', { method: 'POST', body: { target: vuelve.dataset.esVuelve, quitar: true } }).then(cargar).catch((err) => toast(err.message, { type: 'error' }));
    });
  }

  // `de`: nota que menciona; `a`: la mencionada; `titulo`: lo que se lee en la fila (la otra punta)
  const fila = (de, a, titulo, x, nombreA) => {
    const id = `es-${++seq}`;
    return `<li class="es-row"><input type="checkbox" id="${id}" data-de="${escapeHtml(de)}" data-a="${escapeHtml(a)}"${x.recomendada ? ' checked' : ''}>
      <label for="${id}"><span class="es-name">${escapeHtml(titulo)}${x.category ? `<span class="es-cat">${escapeHtml(x.category.split(/\s+-\s+/).pop())}</span>` : ''}${x.vacia ? '<span class="es-cat">vacía</span>' : ''}</span>
        <span class="es-ctx">${escapeHtml(x.contexto[0])}<mark>${escapeHtml(x.contexto[1])}</mark>${escapeHtml(x.contexto[2])}</span></label>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-es-no aria-haspopup="menu" aria-expanded="false" data-nombre="${escapeHtml(nombreA)}" aria-label="No enlazar ${escapeHtml(nombreA)}" title="No enlazar">${icon('x', 'icon-sm')}</button></li>`;
  };
  const grupo = (titulo, ayuda, filas) => (filas.length
    ? `<section class="es-group"><h3>${titulo}</h3>${ayuda ? `<p class="tiny muted">${ayuda}</p>` : ''}<ul class="es-list">${filas.join('')}</ul></section>` : '');
  const plegado = (filas, abierto) => (filas.length
    ? `<details class="es-more"${abierto ? ' open' : ''}><summary>${icon('chevron-right', 'icon-sm')}Otras menciones <span class="badge">${filas.length}</span></summary>
        <p class="tiny muted">Parecen de pasada o de otro tema: márcalas si quieres enlazarlas.</p><ul class="es-list">${filas.join('')}</ul></details>` : '');

  async function cargar() {
    const body = dlg.querySelector('.es-body'), sub = dlg.querySelector('.modal-sub');
    body.innerHTML = skeletonRows(5);
    dlg.querySelector('.es-todas').hidden = !opts.nota;
    contar();
    const n = opts.nota;
    sub.textContent = n ? n.title : 'Notas que mencionan a otras sin enlazarlas, solo cuando tratan de lo mismo.';
    let d;
    try { d = await api(n ? `/api/notes/${encodeURIComponent(n.id)}/enlaces-sugeridos` : '/api/enlaces/sugeridos', { quiet: true }); } catch {
      showState(body, loadFailed('No se pudieron buscar los enlaces', true), cargar);
      return;
    }
    if (opts.nota !== n) return;  // se pidió otra cosa mientras llegaba
    let html;
    if (n) {
      const sale = (x) => fila(n.id, x.target, x.title, x, x.title), entra = (x) => fila(x.id, n.id, x.title, x, n.title);
      const si = (l) => l.filter((x) => x.recomendada), no = (l) => l.filter((x) => !x.recomendada);
      html = grupo('En esta nota', 'Menciona estas notas.', si(d.sugerencias).map(sale))
        + grupo('En otras notas', 'Mencionan esta.', si(d.entrantes).map(entra))
        + plegado([...no(d.sugerencias).map(sale), ...no(d.entrantes).slice(0, POR_TANDA).map((x) => entra({ ...x, title: `${x.title} → esta` }))], !si(d.sugerencias).length && !si(d.entrantes).length);
      if (!html) html = emptyState({ iconName: 'waypoints', title: 'Nada que enlazar', text: 'Ni esta nota menciona a otras sin enlazar ni las demás la mencionan a ella.', compact: true });
      else if (!si(d.sugerencias).length && !si(d.entrantes).length) html = `<p class="muted es-none">Ninguna mención parece necesaria.</p>${html}`;
    } else {
      html = d.notas.map((x) => grupo(escapeHtml(x.title), '', x.sugerencias.map((s) => fila(x.id, s.target, s.title, s, s.title)))).join('')
        || emptyState({ iconName: 'waypoints', title: 'Todo enlazado', text: 'Ninguna nota menciona a otra de su tema sin enlazarla.', compact: true });
      if (d.ocultas.length) {
        html += `<details class="es-more"><summary>${icon('chevron-right', 'icon-sm')}Notas que nunca se sugieren <span class="badge">${d.ocultas.length}</span></summary>
          <div class="chips es-hidden">${d.ocultas.map((o) => `<button type="button" class="chip" data-es-vuelve="${escapeHtml(o.id)}" aria-label="Volver a sugerir ${escapeHtml(o.title)}">${escapeHtml(o.title)}${icon('rotate-ccw', 'icon-sm')}</button>`).join('')}</div></details>`;
      }
    }
    body.innerHTML = html;
    contar();
  }

  const marcadas = () => [...dlg.querySelectorAll('.es-row input:checked')];
  function contar() {
    const n = marcadas().length, b = dlg.querySelector('.es-ok');
    b.disabled = !n;
    b.textContent = n ? `Enlazar ${n}` : 'Enlazar';
  }

  async function aplicar() {
    const b = dlg.querySelector('.es-ok'), hecho = opts.hecho;
    const pares = marcadas().map((i) => ({ note_id: i.dataset.de, target: i.dataset.a }));
    b.disabled = true;
    b.textContent = 'Enlazando…';
    let r;
    try { r = await api('/api/enlaces/aplicar', { method: 'POST', body: { pares }, quiet: true }); } catch (err) {
      toast(err.message || 'No se pudo enlazar', { type: 'error' });
      if (err.status === 409) cargar(); else contar();
      return;
    }
    closeModal(dlg);
    await hecho?.();
    toast(`${plural(r.enlaces, 'enlace')} en ${plural(r.notas.length, 'nota')}`, { duration: 9000, action: { label: 'Deshacer', onClick: async () => {
      try {
        const d = await api('/api/enlaces/deshacer', { method: 'POST', body: { token: r.token }, quiet: true });
        toast(d.cambiadas.length ? `Deshecho, menos en ${plural(d.cambiadas.length, 'nota')} que has cambiado después` : 'Enlaces deshechos', { type: 'info' });
      } catch (err) { toast(err.message || 'No se pudo deshacer', { type: 'error' }); }
      await hecho?.();
    } } });
  }

  function descartar(boton) {
    const li = boton.closest('li'), i = li.querySelector('input'), nombre = boton.dataset.nombre;
    const guardar = async (body, quita) => {
      try { await api('/api/enlaces/descartar', { method: 'POST', body, quiet: true }); } catch (err) { toast(err.message || 'No se pudo guardar', { type: 'error' }); return; }
      const foco = li.nextElementSibling?.querySelector('input') || li.previousElementSibling?.querySelector('input') || dlg.querySelector('.modal-close');
      quita().forEach((x) => { const s = x.closest('.es-group, .es-more'); x.remove(); if (s && !s.querySelector('.es-row')) s.remove(); });
      if (!dlg.querySelector('.es-row')) cargar();
      contar();
      foco.focus();
    };
    openMenu(boton, [
      { label: 'No enlazarla aquí', icon: 'x', onClick: () => guardar({ note_id: i.dataset.de, target: i.dataset.a }, () => [li]) },
      { label: `No sugerir nunca «${nombre.length > 28 ? `${nombre.slice(0, 27)}…` : nombre}»`, icon: 'eye-off', onClick: () => guardar({ target: i.dataset.a },
        () => [...dlg.querySelectorAll('.es-row')].filter((x) => x.querySelector('input').dataset.a === i.dataset.a)) },
    ]);
  }

  function abrir(options) {
    opts = { ...options };
    if (!dlg) montar();
    openModal(dlg);
    return cargar();
  }
  window.EnlacesSugeridos = { abrir };
})();
