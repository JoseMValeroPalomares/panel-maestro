#include "scene.h"

#include <math.h>
#include <string.h>

#pragma GCC optimize("O3")

// ─────────────────────────────────────────────
// Rect
// ─────────────────────────────────────────────
Rect Rect::intersect(const Rect& o) const {
  const int x0 = x > o.x ? x : o.x, y0 = y > o.y ? y : o.y;
  const int x1 = right() < o.right() ? right() : o.right();
  const int y1 = bottom() < o.bottom() ? bottom() : o.bottom();
  return Rect{(int16_t)x0, (int16_t)y0, (int16_t)(x1 - x0), (int16_t)(y1 - y0)};
}

Rect Rect::unite(const Rect& o) const {
  if (empty()) return o;
  if (o.empty()) return *this;
  const int x0 = x < o.x ? x : o.x, y0 = y < o.y ? y : o.y;
  const int x1 = right() > o.right() ? right() : o.right();
  const int y1 = bottom() > o.bottom() ? bottom() : o.bottom();
  return Rect{(int16_t)x0, (int16_t)y0, (int16_t)(x1 - x0), (int16_t)(y1 - y0)};
}

static const Rect SCREEN = {0, 0, SCREEN_WIDTH, SCREEN_HEIGHT};

// ─────────────────────────────────────────────
// Huella (FNV-1a) de cada elemento, para saber qué ha cambiado
// ─────────────────────────────────────────────
static inline uint32_t mix(uint32_t h, uint32_t v) { return (h ^ v) * 16777619u ^ (h >> 15); }
static inline uint32_t mix2(uint32_t h, int a, int b) { return mix(h, (uint32_t)(uint16_t)a << 16 | (uint16_t)b); }

// ─────────────────────────────────────────────
// Construcción
// ─────────────────────────────────────────────
void Scene::reset(uint16_t baseColor) {
  count_ = glyphCount_ = 0;
  overflow_ = false;
  baseColor_ = baseColor2_ = baseColor;
  baseFn_ = nullptr;
  baseCtx_ = nullptr;
  baseVer_ = 0;
  plain();
}

Prim* Scene::add(Prim::Kind k, const Rect& box) {
  const Rect vis = box.intersect(clip_).intersect(SCREEN);
  if (vis.empty() || !op_) return nullptr;
  if (count_ >= MAX_PRIMS) { overflow_ = true; return nullptr; }
  Prim& p = prims_[count_++];
  memset(&p, 0, sizeof p);
  p.kind = k;
  p.alpha = op_;
  p.box = box;
  p.vis = vis;
  return &p;
}

void Scene::finish(Prim& p) {
  uint32_t h = 2166136261u;
  h = mix(h, (uint32_t)p.kind | (uint32_t)p.alpha << 8 | (uint32_t)p.radius << 16 | (uint32_t)p.border << 24);
  h = mix2(h, p.color, p.color2);
  h = mix2(h, p.box.x, p.box.y);
  h = mix2(h, p.box.h, p.flags | p.scale << 8);
  if (p.kind == Prim::TEXT) {
    for (int i = 0; i < p.glyphCount; i++) {
      const PlacedGlyph& g = glyphs_[p.glyphStart + i];
      h = mix(mix2(h, g.x, g.y), (uint32_t)(uintptr_t)g.g);
    }
  } else if (p.kind != Prim::RECT) {
    h = mix2(h, p.cx, p.cy);
    h = mix2(h, p.rOuter, p.rInner);
    h = mix(mix2(h, p.a0, p.imgW), (uint32_t)(uintptr_t)p.img);
    h = mix(h, p.version);
  }
  p.key = h;
  h = mix2(h, p.box.w, p.a1);
  h = mix2(h, p.vis.x, p.vis.y);
  p.hash = mix2(h, p.vis.w, p.vis.h);
}

static inline uint8_t mul8(uint8_t a, uint8_t b) { return (uint8_t)((a * b + 127) / 255); }
static uint8_t clampRadius(int r, int w, int h) { return (uint8_t)(r * 2 > w ? w / 2 : r * 2 > h ? h / 2 : r); }

