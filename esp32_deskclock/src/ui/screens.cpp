// Lo que se ve en cada pantalla, con el lenguaje de la app (DESIGN.md): azulejo de color con su icono por sección,
// paneles sobre un fondo más oscuro, selección en el acento suave y un único acento azul.
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "../core/util.h"
#include "../gfx/icons.h"
#include "../model/calendar.h"
#include "../model/media.h"
#include "../model/notes.h"
#include "../model/pomodoro.h"
#include "../model/registro.h"
#include "../model/rutina.h"
#include "../platform/platform.h"
#include "ui_internal.h"

namespace ui {

using anim::alpha;
using anim::lerp;

constexpr int CX = SCREEN_WIDTH / 2, CONTENT_W = SCREEN_WIDTH - 2 * MARGIN;
constexpr int R_CARD = 12, R_ROW = 9;

// ─────────────────────────────────────────────
// Piezas comunes
// ─────────────────────────────────────────────
static const Glyph* g0(const Font& f) { return fontGlyph(f, '0'); }
static int digitsH(const Font& f) { return g0(f)->h; }
// y para que la parte alta de las cifras / de las mayúsculas quede en `top`
static int digitsY(const Font& f, int top) { return top - g0(f)->y; }
static int capY(const Font& f, int top) { return top - fontGlyph(f, 'H')->y; }
// y para que las mayúsculas queden centradas en cy
static int midY(const Font& f, int cy) { const Glyph* h = fontGlyph(f, 'H'); return cy - h->h / 2 - h->y; }

// Fondo suave de un color (como los -soft de la app) y texto de ese color que se lee encima
static uint16_t soft(uint16_t c, uint16_t on = pal::panel, uint8_t a = 46) { return blend565(on, c, a); }
static uint16_t inkOf(uint16_t c) { return blend565(pal::text, c, 170); }

static void icon(Scene& s, int cx, int cy, const Font& f, uint16_t color, const char* name) {
  s.text(cx - f.ascent / 2, cy - f.ascent / 2, f, color, name);
}

// Azulejo de sección, la firma de la app: icono oscuro sobre el color
static void tile(Scene& s, int cx, int cy, int size, uint16_t color, const char* name) {
  const Font& f = size >= 34 ? FONT_ICON_L : size >= 22 ? FONT_ICON : FONT_ICON_S;
  s.rect(cx - size / 2, cy - size / 2, size, size, size * 7 / 26, color);
  icon(s, cx, cy, f, pal::tileFg, name);
}

static void card(Scene& s, int x, int y, int w, int h, uint16_t bg = pal::panel) { s.rect(x, y, w, h, R_CARD, bg); }

static void fmtClock(char* out, const struct tm* t) {
  if (t) snprintf(out, 6, "%02d:%02d", t->tm_hour, t->tm_min);
  else strcpy(out, "--:--");
}

static void fmtMinSec(char* out, uint32_t s) { snprintf(out, 12, "%lu:%02lu", (unsigned long)(s / 60), (unsigned long)(s % 60)); }

static void commas(char* s) { for (; *s; s++) if (*s == '.') *s = ','; }  // coma decimal

static uint32_t hashOf(const char* s) {
  uint32_t h = 2166136261u;
  for (; *s; s++) h = (h ^ (uint8_t)*s) * 16777619u;
  return h;
}

// Estado del sistema, como mucho una vez por segundo (preguntarlo cuesta más que dibujarlo)
static const SysInfo& info() {
  static SysInfo si;
  static uint32_t at = 0;
  if (!at || anim::now - at >= 1000) { sysInfo(si); at = anim::now ? anim::now : 1; }
  return si;
}

// Chispas de algo hecho (la app: Fx.chispas / Fx.confeti). Salen de (cx, cy) y caen; t de 0 a 1
static void sparks(Scene& s, int cx, int cy, int n, float reach, float fall, float t, int size) {
  static const uint16_t C[] = {pal::blue, pal::green, pal::peach, pal::pink, pal::yellow, pal::teal, pal::mauve};
  if (t >= 1) return;
  s.fade(alpha(t < 0.55f ? 1 : (1 - t) / 0.45f));
  const float go = 1 - (1 - t) * (1 - t) * (1 - t);
  for (int i = 0; i < n; i++) {
    const uint32_t r = (uint32_t)(i + 1) * 2654435761u;
    const float a = (i + ((r >> 8) & 255) / 300.f) * 2 * (float)M_PI / n, d = reach * (0.55f + ((r >> 16) & 255) / 570.f);
    const int x = cx + (int)(sinf(a) * d * go), y = cy - (int)(cosf(a) * d * go * 0.8f) + (int)(fall * t * t);
    const int w = size + (int)((r >> 24) & 1), h = i % 3 ? w : w + 3;
    s.rect(x - w / 2, y - h / 2, w, h, i % 3 ? w / 2 : 1, C[i % 7]);
  }
  s.fade(255);
}

// ── Cifras que ruedan ────────────────────────
// Al cambiar, cada cifra distinta sube y la nueva entra desde abajo (Mov.roll), empezando por la derecha
struct Roll {
  char cur[8] = "", old[8] = "";
  uint32_t t0 = 0;
  uint16_t epoch = 0xFFFF;
};

static void rollText(Scene& s, Roll& r, int cx, int top, const Font& f, uint16_t color, const char* text, int ms) {
  if (r.epoch != anim::epoch || strlen(r.cur) != strlen(text)) {
    copyStr(r.cur, text, sizeof r.cur);
    copyStr(r.old, text, sizeof r.old);
    r.epoch = anim::epoch;
  } else if (strcmp(r.cur, text)) {
    copyStr(r.old, r.cur, sizeof r.old);
    copyStr(r.cur, text, sizeof r.cur);
    r.t0 = anim::now;
  }
  const int y = digitsY(f, top), h = digitsH(f), n = (int)strlen(r.cur);
  const int x0 = cx - textWidth(f, r.cur) / 2;
  int pen = x0 << 4;
  for (int i = 0; i < n; i++) {
    const char a[2] = {r.old[i], 0}, b[2] = {r.cur[i], 0};
    const int x = (pen + 8) >> 4;
    pen += fontGlyph(f, (uint8_t)b[0])->adv;
    const float t = a[0] == b[0] ? 1 : anim::run(r.t0 + (n - 1 - i) * 45, ms, anim::SOFT);
    if (t == 1) { s.text(x, y, f, color, b); continue; }
    s.clip(x - 4, top - 6, ((pen + 8) >> 4) - x + 8, h + 12);
    const float shown = t > 1 ? 1 : t;
    s.fade(alpha(1 - shown * 1.4f));
    s.text(x, y - (int)(h * 0.7f * t), f, color, a);
    s.fade(alpha(shown * 1.4f));
    s.text(x, y + (int)(h * 0.7f * (1 - t)), f, color, b);
    s.fade(255);
    s.unclip();
  }
}

// ── Teclas del mando ─────────────────────────
// Cada una dibujada como una tecla, seguida de lo que hace; se enciende un momento al pulsarla. Las flechas se dibujan.
static const char KEY_LR[] = "\x01", KEY_UD[] = "\x02", KEY_ARROWS[] = "\x03";

static void chevron(Scene& s, float cx, float cy, int dir, uint16_t c) {  // 0 izq, 1 der, 2 arriba, 3 abajo
  const float a = 3.2f, w = 1.7f;
  if (dir < 2) {
    const float k = dir == 0 ? 1 : -1;
    s.line(cx + k * a * 0.6f, cy - a, cx - k * a * 0.6f, cy, w, c);
    s.line(cx - k * a * 0.6f, cy, cx + k * a * 0.6f, cy + a, w, c);
  } else {
    const float k = dir == 2 ? 1 : -1;
    s.line(cx - a, cy + k * a * 0.6f, cx, cy - k * a * 0.6f, w, c);
    s.line(cx, cy - k * a * 0.6f, cx + a, cy + k * a * 0.6f, w, c);
  }
}

static bool keyMatches(const char* k) {
  const int p = st.pressed;
  switch (k[0]) {
    case 1: return p == K_LEFT || p == K_RIGHT;
    case 2: return p == K_UP || p == K_DOWN;
    case 3: return p >= K_UP && p <= K_RIGHT;
    case '*': return p == K_BACK;
    default: return p == K_OK;
  }
}

static int keyCapWidth(const char* k) {
  if (k[0] == 1 || k[0] == 2) return 30;
  if (k[0] == 3) return 50;
  return textWidth(FONT_SMALL, k) + 12;
}
static int keyWidth(const char* k, const char* label) { return keyCapWidth(k) + 5 + textWidth(FONT_SMALL, label); }

static int drawKey(Scene& s, int x, int y, const char* k, const char* label) {
  const int kw = keyCapWidth(k), cy = y + 9;
  const float lit = st.pressed >= 0 && keyMatches(k) ? 1 - anim::run(st.pressedAt, 320) : 0;
  s.rect(x, y, kw, 18, 5, lit > 0 ? blend565(pal::fill, pal::blue, alpha(lit)) : pal::fill);
  const uint16_t c = lit > 0.5f ? pal::sunken : pal::text;
  if (k[0] <= 3) {
    const int first = k[0] == 2 ? 2 : 0, n = k[0] == 3 ? 4 : 2;
    for (int i = 0; i < n; i++) chevron(s, x + 10 + i * 10, cy, first + i, c);
  } else {
    s.text(x + kw / 2, midY(FONT_SMALL, cy), FONT_SMALL, c, k, ALIGN_CENTER);
  }
  return kw + 5 + s.text(x + kw + 5, midY(FONT_SMALL, cy), FONT_SMALL, pal::text3, label);
}

// Fila de teclas centrada: pares tecla/acción terminados en nullptr
static void hints(Scene& s, int y, const char* const* pairs) {
  int total = 0, n = 0;
  for (; pairs[n * 2]; n++) total += keyWidth(pairs[n * 2], pairs[n * 2 + 1]) + (n ? 13 : 0);
  int x = CX - total / 2;
  for (int i = 0; i < n; i++) x += drawKey(s, x, y, pairs[i * 2], pairs[i * 2 + 1]) + 13;
}

// ── Cabecera y posición en el recorrido ──────
static void pageDots(Scene& s) {
  const int y = 235, gap = 9;
  if (st.screen == REGISTRO) return;  // no está en el recorrido
  int x = CX - ((ORDER_COUNT - 1) * gap + 13) / 2;
  for (int i = 0; i < ORDER_COUNT; i++) {
    const bool here = SCREEN_ORDER[i] == st.screen;
    s.rect(x, y, here ? 13 : 4, 3, 1, here ? look::accent() : pal::fill);
    x += here ? gap + 9 : gap;
  }
}

static void header(Scene& s, uint16_t color, const char* iconName, const char* title, const struct tm* t) {
  tile(s, MARGIN + 12, 20, 24, color, iconName);
  char clock[8];
  fmtClock(clock, t);
  const int w = s.text(SCREEN_WIDTH - MARGIN, midY(FONT_LABEL, 20), FONT_LABEL, pal::text2, clock, ALIGN_RIGHT);
  s.textFit(MARGIN + 33, midY(FONT_HEAD, 20), CONTENT_W - 33 - w - 10, FONT_HEAD, pal::text, title);
  pageDots(s);
}

// ── Lista con selección que se desliza ───────
struct List {
  anim::Tween scroll, sel;
};

static void scrollbar(Scene& s, int y, int h, float pos, int page, int total, uint16_t c = pal::overlay0) {
  if (total <= page) return;
  const int track = h - 12, thumb = track * page / total > 14 ? track * page / total : 14;
  s.rect(SCREEN_WIDTH - 8, y + 6 + (int)((track - thumb) * pos / (total - page) + 0.5f), 3, thumb, 1, c);
}

// drawRow(i, y): dibuja la fila i con su borde superior en y
template <typename F>
static void listView(Scene& s, List& l, int y, int rowH, int rows, int n, int selected, int first, F drawRow) {
  const int shown = n < rows ? n : rows, h = shown * rowH;
  l.scroll.to(first * rowH, 320, anim::SOFT);
  l.sel.to(selected * rowH, 280, anim::SOFT);
  const int off = (int)(l.scroll.get() + 0.5f), top = y - off;
  card(s, MARGIN, y, CONTENT_W, h);
  s.clip(MARGIN, y, CONTENT_W, h);
  const int sy = top + (int)(l.sel.get() + 0.5f);
  for (int i = off / rowH; i <= n - 1 && top + i * rowH < y + h; i++) {
    if (i < 0) continue;
    const int ry = top + i * rowH;
    // El separador se quita junto a la selección, como en las listas de la app
    if (i && ry > y && (ry < sy - 2 || ry > sy + rowH + 2)) s.rect(MARGIN + 12, ry, CONTENT_W - 24, 1, 0, pal::line);
  }
  s.rect(MARGIN + 3, sy + 2, CONTENT_W - 6, rowH - 4, R_ROW, soft(look::accent(), pal::panel, 60));
  for (int i = off / rowH; i <= n - 1 && top + i * rowH < y + h; i++)
    if (i >= 0) drawRow(i, top + i * rowH);
  s.unclip();
  scrollbar(s, y, h, (float)off / rowH, rows, n);
}

// Estado vacío o de espera: icono en círculo, título y una frase (emptyState de la app)
static void emptyState(Scene& s, uint16_t color, const char* iconName, const char* title, const char* text) {
  const float t = anim::entry(0, 420, anim::BOUNCE);
  const int r = lerp(20, 28, t);
  s.circle(CX, 86, r, soft(color, pal::bg, 40));
  icon(s, CX, 86, FONT_ICON_XL, color, iconName);
  s.text(CX, capY(FONT_HEAD, 128), FONT_HEAD, pal::text, title, ALIGN_CENTER);
  s.paragraph(MARGIN + 14, capY(FONT_BODY, 153), CONTENT_W - 28, FONT_BODY, pal::text3, text, 2, 1, ALIGN_CENTER);
}

// ─────────────────────────────────────────────
// Arranque: la marca del panel (tres azulejos y un nodo)
// ─────────────────────────────────────────────
void buildSplash(Scene& s) {
  static const uint16_t C[] = {pal::lavender, pal::peach, pal::teal, pal::yellow};
  for (int i = 0; i < 4; i++) {
    const float t = anim::entry(i * 80, 460, anim::BOUNCE);
    const int size = lerp(0, 34, t), cx = CX - 20 + (i & 1) * 40, cy = 88 + (i >> 1) * 40;
    s.fade(alpha(t * 2));
    s.rect(cx - size / 2, cy - size / 2, size, size, i == 3 ? size / 2 : size / 4, C[i]);
  }
  const float t = anim::entry(260, 320);
  s.fade(alpha(t));
  s.text(CX, capY(FONT_TITLE, 168) + lerp(8, 0, t), FONT_TITLE, pal::text, "Panel", ALIGN_CENTER);
  s.plain();
}

// ─────────────────────────────────────────────
// Reloj
// ─────────────────────────────────────────────
static const char* eventIcon(const char* type) {
  return !strcmp(type, "examen") ? ICON_GRADUATION_CAP : !strcmp(type, "entrega") ? ICON_CLIPBOARD_CHECK : ICON_CALENDAR_DAYS;
}

// Temperatura y humedad a la derecha; sin WiFi, un aviso. Devuelve lo que ocupa
static int envInfo(Scene& s, int cy, uint16_t color) {
  const SysInfo& si = info();
  int x = SCREEN_WIDTH - MARGIN;
  if (!isnan(si.tempC)) {
    char b[24];
    if (isnan(si.humidity)) snprintf(b, sizeof b, "%.1f°", si.tempC);
    else snprintf(b, sizeof b, "%.1f°  %.0f %%", si.tempC, si.humidity);
    commas(b);
    x -= s.text(x, midY(FONT_LABEL, cy), FONT_LABEL, color, b, ALIGN_RIGHT);
    icon(s, x - 9, cy, FONT_ICON_S, color, ICON_THERMOMETER);
    x -= 18;
  }
  if (!si.wifi) { icon(s, x - 9, cy, FONT_ICON_S, pal::red, ICON_WIFI_OFF); x -= 20; }
  return SCREEN_WIDTH - MARGIN - x;
}

// «ahora», «en 25 min», «hoy, 17:00», «mañana, 9:00», «en 3 días · 21 oct»
static void whenText(const calendar::Event& e, int delta, int nowMin, char* out, size_t size) {
  char rel[24], hour[8] = "";
  relativeDayEs(delta, rel, sizeof rel);
  if (e.start != calendar::NO_TIME) formatHhmm(e.start, hour);
  if (delta == 0 && *hour) {
    const int left = e.start - nowMin;
    if (left <= 0) snprintf(out, size, "ahora");
    else if (left < 60) snprintf(out, size, "en %d min", left);
    else snprintf(out, size, "hoy, %s", hour);
  } else if (delta <= 1) {
    snprintf(out, size, *hour ? "%s, %s" : "%s", rel, hour);
  } else {
    int y, m, d;
    civilFromDays(e.day, y, m, d);
    snprintf(out, size, *hour ? "%s · %d %.3s, %s" : "%s · %d %.3s", rel, d, MONTHS_ES[m - 1], hour);
  }
}

static void nextEventCard(Scene& s, int y, int h, const struct tm* t) {
  const int32_t today = todayDays();
  const int nowMin = t ? t->tm_hour * 60 + t->tm_min : 0;
  const int i = today ? calendar::firstFrom(today, nowMin) : -1;
  if (i < 0) {
    card(s, MARGIN, y, CONTENT_W, h);
    tile(s, MARGIN + 31, y + h / 2, 34, pal::fill, ICON_CALENDAR_DAYS);
    s.text(MARGIN + 60, midY(FONT_BODY, y + h / 2), FONT_BODY, pal::text3,
           calendar::count() ? "Sin eventos próximos" : "Calendario vacío");
    return;
  }
  const calendar::Event& e = calendar::at(i);
  const int delta = e.day - today;
  const uint16_t c = calendar::colorFor(e.type);
  const bool soon = delta <= st.bannerDays;
  card(s, MARGIN, y, CONTENT_W, h, soon ? soft(c, pal::panel, 26) : pal::panel);
  tile(s, MARGIN + 31, y + h / 2, 34, c, eventIcon(e.type));
  const int tx = MARGIN + 60, tw = CONTENT_W - 60 - 12;
  s.textFit(tx, midY(FONT_LABEL, y + h / 2 - 10), tw, FONT_LABEL, pal::text, e.title);
  char when[48], line[80];
  whenText(e, delta, nowMin, when, sizeof when);
  snprintf(line, sizeof line, "%c%s · %s", e.type[0] - 32, e.type + 1, when);
  s.textFit(tx, midY(FONT_SMALL, y + h / 2 + 11), tw, FONT_SMALL, soon ? inkOf(c) : pal::text3, line);
}

// Pastilla centrada bajo la hora
static void chip(Scene& s, int cy, uint16_t c, const char* iconName, const char* text) {
  char shown[80];
  ellipsize(FONT_SMALL, text, CONTENT_W - 50, shown, sizeof shown);
  const int w = textWidth(FONT_SMALL, shown) + 40, x = CX - w / 2;
  s.rect(x, cy - 12, w, 24, 12, soft(c, pal::bg, 44));
  icon(s, x + 16, cy, FONT_ICON_S, c, iconName);
  s.text(x + 28, midY(FONT_SMALL, cy), FONT_SMALL, inkOf(c), shown);
}

static uint16_t phaseColor() { return pomodoro::phase() == pomodoro::WORK ? pal::peach : pal::teal; }

// En marcha, el pomodoro; si no, qué toca de la rutina (ahora o lo siguiente): una guía, sin pendientes
static void clockChip(Scene& s, int cy, const struct tm* t) {
  char line[80];
  if (pomodoro::run() != pomodoro::STOPPED) {
    const bool work = pomodoro::phase() == pomodoro::WORK, paused = pomodoro::run() == pomodoro::PAUSED;
    char left[16];
    fmtMinSec(left, pomodoro::remainingSec());
    if (!paused) anim::again(pomodoro::msToNextSecond());
    snprintf(line, sizeof line, "%s  %s", paused ? "En pausa" : work ? "Trabajo" : "Descanso", left);
    chip(s, cy, phaseColor(), paused ? ICON_PAUSE : work ? ICON_TIMER : ICON_COFFEE, line);
    return;
  }
  if (!t || !rutina::forToday()) return;
  const int now = t->tm_hour * 60 + t->tm_min;
  int i = rutina::current(now);
  if (i >= 0) snprintf(line, sizeof line, "Ahora · %s", rutina::at(i).title);
  else if ((i = rutina::next(now)) >= 0) {
    char h[8];
    formatHhmm(rutina::startOf(i), h);
    snprintf(line, sizeof line, "%s · %s", h, rutina::at(i).title);
  } else return;
  chip(s, cy, look::accent(), ICON_REPEAT, line);
}

void buildClock(Scene& s, const struct tm* t) {
  if (look::hasImage()) s.setBase(look::baseRow, nullptr, look::version());
  else s.reset(look::color());
  char buf[64];
  const int env = envInfo(s, 20, pal::text3);
  if (!t) snprintf(buf, sizeof buf, "Buscando la hora…");
  else snprintf(buf, sizeof buf, "%s, %d de %s", WEEKDAYS_ES[(t->tm_wday + 6) % 7], t->tm_mday, MONTHS_ES[t->tm_mon]);
  capitalizeEs(buf);
  s.textFit(MARGIN, midY(FONT_LABEL, 20), CONTENT_W - env - 6, FONT_LABEL, pal::text2, buf);
  static Roll roll;
  fmtClock(buf, t);
  rollText(s, roll, CX, 42, FONT_CLOCK, t ? pal::white : pal::overlay0, buf, 520);
  clockChip(s, 136, t);
  nextEventCard(s, 161, 62, t);
  pageDots(s);
}

// ─────────────────────────────────────────────
// Música (pantalla del reloj mientras suena algo)
// ─────────────────────────────────────────────
// Tres barras que bailan mientras suena y se posan en pausa
static void equalizer(Scene& s, int x, int cy, uint16_t c) {
  static anim::Tween level;
  level.to(music::playing() ? 1 : 0, 260, anim::OUT);
  const float on = level.get();
  if (on > 0) anim::again(50);  // a 20 por segundo basta, y son 14×12 píxeles
  const float t = (anim::now % 60000) / 1000.f;
  for (int i = 0; i < 3; i++) {
    const float v = 0.5f + 0.5f * sinf(t * (5.1f + i * 1.7f) + i * 2.1f) * cosf(t * (2.3f + i * 0.9f));
    const int h = 3 + (int)(9 * v * on + 0.5f);
    s.rect(x + i * 5, cy + 6 - h, 3, h, 1, c);
  }
}

void buildMusic(Scene& s, const struct tm* t) {
  // El color de la carátula tiñe la pantalla; al cambiar de canción pasa de uno a otro
  static uint16_t from = pal::blue, to = pal::blue;
  static uint32_t tintAt = 0, titleHash = 0, titleAt = 0, coverVer = 0, coverAt = 0;
  static uint16_t epoch = 0xFFFF;
  const bool fresh = epoch != anim::epoch;
  epoch = anim::epoch;
  const uint16_t target = look::accent();
  if (fresh) from = to = target;
  else if (target != to) { from = blend565(from, to, alpha(anim::run(tintAt, 420))); to = target; tintAt = anim::now; }
  const uint16_t acc = from == to ? to : blend565(from, to, alpha(anim::run(tintAt, 420)));
  if (acc == to) from = to;
  s.reset(0);
  s.setBaseGradient(blend565(pal::sunken, acc, 66), blend565(pal::sunken, acc, 14));

  char buf[64];
  fmtClock(buf, t);
  s.text(MARGIN, midY(FONT_LABEL, 20), FONT_LABEL, pal::text, buf);
  envInfo(s, 20, pal::text2);

  // Carátula: aparece sobre un disco con el acento
  const int cy = 38, size = 120;
  uint16_t w = 0, h = 0;
  uint32_t ver = 0;
  const uint8_t* px = music::coverPixels(w, h, ver);
  if (ver != coverVer) { coverVer = ver; coverAt = fresh ? 0 : anim::now; }
  const float shown = px ? anim::run(coverAt, 380) : 0;
  if (shown < 1) {
    s.rect(MARGIN, cy, size, size, 12, blend565(pal::sunken, acc, 70));
    icon(s, MARGIN + size / 2, cy + size / 2, FONT_ICON_XL, blend565(pal::sunken, acc, 200), ICON_MUSIC);
  }
  if (px) {
    const int scale = w <= 64 ? 2 : 1;
    s.fade(alpha(shown));
    s.image(MARGIN + (size - w * scale) / 2, cy + (size - h * scale) / 2, px, w, h, scale, 12, ver);
    s.fade(255);
  }

  // Título y artista: los de una canción nueva entran por la derecha
  const uint32_t th = hashOf(music::title());
  if (th != titleHash) { titleHash = th; titleAt = fresh ? 0 : anim::now; }
  const float in = anim::run(titleAt, 360);
  const int tx = MARGIN + size + 14, tw = SCREEN_WIDTH - MARGIN - tx;
  equalizer(s, tx, cy + 9, acc);
  s.text(tx + 21, midY(FONT_SMALL, cy + 9), FONT_SMALL, inkOf(acc), music::playing() ? "Sonando" : "En pausa");
  s.shift(lerp(22, 0, in), 0);
  s.fade(alpha(in));
  const int used = s.paragraph(tx, capY(FONT_HEAD, cy + 27), tw, FONT_HEAD, pal::white,
                               *music::title() ? music::title() : "Sin título", 3, -1);
  s.paragraph(tx, capY(FONT_BODY, cy + 27 + used + 5), tw, FONT_BODY, pal::text2, music::artist(), used > 50 ? 1 : 2);
  s.plain();

  // Progreso
  const int py = 172;
  const uint32_t dur = music::durationSec(), pos = music::positionSec();
  static anim::Tween bar;
  bar.to(dur ? (float)CONTENT_W * pos / dur : 0, 300, anim::OUT);
  const int filled = (int)(bar.get() + 0.5f);
  s.rect(MARGIN, py, CONTENT_W, 5, 2, blend565(pal::sunken, acc, 74));
  if (filled > 0) s.rect(MARGIN, py, filled < 5 ? 5 : filled, 5, 2, acc);
  char a[12], b[12];
  fmtMinSec(a, pos);
  fmtMinSec(b, dur);
  s.text(MARGIN, midY(FONT_SMALL, py + 18), FONT_SMALL, pal::text2, a);
  if (dur) s.text(SCREEN_WIDTH - MARGIN, midY(FONT_SMALL, py + 18), FONT_SMALL, pal::text2, b, ALIGN_RIGHT);
  if (pomodoro::run() != pomodoro::STOPPED) {  // el pomodoro, sin tener que salir de la música
    char left[16];
    fmtMinSec(left, pomodoro::remainingSec());
    if (pomodoro::run() == pomodoro::RUNNING) anim::again(pomodoro::msToNextSecond());
    const int lw = textWidth(FONT_SMALL, left);
    icon(s, CX - lw / 2 - 5, py + 18, FONT_ICON_S, phaseColor(), ICON_TIMER);
    s.text(CX - lw / 2 + 6, midY(FONT_SMALL, py + 18), FONT_SMALL, phaseColor(), left);
  }
  const char* const HP[] = {KEY_LR, "Canción", "OK", music::playing() ? "Pausa" : "Seguir", KEY_UD, "Volumen", nullptr};
  hints(s, HINT_Y, HP);
}

// ─────────────────────────────────────────────
// Repaso de una nota (hoja que ocupa toda la pantalla mientras dura)
// ─────────────────────────────────────────────
static void openingOnPc(Scene& s) {
  const char* msg = "Abriendo la nota en el PC…";
  const int w = textWidth(FONT_SMALL, msg) + 40, x = CX - w / 2;
  s.rect(x, HINT_Y - 2, w, 22, 11, soft(pal::green, pal::bg, 50));
  icon(s, x + 16, HINT_Y + 9, FONT_ICON_S, pal::green, ICON_EXTERNAL_LINK);
  s.text(x + 28, midY(FONT_SMALL, HINT_Y + 9), FONT_SMALL, pal::green, msg);
}

void buildReview(Scene& s, float in) {
  if (in == 1) s.reset(pal::bg);
  s.shift(0, lerp(46, 0, in));
  s.fade(alpha(in * 1.3f));
  s.rect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT + 60, in == 1 ? 0 : 18, pal::bg);
  tile(s, MARGIN + 12, 20, 24, pal::tileRepaso, ICON_BRAIN);
  const int w = s.text(MARGIN + 33, midY(FONT_HEAD, 20), FONT_HEAD, pal::text, "Repaso");
  s.textFit(SCREEN_WIDTH - MARGIN, midY(FONT_SMALL, 20), CONTENT_W - 33 - w - 14, FONT_SMALL, pal::text3, review::category(),
            ALIGN_RIGHT);
  const int th = s.paragraph(MARGIN, capY(FONT_TITLE, 46), CONTENT_W, FONT_TITLE, pal::white, review::title(), 2, -2);
  const int top = 46 + th + 6, lh = FONT_BODY.lineHeight() + 1, lines = (196 - top) / lh;
  s.paragraph(MARGIN, capY(FONT_BODY, top), CONTENT_W, FONT_BODY, pal::text2, review::snippet(), lines > 1 ? lines : 1, 1);
  // Tiempo que queda en pantalla
  s.rect(MARGIN, 201, CONTENT_W, 3, 1, pal::panel);
  const int left = (int)(CONTENT_W * review::remaining());
  if (left > 2) s.rect(MARGIN, 201, left, 3, 1, pal::tileRepaso);
  if (st.modal == M_REVIEW) anim::again(review::SHOW_MS / CONTENT_W);  // un píxel cada vez
  if (review::openRequested()) { openingOnPc(s); return; }
  static const char* const H[] = {"OK", "Abrir en el PC", "*", "Cerrar", nullptr};
  hints(s, HINT_Y, H);
}

