"""Comidas al día: mover, intercambiar y copiar platos del plan, «Deshacer» de lo que lo cambia y la compra escrita."""

import pytest

BASE = "/comidas/api"
SEMANA = "2027-02-01"
OTRA = "2027-02-08"


@pytest.fixture(scope="module")
def d(client):
    def ing(nombre, **extra):
        r = client.post(
            f"{BASE}/ingredients",
            json={
                "nombre": nombre,
                "categoria": "General",
                "kcal_100g": 100,
                "proteinas_100g": 5,
                "carbohidratos_100g": 10,
                "grasas_100g": 4,
                **extra,
            },
        )
        assert r.status_code == 200, r.text
        return r.json()["id"]

    ids = {"leche": ing("Leche MV"), "huevo": ing("Huevo MV", gramos_por_unidad=60, unidad_nombre="huevo")}
    for n in ("a", "b", "c"):
        r = client.post(
            f"{BASE}/meals",
            json={
                "nombre": f"Plato MV {n}",
                "franja": "comida",
                "ingredientes": [{"ingredient_id": ids["leche"], "gramos": 200}],
                "gramos_recomendados": 200,
            },
        )
        assert r.status_code == 200, r.text
        ids[n] = r.json()["id"]
    return ids


@pytest.fixture(autouse=True)
def _limpio(client):
    for s in (SEMANA, OTRA):
        for c in client.get(f"{BASE}/weekly-plan/{s}").json()["plan"]:
            client.delete(f"{BASE}/weekly-plan/{c['id']}")
    client.delete(f"{BASE}/shopping-list")


