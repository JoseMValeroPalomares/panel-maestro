"""Letras UJI -> líneas manuscritas sintéticas en español + rasgos para la red. Los rasgos se repiten igual en JS."""

import math
import os
import re

import numpy as np

DATOS = os.environ.get("ESCRITURA_DATOS", "datos")  # carpeta con los dos archivos descargados (README.md)
UJI = os.path.join(DATOS, "ujipenchars2.txt")
LEX = os.path.join(DATOS, "es_50k.txt")
D = 0.055
LET = "abcdefghijklmnopqrstuvwxyzñáéíóúü"
EXTRA = "+=/_*#"
SIG = ".,;:?!'\"()%-@$<>¿¡ºª€"
CHARS = LET + LET.upper() + "0123456789" + SIG + EXTRA
BLANK, ESP, BAS = 0, 1, 2  # 2 = «esto no es escritura»
ID = {c: i + 3 for i, c in enumerate(CHARS)}
ID[" "] = ESP
NCL = len(CHARS) + 3


def leer():
    txt = open(UJI, encoding="utf-8", errors="replace").read().split("\n")
    W = {}
    cur = None
    for ln in txt:
        if ln.startswith("WORD"):
            _, c, who = ln.split()
            w, rep = who.rsplit("-", 1)
            esc = 1.0 if "UJI" in w else 1.52
            cur = []
            W.setdefault(w, {}).setdefault(c, []).append(cur)
        elif ln.strip().startswith("POINTS"):
            nums = (
                np.array(ln.split("#")[1].split(), dtype=np.float32).reshape(-1, 2) / esc / 520.0
            )  # 1 = altura de la x (5,2 mm)
            nums[:, 1] -= 1270 / 520.0  # línea base en y = 0
            cur.append(nums)
    return W


def linea(a, b, n=8):
    t = np.linspace(0, 1, n)[:, None]
    return (np.array(a) * (1 - t) + np.array(b) * t).astype(np.float32)


def extra(c, r):
    j = lambda s=0.08: r.gauss(0, s)
    if c == "+":
        s = [
            linea((0 + j(), -0.6 + j()), (1 + j(), -0.6 + j())),
            linea((0.5 + j(), -1.1 + j()), (0.5 + j(), -0.1 + j())),
        ]
        if r.random() < 0.5:
            s.reverse()
        return s
    if c == "=":
        return [
            linea((0 + j(), -0.8 + j(0.05)), (1 + j(), -0.8 + j(0.05))),
            linea((0 + j(), -0.4 + j(0.05)), (1 + j(), -0.4 + j(0.05))),
        ]
    if c == "/":
        a, b = (0.75 + j(), -1.6 + j()), (0 + j(), 0.15 + j())
        return [linea(a, b) if r.random() < 0.7 else linea(b, a)]
    if c == "_":
        return [linea((0, 0.1 + j(0.04)), (1.1 + j(), 0.1 + j(0.04)))]
    if c == "*":
        o = []
        for k in range(3):
            a = math.pi * k / 3 + j(0.15)
            R = 0.4
            o.append(
                linea((0.4 - R * math.cos(a), -1.1 - R * math.sin(a)), (0.4 + R * math.cos(a), -1.1 + R * math.sin(a)))
            )
        return o
    if c == "#":
        return [
            linea((0.45 + j(0.04), -1.4 + j()), (0.25 + j(0.04), 0 + j())),
            linea((0.85 + j(0.04), -1.4 + j()), (0.65 + j(0.04), 0 + j())),
            linea((0.05 + j(0.04), -0.95 + j(0.05)), (1.1 + j(), -0.95 + j(0.05))),
            linea((0 + j(0.04), -0.45 + j(0.05)), (1.05 + j(), -0.45 + j(0.05))),
        ]


class Lexico:
    def __init__(s):
        p, f = [], []
        for ln in open(LEX, encoding="utf-8"):
            w, n = ln.split()
            if re.fullmatch("[%s]+" % LET, w):
                p.append(w)
                f.append(float(n))
        s.p = p
        f = np.array(f) ** 0.45
        s.cum = np.cumsum(f / f.sum())

    def uno(s, r):
        return s.p[min(len(s.p) - 1, int(np.searchsorted(s.cum, r.random())))]


