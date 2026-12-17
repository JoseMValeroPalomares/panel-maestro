"""Tanda 6 · el plan del martes escrito en texto: martes → lunes, platos por nombre (los nuevos, solo con el nombre)."""

from comidas.plan_texto import leer

BASE = "/comidas/api"
MARTES = "2027-02-02"  # un martes; el lunes cae en la semana del plan del 2027-02-08


def test_leer_entiende_las_formas_de_escribirlo():
    plan, avisos = leer(
        "Martes: lentejas / tortilla de patatas\n"
        "miércoles - pasta con tomate + ensalada / pescado al horno\n"
        "Jueves: - / pizza\n"
        "vie: comida: cocido, cena: sopa\n"
        "Lentejas otra vez\n"
    )
    assert plan["martes"] == {"comida": ["lentejas"], "cena": ["tortilla de patatas"]}
    assert plan["miercoles"] == {"comida": ["pasta con tomate", "ensalada"], "cena": ["pescado al horno"]}
    assert plan["jueves"] == {"comida": None, "cena": ["pizza"]}
    assert plan["viernes"] == {"comida": ["cocido"], "cena": ["sopa"]}
    assert len(avisos) == 1 and "Línea 5" in avisos[0]


def test_vista_previa_guardar_y_releer(client):
    existente = client.post(f"{BASE}/meals", json={"nombre": "Lentejas PT", "franja": "comida"}).json()["id"]
    texto = "Martes: las lentejas pt / Tortilla PT nueva\nLunes: Tortilla PT nueva + Fruta PT / -"
    prev = client.post(f"{BASE}/weekly-plan/texto", json={"desde": MARTES, "texto": texto, "dry_run": True}).json()
    assert [n["nombre"] for n in prev["nuevos"]] == ["Fruta PT", "Tortilla PT nueva"]
    martes = prev["dias"][0]
    assert martes["comida"][0] == {"nombre": "Lentejas PT", "id": existente, "nuevo": False}
    platos = lambda: client.get(f"{BASE}/meals").json()["meals"]  # noqa: E731
    antes = len(platos())
    r = client.post(f"{BASE}/weekly-plan/texto", json={"desde": MARTES, "texto": texto}).json()
    assert r["status"] == "success" and len(r["creados"]) == 2
    assert len(platos()) == antes + 2  # «Tortilla PT nueva» una sola vez
    # El martes va a la semana del 1 de febrero; el lunes, a la del 8
    plan1 = client.get(f"{BASE}/weekly-plan/2027-02-01").json()["plan"]
    plan2 = client.get(f"{BASE}/weekly-plan/2027-02-08").json()["plan"]
    assert any(p["dia"] == "martes" and p["franja"] == "comida" and p["meal_id"] == existente for p in plan1)
    lunes = [p for p in plan2 if p["dia"] == "lunes" and p["franja"] == "comida"]
    assert lunes and lunes[0]["meal_id"]
    # Releer: el texto de lo que hay, para editarlo
    txt = client.get(f"{BASE}/weekly-plan/texto", params={"desde": MARTES}).json()["texto"]
    assert txt.splitlines()[0] == "Martes: Lentejas PT / Tortilla PT nueva"
    assert txt.splitlines()[-1] == "Lunes: Tortilla PT nueva + Fruta PT / -"
    # Lo nuevo no entra en el generador (no tiene datos)
    nuevo = next(m for m in platos() if m["nombre"] == "Fruta PT")
    assert nuevo.get("fuera_generador") in (True, 1)


def test_solo_desde_un_martes(client):
    r = client.post(f"{BASE}/weekly-plan/texto", json={"desde": "2027-02-03", "texto": "Martes: x"})
    assert r.status_code == 422


def test_parecidos_se_proponen_y_se_eligen(client):
    otro = client.post(f"{BASE}/meals", json={"nombre": "Garbanzos PQ con espinacas", "franja": "comida"}).json()["id"]
    texto = "Miércoles: garbanzos pq / -"
    prev = client.post(f"{BASE}/weekly-plan/texto", json={"desde": MARTES, "texto": texto, "dry_run": True}).json()
    nuevo = prev["nuevos"][0]
    assert nuevo["parecidos"][0] == {"id": otro, "nombre": "Garbanzos PQ con espinacas"}
    r = client.post(
        f"{BASE}/weekly-plan/texto", json={"desde": MARTES, "texto": texto, "usar": {nuevo["clave"]: otro}}
    ).json()
    assert r["creados"] == [] and r["dias"][0]["comida"][0]["id"] == otro
