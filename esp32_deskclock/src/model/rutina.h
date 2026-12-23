// La rutina de hoy, como guía: la manda el panel (`rutina_dia`, estudio/dia_bridge.py) y vive solo en memoria.
// Marcar un paso es opcional: OK lo marca aquí y avisa al panel (`rutina_marcar`), que es quien lo guarda.
// Sustituye a las antiguas listas de tareas (firmware 2026.12): /listas.json se queda en la SD sin tocar.
#pragma once
#include <ArduinoJson.h>
#include <stdint.h>

namespace rutina {

constexpr int MAX_STEPS = 24, MAX_GROUPS = 8;
constexpr uint16_t NO_TIME = 0xFFFF;

struct Step {
  uint32_t id;
  char title[48];
  uint16_t start, end;  // minutos desde medianoche (NO_TIME si no tiene hora)
  bool done;
  uint8_t group;  // a qué rutina pertenece (índice en group())
};

// Cada rutina del día (Mañana, Tarde…): sus pasos van seguidos y se separan con su título
struct Group {
  char title[40];
  uint16_t start;  // NO_TIME si no tiene hora
};

// {"type":"rutina_dia","fecha":"AAAA-MM-DD","titulo","grupos":[{"t","h"}],"pasos":[{"id","t","h":"HH:MM","f":"HH:MM","ok","g"}]}
// «grupos» y «g» (el índice) son opcionales: un panel anterior no los manda y sale una sola lista
void receive(JsonObjectConst m);
bool forToday();               // hay rutina y es la de hoy (si la fecha cambió, la de ayer ya no vale)
const char* title();
int count();
const Step& at(int i);
int groupCount();              // 0 si el panel no los manda
const Group& group(int g);
int groupSteps(int g, int* done = nullptr);  // cuántos pasos tiene (y cuántos marcados)
uint16_t startOf(int i);       // la hora del paso o, en el primero de una rutina sin horas dentro, la de la rutina
int current(int nowMin);       // el paso de ahora: el que está en curso o el último que empezó; en una rutina sin horas
                               // dentro, su primer paso sin marcar; -1 si ninguno
int next(int nowMin);          // el siguiente que empieza después de ahora; -1 si no hay
bool allDone();                // todos los pasos marcados
void toggle(int i);            // marca o desmarca y manda {"type":"rutina_marcar","id","ok"}
uint32_t version();            // cambia con cada rutina nueva o marca

}  // namespace rutina
