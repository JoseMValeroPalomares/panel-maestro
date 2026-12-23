// Tests de la lógica del firmware en el PC:  make -C tools/host test
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include <string>

#include "../../src/app/protocol.h"
#include "../../src/core/util.h"
#include "../../src/gfx/font.h"
#include "../../src/model/calendar.h"
#include "../../src/model/media.h"
#include "../../src/model/notes.h"
#include "../../src/model/pomodoro.h"
#include "../../src/model/registro.h"
#include "../../src/model/rutina.h"
#include "../../src/ui/ui.h"
#include "../../src/ui/ui_internal.h"
#include "host.h"
#include "host_canvas.h"
#include "registro_ejemplo.h"

static int failures = 0, checks = 0;
#define CHECK(cond)                                                       \
  do {                                                                    \
    checks++;                                                             \
    if (!(cond)) { failures++; fprintf(stderr, "FALLO %s:%d  %s\n", __FILE__, __LINE__, #cond); } \
  } while (0)

static void send(const std::string& json) { protocol::handleText(json.c_str(), json.size()); }

static bool sentHas(const char* what) {
  for (const std::string& m : host::sent)
    if (m.find(what) != std::string::npos) return true;
  return false;
}

static std::string readFile(const char* p) {
  char* d = nullptr;
  size_t n = 0;
  if (!fsReadFile(p, &d, &n)) return "";
  std::string s(d, n);
  free(d);
  return s;
}

static void writeRaw(const char* p, const std::string& data) {
  FILE* f = fopen((host::root + p).c_str(), "wb");
  fwrite(data.data(), 1, data.size(), f);
  fclose(f);
}

static void freshSd(const char* name) {
  host::root = std::string("/tmp/esp32-tests-") + name;
  std::string cmd = "rm -rf '" + host::root + "' && mkdir -p '" + host::root + "'";
  if (system(cmd.c_str()) != 0) abort();
  host::prefs.clear();
  host::sent.clear();
  host::sdOk = true;
}

static void setDate(int y, int m, int d, int hh = 10, int mm = 0) {
  host::timeValid = true;
  host::localTime = {};
  host::localTime.tm_year = y - 1900;
  host::localTime.tm_mon = m - 1;
  host::localTime.tm_mday = d;
  host::localTime.tm_hour = hh;
  host::localTime.tm_min = mm;
  host::localTime.tm_wday = (weekdayMon0(y, m, d) + 1) % 7;
}

// ─────────────────────────────────────────────
static void testText() {
  const char* s = "ñá€x";
  CHECK(utf8Next(s) == 0xF1);
  CHECK(utf8Next(s) == 0xE1);
  CHECK(utf8Next(s) == 0x20AC);
  CHECK(utf8Next(s) == 'x');
  const char* bad = "\xFF" "a";
  CHECK(utf8Next(bad) == 0xFFFD && *bad == 'a');

  // Ajuste de línea: nunca pasa del ancho y no corta palabras que caben
  TextLine lines[6];
  char tail[200];
  const char* txt = "Cuando la membrana alcanza el umbral se abren los canales de sodio dependientes de voltaje";
  int n = wrapText(FONT_BODY, txt, 200, lines, 6, tail, sizeof tail);
  CHECK(n >= 3);
  for (int i = 0; i < n; i++) {
    CHECK(textWidth(FONT_BODY, lines[i].start, lines[i].len) <= 200);
    CHECK(lines[i].len == 0 || lines[i].start[lines[i].len - 1] != ' ');
  }
  // Recorte con «…» cuando sobra texto
  n = wrapText(FONT_BODY, txt, 200, lines, 2, tail, sizeof tail);
  CHECK(n == 2 && lines[1].start == tail && strstr(tail, "\xE2\x80\xA6"));
  CHECK(textWidth(FONT_BODY, tail) <= 200);
  // Palabra más larga que la línea: se corta sin bucle infinito
  n = wrapText(FONT_BODY, "Supercalifragilisticoespialidoso", 60, lines, 6, tail, sizeof tail);
  CHECK(n >= 2);
  char out[64];
  ellipsize(FONT_LABEL, "Examen de Electrónica Analógica II", 120, out, sizeof out);
  CHECK(textWidth(FONT_LABEL, out) <= 120 && strstr(out, "\xE2\x80\xA6"));
  ellipsize(FONT_LABEL, "Corto", 120, out, sizeof out);
  CHECK(!strcmp(out, "Corto"));
  // Glifos que la fuente no trae → sustituto, nunca nulo
  CHECK(fontGlyph(FONT_BODY, 0x2248) != nullptr);  // ≈
  CHECK(textWidth(FONT_CLOCK, "18:45 h") > textWidth(FONT_CLOCK, "18:45"));  // la «h» no existe ahí: se salta sin fallar
}

static void testUtil() {
  char out[40];
  slugify("Física II / Práctica: «ñandú»", out, sizeof out);
  CHECK(!strcmp(out, "fisica-ii-practica-nandu"));
  slugify("../../etc/passwd", out, sizeof out);
  CHECK(!strchr(out, '/') && !strchr(out, '.'));
  CHECK(weekdayMon0(2026, 10, 19) == 0);  // lunes
  CHECK(daysInMonth(2028, 2) == 29 && daysInMonth(2100, 2) == 28);
  int y, m, d;
  civilFromDays(daysFromCivil(2026, 12, 31) + 1, y, m, d);
  CHECK(y == 2027 && m == 1 && d == 1);
  CHECK(!parseIsoDate("2026-02-30", y, m, d) && parseIsoDate("2026-03-29", y, m, d));
  char rel[24];
  relativeDayEs(1, rel, sizeof rel);
  CHECK(!strcmp(rel, "mañana"));
  char cap[16] = "miércoles";
  capitalizeEs(cap);
  CHECK(!strcmp(cap, "Miércoles"));
  char cap2[16] = "\xC3\xA1rbol";  // árbol
  capitalizeEs(cap2);
  CHECK(!strcmp(cap2, "\xC3\x81rbol"));
  CHECK(parseHexColor565("#FF0000", 0) == 0xF800);
  char small[5];
  copyStr(small, "aaañ", sizeof small);  // cabrían 4 bytes: no deja la «ñ» partida
  CHECK(!strcmp(small, "aaa"));
}

static void testStorage() {
  freshSd("storage");
  CHECK(fsWriteAtomic("/a.json", "uno", 3));
  CHECK(fsWriteAtomic("/a.json", "dos", 3));
  CHECK(readFile("/a.json") == "dos");
  // Corte de luz entre los dos renombrados: solo queda el .tmp completo
  CHECK(fsRename("/a.json", "/a.json.bak"));
  writeRaw("/a.json.tmp", "tres");
  CHECK(readFile("/a.json") == "tres");
}

static void testCalendar() {
  freshSd("calendar");
  setDate(2026, 10, 19);
  // Archivo del firmware anterior: mismo formato
  writeRaw("/eventos.json", R"([{"uid":"x1","date":"2026-10-25","title":"Viaje","type":"evento"},
                                 {"date":"2026-10-20","title":"Sin uid","type":"examen"},
                                 {"uid":"mal","date":"2026-13-40","title":"Fecha rota","type":"evento"}])");
  calendar::load();
  CHECK(calendar::count() == 2);
  CHECK(!strcmp(calendar::at(0).title, "Sin uid") && calendar::at(0).uid[0]);  // ordenados y con uid nuevo
  // Editar por uid aunque el índice haya cambiado
  send(R"({"type":"calendar_add","date":"2026-10-19","title":"Hoy","etype":"entrega"})");
  CHECK(calendar::count() == 3 && !strcmp(calendar::at(0).title, "Hoy"));
  send(R"({"type":"calendar_edit","uid":"x1","index":0,"date":"2026-11-01","title":"Viaje largo","etype":"evento"})");
  int idx[2];
  CHECK(calendar::eventsOn(daysFromCivil(2026, 11, 1), idx, 2) == 1 && !strcmp(calendar::at(idx[0]).title, "Viaje largo"));
  CHECK(!strcmp(calendar::at(0).title, "Hoy"));  // el de índice 0 no se ha tocado
  // Índice (web antigua) sigue funcionando
  send(R"({"type":"calendar_delete","index":0})");
  CHECK(calendar::count() == 2 && strcmp(calendar::at(0).title, "Hoy"));
  // Sincronización completa desde iCloud
  send(R"({"type":"calendar_sync_full","events":[{"uid":"i1","date":"2026-10-21","title":"Examen de Física","type":"examen"}]})");
  CHECK(calendar::count() == 1 && calendar::firstFrom(todayDays()) == 0);
  CHECK(readFile("/eventos.json").find("Examen de Física") != std::string::npos);
  calendar::load();
  CHECK(calendar::count() == 1);
  // Las horas que manda el panel: se guardan, ordenan el día y lo ya acabado deja de ser «lo próximo»
  send(R"({"type":"calendar_sync_full","events":[{"uid":"t","date":"2026-10-19","title":"Tarde","type":"evento","time":"17:00","end":"18:00"},
    {"uid":"m","date":"2026-10-19","title":"Clase","type":"evento","time":"09:00","end":"10:00"},{"uid":"d","date":"2026-10-20","title":"Todo el día","type":"evento"}]})");
  calendar::load();
  CHECK(calendar::count() == 3 && calendar::at(0).start == 9 * 60 && calendar::at(2).start == calendar::NO_TIME);
  CHECK(calendar::firstFrom(todayDays(), 9 * 60 + 30) == 0 && calendar::firstFrom(todayDays(), 11 * 60) == 1);
  CHECK(calendar::firstFrom(todayDays(), 19 * 60) == 2);
  // Archivo corrupto: se aparta, no se pisa
  writeRaw("/eventos.json", "{roto");
  calendar::load();
  CHECK(calendar::count() == 0 && fsExists("/eventos.ilegible.json"));
}

