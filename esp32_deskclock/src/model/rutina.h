// La rutina de hoy, como guía: la manda el panel (`rutina_dia`, estudio/dia_bridge.py) y vive solo en memoria.
// Marcar un paso es opcional: OK lo marca aquí y avisa al panel (`rutina_marcar`), que es quien lo guarda.
// Sustituye a las antiguas listas de tareas (firmware 2026.12): /listas.json se queda en la SD sin tocar.
#pragma once
#include <ArduinoJson.h>
#include <stdint.h>

namespace rutina {

constexpr int MAX_STEPS = 24;
constexpr uint16_t NO_TIME = 0xFFFF;

struct Step {
  uint32_t id;
  char title[48];
  uint16_t start, end;  // minutos desde medianoche (NO_TIME si no tiene hora)
  bool done;
};

// {"type":"rutina_dia","fecha":"AAAA-MM-DD","titulo","pasos":[{"id","t","h":"HH:MM","f":"HH:MM","ok"}]}
void receive(JsonObjectConst m);
bool forToday();               // hay rutina y es la de hoy (si la fecha cambió, la de ayer ya no vale)
const char* title();
int count();
const Step& at(int i);
int current(int nowMin);       // el paso de ahora: el que está en curso o, si no, el último que empezó; -1 si ninguno
int next(int nowMin);          // el siguiente que empieza después de ahora; -1 si no hay
void toggle(int i);            // marca o desmarca y manda {"type":"rutina_marcar","id","ok"}
uint32_t version();            // cambia con cada rutina nueva o marca

}  // namespace rutina
