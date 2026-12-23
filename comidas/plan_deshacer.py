"""comidas/plan_deshacer.py — mover, copiar e intercambiar platos del plan, y «Deshacer» de lo que lo cambia.

Antes de vaciar, quitar, generar, sustituir, mover o escribir encima, `guardar` deja en undo_log una instantánea de las
comidas afectadas (tipo «plan.previo»). Es un deshacer inmediato, el del aviso: no sale en la papelera, porque volver a
la semana de hace días pisaría lo planificado después. `restaurar` deja esas comidas como estaban y no toca las demás.
"""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from core import undo

from .core import SEMANA_PATTERN, _check_dia_franja, _slot_id
from .database import get_db

router = APIRouter()

TIPO = "plan.previo"


# ─────────────────────────────────────────────
# Instantánea y vuelta atrás
# ─────────────────────────────────────────────
def guardar(conn, plan_ids: list[int]) -> dict:
    """Instantánea de esas comidas. Devuelve lo que espera `undoToast` ({} si no hay ninguna)."""
    ids = list(dict.fromkeys(plan_ids))
    if not ids:
        return {}
    marcas = ",".join("?" * len(ids))
    snap = {
        "weekly_plan": undo.select(conn, "weekly_plan", f"id IN ({marcas})", ids),
        "plan_items": undo.select(conn, "plan_items", f"plan_id IN ({marcas}) ORDER BY id", ids),
        "cocinados": undo.select(conn, "cocinados", f"plan_id IN ({marcas})", ids),
    }
    return {"undo_token": undo.save(conn, TIPO, snap, count=len(ids)), "undo_db": "comidas"}


def guardar_semana(conn, semana: str, franjas: list[str], dias: list[str]) -> dict:
    """Como `guardar`, con todas las comidas de esas franjas y días (crea las celdas que falten, vacías)."""
    return guardar(conn, [_slot_id(conn, semana, d, f) for d in dias for f in franjas])


def restaurar(conn, snap: dict) -> int:
    platos = {r["id"] for r in conn.execute("SELECT id FROM meals")}  # uno borrado entre medias no vuelve
    vivas = set()
    for fila in snap["weekly_plan"]:
        meal_id = fila["meal_id"] if fila["meal_id"] in platos else None
        cur = conn.execute(
            "UPDATE weekly_plan SET meal_id=?, gramos_racion=?, rol=?, is_fixed=? WHERE id=?",
            (meal_id, fila["gramos_racion"], fila["rol"], fila["is_fixed"], fila["id"]),
        )
        if cur.rowcount:
            vivas.add(fila["id"])
            conn.execute("DELETE FROM plan_items WHERE plan_id=?", (fila["id"],))
    undo.insert_rows(
        conn, "plan_items", [r for r in snap["plan_items"] if r["plan_id"] in vivas and r["meal_id"] in platos]
    )
    for r in snap["cocinados"]:  # la marca vuelve con su plato (si no se ha quitado entre medias)
        conn.execute("UPDATE cocinados SET plan_id=?, item_id=? WHERE id=?", (r["plan_id"], r["item_id"], r["id"]))
    return len(vivas)


# ─────────────────────────────────────────────
# Mover, intercambiar y copiar
# ─────────────────────────────────────────────
def _leer(conn, plan_id: int) -> list[dict]:
    """Los platos de una comida, el principal primero, cada uno con sus marcas de cocinado."""
    fila = conn.execute("SELECT * FROM weekly_plan WHERE id=?", (plan_id,)).fetchone()
    platos = [{**dict(fila), "item_id": None}] if fila["meal_id"] else []
    for it in conn.execute("SELECT * FROM plan_items WHERE plan_id=? ORDER BY orden, id", (plan_id,)):
        platos.append({**dict(it), "item_id": it["id"]})
    out = []
    for p in platos:
        hechos = conn.execute(
            "SELECT id FROM cocinados WHERE plan_id=? AND item_id IS ?", (plan_id, p["item_id"])
        ).fetchall()
        out.append(
            {
                "meal_id": p["meal_id"],
                "gramos": p["gramos_racion"],
                "rol": p["rol"],
                "item_id": p["item_id"],
                "cocinados": [r["id"] for r in hechos],
            }
        )
    return out