// La rutina de hoy llega del panel; marcar es opcional y avisa al panel; la de otro día no vale
static void testRutina() {
  freshSd("rutina");
  setDate(2026, 12, 16, 8, 10);
  static HostCanvas canvas;
  ui::begin(&canvas);
  send(R"({"type":"rutina_dia","fecha":"2026-12-16","titulo":"Miércoles","pasos":[
    {"id":267,"t":"Levantarme","h":"06:00","f":"06:20","ok":true},
    {"id":268,"t":"Desayunar","h":"07:45","f":"08:30","ok":false},
    {"id":269,"t":"Universidad","h":"08:30","f":"12:30","ok":false},
    {"id":270,"t":"Leer","ok":false}]})");
  CHECK(rutina::forToday() && rutina::count() == 4 && strcmp(rutina::title(), "Miércoles") == 0);
  CHECK(rutina::at(3).start == rutina::NO_TIME);
  CHECK(rutina::current(8 * 60 + 10) == 1 && rutina::next(8 * 60 + 10) == 2);
  CHECK(rutina::current(5 * 60) == -1 && rutina::next(5 * 60) == 0);
  CHECK(rutina::current(14 * 60) == -1);  // la última acabó hace más de una hora: no se señala
  // Tecla 3: la pantalla de la rutina, con el cursor en lo de ahora
  ui::key(ui::K_3);
  CHECK(ui::current() == ui::RUTINA && ui::st.rutSel == 1);
  host::sent.clear();
  ui::key(ui::K_OK);
  CHECK(rutina::at(1).done && sentHas(R"("type":"rutina_marcar","id":268,"ok":true)"));
  ui::key(ui::K_OK);
  CHECK(!rutina::at(1).done && sentHas(R"("id":268,"ok":false)"));
  static Scene sc;
  sc.reset(0); ui::build(sc);
  CHECK(!sc.full());
  // Varias rutinas: cada una con su título, y las horas de la rutina cuando los pasos no las tienen
  send(R"({"type":"rutina_dia","fecha":"2026-12-16","titulo":"Rutina de hoy","grupos":[{"t":"Mañana","h":"09:30"},{"t":"Tarde","h":"16:00"},{"t":"Noche","h":"23:00"}],
    "pasos":[{"id":1,"t":"Estudiar","ok":true,"g":0},{"id":2,"t":"Repasar","ok":false,"g":0},{"id":3,"t":"Gimnasio","ok":false,"g":1},
    {"id":4,"t":"Leer","ok":false,"g":1},{"id":5,"t":"Meditar","ok":false,"g":2},{"id":6,"t":"Dormir","ok":false,"g":9}]})");
  CHECK(rutina::groupCount() == 3 && strcmp(rutina::group(1).title, "Tarde") == 0 && rutina::at(3).group == 1);
  CHECK(rutina::at(5).group == 2);  // un índice que no existe se queda con los anteriores
  CHECK(rutina::current(10 * 60) == 1 && rutina::current(17 * 60) == 2 && rutina::current(9 * 60) == -1);
  CHECK(rutina::next(10 * 60) == 2 && rutina::startOf(2) == 16 * 60 && rutina::startOf(3) == rutina::NO_TIME);
  int done = 0;
  CHECK(rutina::groupSteps(0, &done) == 2 && done == 1);
  CHECK(ui::stepsGrouped() && ui::stepY(2) - ui::stepY(1) == ui::STEP_H + ui::GROUP_H + ui::GROUP_GAP);
  ui::st.rutSel = 0; ui::st.rutScroll = 0;
  for (int i = 0; i < 5; i++) {  // el elegido siempre se ve entero, y el primero de cada rutina con su título
    ui::key(ui::K_DOWN);
    const int y = ui::stepY(ui::st.rutSel) - ui::st.rutScroll;
    CHECK(y >= 0 && y + ui::STEP_H <= ui::STEPS_VIEW);
    sc.reset(0); ui::build(sc);
    CHECK(!sc.full());
  }
  for (int i = 0; i < 5; i++) ui::key(ui::K_UP);
  CHECK(ui::st.rutSel == 0 && ui::st.rutScroll == 0);
  // Al día siguiente la de ayer ya no vale y no se marca nada
  setDate(2026, 12, 17, 9, 0);
  CHECK(!rutina::forToday());
  host::sent.clear();
  ui::key(ui::K_OK);
  CHECK(host::sent.empty());
  // Los mensajes de las antiguas listas se ignoran sin error
  send(R"({"type":"checklist_get_categories"})");
  CHECK(host::sent.empty());
}

