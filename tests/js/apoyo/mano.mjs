// Dibuja «a mano» con semilla: recorridos con pulso, lados combados, esquinas romas, inclinación y cierre que no casa.
export function azar(semilla) {
  let a = semilla;
  const u = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = (s = 1) => s * Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  return { u, n, entre: (x, y) => x + (y - x) * u(), de: (v) => v[Math.floor(u() * v.length)] };
}
const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export function densa(p, paso = 3) {
  const out = [p[0]];
  for (let i = 1; i < p.length; i++) { const k = Math.max(1, Math.round(d(p[i - 1], p[i]) / paso)); for (let j = 1; j <= k; j++) out.push([p[i - 1][0] + (p[i][0] - p[i - 1][0]) * j / k, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * j / k]); }
  return out;
}
// Pulso: temblor de baja frecuencia proporcional al tamaño + ruido del dispositivo
export function pulso(p, r, { amp = 0.018, ruido = 0.5, giro = 4 } = {}) {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), L = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2, g = (r.n(giro) * Math.PI) / 180;
  const ond = Array.from({ length: 4 }, () => [r.n(L * amp / 2), r.entre(1, 6), r.entre(0, 6.3), r.n(L * amp / 2), r.entre(0, 6.3)]);
  return p.map(([x, y], i) => {
    const t = i / (p.length || 1);
    for (const [ax, f, fx, ay, fy] of ond) { x += ax * Math.sin(f * 6.28 * t + fx); y += ay * Math.sin(f * 6.28 * t + fy); }
    const X = cx + (x - cx) * Math.cos(g) - (y - cy) * Math.sin(g), Y = cy + (x - cx) * Math.sin(g) + (y - cy) * Math.cos(g);
    return [Math.round((X + r.n(ruido)) * 10) / 10, Math.round((Y + r.n(ruido)) * 10) / 10];
  });
}
export function poligono(v, r, { romo = 0.06, cierre = 0.05 } = {}) {
  const n = v.length, k0 = Math.floor(r.u() * n), q = Array.from({ length: n }, (_, i) => v[(k0 + (r.s ? -i : i) + n * 2) % n]);
  const L = Math.max(...v.map((a) => Math.max(...v.map((b) => d(a, b)))));
  const w = q.map(([x, y]) => [x + r.n(L * 0.018), y + r.n(L * 0.018)]);
  w.push([w[0][0] + r.n(L * cierre), w[0][1] + r.n(L * cierre)]);
  const out = [w[0]];
  for (let i = 1; i < w.length - 1; i++) {
    const a = w[i - 1], b = w[i], c = w[i + 1], k = romo * r.u();
    const p1 = [b[0] + (a[0] - b[0]) * k, b[1] + (a[1] - b[1]) * k], p2 = [b[0] + (c[0] - b[0]) * k, b[1] + (c[1] - b[1]) * k];
    out.push(p1); for (const t of [0.25, 0.5, 0.75]) out.push([(1 - t) ** 2 * p1[0] + 2 * t * (1 - t) * b[0] + t * t * p2[0], (1 - t) ** 2 * p1[1] + 2 * t * (1 - t) * b[1] + t * t * p2[1]]); out.push(p2);
  }
  out.push(w[w.length - 1]);
  return densa(out);
}
export function elipse(cx, cy, rx, ry, r, { vuelta = null, giro = 0 } = {}) {
  const a0 = r.entre(0, 6.28), v = vuelta ?? r.entre(5.9, 7.1), s = r.u() < 0.5 ? 1 : -1, n = Math.round((rx + ry) * 1.2) + 12, dr = r.n(0.04);
  return Array.from({ length: n }, (_, i) => { const t = i / (n - 1), a = a0 + s * v * t, k = 1 + dr * t, x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k; return [cx + x * Math.cos(giro) - y * Math.sin(giro), cy + x * Math.sin(giro) + y * Math.cos(giro)]; });
}
