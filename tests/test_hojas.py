"""Herramientas (migración 39): hojas de cálculo, vínculos tarea → celda, gráficas y la página."""

from app import hojas


def _proyecto(client, nombre="ESP32 reloj"):
    r = client.post("/api/proyectos", json={"nombre": nombre})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _hoja(client, **kw):
    r = client.post("/api/hojas", json={"nombre": "Componentes", **kw})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _tarea(client, texto="Soldar la resistencia", **kw):
    r = client.post("/api/items", json={"text": texto, "type": "tarea", **kw})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _celdas(client, hid):
    return client.get(f"/api/hojas/{hid}").json()["datos"]["celdas"]


def test_referencias_y_numeros():
    assert hojas.celdas_de("c4") == ["C4"]
    assert hojas.celdas_de("B2:C3") == ["B2", "C2", "B3", "C3"]
    assert hojas.normaliza_rango("$C$9:C4") == "C4:C9"
    assert hojas.col_letras(27) == "AA" and hojas.col_num("AA") == 27
    assert hojas.numero("3,5") == 3.5 and hojas.numero("7") == 7 and hojas.numero(True) is None
    assert hojas.numero("=A1") is None and hojas.numero("hola") is None


def test_crear_mezclar_y_reemplazar(client):
    hid = _hoja(client, datos={"celdas": {"A1": "Componente", "B1": "Cantidad", "zz": "fuera"}})
    d = client.get(f"/api/hojas/{hid}").json()
    assert d["datos"]["celdas"] == {"A1": "Componente", "B1": "Cantidad"}  # claves que no son celdas, fuera
    rev = d["rev"]
    # Mezclar: celda a celda; "" borra; con la rev al día no devuelve el documento
    r = client.post(f"/api/hojas/{hid}/cambios", json={"celdas": {"A2": "LED", "B2": 4, "B1": ""}, "base_rev": rev})
    assert r.status_code == 200 and "datos" not in r.json()
    assert _celdas(client, hid) == {"A1": "Componente", "A2": "LED", "B2": 4}
    # Con la rev atrasada también mezcla, y devuelve todo para ponerse al día
    r = client.post(f"/api/hojas/{hid}/cambios", json={"celdas": {"C2": True}, "base_rev": rev})
    assert r.json()["datos"]["celdas"]["C2"] is True
    # Reemplazar con la rev atrasada: 409 con lo de ahora
    r = client.put(f"/api/hojas/{hid}", json={"datos": {"celdas": {}}, "base_rev": rev})
    assert r.status_code == 409 and r.json()["current"]["datos"]["celdas"]["A2"] == "LED"
    rev = client.get(f"/api/hojas/{hid}").json()["rev"]
    r = client.put(f"/api/hojas/{hid}", json={"datos": {"celdas": {"A1": "x"}, "filas": 99999}, "base_rev": rev})
    assert r.status_code == 200
    d = client.get(f"/api/hojas/{hid}").json()["datos"]
    assert d["celdas"] == {"A1": "x"} and d["filas"] == hojas.MAX_FILAS


def test_cambios_sustituyen_columnas_y_estilos(client):
    """El cliente manda la columna o el estilo entero: quitar el ancho o la negrita es mandarlos sin ellos."""
    hid = _hoja(client)
    r = client.post(
        f"/api/hojas/{hid}/cambios",
        json={
            "cols": {"B": {"tipo": "moneda", "ancho": 200}},
            "estilos": {"B2": {"b": 1, "tipo": "porcentaje", "dec": 1}},
        },
    )
    assert r.status_code == 200
    d = client.get(f"/api/hojas/{hid}").json()["datos"]
    assert d["cols"]["B"] == {"tipo": "moneda", "ancho": 200}
    assert d["estilos"]["B2"] == {"b": 1, "tipo": "porcentaje", "dec": 1}
    client.post(
        f"/api/hojas/{hid}/cambios",
        json={"cols": {"B": {"tipo": "moneda"}}, "estilos": {"B2": {"b": 0, "tipo": "nada", "dec": 99}}},
    )
    d = client.get(f"/api/hojas/{hid}").json()["datos"]
    assert d["cols"]["B"] == {"tipo": "moneda"}
    assert "B2" not in d["estilos"]  # sin nada válido, el estilo se va


def test_lista_proyecto_duplicar_y_papelera(client):
    pid = _proyecto(client)
    hid = _hoja(client, proyecto_id=pid)
    suelta = _hoja(client, nombre="Gastos")
    assert [h["id"] for h in client.get(f"/api/hojas?proyecto_id={pid}").json()["hojas"]] == [hid]
    assert suelta in [h["id"] for h in client.get("/api/hojas?sueltas=1").json()["hojas"]]
    assert hid not in [h["id"] for h in client.get("/api/hojas?sueltas=1").json()["hojas"]]
    copia = client.post(f"/api/hojas/{hid}/duplicar").json()["id"]
    assert client.get(f"/api/hojas/{copia}").json()["nombre"] == "Componentes (copia)"
    assert client.post("/api/hojas", json={"nombre": "x", "proyecto_id": 999999}).status_code == 404
    # Borrar con sus vínculos y restaurar desde la papelera
    t = _tarea(client)
    client.post("/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": "C2"})
    r = client.delete(f"/api/hojas/{hid}").json()
    assert client.get(f"/api/hojas/{hid}").status_code == 404
    assert client.post(f"/api/trash/brain/{r['undo_token']}/restore").status_code == 200
    assert client.get(f"/api/hojas/{hid}").json()["vinculos"][0]["item_id"] == t


