// Eventos del calendario (exámenes, entregas, eventos), sincronizados con iCloud por el panel.
#pragma once
#include <ArduinoJson.h>
#include <stdint.h>

namespace calendar {

constexpr int MAX_EVENTS = 100;
constexpr uint16_t NO_TIME = 0xFFFF;
constexpr const char* FILE_PATH = "/eventos.json";  // mismo archivo y formato que el firmware anterior

struct Event {
  char uid[48];
  int32_t day;     // días desde 1970
  char title[64];
  char type[12];   // "evento" | "examen" | "entrega"
  uint16_t start, end;  // minutos desde medianoche; NO_TIME si es de todo el día (solo para enseñarlas: la manda el panel)
};

void load();
int count();
const Event& at(int i);  // ordenados por fecha y hora

// Las operaciones aceptan uid (preferido) o el índice de la lista que se envió (web antigua)
bool add(const char* isoDate, const char* title, const char* type);
bool update(const char* uid, int index, const char* isoDate, const char* title, const char* type);
bool remove(const char* uid, int index);
// Sustituye la lista entera por la que envía el puente de iCloud
void replaceAll(JsonArrayConst events);

int eventsOn(int32_t day, int* outIdx, int maxOut);
// Índice del primer evento desde ese día que no haya acabado ya a esa hora (minutos), o -1
int firstFrom(int32_t day, int nowMin = 0);
uint16_t colorFor(const char* type);

void broadcastList();

}  // namespace calendar
