/* ==========================================================================
   esp32-pantalla.js — ajustes de la pantalla del ESP32 (window.Esp32Pantalla), en Ajustes → «Red y dispositivos»
   (antes vivían en la página Estudio, que ya no está en el menú): el repaso automático de notas y el fondo.
     Esp32Pantalla.html()            el bloque «En la pantalla» (se pinta dentro de la tarjeta del ESP32)
     Esp32Pantalla.enlazar(raiz)     conecta (si hace falta) y deja el bloque al día; se llama tras cada pintado
     Esp32Pantalla.cerrar()          suelta la conexión (al cerrar el diálogo)
   Habla con la placa por el puente /estudio/ws del panel (como hacía Estudio): una conexión solo mientras el diálogo
   está abierto. El fondo se manda como un marco de 160 × 120 en RGB565 y el acento sale del color medio de la imagen.
   ========================================================================== */
(function () {
  'use strict';
  const BG_W = 160, BG_H = 120;
  let ws = null, review = null, raiz = null;

  const hex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  // El mismo «complementario» que calcula el firmware para su acento (tono + 180°, con saturación y brillo mínimos)
  function complementario(r, g, b) {
    const R = r / 255, G = g / 255, B = b / 255, max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
    let h = 0;
    if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    h = ((h * 60) + 360 + 180) % 360;
    let s = max ? d / max : 0, v = max;
    if (s < 0.45) s = 0.65;
    if (v < 0.55) v = 0.85;
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    const [rf, gf, bf] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return hex(Math.round((rf + m) * 255), Math.round((gf + m) * 255), Math.round((bf + m) * 255));
  }

  function send(obj) { if (ws?.readyState === WebSocket.OPEN) ws.send(typeof obj === 'string' || obj instanceof ArrayBuffer ? obj : JSON.stringify(obj)); }

  function conectar() {
    if (ws && ws.readyState <= WebSocket.OPEN) return;
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/estudio/ws`);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { send({ type: 'get_state' }); pintar(); };
    ws.onclose = () => { ws = null; pintar(); };
    ws.onerror = () => ws?.close();
    ws.onmessage = (ev) => {
      let d;
      try { d = JSON.parse(ev.data); } catch { return; }
      if (d.type === 'review_state') { review = d.enabled !== false; pintar(); }
    };
  }

  function pintar() {
    if (!raiz?.isConnected) return;
    const box = raiz.querySelector('[data-pantalla]');
    if (!box) return;
    const listo = ws?.readyState === WebSocket.OPEN;
    const sw = box.querySelector('[data-review]');
    sw.disabled = !listo || review === null;
    if (review !== null) sw.checked = review;
    box.querySelectorAll('[data-fondo], [data-fondo-reset]').forEach((b) => { b.disabled = !listo; b.closest('.file-btn')?.classList.toggle('is-disabled', !listo); });
    box.querySelector('[data-pantalla-estado]').textContent = listo ? '' : ws ? 'Conectando con la placa…' : 'Sin conexión con la placa';
  }

  function html() {
    return `<div class="red-pantalla" data-pantalla>
      <p class="field-label">En la pantalla</p>
      <label class="row review-toggle"><input type="checkbox" role="switch" class="switch" data-review disabled aria-describedby="esp32ReviewHelp">
        <span>Una nota de repaso cada 15 minutos</span></label>
      <p class="field-hint" id="esp32ReviewHelp">Apagado, la tecla * del mando la enseña cuando quieras desde el reloj.</p>
      <div class="red-acciones"><label class="btn btn-sm file-btn">${icon('image', 'icon-sm')}Cambiar el fondo…<input type="file" accept="image/*" class="sr-only" data-fondo disabled></label>
        <button type="button" class="btn btn-sm btn-ghost" data-fondo-reset disabled>Fondo por defecto</button>
        <span class="small muted" data-pantalla-estado role="status"></span></div></div>`;
  }

  function enviarFondo(file) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = BG_W; c.height = BG_H;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, BG_W, BG_H);
      const px = ctx.getImageData(0, 0, BG_W, BG_H).data;
      const frame = new Uint8Array(4 + BG_W * BG_H * 2);
      frame.set([BG_W >> 8, BG_W & 0xff, BG_H >> 8, BG_H & 0xff]);  // cabecera: ancho y alto (big-endian)
      let o = 4, r = 0, g = 0, b = 0;
      for (let i = 0; i < px.length; i += 4) {
        const v = ((px[i] & 0xf8) << 8) | ((px[i + 1] & 0xfc) << 3) | (px[i + 2] >> 3);
        frame[o++] = v >> 8; frame[o++] = v & 0xff;
        r += px[i]; g += px[i + 1]; b += px[i + 2];
      }
      URL.revokeObjectURL(url);
      const n = px.length / 4;
      [r, g, b] = [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
      send(frame.buffer);
      send({ type: 'background_set_manual_accent', accent: hex(r, g, b), complementary: complementario(r, g, b) });
      toast('Fondo enviado al ESP32');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('No se pudo leer la imagen', { type: 'error' }); };
    img.src = url;
  }

  function enlazar(el) {
    raiz = el;
    if (!el.querySelector('[data-pantalla]')) return;
    conectar();
    pintar();
    if (el.dataset.pantallaWired) return;
    el.dataset.pantallaWired = '1';
    el.addEventListener('change', (e) => {
      if (e.target.matches('[data-review]')) {
        review = e.target.checked;
        send({ type: 'review_set', enabled: review });
        toast(review ? 'Las notas volverán a salir en el reloj' : 'Las notas ya no saldrán solas en el reloj');
      } else if (e.target.matches('[data-fondo]') && e.target.files[0]) {
        enviarFondo(e.target.files[0]);
        e.target.value = '';
      }
    });
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-fondo-reset]')) { send({ type: 'background_reset' }); toast('Fondo por defecto en el ESP32'); }
    });
  }

  function cerrar() { ws?.close(); ws = null; review = null; }

  window.Esp32Pantalla = { html, enlazar, cerrar };
})();