// Tecla 9: el registro del día. Los campos los manda el panel; se devuelve solo lo tocado
static int fieldAt(const char* key) {
  for (int i = 0; i < registro::count(); i++)
    if (!strcmp(registro::at(i).key, key)) return i;
  return -1;
}
static std::string shownValue(const char* key) {
  char v[48] = "?";
  if (fieldAt(key) >= 0) registro::valueText(registro::at(fieldAt(key)), v, sizeof v);
  return v;
}

static void testRegistro() {
  freshSd("registro");
  setDate(2026, 10, 19, 21, 30);
  static HostCanvas canvas;
  ui::begin(&canvas);
  ui::goTo(ui::CALENDAR);
  host::sent.clear();
  ui::key(ui::K_9);
  CHECK(ui::current() == ui::REGISTRO && registro::state() == registro::LOADING && sentHas("registro_pedir"));
  ui::key(ui::K_OK);  // sin campos no se guarda nada
  CHECK(!sentHas("registro_guardar"));
  host::sent.clear();
  host::ms += registro::RETRY_MS + 1;
  ui::tick();
  CHECK(sentHas("registro_pedir") && registro::unanswered());  // sin respuesta, se vuelve a pedir
  send(REGISTRO_DIA);
  CHECK(registro::state() == registro::READY && !registro::dirty() && !strcmp(registro::at(0).key, "acostarse"));
  CHECK(shownValue("acostarse") == "23:40" && shownValue("activacion") == "Parcial" && shownValue("energia") == "—");
  CHECK(shownValue("b0.minutos") == "100 min" && fieldAt("nuevo.minutos") < 0 && fieldAt("dopamina_hora") < 0);

  // Flechas: horas de cinco en cinco (pasando la medianoche), a saltos si se mantiene, y vacío por debajo del mínimo
  ui::key(ui::K_RIGHT);
  CHECK(shownValue("acostarse") == "23:45" && registro::dirty());
  for (int i = 0; i < 6; i++) registro::change(0, 1);
  CHECK(shownValue("acostarse") == "00:15");
  ui::key(ui::K_LEFT);
  for (int i = 0; i < 40; i++) ui::key(ui::K_LEFT, true);
  CHECK(shownValue("acostarse") == "20:00");  // manteniendo se queda en el mínimo
  host::ms += 1000;
  ui::key(ui::K_LEFT);
  CHECK(shownValue("acostarse") == "—");
  host::ms += 1000;
  ui::key(ui::K_RIGHT);
  CHECK(shownValue("acostarse") == "23:30");  // y desde vacío empieza por lo normal
  // Deprisa (o manteniendo): tres de 5 min y luego de 30 en 30, en punto o a y media. Despacio, siempre de 5 en 5
  const auto press = [&](ui::Key k, int times, int gap, bool hold) {
    host::ms += 1000;
    for (int i = 0; i < times; i++) { ui::key(k, hold && i); host::ms += gap; }
  };
  press(ui::K_RIGHT, 5, 200, false);
  CHECK(shownValue("acostarse") == "00:30");  // 23:35, :40, :45, 0:00, 0:30
  press(ui::K_LEFT, 5, 140, true);
  CHECK(shownValue("acostarse") == "23:30");  // 0:25, :20, :15, 0:00, 23:30
  press(ui::K_RIGHT, 5, 500, false);
  CHECK(shownValue("acostarse") == "23:55");
  press(ui::K_LEFT, 5, 500, false);
  press(ui::K_LEFT, 30, 200, false);
  CHECK(shownValue("acostarse") == "20:00");  // deprisa tampoco se vacía sin querer
  host::ms += 1000;
  ui::key(ui::K_LEFT);
  host::ms += 1000;
  ui::key(ui::K_RIGHT);
  const int coffee = fieldAt("primer_cafe");
  while (registro::at(coffee).value > registro::at(coffee).min) registro::change(coffee, -1, true, true);
  registro::change(coffee, -1);
  CHECK(shownValue("primer_cafe") == "No tomé");
  // Un campo obligatorio no se vacía
  registro::change(fieldAt("siesta"), -1);
  CHECK(shownValue("siesta") == "Ninguna");

  // Lo que depende de otro campo sale y se esconde con él
  const int all = registro::count();
  registro::change(fieldAt("entreno"), 1);  // Sí → No
  CHECK(fieldAt("entreno_fin") < 0 && registro::count() == all - 3);
  registro::change(fieldAt("entreno"), -1);
  CHECK(registro::count() == all);
  registro::change(fieldAt("nuevo.asignatura"), 1);
  CHECK(fieldAt("nuevo.estado") > 0 && registro::count() == all + 5);

  // Recorrer la lista: lo elegido siempre a la vista y la escena cabe
  static Scene sc;
  ui::st.regSel = 0; ui::st.regScroll = 0;
  for (int i = 0; i < registro::count(); i++) {
    const int y = ui::fieldY(ui::st.regSel) - ui::st.regScroll;
    CHECK(y >= 0 && y + ui::STEP_H <= ui::STEPS_VIEW);
    host::ms += 700;
    sc.reset(0); ui::build(sc);
    CHECK(!sc.full());
    ui::key(ui::K_DOWN);
  }
  CHECK(ui::st.regSel == 0);  // del último al primero, y al revés
  ui::key(ui::K_UP);
  CHECK(ui::st.regSel == registro::count() - 1);

  // Salir sin guardar lo conserva; el 9 lo retoma sin volver a pedirlo
  ui::key(ui::K_BACK);
  CHECK(ui::current() == ui::CALENDAR && registro::dirty());
  host::sent.clear();
  ui::key(ui::K_9);
  CHECK(!sentHas("registro_pedir") && shownValue("primer_cafe") == "No tomé");
  send(REGISTRO_DIA);  // y una respuesta tardía no lo pisa
  CHECK(shownValue("primer_cafe") == "No tomé");

  // OK guarda solo lo tocado
  host::sent.clear();
  ui::key(ui::K_OK);
  CHECK(registro::state() == registro::SAVING && sentHas(R"("type":"registro_guardar","fecha":"2026-10-19")"));
  CHECK(sentHas(R"("acostarse":"23:30")") && sentHas(R"("primer_cafe":null)") && sentHas(R"("entreno":"1")"));
  CHECK(sentHas(R"("nuevo.asignatura":)") && !sentHas("despertar") && !sentHas("energia"));
  const size_t once = host::sent.size();
  ui::key(ui::K_OK);
  ui::key(ui::K_RIGHT);
  CHECK(host::sent.size() == once);  // mientras guarda, ni otra vez ni cambios
  // El panel lo rechaza, o no contesta: no se pierde nada
  send(R"({"type":"registro_guardado","ok":false,"error":"Respuesta no válida"})");
  ui::tick();
  CHECK(ui::current() == ui::REGISTRO && registro::dirty() && !strcmp(ui::st.toast, "Respuesta no válida"));
  ui::key(ui::K_OK);
  host::ms += registro::SAVE_MS + 1;
  ui::tick();
  CHECK(registro::state() == registro::READY && registro::dirty() && strstr(ui::st.toast, "sin guardar"));
  ui::key(ui::K_OK);
  send(R"({"type":"registro_guardado","ok":true,"alertas":2})");
  ui::tick();
  CHECK(ui::current() == ui::CALENDAR && !registro::dirty() && !strcmp(ui::st.toast, "Día guardado · 2 alertas"));

  // Un borrador de ayer ya no vale… salvo de madrugada
  ui::key(ui::K_9);
  send(REGISTRO_DIA);
  ui::key(ui::K_RIGHT);
  ui::key(ui::K_BACK);
  setDate(2026, 10, 20, 1, 0);
  ui::key(ui::K_9);
  CHECK(registro::state() == registro::READY && registro::dirty());
  ui::key(ui::K_BACK);
  setDate(2026, 10, 20, 9, 0);
  ui::key(ui::K_9);
  CHECK(registro::state() == registro::LOADING && !registro::dirty());

  // Mensajes raros: ni se rompe ni enseña campos sin sentido
  send(R"({"type":"registro_dia","fecha":"ayer"})");
  CHECK(registro::state() == registro::LOADING);
  send(R"({"type":"registro_dia","fecha":"2026-10-20","listas":{"a":[["1","Uno"]]},"campos":[{"k":"x","l":"a"},{"k":"y","l":"no"},
    {"k":"z","c":"num","min":3,"max":1},{"c":"num","min":0,"max":9},{"k":"w","t":"Vale","c":"num","min":0,"max":9,"v":99,"s":7}]})");
  CHECK(registro::count() == 1 && registro::at(0).value == 9 && registro::at(0).section == 0);
  sc.reset(0); ui::build(sc);
  ui::goTo(ui::CLOCK);
  ui::st.toastUntil = 0;
}