def _poner(client, meal, dia, franja="comida", gramos=None, rol=None, semana=SEMANA):
    body = {"semana": semana, "dia": dia, "franja": franja, "meal_id": meal, "gramos": gramos, "rol": rol}
    r = client.post(f"{BASE}/weekly-plan/slots", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def _ver(client, dia, franja="comida", semana=SEMANA):
    c = client.get(f"{BASE}/weekly-plan/{semana}/full").json()["dias"][dia]["comidas"].get(franja)
    return [(p["meal_id"], p["gramos"], p["rol"]) for p in c["platos"]] if c else []


def _mover(client, plan_id, dia, franja="comida", semana=SEMANA, **extra):
    return client.post(
        f"{BASE}/weekly-plan/mover",
        json={"plan_id": plan_id, "semana": semana, "dia": dia, "franja": franja, **extra},
    )


def _deshacer(client, r):
    d = r.json()
    assert d["undo_db"] == "comidas"
    r = client.post(f"/api/trash/comidas/{d['undo_token']}/restore")
    assert r.status_code == 200, r.text


# ---------- Mover ----------


def test_mover_a_una_comida_vacia_y_deshacer(client, d):
    p = _poner(client, d["a"], "lunes", gramos=150, rol="primero")["plan_id"]
    client.patch(f"{BASE}/weekly-plan/{p}/toggle-fixed")
    client.post(f"{BASE}/cocinados", json={"meal_id": d["a"], "plan_id": p})
    r = _mover(client, p, "jueves", "cena", semana=OTRA)
    assert r.json()["accion"] == "movido"
    assert _ver(client, "lunes") == []
    assert _ver(client, "jueves", "cena", OTRA) == [(d["a"], 150, "primero")]
    destino = client.get(f"{BASE}/weekly-plan/{OTRA}/full").json()["dias"]["jueves"]["comidas"]["cena"]
    assert destino["is_fixed"] is True and destino["platos"][0]["cocinado"]
    _deshacer(client, r)
    assert _ver(client, "lunes") == [(d["a"], 150, "primero")]
    assert _ver(client, "jueves", "cena", OTRA) == []
    origen = client.get(f"{BASE}/weekly-plan/{SEMANA}/full").json()["dias"]["lunes"]["comidas"]["comida"]
    assert origen["is_fixed"] is True and origen["platos"][0]["cocinado"]


def test_un_plato_por_otro_se_intercambian(client, d):
    p = _poner(client, d["a"], "lunes", gramos=150)["plan_id"]
    q = _poner(client, d["b"], "martes", gramos=250)["plan_id"]
    client.patch(f"{BASE}/weekly-plan/{q}/toggle-fixed")
    r = _mover(client, p, "martes")
    assert (r.json()["accion"], r.json()["con"]) == ("intercambiado", "Plato MV b")
    assert _ver(client, "lunes") == [(d["b"], 250, None)] and _ver(client, "martes") == [(d["a"], 150, None)]
    fijadas = {c["dia"]: c["is_fixed"] for c in client.get(f"{BASE}/weekly-plan/{SEMANA}").json()["plan"]}
    assert (fijadas["lunes"], fijadas["martes"]) == (1, 0)  # la chincheta va con su plato
    _deshacer(client, r)
    assert _ver(client, "lunes") == [(d["a"], 150, None)] and _ver(client, "martes") == [(d["b"], 250, None)]


def test_mover_uno_de_varios_lo_anade_y_promociona_el_siguiente(client, d):
    p = _poner(client, d["a"], "lunes")["plan_id"]
    _poner(client, d["b"], "lunes", gramos=90, rol="segundo")
    _poner(client, d["c"], "martes")
    r = _mover(client, p, "martes")
    assert r.json()["accion"] == "anadido"
    assert _ver(client, "lunes") == [(d["b"], 90, "segundo")]
    assert _ver(client, "martes") == [(d["c"], 200, None), (d["a"], 200, None)]
    _deshacer(client, r)
    assert _ver(client, "lunes") == [(d["a"], 200, None), (d["b"], 90, "segundo")]
    assert _ver(client, "martes") == [(d["c"], 200, None)]


def test_copiar_deja_el_de_aqui(client, d):
    p = _poner(client, d["a"], "lunes", gramos=120)["plan_id"]
    assert _mover(client, p, "martes", copiar=True).json()["accion"] == "copiado"
    assert _ver(client, "lunes") == _ver(client, "martes") == [(d["a"], 120, None)]


def test_mover_no_admite_lo_que_no_existe(client, d):
    p = _poner(client, d["a"], "lunes")["plan_id"]
    assert _mover(client, p, "lunes").status_code == 422
    assert _mover(client, p, "nunca").status_code == 422
    assert _mover(client, p, "martes", "nunca").status_code == 422
    assert _mover(client, p, "martes", item_id=999_999).status_code == 404
    assert _mover(client, 999_999, "martes").status_code == 404
    assert _ver(client, "lunes") == [(d["a"], 200, None)]


# ---------- Deshacer ----------


def test_deshacer_vaciar_quitar_y_vaciar_la_semana(client, d):
    p = _poner(client, d["a"], "lunes", gramos=150)["plan_id"]
    item = _poner(client, d["b"], "lunes", gramos=90, rol="segundo")["item_id"]
    antes = _ver(client, "lunes")
    for url in (
        f"{BASE}/weekly-plan/{p}",
        f"{BASE}/weekly-plan/{p}/principal",
        f"{BASE}/weekly-plan/items/{item}",
        f"{BASE}/weekly-plan/{SEMANA}/clear",
    ):
        r = client.delete(url)
        assert _ver(client, "lunes") != antes
        _deshacer(client, r)
        assert _ver(client, "lunes") == antes, url


def test_deshacer_generar_devuelve_la_semana(client, d):
    _poner(client, d["b"], "viernes", gramos=130)
    r = client.post(f"{BASE}/weekly-plan/generate", json={"semana": SEMANA, "franjas": ["comida"]})
    assert r.status_code == 200, r.text
    assert _ver(client, "lunes")
    _deshacer(client, r)
    assert _ver(client, "lunes") == [] and _ver(client, "viernes") == [(d["b"], 130, None)]


def test_deshacer_escribir_la_semana(client, d):
    _poner(client, d["a"], "martes", gramos=130)
    r = client.post(f"{BASE}/weekly-plan/texto", json={"desde": "2027-02-02", "texto": "Martes: Plato MV b / -"})
    assert _ver(client, "martes") == [(d["b"], 200, None)]
    _deshacer(client, r)
    assert _ver(client, "martes") == [(d["a"], 130, None)]


def test_el_deshacer_del_plan_no_sale_en_la_papelera(client, d):
    p = _poner(client, d["a"], "lunes")["plan_id"]
    token = client.delete(f"{BASE}/weekly-plan/{p}").json()["undo_token"]
    r = client.get("/api/trash").json()
    assert token not in str(r)


def test_deshacer_no_resucita_un_plato_borrado(client, d):
    r = client.post(f"{BASE}/meals", json={"nombre": "Plato MV fugaz", "franja": "comida"})
    fugaz = r.json()["id"]
    p = _poner(client, fugaz, "lunes")["plan_id"]
    r = client.delete(f"{BASE}/weekly-plan/{p}")
    client.delete(f"{BASE}/meals/{fugaz}")
    _deshacer(client, r)
    assert _ver(client, "lunes") == []


# ---------- Compra escrita ----------


def test_compra_escrita(client, d):
    r = client.post(
        f"{BASE}/shopping-list/rapido",
        json={"texto": "leche mv 1,5 l, 6 huevos mv\nServilletas; 2 calabacines raros\n- 1 kg de patatas raras"},
    )
    assert r.status_code == 200, r.text
    assert [(i["ingredient_id"], i["nombre"], i["gramos"]) for i in r.json()["items"]] == [
        (d["leche"], "Leche MV", 1500),
        (d["huevo"], "Huevo MV", 360),
        (None, "Servilletas", 0),
        (None, "2 calabacines raros", 0),
        (None, "Patatas raras", 1000),
    ]
    client.post(f"{BASE}/shopping-list/rapido", json={"texto": "Leche MV 500 g"})  # se suma a la que ya está
    lista = client.get(f"{BASE}/shopping-list").json()["items"]
    assert len(lista) == 5
    assert next(i for i in lista if i["ingredient_id"] == d["leche"])["cantidad_gramos"] == 2000


def test_compra_escrita_no_confunde_ingredientes_parecidos(client, d):
    r = client.post(f"{BASE}/shopping-list/rapido", json={"texto": "Leche MV de coco"}).json()
    assert r["items"][0]["ingredient_id"] is None
    assert client.post(f"{BASE}/shopping-list/rapido", json={"texto": " , ;\n"}).status_code == 422


def test_la_compra_reconoce_plurales():
    from comidas.compra import leer_compra
    from comidas.rapido import _palabras

    cat = [
        {"id": i, "nombre": n, "_w": _palabras(n), "gramos_por_unidad": None}
        for i, n in enumerate(["Tomate", "Tomate frito", "Limón", "Aguacate"], 1)
    ]
    leido = leer_compra("1 kg de tomates, limones 500 g, aguacates 300 g, tomate frito 400 g", cat)
    assert [c["ingredient_id"] for c in leido] == [1, 3, 4, 2]


def test_deshacer_quitar_lineas_de_la_compra(client, d):
    client.post(f"{BASE}/shopping-list/rapido", json={"texto": "Leche MV 500 g, Servilletas, Pan MV"})
    antes = client.get(f"{BASE}/shopping-list").json()["items"]
    _deshacer(client, client.delete(f"{BASE}/shopping-list/{antes[0]['id']}"))
    assert client.get(f"{BASE}/shopping-list").json()["items"] == antes
    client.patch(f"{BASE}/shopping-list/{antes[1]['id']}", json={"comprado": True})
    antes = client.get(f"{BASE}/shopping-list").json()["items"]
    r = client.delete(f"{BASE}/shopping-list/done")
    assert r.json()["deleted"] == 1
    _deshacer(client, r)
    assert client.get(f"{BASE}/shopping-list").json()["items"] == antes
    assert client.delete(f"{BASE}/shopping-list/999999").json()["undo_token"] is None
