#include "registro.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../core/util.h"
#include "../platform/platform.h"

namespace registro {

struct Option { const char *key, *label; };

static Field fields[MAX_FIELDS];
static int n = 0;
static uint8_t seen[MAX_FIELDS];  // los que se ven, en orden
static int nSeen = 0;
static const char* sections[MAX_SECTIONS];
static int nSections = 0;
static Option opts[MAX_OPTIONS];
static char pool[3072];  // todos los textos del mensaje
static size_t used = 0;
static int32_t forDay = 0;
static bool hadRecord = false;
static State st = EMPTY;
static uint32_t askedMs = 0;
static int asked = 0;
static Result result;
static bool resultReady = false;

static const char* keep(const char* s) {
  if (!s || !*s) return "";
  const size_t len = strlen(s) + 1;
  if (used + len > sizeof pool) { logf("registro: textos de más"); return ""; }
  char* p = pool + used;
  memcpy(p, s, len);
  used += len;
  return p;
}

static void request() {
  static const char MSG[] = "{\"type\":\"registro_pedir\"}";
  netBroadcast(MSG, sizeof MSG - 1);
  askedMs = nowMs();
  asked++;
}

static int find(const char* key) {
  for (int i = 0; i < n; i++)
    if (!strcmp(fields[i].key, key)) return i;
  return -1;
}

static bool says(const Field& f) {  // tiene un valor que no es «0» (el «No»)
  if (f.value == NONE) return false;
  if (f.kind == OPTION || f.kind == SCALE) return strcmp(opts[f.firstOption + f.value].key, "0") != 0;
  return f.value != 0;
}

static void refresh() {
  nSeen = 0;
  for (int i = 0; i < n; i++)
    if (fields[i].when < 0 || says(fields[fields[i].when])) seen[nSeen++] = (uint8_t)i;
}

bool dirty() {
  for (int i = 0; i < n; i++)
    if (fields[i].touched) return true;
  return false;
}

// Lo que se dejó a medias aún vale: es de hoy o, de madrugada, del día que acaba (como lo cuenta el panel)
static bool stillToday() {
  const int32_t today = todayDays();
  struct tm t;
  return today && forDay && (forDay == today || (forDay == today - 1 && localNow(t) && t.tm_hour < 5));
}

void open() {
  if (st == SAVING) return;
  if (dirty() && stillToday()) { st = READY; return; }
  n = nSeen = 0;
  st = LOADING;
  asked = 0;
  request();
}

void receive(JsonObjectConst m) {
  if (st == SAVING || dirty()) return;  // no se pisa lo que se está rellenando
  const int32_t d = isoToDays(m["fecha"] | "");
  if (d == INT32_MIN) return;
  forDay = d;
  hadRecord = m["registrado"] | false;
  used = 0;
  n = nSections = 0;
  for (JsonVariantConst s : m["secciones"].as<JsonArrayConst>())
    if (nSections < MAX_SECTIONS) sections[nSections++] = keep(s | "");
  struct { const char* name; uint8_t first, count; } lists[MAX_LISTS];
  int nLists = 0, nOpts = 0;
  for (JsonPairConst l : m["listas"].as<JsonObjectConst>()) {
    if (nLists >= MAX_LISTS) break;
    lists[nLists] = {l.key().c_str(), (uint8_t)nOpts, 0};
    for (JsonArrayConst o : l.value().as<JsonArrayConst>()) {
      if (nOpts >= MAX_OPTIONS) break;
      opts[nOpts].key = keep(o[0] | "");
      opts[nOpts++].label = keep(o[1] | "");
      lists[nLists].count++;
    }
    nLists++;
  }
  for (JsonObjectConst c : m["campos"].as<JsonArrayConst>()) {
    if (n >= MAX_FIELDS) { logf("registro: campos de más"); break; }
    Field f = {};
    const char* kind = c["c"] | "op";
    f.kind = !strcmp(kind, "hora") ? TIME : !strcmp(kind, "num") ? NUMBER : !strcmp(kind, "esc") ? SCALE : OPTION;
    if (f.kind == OPTION || f.kind == SCALE) {
      const char* list = c["l"] | "";
      for (int i = 0; i < nLists; i++)
        if (!strcmp(lists[i].name, list)) { f.firstOption = lists[i].first; f.max = (int16_t)(lists[i].count - 1); break; }
      if (f.max < 1) continue;  // sin opciones no hay nada que elegir
      f.step = 1;
    } else {
      f.min = c["min"] | 0;
      f.max = c["max"] | 0;
      f.step = c["p"] | 1;
      if (f.step < 1 || f.max <= f.min) continue;
    }
    const auto inside = [&](int v) { return (int16_t)(v < f.min ? f.min : v > f.max ? f.max : v); };
    f.def = inside(c["d"] | 0);
    f.value = c["v"].is<int>() ? inside(c["v"].as<int>()) : NONE;
    f.section = (uint8_t)(c["s"] | 0);
    if (f.section >= nSections) f.section = nSections ? nSections - 1 : 0;
    if (n && f.section < fields[n - 1].section) f.section = fields[n - 1].section;  // van seguidas y en orden
    f.required = c["x"] | 0;
    f.when = (int8_t)(c["si"].is<const char*>() ? find(c["si"]) : -1);
    f.key = keep(c["k"] | "");
    f.label = keep(c["t"] | "");
    f.none = c["n"].is<const char*>() ? keep(c["n"]) : "—";
    f.unit = keep(c["u"] | "");
    if (*f.key) fields[n++] = f;
  }
  refresh();
  st = READY;
}

void receiveSaved(JsonObjectConst m) {
  if (st != SAVING) return;  // de otro cliente, o llegó cuando ya no se esperaba
  result.ok = m["ok"] | false;
  result.alerts = m["alertas"] | 0;
  copyStr(result.error, m["error"] | "", sizeof result.error);
  resultReady = true;
  st = READY;
  if (!result.ok) return;  // lo tocado sigue ahí para corregirlo
  for (int i = 0; i < n; i++) fields[i].touched = false;
  hadRecord = true;
}

void poll() {
  if (st == LOADING && nowMs() - askedMs >= RETRY_MS) request();
  if (st == SAVING && nowMs() - askedMs >= SAVE_MS) {
    result = {false, 0, "El panel no contesta: sin guardar"};
    resultReady = true;
    st = READY;
  }
}

State state() { return st; }
bool unanswered() { return st == LOADING && asked > 1; }
int32_t day() { return forDay; }
bool saved() { return hadRecord; }
int count() { return nSeen; }
const Field& at(int i) { return fields[seen[i]]; }
const char* section(int s) { return s < nSections ? sections[s] : ""; }
int options(const Field& f) { return f.max + 1; }

void valueText(const Field& f, char* out, size_t size) {
  if (f.value == NONE) copyStr(out, f.none, size);
  else if (f.kind == TIME) {
    char h[8];
    formatHhmm((uint16_t)f.value, h);
    copyStr(out, h, size);
  } else if (f.kind == NUMBER) snprintf(out, size, *f.unit ? "%d %s" : "%d", f.value, f.unit);
  else copyStr(out, opts[f.firstOption + f.value].label, size);
}

void change(int i, int dir, bool held, bool fast) {
  if (st != READY || i < 0 || i >= nSeen) return;
  Field& f = fields[seen[i]];
  int v = f.value;
  if (v == NONE) {
    if (held && dir < 0) return;
    v = f.def;
  } else {
    const int step = f.kind == TIME && fast ? 30 : f.kind == NUMBER && fast ? f.step * 5 : f.step;
    if (dir < 0 && v <= f.min) {  // por debajo del mínimo, vacío (no manteniendo la tecla: sería sin querer)
      if (held || f.required) return;
      v = NONE;
    } else {
      // al múltiplo siguiente (una hora de la web puede ser 23:47)
      v = f.kind == OPTION || f.kind == SCALE ? v + dir : dir > 0 ? (v / step + 1) * step : (v - 1) / step * step;
      if (v < f.min) v = f.min;
      if (v > f.max) v = f.max;
    }
  }
  if (v == f.value) return;
  f.value = (int16_t)v;
  f.touched = true;
  refresh();
}

void save() {
  if (st != READY || !n) return;
  JsonDocument doc;
  char iso[12];
  daysToIso(forDay, iso);
  doc["type"] = "registro_guardar";
  doc["fecha"] = iso;
  JsonObject v = doc["valores"].to<JsonObject>();
  for (int i = 0; i < n; i++) {
    const Field& f = fields[i];
    if (!f.touched) continue;
    if (f.value == NONE) v[f.key] = nullptr;
    else if (f.kind == NUMBER) v[f.key] = f.value;
    else if (f.kind == TIME) {
      char h[8];
      formatHhmm((uint16_t)f.value, h);
      v[f.key] = h;
    } else v[f.key] = opts[f.firstOption + f.value].key;
  }
  const size_t len = measureJson(doc);
  char* buf = (char*)malloc(len + 1);
  if (!buf) { result = {false, 0, "Sin memoria: sin guardar"}; resultReady = true; return; }
  serializeJson(doc, buf, len + 1);
  st = SAVING;
  askedMs = nowMs();
  netBroadcast(buf, len);
  free(buf);
}

bool takeResult(Result& r) {
  if (!resultReady) return false;
  resultReady = false;
  r = result;
  return true;
}

}  // namespace registro