def _escribir(conn, plan_id: int, platos: list[dict]) -> None:
    conn.execute("DELETE FROM plan_items WHERE plan_id=?", (plan_id,))
    principal = platos[0] if platos else {"meal_id": None, "gramos": None, "rol": None}
    conn.execute(
        "UPDATE weekly_plan SET meal_id=?, gramos_racion=?, rol=? WHERE id=?",
        (principal["meal_id"], principal["gramos"], principal["rol"], plan_id),
    )
    for orden, p in enumerate(platos):
        item_id = None
        if orden:
            item_id = conn.execute(
                "INSERT INTO plan_items (plan_id, meal_id, gramos_racion, orden, rol) VALUES (?, ?, ?, ?, ?)",
                (plan_id, p["meal_id"], p["gramos"], orden, p["rol"]),
            ).lastrowid
        for c in p["cocinados"]:
            conn.execute("UPDATE cocinados SET plan_id=?, item_id=? WHERE id=?", (plan_id, item_id, c))


class MoverIn(BaseModel):
    plan_id: int = Field(ge=1)
    item_id: int | None = Field(default=None, ge=1)  # None = el plato principal de esa comida
    semana: str = Field(pattern=SEMANA_PATTERN)
    dia: str = Field(max_length=20)
    franja: str = Field(max_length=30)
    copiar: bool = False


@router.post("/api/weekly-plan/mover")
def mover_plato(data: MoverIn):
    """Lleva un plato a otra comida (de esta semana o de otra), con su ración, su papel y su marca de cocinado.

    Si allí hay un solo plato y aquí también, se cambian el uno por el otro (con sus chinchetas); si no, se añade a los
    que ya hay. Con `copiar`, el de aquí se queda (las sobras de mañana)."""
    _check_dia_franja(data.dia, data.franja)
    with get_db() as conn:
        origen = conn.execute("SELECT * FROM weekly_plan WHERE id=?", (data.plan_id,)).fetchone()
        aqui = _leer(conn, data.plan_id) if origen else []
        plato = next((p for p in aqui if p["item_id"] == data.item_id), None)
        if plato is None:
            raise HTTPException(status_code=404, detail="Ese plato ya no está en esa comida")
        destino_id = _slot_id(conn, data.semana, data.dia, data.franja)
        if destino_id == data.plan_id:
            raise HTTPException(status_code=422, detail="El plato ya está en esa comida")
        deshacer = guardar(conn, [data.plan_id, destino_id])
        destino = conn.execute("SELECT * FROM weekly_plan WHERE id=?", (destino_id,)).fetchone()
        alli = _leer(conn, destino_id)
        otro = None
        fijar = "UPDATE weekly_plan SET is_fixed=? WHERE id=?"
        if data.copiar:
            accion = "copiado"
            _escribir(conn, destino_id, [*alli, {**plato, "cocinados": []}])
            conn.execute("INSERT INTO meal_usage_log (meal_id, semana) VALUES (?, ?)", (plato["meal_id"], data.semana))
        elif len(aqui) == 1 and len(alli) == 1:
            accion = "intercambiado"
            otro = conn.execute("SELECT nombre FROM meals WHERE id=?", (alli[0]["meal_id"],)).fetchone()["nombre"]
            _escribir(conn, data.plan_id, alli)
            _escribir(conn, destino_id, aqui)
            conn.execute(fijar, (destino["is_fixed"], data.plan_id))
            conn.execute(fijar, (origen["is_fixed"], destino_id))
        else:
            accion = "anadido" if alli else "movido"
            _escribir(conn, data.plan_id, [p for p in aqui if p is not plato])
            _escribir(conn, destino_id, [*alli, plato])
            if len(aqui) == 1:  # aquí no queda nada: la chincheta se va con el plato (o se suelta)
                conn.execute(fijar, (0, data.plan_id))
                if not alli:
                    conn.execute(fijar, (origen["is_fixed"], destino_id))
    return {"status": "success", "accion": accion, "con": otro, "plan_id": destino_id, **deshacer}
