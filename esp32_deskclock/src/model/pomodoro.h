// Temporizador Pomodoro (trabajo / descanso) con racha de días de estudio.
// Con el panel conectado manda el contador del panel (modo pomodoro de app/contador.py): llega `pomodoro_sync` y se
// adopta su estado; lo que se hace con el mando se avisa con `pomodoro_action` para que el panel lo aplique.
#pragma once
#include <stdint.h>

namespace pomodoro {

enum Phase : uint8_t { WORK, BREAK };
enum Run : uint8_t { STOPPED, RUNNING, PAUSED };

void load();
void tick();                 // cambia de fase al acabar (llamar siempre, en cualquier pantalla)
void toggle();               // iniciar / pausar / seguir
void reset();
void setMinutes(int workMin, int breakMin);

Phase phase();
Run run();
uint16_t workMin();
uint16_t breakMin();
uint32_t remainingSec();
uint32_t totalSec();
float progress();            // 0…1 de la fase, con decimales (el anillo avanza sin saltos)
uint32_t msToNextSecond();   // cuándo cambia la cifra (para repintar justo entonces)
uint16_t streak();
const char* motivation();
// true una vez cuando termina una fase (para avisar aunque se esté en otra pantalla)
bool takeFinished(Phase& finished);

void broadcastState();

// Estado que manda el panel: {"type":"pomodoro_sync","run":"running|paused|stopped","phase":"work|break",
//   "work_min","break_min","remaining_sec","titulo"}. Si cambia de fase en marcha, avisa como si hubiera acabado aquí.
void adopt(const char* run, const char* phase, int workMin, int breakMin, uint32_t remaining, const char* title);
const char* title();         // de qué es el pomodoro según el panel ("" si no lo dijo)
// Lo que se hizo con el mando, para el panel: {"type":"pomodoro_action","action","run_state","work_min","break_min"}
void broadcastAction(const char* action);

}  // namespace pomodoro