def frase(lex, r):
    k = r.random()
    if k < 0.06:
        return r.choice(CHARS)
    if k < 0.16:
        return "".join(r.choice(CHARS) for _ in range(r.randint(2, 7)))
    if k < 0.22:
        return "".join(r.choice(LET) for _ in range(r.randint(2, 8)))
    n = r.choice([1, 1, 1, 1, 2, 2, 3])
    out = []
    for _ in range(n):
        q = r.random()
        if q < 0.10:
            t = r.random()
            out.append(
                str(r.randint(0, 9999))
                if t < 0.4
                else f"{r.randint(1, 31)}/{r.randint(1, 12)}"
                if t < 0.55
                else f"{r.randint(0, 23)}:{r.randint(0, 59):02d}"
                if t < 0.7
                else f"{r.randint(0, 99)},{r.randint(0, 99)}"
                if t < 0.8
                else f"{r.randint(1, 100)}%"
                if t < 0.88
                else f"{r.randint(1, 9)}º"
                if t < 0.92
                else f"{r.randint(1, 999)}€"
                if t < 0.96
                else f"{r.randint(1, 9)}{r.choice('+-=')}{r.randint(1, 9)}"
            )
            continue
        w = lex.uno(r)
        c = r.random()
        if c < 0.10:
            w = w.upper()
        elif c < 0.30:
            w = w.capitalize()
        z = r.random()
        if z < 0.03:
            w = "¿" + w + "?"
        elif z < 0.06:
            w = "¡" + w + "!"
        elif z < 0.08:
            w = "(" + w + ")"
        elif z < 0.16:
            w += r.choice(".,;:?!")
        elif z < 0.18:
            w = '"' + w + '"'
        elif z < 0.20:
            w = "-" + w
        out.append(w)
    return " ".join(out)


MIN = set("abcdefghijklmnopqrstuvwxyzñáéíóúü")


def componer(W, quien, texto, r):
    """Coloca las letras de una misma persona en una línea; a veces enlazadas. Devuelve trazos (1 = altura de la x)."""
    g = W[quien]
    out, x = [], 0.0
    sep = r.choice([0.10, 0.16, 0.22, 0.30, 0.42])
    enlaza = r.random() < 0.30
    mezcla = r.random() < 0.12
    tam = r.uniform(0.04, 0.12)
    abierto, marcas = None, []  # trazo que sigue sin levantar el lápiz, y puntos/tildes para el final
    tardias = r.random() < 0.6
    ultimo = False
    for c in texto + " ":
        if c == " ":
            x += max(0.45, r.gauss(1.0, 0.25)) + sep
            abierto = None
            out += marcas
            marcas = []
            continue
        if c in EXTRA:
            s = extra(c, r)
        else:
            src = W[r.choice(list(W))] if mezcla and r.random() < 0.5 else g
            s = [q.copy() for q in r.choice(src[c])]
        k = math.exp(r.gauss(0, tam))
        kx = k * math.exp(r.gauss(0, 0.07))
        dy = r.gauss(0, 0.06)
        x0 = min(q[:, 0].min() for q in s)
        x1 = max(q[:, 0].max() for q in s)
        hueco = max(-0.04, r.gauss(sep, sep * 0.4)) if not (enlaza and c in MIN) else max(0.02, r.gauss(0.14, 0.07))
        for q in s:
            q[:, 0] = (q[:, 0] - x0) * kx + x + hueco
            q[:, 1] = q[:, 1] * k + dy
            if r.random() < 0.04:
                q[:] = q[::-1].copy()
        x += hueco + (x1 - x0) * kx
        if len(s) > 1 and r.random() < 0.04:
            r.shuffle(s)
        if enlaza and c in MIN and r.random() < 0.85:
            cuerpo = max(range(len(s)), key=lambda i: np.ptp(s[i][:, 0]) + np.ptp(s[i][:, 1]))
            if abierto is not None and cuerpo == 0 and s[0][0, 0] > abierto[-1][-1, 0] - 0.45:
                a, b = abierto[-1][-1], s[0][0]
                m = np.array([(a[0] + b[0]) / 2, max(a[1], b[1]) + r.uniform(-0.05, 0.12)])
                t = np.linspace(0, 1, 7)[1:-1, None]
                abierto += [((1 - t) ** 2 * a + 2 * t * (1 - t) * m + t * t * b).astype(np.float32), s[0]]
            else:
                abierto = [s[0]]
                out.append(abierto)
            resto = [q for i, q in enumerate(s) if i != 0]
            (marcas if tardias else out).extend(resto)
            if cuerpo != 0:
                abierto = None
        else:
            abierto = None
            out += s
    return [np.concatenate(q) if isinstance(q, list) else q for q in out]