void Scene::rect(int x, int y, int w, int h, int r, uint16_t color, uint8_t alpha) {
  if (w <= 0 || h <= 0 || !alpha) return;
  Prim* p = add(Prim::RECT, Rect{(int16_t)(x + dx_), (int16_t)(y + dy_), (int16_t)w, (int16_t)h});
  if (!p) return;
  p->color = color;
  p->alpha = mul8(op_, alpha);
  p->radius = clampRadius(r, w, h);
  finish(*p);
}

void Scene::stroke(int x, int y, int w, int h, int r, uint16_t color, int width, uint8_t alpha) {
  if (w <= 0 || h <= 0) return;
  Prim* p = add(Prim::RECT, Rect{(int16_t)(x + dx_), (int16_t)(y + dy_), (int16_t)w, (int16_t)h});
  if (!p) return;
  p->color = color;
  p->alpha = mul8(op_, alpha);
  p->border = (uint8_t)width;
  p->radius = clampRadius(r, w, h);
  finish(*p);
}

void Scene::gradient(int x, int y, int w, int h, uint16_t top, uint16_t bottom, int r) {
  if (w <= 0 || h <= 0) return;
  Prim* p = add(Prim::RECT, Rect{(int16_t)(x + dx_), (int16_t)(y + dy_), (int16_t)w, (int16_t)h});
  if (!p) return;
  p->color = top;
  p->color2 = bottom;
  p->flags = GRADIENT;
  p->radius = clampRadius(r, w, h);
  finish(*p);
}

int Scene::text(int x, int y, const Font& f, uint16_t color, const char* s, Align align, size_t len) {
  if (!s) return 0;
  const int w = textWidth(f, s, len);
  if (align == ALIGN_CENTER) x -= w / 2;
  else if (align == ALIGN_RIGHT) x -= w;
  x += dx_;
  y += dy_;
  // La caja lleva margen: la tinta puede asomar de la línea (tildes, «g»); luego se ajusta a la real
  Prim* p = add(Prim::TEXT, Rect{(int16_t)(x - 8), (int16_t)(y - 8), (int16_t)(w + 16), (int16_t)(f.lineHeight() + 16)});
  if (!p) return w;
  p->color = color;
  p->font = &f;
  p->glyphStart = (uint16_t)glyphCount_;
  const char* end = len == (size_t)-1 ? nullptr : s + len;
  int pen = x << 4;  // en 1/16 de píxel
  Rect ink = {0, 0, 0, 0};
  while (*s && (!end || s < end)) {
    const uint32_t cp = utf8Next(s);
    if (cp == '\n') continue;
    const Glyph* g = fontGlyph(f, cp);
    if (!g) continue;
    if (g->w && g->h) {
      if (glyphCount_ >= MAX_GLYPHS) { overflow_ = true; break; }
      PlacedGlyph& pg = glyphs_[glyphCount_++];
      pg.g = g;
      pg.x = (int16_t)(((pen + 8) >> 4) + g->x);
      pg.y = (int16_t)(y + g->y);
      ink = ink.unite(Rect{pg.x, pg.y, (int16_t)g->w, (int16_t)g->h});
    }
    pen += g->adv;
  }
  p->glyphCount = (uint16_t)(glyphCount_ - p->glyphStart);
  p->box = ink;
  p->vis = ink.intersect(p->vis);
  if (p->vis.empty()) { glyphCount_ = p->glyphStart; count_--; return w; }  // espacios, o fuera del recorte
  finish(*p);
  return w;
}

int Scene::textFit(int x, int y, int maxW, const Font& f, uint16_t color, const char* s, Align align) {
  char buf[200];
  ellipsize(f, s ? s : "", maxW, buf, sizeof buf);
  return text(x, y, f, color, buf, align);
}

int Scene::paragraph(int x, int y, int maxW, const Font& f, uint16_t color, const char* s, int maxLines, int lineGap,
                     Align align) {
  TextLine lines[12];
  char tail[200];
  if (maxLines > 12) maxLines = 12;
  const int n = wrapText(f, s ? s : "", maxW, lines, maxLines, tail, sizeof tail);
  const int lh = f.lineHeight() + lineGap;
  const int ax = align == ALIGN_CENTER ? x + maxW / 2 : align == ALIGN_RIGHT ? x + maxW : x;
  for (int i = 0; i < n; i++) text(ax, y + i * lh, f, color, lines[i].start, align, lines[i].len);
  return n * lh;
}