// ─────────────────────────────────────────────
// Calendario
// ─────────────────────────────────────────────
void buildCalendar(Scene& s, const struct tm* t) {
  s.reset(pal::bg);
  if (!st.calCursor) st.calCursor = todayDays();
  int y, m, d;
  civilFromDays(st.calCursor ? st.calCursor : daysFromCivil(2026, 1, 1), y, m, d);
  char title[32];
  snprintf(title, sizeof title, "%s %d", MONTHS_ES[m - 1], y);
  capitalizeEs(title);
  header(s, pal::tileCalendario, ICON_CALENDAR, title, t);

  // Al cambiar de mes, el nuevo entra desde el lado por el que se avanza
  static int shownMonth = 0, from = 1;
  static uint32_t monthAt = 0;
  static uint16_t epoch = 0xFFFF;
  static anim::Tween px, py;
  const int month = y * 12 + m;
  if (epoch != anim::epoch) { epoch = anim::epoch; monthAt = 0; }
  else if (month != shownMonth) { from = month > shownMonth ? 1 : -1; monthAt = anim::now; }
  const bool jumped = month != shownMonth;
  shownMonth = month;

  const int cellW = 41, cellH = 25, gx = (SCREEN_WIDTH - 7 * cellW) / 2, gy = 64;
  for (int c = 0; c < 7; c++)
    s.text(gx + c * cellW + cellW / 2, midY(FONT_SMALL, 46), FONT_SMALL, pal::overlay1, WEEKDAYS_SHORT_ES[c], ALIGN_CENTER);
  const int first = weekdayMon0(y, m, 1), days = daysInMonth(y, m);
  const int32_t day1 = daysFromCivil(y, m, 1), today = todayDays();
  const uint16_t acc = look::accent();
  const float in = monthAt ? anim::run(monthAt, 300) : 1;
  s.clip(0, gy - 13, SCREEN_WIDTH, 6 * cellH + 2);
  s.shift(lerp(from * 60, 0, in), 0);
  s.fade(alpha(in));

  const int curSlot = first + d - 1;
  const int curX = gx + curSlot % 7 * cellW + cellW / 2, curY = gy + curSlot / 7 * cellH;
  if (jumped) { px.snap(curX); py.snap(curY); }
  px.to(curX, 260, anim::SOFT);
  py.to(curY, 260, anim::SOFT);
  if (today >= day1 && today < day1 + days) {
    const int slot = first + today - day1;
    s.rect(gx + slot % 7 * cellW + cellW / 2 - 15, gy + slot / 7 * cellH - 10, 30, 20, 10, acc);
  }
  // El cursor viaja de un día a otro
  const int bx = (int)(px.get() + 0.5f), by = (int)(py.get() + 0.5f);
  if (st.calCursor == today) s.stroke(bx - 17, by - 12, 34, 24, 12, pal::text, 2);
  else s.rect(bx - 16, by - 11, 32, 22, 11, soft(acc, pal::bg, 84));
  for (int dd = 1; dd <= days; dd++) {
    const int slot = first + dd - 1, col = slot % 7;
    const int cx = gx + col * cellW + cellW / 2, cy = gy + slot / 7 * cellH;
    const int32_t day = day1 + dd - 1;
    char num[8];
    snprintf(num, sizeof num, "%d", dd);
    s.text(cx, midY(FONT_LABEL, cy), FONT_LABEL, day == today ? pal::tileFg : col >= 5 ? pal::text3 : pal::text, num, ALIGN_CENTER);
    int idx[3];
    const int ne = calendar::eventsOn(day, idx, 3);
    for (int k = 0; k < ne; k++)
      s.rect(cx - (ne - 1) * 3 + k * 6 - 2, cy + 9, 4, 4, 2,
             day == today ? pal::tileFg : calendar::colorFor(calendar::at(idx[k]).type));
  }
  s.plain();

  // Abajo: lo que hay el día seleccionado, o cómo moverse
  int idx[4];
  const int ne = calendar::eventsOn(st.calCursor, idx, 4);
  if (!ne) {
    static const char* const H[] = {KEY_ARROWS, "Moverse", "OK", "Ver día", "*", "Hoy", nullptr};
    hints(s, HINT_Y, H);
    return;
  }
  const calendar::Event& e = calendar::at(idx[0]);
  char line[96];
  if (ne > 1) snprintf(line, sizeof line, "%s  +%d", e.title, ne - 1);
  else copyStr(line, e.title, sizeof line);
  const int kx = SCREEN_WIDTH - MARGIN - keyWidth("OK", "Ver día");
  tile(s, MARGIN + 9, HINT_Y + 9, 18, calendar::colorFor(e.type), eventIcon(e.type));
  s.textFit(MARGIN + 25, midY(FONT_SMALL, HINT_Y + 9), kx - 12 - (MARGIN + 25), FONT_SMALL, pal::text, line);
  drawKey(s, kx, HINT_Y, "OK", "Ver día");
}