def garabato(r):
    """Dibujos que no son letras: la red debe decir «no es escritura»."""
    o = []
    t = r.random()
    P = lambda a, b: np.array([[r.uniform(0, a), r.uniform(0, b)]], dtype=np.float32)
    if t < 0.3:  # línea que vaga
        for _ in range(r.choice([1, 1, 2, 3])):
            n = r.randint(30, 160)
            an = np.cumsum(np.cumsum(np.array([r.gauss(0, 0.05) for _ in range(n)]))) + r.uniform(0, 6)
            p = np.cumsum(np.stack([np.cos(an), np.sin(an)], 1) * 0.12, 0) + P(2, 2)
            o.append(p)
    elif t < 0.45:  # zigzag / rayado
        n = r.randint(7, 24)
        dx = r.uniform(0.08, 0.3)
        h = r.uniform(0.8, 2.2)
        v = [(i * dx + r.gauss(0, 0.05), (i % 2) * h + r.gauss(0, 0.15)) for i in range(n)]
        o.append(np.concatenate([linea(v[i], v[i + 1], 8) for i in range(n - 1)]))
    elif t < 0.55:  # espiral
        a = np.linspace(0, r.uniform(12, 30), 160)
        R = np.linspace(0.05, r.uniform(0.8, 1.5), 160)
        o.append(np.stack([np.cos(a) * R, np.sin(a) * R * r.uniform(0.6, 1.2)], 1))
    elif t < 0.68:  # cara
        a = np.linspace(0, 6.6, 50)
        R = 1.3
        o.append(np.stack([np.cos(a) * R, np.sin(a) * R], 1))
        for sx in (-0.45, 0.45):
            o.append(np.array([[sx, -0.35], [sx + 0.03, -0.28]]))
        b = np.linspace(0.4, 2.7, 15)
        o.append(np.stack([np.cos(b) * 0.7, np.sin(b) * 0.7], 1))
    elif t < 0.8:  # estrella
        n = r.choice([5, 5, 6, 8])
        st = 2 if n == 5 else (2 if n == 6 else 3)
        v = [
            (
                math.cos(2 * math.pi * i * st / n - 1.57) + r.gauss(0, 0.05),
                math.sin(2 * math.pi * i * st / n - 1.57) + r.gauss(0, 0.05),
            )
            for i in range(n + 1)
        ]
        o.append(np.concatenate([linea(v[i], v[i + 1], 8) for i in range(n)]))
    elif t < 0.9:  # casa / cubo
        q = [(0, 0), (1.6, 0), (1.6, 1.4), (0, 1.4), (0, 0)]
        o.append(np.concatenate([linea(q[i], q[i + 1], 8) for i in range(4)]))
        if r.random() < 0.5:
            o.append(np.concatenate([linea((-0.2, 0), (0.8, -0.9), 8), linea((0.8, -0.9), (1.8, 0), 8)]))
        else:
            o.append(np.array([(a + 0.5, b - 0.5) for a, b in q]))
            o += [linea(p, (p[0] + 0.5, p[1] - 0.5), 5) for p in q[:4]]
    else:  # muchos trazos sueltos encima unos de otros
        for _ in range(r.randint(6, 16)):
            a = P(2, 2)[0]
            o.append(linea(a, a + np.array([r.gauss(0, 0.8), r.gauss(0, 0.8)]), 8))
    return [np.asarray(q, dtype=np.float32) * r.uniform(0.8, 1.3) for q in o]