static void testPomodoro() {
  freshSd("pomo");
  setDate(2026, 10, 19);
  host::ms = 1000;
  pomodoro::load();
  pomodoro::setMinutes(1, 1);
  pomodoro::toggle();
  CHECK(pomodoro::run() == pomodoro::RUNNING && pomodoro::remainingSec() == 60);
  host::ms += 30000;
  pomodoro::toggle();  // pausa
  host::ms += 100000;
  CHECK(pomodoro::remainingSec() == 30);
  pomodoro::toggle();
  host::ms += 30001;
  pomodoro::tick();
  pomodoro::Phase f;
  CHECK(pomodoro::takeFinished(f) && f == pomodoro::WORK && pomodoro::phase() == pomodoro::BREAK);
  CHECK(!pomodoro::takeFinished(f));
  CHECK(pomodoro::streak() == 1);
  pomodoro::reset();
  pomodoro::setMinutes(500, 0);
  CHECK(pomodoro::workMin() == 180 && pomodoro::breakMin() == 1);
}

// Con el panel: adopta su estado (pomodoro_sync) y avisa de lo que se hace con el mando (pomodoro_action)
static void testPomodoroSync() {
  freshSd("pomo-sync");
  setDate(2026, 12, 16);
  host::ms = 1000;
  pomodoro::load();
  pomodoro::reset();
  send(R"({"type":"pomodoro_sync","run":"running","phase":"work","work_min":50,"break_min":10,"remaining_sec":600,"titulo":"Estudiar"})");
  CHECK(pomodoro::run() == pomodoro::RUNNING && pomodoro::workMin() == 50 && pomodoro::remainingSec() == 600);
  CHECK(strcmp(pomodoro::title(), "Estudiar") == 0 && host::prefs["work_min"] == 50);
  pomodoro::Phase f;
  CHECK(!pomodoro::takeFinished(f));
  // El panel pasa a descanso antes que el reloj de aquí: el aviso sale igual, una vez
  send(R"({"type":"pomodoro_sync","run":"running","phase":"break","work_min":50,"break_min":10,"remaining_sec":590})");
  CHECK(pomodoro::phase() == pomodoro::BREAK && pomodoro::takeFinished(f) && f == pomodoro::WORK && !pomodoro::takeFinished(f));
  send(R"({"type":"pomodoro_sync","run":"paused","phase":"break","work_min":50,"break_min":10,"remaining_sec":500})");
  host::ms += 60000;
  CHECK(pomodoro::run() == pomodoro::PAUSED && pomodoro::remainingSec() == 500);
  send(R"({"type":"pomodoro_sync","run":"stopped"})");
  CHECK(pomodoro::run() == pomodoro::STOPPED && !*pomodoro::title());
  // El mando: OK en la pantalla del pomodoro arranca y lo dice al panel
  static HostCanvas canvas;
  ui::begin(&canvas);
  ui::goTo(ui::POMODORO);
  host::sent.clear();
  ui::key(ui::K_OK);
  CHECK(sentHas(R"("type":"pomodoro_action","action":"start_pause","run_state":"running")"));
  ui::key(ui::K_BACK);
  CHECK(sentHas(R"("action":"reset","run_state":"stopped")"));
  ui::key(ui::K_7);
  CHECK(sentHas(R"("action":"preset")") && pomodoro::workMin() == 50);
}

