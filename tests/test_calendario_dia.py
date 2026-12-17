"""Crear desde la ventana del día (app/calendario_dia.py) y la asignatura por su nombre (contextos.detectar_asignatura)."""

import pytest

from app import contextos
from app.calendario_dia import sugerir_tipo
from app.database import get_db

DIA = "2027-03-10"


@pytest.fixture(scope="module")
def asignaturas(client):
    def nueva(nombre, codigo):
        r = client.post("/api/uni/asignaturas", json={"nombre": nombre, "codigo": codigo})
        assert r.status_code == 200, r.text
        return r.json()["id"]

    return {
        "fis1": nueva("Física Cuántica I", "FCQ1"),
        "fis2": nueva("Física Cuántica II", "FCQ2"),
        "ter": nueva("Termodinámica Avanzada", "TA"),
    }


def item(client, iid):
    return next(i for i in client.get("/api/items").json()["items"] if i["id"] == iid)


def crear(client, texto, tipo=None, dry=False):
    r = client.post("/api/calendar/dia/crear", json={"fecha": DIA, "texto": texto, "tipo": tipo, "dry_run": dry})
    assert r.status_code == 200, r.text
    return r.json()


def test_tipo_por_las_palabras():
    assert sugerir_tipo("Examen de física") == "examen"
    assert sugerir_tipo("parcial tema 3") == "examen"
    assert sugerir_tipo("Entregar la práctica 2") == "entrega"
    assert sugerir_tipo("dentista") is None


def test_asignatura_por_su_nombre(client, asignaturas):
    with get_db() as conn:
        d = lambda t: (contextos.detectar_asignatura(conn, t) or {}).get("id")  # noqa: E731
        assert d("examen de termodinámica avanzada") == asignaturas["ter"]
        assert d("repaso de TA el lunes") == asignaturas["ter"]  # código corto, en mayúsculas
        assert d("ta luego") is None  # en minúsculas, «ta» es una palabra cualquiera
        assert d("examen de física cuántica ii") == asignaturas["fis2"]  # el nombre entero gana
        assert d("examen de física cuántica") is None  # dos posibles: ninguna
        assert d("comprar pan") is None


def test_vista_previa_y_crear_evento_en_ese_dia(client, asignaturas):
    p = crear(client, "Examen de termodinámica avanzada 9:00 2h", dry=True)
    assert (p["tipo"], p["tipo_sugerido"], p["fecha"], p["cuando"]) == ("examen", "examen", DIA, "09:00–11:00")
    assert p["asignatura"]["id"] == asignaturas["ter"] and "id" not in p
    r = crear(client, "Examen de termodinámica avanzada 9:00 2h")
    ev = client.get(f"/api/calendar/events/{r['id']}").json()
    assert (ev["type"], ev["start"], ev["end"], ev["asignatura_id"]) == (
        "examen",
        f"{DIA}T09:00",
        f"{DIA}T11:00",
        asignaturas["ter"],
    )
    # sin hora: todo el día; el tipo elegido manda sobre el sugerido
    r = crear(client, "Examen de repaso", tipo="evento")
    ev = client.get(f"/api/calendar/events/{r['id']}").json()
    assert ev["type"] == "evento" and ev["all_day"] and ev["start"] == DIA


def test_tarea_con_y_sin_hora_y_otro_dia(client):
    r = crear(client, "Llamar a la academia 17:30", tipo="tarea")
    it = item(client, r["id"])
    assert (it["due_date"], it["due_time"]) == (DIA, "17:30")
    r = crear(client, "Recoger apuntes", tipo="tarea")
    assert r["cuando"] == "sin hora"
    assert item(client, r["id"])["due_date"] == DIA
    # el texto dice otro día: manda el texto y la vista previa lo avisa
    p = crear(client, "cena jueves 21:00", dry=True)
    assert p["otro_dia"] and p["fecha"] != DIA


def test_menciones_y_errores(client, asignaturas):
    p = crear(client, "entrega final @FCQ1", dry=True)
    assert (
        p["asignatura"]["id"] == asignaturas["fis1"]
        and p["tipo"] == "entrega"
        and p["titulo"].lower() == "entrega final"
    )
    r = client.post("/api/calendar/dia/crear", json={"fecha": DIA, "texto": "algo @noexiste"})
    assert r.status_code == 422
    r = client.post("/api/calendar/dia/crear", json={"fecha": DIA, "texto": "algo", "tipo": "fiesta"})
    assert r.status_code == 422
