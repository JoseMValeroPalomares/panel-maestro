"""El registro del día (Rendimiento → «Registrar») en la placa: tecla 9 del mando, firmware 2026.12.4.

La placa no sabe qué campos hay: se los manda el panel con sus opciones y ella solo los enseña, los cambia y devuelve lo
tocado. Añadir o cambiar un campo es cosa de este archivo, sin volver a grabar la placa. Son los del formulario de la web
(static/js/rendimiento.js, `openLog`) menos lo que habría que escribir: la nota y la hora de la caída de cada bloque, que
se conservan si ya estaban.

Placa → panel
  registro_pedir    al abrir la ventana
  registro_guardar  {fecha, valores: {campo: valor o null}}: solo lo que se ha tocado; el resto se guarda como se veía
Panel → placa
  registro_dia      {fecha, registrado, listas, secciones, campos}: relleno como en la web (lo guardado y, en lo que
                    falte, lo que dicen las rutinas, el contador y el último registro)
  registro_guardado {ok, alertas} o {ok: false, error}

Cada campo: k (clave), t (título), s (sección), c (clase: op, esc, hora, num), v (valor; no va si está vacío), d (por
dónde empieza si está vacío) y, según la clase, l (lista de opciones: v y d son su puesto) o min, max y p (paso; las horas,
en minutos, pueden pasar de 1440: 24:30 = las 0:30). x = no puede quedar vacío, n = cómo se llama el vacío, u = unidad,
si = solo se enseña cuando ese otro campo tiene un valor que no sea «0» (el «No»)."""

from __future__ import annotations

from datetime import datetime, timedelta

MAX_BLOQUES = 3  # los que caben en la placa con «otro bloque»; los demás se conservan sin enseñarse
MAX_ASIGNATURAS = 8
HORA_CAMBIO = 5  # antes de las 5:00 aún se registra el día que acaba

LISTAS = {
    "sino": [("1", "Sí"), ("0", "No")],
    "cinco": [("1", "Fatal"), ("2", "Mal"), ("3", "Normal"), ("4", "Bien"), ("5", "Genial")],
    "niebla": [("1", "Nada"), ("2", "Poca"), ("3", "Algo"), ("4", "Bastante"), ("5", "Mucha")],
    "dolor": [("0", "Nada"), ("1", "Leve"), ("2", "Medio"), ("3", "Fuerte")],
    "fuerza": [("1", "Muy suave"), ("2", "Suave"), ("3", "Media"), ("4", "Dura"), ("5", "Máxima")],
    "activacion": [("si", "Sí"), ("parcial", "Parcial"), ("no", "No")],
    "siesta": [("ninguna", "Ninguna"), ("corta", "15–20 min"), ("larga", "90 min")],
    "comida": [("baja", "Baja en azúcar"), ("alta", "Alta en azúcar")],
    "codificacion": [("codigo", "Código"), ("esquema", "Esquema"), ("problemas", "Problemas"), ("lectura", "Lectura")],
    "pausas": [("sistematico", "Sistemáticas"), ("ocasional", "Ocasionales"), ("no", "No")],
    "estado": [("funcional", "Funcional"), ("degradado", "Degradado")],
}


def _op(k, t, lista, d=0, **mas):
    return {"k": k, "t": t, "c": "op", "l": lista, "d": d, **mas}


def _esc(k, t, lista, d=2, **mas):
    return {"k": k, "t": t, "c": "esc", "l": lista, "d": d, **mas}


def _hora(k, t, desde, hasta, d, **mas):
    """Horas en «HH»: la ventana en la que tiene sentido (hasta puede pasar de 24) y por dónde se empieza."""
    return {"k": k, "t": t, "c": "hora", "min": desde * 60, "max": hasta * 60, "p": 5, "d": int(d * 60), **mas}


def _num(k, t, desde, hasta, paso, d, **mas):
    return {"k": k, "t": t, "c": "num", "min": desde, "max": hasta, "p": paso, "d": d, **mas}