// La nota de repaso: ocupa la pantalla, no se pisa con el reloj y vuelve al reloj al acabar
static void testReview() {
  freshSd("review");
  setDate(2026, 10, 19, 18, 45);
  host::ms = 5000;
  static HostCanvas canvas;
  ui::begin(&canvas);
  ui::goTo(ui::CALENDAR);
  send(R"({"type":"review_note","note_id":"n1","title":"Título","category":"Cat","snippet":"Texto"})");
  ui::tick();
  CHECK(ui::st.modal == ui::M_NONE && review::pending());  // en otra pantalla espera
  ui::goTo(ui::CLOCK);
  ui::tick();
  CHECK(ui::st.modal == ui::M_REVIEW && review::showing());
  // Con la nota delante, el minuto que cambia no repinta el reloj encima
  static Scene a, b;
  a.reset(0); ui::build(a);
  host::localTime.tm_min = 46;
  b.reset(0); ui::build(b);
  bool same = a.count() == b.count();
  for (int i = 0; same && i < a.count(); i++) same = a.prim(i).hash == b.prim(i).hash || a.prim(i).kind == Prim::RECT;
  CHECK(same);
  host::ms += review::SHOW_MS + 10;
  ui::tick();
  CHECK(ui::st.modal == ui::M_NONE && !review::showing() && !review::pending());
  // OK pide abrirla en el PC y se ve la confirmación
  send(R"({"type":"review_note","note_id":"n2","title":"Otra","category":"","snippet":"…"})");
  ui::tick();
  host::sent.clear();
  ui::key(ui::K_OK);
  CHECK(!host::sent.empty() && host::sent.back().find("open_note_request") != std::string::npos);
  CHECK(review::openRequested());
  ui::key(ui::K_BACK);
  ui::tick();
  CHECK(ui::st.modal == ui::M_NONE);
}

