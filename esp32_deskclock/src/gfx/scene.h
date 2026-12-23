// Escena y compositor por franjas.
//
// Cada pantalla describe lo que se ve (rectángulos redondeados, texto, arcos, imágenes) en una Scene; el compositor
// la pinta franja a franja en memoria y solo entonces la envía a la pantalla: nada se borra antes de dibujarse, así
// que no hay parpadeo, y los bordes salen suavizados. Comparando la escena con la anterior (SceneDiff) solo se
// repintan los rectángulos que han cambiado; de un arco o una barra que avanza, solo el trozo nuevo.
//
// Rendimiento: el lienzo da los búferes (dos en la placa: mientras uno viaja por DMA se pinta el otro) y todo se
// rellena por tramos; la cobertura con raíz cuadrada se calcula solo en los píxeles del borde.
#pragma once
#include <stddef.h>
#include <stdint.h>

#include "color.h"
#include "font.h"

constexpr int SCREEN_WIDTH = 320;
constexpr int SCREEN_HEIGHT = 240;

struct Rect {
  int16_t x, y, w, h;
  bool empty() const { return w <= 0 || h <= 0; }
  int right() const { return x + w; }
  int bottom() const { return y + h; }
  bool intersects(const Rect& o) const { return x < o.right() && o.x < right() && y < o.bottom() && o.y < bottom(); }
  Rect intersect(const Rect& o) const;
  Rect unite(const Rect& o) const;
};

// Destino de los píxeles: la pantalla (TFT_eSPI con DMA) o un búfer en el PC. Se abre una ventana y se le van dando
// bloques de filas completas, de arriba abajo.
class Canvas {
 public:
  static constexpr int BUF_PX = SCREEN_WIDTH * 12;
  virtual ~Canvas() {}
  virtual void window(const Rect& r) = 0;
  virtual uint16_t* acquire() = 0;                  // un búfer libre de BUF_PX píxeles
  virtual void commit(uint16_t* buf, int px) = 0;   // lo envía (puede volver antes de que acabe; el búfer es suyo)
  virtual void finish() {}                          // espera a lo que falte y suelta el bus
  // Desplazamiento por hardware: la columna d de la pantalla enseña la columna (d + s) % SCREEN_WIDTH de la memoria
  virtual void scroll(int s) {}
};

// Fondo bajo toda la escena: color liso o imagen (fondo personalizado)
typedef void (*BaseRowFn)(int y, int x, int w, uint16_t* out, void* ctx);

enum Align : uint8_t { ALIGN_LEFT, ALIGN_CENTER, ALIGN_RIGHT };

struct Prim {
  enum Kind : uint8_t { RECT, TEXT, ARC, IMAGE, LINE } kind;
  uint8_t alpha;
  Rect box;               // geometría
  Rect vis;               // lo que se ve de ella (recortada)
  uint16_t color, color2; // relleno; color inferior (degradado)
  uint8_t radius, border, flags;
  uint8_t scale;          // IMAGE
  // TEXT
  const Font* font;
  uint16_t glyphStart, glyphCount;
  // ARC (décimas de grado desde las 12 en el sentido de las agujas);
  // LINE usa cx,cy → rOuter,rInner (1/16 px) y a0 = grosor (1/16 px)
  int16_t cx, cy, rOuter, rInner, a0, a1;
  // IMAGE (RGB565 big-endian, ampliada scale veces)
  const uint8_t* img;
  uint16_t imgW, imgH;
  uint32_t version;       // cambia cuando cambia el contenido de img
  uint32_t hash;          // huella de todo
  uint32_t key;           // huella sin lo que avanza (ancho de una barra, final de un arco): repintado parcial
};

struct PlacedGlyph {
  const Glyph* g;
  int16_t x, y;  // esquina superior izquierda del mapa de bits
};

class Scene {
 public:
  static constexpr int MAX_PRIMS = 220;
  static constexpr int MAX_GLYPHS = 1100;
  enum Flags : uint8_t { GRADIENT = 1, ROUND_CAPS = 2 };