def deformar(s, r):
    """Pulso, inclinación y lo que hace el tablero: píxeles y un punto cada 2 px."""
    sh, ro, sx = r.gauss(0, 0.16), r.gauss(0, 0.03), math.exp(r.gauss(0, 0.16))
    ca, sa = math.cos(ro), math.sin(ro)
    M = np.array([[ca, -sa], [sa, ca]]) @ np.array([[sx, -sh], [0, 1]])
    esc = math.exp(r.uniform(math.log(11), math.log(60)))  # px por altura de la x
    temblor = r.choice([0, 0.15, 0.3, 0.5, 0.8])
    fa, ff, fp = r.uniform(0, 0.07), r.uniform(0.5, 1.6), r.uniform(0, 6)
    out = []
    for q in s:
        p = q @ M.T
        p = p + np.stack([fa * np.sin(p[:, 1] * ff * 2 + fp), fa * np.sin(p[:, 0] * ff + fp)], 1)
        p = p * esc
        # denso, con temblor de baja frecuencia, y luego un punto cada ≥2 px
        seg = np.hypot(*np.diff(p, axis=0).T) if len(p) > 1 else np.zeros(0)
        L = float(seg.sum())
        if L < 1:
            out.append(np.round(np.stack([p[0], p[0] + 0.1]), 1))
            continue
        paso = r.uniform(2.05, 5.5) if esc > 18 else r.uniform(2.05, 3.0)
        n = max(2, int(L / paso) + 1)
        cum = np.concatenate([[0], np.cumsum(seg)])
        u = np.linspace(0, L, n)
        p = np.stack([np.interp(u, cum, p[:, 0]), np.interp(u, cum, p[:, 1])], 1)
        if temblor and n > 3:
            rs = np.random.RandomState(r.randrange(1 << 30))
            ru = rs.randn(n, 2) * temblor
            ru[1:-1] = (ru[:-2] + ru[1:-1] + ru[2:]) / 3
            p = p + ru
        out.append(np.round(p, 1))
    return out


def rasgos(trazos, minh=14.0):
    """Trazos en píxeles -> matriz (T, 9). ESPEJO EXACTO de Escritura.rasgos (static/js/escritura.js)."""
    x0 = min(float(q[:, 0].min()) for q in trazos)
    x1 = max(float(q[:, 0].max()) for q in trazos)
    y0 = min(float(q[:, 1].min()) for q in trazos)
    y1 = max(float(q[:, 1].max()) for q in trazos)
    H = max(y1 - y0, minh)
    oy = (H - (y1 - y0)) / 2
    S = []
    for i, q in enumerate(trazos):
        p = np.stack([(q[:, 0] - x0) / H, (q[:, 1] - y0 + oy) / H], 1).astype(np.float64)
        a, b = p.min(0), p.max(0)
        S.append((float(a[0] + b[0]) / 2, i, p, float(b[0] - a[0]), float(b[1] - a[1]), float(a[1] + b[1]) / 2))
    S.sort(key=lambda t: (t[0], t[1]))
    M = [(cx, cy, k) for k, (cx, _, _, w, h, cy) in enumerate(S) if h < 0.4 and w < 0.6]
    filas, fin = [], None
    for k, (cx, _, p, w, h, cy) in enumerate(S):
        seg = np.hypot(*np.diff(p, axis=0).T) if len(p) > 1 else np.zeros(0)
        L = float(seg.sum())
        n = max(2, int(math.floor(L / D + 0.5)) + 1)
        if L > 0:
            cum = np.concatenate([[0], np.cumsum(seg)])
            u = np.linspace(0, L, n)
            q = np.stack([np.interp(u, cum, p[:, 0]), np.interp(u, cum, p[:, 1])], 1)
        else:
            q = np.repeat(p[:1], n, 0)
        F = np.zeros((n, 9), dtype=np.float32)
        F[1:, 0:2] = np.diff(q, axis=0) / D
        F[:, 2] = q[:, 1] - 0.5
        F[0, 3] = 1
        if fin is not None:
            F[0, 4] = np.clip(q[0, 0] - fin[0], -2, 2)
            F[0, 5] = np.clip(q[0, 1] - fin[1], -2, 2)
        for mx, my, mk in M:
            if mk != k:
                F[(np.abs(q[:, 0] - mx) < 0.15) & (q[:, 1] - my > 0.08), 6] = 1
        F[:, 7] = min(w, 3)
        F[:, 8] = h
        fin = q[-1]
        filas.append(F)
    return np.concatenate(filas)


def muestra(W, quienes, lex, r):
    if r.random() < 0.06:
        return rasgos(deformar(garabato(r), r)), [BAS]
    t = frase(lex, r)
    s = deformar(componer(W, r.choice(quienes), t, r), r)
    return rasgos(s), [ID[c] for c in t]
