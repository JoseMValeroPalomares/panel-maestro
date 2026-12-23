#include <ArduinoJson.h>
#include <string.h>

#include "../core/util.h"
#include "../model/calendar.h"
#include "../model/media.h"
#include "../model/notes.h"
#include "../model/pomodoro.h"
#include "../model/registro.h"
#include "../model/rutina.h"
#include "../platform/platform.h"
#include "ui_internal.h"

namespace ui {

State st;

static Canvas* canvas = nullptr;
static Scene scene;
static SceneDiff differ;
static uint32_t lastFrame = 0;
static bool forceFrame = true;
static uint32_t nextFrame = 0;   // ms desde el último en que alguien pidió otro (anim::wait)
static bool musicShown = false;  // en el reloj, si se está viendo la música

// Cambio de pantalla: el propio ILI9341 desplaza la imagen (un comando por fotograma) y solo hay que pintar las columnas
// que van entrando, así que el recorrido entero cuesta lo mismo que un repintado. Acaba dando la vuelta completa, con la
// memoria de la pantalla otra vez en su sitio.
static struct { bool pending, on; int dir, done; uint32_t t0; } slide = {false, false, 1, 0, 0};

void begin(Canvas* c) {
  canvas = c;
  st.bannerDays = prefGet("banner_days", 2);
  if (st.bannerDays < 0 || st.bannerDays > 14) st.bannerDays = 2;
  st.reviewAuto = prefGet("review_auto", 1) != 0;
  differ.invalidate();
  slide.on = slide.pending = false;
  forceFrame = true;
}

static void closeModal();

static void startSlide(int dir) {
  settle();
  slide.pending = true;
  slide.dir = dir;
  st.leaving = M_NONE;  // la ventana que se estuviera cerrando se queda en la pantalla que sale
  forceFrame = true;
  anim::enter(SLIDE_MS - 40);  // lo que se anima al entrar espera a que la pantalla llegue
}

static void slideTo(int upTo) {
  if (upTo > SCREEN_WIDTH) upTo = SCREEN_WIDTH;
  if (upTo <= slide.done) return;
  const int w = upTo - slide.done;
  const int x = slide.dir > 0 ? slide.done : SCREEN_WIDTH - upTo;
  scene.render(*canvas, Rect{(int16_t)x, 0, (int16_t)w, SCREEN_HEIGHT});
  canvas->finish();
  slide.done = upTo;
  canvas->scroll((slide.dir > 0 ? upTo : SCREEN_WIDTH - upTo) % SCREEN_WIDTH);
}

void settle() {
  if (!slide.on) return;
  slideTo(SCREEN_WIDTH);
  slide.on = false;
}

const Scene& shown() { return scene; }
bool sliding() { return slide.on; }

bool busy() { return slide.on || slide.pending || nextFrame < 100; }

void splash() {
  if (!canvas) return;
  anim::enter();
  do {
    anim::frame();
    scene.reset(pal::bg);
    buildSplash(scene);
    Rect dirty[SceneDiff::MAX_RECTS];
    const int n = differ.diff(scene, dirty);
    for (int i = 0; i < n; i++) scene.render(*canvas, dirty[i]);
    canvas->finish();
  } while (anim::wait != anim::IDLE);
  slide.pending = true;  // y el reloj entra empujándola
  slide.dir = 1;
}

Screen current() { return st.screen; }
int bannerDays() { return st.bannerDays; }

void setBannerDays(int d) {
  st.bannerDays = d < 0 ? 0 : d > 14 ? 14 : d;
  prefSet("banner_days", st.bannerDays);
}

bool reviewAuto() { return st.reviewAuto; }

void setReviewAuto(bool on) {
  st.reviewAuto = on;
  prefSet("review_auto", on ? 1 : 0);
  if (!on && st.modal == M_REVIEW) { review::dismiss(); closeModal(); }
  forceFrame = true;
  broadcastReviewState();
}

void broadcastReviewState() {
  JsonDocument doc;
  doc["type"] = "review_state";
  doc["enabled"] = st.reviewAuto;
  char buf[64];
  netBroadcast(buf, serializeJson(doc, buf, sizeof buf));
}

void invalidate() {
  differ.invalidate();
  forceFrame = true;
}

void broadcastScreen() {
  JsonDocument doc;
  doc["type"] = "screen_changed";
  doc["screen"] = (int)st.screen;
  char buf[64];
  netBroadcast(buf, serializeJson(doc, buf, sizeof buf));
}

static void openModal(Modal m) {
  st.modal = m;
  st.modalSince = nowMs();
  forceFrame = true;
}

static void closeModal() {
  st.leaving = st.modal;
  st.leftAt = nowMs();
  st.modal = M_NONE;
  forceFrame = true;
}

static int orderOf(Screen s) {
  int i = 0;
  while (i < ORDER_COUNT && SCREEN_ORDER[i] != s) i++;
  return i;  // el registro, que no está, queda a la derecha de todas
}

// Que el paso elegido se vea entero, con el título de su rutina si es el primero
static void rutinaScroll(int margin = 0) {
  if (!rutina::count()) { st.rutScroll = 0; return; }
  const int i = st.rutSel, y = stepY(i);
  const bool first = stepsGrouped() && (!i || rutina::at(i - 1).group != rutina::at(i).group);
  const int top = y - (first ? GROUP_H : 0) - margin, bottom = y + STEP_H;
  if (top < st.rutScroll) st.rutScroll = top;
  if (bottom > st.rutScroll + STEPS_VIEW) st.rutScroll = bottom - STEPS_VIEW;
  const int most = stepsHeight() - STEPS_VIEW;
  if (st.rutScroll > most) st.rutScroll = most;
  if (st.rutScroll < 0) st.rutScroll = 0;
}

// Que el campo elegido se vea entero, con el título de su sección si es el primero
static void registroScroll() {
  const int n = registro::count();
  if (st.regSel >= n) st.regSel = n ? n - 1 : 0;
  if (!n) { st.regScroll = 0; return; }
  const int i = st.regSel, y = fieldY(i);
  const bool first = !i || registro::at(i - 1).section != registro::at(i).section;
  const int top = y - (first ? GROUP_H : 0), bottom = y + STEP_H, most = fieldsHeight() - STEPS_VIEW;
  if (top < st.regScroll) st.regScroll = top;
  if (bottom > st.regScroll + STEPS_VIEW) st.regScroll = bottom - STEPS_VIEW;
  if (st.regScroll > most) st.regScroll = most;
  if (st.regScroll < 0) st.regScroll = 0;
}

void goTo(Screen s, int dir) {
  if (s >= SCREEN_COUNT) return;
  if (st.modal == M_DAY || st.modal == M_CONFIRM) closeModal();
  if (s == CALENDAR && st.screen != CALENDAR) st.calCursor = todayDays();
  if (s == RUTINA && st.screen != RUTINA) {  // al entrar, el cursor en el paso de ahora
    struct tm t;
    const int cur = localNow(t) ? rutina::current(t.tm_hour * 60 + t.tm_min) : -1;
    st.rutSel = cur < 0 ? 0 : cur;
    st.rutScroll = 0;
    rutinaScroll();
    if (cur > 0) { st.rutScroll = stepY(cur); rutinaScroll(2 * STEP_H); }  // con algo de lo anterior a la vista
  }
  if (s == NOTES && st.screen != NOTES) { st.notesReading = false; notes::requestList(); }  // la lista se refresca al entrar
  if (s == REGISTRO && st.screen != REGISTRO) {
    const bool resumed = registro::dirty();
    registro::open();
    if (!resumed || registro::state() != registro::READY) st.regSel = st.regScroll = 0;
    st.regBack = st.screen;
  }
  if (st.screen == REGISTRO && s != REGISTRO && registro::state() == registro::READY && registro::dirty())
    toast("Sin guardar: el 9 lo retoma");
  if (s != st.screen) startSlide(dir ? dir : orderOf(s) > orderOf(st.screen) ? 1 : -1);
  st.screen = s;
  musicShown = s == CLOCK && music::active();
  forceFrame = true;
  broadcastScreen();
}

void toast(const char* text) {
  copyStr(st.toast, text, sizeof st.toast);
  if (!st.toastUntil) st.toastSince = nowMs();  // si ya había uno, cambia el texto sin volver a entrar
  st.toastUntil = nowMs() + TOAST_MS;
  forceFrame = true;
}

// ── Mando ─────────────────────────────────────────────────────────────
// A la pantalla vecina en el recorrido con las flechas
static void goSideways(Key k) {
  const int dir = k == K_LEFT ? -1 : 1;
  goTo(SCREEN_ORDER[(orderOf(st.screen) + dir + ORDER_COUNT) % ORDER_COUNT], dir);
}

static void notesKey(Key k, bool repeat) {
  const int n = notes::count();
  if (!st.notesReading) {
    if (k == K_UP && st.notesSel > 0) st.notesSel--;
    else if (k == K_DOWN && st.notesSel < n - 1) st.notesSel++;
    else if (k == K_OK && !repeat && n) { notes::open(st.notesSel); st.notesReading = true; st.readLine = 0; }
    else if ((k == K_LEFT || k == K_RIGHT) && !repeat) { goSideways(k); return; }
  } else {
    if (k == K_UP && st.readLine > 0) st.readLine--;
    else if (k == K_DOWN && st.readLine < st.readLines - st.readPage) st.readLine++;
    else if ((k == K_LEFT || k == K_RIGHT) && !repeat && n) {  // nota anterior / siguiente
      st.notesSel = (st.notesSel + (k == K_LEFT ? n - 1 : 1)) % n;
      notes::open(st.notesSel);
      st.readLine = 0;
    } else if (k == K_OK && !repeat) notes::openOnPc();
    else if (k == K_BACK && !repeat) st.notesReading = false;
  }
  if (st.notesSel >= n) st.notesSel = n ? n - 1 : 0;
  if (st.notesSel < st.notesScroll) st.notesScroll = st.notesSel;
  if (st.notesSel >= st.notesScroll + NOTE_ROWS) st.notesScroll = st.notesSel - NOTE_ROWS + 1;
}

static void rutinaKey(Key k) {
  const int n = rutina::count();
  if (k == K_UP && st.rutSel > 0) st.rutSel--;
  else if (k == K_DOWN && st.rutSel < n - 1) st.rutSel++;
  else if (k == K_OK && n && rutina::forToday()) {  // marcar es opcional: solo si apetece
    rutina::toggle(st.rutSel);
    st.doneStep = rutina::at(st.rutSel).done ? st.rutSel : -1;  // ese ✓ se dibuja con su halo
    st.doneAt = nowMs();
    if (st.doneStep >= 0) {
      const int g = rutina::at(st.rutSel).group;
      int done = 0;
      if (rutina::allDone()) toast("Rutina completa");
      else if (stepsGrouped() && rutina::groupSteps(g, &done) == done) {
        char msg[64];
        snprintf(msg, sizeof msg, "%s: hecha", rutina::group(g).title);
        toast(msg);
      }
    }
  }
  if (st.rutSel >= n) st.rutSel = n ? n - 1 : 0;
  rutinaScroll();
}

static constexpr uint32_t FAST_TAP_MS = 350;  // entre dos pulsaciones para que cuenten como seguidas

static void registroKey(Key k, bool repeat) {
  // Seguidas de la misma flecha, manteniéndola o pulsando deprisa: tras las tres primeras, a saltos (las horas, de 30 min)
  static int streak = 0;
  static Key last = K_OK;
  static uint32_t lastAt = 0;
  streak = k == last && (repeat || nowMs() - lastAt < FAST_TAP_MS) ? streak + 1 : 0;
  last = k;
  lastAt = nowMs();
  const bool fast = streak >= 3;
  const int n = registro::count();
  if (k == K_BACK) { if (!repeat) goTo(st.regBack); return; }
  if (!n || registro::state() != registro::READY) return;
  // Del primero se pasa al último (donde está cómo ha ido el día) y al revés, salvo manteniendo la tecla
  if (k == K_UP) st.regSel = st.regSel ? st.regSel - 1 : repeat ? 0 : n - 1;
  else if (k == K_DOWN) st.regSel = st.regSel < n - 1 ? st.regSel + 1 : repeat ? n - 1 : 0;
  else if (k == K_LEFT || k == K_RIGHT) registro::change(st.regSel, k == K_LEFT ? -1 : 1, repeat || fast, fast);
  else if (k == K_OK && !repeat) registro::save();
  registroScroll();
}

static void modalKey(Key k) {
  switch (st.modal) {
    case M_REVIEW:
      if (k == K_OK) { review::openOnPc(); forceFrame = true; }
      else if (k == K_BACK || k == K_HOME) { review::dismiss(); closeModal(); }
      break;
    case M_DAY:
      if (k == K_BACK || k == K_OK || k == K_HOME) closeModal();
      else if (k == K_LEFT || k == K_RIGHT) st.calCursor += k == K_LEFT ? -1 : 1;
      break;
    case M_ALERT:
      closeModal();
      break;
    case M_CONFIRM:
      if (k == K_OK) requestRestart();
      closeModal();
      break;
    default: break;
  }
}

void key(Key k, bool repeat) {
  forceFrame = true;
  st.pressed = k;
  st.pressedAt = nowMs();
  // Los números cambian de pantalla siempre (como antes): 1 reloj, 2 calendario, 3 rutina, 4 pomodoro, 5 ajustes, 0 notas,
  // 9 registro del día
  if (!repeat && ((k >= K_1 && k <= K_5) || k == K_0 || k == K_9)) {
    if (st.modal == M_REVIEW) { review::dismiss(); closeModal(); }
    goTo((Screen)(k == K_0 ? NOTES : k == K_9 ? REGISTRO : k == K_1 ? CLOCK : k == K_2 ? CALENDAR : k == K_3 ? RUTINA : k == K_4 ? POMODORO : SYSTEM));
    return;
  }
  if (!repeat && k >= K_6 && k <= K_8) {
    static const int presets[3][2] = {{25, 5}, {50, 10}, {90, 15}};
    const int* p = presets[k - K_6];
    pomodoro::setMinutes(p[0], p[1]);
    pomodoro::broadcastAction("preset");
    char t[48];
    snprintf(t, sizeof t, "Pomodoro %d + %d min", p[0], p[1]);
    toast(t);
    return;
  }
  if (st.modal != M_NONE) { if (!repeat) modalKey(k); return; }
  if (k == K_HOME && !repeat) { goTo(CLOCK); return; }
  // Las flechas izquierda/derecha cambian de pantalla donde no tienen otro uso
  switch (st.screen) {
    case CLOCK:
      if (k == K_BACK && !repeat && review::pending()) {  // ver ya la nota de repaso que espera
        review::show();
        openModal(M_REVIEW);
      } else if (music::active()) {
        if (k == K_OK && !repeat) music::sendCommand("play_pause");
        else if (k == K_LEFT && !repeat) music::sendCommand("previous");
        else if (k == K_RIGHT && !repeat) music::sendCommand("next");
        else if (k == K_UP) music::sendCommand("volume_up");
        else if (k == K_DOWN) music::sendCommand("volume_down");
      } else if ((k == K_LEFT || k == K_RIGHT) && !repeat) goSideways(k);
      break;
    case CALENDAR:
      if (k == K_LEFT) st.calCursor--;
      else if (k == K_RIGHT) st.calCursor++;
      else if (k == K_UP) st.calCursor -= 7;
      else if (k == K_DOWN) st.calCursor += 7;
      else if (k == K_OK && !repeat) openModal(M_DAY);
      else if (k == K_BACK && !repeat) st.calCursor = todayDays();
      break;
    case RUTINA:
      if ((k == K_LEFT || k == K_RIGHT) && !repeat) goSideways(k);
      else if (!repeat || k == K_UP || k == K_DOWN) rutinaKey(k);
      break;
    case POMODORO: {
      const bool stopped = pomodoro::run() == pomodoro::STOPPED;
      // Cada cosa que se hace aquí se avisa al panel (pomodoro_action), que lleva el contador de verdad
      if (k == K_OK && !repeat) { pomodoro::toggle(); pomodoro::broadcastAction("start_pause"); }
      else if (k == K_BACK && !repeat) { pomodoro::reset(); pomodoro::broadcastAction("reset"); toast("Pomodoro reiniciado"); }
      else if (stopped && (k == K_UP || k == K_DOWN))
        pomodoro::setMinutes(pomodoro::workMin() + (k == K_UP ? 1 : -1), pomodoro::breakMin());
      else if (stopped && (k == K_LEFT || k == K_RIGHT))
        pomodoro::setMinutes(pomodoro::workMin(), pomodoro::breakMin() + (k == K_RIGHT ? 1 : -1));
      else if (!stopped && !repeat && (k == K_LEFT || k == K_RIGHT)) goSideways(k);
      break;
    }
    case SYSTEM:
      if (k == K_UP || k == K_DOWN) setBannerDays(st.bannerDays + (k == K_UP ? 1 : -1));
      else if (k == K_OK && !repeat) openModal(M_CONFIRM);
      else if ((k == K_LEFT || k == K_RIGHT) && !repeat) goSideways(k);
      break;
    case NOTES:
      notesKey(k, repeat);
      break;
    case REGISTRO:
      registroKey(k, repeat);
      break;
    default: break;
  }
}

// ── Composición ───────────────────────────────────────────────────────
static void buildModal(Scene& s, Modal m, float in) {
  s.plain();
  switch (m) {
    case M_REVIEW: buildReview(s, in); break;
    case M_DAY: buildDayModal(s, in); break;
    case M_ALERT: buildAlert(s, in); break;
    case M_CONFIRM: buildConfirm(s, in); break;
    default: break;
  }
  s.plain();
}

void build(Scene& s) {
  anim::frame();
  struct tm now;
  const struct tm* t = localNow(now) ? &now : nullptr;
  const float in = st.modal ? anim::run(st.modalSince, MODAL_IN_MS, anim::SOFT) : 0;
  const float out = st.leaving ? 1 - anim::run(st.leftAt, MODAL_OUT_MS) : 0;
  if (out <= 0) st.leaving = M_NONE;
  if (st.modal != M_REVIEW || anim::now - st.modalSince < MODAL_IN_MS) {  // el repaso, ya dentro, lo tapa todo
    switch (st.screen) {
      case CALENDAR: buildCalendar(s, t); break;
      case RUTINA: buildRutina(s, t); break;
      case POMODORO: buildPomodoro(s, t); break;
      case SYSTEM: buildSystem(s, t); break;
      case NOTES: buildNotes(s, t); break;
      case REGISTRO: buildRegistro(s, t); break;
      default: music::active() ? buildMusic(s, t) : buildClock(s, t); break;
    }
  }
  if (st.leaving) buildModal(s, st.leaving, out);
  if (st.modal) buildModal(s, st.modal, in);
  if (st.toastUntil) buildToast(s);
}

static void autoModals() {
  // Nota de repaso: aparece sola en el reloj (también con música) y desaparece al rato, salvo que
  // se haya desactivado desde la web (sigue esperando: * en el reloj la muestra)
  if (st.modal == M_REVIEW && (!review::showing() || review::expired())) { review::dismiss(); closeModal(); }
  // Notas: si el panel no ha contestado, se vuelve a pedir la lista (cada pocos segundos)
  if (st.screen == NOTES && notes::listState() == notes::LOADING) notes::requestList();
  if (st.screen == REGISTRO) registro::poll();
  registro::Result saved;
  if (registro::takeResult(saved)) {
    char msg[72];
    if (!saved.ok) copyStr(msg, *saved.error ? saved.error : "No se ha podido guardar", sizeof msg);
    else if (saved.alerts) snprintf(msg, sizeof msg, "Día guardado · %d %s", saved.alerts, saved.alerts == 1 ? "alerta" : "alertas");
    else copyStr(msg, "Día guardado", sizeof msg);
    toast(msg);
    if (saved.ok && st.screen == REGISTRO) goTo(st.regBack);
  }
  if (st.reviewAuto && st.modal == M_NONE && st.screen == CLOCK && review::pending()) { review::show(); openModal(M_REVIEW); }
  // Fin de una fase del pomodoro: aviso en cualquier pantalla (si no se está leyendo una nota)
  pomodoro::Phase finished;
  if (st.modal != M_REVIEW && pomodoro::takeFinished(finished)) {
    st.alertPhase = finished;
    openModal(M_ALERT);
  }
  if (st.modal == M_ALERT && nowMs() - st.modalSince > 12000) closeModal();
  if (st.toastUntil && nowMs() >= st.toastUntil) { st.toastUntil = 0; forceFrame = true; }
  // En el reloj, la música entra y se va deslizándose, como una pantalla más
  if (st.screen == CLOCK && music::active() != musicShown) {
    musicShown = !musicShown;
    startSlide(musicShown ? 1 : -1);
  }
}

static constexpr uint32_t REST_MS = 250;    // en reposo se mira si algo ha cambiado cuatro veces por segundo
static constexpr uint32_t MIN_FRAME_MS = 12;

void tick() {
  const uint32_t now = nowMs();
  if (slide.on) {
    const float t = (float)(now - slide.t0) / SLIDE_MS;
    slideTo(t >= 1 ? SCREEN_WIDTH : (int)(SCREEN_WIDTH * anim::curve(anim::OUT, t)));
    if (slide.done < SCREEN_WIDTH) return;
    slide.on = false;
    forceFrame = true;
  }
  autoModals();
  const uint32_t due = forceFrame ? 0 : nextFrame < REST_MS ? nextFrame : REST_MS;
  if (now - lastFrame < (due > MIN_FRAME_MS || forceFrame ? due : MIN_FRAME_MS)) return;
  lastFrame = now;
  forceFrame = false;
  scene.reset(pal::bg);
  build(scene);
  nextFrame = anim::wait;
  Rect dirty[SceneDiff::MAX_RECTS];
  const int n = differ.diff(scene, dirty);
  if (!canvas) { slide.pending = false; return; }
  if (slide.pending) {  // esta escena entra deslizándose: se queda quieta hasta que llegue
    slide.pending = false;
    slide.on = true;
    slide.done = 0;
    slide.t0 = nowMs();
    return;
  }
  for (int i = 0; i < n; i++) scene.render(*canvas, dirty[i]);
  if (n) canvas->finish();
}

}  // namespace ui
