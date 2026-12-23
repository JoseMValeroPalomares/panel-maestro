/* ==========================================================================
   herramientas.js — página Herramientas (window.Herramientas; servidor en app/herramientas.py)

   Sin herramienta (`/herramientas`): portada con una tarjeta por herramienta y lo último que se tocó.
   Con herramienta (`/herramientas/<slug>[/<id>]`): la plantilla carga sus scripts, que se registran aquí:

     Herramientas.registrar('hojas', { montar(root, { elemento }) { … } })
     Herramientas.acciones(...nodos)   botones de la cabecera de la página (zona `#hrActions`)
     Herramientas.barra(...nodos)      lo de la barra de la página (zona `#hrToolbar`)
     Herramientas.titulo(texto)        el título de la página (y de la pestaña)
     Herramientas.ir(url)              cambiar de vista sin recargar (Atrás vuelve)
   ========================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = escapeHtml;
  const root = $('hrRoot');
  const slug = root.dataset.herramienta;
  const registro = {};

  const fmtCuando = (s) => {
    if (!s) return '';
    const d = new Date(s.replace(' ', 'T'));
    const dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    if (dias <= 0) return `hoy, ${d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
    if (dias === 1) return 'ayer';
    if (dias < 7) return `hace ${dias} días`;
    return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  };

  /* ---------- Portada ---------- */
  async function portada() {
    let data;
    try { data = await api('/api/herramientas'); } catch { root.innerHTML = emptyState({ iconName: 'wrench', title: 'No se pudieron cargar las herramientas' }); return; }
    const tarjeta = (h) => `<li class="hr-card" style="--hr:${esc(h.color)}">
        <a class="hr-card-link" href="/herramientas/${esc(h.slug)}">
          <span class="hr-card-icon" aria-hidden="true">${icon(h.icono)}</span>
          <span class="hr-card-body">
            <span class="hr-card-title">${esc(h.nombre)}</span>
            <span class="hr-card-text">${esc(h.texto)}</span>
            ${h.cuenta ? `<span class="hr-card-meta small tabular">${h.cuenta} ${h.slug === 'hojas' ? (h.cuenta === 1 ? 'hoja' : 'hojas') : (h.cuenta === 1 ? 'gráfica' : 'gráficas')}${h.detalle ? ` · ${esc(h.detalle)}` : ''}</span>` : ''}
          </span>
          ${icon('chevron-right', 'hr-card-chev')}
        </a></li>`;
    const reciente = (r) => `<li><a class="list-row hr-rec" href="/herramientas/${r.tipo}/${r.id}">
        ${icon(r.tipo === 'hojas' ? 'sheet' : 'chart-spline', 'icon-sm')}
        <span class="row-main"><span class="row-title">${esc(r.nombre)}</span>${r.proyecto ? `<span class="row-sub small">${icon('rocket', 'icon-sm')}${esc(r.proyecto)}</span>` : ''}</span>
        <span class="small muted tabular">${esc(fmtCuando(r.cambiada))}</span></a></li>`;
    root.innerHTML = `<ul class="hr-cards" aria-label="Herramientas">${data.herramientas.map(tarjeta).join('')}</ul>
      ${data.recientes.length ? `<section class="hr-recientes" aria-labelledby="hrRecT"><h2 id="hrRecT" class="hr-h2">Abiertas hace poco</h2>
        <ul class="list hr-rec-list">${data.recientes.map(reciente).join('')}</ul></section>` : ''}`;
    window.Mov?.stagger?.(root.querySelectorAll('.hr-card'));
  }

  /* ---------- Una herramienta ---------- */
  function montar() {
    const h = registro[slug];
    if (!h) {
      root.innerHTML = emptyState({ iconName: 'wrench', title: 'Todavía en el taller', text: 'Esta herramienta aún no está lista.' });
      return;
    }
    root.replaceChildren();
    const el = root.dataset.elemento ? Number(root.dataset.elemento) : null;
    h.montar(root, { elemento: el });
  }

  const Herramientas = {
    slug,
    root,
    registrar(nombre, def) { registro[nombre] = def; },
    acciones(...nodos) { $('hrActions').replaceChildren(...nodos); },
    barra(...nodos) { $('hrToolbar')?.replaceChildren(...nodos); },
    titulo(texto) {
      $('hrHeading').textContent = texto;
      document.title = `${texto} · Panel`;
    },
    ir(url, { reemplazar = false } = {}) {
      history[reemplazar ? 'replaceState' : 'pushState']({}, '', url);
      const m = location.pathname.match(/^\/herramientas\/[^/]+\/(\d+)/);
      root.dataset.elemento = m ? m[1] : '';
      montar();
    },
  };
  window.Herramientas = Herramientas;
  window.addEventListener('popstate', () => {
    if (!slug) return;
    const m = location.pathname.match(/^\/herramientas\/[^/]+\/(\d+)/);
    root.dataset.elemento = m ? m[1] : '';
    montar();
  });

  // Los scripts de la herramienta van después de este: se registran antes de que acabe de cargar la página
  document.addEventListener('DOMContentLoaded', () => (slug ? montar() : portada()));
})();
