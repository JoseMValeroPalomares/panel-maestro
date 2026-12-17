"""Tanda 6 · Rendimiento con dos preguntas de 30 s (mañana y noche) y su aviso; lo demás sale del contador y las rutinas."""

from datetime import date, datetime

from app import reminders


def test_las_dos_preguntas_rellenan_el_dia(client):
    f = "2019-03-05"  # un día propio para no chocar con otros tests
    q = client.get("/api/rendimiento/preguntas", params={"fecha": f}).json()
    assert q["manana"]["pendiente"] and q["noche"]["pendiente"]
    r = client.post(
        "/api/rendimiento/respuesta",
        json={"fecha": f, "momento": "manana", "valores": {"calidad_sueno": 4, "acostarse": "23:40"}},
    ).json()
    assert r["status"] == "success" and r["registrado"]
    assert not r["manana"]["pendiente"] and r["noche"]["pendiente"]
    dia = client.get("/api/rendimiento/dia", params={"fecha": f}).json()["registro"]
    assert (dia["calidad_sueno"], dia["acostarse"]) == (4, "23:40")
    # La noche se suma sin pisar lo de la mañana
    r = client.post(
        "/api/rendimiento/respuesta", json={"fecha": f, "momento": "noche", "valores": {"energia": 2, "niebla": 4}}
    ).json()
    assert not r["noche"]["pendiente"]
    dia = client.get("/api/rendimiento/dia", params={"fecha": f}).json()["registro"]
    assert (dia["calidad_sueno"], dia["energia"], dia["niebla"], dia["humor"]) == (4, 2, 4, None)
    # Lo que no es de esa pregunta no se toca aunque venga
    client.post(
        "/api/rendimiento/respuesta",
        json={"fecha": f, "momento": "noche", "valores": {"energia": 3, "calidad_sueno": 1}},
    )
    assert client.get("/api/rendimiento/dia", params={"fecha": f}).json()["registro"]["calidad_sueno"] == 4


def test_respuesta_no_valida(client):
    f = "2019-03-06"
    r = client.post("/api/rendimiento/respuesta", json={"fecha": f, "momento": "noche", "valores": {"energia": 9}})
    assert r.status_code == 422
    assert (
        client.post("/api/rendimiento/respuesta", json={"fecha": f, "momento": "tarde", "valores": {}}).status_code
        == 422
    )


def test_el_aviso_sale_solo_si_falta_responder(client):
    client.put("/api/prefs/reminders", json={"value": {"rend_noche": {"on": True, "hora": "22:30"}}})
    d = date.today()

    def avisos(h, m):
        return [r for r in reminders.due(datetime.combine(d, datetime.min.time()).replace(hour=h, minute=m), 1)
                if r["kind"] == "rend_noche"]  # fmt: skip

    hoy = d.isoformat()
    pendiente = client.get("/api/rendimiento/preguntas", params={"fecha": hoy}).json()["noche"]["pendiente"]
    if pendiente:
        a = avisos(22, 30)
        assert a and a[0]["momento"] == "noche" and a[0]["url"].startswith("/rendimiento?pregunta=noche")
        assert not avisos(20, 0)
        client.post("/api/rendimiento/respuesta", json={"fecha": hoy, "momento": "noche", "valores": {"energia": 3}})
    assert not avisos(22, 30)