ANTES = [
    ("Anoche", [
        _hora("acostarse", "Me acosté", 20, 30, 23.5),
        _hora("pantallas_off", "Apagué pantallas", 19, 29, 23),
        _hora("despertar", "Me desperté", 4, 14, 8),
        _esc("calidad_sueno", "Calidad del sueño", "cinco"),
    ]),
    ("Mañana", [
        _hora("primer_cafe", "Primer café", 5, 20, 9.5, n="No tomé"),
        _op("activacion", "Activación", "activacion"),
        _op("luz_solar", "Luz solar directa", "sino"),
    ]),
]  # fmt: skip
DESPUES = [
    ("Tarde", [
        _op("dopamina", "Ocio digital antes de 19 h", "sino", x=1),
        _hora("dopamina_hora", "¿A qué hora?", 6, 19, 16, si="dopamina"),
        _op("siesta", "Siesta", "siesta", x=1),
        _op("comida_tarde", "Comida de tarde", "comida"),
        _op("entreno", "Entreno", "sino", x=1),
        _hora("entreno_fin", "Terminé a las", 6, 24, 18, si="entreno"),
        _num("entreno_min", "Duración", 5, 300, 5, 60, u="min", si="entreno"),
        _esc("entreno_intensidad", "Intensidad", "fuerza", si="entreno"),
    ]),
    ("Cómo estás", [
        _esc("energia", "Energía", "cinco"),
        _esc("niebla", "Niebla mental", "niebla", d=0),
        _esc("dolor_cabeza", "Dolor de cabeza", "dolor", d=0),
        _esc("humor", "Humor", "cinco"),
        _num("palacio", "Palacio: recordados", 0, 200, 1, 10),
        _num("palacio_de", "Palacio: de cuántos", 1, 200, 1, 10),
    ]),
]  # fmt: skip
CAMPOS_DIA = {c["k"] for _, campos in ANTES + DESPUES for c in campos}
# Lo que el formulario de la web enseña marcado aunque nadie lo haya dicho
POR_DEFECTO = {"dopamina": 0, "siesta": "ninguna", "entreno": 0}
CAMPOS_BLOQUE = ("asignatura", "minutos", "recall", "codificacion", "pausas", "estado")


def _bloque(pre: str, **mas) -> list[dict]:
    return [
        _num(f"{pre}.minutos", "Minutos", 5, 600, 5, 50, u="min", n="Quitar bloque", **mas),
        _op(f"{pre}.recall", "Recall previo", "sino", x=1, **mas),
        _op(f"{pre}.codificacion", "Codificación", "codificacion", 2, x=1, **mas),
        _op(f"{pre}.pausas", "Pausas cortas", "pausas", 1, x=1, **mas),
        _op(f"{pre}.estado", "Estado cognitivo", "estado", x=1, **mas),
    ]


def _corta(texto: str, n: int) -> str:
    return texto if len(texto) <= n else texto[: n - 1].rstrip() + "…"