// Velo y panel de una ventana: el velo aparece y el panel sube los últimos píxeles
static void modalPanel(Scene& s, float in, int x, int y, int w, int h) {
  s.fade(alpha(in * 1.5f));
  s.rect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT, 0, pal::sunken, 184);
  s.shift(0, lerp(26, 0, in));
  s.rect(x, y, w, h, 18, pal::line);
  s.rect(x + 1, y + 1, w - 2, h - 2, 17, pal::panel);
}

void buildDayModal(Scene& s, float in) {
  const int x = 18, y = 20, w = SCREEN_WIDTH - 36, h = 196;
  modalPanel(s, in, x, y, w, h);
  int yy, mm, dd;
  civilFromDays(st.calCursor, yy, mm, dd);
  char title[48];
  snprintf(title, sizeof title, "%s, %d de %s", WEEKDAYS_ES[weekdayMon0(yy, mm, dd)], dd, MONTHS_ES[mm - 1]);
  capitalizeEs(title);
  const int32_t today = todayDays();
  char rel[24];
  relativeDayEs(st.calCursor - today, rel, sizeof rel);
  const int rw = today ? s.text(x + w - 14, midY(FONT_SMALL, y + 21), FONT_SMALL, pal::text3, rel, ALIGN_RIGHT) : 0;
  s.textFit(x + 14, midY(FONT_LABEL, y + 21), w - 28 - rw - 8, FONT_LABEL, pal::text, title);
  int idx[6];
  const int n = calendar::eventsOn(st.calCursor, idx, 6), shown = n > 4 ? 4 : n;
  if (!n) {
    icon(s, x + w / 2, y + 76, FONT_ICON_XL, pal::overlay0, ICON_CALENDAR_DAYS);
    s.text(x + w / 2, midY(FONT_BODY, y + 112), FONT_BODY, pal::text3, "Sin eventos este día", ALIGN_CENTER);
  }
  // Al pasar de día, lo del nuevo entra desde su lado
  static int32_t lastDay = 0;
  static uint32_t dayAt = 0;
  static int from = 1;
  if (st.calCursor != lastDay) {
    from = st.calCursor > lastDay ? 1 : -1;
    dayAt = anim::now - st.modalSince < 40 ? 0 : anim::now;
    lastDay = st.calCursor;
  }
  const float t = dayAt ? anim::run(dayAt, 240) : 1;
  if (t < 1) { s.clip(x + 1, y + 36, w - 2, h - 70); s.shift(lerp(from * 30, 0, t), 0); s.fade(alpha(t)); }
  for (int i = 0; i < shown; i++) {
    const calendar::Event& e = calendar::at(idx[i]);
    const int cy = y + 53 + i * 30;
    const uint16_t c = calendar::colorFor(e.type);
    tile(s, x + 26, cy, 24, c, eventIcon(e.type));
    char when[16] = "";
    if (e.start != calendar::NO_TIME) formatHhmm(e.start, when);
    else copyStr(when, e.type, sizeof when);
    const int ww = s.text(x + w - 14, midY(FONT_SMALL, cy), FONT_SMALL, inkOf(c), when, ALIGN_RIGHT);
    s.textFit(x + 46, midY(FONT_BODY, cy), w - 46 - 14 - ww - 8, FONT_BODY, pal::text, e.title);
  }
  if (t < 1) { s.plain(); s.shift(0, lerp(26, 0, in)); s.fade(alpha(in * 1.5f)); }
  static const char* const H[] = {KEY_LR, "Otro día", "*", "Cerrar", nullptr};
  hints(s, y + h - 28, H);
}

