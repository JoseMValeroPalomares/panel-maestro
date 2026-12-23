"""
Registro (Rendimiento → Registro): el mes de un vistazo a partir de las rutinas. Aquí no se rellena nada a mano.

  - Hábitos = los pasos de cada rutina (o la rutina entera, si no tiene pasos), siempre los que existen: una rutina o
    un paso nuevo aparece y uno borrado desaparece. Cada uno toca los días de su regla (y los suyos propios, si el
    paso los tiene) desde el día en que se creó: una rutina de los lunes sale cuatro o cinco veces en el mes.
    Cumplimiento, rachas y minutos salen de sus marcas (routine_checks) y del contador; sin contador, un paso hecho
    cuenta su duración.
  - El periodo es el mes natural de la fecha pedida (empieza de cero cada mes); el resumen va por semanas (lunes a
    domingo, recortadas al mes).
  - Estudio: el contador con asignatura (o los bloques del registro del día, el mayor); exámenes del calendario.
  - Sueño, energía y palacio: el registro del día (botón «Registrar»).
  - Repasos: actividad_log (flashcards con su calidad, notas con recuerdo activo, notas nuevas).
  - Qué es cada paso (entreno, ajedrez, activación, luz solar, corte de pantallas, sin dopamina…) se lee de su título
    (CLASES). `deducir` usa lo mismo para rellenar solo el registro de un día (Rendimiento → «Registrar» y semáforos).

    GET /api/registro/resumen?hasta=   todo lo que pinta la pestaña
"""

import calendar as cal
import json
import re
import time
from datetime import date, datetime, timedelta

from fastapi import APIRouter, HTTPException

from app import contextos, routines
from app.calendar import TZ
from app.database import get_db

router = APIRouter(prefix="/api/registro")

MESES = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
]

# Qué mide un paso, por su título (el primero que encaje). El orden importa: «Escribir notas nuevas y crear sus
# flashcards» es «notas», no «flashcards»; «Activación mental: problemas de ajedrez» es activación, no ajedrez.
CLASES = [
    (
        "entreno",
        r"gimnasio|\bgym\b|entren|abdomen|cardio|correr|carrera|deporte|pesas|nataci|nadar|bici|yoga|calistenia",
    ),
    ("ajedrez", r"^\W*ajedrez|partida de ajedrez|jugar al ajedrez"),
    ("estudio", r"estudi"),
    ("notas", r"notas nuevas|escribir notas"),
    ("flashcards", r"flashcard|anki"),
    ("recuerdo", r"sin mirar|recuerdo activo|releer notas"),
    ("activacion", r"activaci|estiramient|flexibilidad|movilidad|ducha (de agua )?fr|medita"),
    ("luz_solar", r"\bsol\b|solar|luz natural"),
    ("cafe", r"caf[eé]"),
    ("siesta", r"siesta"),
    ("corte", r"corte de|pantallas"),
    ("limpio", r"dopamina|porno"),
    ("registro", r"registr"),
    ("palacio", r"palacio"),
]
ICONOS = {
    "entreno": "dumbbell",
    "ajedrez": "crown",
    "estudio": "graduation-cap",
    "notas": "pencil",
    "flashcards": "layers",
    "recuerdo": "book-open",
    "activacion": "zap",
    "luz_solar": "sun",
    "cafe": "coffee",
    "siesta": "bed",
    "corte": "monitor-off",
    "limpio": "shield-check",
    "registro": "notebook-pen",
    "palacio": "landmark",
}
TIPOS_ENTRENO = (("gimnasio", r"gimnasio|\bgym\b|pesas"), ("abdomen", r"abdomen"), ("cardio", r"cardio|correr|carrera"))
MANANA = r"despert|mañana|madrug"
NOCHE = r"dormir|noche|acostar"


def clase(titulo: str | None) -> str | None:
    t = (titulo or "").lower()
    return next((k for k, rx in CLASES if re.search(rx, t)), None)


def tipo_entreno(titulo: str | None) -> str:
    t = (titulo or "").lower()
    return next((k for k, rx in TIPOS_ENTRENO if re.search(rx, t)), "otro")


