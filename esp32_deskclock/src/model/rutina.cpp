#include "rutina.h"

#include <stdio.h>
#include <string.h>

#include "../core/util.h"
#include "../platform/platform.h"

namespace rutina {

static Step steps[MAX_STEPS];
static int n = 0;
static int32_t day = 0;
static char name[40] = "";
static uint32_t ver = 0;

static uint16_t hhmm(const char* s) {
  if (!s || strlen(s) < 5 || s[2] != ':') return NO_TIME;
  const int h = (s[0] - '0') * 10 + (s[1] - '0'), m = (s[3] - '0') * 10 + (s[4] - '0');
  if (h < 0 || h > 24 || m < 0 || m > 59) return NO_TIME;
  return (uint16_t)(h * 60 + m);
}

void receive(JsonObjectConst m) {
  const int32_t d = isoToDays(m["fecha"] | "");
  day = d == INT32_MIN ? 0 : d;
  copyStr(name, m["titulo"] | "", sizeof name);
  n = 0;
  for (JsonObjectConst p : m["pasos"].as<JsonArrayConst>()) {
    if (n >= MAX_STEPS) break;
    Step& s = steps[n++];
    s.id = p["id"] | 0;
    copyStr(s.title, p["t"] | "", sizeof s.title);
    s.start = hhmm(p["h"] | "");
    s.end = hhmm(p["f"] | "");
    s.done = p["ok"] | false;
  }
  ver++;
}

bool forToday() { return n > 0 && day && day == todayDays(); }
const char* title() { return name; }
int count() { return n; }
const Step& at(int i) { return steps[i]; }
uint32_t version() { return ver; }

int current(int nowMin) {
  int best = -1;
  for (int i = 0; i < n; i++) {
    const Step& s = steps[i];
    if (s.start == NO_TIME || s.start > nowMin) continue;
    if (s.end != NO_TIME && s.end > nowMin) return i;  // en curso
    if (best < 0 || s.start >= steps[best].start) best = i;
  }
  // Si el último que empezó ya acabó y el siguiente no ha empezado, sigue siendo «el de ahora» solo si no se pasó
  // más de una hora: de madrugada no tiene sentido señalar el de la noche anterior
  if (best >= 0 && steps[best].end != NO_TIME && nowMin - steps[best].end > 60) return -1;
  return best;
}

int next(int nowMin) {
  int best = -1;
  for (int i = 0; i < n; i++)
    if (steps[i].start != NO_TIME && steps[i].start > nowMin && (best < 0 || steps[i].start < steps[best].start)) best = i;
  return best;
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