def test_vinculo_marcar_y_deshacer_al_reabrir(client):
    hid = _hoja(
        client, datos={"celdas": {"A1": "Componente", "C1": "Soldado", "A2": "R1"}, "cols": {"C": {"tipo": "casilla"}}}
    )
    t = _tarea(client)
    vid = client.post("/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": "c2"}).json()["id"]
    v = client.get(f"/api/hojas/vinculos?item_ids={t}").json()["vinculos"][0]
    assert v["id"] == vid and v["rango"] == "C2" and v["etiquetas"] == {"columna": "Soldado", "fila": "R1"}
    assert v["tipo"] == "casilla" and v["aplicado"] is False
    client.patch(f"/api/items/{t}", json={"done": True})
    assert _celdas(client, hid)["C2"] is True
    client.patch(f"/api/items/{t}", json={"done": False})
    assert "C2" not in _celdas(client, hid) or _celdas(client, hid)["C2"] is False


def test_vinculo_sumar_restar_poner_y_formula(client):
    hid = _hoja(client, datos={"celdas": {"B2": "3", "B3": 10, "B4": "=B2*2", "D2": "pendiente"}})
    t = _tarea(client, "Montar dos LEDs")
    client.post(
        "/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": "B2", "accion": "sumar", "valor": "2"}
    )
    client.post(
        "/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": "B3", "accion": "restar", "valor": "1,5"}
    )
    client.post(
        "/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": "D2", "accion": "poner", "valor": "hecho"}
    )
    client.post("/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": "B4", "accion": "sumar"})
    client.patch(f"/api/items/{t}", json={"done": True})
    c = _celdas(client, hid)
    assert (c["B2"], c["B3"], c["D2"], c["B4"]) == (5, 8.5, "hecho", "=B2*2")  # la fórmula no se toca
    # Entre medias alguien cambia el número: deshacer resta lo sumado, no vuelve al valor viejo
    client.post(f"/api/hojas/{hid}/cambios", json={"celdas": {"B2": 7}})
    client.patch(f"/api/items/{t}", json={"done": False})
    c = _celdas(client, hid)
    assert (c["B2"], c["B3"], c["D2"]) == (5, 10, "pendiente")
    # Sumar sin número: 422
    r = client.post(
        "/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": "B2", "accion": "sumar", "valor": "x"}
    )
    assert r.status_code == 422


def test_vincular_una_tarea_hecha_y_cambiar_el_vinculo(client):
    hid = _hoja(client)
    t = _tarea(client)
    client.patch(f"/api/items/{t}", json={"done": True})
    vid = client.post("/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": "A1"}).json()["id"]
    assert _celdas(client, hid)["A1"] is True  # ya estaba hecha: cuenta
    client.patch(f"/api/hojas/vinculos/{vid}", json={"rango": "A2"})
    c = _celdas(client, hid)
    assert c.get("A1") in (None, False) and c["A2"] is True
    client.delete(f"/api/hojas/vinculos/{vid}")
    assert client.get(f"/api/hojas/vinculos?item_ids={t}").json()["vinculos"] == []
    assert _celdas(client, hid)["A2"] is True  # quitar el vínculo no toca la hoja


def test_completar_en_lote_aplica_los_vinculos(client):
    hid = _hoja(client)
    a, b = _tarea(client, "a"), _tarea(client, "b")
    for t, celda in ((a, "A1"), (b, "A2")):
        client.post("/api/hojas/vinculos", json={"item_id": t, "hoja_id": hid, "rango": celda})
    assert client.post("/api/items/bulk", json={"ids": [a, b], "action": "done"}).status_code == 200
    c = _celdas(client, hid)
    assert c["A1"] is True and c["A2"] is True


def test_una_tarea_por_fila(client):
    pid = _proyecto(client, "Soldaduras")
    hid = _hoja(
        client,
        proyecto_id=pid,
        datos={"celdas": {"A1": "Componente", "A2": "R1", "A3": "", "A4": "C2", "A5": "=A2"}},
    )
    r = client.post(
        f"/api/hojas/{hid}/tareas",
        json={"desde": 2, "hasta": 5, "titulo": "A", "plantilla": "Soldar {}", "columna": "C"},
    ).json()
    assert r["count"] == 2  # la vacía y la fórmula no
    items = {i["id"]: i for i in client.get("/api/items").json()["items"]}
    textos = sorted(items[i]["text"] for i in r["ids"])
    assert textos == ["Soldar C2", "Soldar R1"]
    assert all(items[i]["proyecto_id"] == pid for i in r["ids"])
    vs = client.get(f"/api/hojas/vinculos?proyecto_id={pid}").json()["vinculos"]
    assert sorted(v["rango"] for v in vs) == ["C2", "C4"]