// ─────────────────────────────────────────────
// Rutina de hoy (la manda el panel; marcar es opcional)
// ─────────────────────────────────────────────
// ✓ que se dibuja (t: 0…1 del trazo)
static void checkMark(Scene& s, float cx, float cy, float size, float t, uint16_t c) {
  const float ax = cx - size * 0.45f, ay = cy + size * 0.02f, bx = cx - size * 0.12f, by = cy + size * 0.32f;
  const float dx = cx + size * 0.45f, dy = cy - size * 0.3f, w = size * 0.24f;
  const float a = t < 0.35f ? t / 0.35f : 1, b = t < 0.35f ? 0 : (t - 0.35f) / 0.65f;
  if (t <= 0) return;
  s.line(ax, ay, ax + (bx - ax) * a, ay + (by - ay) * a, w, c);
  if (b > 0) s.line(bx, by, bx + (dx - bx) * b, by + (dy - by) * b, w, c);
}

// Dónde cae cada paso en la lista: cada rutina lleva su título encima (GROUP_H) y un hueco antes de la siguiente
bool stepsGrouped() { return rutina::groupCount() > 1; }
int stepY(int i) {
  const int g = stepsGrouped() ? rutina::at(i).group : -1;
  return i * STEP_H + (g < 0 ? 0 : (g + 1) * GROUP_H + g * GROUP_GAP);
}
int stepsHeight() { return rutina::count() ? stepY(rutina::count() - 1) + STEP_H : 0; }