// Al cambiar el minuto solo se repinta la zona de la hora, no la pantalla entera
// Pantalla de notas: pide la lista al entrar, abre una, se desplaza y la abre en el PC

static void testNotes() {
  freshSd("notes");
  setDate(2026, 10, 19, 18, 45);
  static HostCanvas canvas;
  ui::begin(&canvas);
  ui::goTo(ui::CLOCK);
  host::sent.clear();
  ui::key(ui::K_0);
  CHECK(ui::current() == ui::NOTES && sentHas("notes_list_request"));
  CHECK(notes::listState() == notes::LOADING);
  // Sin respuesta: se vuelve a pedir al rato, no en cada fotograma
  host::sent.clear();
  ui::tick();
  CHECK(!sentHas("notes_list_request"));
  host::ms += 6000;
  ui::tick();
  CHECK(sentHas("notes_list_request"));
  send(R"({"type":"notes_list","notes":[{"id":"a","title":"Uno","category":"X"},{"id":"","title":"sin id"},)"
       R"({"id":"b","title":"Dos","category":"X - Y"},{"id":"c","title":"Tres","category":"Z"}]})");
  CHECK(notes::count() == 3 && notes::listState() == notes::READY);
  ui::key(ui::K_DOWN);
  host::sent.clear();
  ui::key(ui::K_OK);
  CHECK(ui::st.notesReading && notes::openIndex() == 1 && sentHas("\"note_id\":\"b\""));
  // Una respuesta de otra nota se ignora
  send(R"({"type":"note_content","note_id":"a","text":"no"})");
  CHECK(notes::contentState() == notes::LOADING);
  std::string longText = "{\"type\":\"note_content\",\"note_id\":\"b\",\"text\":\"";
  for (int i = 0; i < 40; i++) longText += "Párrafo número " + std::to_string(i) + " con algo de texto para leer.\\n\\n";
  longText += "\"}";
  send(longText);
  CHECK(notes::contentState() == notes::READY);
  static Scene sc;
  sc.reset(0); ui::build(sc);
  CHECK(!sc.full() && ui::st.readLines > ui::st.readPage);
  for (int i = 0; i < 500; i++) ui::key(ui::K_DOWN, true);
  sc.reset(0); ui::build(sc);
  CHECK(ui::st.readLine == ui::st.readLines - ui::st.readPage);  // no pasa del final
  host::sent.clear();
  ui::key(ui::K_OK);
  CHECK(sentHas("open_note_request") && sentHas("\"b\"") && notes::openRequested());
  // → pasa a la siguiente y vuelve a empezar arriba; ← desde la primera da la vuelta
  ui::key(ui::K_RIGHT);
  CHECK(notes::openIndex() == 2 && ui::st.readLine == 0);
  ui::key(ui::K_RIGHT);
  ui::key(ui::K_LEFT);
  CHECK(notes::openIndex() == 2);
  ui::key(ui::K_BACK);
  CHECK(!ui::st.notesReading && ui::current() == ui::NOTES);
  // En la lista, las flechas laterales cambian de pantalla en el orden de SCREEN_ORDER
  ui::key(ui::K_LEFT);
  CHECK(ui::current() == ui::RUTINA);
  ui::key(ui::K_RIGHT);
  CHECK(ui::current() == ui::NOTES && !ui::st.notesReading);
  ui::key(ui::K_RIGHT);
  CHECK(ui::current() == ui::POMODORO);
}

// Interruptor del repaso automático (desde la web): se guarda y la nota espera a * en el reloj
static void testReviewToggle() {
  freshSd("review-toggle");
  static HostCanvas canvas;
  ui::begin(&canvas);
  ui::goTo(ui::CLOCK);
  host::sent.clear();
  send(R"({"type":"review_set","enabled":false})");
  CHECK(!ui::reviewAuto() && host::prefs["review_auto"] == 0 && sentHas("review_state"));
  send(R"({"type":"review_note","note_id":"n9","title":"T","category":"C","snippet":"S"})");
  ui::tick();
  CHECK(ui::st.modal == ui::M_NONE && review::pending());
  ui::key(ui::K_BACK);
  CHECK(ui::st.modal == ui::M_REVIEW);
  ui::key(ui::K_BACK);
  ui::begin(&canvas);  // tras reiniciar sigue desactivado
  CHECK(!ui::reviewAuto());
  send(R"({"type":"review_set","enabled":true})");
  send(R"({"type":"review_note","note_id":"n10","title":"T","category":"C","snippet":"S"})");
  ui::tick();
  CHECK(ui::st.modal == ui::M_REVIEW);
  ui::key(ui::K_BACK);
  host::sent.clear();
  send(R"({"type":"get_state"})");
  CHECK(sentHas("review_state"));
}

