"""Rendimiento → Registro: el mes a partir de las rutinas (vivas, cada una sus días) y el registro del día deducido de
lo que se marca. Las fechas son de marzo de 2025 y las rutinas se crean «antes»: así las de otros tests (creadas hoy)
no tocan esos días."""

from datetime import date, datetime, timedelta

import pytest

from app import registro
from app.calendar import TZ
from app.database import get_db
from app.items import ItemIn
from app.routine_templates import crear_con_pasos

DESDE = datetime(2025, 1, 1, tzinfo=TZ).timestamp()
CREADAS: list[int] = []


@pytest.fixture(autouse=True)
def _limpiar(client):
    """Las rutinas de cada prueba se borran al acabar: si no, darían datos deducidos a otros tests."""
    yield
    while CREADAS:
        client.delete(f"/api/items/{CREADAS.pop()}")


def _rutina(titulo, hora, pasos, repeat=None):
    """Rutina con sus pasos (sin horas), fechada el 1 de enero de 2025."""
    rid, _ = crear_con_pasos(
        ItemIn(text=titulo, type="rutina", repeat=repeat or {"freq": "daily"}, due_time=hora),
        [{"title": t, "duration_min": m, "due_time": None, **({"days": d} if d else {})} for t, m, d in pasos],
    )
    CREADAS.append(rid)
    with get_db() as conn:
        conn.execute("UPDATE inbox SET created_at=? WHERE id=? OR parent_id=?", (DESDE, rid, rid))
        pasos_ids = {
            r["content"]: r["id"] for r in conn.execute("SELECT id, content FROM inbox WHERE parent_id=?", (rid,))
        }
    return rid, pasos_ids


def _marcar(item_id, dia, hora="10:00"):
    at = datetime.fromisoformat(f"{dia}T{hora}").replace(tzinfo=TZ).timestamp()
    with get_db() as conn:
        conn.execute("INSERT OR IGNORE INTO routine_checks (item_id, day, at) VALUES (?, ?, ?)", (item_id, dia, at))


def test_clases_por_titulo(client):
    assert registro.clase("Gimnasio") == "entreno"
    assert registro.clase("Ajedrez: una partida o sesión") == "ajedrez"
    assert registro.clase("Activación mental: problemas de ajedrez y cálculo") == "activacion"
    assert registro.clase("Escribir notas nuevas de lo aprendido y crear sus flashcards") == "notas"
    assert registro.clase("Repaso de flashcards") == "flashcards"
    assert registro.clase("Ducha de agua fría") == "activacion"
    assert registro.clase("Desayuno en el porche con luz solar") == "luz_solar"
    assert registro.clase("Corte de series y pantallas") == "corte"
    assert registro.clase("Confirmar el día sin dopamina barata") == "limpio"
    assert registro.clase("Registro breve del día") == "registro"
    assert registro.clase("Piano") is None
    assert registro.tipo_entreno("Abdomen en casa") == "abdomen"


def test_racha_pura(client):
    dias = ["2030-01-01", "2030-01-02", "2030-01-03", "2030-01-04"]
    assert registro._racha(dias, {"2030-01-01", "2030-01-02", "2030-01-04"}, "2030-01-04") == {"actual": 1, "mejor": 2}
    assert registro._racha(dias, {"2030-01-02", "2030-01-03"}, "2030-01-04") == {"actual": 2, "mejor": 2}


def test_el_mes_sale_de_las_rutinas_que_existen(client):
    # Una rutina de los lunes sin pasos y otra diaria con un paso solo de lunes a viernes
    lunes, _ = _rutina("Registro test lunes", None, [], repeat={"freq": "weekly", "days": [0]})
    tarde, pasos = _rutina(
        "Registro test tarde", None, [("Gimnasio de prueba", 60, [0, 1, 2, 3, 4]), ("Piano de prueba", 20, None)]
    )
    _marcar(lunes, "2025-03-03")
    _marcar(pasos["Gimnasio de prueba"], "2025-03-03")
    _marcar(pasos["Piano de prueba"], "2025-03-03")
    _marcar(pasos["Piano de prueba"], "2025-03-04")

    r = client.get("/api/registro/resumen", params={"hasta": "2025-03-31"}).json()
    assert r["mes"]["inicio"] == "2025-03-01" and r["mes"]["dias"] == 31
    hab = {h["nombre"]: h for h in r["habitos"]}
    # Marzo de 2025 tiene cinco lunes y 21 días de lunes a viernes
    assert hab["Registro test lunes"]["veces"] == 5 and hab["Registro test lunes"]["hechas"] == 1
    assert hab["Gimnasio de prueba"]["veces"] == 21 and hab["Piano de prueba"]["veces"] == 31
    assert hab["Piano de prueba"]["mejor"] == 2 and hab["Piano de prueba"]["clase"] is None
    assert hab["Gimnasio de prueba"]["minutos"] == 60  # sin contador, la duración del paso hecho
    d3 = next(d for d in r["dias"] if d["fecha"] == "2025-03-03")
    assert d3["entreno"]["hecho"] and d3["entreno"]["tipo"] == "gimnasio"
    assert d3["rutinas"][str(tarde)] == {"toca": 2, "hechos": 2}
    sabado = next(d for d in r["dias"] if d["fecha"] == "2025-03-08")
    assert sabado["entreno"] is None  # el gimnasio no toca el sábado
    # Semanas de lunes a domingo dentro del mes: 1-2, 3-9, …, 31
    assert [w["desde"] for w in r["semanas"]][:2] == ["2025-03-01", "2025-03-03"] and r["semanas"][-1]["largo"] == 1
    assert r["hay"]["entreno"] and not r["hay"]["ajedrez"]

    # Borrar un paso lo quita también de aquí; uno nuevo aparece
    assert client.delete(f"/api/items/{pasos['Piano de prueba']}").status_code == 200
    r = client.get("/api/registro/resumen", params={"hasta": "2025-03-31"}).json()
    assert "Piano de prueba" not in {h["nombre"] for h in r["habitos"]}
    assert r["hoy"]["rutinas"] == [] or all(x["id"] != tarde or len(x["pasos"]) == 1 for x in r["hoy"]["rutinas"])


