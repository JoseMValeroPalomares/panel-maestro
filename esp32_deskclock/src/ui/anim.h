// Movimiento: las mismas reglas y curvas que la app (DESIGN.md «Movimiento», static/css/ds.css). Responde a una tecla
// o a un dato que cambia; en reposo no se anima nada y la placa no repinta. Lo único continuo es el ecualizador
// mientras suena música.
//
// Cada pantalla se vuelve a describir en cada fotograma, así que animar es pedir un valor intermedio:
//     static Tween y;  y.to(destino);  s.rect(x, y.get(), …);
// Mientras algún valor siga en camino, get() pide otro fotograma; cuando todos han llegado, nadie lo pide.
#pragma once
#include <stdint.h>

#include "../platform/platform.h"

namespace anim {

enum Curve : uint8_t { OUT, SPRING, SOFT, BOUNCE };  // --ease-out-expo, --spring, --spring-suave, --spring-bote

extern uint32_t now;    // hora del fotograma: la misma para todo lo que se dibuja en él
extern uint32_t wait;   // ms hasta el próximo fotograma que alguien necesita (IDLE = ninguno)
extern uint32_t start;  // cuándo entró la pantalla actual: sus animaciones de entrada cuentan desde aquí
extern uint16_t epoch;  // cambia al entrar en una pantalla: lo que se anima empieza ya colocado
constexpr uint32_t IDLE = 0xFFFFFFFF;

void frame();                      // empieza un fotograma
void enter(uint32_t delayMs = 0);  // empieza una pantalla (delayMs: lo que tarda en llegar)
inline void again(uint32_t ms) { if (ms < wait) wait = ms; }

float curve(Curve c, float t);  // t y resultado en 0…1 (los muelles se pasan y vuelven)

// Avance 0…1 de algo que empezó en t0 y dura ms; mientras no acabe, pide más fotogramas
float run(uint32_t t0, uint32_t ms, Curve c = OUT);
inline float entry(uint32_t delayMs, uint32_t ms, Curve c = OUT) { return run(start + delayMs, ms, c); }

inline int lerp(int a, int b, float t) { const float v = a + (b - a) * t; return (int)(v < 0 ? v - 0.5f : v + 0.5f); }
inline uint8_t alpha(float t) { return t <= 0 ? 0 : t >= 1 ? 255 : (uint8_t)(t * 255); }

// Un valor que viaja a su destino; si el destino cambia a mitad de camino, sale de donde esté
class Tween {
 public:
  void to(float v, uint16_t ms = 300, Curve c = SPRING);
  void snap(float v) { a_ = b_ = v; ms_ = 0; epoch_ = epoch; }
  float get() const;
  float target() const { return b_; }

 private:
  float a_ = 0, b_ = 0;
  uint32_t t0_ = 0;
  uint16_t ms_ = 0, epoch_ = 0xFFFF;
  Curve c_ = SPRING;
};

}  // namespace anim
