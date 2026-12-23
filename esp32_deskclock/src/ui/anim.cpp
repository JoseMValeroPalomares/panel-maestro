#include "anim.h"

#include <math.h>

namespace anim {

uint32_t now = 0, wait = IDLE, start = 0;
uint16_t epoch = 0;

void frame() {
  now = nowMs();
  wait = IDLE;
}

void enter(uint32_t delayMs) {
  epoch++;
  start = nowMs() + delayMs;
}

// Muelles muestreados de ds.css (linear(…))
static const float SPRING_T[] = {0, 0.057f, 0.194f, 0.366f, 0.543f, 0.704f, 0.837f, 0.94f, 1.011f, 1.055f, 1.078f, 1.084f,
                                 1.078f, 1.067f, 1.052f, 1.038f, 1.024f, 1.013f, 1.005f, 0.999f, 0.995f, 0.993f, 0.993f,
                                 0.993f, 0.994f, 0.996f, 1};
static const float SOFT_T[] = {0, 0.081f, 0.253f, 0.443f, 0.616f, 0.755f, 0.857f, 0.927f, 0.972f, 0.997f, 1.01f, 1.015f,
                               1.015f, 1.013f, 1.01f, 1.007f, 1.005f, 1.003f, 1.002f, 1.001f, 1, 1, 1};
static const float BOUNCE_T[] = {0, 0.078f, 0.267f, 0.503f, 0.737f, 0.936f, 1.081f, 1.169f, 1.203f, 1.197f, 1.164f, 1.118f,
                                 1.069f, 1.025f, 0.991f, 0.97f, 0.959f, 0.958f, 0.964f, 0.973f, 0.983f, 0.992f, 1, 1.005f,
                                 1.008f, 1.009f, 1};

template <int N>
static float sample(const float (&table)[N], float t) {
  const float x = t * (N - 1);
  const int i = (int)x;
  return i >= N - 1 ? table[N - 1] : table[i] + (table[i + 1] - table[i]) * (x - i);
}

float curve(Curve c, float t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  switch (c) {
    case SPRING: return sample(SPRING_T, t);
    case SOFT: return sample(SOFT_T, t);
    case BOUNCE: return sample(BOUNCE_T, t);
    default: { const float k = 1 - t; return 1 - k * k * k * k; }
  }
}

float run(uint32_t t0, uint32_t ms, Curve c) {
  const int32_t el = (int32_t)(now - t0);
  if (el >= (int32_t)ms || el < -2000) return 1;  // muy negativo: empezó hace más de 24 días
  again(0);
  return el <= 0 ? 0 : curve(c, (float)el / ms);
}

void Tween::to(float v, uint16_t ms, Curve c) {
  if (epoch_ != epoch) { snap(v); return; }  // pantalla recién abierta: ya colocado
  if (v == b_) return;
  a_ = get();
  b_ = v;
  t0_ = now;
  ms_ = ms;
  c_ = c;
}

float Tween::get() const {
  if (!ms_ || now - t0_ >= ms_) return b_;
  return a_ + (b_ - a_) * run(t0_, ms_, c_);
}

}  // namespace anim