def log_actividad(tipo: str, ref: str | None = None, valor: int | None = None, conn=None) -> None:
    """Apunta un repaso o una escritura para contarlos por día (flashcard, nota_recuerdo, nota_nueva)."""
    fila = (date.today().isoformat(), tipo, ref, valor, time.time())
    sql = "INSERT INTO actividad_log (dia, tipo, ref, valor, at) VALUES (?, ?, ?, ?, ?)"
    if conn is not None:
        conn.execute(sql, fila)
        return
    with get_db() as c:
        c.execute(sql, fila)


# ─────────────────────────────────────────────
# Rutinas: qué toca cada día
# ─────────────────────────────────────────────


def _hhmm_min(v: str | None) -> int | None:
    if not v or len(v) < 5 or v[2] != ":":
        return None
    try:
        return int(v[:2]) * 60 + int(v[3:5])
    except ValueError:
        return None


def _hhmm(m: int) -> str:
    m %= 1440
    return f"{m // 60:02d}:{m % 60:02d}"


def icono_rutina(titulo: str | None, hora: str | None) -> str:
    t = (titulo or "").lower()
    if re.search(r"despert|madrug", t):
        return "sunrise"
    if re.search(r"mañana", t):
        return "sun"
    if re.search(r"tarde", t):
        return "sunset"
    if re.search(NOCHE, t):
        return "moon"
    m = _hhmm_min(hora)
    if m is None:
        return "repeat"
    return "sunrise" if m < 9 * 60 else "sun" if m < 14 * 60 else "sunset" if m < 20 * 60 else "moon"


def es_de_manana(r: dict) -> bool:
    m = _hhmm_min(r["hora"])
    return bool(re.search(MANANA, (r["titulo"] or "").lower())) or (m is not None and m < 12 * 60)


def es_de_noche(r: dict) -> bool:
    m = _hhmm_min(r["hora"])
    return bool(re.search(NOCHE, (r["titulo"] or "").lower())) or (m is not None and m >= 21 * 60)


def rutinas(conn) -> list[dict]:
    """Las rutinas vivas con sus unidades (los pasos; la rutina misma si no tiene). Cada unidad sabe qué días toca."""
    out = []
    for r in conn.execute(
        "SELECT * FROM inbox WHERE item_type='rutina' AND parent_id IS NULL AND status != 'done' "
        "AND COALESCE(archivada, 0) = 0 ORDER BY CASE WHEN due_time IS NULL THEN 1 ELSE 0 END, due_time, id"
    ):
        regla = routines.parse(r["repeat"])
        desde_r = routines.created_day(r)
        pasos = list(routines.steps_of(conn, r["id"]))
        filas = pasos or [r]
        rutina = {"id": r["id"], "titulo": r["content"], "hora": r["due_time"], "regla": regla, "unidades": []}
        rutina["icono"] = icono_rutina(r["content"], r["due_time"])
        for f in filas:
            c = clase(f["content"])
            rutina["unidades"].append(
                {
                    "id": f["id"],
                    "titulo": f["content"],
                    "rutina": r["id"],
                    "clase": c,
                    "icono": ICONOS.get(c or "", rutina["icono"] if not pasos else "circle-check"),
                    "duracion": f["duration_min"],
                    "hora": f["due_time"],
                    "fila": f,
                    "desde": max(desde_r, routines.created_day(f)),
                    "es_paso": bool(pasos),
                }
            )
        out.append(rutina)
    return out


def toca(r: dict, u: dict, d: date) -> bool:
    if d < u["desde"] or not routines.occurs_on(r["regla"], d):
        return False
    return not u["es_paso"] or routines.step_on(u["fila"], d)


def marcas(conn, ids: list[int], desde: str, hasta: str) -> dict[tuple[int, str], float]:
    """(item_id, día) → cuándo se marcó."""
    if not ids:
        return {}
    q = (
        f"SELECT item_id, day, at FROM routine_checks WHERE day BETWEEN ? AND ? "
        f"AND item_id IN ({','.join('?' * len(ids))})"
    )
    return {(r["item_id"], r["day"]): r["at"] or 0 for r in conn.execute(q, (desde, hasta, *ids))}