def _valor(campo: dict, v, listas: dict) -> dict:
    """El campo con su valor como lo entiende la placa (puesto en la lista, minutos o número)."""
    c = dict(campo)
    if v is None or v == "":
        return c
    if c["c"] in ("op", "esc"):
        puestos = [o[0] for o in listas[c["l"]]]
        clave = str(int(v)) if isinstance(v, bool) else str(v)
        if clave in puestos:
            c["v"] = puestos.index(clave)
    elif c["c"] == "hora":
        m = int(v[:2]) * 60 + int(v[3:5])
        if m < c["min"] and m + 1440 <= c["max"]:
            m += 1440
        # una hora escrita en la web fuera de la ventana normal: la ventana se abre hasta ella
        c["v"], c["min"], c["max"] = m, min(c["min"], m // 5 * 5), max(c["max"], m)
    else:
        c["v"], c["min"], c["max"] = int(v), min(c["min"], int(v)), max(c["max"], int(v))
    return c


def dia_a_registrar(ahora: datetime | None = None) -> str:
    return ((ahora or datetime.now()) - timedelta(hours=HORA_CAMBIO)).date().isoformat()


def _leer(fecha: str) -> tuple[dict, list[dict], dict]:
    """Lo que enseña el formulario de ese día: valores, bloques de estudio y la respuesta entera de la API."""
    from app.rendimiento import api_dia

    d = api_dia(fecha)
    reg = d["registro"] or {}
    sug = d["sugerencia"]
    valores = {}
    for k in CAMPOS_DIA:
        valores[k] = next((x for x in (reg.get(k), sug.get(k), POR_DEFECTO.get(k)) if x is not None), None)
    bloques = reg.get("bloques") or [
        {"asignatura": b["asignatura"], "minutos": b["minutos"], "recall": d["recall"]} for b in d["bloques_propuestos"]
    ]
    return valores, bloques, d


def _valor_bloque(b: dict, k: str):
    defecto = {"recall": 0, "codificacion": "problemas", "pausas": "ocasional", "estado": "funcional"}
    v = b.get(k)
    return defecto.get(k) if v is None else v


def registro_payload(fecha: str) -> tuple[dict, list[dict]]:
    """El mensaje `registro_dia` y los bloques que enseña (al guardar, `b0` es el primero de esos)."""
    valores, bloques, d = _leer(fecha)
    listas = dict(LISTAS)
    grupos = [(t, [(c, valores[c["k"]]) for c in campos]) for t, campos in ANTES]
    for i, b in enumerate(bloques[:MAX_BLOQUES]):
        campos = [(c, _valor_bloque(b, c["k"].split(".")[1])) for c in _bloque(f"b{i}")]
        grupos.append((f"Estudio · {_corta(b['asignatura'], 22)}", campos))
    if d["asignaturas"]:
        listas["asig"] = [(a, _corta(a, 18)) for a in d["asignaturas"][:MAX_ASIGNATURAS]]
        nuevo = {"minutos": 50, "recall": d["recall"]}
        campos = [(_op("nuevo.asignatura", "Asignatura", "asig", n="Ninguno"), None)]
        for c in _bloque("nuevo", si="nuevo.asignatura"):
            campos.append((c, _valor_bloque(nuevo, c["k"].split(".")[1])))
        grupos.append(("Otro bloque de estudio" if bloques else "Bloque de estudio", campos))
    grupos += [(t, [(c, valores[c["k"]]) for c in campos]) for t, campos in DESPUES]
    out = [
        {**_valor(c, v, listas), "s": s}
        for s, (_, campos) in enumerate(grupos)
        for c, v in campos
    ]  # fmt: skip
    usadas = {c["l"] for c in out if "l" in c}
    return {
        "type": "registro_dia",
        "fecha": fecha,
        "registrado": bool(d["registro"]),
        "listas": {k: v for k, v in listas.items() if k in usadas},
        "secciones": [t for t, _ in grupos],
        "campos": out,
    }, bloques


def guardar(fecha: str, tocado: dict, vistos: list[dict] | None = None) -> dict:
    """Guarda lo tocado en la placa sobre lo que se veía, como el «Guardar» de la web. `vistos` son los bloques que se
    mandaron: si el contador ha sumado otro entre medias, `b0` sigue siendo el que se veía."""
    from fastapi import HTTPException

    from app.rendimiento import sumar_al_dia

    try:
        valores, bloques, d = _leer(fecha)
        de_bloques = {k: v for k, v in tocado.items() if "." in k}
        if vistos is not None and de_bloques:
            bloques = vistos
        bloques = [dict(b) for b in bloques]
        nuevo = {"minutos": 50, "recall": d["recall"]}
        for clave, v in de_bloques.items():
            pre, k = clave.split(".", 1)
            if k not in CAMPOS_BLOQUE:
                continue
            if pre == "nuevo":
                nuevo[k] = v
            elif pre[:1] == "b" and pre[1:].isdigit() and int(pre[1:]) < len(bloques) and k != "asignatura":
                bloques[int(pre[1:])][k] = v
        if nuevo.get("asignatura"):
            bloques.append(nuevo)
        # minutos vacíos = «Quitar bloque»; un campo vacío toma su valor por defecto
        bloques = [
            {k: v for k, v in b.items() if v is not None and k in (*CAMPOS_BLOQUE, "caida")}
            for b in bloques
            if b.get("minutos")
        ]
        valores = {k: v for k, v in valores.items() if v is not None}
        valores.update({k: v for k, v in tocado.items() if k in CAMPOS_DIA})
        r = sumar_al_dia(fecha, valores, bloques)
    except HTTPException as e:
        return {"type": "registro_guardado", "fecha": fecha, "ok": False, "error": str(e.detail)}
    return {"type": "registro_guardado", "fecha": fecha, "ok": True, "alertas": len(r["alertas"])}