  void reset(uint16_t baseColor);
  void setBase(BaseRowFn fn, void* ctx, uint32_t version) { baseFn_ = fn; baseCtx_ = ctx; baseVer_ = version; }
  void setBaseGradient(uint16_t top, uint16_t bottom) { baseColor_ = top; baseColor2_ = bottom; }

  // Se aplican a lo que se añada después (para mover, fundir o recortar un grupo); plain() los quita
  void shift(int dx, int dy) { dx_ = (int16_t)dx; dy_ = (int16_t)dy; }
  void fade(uint8_t opacity) { op_ = opacity; }
  void clip(int x, int y, int w, int h) { clip_ = Rect{(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h}; }
  void unclip() { clip_ = Rect{0, 0, SCREEN_WIDTH, SCREEN_HEIGHT}; }
  void plain() { dx_ = dy_ = 0; op_ = 255; unclip(); }

  void rect(int x, int y, int w, int h, int r, uint16_t color, uint8_t alpha = 255);
  void stroke(int x, int y, int w, int h, int r, uint16_t color, int width = 1, uint8_t alpha = 255);
  void gradient(int x, int y, int w, int h, uint16_t top, uint16_t bottom, int r = 0);
  // Una línea de texto con su caja en (x, y) = esquina superior; devuelve el ancho
  int text(int x, int y, const Font& f, uint16_t color, const char* s, Align align = ALIGN_LEFT, size_t len = (size_t)-1);
  // Texto ajustado a maxW en hasta maxLines líneas («…» si sobra); devuelve la altura usada
  int paragraph(int x, int y, int maxW, const Font& f, uint16_t color, const char* s, int maxLines, int lineGap = 0,
                Align align = ALIGN_LEFT);
  // Texto de una línea recortado con «…» a maxW
  int textFit(int x, int y, int maxW, const Font& f, uint16_t color, const char* s, Align align = ALIGN_LEFT);
  void arc(int cx, int cy, int rOuter, int thickness, float startDeg, float endDeg, uint16_t color, bool roundCaps = true);
  void circle(int cx, int cy, int r, uint16_t color) { rect(cx - r, cy - r, 2 * r, 2 * r, r, color); }
  // Segmento con extremos redondeados (iconos: flechas, marca de hecho)
  void line(float x0, float y0, float x1, float y1, float width, uint16_t color);
  void image(int x, int y, const uint8_t* rgb565be, int w, int h, int scale, int radius, uint32_t version);

  int count() const { return count_; }
  const Prim& prim(int i) const { return prims_[i]; }
  uint32_t baseKey() const { return ((uint32_t)baseColor_ << 16 | baseColor2_) + baseVer_ * 2654435761u; }
  bool full() const { return overflow_; }

  void render(Canvas& canvas, const Rect& clip) const;

 private:
  Prim* add(Prim::Kind k, const Rect& box);  // nullptr si no se ve o no cabe
  void finish(Prim& p);
  void renderStrip(uint16_t* buf, const Rect& strip) const;

  Prim prims_[MAX_PRIMS];
  PlacedGlyph glyphs_[MAX_GLYPHS];
  int count_ = 0, glyphCount_ = 0;
  bool overflow_ = false;
  uint16_t baseColor_ = 0, baseColor2_ = 0;
  int16_t dx_ = 0, dy_ = 0;
  uint8_t op_ = 255;
  Rect clip_ = {0, 0, SCREEN_WIDTH, SCREEN_HEIGHT};
  BaseRowFn baseFn_ = nullptr;
  void* baseCtx_ = nullptr;
  uint32_t baseVer_ = 0;
};

// Recuerda la escena anterior y devuelve las zonas que han cambiado. Empareja las dos listas en orden: insertar o
// quitar un elemento en medio no da por cambiados todos los que van detrás.
class SceneDiff {
 public:
  static constexpr int MAX_RECTS = 10;
  void invalidate() { valid_ = false; }
  // Devuelve el número de rectángulos a repintar (0 = nada); si es mucho, la pantalla entera
  int diff(const Scene& s, Rect* out);

 private:
  struct Entry { uint32_t hash, key; Rect vis; int16_t end; };
  Entry prev_[Scene::MAX_PRIMS];
  int prevCount_ = 0;
  uint32_t prevBase_ = 0;
  bool valid_ = false;
};