void Scene::arc(int cx, int cy, int rOuter, int thickness, float startDeg, float endDeg, uint16_t color, bool roundCaps) {
  if (endDeg <= startDeg) return;
  cx += dx_;
  cy += dy_;
  Prim* p = add(Prim::ARC, Rect{(int16_t)(cx - rOuter - 1), (int16_t)(cy - rOuter - 1), (int16_t)(2 * rOuter + 2),
                                (int16_t)(2 * rOuter + 2)});
  if (!p) return;
  p->color = color;
  p->cx = (int16_t)cx; p->cy = (int16_t)cy;
  p->rOuter = (int16_t)rOuter; p->rInner = (int16_t)(rOuter - thickness);
  p->a0 = (int16_t)lroundf(startDeg * 10); p->a1 = (int16_t)lroundf(endDeg * 10);
  p->flags = roundCaps && p->a1 - p->a0 < 3600 ? ROUND_CAPS : 0;
  finish(*p);
}

void Scene::line(float x0, float y0, float x1, float y1, float width, uint16_t color) {
  x0 += dx_; x1 += dx_;
  y0 += dy_; y1 += dy_;
  const float h = width / 2 + 1;
  const int bx = (int)floorf(fminf(x0, x1) - h), by = (int)floorf(fminf(y0, y1) - h);
  const int bw = (int)ceilf(fmaxf(x0, x1) + h) - bx, bh = (int)ceilf(fmaxf(y0, y1) + h) - by;
  Prim* p = add(Prim::LINE, Rect{(int16_t)bx, (int16_t)by, (int16_t)bw, (int16_t)bh});
  if (!p) return;
  p->color = color;
  p->cx = (int16_t)lroundf(x0 * 16); p->cy = (int16_t)lroundf(y0 * 16);
  p->rOuter = (int16_t)lroundf(x1 * 16); p->rInner = (int16_t)lroundf(y1 * 16);
  p->a0 = (int16_t)lroundf(width * 16);
  finish(*p);
}

void Scene::image(int x, int y, const uint8_t* rgb, int w, int h, int scale, int radius, uint32_t version) {
  if (!rgb || w <= 0 || h <= 0) return;
  Prim* p = add(Prim::IMAGE, Rect{(int16_t)(x + dx_), (int16_t)(y + dy_), (int16_t)(w * scale), (int16_t)(h * scale)});
  if (!p) return;
  p->img = rgb;
  p->imgW = (uint16_t)w; p->imgH = (uint16_t)h;
  p->scale = (uint8_t)scale;
  p->radius = (uint8_t)radius;
  p->version = version;
  finish(*p);
}

// ─────────────────────────────────────────────
// Píxeles: mezcla de los tres canales a la vez (RGB565 repartido en 32 bits) y tramos
// ─────────────────────────────────────────────
static constexpr uint32_t SPREAD = 0x07E0F81F;
static inline uint32_t spread(uint16_t c) { return (c | (uint32_t)c << 16) & SPREAD; }
static inline uint8_t to32(int a) { return (uint8_t)((a + 4) >> 3); }  // 0-255 → 0-32
static inline uint16_t over(uint16_t bg, uint32_t fg, uint32_t a32) {
  const uint32_t b = spread(bg), r = (b + (((fg - b) * a32) >> 5)) & SPREAD;
  return (uint16_t)(r | r >> 16);
}

static inline void fillSpan(uint16_t* d, int n, uint16_t c) {
  if (n <= 0) return;
  if ((uintptr_t)d & 2) { *d++ = c; n--; }
  const uint32_t c2 = c | (uint32_t)c << 16;
  uint32_t* w = (uint32_t*)d;
  for (int i = n >> 1; i > 0; i--) *w++ = c2;
  if (n & 1) *(uint16_t*)w = c;
}

static inline void blendSpan(uint16_t* d, int n, uint32_t fg, uint32_t a32) {
  // Sobre un fondo liso (lo normal) el resultado se repite: se calcula una vez por color
  uint16_t last = 0, out = over(0, fg, a32);
  for (int i = 0; i < n; i++) {
    if (d[i] != last) { last = d[i]; out = over(last, fg, a32); }
    d[i] = out;
  }
}

