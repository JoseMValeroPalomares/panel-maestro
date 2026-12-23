"""El día en la placa (estudio/dia_bridge.py): rutina de hoy y pomodoro del contador, en los dos sentidos."""

import asyncio
import json
from datetime import date, timedelta

import pytest

from app import contador as C
from app.database import get_db
from estudio import dia_bridge as D


@pytest.fixture(autouse=True)
def limpio(client):
    def vaciar():
        with get_db() as conn:
            conn.execute("DELETE FROM sesion_tramos")
            conn.execute("DELETE FROM sesiones")

    vaciar()
    yield
    vaciar()


def test_corta_sin_partir_utf8():
    assert D._corta("Física", 39) == "Física"
    largo = D._corta("Electrónica analógica y más cosas larguísimas aquí", 20)
    assert len(largo.encode()) <= 20 and largo.endswith("…")


def _hora_libre(client) -> int:
    """Una hora en la que ninguna rutina de otros tests tenga bloques esta semana (dos bloques no se solapan)."""
    lunes = date.today() - timedelta(days=date.today().weekday())
    es = client.get(
        "/api/calendar/entries", params={"start": lunes.isoformat(), "end": (lunes + timedelta(days=6)).isoformat()}
    ).json()["entries"]
    ocupadas = set()
    for e in es:
        if e["kind"] == "routine" and not e["all_day"]:
            h0, h1 = int(e["start"][11:13]), int((e["end"] or e["start"])[11:13])
            ocupadas.update(range(h0, h1 + 1))
    return next(h for h in range(1, 23) if h not in ocupadas)


def test_rutina_de_hoy_en_orden_y_con_lo_marcado(client):
    h = _hora_libre(client)
    t = lambda m: f"{h:02d}:{m:02d}"  # noqa: E731
    rid = client.post("/api/items", json={"text": "Mañana placa", "type": "rutina", "due_time": t(0)}).json()["id"]
    b = client.post("/api/items", json={"text": "Desayuno (20 m)", "parent_id": rid, "due_time": t(10)}).json()["id"]
    a = client.post("/api/items", json={"text": "Ducha 10 min", "parent_id": rid, "due_time": t(0)}).json()["id"]
    c = client.post("/api/items", json={"text": "Leer", "parent_id": rid}).json()["id"]
    p = D.leer_rutina()
    assert p["type"] == "rutina_dia" and p["fecha"] == date.today().isoformat()
    mios = [x for x in p["pasos"] if x["id"] in (a, b, c)]
    assert [(x["t"], x.get("h"), x.get("f")) for x in mios] == [
        ("Ducha", t(0), t(10)),
        ("Desayuno", t(10), t(30)),
        ("Leer", None, None),
    ]
    # marcar desde la placa = la casilla de Hoy (opcional, se puede deshacer)
    D.marcar(a, True)
    assert next(x for x in D.leer_rutina()["pasos"] if x["id"] == a)["ok"] is True
    D.marcar(a, False)
    assert next(x for x in D.leer_rutina()["pasos"] if x["id"] == a)["ok"] is False


def test_cada_rutina_es_un_grupo_con_su_titulo():
    paso = lambda i, t, at=None: {"id": i, "title": t, "at": at, "end": None, "done": False}  # noqa: E731
    dia = {
        "rutinas": [
            {"id": 9, "title": "Regar", "due_time": "12:00", "done": True, "steps": []},
            {"id": 2, "title": "Tarde", "due_time": "16:00", "done": False, "steps": [paso(21, "Gimnasio")]},
            {
                "id": 1,
                "title": "Mañana",
                "due_time": "09:30",
                "done": False,
                "steps": [paso(12, "Estudiar"), paso(11, "Ducha", "09:30")],
            },
        ]
    }
    p = D.rutina_payload(dia, "2026-12-22")
    assert p["titulo"] == "Rutina de hoy"
    assert p["grupos"] == [{"t": "Mañana", "h": "09:30"}, {"t": "Tarde", "h": "16:00"}, {"t": "Otras"}]
    assert [(x["id"], x["g"]) for x in p["pasos"]] == [(11, 0), (12, 0), (21, 1), (9, 2)]
    # con más pasos de los que caben en la placa, no se manda ninguna rutina vacía
    muchas = {"rutinas": [{**dia["rutinas"][2], "steps": [paso(i, "P") for i in range(20)]}] * 3}
    p = D.rutina_payload(muchas, "2026-12-22")
    assert len(p["pasos"]) == D.MAX_PASOS and len(p["grupos"]) == 2 and max(x["g"] for x in p["pasos"]) == 1