# ─────────────────────────────────────────────
# El registro de un día, deducido de las rutinas
# ─────────────────────────────────────────────


def _hora_de(ts: float | None) -> str | None:
    if not ts:
        return None
    return datetime.fromtimestamp(ts, TZ).strftime("%H:%M")


def deducir(conn, fecha: str, ahora: datetime | None = None) -> tuple[dict, dict]:
    """Lo que las rutinas marcadas dicen de un día: activación matutina, luz solar, despertar, café, siesta, entreno,
    pantallas y hora de acostarse (de la rutina de la noche anterior) y el blindaje de dopamina. Devuelve
    (valores, fuentes). Solo afirma lo que se sabe: un paso sin marcar cuenta como «no» cuando su momento ya pasó."""
    from app.contador import tiempos

    d = date.fromisoformat(fecha)
    ahora = ahora or datetime.now(TZ)
    hoy = ahora.date()
    if d > hoy:
        return {}, {}
    hora_ahora = 24 * 60 if d < hoy else ahora.hour * 60 + ahora.minute
    ayer = d - timedelta(days=1)
    rs = rutinas(conn)
    ids = [u["id"] for r in rs for u in r["unidades"]]
    hechas = marcas(conn, ids, ayer.isoformat(), fecha)
    val, src = {}, {}

    def hecho(u, dia=d):
        return (u["id"], dia.isoformat()) in hechas

    def de_clase(c, filtro=None, dia=d):
        return [
            (r, u) for r in rs if not filtro or filtro(r) for u in r["unidades"] if u["clase"] == c and toca(r, u, dia)
        ]

    # Activación matutina: los pasos de activación de las rutinas de la mañana (o todos sus pasos, si no hay)
    manana = [r for r in rs if es_de_manana(r)]
    act = de_clase("activacion", es_de_manana) or [(r, u) for r in manana for u in r["unidades"] if toca(r, u, d)]
    if act:
        n, h = len(act), sum(1 for _, u in act if hecho(u))
        nombre = "pasos de activación" if act[0][1]["clase"] == "activacion" else "pasos de la mañana"
        if h == n:
            val["activacion"] = "si"
        elif h:
            val["activacion"] = "parcial"
        elif hora_ahora >= 12 * 60:
            val["activacion"] = "no"
        if "activacion" in val:
            src["activacion"] = f"{h} de {n} {nombre}"

    # Despertar: la hora de la primera rutina de la mañana con algo marcado
    for r in manana:
        if r["hora"] and any(hecho(u) for u in r["unidades"] if toca(r, u, d)):
            val["despertar"], src["despertar"] = r["hora"], f"rutina «{r['titulo']}»"
            break

    # Luz solar
    luz = de_clase("luz_solar")
    if luz:
        if any(hecho(u) for _, u in luz):
            val["luz_solar"], src["luz_solar"] = 1, f"paso «{luz[0][1]['titulo']}»"
        elif hora_ahora >= 14 * 60:
            val["luz_solar"], src["luz_solar"] = 0, f"paso «{luz[0][1]['titulo']}» sin marcar"

    # Café: la hora del paso (o la de la marca)
    for _, u in de_clase("cafe"):
        if hecho(u):
            val["primer_cafe"] = u["hora"] or _hora_de(hechas[(u["id"], fecha)])
            src["primer_cafe"] = f"paso «{u['titulo']}»"
            break

    # Siesta
    siesta = de_clase("siesta")
    if siesta:
        u = siesta[0][1]
        if hecho(u):
            val["siesta"] = "larga" if (u["duracion"] or 0) >= 60 else "corta"
            src["siesta"] = f"paso «{u['titulo']}»"
        elif d < hoy:
            val["siesta"], src["siesta"] = "ninguna", f"paso «{u['titulo']}» sin marcar"

    # Entreno: el paso de entreno que toca ese día (minutos del contador o su duración; fin = su hora + duración,
    # o la hora a la que se marcó)
    ent = de_clase("entreno")
    if ent:
        hechos = [u for _, u in ent if hecho(u)]
        if hechos:
            mins: dict[int, int] = {}
            for e in tiempos(fecha, fecha, conn=conn)["elementos"]:
                if e["item_id"]:
                    mins[e["item_id"]] = mins.get(e["item_id"], 0) + round(e["segundos"] / 60)
            total = sum(mins.get(u["id"]) or (u["duracion"] or 0) for u in hechos)
            u = hechos[0]
            ini = _hhmm_min(u["hora"])
            fin = _hhmm(ini + (u["duracion"] or 0)) if ini is not None else _hora_de(hechas[(u["id"], fecha)])
            val["entreno"] = 1
            if total:
                val["entreno_min"] = total
            if fin:
                val["entreno_fin"] = fin
            for k in ("entreno", "entreno_min", "entreno_fin"):
                if k in val:
                    src[k] = f"paso «{u['titulo']}»"
        elif d < hoy or hora_ahora >= 22 * 60:
            val["entreno"], src["entreno"] = 0, f"paso «{ent[0][1]['titulo']}» sin marcar"

    # La noche anterior: corte de pantallas y la última marca de la rutina de la noche (= hora de acostarse)
    noche = [r for r in rs if es_de_noche(r)]
    corte = [(r, u) for r, u in de_clase("corte", es_de_noche, ayer) if hecho(u, ayer)]
    if corte:
        r, u = corte[0]
        h = u["hora"] or r["hora"] or _hora_de(hechas[(u["id"], ayer.isoformat())])
        if h:
            val["pantallas_off"], src["pantallas_off"] = h, f"paso «{u['titulo']}» de anoche"
    ultimas = [
        hechas[(u["id"], ayer.isoformat())] for r in noche for u in r["unidades"] if hecho(u, ayer) and toca(r, u, ayer)
    ]
    if ultimas:
        h = _hora_de(max(ultimas))
        m = _hhmm_min(h)
        if m is not None and (m >= 20 * 60 or m < 5 * 60):
            val["acostarse"], src["acostarse"] = h, f"última marca de «{noche[0]['titulo']}» anoche"

    # Blindaje de dopamina: el paso «sin dopamina» marcado ese día
    for _, u in de_clase("limpio"):
        if hecho(u):
            val["dopamina"], src["dopamina"] = 0, f"paso «{u['titulo']}»"
            break
    return val, src


