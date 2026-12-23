#include "rutina.h"

#include <stdio.h>
#include <string.h>

#include "../core/util.h"
#include "../platform/platform.h"

namespace rutina {

static Step steps[MAX_STEPS];
static int n = 0;
static Group groups[MAX_GROUPS];
static int ng = 0;
static int32_t day = 0;
static char name[40] = "";
static uint32_t ver = 0;

void receive(JsonObjectConst m) {
  const int32_t d = isoToDays(m["fecha"] | "");
  day = d == INT32_MIN ? 0 : d;
  copyStr(name, m["titulo"] | "", sizeof name);
  n = ng = 0;
  for (JsonObjectConst g : m["grupos"].as<JsonArrayConst>()) {
    if (ng >= MAX_GROUPS) break;
    copyStr(groups[ng].title, g["t"] | "", sizeof groups[ng].title);
    groups[ng++].start = parseHhmm(g["h"] | "");
  }
  int last = 0;
  for (JsonObjectConst p : m["pasos"].as<JsonArrayConst>()) {
    if (n >= MAX_STEPS) break;
    Step& s = steps[n++];
    s.id = p["id"] | 0;
    copyStr(s.title, p["t"] | "", sizeof s.title);
    s.start = parseHhmm(p["h"] | "");
    s.end = parseHhmm(p["f"] | "");
    s.done = p["ok"] | false;
    // Los grupos van seguidos y en orden: un índice que retrocede o no existe se queda en el del anterior
    const int g = p["g"] | last;
    if (g > last && g < ng) last = g;
    s.group = (uint8_t)last;
  }
  ver++;
}

bool forToday() { return n > 0 && day && day == todayDays(); }
const char* title() { return name; }
int count() { return n; }
const Step& at(int i) { return steps[i]; }
uint32_t version() { return ver; }
int groupCount() { return ng; }
const Group& group(int g) { return groups[g]; }

int groupSteps(int g, int* done) {
  int total = 0, d = 0;
  for (int i = 0; i < n; i++)
    if (steps[i].group == g) { total++; d += steps[i].done; }
  if (done) *done = d;
  return total;
}

// Primer paso de una rutina con hora cuyos pasos no la tienen (-1 si alguno la tiene: mandan las de los pasos)
static int untimedFirst(int g) {
  int first = -1;
  if (groups[g].start == NO_TIME) return -1;
  for (int i = 0; i < n; i++) {
    if (steps[i].group != g) continue;
    if (steps[i].start != NO_TIME) return -1;
    if (first < 0) first = i;
  }
  return first;
}

uint16_t startOf(int i) {
  const Step& s = steps[i];
  return s.start == NO_TIME && s.group < ng && untimedFirst(s.group) == i ? groups[s.group].start : s.start;
}

// Rutina sin horas dentro que está en marcha: la última que empezó (después de `since`) → su primer paso sin marcar
static int currentUntimed(int nowMin, int since) {
  int g = -1;
  for (int k = 0; k < ng; k++)
    if (untimedFirst(k) >= 0 && groups[k].start <= nowMin && groups[k].start >= since && (g < 0 || groups[k].start >= groups[g].start)) g = k;
  if (g < 0) return -1;
  for (int i = 0; i < n; i++)
    if (steps[i].group == g && !steps[i].done) return i;
  return -1;
}

int current(int nowMin) {
  int best = -1;
  for (int i = 0; i < n; i++) {
    const Step& s = steps[i];
    if (s.start == NO_TIME || s.start > nowMin) continue;
    if (s.end != NO_TIME && s.end > nowMin) return i;  // en curso
    if (best < 0 || s.start >= steps[best].start) best = i;
  }
  const int u = currentUntimed(nowMin, best >= 0 ? steps[best].start : 0);
  if (u >= 0) return u;
  // Si el último que empezó ya acabó y el siguiente no ha empezado, sigue siendo «el de ahora» solo si no se pasó
  // más de una hora: de madrugada no tiene sentido señalar el de la noche anterior
  if (best >= 0 && steps[best].end != NO_TIME && nowMin - steps[best].end > 60) return -1;
  return best;
}

int next(int nowMin) {
  int best = -1;
  for (int i = 0; i < n; i++) {
    const uint16_t s = startOf(i);
    if (s != NO_TIME && s > nowMin && (best < 0 || s < startOf(best))) best = i;
  }
  return best;
}

bool allDone() {
  for (int i = 0; i < n; i++)
    if (!steps[i].done) return false;
  return n > 0;
}

void toggle(int i) {
  if (i < 0 || i >= n) return;
  steps[i].done = !steps[i].done;
  ver++;
  char buf[96];
  const int len = snprintf(buf, sizeof buf, "{\"type\":\"rutina_marcar\",\"id\":%lu,\"ok\":%s}", (unsigned long)steps[i].id,
                           steps[i].done ? "true" : "false");
  if (len > 0 && len < (int)sizeof buf) netBroadcast(buf, (size_t)len);
}

}  // namespace rutina