static void testPartialRedraw() {
  freshSd("redraw");
  setDate(2026, 10, 19, 18, 45);
  static HostCanvas canvas;
  ui::begin(&canvas);
  send(R"({"type":"pomodoro_sync","run":"stopped"})");  // sin una cuenta atrás de otra prueba
  ui::st.toastUntil = 0;  // ni un aviso
  ui::goTo(ui::CLOCK);
  ui::invalidate();
  auto play = [&](int ms) { for (int t = 0; t < ms; t += 16) { host::ms += 16; ui::tick(); } };
  play(3000);
  canvas.pixels = 0;
  host::localTime.tm_min = 46;
  host::ms += 300;
  ui::tick();
  CHECK(canvas.pixels < SCREEN_WIDTH * SCREEN_HEIGHT / 2);  // solo la cifra que rueda
  play(3000);
  canvas.pixels = 0;
  play(2000);
  CHECK(canvas.pixels == 0 && !ui::busy());  // acabada la animación, en reposo no se pinta nada
  // Lo repintado por partes es idéntico a pintarlo todo de una vez, también tras deslizar en los dos sentidos
  auto same = [&]() {
    static HostCanvas whole;
    ui::shown().render(whole, Rect{0, 0, SCREEN_WIDTH, SCREEN_HEIGHT});
    return canvas.scrolled == 0 && !memcmp(whole.fb, canvas.fb, sizeof whole.fb);
  };
  CHECK(same());
  for (const ui::Key k : {ui::K_2, ui::K_DOWN, ui::K_RIGHT, ui::K_OK, ui::K_RIGHT, ui::K_BACK, ui::K_3, ui::K_4, ui::K_5,
                          ui::K_OK, ui::K_BACK, ui::K_1}) {
    ui::key(k);
    play(90);  // a mitad de la animación
    play(1500);
    CHECK(same());
  }
  // Otra tecla con la pantalla a medio entrar: la primera se termina y la segunda también llega
  ui::key(ui::K_2); play(60); CHECK(ui::sliding() && canvas.scrolled != 0);
  ui::key(ui::K_3); play(1500); CHECK(same() && ui::current() == ui::RUTINA);
}

static void testProtocolRobust() {
  freshSd("proto");
  send("no es json");
  send(R"({"type":"desconocido"})");
  send(R"({"type":"calendar_add","date":"ayer","title":"x"})");
  CHECK(!host::sent.empty() && host::sent.back().find("\"error\"") != std::string::npos);
  send(R"({"type":"set_screen","screen":99})");
  CHECK(ui::current() < ui::SCREEN_COUNT);
  // Carátula de tamaño incoherente: se descarta sin romper nada
  uint8_t* bad = (uint8_t*)malloc(10);
  bad[0] = 0; bad[1] = 50; bad[2] = 0; bad[3] = 50;
  protocol::handleBinary(bad, 10);
  uint16_t w, h; uint32_t v;
  CHECK(music::coverPixels(w, h, v) == nullptr);
  // Fondo sin SD: avisa y no falla
  host::sdOk = false;
  uint8_t* bg = (uint8_t*)calloc(1, 4 + 160 * 120 * 2);
  bg[1] = 160; bg[3] = 120;
  protocol::handleBinary(bg, 4 + 160 * 120 * 2);
  CHECK(!look::hasImage());
  host::sdOk = true;
}

static uint8_t* coverFrame(uint16_t side) {
  const size_t len = 4u + (size_t)side * side * 2;
  uint8_t* f = (uint8_t*)calloc(1, len);
  f[0] = (uint8_t)(side >> 8); f[1] = (uint8_t)side; f[2] = (uint8_t)(side >> 8); f[3] = (uint8_t)side;
  return f;
}
static bool hasCover() {
  uint16_t w, h; uint32_t v;
  return music::coverPixels(w, h, v) != nullptr;
}

// La carátula no depende del orden en que lleguen título e imagen
static void testCoverOrder() {
  freshSd("caratula");
  host::ms = 100000;
  // Orden nuevo (panel actual): título y, después, su carátula
  send(R"({"type":"nowplaying","status":"playing","title":"A","artist":"x","has_art":true})");
  protocol::handleBinary(coverFrame(120), 4 + 120 * 120 * 2);
  CHECK(hasCover());
  host::ms += 1000;
  send(R"({"type":"nowplaying","status":"playing","title":"A","artist":"x","has_art":true})");
  CHECK(hasCover());
  // Canción nueva: la carátula de A (ya asentada) se tira
  host::ms += 1000;
  send(R"({"type":"nowplaying","status":"playing","title":"B","artist":"x","has_art":true})");
  CHECK(!hasCover());
  // Orden antiguo: la carátula de C llega ANTES que su título y no se borra
  host::ms += 1000;
  protocol::handleBinary(coverFrame(120), 4 + 120 * 120 * 2);
  host::ms += 50;
  send(R"({"type":"nowplaying","status":"playing","title":"C","artist":"x"})");
  CHECK(hasCover());
  // …pero una que llegó hace rato no pasa por la de la siguiente
  host::ms += 1000;
  protocol::handleBinary(coverFrame(120), 4 + 120 * 120 * 2);
  host::ms += 5000;
  send(R"({"type":"nowplaying","status":"playing","title":"D","artist":"x"})");
  CHECK(!hasCover());
  // El panel dice que esta no tiene imagen: se suelta aunque acabe de llegar
  protocol::handleBinary(coverFrame(120), 4 + 120 * 120 * 2);
  send(R"({"type":"nowplaying","status":"playing","title":"E","artist":"x","has_art":false})");
  CHECK(!hasCover());
  // Parado: no toca la carátula ni rompe nada
  protocol::handleBinary(coverFrame(120), 4 + 120 * 120 * 2);
  send(R"({"type":"nowplaying","status":"stopped"})");
  CHECK(hasCover());
}