def recall_del_dia(conn, fecha: str) -> bool:
    """¿Hubo recuerdo activo ese día? Flashcards o notas repasadas, o un paso de flashcards o recuerdo marcado."""
    if conn.execute(
        "SELECT 1 FROM actividad_log WHERE dia=? AND tipo IN ('flashcard', 'nota_recuerdo') LIMIT 1", (fecha,)
    ).fetchone():
        return True
    d = date.fromisoformat(fecha)
    rs = rutinas(conn)
    us = [u for r in rs for u in r["unidades"] if u["clase"] in ("flashcards", "recuerdo") and toca(r, u, d)]
    return bool(marcas(conn, [u["id"] for u in us], fecha, fecha))


# ─────────────────────────────────────────────
# Estudio y exámenes
# ─────────────────────────────────────────────


def _asignaturas(conn) -> list[dict]:
    out = []
    for r in conn.execute("SELECT id, codigo, nombre, color, alias FROM asignaturas WHERE archivada=0 ORDER BY orden"):
        try:
            alias = json.loads(r["alias"] or "[]")
        except ValueError:
            alias = []
        out.append(
            {"id": r["id"], "codigo": r["codigo"], "nombre": r["nombre"], "color": r["color"], "alias": alias or []}
        )
    return out


def _asig_de(conn, asigs: list[dict], sigla: str | None, asignatura_id: int | None = None) -> dict | None:
    if asignatura_id:
        return next((a for a in asigs if a["id"] == asignatura_id), None)
    s = (sigla or "").strip().lower()
    if not s:
        return None
    for a in asigs:
        if s in {(a["codigo"] or "").lower(), a["nombre"].lower(), *(x.lower() for x in a["alias"])}:
            return a
    d = contextos.detectar_asignatura(conn, sigla or "")
    return next((a for a in asigs if d and a["id"] == d["id"]), None)


