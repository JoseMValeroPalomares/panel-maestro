// =====================================================================
// Panel de estudio ESP32: reloj, música, repaso de notas, calendario,
// rutina de hoy y pomodoro, conectado al panel del PC por WebSocket.
//
//   src/gfx     fuentes (Inter), iconos (Lucide) y compositor por franjas, sin parpadeo
//   src/ui      pantallas, animaciones y mando (lo único que dibuja)
//   src/model   calendario, rutina, pomodoro, música, repaso, apariencia
//   src/app     protocolo WebSocket y hardware (pantalla, SD, red, hora, IR, DHT22)
//   tools/      generador de fuentes y compilación en el PC (tests y capturas)
//
// Regla de oro: la red solo encola mensajes; pantalla y archivos se tocan solo desde loop().
// =====================================================================
#include "config.h"
#include "src/app/device.h"
#include "src/model/calendar.h"
#include "src/model/media.h"
#include "src/model/pomodoro.h"
#include "src/platform/platform.h"
#include "src/ui/ui.h"

void setup() {
  Serial.begin(115200);
  logf("\n--- Panel ESP32: arrancando ---");
  device::beginDisplay();   // primero la pantalla: nunca se queda en negro esperando
  device::beginStorage();   // la flash interna, lo que quede en la SD y el DMA de la pantalla (en este orden)
  device::beginTime();
  calendar::load();
  pomodoro::load();
  look::load();
  device::beginInputs();
  device::beginNetwork();   // el WiFi se conecta en segundo plano…
  ui::splash();             // …mientras sale la marca del panel
  device::beginWatchdog();  // lo último: nada de lo de arriba cuenta para el vigilante
}

void loop() {
  device::poll();
#ifdef PANEL_DEBUG
  device::debugPoll();
#endif
  pomodoro::tick();
  ui::tick();
  delay(1);  // cede la CPU a la red y al vigilante
}