def test_graficas_crud_conflicto_y_papelera(client):
    gid = client.post("/api/graficas", json={"nombre": "Parábola", "datos": {"expr": [{"texto": "y=x^2"}]}}).json()[
        "id"
    ]
    g = client.get(f"/api/graficas/{gid}").json()
    assert g["datos"]["expr"][0]["texto"] == "y=x^2"
    assert client.get("/api/graficas").json()["graficas"][-1]["expr"][0]["texto"] == "y=x^2"
    r = client.put(f"/api/graficas/{gid}", json={"datos": {"expr": []}, "base_rev": g["rev"]})
    assert r.status_code == 200
    assert client.put(f"/api/graficas/{gid}", json={"datos": {"expr": []}, "base_rev": g["rev"]}).status_code == 409
    copia = client.post(f"/api/graficas/{gid}/duplicar").json()["id"]
    tok = client.delete(f"/api/graficas/{copia}").json()["undo_token"]
    assert client.get(f"/api/graficas/{copia}").status_code == 404
    client.post(f"/api/trash/brain/{tok}/restore")
    assert client.get(f"/api/graficas/{copia}").status_code == 200


def test_pagina_y_portada(client):
    assert client.get("/herramientas").status_code == 200
    r = client.get("/herramientas/hojas")
    assert r.status_code == 200 and "Hojas de cálculo" in r.text
    assert client.get("/herramientas/hojas/3").status_code == 200
    assert client.get("/herramientas/nada").status_code == 404
    r = client.get("/herramientas/graficas/1")
    assert "grafica-motor.js" in r.text and "grafica.css" in r.text
    r = client.get("/herramientas/sinrastro")
    assert "/static/js/sinrastro.js" in r.text and "sinrastro.css" in r.text
    r = client.get("/herramientas/convertir")
    assert "/static/js/convertir.js" in r.text and "hoja-xlsx.js" in r.text and "convertir.css" in r.text
    d = client.get("/api/herramientas").json()
    assert [h["slug"] for h in d["herramientas"]] == ["hojas", "graficas", "convertir", "sinrastro"]
    assert "scripts" not in d["herramientas"][0] and "recientes" in d


def test_vinculos_todos_y_mover_a_otra_hoja(client):
    """Las listas de tareas piden todos los vínculos de una vez; mover uno ya aplicado a otra hoja deshace en la
    vieja y aplica en la nueva."""
    h1 = _hoja(client, datos={"celdas": {"A1": "Pieza", "B1": "Hechos", "A2": "LED", "B2": 2}})
    h2 = _hoja(client, nombre="Otra", datos={"celdas": {"C3": 10}})
    t = _tarea(client)
    v = client.post(
        "/api/hojas/vinculos", json={"item_id": t, "hoja_id": h1, "rango": "B2", "accion": "sumar", "valor": "1"}
    )
    vid = v.json()["id"]
    todos = {x["id"]: x for x in client.get("/api/hojas/vinculos?todos=1").json()["vinculos"]}
    assert todos[vid]["etiquetas"] == {"columna": "Hechos", "fila": "LED"}
    assert todos[vid]["proyecto_id"] is None
    assert client.get("/api/hojas/vinculos").json()["vinculos"] == []  # sin nada, nada
    client.patch(f"/api/items/{t}", json={"done": True})
    assert _celdas(client, h1)["B2"] == 3
    r = client.patch(
        f"/api/hojas/vinculos/{vid}", json={"hoja_id": h2, "rango": "C3", "accion": "restar", "valor": "4"}
    )
    assert r.status_code == 200
    assert _celdas(client, h1)["B2"] == 2  # deshecho en la vieja
    assert _celdas(client, h2)["C3"] == 6  # aplicado en la nueva
    assert client.patch(f"/api/hojas/vinculos/{vid}", json={"hoja_id": 9999}).status_code == 404


def test_partes_con_otra_forma_se_ignoran(client):
    hid = _hoja(client, datos={"celdas": {"A1": "Vale"}, "cols": [{"ancho": 90}], "estilos": 3})
    datos = client.get(f"/api/hojas/{hid}").json()["datos"]
    assert datos["celdas"] == {"A1": "Vale"} and datos["cols"] == {} and datos["estilos"] == {}


def test_una_grafica_con_expr_rara_no_tumba_la_lista(client):
    r = client.post("/api/graficas", json={"nombre": "Rara", "datos": {"expr": 5}})
    assert r.status_code == 200
    lista = client.get("/api/graficas")
    assert lista.status_code == 200
    assert next(g for g in lista.json()["graficas"] if g["id"] == r.json()["id"])["expr"] == []