def _examenes(conn, asigs: list[dict], hoy: date) -> list[dict]:
    from app.rendimiento import _examenes as eventos

    ids = {
        r["id"]: r["asignatura_id"] for r in conn.execute("SELECT id, asignatura_id FROM events WHERE kind='examen'")
    }
    out = []
    for e in eventos(conn, hoy.isoformat()):
        a = _asig_de(conn, asigs, e["sigla"], ids.get(e["id"]))
        out.append(
            {
                "id": e["id"],
                "fecha": e["fecha"],
                "dias": (date.fromisoformat(e["fecha"]) - hoy).days,
                "titulo": e["titulo"],
                "sigla": a["codigo"] if a else e["sigla"],
                "asignatura_id": a["id"] if a else None,
                "nombre": a["nombre"] if a else e["sigla"],
                "color": a["color"] if a else None,
            }
        )
    return out


def _estudio(conn, asigs: list[dict], desde: str, hasta: str) -> dict[str, dict[str, int]]:
    """Minutos de estudio por día y asignatura (código): lo medido con el contador en Universidad o los bloques del
    registro del día, lo que sea mayor (los bloques pueden ser una foto del contador: sumar contaría dos veces)."""
    from app.contador import tiempos

    bloques: dict[str, dict[str, int]] = {}
    for b in conn.execute(
        "SELECT fecha, asignatura, minutos FROM rend_bloques WHERE fecha BETWEEN ? AND ?", (desde, hasta)
    ):
        a = _asig_de(conn, asigs, b["asignatura"])
        k = a["codigo"] if a else b["asignatura"]
        dia = bloques.setdefault(b["fecha"], {})
        dia[k] = dia.get(k, 0) + b["minutos"]
    medido: dict[str, dict[str, int]] = {}
    for e in tiempos(desde, hasta)["elementos"]:
        if e["contexto"] != "universidad" and not e["asignatura_id"]:
            continue
        a = _asig_de(conn, asigs, None, e["asignatura_id"]) if e["asignatura_id"] else None
        k = a["codigo"] if a else "UNI"
        for d, seg in e["dias"].items():
            dia = medido.setdefault(d, {})
            dia[k] = dia.get(k, 0) + round(seg / 60)
    out: dict[str, dict[str, int]] = {}
    for d in set(bloques) | set(medido):
        b, m = bloques.get(d, {}), medido.get(d, {})
        out[d] = {k: max(b.get(k, 0), m.get(k, 0)) for k in set(b) | set(m) if max(b.get(k, 0), m.get(k, 0)) > 0}
    return out


def _minutos_contador(desde: str, hasta: str) -> dict[int, dict[str, int]]:
    """Minutos por paso y día: el contador y el tiempo automático (un paso puede salir varias veces, una por
    asignatura) y, en los pasos ligados a un proyecto, lo cronometrado en sus tareas."""
    from app import tiempo_auto
    from app.contador import tiempos

    out: dict[int, dict[str, int]] = {}
    for e in tiempos(desde, hasta)["elementos"]:
        if not e["item_id"]:
            continue
        dias = out.setdefault(e["item_id"], {})
        for d, s in e["dias"].items():
            dias[d] = dias.get(d, 0) + round(s / 60)
    with get_db() as conn:
        for paso, dias_p in tiempo_auto.minutos_vinculados(conn, desde, hasta).items():
            dias = out.setdefault(paso, {})
            for d, m in dias_p.items():
                dias[d] = dias.get(d, 0) + m
    return out


# ─────────────────────────────────────────────
# Resumen del mes
# ─────────────────────────────────────────────


def _racha(dias_toca: list[str], hechos: set[str], hoy: str) -> dict:
    """Racha en días que tocaban, seguidos y hechos; hoy sin hacer aún no la rompe."""
    best = run = 0
    for d in dias_toca:
        if d > hoy:
            break
        if d in hechos:
            run += 1
            best = max(best, run)
        elif d != hoy:
            run = 0
    cur = 0
    for d in reversed([x for x in dias_toca if x <= hoy]):
        if d in hechos:
            cur += 1
        elif d != hoy:
            break
    return {"actual": cur, "mejor": max(best, cur)}


