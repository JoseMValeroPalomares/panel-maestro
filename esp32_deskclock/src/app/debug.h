// Solo con ./build_and_upload.sh --debug: órdenes por el puerto serie para medir y comprobar en la placa de verdad.
// Una letra por orden (y su argumento):
//   k<n>   tecla del mando (número de ui::Key en hexadecimal: 0 ↑, 1 ↓, 2 ←, 3 →, 4 OK, 5 *, 6 #, 7 = «0» … 10 = «9»)
//   b      tiempos: repintado entero, reposo, cambio de pantalla y selección en movimiento
//   v      comprueba la pantalla: lee su memoria y la compara con lo que debería haber
//   c      captura: vuelca la memoria de la pantalla (RGB565 en RLE: «CAP», pares cuenta/color, cuenta 0 al final)
// Lo incluye device.cpp al final: usa su `tft` y su `canvas`.
#pragma once

namespace {

// Pinta la escena en memoria y compara cada bloque con lo que hay en la pantalla
class VerifyCanvas : public Canvas {
 public:
  uint32_t bad = 0, checked = 0;
  void window(const Rect& r) override { win_ = r; y_ = r.y; }
  uint16_t* acquire() override { return buf_; }
  void commit(uint16_t* buf, int px) override {
    static uint16_t line[SCREEN_WIDTH];
    for (int i = 0; i < px; i += win_.w, y_++) {
      tft.readRect(win_.x, y_, win_.w, 1, line);
      for (int x = 0; x < win_.w; x++, checked++) {
        const uint16_t seen = (uint16_t)(line[x] << 8 | line[x] >> 8);
        if (seen != buf[i + x] && bad++ < 4) logf("  (%d,%d) debía ser %04X y es %04X", win_.x + x, y_, buf[i + x], seen);
      }
    }
  }

 private:
  Rect win_ = {0, 0, 0, 0};
  int y_ = 0;
  uint16_t buf_[BUF_PX];
};

void debugVerify() {
  static VerifyCanvas* v = new VerifyCanvas();
  v->bad = v->checked = 0;
  canvas.finish();
  ui::shown().render(*v, Rect{0, 0, SCREEN_WIDTH, SCREEN_HEIGHT});
  logf("VERIFICA pantalla %d: %u píxeles, %u distintos", (int)ui::current(), (unsigned)v->checked, (unsigned)v->bad);
}

void debugCapture() {
  static uint16_t line[SCREEN_WIDTH];
  canvas.finish();
  Serial.print("\nCAP");
  uint16_t color = 0, count = 0;
  auto flush = [&]() { if (count) { Serial.write((uint8_t*)&count, 2); Serial.write((uint8_t*)&color, 2); } };
  for (int y = 0; y < SCREEN_HEIGHT; y++) {
    tft.readRect(0, y, SCREEN_WIDTH, 1, line);
    for (const uint16_t c : line) {
      if (c == color && count < 0xFFFF) { count++; continue; }
      flush();
      color = c;
      count = 1;
    }
  }
  flush();
  count = 0;
  Serial.write((uint8_t*)&count, 2);
  Serial.println();
}

void debugSettle(uint32_t ms) {
  for (const uint32_t t0 = millis(); millis() - t0 < ms;) { device::poll(); ui::tick(); feedLoopWDT(); delay(1); }
}

// Fotogramas y el más lento mientras pasa algo durante `ms`
void debugMotion(const char* what, uint32_t ms) {
  uint32_t frames = 0, worst = 0, sum = 0;
  for (const uint32_t t0 = millis(); millis() - t0 < ms;) {
    const uint32_t before = canvas.flips, t = micros();
    ui::tick();
    const uint32_t dt = micros() - t;
    if (canvas.flips != before) { frames++; sum += dt; if (dt > worst) worst = dt; }
    delay(1);
  }
  logf("MIDE %-22s %3u fotogramas en %u ms (%u por segundo), medio %.1f ms, peor %.1f ms", what, (unsigned)frames, (unsigned)ms,
       (unsigned)(frames * 1000 / ms), frames ? sum / 1000.0 / frames : 0, worst / 1000.0);
}

void debugBench() {
  static const char* const N[] = {"reloj", "calendario", "rutina", "pomodoro", "ajustes", "notas"};
  for (int i = 0; i < ui::SCREEN_COUNT; i++) {
    ui::goTo((ui::Screen)i);
    debugSettle(1500);
    uint32_t full = 0, rest = 0;
    for (int k = 0; k < 6; k++) { ui::invalidate(); const uint32_t t = micros(); ui::tick(); full += micros() - t; }
    for (int k = 0; k < 6; k++) { delay(260); const uint32_t t = micros(); ui::tick(); rest += micros() - t; }
    logf("MIDE %-11s completo %5.1f ms   reposo %4.2f ms", N[i], full / 6000.0, rest / 6000.0);
  }
  ui::goTo(ui::CLOCK);
  debugSettle(800);
  ui::goTo(ui::CALENDAR);
  debugMotion("cambio de pantalla", 280);
  debugSettle(800);
  ui::key(ui::K_DOWN);
  debugMotion("cursor del calendario", 260);
  ui::goTo(ui::NOTES);
  debugSettle(2500);
  ui::key(ui::K_DOWN);
  debugMotion("selección de una lista", 280);
  for (int i = 0; i < 4; i++) ui::key(ui::K_DOWN);
  debugMotion("lista desplazándose", 320);
  ui::goTo(ui::CLOCK);
  debugSettle(800);
  logf("MIDE memoria libre %u B, bloque mayor %u B, mínimo %u B", (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMaxAllocHeap(),
       (unsigned)ESP.getMinFreeHeap());
}

}  // namespace

namespace device {

void debugPoll() {
  static uint32_t last = 0, worst = 0, since = 0;
  const uint32_t now = millis();
  if (last && now - last > worst) worst = now - last;
  last = now;
  if (now - since > 20000) { since = now; logf("MIDE peor vuelta de loop() en 20 s: %u ms", (unsigned)worst); worst = 0; }
  if (!Serial.available()) return;
  switch (Serial.read()) {
    case 'k': {
      delay(5);
      const int c = Serial.read();
      const int n = c >= 'a' ? c - 'a' + 10 : c - '0';
      if (n >= 0 && n <= ui::K_9) ui::key((ui::Key)n);
      break;
    }
    case 'b': debugBench(); break;
    case 'v': debugVerify(); break;
    case 'c': debugCapture(); break;
    default: break;
  }
  last = millis();
}

}  // namespace device
