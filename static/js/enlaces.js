/* ==========================================================================
   enlaces.js — a qué nota lleva un [[enlace]] (window.Enlaces)

   La MISMA regla que app/enlaces.py (casos comunes en tests/fixtures/enlaces.json): por id o título sin mirar
   mayúsculas ni tildes; si no, sin artículo y sin plural («[[neurotransmisor]]» → «Neurotransmisores»); si no, por el
   nombre corto del título («LUCA (…)» → «LUCA»). Entre dos notas posibles, ninguna. Si cambias una, cambia la otra.
   Sin DOM: se prueba con node (tests/js/enlaces.test.mjs).
   ========================================================================== */
(function () {
  'use strict';
  const ARTICULOS = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas']);
  const plegar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
  const palabras = (t) => plegar(t).match(/[\p{L}\p{N}]+/gu) || [];

  function raiz(w) {
    if (w.length <= 3 || /\p{Nd}/u.test(w) || /(is|us|ss)$/.test(w)) return w;  // «sinapsis», «virus»: iguales en singular
    if (w.endsWith('ces')) w = `${w.slice(0, -3)}z`;
    else if (w.endsWith('s')) w = w.slice(0, -1);
    return w.length > 3 && w.endsWith('e') ? w.slice(0, -1) : w;
  }
  const plano = (t) => palabras(t).join('-');
  function clave(t) {
    let p = palabras(t);
    if (p.length > 1 && ARTICULOS.has(p[0])) p = p.slice(1);
    return p.map(raiz).join('-');
  }
  function nombresCortos(titulo) {
    const corto = titulo.split(/[:(]/)[0].trim();
    const partes = corto.includes('/') ? [corto, ...corto.split('/').map((p) => p.trim())] : [corto];
    const todas = [...partes, ...partes.map((p) => p.replace(/^[^\p{L}\p{N}_]*qu[eé]\s+(?:es|son)\s+(?:realmente\s+)?/iu, ''))];
    const entera = clave(titulo), out = [];
    todas.forEach((x) => {
      const p = x.replace(/^[ ¿?¡!.]+|[ ¿?¡!.]+$/g, '');
      if (p.length >= 3 && clave(p) !== entera && !out.includes(p)) out.push(p);
    });
    return out;
  }
  const destino = (e) => e.split('|')[0].trim();
  const visible = (e) => { const i = e.indexOf('|'); return (i >= 0 && e.slice(i + 1).trim()) || destino(e); };

  // notas: [{ id, title }] → función (texto del enlace) → id | null
  function resolutor(notas) {
    const ids = new Set(), porPlano = new Map(), porClave = new Map(), porCorta = new Map();
    const orden = [...notas].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const anota = (mapa, k, id) => { if (k) mapa.set(k, (mapa.has(k) ? mapa.get(k) : id) === id ? id : null); };
    orden.forEach((n) => {
      ids.add(n.id);
      const k = plano(n.title || n.id);
      if (!porPlano.has(k)) porPlano.set(k, n.id);
    });
    orden.forEach((n) => {
      const t = n.title || n.id;
      if (!porPlano.has(plano(n.id))) porPlano.set(plano(n.id), n.id);
      anota(porClave, clave(t), n.id);
      nombresCortos(t).forEach((c) => anota(porCorta, clave(c), n.id));
    });
    return (enlace) => {
      const t = destino(enlace);
      if (ids.has(t)) return t;
      const p = porPlano.get(plano(t));
      if (p !== undefined) return p;
      const k = clave(t);
      return (porClave.has(k) ? porClave.get(k) : porCorta.get(k)) ?? null;
    };
  }

  window.Enlaces = { resolutor, plegar, plano, clave, destino, visible, nombresCortos };
})();