def resumen(hasta: str | None = None) -> dict:
    from app import rendimiento_rules as R

    hoy_real = date.today()
    corte = date.fromisoformat(hasta) if hasta else hoy_real
    if corte > hoy_real:
        corte = hoy_real
    ini = corte.replace(day=1)
    n_dias = cal.monthrange(ini.year, ini.month)[1]
    dias = [ini + timedelta(days=i) for i in range(n_dias)]
    isos = [d.isoformat() for d in dias]
    h = corte.isoformat()

    with get_db() as conn:
        rs = rutinas(conn)
        unidades = [(r, u) for r in rs for u in r["unidades"]]
        hechas = marcas(conn, [u["id"] for _, u in unidades], isos[0], isos[-1])
        asigs = _asignaturas(conn)
        rend = {
            r["fecha"]: dict(r)
            for r in conn.execute("SELECT * FROM rend_dias WHERE fecha BETWEEN ? AND ?", (isos[0], isos[-1]))
        }
        act: dict[tuple[str, str], list] = {}
        for r in conn.execute(
            "SELECT dia, tipo, valor FROM actividad_log WHERE dia BETWEEN ? AND ?", (isos[0], isos[-1])
        ):
            act.setdefault((r["tipo"], r["dia"]), []).append(r["valor"])
        creadas: dict[str, int] = {}
        lo = datetime.combine(ini, datetime.min.time()).timestamp()
        for r in conn.execute("SELECT created_at FROM flashcards WHERE created_at >= ?", (lo,)):
            d = date.fromtimestamp(r["created_at"]).isoformat()
            creadas[d] = creadas.get(d, 0) + 1
        estudio = _estudio(conn, asigs, isos[0], h)
        examenes = _examenes(conn, asigs, hoy_real)
        # Problemas resueltos (si existe el proyecto «Problemas»): solo para el resumen semanal
        p = conn.execute("SELECT id FROM proyectos WHERE slug='problemas' OR lower(nombre)='problemas'").fetchone()
        resueltos: dict[str, int] = {}
        if p:
            for r in conn.execute(
                "SELECT l.day, COUNT(*) AS n FROM item_log l JOIN inbox i ON i.id = l.item_id "
                "WHERE l.action='done' AND l.day BETWEEN ? AND ? AND i.proyecto_id=? AND i.parent_id IS NULL "
                "GROUP BY l.day",
                (isos[0], isos[-1], p["id"]),
            ):
                resueltos[r["day"]] = r["n"]
    mins_item = _minutos_contador(isos[0], h)

    def hecho(u, d):
        return (u["id"], d) in hechas

    def minutos(u, d):
        m = mins_item.get(u["id"], {}).get(d, 0)
        return m or ((u["duracion"] or 0) if hecho(u, d) else 0)

    toca_de = {u["id"]: {d.isoformat() for d in dias if toca(r, u, d)} for r, u in unidades}

    # ── Por día ──
    por_dia = []
    for d in isos:
        futuro = d > h
        t = [(r, u) for r, u in unidades if d in toca_de[u["id"]]]
        hh = [(r, u) for r, u in t if hecho(u, d)]
        rut = {}
        for r in rs:
            tr = [u for rr, u in t if rr["id"] == r["id"]]
            rut[str(r["id"])] = {"toca": len(tr), "hechos": sum(1 for u in tr if hecho(u, d))}
        ent = [u for _, u in t if u["clase"] == "entreno"]
        aj = [u for _, u in unidades if u["clase"] == "ajedrez"]
        limpio = [u for _, u in t if u["clase"] == "limpio"]
        r = rend.get(d) or {}
        fc = act.get(("flashcard", d), [])
        rec = act.get(("nota_recuerdo", d), [])
        est = estudio.get(d, {})
        por_dia.append(
            {
                "fecha": d,
                "futuro": futuro,
                "toca": len(t),
                "hechos": len(hh),
                "pct": round(100 * len(hh) / len(t)) if t and not futuro else None,
                "rutinas": rut,
                "estudio_min": sum(est.values()),
                "estudio": est,
                "entreno": {
                    "tipo": tipo_entreno(ent[0]["titulo"]),
                    "titulo": ent[0]["titulo"],
                    "hecho": any(hecho(u, d) for u in ent),
                    "min": sum(minutos(u, d) for u in ent),
                }
                if ent
                else None,
                "ajedrez": {"hecho": any(hecho(u, d) for u in aj), "min": sum(minutos(u, d) for u in aj)}
                if aj
                else None,
                "limpio": (any(hecho(u, d) for u in limpio) if limpio else None),
                "flashcards": len(fc),
                "aciertos": round(100 * sum(1 for q in fc if (q or 0) >= 3) / len(fc)) if fc else None,
                "flashcards_nuevas": creadas.get(d, 0),
                "notas_nuevas": len(act.get(("nota_nueva", d), [])),
                "recuerdos": len(rec),
                "recuerdo_calidad": round(sum(rec) / len(rec), 1) if rec else None,
                "problemas": resueltos.get(d, 0),
                "sueno": r.get("calidad_sueno"),
                "horas_sueno": R.horas_sueno(r) if r else None,
                "energia": r.get("energia"),
                "palacio": r.get("palacio"),
                "palacio_de": r.get("palacio_de"),
                "nota": r.get("nota"),
            }
        )

    # ── Hábitos (una unidad = un paso o una rutina sin pasos): estado por día y rachas ──
    habitos = []
    for r, u in unidades:
        dias_toca = sorted(toca_de[u["id"]])
        hechos = {d for d in dias_toca if hecho(u, d)}
        estados = []
        for d in isos:
            if d > h:
                st = "futuro"
            elif d not in toca_de[u["id"]]:
                st = "libre"
            elif d in hechos:
                st = "hecho"
            else:
                st = "pendiente" if d == h else "fallo"
            estados.append(st)
        racha = _racha(dias_toca, hechos, h)
        cuenta = [d for d in dias_toca if d < h or (d == h and d in hechos)]
        habitos.append(
            {
                "id": u["id"],
                "nombre": u["titulo"],
                "rutina": r["id"],
                "rutina_titulo": r["titulo"],
                "clase": u["clase"],
                "icono": u["icono"],
                "estados": estados,
                "veces": len(dias_toca),
                "hechas": len(hechos),
                "racha": racha["actual"],
                "mejor": racha["mejor"],
                "pct": round(100 * len([d for d in cuenta if d in hechos]) / len(cuenta)) if cuenta else None,
                "minutos": sum(minutos(u, d) for d in isos if d <= h),
            }
        )

    # ── Hoy (el día pedido): las rutinas que tocan, con sus pasos para marcarlos ──
    hoy_rutinas = []
    for r in rs:
        ps = [u for u in r["unidades"] if h in toca_de[u["id"]]]
        if not ps:
            continue
        hoy_rutinas.append(
            {
                "id": r["id"],
                "titulo": r["titulo"],
                "hora": r["hora"],
                "icono": r["icono"],
                "con_pasos": ps[0]["es_paso"],
                "pasos": [
                    {"id": u["id"], "titulo": u["titulo"], "duracion": u["duracion"], "hecho": hecho(u, h)} for u in ps
                ],
            }
        )

    # ── Semanas del mes (lunes a domingo, recortadas) ──
    semanas, trozo = [], []
    for i, x in enumerate(por_dia):
        if trozo and dias[i].weekday() == 0:
            semanas.append(trozo)
            trozo = []
        trozo.append((i, x))
    if trozo:
        semanas.append(trozo)
    semanas_out = [
        _semana(n + 1, [x for _, x in w], [x for _, x in w if not x["futuro"]], habitos, w[0][0])
        for n, w in enumerate(semanas)
    ]

    pasados = [x for x in por_dia if not x["futuro"]]
    totales = {"toca": sum(x["toca"] for x in pasados), "hechos": sum(x["hechos"] for x in pasados)}
    totales["pct"] = round(100 * totales["hechos"] / totales["toca"]) if totales["toca"] else None
    por_asig: dict[str, int] = {}
    for x in por_dia:
        for k, v in x["estudio"].items():
            por_asig[k] = por_asig.get(k, 0) + v
    return {
        "mes": {
            "inicio": isos[0],
            "fin": isos[-1],
            "nombre": f"{MESES[ini.month - 1]} de {ini.year}",
            "dias": n_dias,
            "dia": corte.day,
            "actual": ini.year == hoy_real.year and ini.month == hoy_real.month,
        },
        "fecha": h,
        "examenes": examenes,
        "asignaturas": [{k: a[k] for k in ("id", "codigo", "nombre", "color")} for a in asigs],
        "estudio_asignaturas": por_asig,
        "rutinas": [{"id": r["id"], "titulo": r["titulo"], "icono": r["icono"]} for r in rs],
        "dias": por_dia,
        "habitos": habitos,
        "hoy": {"rutinas": hoy_rutinas},
        "semanas": semanas_out,
        "totales": totales,
        "hay": {
            "entreno": any(u["clase"] == "entreno" for _, u in unidades),
            "ajedrez": any(u["clase"] == "ajedrez" for _, u in unidades),
            "limpio": any(u["clase"] == "limpio" for _, u in unidades),
            "problemas": bool(p),
        },
    }


