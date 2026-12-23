/* ==========================================================================
   sinrastro.js — Herramientas → SinRastro: carga la interfaz, que son módulos ES (static/js/sinrastro/interfaz.js,
   con su núcleo portado de ~/Projects/nometadatos y los workers). Quita metadatos y rastro de IA de fotos, PDF,
   Office, audio y vídeo. Servidor solo para audio y vídeo: app/sinrastro.py.
   ========================================================================== */
(function () {
  'use strict';
  if (!window.Herramientas) return;
  const base = document.currentScript?.src || location.href;
  let actual = null;
  Herramientas.registrar('sinrastro', {
    async montar(root) {
      actual?.destruir();
      actual = null;
      Herramientas.titulo('SinRastro');
      try {
        const m = await import(new URL('sinrastro/interfaz.js', base).href);
        actual = m.montar(root);
      } catch (e) {
        console.error(e);
        root.innerHTML = emptyState({ iconName: 'shield-off', title: 'No se pudo cargar SinRastro', text: 'Recarga la página; si sigue, este navegador no admite módulos en workers.' });
      }
    },
  });
})();