// Fila de un degradado vertical con tramado ordenado de 4×4: sin él, en RGB565 se ven las bandas
static void gradientRow(uint16_t top, uint16_t bottom, int t, int tMax, int y, uint16_t out[4]) {
  static const uint8_t BAYER[4][4] = {{0, 8, 2, 10}, {12, 4, 14, 6}, {3, 11, 1, 9}, {15, 7, 13, 5}};
  int r1, g1, b1, r2, g2, b2;
  unpack565(top, r1, g1, b1);
  unpack565(bottom, r2, g2, b2);
  if (tMax < 1) tMax = 1;
  // En 1/16 de nivel, para que el tramado tenga algo que repartir
  const int r = r1 * 16 + (r2 - r1) * 16 * t / tMax, g = g1 * 16 + (g2 - g1) * 16 * t / tMax,
            b = b1 * 16 + (b2 - b1) * 16 * t / tMax;
  for (int i = 0; i < 4; i++) {
    const int d = BAYER[y & 3][i];
    const int rr = (r * 31 / 255 + d) >> 4, gg = (g * 63 / 255 + d) >> 4, bb = (b * 31 / 255 + d) >> 4;
    out[i] = (uint16_t)((rr > 31 ? 31 : rr) << 11 | (gg > 63 ? 63 : gg) << 5 | (bb > 31 ? 31 : bb));
  }
}

// Cobertura suavizada (0-255) de un rectángulo redondeado en el centro del píxel
static uint8_t roundRectCoverage(const Rect& b, int r, int px, int py) {
  if (px < b.x || px >= b.right() || py < b.y || py >= b.bottom()) return 0;
  if (r <= 0) return 255;
  const float fx = px + 0.5f, fy = py + 0.5f;
  float dx = 0, dy = 0;
  if (fx < b.x + r) dx = b.x + r - fx; else if (fx > b.right() - r) dx = fx - (b.right() - r);
  if (fy < b.y + r) dy = b.y + r - fy; else if (fy > b.bottom() - r) dy = fy - (b.bottom() - r);
  if (dx == 0 || dy == 0) return 255;
  const float c = r - sqrtf(dx * dx + dy * dy) + 0.5f;
  return c >= 1 ? 255 : c <= 0 ? 0 : (uint8_t)(c * 255);
}

// Borde de una fila de un rectángulo redondeado: cuántas columnas por lado no son macizas y su cobertura.
// Devuelve la primera columna maciza; cov[i] (0-255) vale para las columnas [from, devuelta).
static int cornerRow(const Rect& b, int r, int y, int& from, uint8_t* cov) {
  from = 0;
  float dy;
  if (y < b.y + r) dy = b.y + r - (y + 0.5f);
  else if (y >= b.bottom() - r) dy = y + 0.5f - (b.bottom() - r);
  else return 0;
  const float reach = (r + 0.5f) * (r + 0.5f) - dy * dy;
  from = reach <= 0 ? r : (int)(r - sqrtf(reach));
  if (from < 0) from = 0;
  int i = from;
  for (; i < r; i++) {
    const float dx = r - i - 0.5f, c = r - sqrtf(dx * dx + dy * dy) + 0.5f;
    if (c >= 1) break;
    cov[i] = c <= 0 ? 0 : (uint8_t)(c * 255);
  }
  return i;
}

static void drawStroke(const Prim& p, uint16_t* buf, const Rect& strip, const Rect& area) {
  const Rect inner = {(int16_t)(p.box.x + p.border), (int16_t)(p.box.y + p.border), (int16_t)(p.box.w - 2 * p.border),
                      (int16_t)(p.box.h - 2 * p.border)};
  const int ri = p.radius > p.border ? p.radius - p.border : 0;
  const uint32_t fg = spread(p.color);
  const int edge = p.radius > p.border ? p.radius : p.border;
  for (int y = area.y; y < area.bottom(); y++) {
    uint16_t* row = buf + (y - strip.y) * strip.w - strip.x;
    const bool band = y < inner.y || y >= inner.bottom();
    for (int x = area.x; x < area.right(); x++) {
      if (!band && x == p.box.x + edge && p.box.right() - edge > x) {  // el hueco del centro
        x = p.box.right() - edge;
        if (x >= area.right()) break;
      }
      const uint8_t out = roundRectCoverage(p.box, p.radius, x, y), in = roundRectCoverage(inner, ri, x, y);
      if (out > in) row[x] = over(row[x], fg, to32(mul8((uint8_t)(out - in), p.alpha)));
    }
  }
}