def _semana(n: int, todos: list[dict], dias: list[dict], habitos: list[dict], off: int) -> dict:
    def media(k):
        v = [x[k] for x in dias if x.get(k) is not None]
        return round(sum(v) / len(v), 1) if v else None

    def maximo(k):
        v = [x[k] for x in dias if x.get(k) is not None]
        return max(v) if v else None

    toca = sum(x["toca"] for x in dias)
    hechos = sum(x["hechos"] for x in dias)
    fc = sum(x["flashcards"] for x in dias)
    aciertos = [x["aciertos"] * x["flashcards"] for x in dias if x["aciertos"] is not None]
    ent = [x["entreno"] for x in dias if x["entreno"]]
    aj = [x["ajedrez"] for x in dias if x["ajedrez"]]
    return {
        "n": n,
        "desde": todos[0]["fecha"],
        "hasta": todos[-1]["fecha"],
        "largo": len(todos),
        "dias": len(dias),
        "pct": round(100 * hechos / toca) if toca else None,
        "estudio_min": sum(x["estudio_min"] for x in dias),
        "entreno_dias": sum(1 for e in ent if e["hecho"]),
        "entreno_toca": len(ent),
        "entreno_min": sum(e["min"] for e in ent),
        "problemas": sum(x["problemas"] for x in dias),
        "flashcards": fc,
        "aciertos": round(sum(aciertos) / fc) if fc and aciertos else None,
        "flashcards_nuevas": sum(x["flashcards_nuevas"] for x in dias),
        "notas_nuevas": sum(x["notas_nuevas"] for x in dias),
        "recuerdos": sum(x["recuerdos"] for x in dias),
        "ajedrez_sesiones": sum(1 for a in aj if a["hecho"]),
        "ajedrez_min": sum(a["min"] for a in aj),
        "sueno": media("sueno"),
        "horas_sueno": media("horas_sueno"),
        "energia": media("energia"),
        "palacio": maximo("palacio"),
        "limpios": sum(1 for x in dias if x["limpio"]),
        "limpios_toca": sum(1 for x in dias if x["limpio"] is not None),
        "habitos": [
            {
                "id": hb["id"],
                "hechos": sum(1 for s in hb["estados"][off : off + len(todos)] if s == "hecho"),
                "toca": sum(1 for s in hb["estados"][off : off + len(todos)] if s not in ("libre", "futuro")),
            }
            for hb in habitos
        ],
    }


@router.get("/resumen")
def api_resumen(hasta: str | None = None):
    if hasta:
        try:
            date.fromisoformat(hasta)
        except ValueError:
            raise HTTPException(status_code=422, detail="Fecha no válida (AAAA-MM-DD)")
    return resumen(hasta)