// Latido: lo que el panel necesita para saber dónde está la placa y cómo está
static void testHeartbeat() {
  freshSd("latido");
  host::sys = SysInfo{};
  host::sys.wifi = true;
  host::sys.rssi = -61;
  strcpy(host::sys.ip, "192.168.1.34");
  strcpy(host::sys.host, "panel-estudio");
  strcpy(host::sys.mac, "24:0a:c4:12:34:56");
  strcpy(host::sys.fw, "2026.12");
  strcpy(host::sys.resetReason, "encendido");
  host::sys.clients = 3;
  host::sys.sd = true;
  host::sys.freeHeapKB = 150;
  host::sys.minHeapKB = 96;
  host::sys.uptimeSec = 4321;
  host::sent.clear();
  protocol::sendHeartbeat();
  CHECK(host::sent.size() == 1);
  const std::string& j = host::sent.back();
  CHECK(j.find(R"("type":"heartbeat")") != std::string::npos);
  CHECK(j.find(R"("ip":"192.168.1.34")") != std::string::npos);
  CHECK(j.find(R"("mac":"24:0a:c4:12:34:56")") != std::string::npos);
  CHECK(j.find(R"("host":"panel-estudio")") != std::string::npos);
  CHECK(j.find(R"("fw":"2026.12")") != std::string::npos);
  CHECK(j.find(R"("rutina":1)") != std::string::npos);
  CHECK(j.find(R"("uptime":4321)") != std::string::npos);
  CHECK(j.find(R"("heap":153600)") != std::string::npos);
  CHECK(j.find(R"("heap_min":98304)") != std::string::npos);
  CHECK(j.find(R"("rssi":-61)") != std::string::npos);
  CHECK(j.find(R"("clients":3)") != std::string::npos);
  CHECK(j.find(R"("reset":"encendido")") != std::string::npos);
  // Se puede pedir, y el eco de otro cliente no es un error ni se reenvía
  host::sent.clear();
  send(R"({"type":"heartbeat_get"})");
  CHECK(host::sent.size() == 1);
  send(R"({"type":"heartbeat","ip":"1.2.3.4"})");
  CHECK(host::sent.size() == 1);
}

// La lista de notas llega por partes (entera no cabía en memoria): la parte 0 empieza, las demás añaden y solo la
// última la da por buena; una parte fuera de orden se descarta y se vuelve a pedir; la lista entera de antes sigue valiendo
static void testNotesParts() {
  static HostCanvas canvas;
  ui::begin(&canvas);
  ui::goTo(ui::CLOCK);
  ui::key(ui::K_0);
  CHECK(notes::listState() == notes::LOADING);
  send(R"({"type":"notes_list","part":0,"parts":3,"notes":[{"id":"a","title":"Uno","category":"X"},{"id":"b","title":"Dos","category":"X"}]})");
  CHECK(notes::count() == 2 && notes::listState() == notes::LOADING);
  send(R"({"type":"notes_list","part":1,"parts":3,"notes":[{"id":"c","title":"Tres","category":"Y"}]})");
  CHECK(notes::count() == 3 && notes::listState() == notes::LOADING);
  send(R"({"type":"notes_list","part":2,"parts":3,"notes":[{"id":"d","title":"Cuatro","category":"Z"}]})");
  CHECK(notes::count() == 4 && notes::listState() == notes::READY && !strcmp(notes::at(3).id, "d"));
  // Otra vuelta: la parte 0 la empieza de nuevo
  send(R"({"type":"notes_list","part":0,"parts":2,"notes":[{"id":"e","title":"Cinco","category":"X"}]})");
  CHECK(notes::count() == 1);
  // Fuera de orden (falta la 1): se descarta y se vuelve a pedir enseguida
  host::sent.clear();
  send(R"({"type":"notes_list","part":2,"parts":3,"notes":[{"id":"f","title":"Seis","category":"X"}]})");
  CHECK(notes::count() == 1);
  ui::tick();
  CHECK(sentHas("notes_list_request"));
  // Panel antiguo: una lista entera sin «part»
  send(R"({"type":"notes_list","notes":[{"id":"g","title":"Siete","category":"X"},{"id":"h","title":"Ocho","category":"X"}]})");
  CHECK(notes::count() == 2 && notes::listState() == notes::READY);
  // El latido lo anuncia
  host::sent.clear();
  send(R"({"type":"heartbeat_get"})");
  CHECK(sentHas("\"notes_parts\":1"));
}

int main() {
  setenv("HOST_QUIET", "1", 1);
  testText();
  testUtil();
  testStorage();
  testCalendar();
  testRutina();
  testRegistro();
  testPomodoro();
  testPomodoroSync();
  testReview();
  testNotes();
  testNotesParts();
  testReviewToggle();
  testPartialRedraw();
  testProtocolRobust();
  testCoverOrder();
  testHeartbeat();
  printf("%d comprobaciones, %d fallos\n", checks, failures);
  return failures ? 1 : 0;
}