def test_pomodoro_sync_sale_del_contador(client):
    assert D.leer_pomodoro() == {"type": "pomodoro_sync", "run": "stopped"}
    C.empezar(C.EmpezarIn(titulo="Repasar", pomodoro=C.PomodoroIn(trabajo=50, descanso=10)))
    p = D.leer_pomodoro()
    assert (p["run"], p["phase"], p["work_min"], p["break_min"], p["titulo"]) == ("running", "work", 50, 10, "Repasar")
    assert 2990 <= p["remaining_sec"] <= 3000
    C.pausar()
    assert D.leer_pomodoro()["run"] == "paused"


def test_acciones_del_mando_son_idempotentes(client):
    accion = {"type": "pomodoro_action", "work_min": 25, "break_min": 5}
    # OK sin nada en marcha: empieza un pomodoro
    D.aplicar_accion({**accion, "action": "start_pause", "run_state": "running"})
    a = C.estado()["activa"]
    assert a and a["titulo"] == "Pomodoro" and a["pomodoro"]["trabajo"] == 25 and a["estado"] == "marcha"
    D.aplicar_accion({**accion, "action": "start_pause", "run_state": "running"})  # el eco no empieza otro
    assert C.estado()["activa"]["id"] == a["id"]
    D.aplicar_accion({**accion, "action": "start_pause", "run_state": "paused"})
    assert C.estado()["activa"]["estado"] == "pausa"
    D.aplicar_accion({**accion, "action": "start_pause", "run_state": "running"})
    assert C.estado()["activa"]["estado"] == "marcha"
    # 7 en el mando: 50 + 10 sin reiniciar la vuelta
    D.aplicar_accion({**accion, "action": "preset", "work_min": 50, "break_min": 10, "run_state": "running"})
    assert C.estado()["activa"]["pomodoro"]["trabajo"] == 50
    # * cierra la sesión (el tiempo cuenta); otra vez no falla
    D.aplicar_accion({**accion, "action": "reset", "run_state": "stopped"})
    assert C.estado()["activa"] is None
    D.aplicar_accion({**accion, "action": "reset", "run_state": "stopped"})
    # Una sesión normal en marcha pasa a pomodoro con OK en la placa
    C.empezar(C.EmpezarIn(titulo="Leer"))
    D.aplicar_accion({**accion, "action": "start_pause", "run_state": "running"})
    a = C.estado()["activa"]
    assert a["titulo"] == "Leer" and a["pomodoro"]["trabajo"] == 25


class WS:
    def __init__(self):
        self.closed = False
        self.sent: list[dict] = []

    async def send_str(self, s):
        self.sent.append(json.loads(s))


def test_bucle_manda_lo_que_cambia_y_no_para_lo_de_la_placa(client, monkeypatch):
    monkeypatch.setattr(D, "POMO_MIRAR_S", 0.02)

    async def escena():
        dia, ws = D.DiaBridge(), WS()
        tarea = asyncio.create_task(dia.bucle(ws))
        await asyncio.sleep(0.1)
        assert ws.sent == []  # sin latido con "rutina": 1, nada (firmware viejo)
        dia.latido({"type": "heartbeat", "rutina": 1})
        await asyncio.sleep(0.3)
        tipos = [m["type"] for m in ws.sent]
        assert tipos == ["rutina_dia"]  # sin pomodoro en el panel no se para el de la placa
        await asyncio.to_thread(C.empezar, C.EmpezarIn(titulo="Repasar", pomodoro=C.PomodoroIn()))
        await asyncio.sleep(0.3)
        assert ws.sent[-1]["type"] == "pomodoro_sync" and ws.sent[-1]["run"] == "running"
        n = len(ws.sent)
        await asyncio.sleep(0.2)
        assert len(ws.sent) == n  # sin cambios no se repite (hasta el reenvío de cada minuto)
        await asyncio.to_thread(C.completar, C.CompletarIn(marcar=False))
        await asyncio.sleep(0.3)
        assert ws.sent[-1] == {"type": "pomodoro_sync", "run": "stopped"}
        ws.closed = True
        await asyncio.wait_for(tarea, 1)

    asyncio.run(escena())