void buildRutina(Scene& s, const struct tm* t) {
  s.reset(pal::bg);
  const uint16_t acc = look::accent();
  const int n = rutina::count();
  header(s, pal::tileRutinas, ICON_REPEAT, *rutina::title() && rutina::forToday() ? rutina::title() : "Rutina", t);
  if (!rutina::forToday()) {
    if (n) emptyState(s, pal::tileRutinas, ICON_REPEAT, "Esperando la de hoy", "La manda el panel en cuanto se conecte.");
    else emptyState(s, pal::tileRutinas, ICON_REPEAT, "Sin rutina para hoy", "Se crea en el panel, en Rutinas.");
    return;
  }
  const int now = t ? t->tm_hour * 60 + t->tm_min : -1;
  const int cur = now >= 0 ? rutina::current(now) : -1;
  constexpr int Y = 40, ROW = STEP_H;
  static List list;
  list.scroll.to(st.rutScroll, 320, anim::SOFT);
  list.sel.to(stepY(st.rutSel), 280, anim::SOFT);
  const bool grouped = stepsGrouped();
  const int total = stepsHeight(), view = total < STEPS_VIEW ? total : STEPS_VIEW;
  const int off = (int)(list.scroll.get() + 0.5f), top = Y - off, sy = top + (int)(list.sel.get() + 0.5f);
  s.clip(MARGIN, Y, CONTENT_W, view);
  // Una tarjeta por rutina, con su título, su hora y lo que lleva
  for (int i = 0; i < n;) {
    const int g = rutina::at(i).group, first = i;
    while (i < n && rutina::at(i).group == g) i++;
    const int y0 = top + stepY(first), y1 = top + stepY(i - 1) + ROW;
    if (y1 <= Y || y0 - GROUP_H >= Y + view) continue;
    card(s, MARGIN, y0, CONTENT_W, y1 - y0);
    if (!grouped) continue;
    const rutina::Group& r = rutina::group(g);
    const int ty = y0 - GROUP_H / 2 - 1;
    int done = 0;
    const int all = rutina::groupSteps(g, &done);
    char h[8] = "", count[12];
    if (r.start != rutina::NO_TIME) formatHhmm(r.start, h);
    snprintf(count, sizeof count, "%d/%d", done, all);
    const int cw = s.text(SCREEN_WIDTH - MARGIN - 6, midY(FONT_SMALL, ty), FONT_SMALL, done == all ? pal::green : pal::text3, count, ALIGN_RIGHT);
    const int hw = *h ? s.text(SCREEN_WIDTH - MARGIN - 16 - cw, midY(FONT_SMALL, ty), FONT_SMALL, pal::text3, h, ALIGN_RIGHT) + 10 : 0;
    s.rect(MARGIN + 6, ty - 6, 3, 12, 1, cur >= 0 && rutina::at(cur).group == g ? acc : pal::tileRutinas);
    s.textFit(MARGIN + 16, midY(FONT_LABEL, ty), CONTENT_W - 16 - 26 - cw - hw, FONT_LABEL, pal::text, r.title);
  }
  for (int i = 1; i < n; i++) {
    const int ry = top + stepY(i);
    // El separador se quita junto a la selección, como en las listas de la app; entre rutinas ya separa el título
    if (rutina::at(i).group == rutina::at(i - 1).group && ry > Y && ry < Y + view && (ry < sy - 2 || ry > sy + ROW + 2))
      s.rect(MARGIN + 12, ry, CONTENT_W - 24, 1, 0, pal::line);
  }
  s.rect(MARGIN + 3, sy + 2, CONTENT_W - 6, ROW - 4, R_ROW, soft(acc, pal::panel, 60));
  for (int i = 0; i < n; i++) {
    const int ry = top + stepY(i);
    if (ry + ROW <= Y || ry >= Y + view) continue;
    const rutina::Step& p = rutina::at(i);
    const bool past = now >= 0 && i != cur && p.start != rutina::NO_TIME &&
                      (p.end != rutina::NO_TIME ? p.end <= now : p.start < now);
    const int cy = ry + ROW / 2;
    if (i == cur) s.rect(MARGIN + 7, cy - 8, 3, 16, 1, acc);  // lo de ahora
    char h[8] = "";
    if (p.start != rutina::NO_TIME) formatHhmm(p.start, h);
    s.text(MARGIN + 16, midY(FONT_SMALL, cy), FONT_SMALL, i == cur ? acc : pal::text3, h);
    const int tx = *h ? 60 : 16;  // sin hora, el título aprovecha su hueco
    s.textFit(MARGIN + tx, midY(FONT_BODY, cy), CONTENT_W - tx - (p.done ? 36 : 14), FONT_BODY,
              !p.done && !past ? pal::text : i == st.rutSel ? pal::text3 : pal::overlay1, p.title);
    if (!p.done) continue;  // solo se ve lo marcado: lo demás no «queda pendiente»
    const int bx = SCREEN_WIDTH - MARGIN - 19;
    const bool just = i == st.doneStep;
    const float pop = just ? anim::run(st.doneAt, 460, anim::BOUNCE) : 1, draw = just ? anim::run(st.doneAt + 90, 260) : 1;
    const float halo = just ? anim::run(st.doneAt, 420) : 1;
    if (halo < 1) { s.fade(alpha((1 - halo) * 0.6f)); s.circle(bx, cy, lerp(8, 17, halo), pal::green); s.fade(255); }
    s.circle(bx, cy, lerp(3, 9, pop), pal::green);
    checkMark(s, bx, cy, 10, draw, pal::tileFg);
  }
  s.unclip();
  scrollbar(s, Y, view, off, STEPS_VIEW, total);
  // Las chispas, por encima de todo; con la rutina entera hecha, confeti
  if (st.doneStep >= 0) {
    const bool all = rutina::allDone();
    const float f = anim::run(st.doneAt, all ? 1300 : 620, anim::OUT);
    const float lin = f < 1 ? (float)(anim::now - st.doneAt) / (all ? 1300 : 620) : 1;
    sparks(s, SCREEN_WIDTH - MARGIN - 19, Y + stepY(st.doneStep) - st.rutScroll + ROW / 2, all ? 26 : 9, all ? 150 : 26,
           all ? 120 : 8, lin, all ? 5 : 3);
    if (f >= 1) st.doneStep = -1;
  }
  static const char* const H[] = {KEY_UD, "Elegir", "OK", "Marcar si quieres", nullptr};
  hints(s, HINT_Y, H);
}

