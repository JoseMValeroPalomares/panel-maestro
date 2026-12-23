// Implementación de platform.h en el ESP32: flash interna (LittleFS), NVS, hora del sistema y estado.
#ifdef ARDUINO
#include <Arduino.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <SD.h>
#include <SPI.h>
#include <WiFi.h>
#include <esp_system.h>
#include <stdarg.h>

#include "../../config.h"
#include "../platform/platform.h"
#include "device_internal.h"

// ─────────────────────────────────────────────
// Tiempo y registro
// ─────────────────────────────────────────────
uint32_t nowMs() { return millis(); }

bool localNow(struct tm& out) {
  const time_t t = time(nullptr);
  localtime_r(&t, &out);
  return out.tm_year + 1900 >= 2024;
}

int32_t todayDays() {
  struct tm t;
  if (!localNow(t)) return 0;
  // días desde 1970 de la fecha LOCAL
  int y = t.tm_year + 1900, m = t.tm_mon + 1;
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = (unsigned)(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + t.tm_mday - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + (int32_t)doe - 719468;
}

void logf(const char* fmt, ...) {
  char buf[200];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  Serial.println(buf);
}

// ─────────────────────────────────────────────
// Archivos: flash interna (LittleFS en la partición «spiffs» de huge_app, 896 KB). Hasta 2026.12.1 iban en la SD: sin
// tarjeta se perdían en cada reinicio y buscarla bloqueaba loop() casi 2 s cada 15 s.
// ─────────────────────────────────────────────
static bool fsOk = false, sdSeen = false;
static File readAtFile;
static char readAtPath[40] = "";

static void closeReadAt() {
  if (readAtFile) readAtFile.close();
  readAtPath[0] = 0;
}

void device_storageBegin() {
  fsOk = LittleFS.begin(true);  // la primera vez le da formato
  if (fsOk) logf("flash: %u de %u KB usados", (unsigned)(LittleFS.usedBytes() / 1024), (unsigned)(LittleFS.totalBytes() / 1024));
  else logf("flash: no se pudo montar; nada se guardará");
}

// ¿Hay una tarjeta? CMD0 a mano (menos de 1 ms); SD.begin() sin tarjeta tarda casi 2 s en rendirse
static bool sdAnswers() {
  SPIClass& spi = device_spi();
  pinMode(PIN_SD_CS, OUTPUT);
  digitalWrite(PIN_SD_CS, HIGH);
  spi.beginTransaction(SPISettings(400000, MSBFIRST, SPI_MODE0));
  bool ok = false;
  for (int attempt = 0; attempt < 3 && !ok; attempt++) {
    for (int i = 0; i < 10; i++) spi.transfer(0xFF);  // 80 pulsos con la tarjeta suelta: entra en modo SPI
    digitalWrite(PIN_SD_CS, LOW);
    for (const uint8_t b : {0x40, 0, 0, 0, 0, 0x95}) spi.transfer(b);
    for (int i = 0; i < 10 && !ok; i++) ok = spi.transfer(0xFF) == 0x01;
    digitalWrite(PIN_SD_CS, HIGH);
    spi.transfer(0xFF);
  }
  spi.endTransaction();
  return ok;
}

void device_rescueSd() {
  sdSeen = sdAnswers();
  if (!sdSeen || !fsOk) { logf("SD: %s", sdSeen ? "hay tarjeta" : "no hay (no hace falta)"); return; }
  if (!SD.begin(PIN_SD_CS, device_spi(), 16000000)) { logf("SD: hay tarjeta, pero no se puede leer"); SD.end(); return; }
  for (const char* path : {"/eventos.json", "/background.bin"}) {
    if (LittleFS.exists(path) || !SD.exists(path)) continue;
    File from = SD.open(path, FILE_READ), to = LittleFS.open(path, FILE_WRITE);
    uint8_t buf[512];
    size_t n, total = 0;
    while (from && to && (n = from.read(buf, sizeof buf)) > 0) total += to.write(buf, n);
    const bool whole = from && total == from.size();
    from.close();
    to.close();
    if (!whole) LittleFS.remove(path);
    logf("SD: %s %s", path, whole ? "copiado a la flash" : "no se pudo copiar");
  }
  SD.end();
}

bool fsReady() { return fsOk; }
bool fsExists(const char* p) { return fsOk && LittleFS.exists(p); }
bool fsRemove(const char* p) { return fsOk && LittleFS.remove(p); }
bool fsMkdir(const char* p) { return fsOk && (LittleFS.exists(p) || LittleFS.mkdir(p)); }
bool fsRename(const char* a, const char* b) {
  if (!fsOk) return false;
  if (!strcmp(a, readAtPath) || !strcmp(b, readAtPath)) closeReadAt();
  return LittleFS.rename(a, b);
}

static bool readWhole(const char* path, char** data, size_t* len) {
  File f = LittleFS.open(path, FILE_READ);
  if (!f) return false;
  const size_t n = f.size();
  char* buf = (char*)malloc(n + 1);
  if (!buf) { f.close(); logf("flash: sin memoria para leer %s (%u B)", path, (unsigned)n); return false; }
  const size_t got = f.read((uint8_t*)buf, n);
  f.close();
  if (got != n) { free(buf); return false; }
  buf[n] = 0;
  *data = buf;
  *len = n;
  return true;
}

bool fsReadFile(const char* path, char** data, size_t* len) {
  if (!fsOk) return false;
  if (LittleFS.exists(path)) return readWhole(path, data, len);
  // El original falta: un corte de luz entre los dos renombrados. El .tmp está completo.
  char alt[72];
  snprintf(alt, sizeof alt, "%s.tmp", path);
  if (LittleFS.exists(alt) && readWhole(alt, data, len)) { logf("flash: recuperado %s", alt); return true; }
  snprintf(alt, sizeof alt, "%s.bak", path);
  if (LittleFS.exists(alt) && readWhole(alt, data, len)) { logf("flash: recuperado %s", alt); return true; }
  return false;
}

bool fsWriteAtomic(const char* path, const char* data, size_t len) {
  if (!fsOk) return false;
  if (!strcmp(path, readAtPath)) closeReadAt();
  char tmp[72], bak[72];
  snprintf(tmp, sizeof tmp, "%s.tmp", path);
  snprintf(bak, sizeof bak, "%s.bak", path);
  LittleFS.remove(tmp);
  File f = LittleFS.open(tmp, FILE_WRITE);
  if (!f) { return false; }
  const size_t wrote = f.write((const uint8_t*)data, len);
  f.flush();
  f.close();
  if (wrote != len) { LittleFS.remove(tmp); return false; }
  LittleFS.remove(bak);
  if (LittleFS.exists(path) && !LittleFS.rename(path, bak)) { return false; }
  if (!LittleFS.rename(tmp, path)) { LittleFS.rename(bak, path); return false; }
  LittleFS.remove(bak);
  return true;
}

bool fsReadAt(const char* path, uint32_t offset, uint8_t* buf, size_t len) {
  if (!fsOk) return false;
  if (strcmp(path, readAtPath) != 0 || !readAtFile) {
    closeReadAt();
    readAtFile = LittleFS.open(path, FILE_READ);
    if (!readAtFile) return false;
    strlcpy(readAtPath, path, sizeof readAtPath);
  }
  if (!readAtFile.seek(offset)) return false;
  return readAtFile.read(buf, len) == len;
}

// ─────────────────────────────────────────────
// Preferencias (mismo espacio de nombres que el firmware anterior: conserva el pomodoro)
// ─────────────────────────────────────────────
static Preferences prefs;
static bool prefsOpen = false;

static void openPrefs() {
  if (!prefsOpen) prefsOpen = prefs.begin("estudio", false);
}

int32_t prefGet(const char* key, int32_t def) {
  openPrefs();
  return prefsOpen ? prefs.getInt(key, def) : def;
}

void prefSet(const char* key, int32_t value) {
  openPrefs();
  if (prefsOpen && prefs.getInt(key, value - 1) != value) prefs.putInt(key, value);  // sin escribir si no cambia
}

// ─────────────────────────────────────────────
// Estado del sistema
// ─────────────────────────────────────────────
static const char* resetReasonEs() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "encendido";
    case ESP_RST_SW: return "reinicio";
    case ESP_RST_PANIC: return "error";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: return "vigilante";
    case ESP_RST_BROWNOUT: return "tension";
    case ESP_RST_EXT: return "boton";
    case ESP_RST_DEEPSLEEP: return "reposo";
    default: return "desconocido";
  }
}

