// El registro del día (Rendimiento → «Registrar» del panel), tecla 9. El panel manda los campos con sus opciones y sus
// valores (`registro_dia`, estudio/registro_placa.py); aquí se cambian y se devuelve solo lo tocado (`registro_guardar`).
// Vive en memoria: lo que se deja a medias se conserva mientras sea el mismo día y la placa no se apague.
#pragma once
#include <ArduinoJson.h>
#include <stdint.h>

namespace registro {

constexpr int MAX_FIELDS = 48, MAX_SECTIONS = 10, MAX_LISTS = 14, MAX_OPTIONS = 60;
constexpr int16_t NONE = INT16_MIN;  // campo vacío
constexpr uint32_t RETRY_MS = 5000, SAVE_MS = 12000;

enum Kind : uint8_t { OPTION, SCALE, TIME, NUMBER };
enum State : uint8_t { EMPTY, LOADING, READY, SAVING };

struct Field {
  const char *key, *label, *none, *unit;
  int16_t min, max, def, value;  // OPTION y SCALE: puesto en su lista; TIME: minutos (24:30 = 0:30)
  int16_t step;
  int8_t when;      // solo se ve si este otro campo (índice) dice algo que no sea «0»; -1 = siempre
  uint8_t section, firstOption;
  Kind kind;
  bool required, touched;
};

void open();                      // al entrar: pide el registro, o sigue con lo que se dejó a medias
void receive(JsonObjectConst m);  // registro_dia
void receiveSaved(JsonObjectConst m);
void poll();                      // en la pantalla: vuelve a pedirlo si no contesta y se cansa de esperar al guardar
State state();
bool unanswered();                // ya se ha tenido que pedir más de una vez
int32_t day();                    // de qué día es (días desde 1970)
bool saved();                     // ese día ya tenía registro
bool dirty();                     // hay algo tocado sin guardar
int count();                      // campos que se ven ahora
const Field& at(int i);
const char* section(int s);
int options(const Field& f);      // cuántas opciones tiene (OPTION y SCALE)
void valueText(const Field& f, char* out, size_t size);
// dir -1 / +1. `held`: tecla mantenida o pulsada deprisa (no llega a vaciar el campo); `fast`: a saltos grandes
void change(int i, int dir, bool held = false, bool fast = false);
void save();
struct Result { bool ok; int alerts; char error[64]; };
bool takeResult(Result& r);       // cómo acabó el último guardado (una vez)

}  // namespace registro
