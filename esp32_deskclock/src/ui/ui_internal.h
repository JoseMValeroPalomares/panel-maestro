// Piezas compartidas por ui.cpp (gestor) y screens.cpp (lo que se dibuja).
#pragma once
#include <time.h>

#include "../gfx/scene.h"
#include "anim.h"
#include "ui.h"

namespace ui {

enum Modal : uint8_t { M_NONE, M_REVIEW, M_DAY, M_ALERT, M_CONFIRM };

struct State {
  Screen screen = CLOCK;
  Modal modal = M_NONE;
  uint32_t modalSince = 0;
  Modal leaving = M_NONE;        // la que se acaba de cerrar: se desvanece mientras ya manda la pantalla de debajo
  uint32_t leftAt = 0;
  // Última tecla: su dibujo en la línea de ayuda se enciende un momento
  int pressed = -1;
  uint32_t pressedAt = 0;
  // Calendario
  int32_t calCursor = 0;         // día seleccionado (días desde 1970)
  // Rutina de hoy
  int rutSel = 0, rutScroll = 0;  // rutScroll, en píxeles: las filas y los títulos no miden lo mismo
  int doneStep = -1;             // paso recién marcado (su ✓ se anima)
  uint32_t doneAt = 0;
  // Registro del día
  int regSel = 0, regScroll = 0;  // regScroll, en píxeles
  Screen regBack = CLOCK;        // a dónde se vuelve al cerrarlo
  // Notas
  bool notesReading = false;     // leyendo una (si no, en la lista)
  int notesSel = 0, notesScroll = 0;
  int readLine = 0, readLines = 0, readPage = 1;  // desplazamiento del texto (lo calcula el dibujo)
  // Ajustes
  int bannerDays = 2;
  bool reviewAuto = true;
  // Aviso del pomodoro
  uint8_t alertPhase = 0;        // fase que acaba de terminar
  // Aviso breve
  char toast[72] = "";
  uint32_t toastSince = 0, toastUntil = 0;
};

extern State st;

// Constructores de cada pantalla (screens.cpp)
void buildClock(Scene& s, const struct tm* now);
void buildMusic(Scene& s, const struct tm* now);
void buildCalendar(Scene& s, const struct tm* now);
void buildRutina(Scene& s, const struct tm* now);
void buildPomodoro(Scene& s, const struct tm* now);
void buildSystem(Scene& s, const struct tm* now);
void buildNotes(Scene& s, const struct tm* now);
void buildRegistro(Scene& s, const struct tm* now);
// Ventanas: `in` es cuánto han entrado (0…1; al salir, de 1 a 0)
void buildReview(Scene& s, float in);
void buildDayModal(Scene& s, float in);
void buildAlert(Scene& s, float in);
void buildConfirm(Scene& s, float in);
void buildToast(Scene& s);
void buildSplash(Scene& s);

// Medidas comunes
constexpr int MARGIN = 14;
constexpr int HINT_Y = 211;
constexpr int SLIDE_MS = 280;                                   // cambio de pantalla
constexpr int MODAL_IN_MS = 320, MODAL_OUT_MS = 140;            // ventanas
constexpr int TOAST_MS = 2600, TOAST_OUT_MS = 180;
constexpr int ORDER_COUNT = 6;
constexpr Screen SCREEN_ORDER[ORDER_COUNT] = {CLOCK, CALENDAR, RUTINA, NOTES, POMODORO, SYSTEM};
constexpr int NOTE_ROWS = 4, STEP_ROWS = 5;
// Rutina: cada una es una tarjeta con su título encima (si hay más de una). Todo en píxeles de la lista
constexpr int STEP_H = 33, GROUP_H = 25, GROUP_GAP = 7, STEPS_VIEW = STEP_ROWS * STEP_H;
bool stepsGrouped();
int stepY(int i);     // borde superior del paso i
int stepsHeight();    // alto de la lista entera
// Registro del día: las mismas medidas, con una tarjeta por sección
int fieldY(int i);
int fieldsHeight();

}  // namespace ui