void sysInfo(SysInfo& o) {
  memset(&o, 0, sizeof o);
  strlcpy(o.mac, WiFi.macAddress().c_str(), sizeof o.mac);
  for (char* c = o.mac; *c; c++) *c = (char)tolower((unsigned char)*c);
  strlcpy(o.fw, FW_VERSION, sizeof o.fw);
  strlcpy(o.resetReason, resetReasonEs(), sizeof o.resetReason);
  o.wifi = WiFi.status() == WL_CONNECTED;
  o.rssi = o.wifi ? WiFi.RSSI() : 0;
  strlcpy(o.ip, o.wifi ? WiFi.localIP().toString().c_str() : "", sizeof o.ip);
  strlcpy(o.host, HOSTNAME, sizeof o.host);
  device_netInfo(o);
  o.sd = sdSeen;
  o.storage = fsOk;
  struct tm t;
  o.timeValid = localNow(t);
  device_timeInfo(o);
  o.freeHeapKB = ESP.getFreeHeap() / 1024;
  o.minHeapKB = ESP.getMinFreeHeap() / 1024;
  o.uptimeSec = millis() / 1000;
  device_envInfo(o);
  o.chipTempC = temperatureRead();
}

static bool restartPending = false;
void requestRestart() { restartPending = true; }
bool device_restartPending() { return restartPending; }

#endif  // ARDUINO