// ─────────────────────────────────────────────
// Registro del día (los campos y sus opciones los manda el panel)
// ─────────────────────────────────────────────
int fieldY(int i) {
  int sections = 1;
  for (int k = 1; k <= i; k++) sections += registro::at(k).section != registro::at(k - 1).section;
  return i * STEP_H + sections * GROUP_H + (sections - 1) * GROUP_GAP;
}
int fieldsHeight() { return registro::count() ? fieldY(registro::count() - 1) + STEP_H : 0; }

// El valor, pegado a la derecha; en una escala, con sus puntos. Devuelve lo que ocupa
static int fieldValue(Scene& s, const registro::Field& f, int right, int cy, uint16_t c) {
  char v[40];
  registro::valueText(f, v, sizeof v);
  int w = 0;
  if (f.kind == registro::SCALE) {
    const int all = registro::options(f), gap = 11;
    for (int k = 0; k < all; k++)
      s.circle(right - 4 - (all - 1 - k) * gap, cy, 4, f.value != registro::NONE && k <= f.value ? c : pal::fill);
    w = all * gap + 6;
  }
  return w + s.text(right - w, midY(FONT_LABEL, cy), FONT_LABEL, c, v, ALIGN_RIGHT);
}

void buildRegistro(Scene& s, const struct tm* t) {
  s.reset(pal::bg);
  const uint16_t acc = look::accent();
  const bool ready = registro::state() == registro::READY || registro::state() == registro::SAVING;
  const bool yesterday = ready && registro::day() < todayDays();
  header(s, pal::tileRendimiento, ICON_ACTIVITY, yesterday ? "Registro de ayer" : "Registro del día", t);
  const int n = registro::count();
  if (!ready || !n) {
    if (registro::unanswered())
      emptyState(s, pal::tileRendimiento, ICON_WIFI_OFF, "El panel no contesta", "Se sigue intentando. Comprueba que está encendido.");
    else emptyState(s, pal::tileRendimiento, ICON_ACTIVITY, "Pidiendo el registro", "Lo manda el panel en un momento.");
    static const char* const H[] = {"*", "Salir", nullptr};
    hints(s, HINT_Y, H);
    return;
  }
  constexpr int Y = 40, ROW = STEP_H;
  static List list;
  list.scroll.to(st.regScroll, 320, anim::SOFT);
  list.sel.to(fieldY(st.regSel), 280, anim::SOFT);
  const int total = fieldsHeight(), view = total < STEPS_VIEW ? total : STEPS_VIEW;
  const int off = (int)(list.scroll.get() + 0.5f), top = Y - off, sy = top + (int)(list.sel.get() + 0.5f);
  s.clip(MARGIN, Y, CONTENT_W, view);
  for (int i = 0; i < n;) {
    const int sec = registro::at(i).section, first = i;
    while (i < n && registro::at(i).section == sec) i++;
    const int y0 = top + fieldY(first), y1 = top + fieldY(i - 1) + ROW;
    if (y1 <= Y || y0 - GROUP_H >= Y + view) continue;
    card(s, MARGIN, y0, CONTENT_W, y1 - y0);
    const int ty = y0 - GROUP_H / 2 - 1;
    s.rect(MARGIN + 6, ty - 6, 3, 12, 1, pal::tileRendimiento);
    s.textFit(MARGIN + 16, midY(FONT_LABEL, ty), CONTENT_W - 26, FONT_LABEL, pal::text, registro::section(sec));
  }
  for (int i = 1; i < n; i++) {
    const int ry = top + fieldY(i);
    if (registro::at(i).section == registro::at(i - 1).section && ry > Y && ry < Y + view && (ry < sy - 2 || ry > sy + ROW + 2))
      s.rect(MARGIN + 12, ry, CONTENT_W - 24, 1, 0, pal::line);
  }
  s.rect(MARGIN + 3, sy + 2, CONTENT_W - 6, ROW - 4, R_ROW, soft(acc, pal::panel, 60));
  for (int i = 0; i < n; i++) {
    const int ry = top + fieldY(i), cy = ry + ROW / 2;
    if (ry + ROW <= Y || ry >= Y + view) continue;
    const registro::Field& f = registro::at(i);
    const bool here = i == st.regSel;
    // Lo tocado, en el acento hasta que se guarde; lo vacío, apagado
    const uint16_t c = f.touched ? acc : f.value == registro::NONE ? (here ? pal::text3 : pal::overlay1) : pal::text;
    const int right = SCREEN_WIDTH - MARGIN - 24, vw = fieldValue(s, f, right, cy, c);
    if (here) {
      chevron(s, right - vw - 10, cy, 0, pal::text2);
      chevron(s, right + 11, cy, 1, pal::text2);
    }
    s.textFit(MARGIN + 14, midY(FONT_BODY, cy), right - vw - 18 - (MARGIN + 14), FONT_BODY, here ? pal::text : pal::text2, f.label);
  }
  s.unclip();
  scrollbar(s, Y, view, off, STEPS_VIEW, total);
  if (registro::state() == registro::SAVING) {
    s.text(CX, midY(FONT_SMALL, HINT_Y + 9), FONT_SMALL, pal::text3, "Guardando…", ALIGN_CENTER);
    return;
  }
  static const char* const H[] = {KEY_LR, "Cambiar", "OK", "Guardar", "*", "Salir", nullptr};
  hints(s, HINT_Y, H);
}

