"""El registro del día en la placa (tecla 9): lo que se le manda y lo que se guarda (estudio/registro_placa.py)."""

import asyncio
import json
from datetime import datetime

import pytest

from estudio import dia_bridge as D
from estudio import registro_placa as P

F = "2019-04-10"  # un día propio para no chocar con otros tests


@pytest.fixture(autouse=True)
def limpio(client):
    yield
    client.delete(f"/api/rendimiento/dia/{F}")


def campo(p, k):
    return next(c for c in p["campos"] if c["k"] == k)


def dia(client):
    return client.get("/api/rendimiento/dia", params={"fecha": F}).json()["registro"]


def test_de_madrugada_aun_es_el_dia_que_acaba():
    assert P.dia_a_registrar(datetime(2026, 12, 24, 1, 30)) == "2026-12-23"
    assert P.dia_a_registrar(datetime(2026, 12, 24, 5, 0)) == "2026-12-24"


def test_los_campos_y_opciones_son_los_del_registro(client):
    """Un valor que la API no admita se vería en la placa y fallaría al guardar."""
    from app import rendimiento as R

    assert set(R.COLUMNAS) - P.CAMPOS_DIA == {"nota", "mt_digitos", "mt_nback"}  # lo que no se pide en la placa
    claves = lambda lista: tuple(k for k, _ in P.LISTAS[lista])  # noqa: E731
    for lista, k in [("activacion", "activacion"), ("siesta", "siesta"), ("comida", "comida_tarde"),
                     ("codificacion", "codificacion"), ("pausas", "pausas"), ("estado", "estado")]:  # fmt: skip
        assert claves(lista) == R.OPCIONES[k]


def test_mensaje_dentro_de_los_limites_del_firmware(client):
    """registro.h: MAX_FIELDS, MAX_SECTIONS, MAX_LISTS, MAX_OPTIONS y los 3 KB de textos, en el peor caso."""
    bloques = [{"asignatura": f"Asignatura muy larguísima número {i}", "minutos": 50} for i in range(5)]
    client.put(f"/api/rendimiento/dia/{F}", json={"bloques": bloques})
    p, vistos = P.registro_payload(F)
    assert len(vistos) == 5 and sum(c["k"].endswith(".minutos") for c in p["campos"]) == P.MAX_BLOQUES + 1
    assert len(p["campos"]) <= 48 and len(p["secciones"]) <= 10 and len(p["listas"]) <= 14
    assert sum(len(v) for v in p["listas"].values()) <= 60
    textos = [*p["secciones"], *(x for lista in p["listas"].values() for o in lista for x in o)]
    textos += [c[k] for c in p["campos"] for k in ("k", "t", "n", "u") if k in c]
    assert sum(len(t.encode()) + 1 for t in textos) < 3072
    assert len(json.dumps(p, ensure_ascii=False, separators=(",", ":")).encode()) < 8000
    for i, c in enumerate(p["campos"]):  # el que manda va antes que los que dependen de él
        assert "si" not in c or c["si"] in [x["k"] for x in p["campos"][:i]]
        assert i == 0 or c["s"] >= p["campos"][i - 1]["s"]


