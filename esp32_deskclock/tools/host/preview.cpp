// Renderiza todas las pantallas con datos de ejemplo y las guarda como PNG.
//   make -C tools/host preview OUT=/ruta/capturas
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include <string>

#include "../../src/app/protocol.h"
#include "../../src/model/calendar.h"
#include "../../src/model/rutina.h"
#include "../../src/model/media.h"
#include "../../src/model/pomodoro.h"
#include "../../src/model/registro.h"
#include "../../src/ui/ui.h"
#include "../../src/ui/ui_internal.h"
#include "host.h"
#include "host_canvas.h"
#include "registro_ejemplo.h"

static HostCanvas canvas;
static std::string out = ".";

static void send(const char* json) { protocol::handleText(json, strlen(json)); }

// Deja correr la interfaz `ms` milisegundos de fotograma en fotograma, como en la placa
static void play(int ms) {
  for (int t = 0; t < ms; t += 16) { host::ms += 16; ui::tick(); }
}

static void shot(const char* name, int wait = 1500) {
  play(wait);
  const std::string p = out + "/" + name + ".png";
  if (!canvas.savePng(p.c_str())) fprintf(stderr, "no se pudo guardar %s\n", p.c_str());
  else printf("%s\n", p.c_str());
}

static uint8_t* fakeCover(int w, int h) {
  uint8_t* f = (uint8_t*)malloc(4 + w * h * 2);
  f[0] = w >> 8; f[1] = w & 255; f[2] = h >> 8; f[3] = h & 255;
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) {
      const float d = hypotf(x - w * 0.35f, y - h * 0.4f) / w;
      const uint16_t c = rgb565((uint8_t)(220 - 120 * d), (uint8_t)(90 + 60 * (float)y / h), (uint8_t)(140 + 80 * d));
      f[4 + (y * w + x) * 2] = c >> 8;
      f[5 + (y * w + x) * 2] = c & 255;
    }
  return f;
}

