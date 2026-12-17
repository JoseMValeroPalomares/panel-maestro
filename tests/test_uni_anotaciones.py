"""Universidad · tanda 5: lo anotado en un PDF (subrayados, trazos y textos) se guarda aparte, por página, y el PDF de
la carpeta (solo lectura) no se toca."""

import json

from core import config
from tests.test_universidad_archivos import _asig, _confirmar_todo, _huella, _temas, raiz  # noqa: F401


def _pdf(client, raiz, codigo):  # noqa: F811
    aid = _asig(client, codigo, carpeta="Segundo/Sistemas Operativos")
    _confirmar_todo(client, aid)
    t1 = _temas(client, aid)["Tema 1"]
    return client.get(f"/api/uni/temas/{t1['id']}/archivos").json()["archivos"][0]


TRAZO = {"t": "trazo", "c": "#2563eb", "w": 1.2, "p": [[10.04, 20.06], [30, 40], [50.5, 41]]}
RESALTE = {"t": "resalte", "c": "#facc15", "w": 12, "p": [[72, 300], [400, 300]]}
TEXTO = {"t": "texto", "c": "#dc2626", "x": 80, "y": 120, "s": 11, "v": "Ojo: esto cae\nen el examen"}


def test_se_guarda_por_pagina_sin_tocar_el_pdf(client, raiz):  # noqa: F811
    a = _pdf(client, raiz, "ANOT1")
    antes = _huella(raiz)
    url = f"/api/uni/archivos/{a['id']}/anotaciones"
    assert client.get(url).json() == {"paginas": {}, "total": 0}
    assert not a["anotado"]

    assert client.put(url, json={"pagina": 1, "items": [TRAZO, TEXTO]}).json()["total"] == 2
    assert client.put(url, json={"pagina": 3, "items": [RESALTE]}).json()["total"] == 3
    got = client.get(url).json()
    assert got["total"] == 3 and set(got["paginas"]) == {"1", "3"}
    assert got["paginas"]["1"][0]["p"][0] == [10.0, 20.1]  # redondeado a décimas de punto
    assert got["paginas"]["1"][1]["v"] == "Ojo: esto cae\nen el examen"

    # Otra página no pisa: cambiar la 3 deja la 1 como estaba; vaciar una página la quita
    client.put(url, json={"pagina": 3, "items": []})
    assert set(client.get(url).json()["paginas"]) == {"1"}

    # Aparte, en data/anotaciones, con la ruta del PDF; el disco de la universidad igual que antes
    doc = json.loads((config.DATA_DIR / "anotaciones" / f"{a['id']}.json").read_text())
    assert doc["ruta"] == a["ruta"] and doc["nombre"] == a["nombre"]
    assert _huella(raiz) == antes
    assert client.get(f"/api/uni/archivos/{a['id']}/info").json()["anotado"]


def test_valida_lo_que_entra(client, raiz):  # noqa: F811
    a = _pdf(client, raiz, "ANOT2")
    url = f"/api/uni/archivos/{a['id']}/anotaciones"
    malos = [
        {"t": "trazo", "c": "red", "w": 1, "p": [[0, 0]]},  # color no hexadecimal
        {"t": "trazo", "c": "#000000", "w": 1, "p": []},  # sin puntos
        {"t": "texto", "c": "#000000", "x": 0, "y": 0, "s": 11, "v": ""},  # texto vacío
        {"t": "imagen", "c": "#000000"},  # tipo desconocido
    ]
    for m in malos:
        assert client.put(url, json={"pagina": 1, "items": [m]}).status_code == 422, m
    assert client.put(url, json={"pagina": 0, "items": []}).status_code == 422
    assert client.put("/api/uni/archivos/999999/anotaciones", json={"pagina": 1, "items": []}).status_code == 404
    assert client.get("/api/uni/archivos/999999/anotaciones").status_code == 404