def test_un_paso_no_cuenta_antes_de_crearse(client):
    rid, _ = _rutina("Registro test reciente", None, [])
    with get_db() as conn:
        conn.execute(
            "UPDATE inbox SET created_at=? WHERE id=?",
            (datetime(2025, 3, 20, 12, tzinfo=TZ).timestamp(), rid),  # a mediodía: el mismo día también en UTC (GitHub)
        )
    r = client.get("/api/registro/resumen", params={"hasta": "2025-03-31"}).json()
    h = next(x for x in r["habitos"] if x["nombre"] == "Registro test reciente")
    assert h["veces"] == 12 and h["estados"][0] == "libre"


def test_deducir_el_dia_de_las_rutinas(client):
    _, man = _rutina(
        "Despertar test",
        "07:31",
        [("Estiramientos de prueba", 10, None), ("Ducha de agua fría de prueba", 5, None)],
    )
    _, tar = _rutina("Tarde test deducir", None, [("Cardio de prueba", 45, None)])
    noche, noc = _rutina("Dormir test", "23:41", [("Corte de pantallas de prueba", None, None)])
    d = "2025-03-12"
    ayer = (date.fromisoformat(d) - timedelta(days=1)).isoformat()
    _marcar(man["Estiramientos de prueba"], d, "07:40")
    _marcar(tar["Cardio de prueba"], d, "18:30")
    _marcar(noc["Corte de pantallas de prueba"], ayer, "23:50")
    with get_db() as conn:
        val, src = registro.deducir(conn, d)
    assert val["activacion"] == "parcial" and "1 de 2" in src["activacion"]
    assert val["despertar"] == "07:31"
    assert (val["entreno"], val["entreno_min"], val["entreno_fin"]) == (1, 45, "18:30")
    assert val["pantallas_off"] == "23:41" and val["acostarse"] == "23:50"

    # El registro del día viene precargado con eso y los semáforos funcionan sin registrar nada
    D = client.get("/api/rendimiento/dia", params={"fecha": d}).json()
    assert D["registro"] is None and D["sugerencia"]["entreno"] == 1 and D["fuentes"]["activacion"]
    p = client.get("/api/rendimiento/panel", params={"fecha": d}).json()
    assert not p["registrado"] and p["automatico"] and p["semaforos"]["sueno"]["nivel"] != "gris"

    # Registrar marca el paso «Registro del día» de la rutina de la noche
    reg_id = client.post("/api/items", json={"text": "Registro del día de prueba", "parent_id": noche}).json()["id"]
    with get_db() as conn:
        conn.execute("UPDATE inbox SET created_at=? WHERE id=?", (DESDE, reg_id))
    r = client.put(f"/api/rendimiento/dia/{d}", json={"energia": 4, "palacio": 7, "palacio_de": 10})
    assert r.status_code == 200, r.text
    assert "Registro del día de prueba" in r.json()["rutinas_marcadas"]
    with get_db() as conn:
        assert conn.execute("SELECT 1 FROM routine_checks WHERE item_id=? AND day=?", (reg_id, d)).fetchone()
    mes = client.get("/api/registro/resumen", params={"hasta": d}).json()
    dia = next(x for x in mes["dias"] if x["fecha"] == d)
    assert (dia["energia"], dia["palacio"], dia["palacio_de"]) == (4, 7, 10)


def test_fecha_no_valida(client):
    assert client.get("/api/registro/resumen", params={"hasta": "ayer"}).status_code == 422