// ─────────────────────────────────────────────
// Pomodoro
// ─────────────────────────────────────────────
void buildPomodoro(Scene& s, const struct tm* t) {
  s.reset(pal::bg);
  header(s, pal::tileEstudio, ICON_TIMER, *pomodoro::title() ? pomodoro::title() : "Pomodoro", t);  // de qué es, si lo dice el panel
  const bool work = pomodoro::phase() == pomodoro::WORK, stopped = pomodoro::run() == pomodoro::STOPPED,
             paused = pomodoro::run() == pomodoro::PAUSED;
  const uint16_t c = phaseColor();
  const int cx = MARGIN + 82, cy = 122, r = 81;
  if (pomodoro::run() == pomodoro::RUNNING) anim::again(pomodoro::msToNextSecond());

  // Anillo: al entrar crece desde cero y luego avanza con los segundos; al empezar o parar da un latido
  static uint8_t lastRun = 0xFF;
  static uint32_t beatAt = 0;
  static uint16_t epoch = 0xFFFF;
  if (epoch != anim::epoch) { epoch = anim::epoch; beatAt = 0; }
  else if (lastRun != pomodoro::run()) beatAt = anim::now;
  lastRun = pomodoro::run();
  const float beat = beatAt ? anim::run(beatAt, 420) : 1;
  const int thick = 10 + (int)(5 * (1 - beat) + 0.5f);
  s.arc(cx, cy, r, 10, 0, 360, pal::panel, false);
  const float deg = 360 * pomodoro::progress() * anim::entry(0, 600);
  if (deg >= 0.5f) s.arc(cx, cy, r + (thick - 10) / 2, thick, 0, deg, paused ? blend565(pal::panel, c, 130) : c);

  char time[12];
  const uint32_t left = pomodoro::remainingSec();
  snprintf(time, sizeof time, "%02lu:%02lu", (unsigned long)(left / 60 % 100), (unsigned long)(left % 60));
  if (left >= 6000) snprintf(time, sizeof time, "%lu:%02lu", (unsigned long)(left / 60), (unsigned long)(left % 60));
  s.text(cx, digitsY(FONT_NUM, cy - digitsH(FONT_NUM) / 2 - 6), FONT_NUM, paused ? pal::text3 : pal::white, time, ALIGN_CENTER);
  const char* label = stopped ? "Listo" : paused ? "En pausa" : work ? "Trabajo" : "Descanso";
  const int lw = textWidth(FONT_SMALL, label);
  const uint16_t lc = stopped || paused ? pal::text3 : inkOf(c);
  icon(s, cx - lw / 2 - 3, cy + 32, FONT_ICON_S, lc, stopped ? ICON_PLAY : paused ? ICON_PAUSE : work ? ICON_TIMER : ICON_COFFEE);
  s.text(cx - lw / 2 + 8, midY(FONT_SMALL, cy + 32), FONT_SMALL, lc, label);

  // Columna derecha
  const int x = 200, w = SCREEN_WIDTH - MARGIN - x;
  const struct { const char* name; int value; const char* unit; const char* ico; uint16_t col; } rows[] = {
      {"Trabajo", pomodoro::workMin(), "min", ICON_TIMER, pal::peach},
      {"Descanso", pomodoro::breakMin(), "min", ICON_COFFEE, pal::teal},
      {"Racha", pomodoro::streak(), pomodoro::streak() == 1 ? "día" : "días", ICON_FLAME, pal::yellow}};
  for (int i = 0; i < 3; i++) {
    const int ry = 41 + i * 55, my = ry + 25;
    card(s, x, ry, w, 50);
    tile(s, x + 19, my, 24, rows[i].col, rows[i].ico);
    s.text(x + 37, midY(FONT_SMALL, my - 9), FONT_SMALL, pal::text3, rows[i].name);
    char v[24];
    snprintf(v, sizeof v, "%d %s", rows[i].value, rows[i].unit);
    s.text(x + 37, midY(FONT_LABEL, my + 9), FONT_LABEL, pal::text, v);
  }
  if (stopped) {
    static const char* const H[] = {"OK", "Empezar", KEY_UD, "Trabajo", KEY_LR, "Descanso", nullptr};
    hints(s, HINT_Y, H);
  } else {
    const char* const H[] = {"OK", paused ? "Seguir" : "Pausa", "*", "Reiniciar", KEY_LR, "Pantalla", nullptr};
    hints(s, HINT_Y, H);
  }
}

void buildAlert(Scene& s, float in) {
  const bool wasWork = st.alertPhase == pomodoro::WORK;
  const uint16_t c = wasWork ? pal::teal : pal::peach;
  const int x = 34, y = 44, w = SCREEN_WIDTH - 68, h = 150;
  modalPanel(s, in, x, y, w, h);
  const float pop = st.modal == M_ALERT ? anim::run(st.modalSince + 80, 560, anim::BOUNCE) : 1;
  const int size = lerp(20, 44, pop);
  s.rect(CX - size / 2, y + 36 - size / 2, size, size, size * 7 / 26, c);
  icon(s, CX, y + 36, FONT_ICON_XL, pal::tileFg, wasWork ? ICON_COFFEE : ICON_TIMER);
  s.text(CX, capY(FONT_TITLE, y + 70), FONT_TITLE, pal::white, wasWork ? "¡Hora de descansar!" : "A trabajar", ALIGN_CENTER);
  char line[48];
  snprintf(line, sizeof line, wasWork ? "%d minutos de descanso" : "%d minutos de concentración",
           wasWork ? pomodoro::breakMin() : pomodoro::workMin());
  s.text(CX, capY(FONT_BODY, y + 98), FONT_BODY, pal::text3, line, ALIGN_CENTER);
  static const char* const H[] = {"OK", "Entendido", nullptr};
  hints(s, y + h - 29, H);
  s.plain();
  if (wasWork && st.modal == M_ALERT) {  // un bloque de trabajo terminado se celebra
    const uint32_t t0 = st.modalSince + 120;
    if (anim::run(t0, 1400) < 1 && anim::now >= t0) sparks(s, CX, y + 36, 28, 170, 130, (anim::now - t0) / 1400.f, 5);
  }
}

// ─────────────────────────────────────────────
// Notas del Cerebro: lista y lector
// ─────────────────────────────────────────────
// Color por área (lo que va antes de « - » en la categoría): las subcategorías comparten color
static uint16_t areaColor(const char* category) {
  static const uint16_t C[] = {pal::mauve, pal::blue, pal::teal, pal::peach, pal::pink, pal::green, pal::yellow, pal::sky};
  uint32_t h = 2166136261u;
  for (const char* p = category; *p && strncmp(p, " - ", 3); p++) h = (h ^ (uint8_t)*p) * 16777619u;
  return C[h % (sizeof C / sizeof C[0])];
}

static void buildNoteList(Scene& s, const struct tm* t) {
  header(s, pal::tileNotas, ICON_NOTEBOOK_PEN, "Notas", t);
  const int n = notes::count();
  if (!n) {
    if (notes::listState() == notes::READY)
      emptyState(s, pal::tileNotas, ICON_NOTEBOOK_PEN, "Sin notas", "Escribe la primera en el panel.");
    else emptyState(s, pal::tileNotas, ICON_NOTEBOOK_PEN, "Pidiendo las notas", "Las manda el panel en un momento.");
    return;
  }
  if (st.notesSel >= n) st.notesSel = n - 1;
  if (st.notesScroll > st.notesSel) st.notesScroll = st.notesSel;
  constexpr int ROW = 41;
  static List list;
  listView(s, list, 40, ROW, NOTE_ROWS, n, st.notesSel, st.notesScroll, [&](int i, int ry) {
    const notes::Entry e = notes::at(i);
    s.circle(MARGIN + 17, ry + ROW / 2, 4, areaColor(e.category));
    s.textFit(MARGIN + 31, midY(FONT_BODY, ry + 13), CONTENT_W - 45, FONT_BODY, pal::text, e.title);
    s.textFit(MARGIN + 31, midY(FONT_SMALL, ry + 29), CONTENT_W - 45, FONT_SMALL, pal::text3, e.category);
  });
  char pos[16];
  snprintf(pos, sizeof pos, "%d/%d", st.notesSel + 1, n);
  static const char* const H[] = {KEY_UD, "Elegir", "OK", "Leer", nullptr};
  hints(s, HINT_Y, H);
  s.text(SCREEN_WIDTH - MARGIN, midY(FONT_SMALL, HINT_Y + 9), FONT_SMALL, pal::overlay1, pos, ALIGN_RIGHT);
}

