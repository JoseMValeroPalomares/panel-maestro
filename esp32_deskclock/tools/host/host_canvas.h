// Canvas del PC: guarda los píxeles en memoria y los escribe como PPM/PNG (con ImageMagick).
#pragma once
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../../src/gfx/scene.h"

class HostCanvas : public Canvas {
 public:
  uint16_t fb[SCREEN_WIDTH * SCREEN_HEIGHT];  // memoria de la pantalla (sin contar el desplazamiento)
  long pushes = 0, pixels = 0;
  int scrolled = 0;
  HostCanvas() { memset(fb, 0, sizeof fb); }
  void window(const Rect& r) override { win_ = r; at_ = 0; }
  uint16_t* acquire() override { return buf_; }
  void commit(uint16_t* buf, int px) override {
    pushes++;
    pixels += px;
    for (int i = 0; i < px; i++, at_++) fb[(win_.y + at_ / win_.w) * SCREEN_WIDTH + win_.x + at_ % win_.w] = buf[i];
  }
  void scroll(int s) override { scrolled = s; }
  // Lo que se ve de verdad, con el desplazamiento por hardware aplicado
  uint16_t seen(int x, int y) const { return fb[y * SCREEN_WIDTH + (x + scrolled) % SCREEN_WIDTH]; }
  bool savePng(const char* path) const {
    char ppm[512];
    snprintf(ppm, sizeof ppm, "%s.ppm", path);
    FILE* f = fopen(ppm, "wb");
    if (!f) return false;
    fprintf(f, "P6\n%d %d\n255\n", SCREEN_WIDTH, SCREEN_HEIGHT);
    for (int i = 0; i < SCREEN_WIDTH * SCREEN_HEIGHT; i++) {
      int r, g, b;
      unpack565(seen(i % SCREEN_WIDTH, i / SCREEN_WIDTH), r, g, b);
      unsigned char px[3] = {(unsigned char)r, (unsigned char)g, (unsigned char)b};
      fwrite(px, 1, 3, f);
    }
    fclose(f);
    char cmd[1200];
    snprintf(cmd, sizeof cmd, "magick '%s' -scale 200%% '%s' && rm -f '%s'", ppm, path, ppm);
    return system(cmd) == 0;
  }

 private:
  Rect win_ = {0, 0, 0, 0};
  int at_ = 0;
  uint16_t buf_[BUF_PX];
};
