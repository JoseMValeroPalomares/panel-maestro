/* ==========================================================================
   tiempo.js — clasificar una pestaña o un vídeo para el tiempo automático (2.13).
   La regla es la misma que app/tiempo_auto.py:clasificar y las reglas las da el Panel (/api/tiempo-auto/reglas):
     1. la web manda (chess.com → ajedrez; la de la universidad → estudio, preguntando; «nunca» → nada);
     2. si no, las palabras del título (un vídeo de ajedrez cuenta para Ajedrez sea cual sea el canal);
     3. si no, el nombre de una asignatura en el título → estudio (en un vídeo, siempre; en una web, preguntando).
   Todo se decide aquí: al Panel solo llega lo que cuenta. Script clásico (fondo).
   ========================================================================== */
(function () {
  'use strict';

  const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const plano = (s) => ' ' + fold(s).replace(/[^a-z0-9]+/g, ' ').trim() + ' ';

  function host(url) {
    try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
  }

  function web(reglas, h) {
    if (!h) return null;
    return (reglas?.webs || []).find((w) => h === w.host || h.endsWith('.' + w.host)) || null;
  }

  // La asignatura que nombra el título: por su nombre o un alias enteros (de 3 letras o más) o por un código de 4 o
  // más. Entre dos posibles, ninguna (como contextos.detectar_asignatura). Los códigos cortos («GP», «BD») no
  // cuentan aquí: en un título cualquiera se confunden con demasiadas cosas.
  function asignatura(reglas, texto) {
    const t = plano(texto);
    const hits = (reglas?.asignaturas || []).filter((a) => {
      const nombres = [...(a.nombres || []), ...(a.codigo && a.codigo.length >= 4 ? [a.codigo] : [])];
      return nombres.some((n) => fold(n).replace(/[^a-z0-9]+/g, '').length >= 3 && t.includes(plano(n)));
    });
    return hits.length === 1 ? hits[0] : null;
  }

  function clasificar(reglas, { url = '', title = '' } = {}, { video = false } = {}) {
    if (!reglas) return null;
    const h = host(url);
    const w = web(reglas, h);
    if (w) return w.modo === 'nunca' ? null : { clase: w.clase, modo: w.modo, host: h, por: 'web' };
    const t = fold(title);
    for (const [clase, c] of Object.entries(reglas.clases || {})) {
      if (!c.palabras) continue;
      try { if (new RegExp(c.palabras, 'i').test(t)) return { clase, modo: 'siempre', host: h, por: 'palabras' }; } catch { /* regla rota */ }
    }
    const a = asignatura(reglas, title);
    if (a) return { clase: 'estudio', modo: video ? 'siempre' : 'preguntar', host: h, asignatura_id: a.id, por: 'asignatura' };
    return null;
  }

  self.Tiempo = { fold, host, web, asignatura, clasificar };
})();