static void drawRect(const Prim& p, uint16_t* buf, const Rect& strip, const Rect& area) {
  if (p.border) { drawStroke(p, buf, strip, area); return; }
  const bool grad = p.flags & Scene::GRADIENT;
  const uint32_t fg = spread(p.color), a32 = to32(p.alpha);
  uint8_t cov[128];
  for (int y = area.y; y < area.bottom(); y++) {
    uint16_t* row = buf + (y - strip.y) * strip.w - strip.x;
    uint16_t g[4];
    if (grad) gradientRow(p.color, p.color2, y - p.box.y, p.box.h - 1, y, g);
    int from = 0, solid = 0;
    if (p.radius) solid = cornerRow(p.box, p.radius, y, from, cov);
    for (int i = from; i < solid; i++) {  // las dos esquinas de la fila
      const uint32_t a = to32(mul8(cov[i], p.alpha));
      const int xl = p.box.x + i, xr = p.box.right() - 1 - i;
      if (xl >= area.x && xl < area.right()) row[xl] = over(row[xl], grad ? spread(g[xl & 3]) : fg, a);
      if (xr >= area.x && xr < area.right()) row[xr] = over(row[xr], grad ? spread(g[xr & 3]) : fg, a);
    }
    const int x0 = p.box.x + solid > area.x ? p.box.x + solid : area.x;
    const int x1 = p.box.right() - solid < area.right() ? p.box.right() - solid : area.right();
    if (x1 <= x0) continue;
    if (grad) {
      if (a32 == 32) for (int x = x0; x < x1; x++) row[x] = g[x & 3];
      else for (int x = x0; x < x1; x++) row[x] = over(row[x], spread(g[x & 3]), a32);
    } else if (a32 == 32) fillSpan(row + x0, x1 - x0, p.color);
    else blendSpan(row + x0, x1 - x0, fg, a32);
  }
}