int main(int argc, char** argv) {
  if (argc > 1) out = argv[1];
  mkdir(out.c_str(), 0755);
  setenv("HOST_QUIET", "1", 1);
  host::root = out + "/sd";
  mkdir(host::root.c_str(), 0755);
  host::localTime = {};
  host::localTime.tm_year = 2026 - 1900; host::localTime.tm_mon = 9; host::localTime.tm_mday = 19;
  host::localTime.tm_hour = 18; host::localTime.tm_min = 45; host::localTime.tm_wday = 1;
  host::sys = SysInfo{true, -58, "192.168.1.73", "panel-estudio", 3, true, true, true, true, true, true, 178, 142,
                      3 * 3600 + 25 * 60, 22.4f, 48.0f, 47.0f, "24:0a:c4:12:34:56", "2026.12.5", "encendido"};

  calendar::load(); pomodoro::load(); look::load();
  ui::begin(&canvas);

  send(R"J({"type":"calendar_sync_full","events":[
    {"uid":"a","date":"2026-10-21","title":"Examen de Electrónica Analógica","type":"examen","time":"09:00","end":"11:30"},
    {"uid":"b","date":"2026-10-21","title":"Entregar práctica 3","type":"entrega"},
    {"uid":"c","date":"2026-10-24","title":"Cumpleaños de Lucía","type":"evento"},
    {"uid":"d","date":"2026-10-30","title":"Memoria del TFG","type":"entrega"},
    {"uid":"e","date":"2026-10-12","title":"Revisión del examen","type":"evento"}]})J");
  send(R"J({"type":"rutina_dia","fecha":"2026-10-19","titulo":"Lunes","pasos":[
    {"id":1,"t":"Levantarme","h":"07:30","f":"07:45","ok":true},
    {"id":2,"t":"Desayunar","h":"07:45","f":"08:15","ok":true},
    {"id":3,"t":"Universidad","h":"08:35","f":"14:30","ok":false},
    {"id":4,"t":"Comer","h":"14:30","f":"15:30","ok":false},
    {"id":5,"t":"Estudiar Electrónica Analógica","h":"17:00","f":"19:00","ok":false},
    {"id":6,"t":"Cenar","h":"21:00","f":"21:45","ok":false},
    {"id":7,"t":"Leer un rato antes de dormir","h":"23:00","f":"23:30","ok":false}]})J");

  // El arranque: fotograma a mitad de la animación de la marca
  {
    static Scene sc;
    anim::enter();
    host::ms += 330;
    anim::frame();
    sc.reset(pal::bg);
    ui::buildSplash(sc);
    sc.render(canvas, Rect{0, 0, SCREEN_WIDTH, SCREEN_HEIGHT});
    canvas.savePng((out + "/00-arranque.png").c_str());
  }
  shot("01-reloj");
  host::sys.tempC = NAN;
  shot("01b-reloj-sin-sensor");
  host::sys.tempC = 22.4f;

  // Música
  send(R"J({"type":"nowplaying","status":"playing","title":"Clair de Lune (Suite bergamasque, L. 75)","artist":"Claude Debussy · Alexis Weissenberg","position_sec":96,"duration_sec":312,"accent_color":63488})J");
  protocol::handleBinary(fakeCover(120, 120), 4 + 120 * 120 * 2);
  play(600);
  shot("02-musica");
  send(R"J({"type":"nowplaying","status":"stopped"})J");

  // Repaso
  send(R"J({"type":"review_note","note_id":"potencial-de-accion","title":"Potencial de acción: mecanismo básico","category":"Neurociencia - Fisiología","snippet":"Cuando la membrana alcanza el umbral (≈ −55 mV), se abren los canales de Na⁺ dependientes de voltaje: entra sodio, el interior se vuelve positivo y la señal se propaga sin perder intensidad. Después, los canales de K⁺ devuelven la membrana al reposo… y la bomba sodio-potasio restaura los gradientes."})J");
  ui::tick();
  shot("03-repaso");
  ui::key(ui::K_OK);
  shot("03b-repaso-abriendo");
  ui::key(ui::K_BACK);
  play(400);

  ui::goTo(ui::CALENDAR);
  ui::key(ui::K_RIGHT); ui::key(ui::K_RIGHT);
  shot("04-calendario");
  ui::key(ui::K_OK);
  shot("04b-calendario-dia");
  ui::key(ui::K_BACK);

  ui::goTo(ui::RUTINA);
  shot("a0-desliza", 60);
  shot("05-rutina");
  ui::key(ui::K_OK);
  shot("a1-hecho", 180);
  ui::key(ui::K_DOWN);
  shot("a2-seleccion", 80);

  // Varias rutinas, cada una con su título; los pasos no tienen hora propia
  send(R"J({"type":"rutina_dia","fecha":"2026-10-19","titulo":"Rutina de hoy","grupos":[{"t":"Despertar","h":"08:00"},{"t":"Mañana","h":"09:30"},{"t":"Tarde","h":"16:00"},{"t":"Dormir","h":"23:00"}],"pasos":[
    {"id":1,"t":"Estiramientos de flexibilidad","ok":true,"g":0},{"id":2,"t":"Ducha de agua fría","ok":true,"g":0},{"id":3,"t":"Meditación","ok":true,"g":0},
    {"id":4,"t":"Bloque de estudio","ok":true,"g":1},{"id":5,"t":"Repaso de flashcards","ok":false,"g":1},
    {"id":6,"t":"Gimnasio","ok":true,"g":2},{"id":7,"t":"Segundo bloque de estudio","ok":false,"g":2},{"id":8,"t":"Escribir notas nuevas de lo estudiado","ok":false,"g":2},
    {"id":9,"t":"Corte de series y pantallas","ok":false,"g":3},{"id":10,"t":"Leer","ok":false,"g":3}]})J");
  ui::goTo(ui::CLOCK);
  shot("05b-reloj-rutina");
  ui::goTo(ui::RUTINA);
  shot("05c-rutinas");
  for (int i = 0; i < 9; i++) ui::key(ui::K_UP);
  shot("05d-rutinas-inicio");
  ui::goTo(ui::POMODORO);
  pomodoro::toggle();
  host::ms += (25 * 60 - 18 * 60 - 24) * 1000;
  shot("06-pomodoro");

  ui::goTo(ui::SYSTEM);
  shot("07-ajustes");

  // Registro del día (tecla 9)
  ui::key(ui::K_9);
  shot("11a-registro-pidiendo");
  play(5000);
  shot("11b-registro-sin-panel");
  send(REGISTRO_DIA);
  shot("11-registro");
  for (int i = 0; i < 3; i++) ui::key(ui::K_DOWN);
  ui::key(ui::K_RIGHT); ui::key(ui::K_RIGHT);
  shot("11c-registro-escala");
  for (int i = 0; i < 6; i++) ui::key(ui::K_DOWN);
  shot("11d-registro-estudio");
  for (int i = 0; i < 9; i++) ui::key(ui::K_DOWN);
  ui::key(ui::K_RIGHT);
  shot("11e-registro-otro-bloque");
  for (int i = 0; i < 8; i++) ui::key(ui::K_DOWN);
  ui::key(ui::K_RIGHT);
  shot("11f-registro-tarde");
  for (int i = 0; i < 18; i++) ui::key(ui::K_UP);
  while (ui::st.regSel != registro::count() - 1) ui::key(ui::K_DOWN);
  for (int i = 0; i < 2; i++) ui::key(ui::K_UP);
  for (int i = 0; i < 3; i++) { ui::key(ui::K_RIGHT); ui::key(ui::K_UP); }
  shot("11g-registro-como-estas");
  ui::key(ui::K_OK);
  shot("11h-registro-guardando");
  send(R"J({"type":"registro_guardado","fecha":"2026-10-19","ok":true,"alertas":1})J");
  shot("11i-registro-guardado", 700);

  // Notas
  ui::goTo(ui::NOTES);
  shot("10a-notas-cargando");
  send(R"J({"type":"notes_list","notes":[
    {"id":"anatomia-de-la-neurona","title":"Anatomía de la neurona","category":"Neurociencia - Fisiología"},
    {"id":"potencial-de-accion","title":"Potencial de acción: mecanismo básico","category":"Neurociencia - Fisiología"},
    {"id":"ritmos","title":"Ritmos cerebrales a 40 Hz","category":"Neurociencia - Sistemas"},
    {"id":"el-diodo","title":"El diodo","category":"Ingeniería - Electrónica"},
    {"id":"transistor","title":"El transistor bipolar y sus regiones de funcionamiento","category":"Ingeniería - Electrónica"},
    {"id":"luca","title":"LUCA: último ancestro común universal","category":"Biología"}]})J");
  ui::key(ui::K_DOWN);
  shot("10-notas");
  ui::key(ui::K_OK);
  shot("10b-nota-cargando");
  send(R"J({"type":"note_content","note_id":"potencial-de-accion","title":"Potencial de acción: mecanismo básico","category":"Neurociencia - Fisiología","text":"El potencial de acción es un cambio rápido y breve del potencial de membrana que recorre el axón sin perder intensidad.

Cuando la membrana alcanza el umbral (≈ -55 mV), se abren los canales de Na+ dependientes de voltaje: entra sodio y el interior se vuelve positivo.

Después se cierran los de sodio y se abren los de K+, que devuelven la membrana al reposo; hay una breve hiperpolarización.

La bomba sodio-potasio restaura los gradientes gastando ATP: saca tres Na+ por cada dos K+ que mete.

El periodo refractario impide que la señal vuelva hacia atrás y limita la frecuencia de disparo."})J");
  shot("10c-nota");
  for (int i = 0; i < 4; i++) ui::key(ui::K_DOWN);
  shot("10d-nota-bajando");
  ui::key(ui::K_OK);
  shot("10e-nota-abriendo");
  ui::key(ui::K_BACK);

  ui::goTo(ui::CLOCK);
  shot("08-reloj-pomodoro");
  host::localTime.tm_min = 46;
  shot("a3-cifras", 400);
  host::ms += 19 * 60 * 1000;
  pomodoro::tick();
  shot("a4-confeti", 420);
  shot("09-aviso-pomodoro");
  return 0;
}
