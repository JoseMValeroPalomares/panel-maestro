#include "pomodoro.h"

#include <ArduinoJson.h>
#include <string.h>

#include "../core/util.h"
#include "../platform/platform.h"

namespace pomodoro {

static uint16_t work = 25, brk = 5, streakDays = 0;
static int32_t lastStudyDay = 0;
static Phase ph = WORK;
static Run state = STOPPED;
static uint32_t startMs = 0, elapsedBefore = 0;
static bool finishedFlag = false;
static Phase finishedPhase = WORK;
static uint8_t motivationIdx = 0;
static char what[40] = "";

static const char* const MOTIVATION[] = {"Tú puedes", "Un paso más", "Sigue así", "Vas genial", "A por ello",
                                         "Ya casi", "Concéntrate", "Buen ritmo", "Constancia", "Paso a paso"};

void load() {
  work = (uint16_t)prefGet("work_min", 25);
  brk = (uint16_t)prefGet("break_min", 5);
  streakDays = (uint16_t)prefGet("streak", 0);
  lastStudyDay = prefGet("last_day", 0);
  if (work < 1 || work > 180) work = 25;
  if (brk < 1 || brk > 60) brk = 5;
}

Phase phase() { return ph; }
Run run() { return state; }
uint16_t workMin() { return work; }
uint16_t breakMin() { return brk; }
uint16_t streak() { return streakDays; }
const char* motivation() { return ph == WORK ? MOTIVATION[motivationIdx] : "Descansa un poco"; }
uint32_t totalSec() { return (uint32_t)(ph == WORK ? work : brk) * 60; }

static uint32_t elapsedMs() { return elapsedBefore + (state == RUNNING ? nowMs() - startMs : 0); }

uint32_t remainingSec() {
  const uint32_t total = totalSec() * 1000, el = elapsedMs();
  return el >= total ? 0 : (total - el + 999) / 1000;
}

float progress() {
  const uint32_t total = totalSec() * 1000, el = elapsedMs();
  return !total ? 0 : el >= total ? 1 : (float)el / total;
}

uint32_t msToNextSecond() {
  const uint32_t total = totalSec() * 1000, el = elapsedMs();
  return state != RUNNING || el >= total ? 1000 : (total - el) % 1000 + 1;
}

static void registerStudy() {
  const int32_t today = todayDays();
  if (!today || today == lastStudyDay) return;
  streakDays = lastStudyDay == today - 1 ? streakDays + 1 : 1;
  lastStudyDay = today;
  prefSet("streak", streakDays);
  prefSet("last_day", lastStudyDay);
}

void tick() {
  if (state != RUNNING || remainingSec() > 0) return;
  finishedPhase = ph;
  finishedFlag = true;
  if (ph == WORK) registerStudy();
  ph = ph == WORK ? BREAK : WORK;
  if (ph == WORK) motivationIdx = (uint8_t)((motivationIdx + 3) % (sizeof MOTIVATION / sizeof MOTIVATION[0]));
  elapsedBefore = 0;
  startMs = nowMs();
  broadcastState();
}

bool takeFinished(Phase& p) {
  if (!finishedFlag) return false;
  finishedFlag = false;
  p = finishedPhase;
  return true;
}

void toggle() {
  if (state == STOPPED) {
    ph = WORK;
    elapsedBefore = 0;
    startMs = nowMs();
    state = RUNNING;
    motivationIdx = (uint8_t)(nowMs() % (sizeof MOTIVATION / sizeof MOTIVATION[0]));
  } else if (state == RUNNING) {
    elapsedBefore += nowMs() - startMs;
    state = PAUSED;
  } else {
    startMs = nowMs();
    state = RUNNING;
  }
  broadcastState();
}

void reset() {
  state = STOPPED;
  ph = WORK;
  elapsedBefore = 0;
  broadcastState();
}

void setMinutes(int w, int b) {
  work = (uint16_t)(w < 1 ? 1 : w > 180 ? 180 : w);
  brk = (uint16_t)(b < 1 ? 1 : b > 60 ? 60 : b);
  prefSet("work_min", work);
  prefSet("break_min", brk);
  broadcastState();
}

const char* title() { return what; }

void adopt(const char* run, const char* phase, int w, int b, uint32_t remaining, const char* t) {
  const Run r = strcmp(run, "running") == 0 ? RUNNING : strcmp(run, "paused") == 0 ? PAUSED : STOPPED;
  const Phase p = strcmp(phase, "break") == 0 ? BREAK : WORK;
  copyStr(what, r == STOPPED ? "" : t, sizeof what);
  if (r == STOPPED) {
    if (state != STOPPED) { state = STOPPED; ph = WORK; elapsedBefore = 0; }
    return;
  }
  w = w < 1 ? 1 : w > 180 ? 180 : w;
  b = b < 1 ? 1 : b > 60 ? 60 : b;
  if (w != work || b != brk) {  // a la NVS solo si cambia (la flash se gasta)
    work = (uint16_t)w;
    brk = (uint16_t)b;
    prefSet("work_min", work);
    prefSet("break_min", brk);
  }
  if (state == RUNNING && p != ph) {  // el panel cambió de fase antes que el reloj de aquí: mismo aviso
    finishedPhase = ph;
    finishedFlag = true;
    if (ph == WORK) registerStudy();
  }
  if (state == STOPPED && r == RUNNING)
    motivationIdx = (uint8_t)(nowMs() % (sizeof MOTIVATION / sizeof MOTIVATION[0]));
  ph = p;
  state = r;
  const uint32_t total = totalSec();
  const uint32_t left = remaining > total ? total : remaining;
  elapsedBefore = (total - left) * 1000;
  startMs = nowMs();
}

void broadcastAction(const char* action) {
  JsonDocument doc;
  doc["type"] = "pomodoro_action";
  doc["action"] = action;
  doc["run_state"] = state == RUNNING ? "running" : state == PAUSED ? "paused" : "stopped";
  doc["work_min"] = work;
  doc["break_min"] = brk;
  char buf[160];
  netBroadcast(buf, serializeJson(doc, buf, sizeof buf));
}

void broadcastState() {
  JsonDocument doc;
  doc["type"] = "pomodoro_state";
  doc["work_min"] = work;
  doc["break_min"] = brk;
  doc["phase"] = ph == WORK ? "work" : "break";
  doc["run_state"] = state == RUNNING ? "running" : state == PAUSED ? "paused" : "stopped";
  doc["remaining_sec"] = remainingSec();
  doc["streak_days"] = streakDays;
  char buf[200];
  netBroadcast(buf, serializeJson(doc, buf, sizeof buf));
}

}  // namespace pomodoro