static void buildNoteReader(Scene& s) {
  const int n = notes::count(), i = notes::openIndex();
  if (i < 0 || i >= n) { st.notesReading = false; return; }
  const notes::Entry e = notes::at(i);
  const uint16_t c = areaColor(e.category);
  // Cabecera: área y posición, título
  char pos[16];
  snprintf(pos, sizeof pos, "%d/%d", i + 1, n);
  const int posW = s.text(SCREEN_WIDTH - MARGIN, midY(FONT_SMALL, 16), FONT_SMALL, pal::overlay1, pos, ALIGN_RIGHT);
  s.circle(MARGIN + 4, 16, 4, c);
  s.textFit(MARGIN + 15, midY(FONT_SMALL, 16), CONTENT_W - 15 - posW - 10, FONT_SMALL, pal::text3, e.category);
  const int th = s.paragraph(MARGIN, capY(FONT_TITLE, 32), CONTENT_W, FONT_TITLE, pal::white, e.title, 2, -2);
  const int sep = 32 + th;
  s.rect(MARGIN, sep, CONTENT_W, 1, 0, pal::line);

  // Texto con desplazamiento: se parte en líneas una vez por nota
  static TextLine lines[220];
  static char tail[160];
  static int total = 0;
  static uint32_t wrappedVer = 0xFFFFFFFF, readyAt = 0;
  static anim::Tween scroll;
  const int textW = CONTENT_W - 8, lh = FONT_BODY.lineHeight() + 2, top = sep + 9;
  const int page = (207 - top) / lh;
  const notes::State cs = notes::contentState();
  if (cs == notes::READY && wrappedVer != notes::contentVersion()) {
    total = wrapText(FONT_BODY, notes::text(), textW, lines, 220, tail, sizeof tail);
    while (total && lines[total - 1].len == 0) total--;  // sin líneas vacías al final
    wrappedVer = notes::contentVersion();
    readyAt = anim::now;
    scroll.snap(0);
  }
  if (cs != notes::READY) {
    // Hueco con la forma del texto mientras llega (skeleton)
    static const uint8_t W[] = {100, 92, 97, 60};
    for (int k = 0; k < 4; k++) s.rect(MARGIN, top + 4 + k * 20, textW * W[k] / 100, 10, 5, pal::panel);
    st.readLines = 0;
  } else if (!total) {
    s.text(MARGIN, capY(FONT_BODY, top + 4), FONT_BODY, pal::text3, "Esta nota no tiene texto todavía.");
    st.readLines = 0;
  } else {
    st.readLines = total;
    st.readPage = page;
    if (st.readLine > total - page) st.readLine = total - page > 0 ? total - page : 0;
    scroll.to(st.readLine * lh, 260, anim::OUT);
    const int off = (int)(scroll.get() + 0.5f), y = top - (fontGlyph(FONT_BODY, 'H')->y) - off;
    s.clip(0, sep + 3, SCREEN_WIDTH, page * lh + 6);
    s.fade(alpha(anim::run(readyAt, 240)));
    for (int k = off / lh; k < total && k * lh - off < page * lh; k++)
      if (lines[k].len) s.text(MARGIN, y + k * lh, FONT_BODY, pal::text2, lines[k].start, ALIGN_LEFT, lines[k].len);
    s.plain();
    scrollbar(s, sep + 2, page * lh + 8, (float)off / lh, page, total, c);
  }
  if (notes::openRequested()) {
    openingOnPc(s);
  } else if (st.readLines > st.readPage) {
    static const char* const H[] = {KEY_UD, "Leer", KEY_LR, "Otra", "OK", "PC", "*", "Lista", nullptr};
    hints(s, HINT_Y, H);
  } else {
    static const char* const H[] = {KEY_LR, "Otra nota", "OK", "Abrir en PC", "*", "Lista", nullptr};
    hints(s, HINT_Y, H);
  }
}

void buildNotes(Scene& s, const struct tm* t) {
  s.reset(pal::bg);
  if (st.notesReading) buildNoteReader(s);
  if (!st.notesReading) buildNoteList(s, t);
}

// ─────────────────────────────────────────────
// Ajustes y estado del sistema
// ─────────────────────────────────────────────
static void infoCard(Scene& s, int col, int row, uint16_t color, const char* ico, const char* title, const char* big, const char* small) {
  const int w = (CONTENT_W - 8) / 2, h = 80, x = MARGIN + col * (w + 8), y = 40 + row * (h + 7);
  card(s, x, y, w, h);
  tile(s, x + 22, y + 21, 24, color, ico);
  s.text(x + 41, midY(FONT_SMALL, y + 21), FONT_SMALL, pal::text3, title);
  s.textFit(x + 11, midY(FONT_LABEL, y + 45), w - 20, FONT_LABEL, pal::text, big);
  s.textFit(x + 11, midY(FONT_SMALL, y + 64), w - 20, FONT_SMALL, pal::text3, small);
}

void buildSystem(Scene& s, const struct tm* t) {
  s.reset(pal::bg);
  header(s, pal::tileAjustes, ICON_SETTINGS, "Ajustes", t);
  const SysInfo& si = info();
  char a[48], b[48];
  // Red
  if (si.wifi) snprintf(b, sizeof b, "Señal %s", si.rssi > -60 ? "buena" : si.rssi > -72 ? "media" : "débil");
  infoCard(s, 0, 0, si.wifi ? pal::green : pal::red, si.wifi ? ICON_WIFI : ICON_WIFI_OFF, "Red", si.wifi ? si.ip : "Sin conexión",
           si.wifi ? b : "Reintentando…");
  // Ambiente
  if (isnan(si.tempC)) snprintf(a, sizeof a, "Sin sensor");
  else snprintf(a, sizeof a, "%.1f °C", si.tempC);
  commas(a);
  if (isnan(si.humidity)) snprintf(b, sizeof b, "Chip a %.0f °C", si.chipTempC);
  else snprintf(b, sizeof b, "Humedad %.0f %%", si.humidity);
  infoCard(s, 1, 0, isnan(si.tempC) ? pal::gray : pal::teal, ICON_THERMOMETER, "Ambiente", a, b);
  // Panel
  snprintf(b, sizeof b, "%d %s", calendar::count(), calendar::count() == 1 ? "evento" : "eventos");
  infoCard(s, 0, 1, si.panelLinked ? pal::blue : pal::peach, ICON_HOUSE, "Panel", si.panelLinked ? "Conectado" : "Sin conectar",
           calendar::count() ? b : "Calendario vacío");
  // Placa
  const uint32_t up = si.uptimeSec;
  if (up >= 86400) snprintf(a, sizeof a, "%lu d %lu h", (unsigned long)(up / 86400), (unsigned long)(up % 86400 / 3600));
  else snprintf(a, sizeof a, "%lu h %02lu min", (unsigned long)(up / 3600), (unsigned long)(up % 3600 / 60));
  snprintf(b, sizeof b, "%s · %lu KB", si.fw, (unsigned long)si.freeHeapKB);
  infoCard(s, 1, 1, si.timeValid ? pal::lavender : pal::yellow, ICON_CLOCK, "Encendida", a, b);
  // Aviso de eventos: va como etiqueta de las flechas, en la misma línea que el resto de pantallas
  if (st.bannerDays) snprintf(a, sizeof a, "Aviso %d %s antes", st.bannerDays, st.bannerDays == 1 ? "día" : "días");
  else snprintf(a, sizeof a, "Aviso el mismo día");
  const char* const H[] = {KEY_UD, a, "OK", "Reiniciar", nullptr};
  hints(s, HINT_Y, H);
}

void buildConfirm(Scene& s, float in) {
  const int x = 40, y = 52, w = SCREEN_WIDTH - 80, h = 134;
  modalPanel(s, in, x, y, w, h);
  tile(s, CX, y + 30, 34, pal::peach, ICON_ROTATE_CCW);
  s.text(CX, capY(FONT_TITLE, y + 58), FONT_TITLE, pal::white, "¿Reiniciar?", ALIGN_CENTER);
  s.text(CX, midY(FONT_SMALL, y + 89), FONT_SMALL, pal::text3, "Vuelve en unos segundos", ALIGN_CENTER);
  static const char* const H[] = {"OK", "Reiniciar", "*", "Cancelar", nullptr};
  hints(s, y + h - 29, H);
}

void buildToast(Scene& s) {
  const float in = anim::run(st.toastSince, 360, anim::SPRING);
  const uint32_t outAt = st.toastUntil - TOAST_OUT_MS;
  float out = 0;
  if ((int32_t)(anim::now - outAt) >= 0) out = anim::run(outAt, TOAST_OUT_MS);
  else anim::again(outAt - anim::now);
  const int w = textWidth(FONT_SMALL, st.toast) + 28, y = 176;
  s.shift(0, lerp(22, 0, in) + lerp(0, 8, out));
  s.fade(alpha(in * 1.6f * (1 - out)));
  s.rect(CX - w / 2, y, w, 26, 13, pal::text);
  s.text(CX, midY(FONT_SMALL, y + 13), FONT_SMALL, pal::sunken, st.toast, ALIGN_CENTER);
  s.plain();
}

}  // namespace ui