def test_viene_relleno_y_solo_cambia_lo_tocado(client):
    client.put(
        f"/api/rendimiento/dia/{F}",
        json={
            "acostarse": "00:30", "primer_cafe": "09:47", "calidad_sueno": 4, "nota": "Se conserva",
            "bloques": [{"asignatura": "FIS", "minutos": 50, "recall": True, "codificacion": "codigo", "caida": "18:10"}],
        },
    )  # fmt: skip
    p, vistos = P.registro_payload(F)
    assert p["registrado"] and p["fecha"] == F
    assert campo(p, "acostarse")["v"] == 24 * 60 + 30  # de madrugada, detrás de las 23:59
    assert campo(p, "primer_cafe")["v"] == 9 * 60 + 47
    assert campo(p, "calidad_sueno")["v"] == 3  # el cuarto de su lista
    assert "v" not in campo(p, "energia")
    assert campo(p, "b0.codificacion")["v"] == 0 and campo(p, "b0.recall")["v"] == 0
    assert p["secciones"][2] == "Estudio · FIS"
    r = P.guardar(
        F, {"energia": "4", "primer_cafe": None, "entreno": "1", "entreno_min": 45, "b0.estado": "degradado"}, vistos
    )
    assert r["ok"] and isinstance(r["alertas"], int)
    d = dia(client)
    assert (d["energia"], d["primer_cafe"], d["entreno"], d["entreno_min"]) == (4, None, 1, 45)
    assert (d["acostarse"], d["calidad_sueno"], d["nota"], d["siesta"]) == ("00:30", 4, "Se conserva", "ninguna")
    b = d["bloques"][0]
    assert (b["asignatura"], b["minutos"], b["codificacion"], b["estado"], b["caida"]) == (
        "FIS", 50, "codigo", "degradado", "18:10",
    )  # fmt: skip


def test_anadir_y_quitar_bloques(client):
    client.put(
        f"/api/rendimiento/dia/{F}",
        json={"bloques": [{"asignatura": "FIS", "minutos": 50}, {"asignatura": "EA", "minutos": 25}]},
    )
    p, vistos = P.registro_payload(F)
    assert campo(p, "nuevo.minutos")["si"] == "nuevo.asignatura"
    assert P.guardar(F, {"b0.minutos": None, "nuevo.asignatura": "EA", "nuevo.recall": "1"}, vistos)["ok"]
    assert [(b["asignatura"], b["minutos"], b["recall"]) for b in dia(client)["bloques"]] == [
        ("EA", 25, 0),
        ("EA", 50, 1),
    ]
    # quitarlos todos no trae de vuelta nada; y sin elegir asignatura no se añade ninguno
    _, vistos = P.registro_payload(F)
    assert P.guardar(F, {"b0.minutos": None, "b1.minutos": None, "nuevo.minutos": 90}, vistos)["ok"]
    assert dia(client)["bloques"] == []


def test_el_bloque_tocado_es_el_que_se_veia(client):
    """Entre abrir y guardar el contador puede sumar un bloque: `b0` sigue siendo el de antes."""
    client.put(f"/api/rendimiento/dia/{F}", json={"bloques": [{"asignatura": "FIS", "minutos": 50}]})
    _, vistos = P.registro_payload(F)
    client.put(
        f"/api/rendimiento/dia/{F}",
        json={"bloques": [{"asignatura": "EA", "minutos": 5}, {"asignatura": "FIS", "minutos": 50}]},
    )
    assert P.guardar(F, {"b0.minutos": 60}, vistos)["ok"]
    assert [(b["asignatura"], b["minutos"]) for b in dia(client)["bloques"]] == [("FIS", 60)]


def test_lo_que_no_vale_se_contesta_y_no_se_guarda(client):
    assert P.guardar("no-es-fecha", {})["ok"] is False
    r = P.guardar(F, {"energia": "9"})
    assert r["ok"] is False and r["error"]
    assert dia(client) is None
    assert P.guardar(F, {"energia": "3", "inventado": 1, "b7.minutos": 5, "b0.otra": 1})["ok"]
    assert dia(client)["energia"] == 3


def test_el_puente_contesta_a_la_placa(client, monkeypatch):
    monkeypatch.setattr(P, "dia_a_registrar", lambda ahora=None: F)

    class WS:
        sent: list[dict] = []

        async def send_str(self, s):
            self.sent.append(json.loads(s))

    async def escena():
        puente, ws = D.DiaBridge(), WS()
        await puente.recibir({"type": "registro_pedir"}, ws)
        assert ws.sent[-1]["type"] == "registro_dia" and ws.sent[-1]["fecha"] == F
        await puente.recibir({"type": "registro_guardar", "fecha": F, "valores": {"humor": "5"}}, ws)
        assert ws.sent[-1]["type"] == "registro_guardado" and ws.sent[-1]["ok"]

    asyncio.run(escena())
    assert dia(client)["humor"] == 5
