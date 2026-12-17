"""Crear desde la ventana del día del calendario (Uso real, tanda 3): un solo campo y cuatro tipos.

    POST /api/calendar/dia/crear  {fecha, texto, tipo?, dry_run}

El día es el de la ventana: «examen de física 9:00 2h» va a ese día de 9 a 11. Si el texto dice otro día («jueves»),
manda el texto y la vista previa lo avisa (`otro_dia`). Sin hora, todo el día (o una tarea sin hora).
- Tipo: evento, examen, entrega o tarea. Sin elegir, el que sugiere el texto (`sugerir_tipo`: «examen», «parcial» →
  examen; «entrega», «entregar», «práctica» → entrega; si no, evento).
- Asignatura: «@gabd» como en la captura o, sin mención, por su nombre o código dentro del texto
  (`contextos.detectar_asignatura`: solo si hay una sola posible). «#proyecto» también vale.
`dry_run` devuelve la vista previa sin guardar nada (la ventana la enseña mientras se escribe)."""

from datetime import date

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from app import contextos
from app.database import get_db
from core.natural_date import describe, parse_event

router = APIRouter(prefix="/api/calendar/dia")

TIPOS = ("evento", "examen", "entrega", "tarea")
_EXAMEN = ("examen", "parcial", "recuperacion")
_ENTREGA = ("entrega", "entregar", "practica")


def sugerir_tipo(texto: str) -> str | None:
    palabras = set(contextos.fold(texto).replace(",", " ").replace(".", " ").split())
    if palabras & set(_EXAMEN):
        return "examen"
    if palabras & set(_ENTREGA):
        return "entrega"
    return None


def leer(fecha: date, texto: str) -> dict:
    """Título, inicio y fin del texto en ese día (o en el que diga el propio texto)."""
    p = parse_event(f"{texto} el {fecha.day:02d}/{fecha.month:02d}/{fecha.year}")
    otro = False
    if not p["ok"]:
        q = parse_event(texto)  # «examen jueves 9:00»: el día lo dice el texto
        if q["ok"]:
            p, otro = q, q["start"].date() != fecha
    if not p["ok"]:
        return {"titulo": texto.strip(), "all_day": True, "fecha": fecha, "start": None, "end": None, "otro_dia": False}
    return {
        "titulo": (p["title"] or texto).strip(),
        "all_day": p["all_day"],
        "fecha": p["start"].date(),
        "start": None if p["all_day"] else p["start"].strftime("%H:%M"),
        "end": None if p["all_day"] else p["end"].strftime("%H:%M"),
        "end_iso": None if p["all_day"] else p["end"].strftime("%Y-%m-%dT%H:%M"),  # puede ser el día siguiente
        "duracion": p.get("duration_min"),
        "otro_dia": otro,
        "cuando": describe(p),
    }


class CrearIn(BaseModel):
    fecha: str = Field(min_length=10, max_length=10)
    texto: str = Field(min_length=1, max_length=300)
    tipo: str | None = Field(default=None, max_length=10)
    dry_run: bool = False

    @field_validator("fecha")
    @classmethod
    def v_fecha(cls, v):
        try:
            date.fromisoformat(v)
        except ValueError:
            raise ValueError("La fecha va como AAAA-MM-DD") from None
        return v

    @field_validator("tipo")
    @classmethod
    def v_tipo(cls, v):
        if v and v not in TIPOS:
            raise ValueError(f"El tipo es uno de: {', '.join(TIPOS)}")
        return v or None


@router.post("/crear")
def api_crear(data: CrearIn):
    texto = data.texto.strip()
    ctx: dict = {}
    asignatura = proyecto = None
    if any(c in texto for c in "@#"):
        m = contextos.parse_mentions(texto)
        if m["errores"]:
            raise HTTPException(status_code=422, detail=" · ".join(m["errores"]))
        texto, asignatura, proyecto = m["text"].strip(), m["asignatura"], m["proyecto"]
    if not texto:
        raise HTTPException(status_code=422, detail="Falta el texto")
    if not asignatura and not proyecto:
        with get_db() as conn:
            asignatura = contextos.detectar_asignatura(conn, texto)
    if asignatura:
        ctx["asignatura_id"] = asignatura["id"]
    elif proyecto:
        ctx["proyecto_id"] = proyecto["id"]

    sugerido = sugerir_tipo(texto)
    tipo = data.tipo or sugerido or "evento"
    w = leer(date.fromisoformat(data.fecha), texto)
    cuando = "todo el día" if w["all_day"] else f"{w['start']}–{w['end']}"
    if tipo == "tarea" and w["all_day"]:
        cuando = "sin hora"
    out = {
        "status": "success",
        "tipo": tipo,
        "tipo_sugerido": sugerido,
        "titulo": w["titulo"],
        "fecha": w["fecha"].isoformat(),
        "otro_dia": w["otro_dia"],
        "cuando": cuando,
        # Para «Más opciones» (el editor del calendario, ya relleno)
        "start": w["fecha"].isoformat() if w["all_day"] else f"{w['fecha'].isoformat()}T{w['start']}",
        "end": w.get("end_iso"),
        "all_day": w["all_day"],
        "asignatura": {k: asignatura[k] for k in ("id", "codigo", "nombre")} if asignatura else None,
        "proyecto": {k: proyecto[k] for k in ("id", "slug", "nombre")} if proyecto else None,
    }
    if data.dry_run:
        return out
    d = w["fecha"].isoformat()
    if tipo == "tarea":
        from app.items import ItemIn, create

        extra = {"due_date": d}
        if not w["all_day"]:
            extra.update(due_time=w["start"], duration_min=w.get("duracion") or None)
        out["id"] = create(ItemIn(text=w["titulo"], type="tarea", **extra, **ctx))
        out["kind"] = "task"
    else:
        from app.calendar import EventIn, create_event

        out["id"] = create_event(
            EventIn(
                title=w["titulo"],
                start=d if w["all_day"] else f"{d}T{w['start']}",
                end=w.get("end_iso"),
                all_day=w["all_day"],
                kind=tipo,
                **ctx,
            )
        )
        out["kind"] = "event"
    return out