static inline float clamp01(float v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

static void drawArc(const Prim& p, uint16_t* buf, const Rect& strip, const Rect& area) {
  const float ro = p.rOuter, ri = p.rInner, rm = (ro + ri) / 2, half = (ro - ri) / 2;
  const float outHi = (ro + 0.5f) * (ro + 0.5f), outLo = (ro - 0.5f) * (ro - 0.5f);
  const float inHi = (ri + 0.5f) * (ri + 0.5f), inLo = ri > 0.5f ? (ri - 0.5f) * (ri - 0.5f) : 0;
  const bool ring = p.a1 - p.a0 >= 3600, wide = p.a1 - p.a0 > 1800, round = p.flags & Scene::ROUND_CAPS;
  constexpr float RAD = (float)M_PI / 1800;
  const float s0 = sinf(p.a0 * RAD), c0 = cosf(p.a0 * RAD), s1 = sinf(p.a1 * RAD), c1 = cosf(p.a1 * RAD);
  const uint32_t fg = spread(p.color), full = to32(p.alpha);
  for (int y = area.y; y < area.bottom(); y++) {
    uint16_t* row = buf + (y - strip.y) * strip.w - strip.x;
    const float fy = y + 0.5f - p.cy, fy2 = fy * fy;
    if (fy2 >= outHi) continue;
    // La fila corta el anillo en uno o dos tramos: el hueco del centro ni se mira
    const int xo = (int)ceilf(sqrtf(outHi - fy2)), xi = fy2 < inLo ? (int)sqrtf(inLo - fy2) : 0;
    for (int side = 0; side < (xi > 1 ? 2 : 1); side++) {
      int x0 = xi > 1 ? (side ? p.cx + xi - 1 : p.cx - xo) : p.cx - xo;
      int x1 = xi > 1 ? (side ? p.cx + xo : p.cx - xi + 1) : p.cx + xo;
      if (x0 < area.x) x0 = area.x;
      if (x1 > area.right()) x1 = area.right();
      for (int x = x0; x < x1; x++) {
        const float fx = x + 0.5f - p.cx, d2 = fx * fx + fy2;
        if (d2 >= outHi || d2 <= inLo) continue;
        float cov = 1;
        if (d2 > outLo || d2 < inHi) {
          const float d = sqrtf(d2);
          cov = clamp01(fminf(ro - d + 0.5f, d - ri + 0.5f));
        }
        if (!ring) {
          // Lado de cada radio límite (positivo = en el sentido de las agujas desde él)
          const float e0 = s0 * fy + c0 * fx, e1 = s1 * fy + c1 * fx;
          const bool inside = wide ? (e0 >= 0 || e1 <= 0) : (e0 >= 0 && e1 <= 0);
          if (!inside) {
            if (round) {
              const float ax = fx - rm * s0, ay = fy + rm * c0, bx = fx - rm * s1, by = fy + rm * c1;
              const float a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, m2 = a2 < b2 ? a2 : b2;
              if (m2 >= (half + 0.5f) * (half + 0.5f)) continue;
              cov = fminf(cov, clamp01(half - sqrtf(m2) + 0.5f));
            } else {
              const float edge = wide ? fmaxf(e0, -e1) : fminf(e0, -e1);
              cov = fminf(cov, clamp01(edge + 0.5f));
            }
          }
        }
        if (cov >= 1 && full == 32) row[x] = p.color;
        else if (cov > 0) row[x] = over(row[x], fg, to32((int)(cov * p.alpha)));
      }
    }
  }
}

static void drawLine(const Prim& p, uint16_t* buf, const Rect& strip, const Rect& area) {
  const float x0 = p.cx / 16.f, y0 = p.cy / 16.f, x1 = p.rOuter / 16.f, y1 = p.rInner / 16.f, hw = p.a0 / 32.f;
  const float dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy, inv = len2 > 0 ? 1 / len2 : 0;
  const uint32_t fg = spread(p.color);
  for (int y = area.y; y < area.bottom(); y++) {
    uint16_t* row = buf + (y - strip.y) * strip.w - strip.x;
    for (int x = area.x; x < area.right(); x++) {
      const float px = x + 0.5f - x0, py = y + 0.5f - y0, t = clamp01((px * dx + py * dy) * inv);
      const float ex = px - t * dx, ey = py - t * dy, d2 = ex * ex + ey * ey;
      if (d2 >= (hw + 0.5f) * (hw + 0.5f)) continue;
      row[x] = over(row[x], fg, to32((int)(clamp01(hw - sqrtf(d2) + 0.5f) * p.alpha)));
    }
  }
}

static void drawText(const Prim& p, const PlacedGlyph* glyphs, uint16_t* buf, const Rect& strip, const Rect& area) {
  const uint8_t* bits = p.font->bits;
  const uint32_t fg = spread(p.color);
  uint8_t lut[16];  // opacidad de cada uno de los 16 niveles del glifo
  for (int i = 0; i < 16; i++) lut[i] = to32(i * 17 * p.alpha / 255);
  for (int i = 0; i < p.glyphCount; i++) {
    const PlacedGlyph& pg = glyphs[p.glyphStart + i];
    const Glyph& g = *pg.g;
    if (pg.x >= area.right()) { if (pg.x > area.right() + 8) break; continue; }  // van de izquierda a derecha
    const Rect gb = {pg.x, pg.y, (int16_t)g.w, (int16_t)g.h};
    if (!gb.intersects(area)) continue;
    const Rect a = gb.intersect(area);
    for (int y = a.y; y < a.bottom(); y++) {
      uint16_t* d = buf + (y - strip.y) * strip.w + (a.x - strip.x);
      uint32_t idx = (uint32_t)(y - pg.y) * g.w + (uint32_t)(a.x - pg.x);
      const uint8_t* src = bits + g.offset;
      for (int n = a.w; n > 0; n--, idx++, d++) {
        const uint8_t byte = src[idx >> 1];
        if (!byte) {  // dos píxeles vacíos de golpe
          if (!(idx & 1) && n > 1) { n--; idx++; d++; }
          continue;
        }
        const uint8_t al = lut[(idx & 1) ? (byte & 0x0F) : (byte >> 4)];
        if (al == 32) *d = p.color;
        else if (al) *d = over(*d, fg, al);
      }
    }
  }
}

static void drawImage(const Prim& p, uint16_t* buf, const Rect& strip, const Rect& area) {
  uint8_t cov[128];
  const uint32_t a32 = to32(p.alpha);
  for (int y = area.y; y < area.bottom(); y++) {
    uint16_t* row = buf + (y - strip.y) * strip.w - strip.x;
    const uint8_t* src = p.img + (size_t)((y - p.box.y) / p.scale) * p.imgW * 2;
    int from = 0, solid = 0;
    if (p.radius) solid = cornerRow(p.box, p.radius, y, from, cov);
    for (int x = area.x; x < area.right(); x++) {
      const int rx = x - p.box.x, lx = p.box.w - 1 - rx, side = rx < lx ? rx : lx;
      if (side < from) continue;
      const uint8_t* s = src + (p.scale == 1 ? rx : rx / p.scale) * 2;
      const uint16_t c = (uint16_t)(s[0] << 8 | s[1]);
      const uint32_t a = side < solid ? to32(mul8(cov[side], p.alpha)) : a32;
      row[x] = a == 32 ? c : over(row[x], spread(c), a);
    }
  }
}

// ─────────────────────────────────────────────
// Composición
// ─────────────────────────────────────────────
void Scene::renderStrip(uint16_t* buf, const Rect& strip) const {
  if (baseFn_) {
    for (int y = 0; y < strip.h; y++) baseFn_(strip.y + y, strip.x, strip.w, buf + y * strip.w, baseCtx_);
  } else if (baseColor_ == baseColor2_) {
    fillSpan(buf, strip.w * strip.h, baseColor_);
  } else {
    for (int y = 0; y < strip.h; y++) {
      uint16_t g[4], *row = buf + y * strip.w;
      gradientRow(baseColor_, baseColor2_, strip.y + y, SCREEN_HEIGHT - 1, strip.y + y, g);
      for (int x = 0; x < strip.w; x++) row[x] = g[(strip.x + x) & 3];
    }
  }
  for (int i = 0; i < count_; i++) {
    const Prim& p = prims_[i];
    if (!p.vis.intersects(strip)) continue;
    const Rect area = p.vis.intersect(strip);
    switch (p.kind) {
      case Prim::RECT: drawRect(p, buf, strip, area); break;
      case Prim::ARC: drawArc(p, buf, strip, area); break;
      case Prim::TEXT: drawText(p, glyphs_, buf, strip, area); break;
      case Prim::IMAGE: drawImage(p, buf, strip, area); break;
      case Prim::LINE: drawLine(p, buf, strip, area); break;
    }
  }
}

void Scene::render(Canvas& canvas, const Rect& clipIn) const {
  const Rect clip = clipIn.intersect(SCREEN);
  if (clip.empty()) return;
  const int rows = Canvas::BUF_PX / clip.w;
  canvas.window(clip);
  for (int y = clip.y; y < clip.bottom(); y += rows) {
    const int h = clip.bottom() - y < rows ? clip.bottom() - y : rows;
    const Rect strip = {clip.x, (int16_t)y, clip.w, (int16_t)h};
    uint16_t* buf = canvas.acquire();
    renderStrip(buf, strip);
    canvas.commit(buf, strip.w * strip.h);
  }
}

// ─────────────────────────────────────────────
// Diferencias con la escena anterior
// ─────────────────────────────────────────────
static inline int area(const Rect& r) { return r.w * r.h; }
// Abrir una ventana aparte cuesta como pintar unos cientos de píxeles: si juntas no se gana mucho, juntas
static inline bool worthJoining(const Rect& a, const Rect& b) { return area(a.unite(b)) <= area(a) + area(b) + 700; }

static void addDirty(Rect* rects, int& n, Rect r) {
  r = r.intersect(SCREEN);
  if (r.empty()) return;
  for (int i = 0; i < n; i++)
    if (worthJoining(rects[i], r)) { rects[i] = rects[i].unite(r); return; }
  if (n < SceneDiff::MAX_RECTS) { rects[n++] = r; return; }
  int best = 0, bestGrow = 1 << 30;  // no caben más: con el que menos crezca
  for (int i = 0; i < n; i++) {
    const int grow = area(rects[i].unite(r)) - area(rects[i]);
    if (grow < bestGrow) { bestGrow = grow; best = i; }
  }
  rects[best] = rects[best].unite(r);
}

// El trozo de anillo entre dos ángulos (décimas de grado), con sitio para las puntas redondas
static Rect arcSlice(const Prim& p, int from, int to) {
  const float rm = (p.rOuter + p.rInner) / 2.f;
  const int half = (p.rOuter - p.rInner + 1) / 2 + 2;
  Rect r = {0, 0, 0, 0};
  auto point = [&](int a) {
    const float rad = a * (float)M_PI / 1800;
    const int x = p.cx + (int)lroundf(rm * sinf(rad)), y = p.cy - (int)lroundf(rm * cosf(rad));
    r = r.unite(Rect{(int16_t)(x - half), (int16_t)(y - half), (int16_t)(2 * half + 1), (int16_t)(2 * half + 1)});
  };
  point(from);
  for (int q = (from / 900 + 1) * 900; q < to; q += 900) point(q);  // los extremos del círculo por los que pasa
  point(to);
  return r;
}

int SceneDiff::diff(const Scene& s, Rect* out) {
  int n = 0;
  const int np = prevCount_, nc = s.count();
  if (!valid_ || s.baseKey() != prevBase_ || s.full()) {
    out[n++] = SCREEN;
  } else {
    auto replaced = [&](const Entry& old, const Prim& p) {
      if (old.hash == p.hash) return;
      const bool sameVis = !memcmp(&old.vis, &p.vis, sizeof(Rect));
      if (old.key == p.key && p.kind == Prim::ARC && sameVis && old.end != p.a1) {
        const int a = old.end < p.a1 ? old.end : p.a1, b = old.end < p.a1 ? p.a1 : old.end;
        addDirty(out, n, arcSlice(p, a, b).intersect(old.vis.unite(p.vis)));
      } else if (old.key == p.key && p.kind == Prim::RECT && !p.border && old.end != p.box.w && old.vis.x == p.vis.x &&
                 old.vis.y == p.vis.y && old.vis.h == p.vis.h) {
        const int w0 = old.end < p.box.w ? old.end : p.box.w, w1 = old.end < p.box.w ? p.box.w : old.end;
        const int x0 = p.box.x + w0 - p.radius - 1;
        addDirty(out, n, Rect{(int16_t)x0, p.box.y, (int16_t)(p.box.x + w1 - x0), p.box.h}.intersect(old.vis.unite(p.vis)));
      } else {
        addDirty(out, n, old.vis);
        addDirty(out, n, p.vis);
      }
    };
    int i = 0, j = 0;
    while (i < np && j < nc) {
      if (prev_[i].hash == s.prim(j).hash) { i++; j++; continue; }
      // ¿Cambiado, insertado o quitado? El primero que vuelva a cuadrar a pocos pasos
      int ins = 0, del = 0;
      bool found = false;
      for (int k = 1; k <= 40 && !found; k++) {
        if (i + k < np && j + k < nc && prev_[i + k].hash == s.prim(j + k).hash) { ins = del = k; found = true; }
        else if (j + k < nc && prev_[i].hash == s.prim(j + k).hash) { ins = k; found = true; }
        else if (i + k < np && prev_[i + k].hash == s.prim(j).hash) { del = k; found = true; }
      }
      if (!found) ins = del = 1;
      if (ins == del) for (int k = 0; k < ins; k++) replaced(prev_[i + k], s.prim(j + k));
      else {
        for (int k = 0; k < del; k++) addDirty(out, n, prev_[i + k].vis);
        for (int k = 0; k < ins; k++) addDirty(out, n, s.prim(j + k).vis);
      }
      i += del;
      j += ins;
    }
    for (; i < np; i++) addDirty(out, n, prev_[i].vis);
    for (; j < nc; j++) addDirty(out, n, s.prim(j).vis);
    // Al crecer, unas pueden haberse acercado a otras: segunda pasada
    int total = 0;
    for (int a = 0; a < n; a++)
      for (int b = a + 1; b < n; b++)
        if (worthJoining(out[a], out[b])) { out[a] = out[a].unite(out[b]); out[b] = out[--n]; b = a; }
    for (int a = 0; a < n; a++) total += area(out[a]);
    if (total > SCREEN_WIDTH * SCREEN_HEIGHT * 8 / 10) { n = 1; out[0] = SCREEN; }
  }
  prevCount_ = nc;
  prevBase_ = s.baseKey();
  for (int i = 0; i < nc; i++) {
    const Prim& p = s.prim(i);
    prev_[i] = Entry{p.hash, p.key, p.vis, p.kind == Prim::ARC ? p.a1 : p.box.w};
  }
  valid_ = true;
  return n;
}
