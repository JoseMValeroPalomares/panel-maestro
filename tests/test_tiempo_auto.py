"""Tiempo automático (app/tiempo_auto.py): pulsos de actividad que cuentan solos para el paso de rutina que toca, lo
marcan al llegar a su duración y llegan al Registro sin contar nada dos veces. Las fechas son de abril de 2025 y las
rutinas se fechan «antes»: así las de otros tests (creadas hoy) no tocan esos días."""

import json
from datetime import date, datetime

import pytest

from app import registro, tiempo_auto
from app.calendar import TZ
from app.database import get_db
from app.items import ItemIn
from app.routine_templates import crear_con_pasos

DESDE = datetime(2025, 1, 1, tzinfo=TZ).timestamp()
DIA = "2025-04-08"
CREADAS: list[int] = []


def ts(hora: str, dia: str = DIA) -> float:
    return datetime.fromisoformat(f"{dia}T{hora}").replace(tzinfo=TZ).timestamp()


@pytest.fixture(autouse=True)
def _limpiar(client):
    client.post("/api/contador/quitar")
    client.put("/api/tiempo-auto/ajustes", json={"activo": True, "fuentes": {k: True for k in tiempo_auto.FUENTES}})
    yield
    while CREADAS:
        client.delete(f"/api/items/{CREADAS.pop()}")
    with get_db() as conn:
        conn.execute("DELETE FROM sesion_tramos WHERE sesion_id IN (SELECT id FROM sesiones WHERE origen IS NOT NULL)")
        conn.execute("DELETE FROM sesiones WHERE origen IS NOT NULL")


def _rutina(titulo, hora, pasos):
    rid, _ = crear_con_pasos(
        ItemIn(text=titulo, type="rutina", repeat={"freq": "daily"}, due_time=hora),
        [{"title": t, "duration_min": m, "due_time": None} for t, m in pasos],
    )
    CREADAS.append(rid)
    with get_db() as conn:
        conn.execute("UPDATE inbox SET created_at=? WHERE id=? OR parent_id=?", (DESDE, rid, rid))
        return {r["content"]: r["id"] for r in conn.execute("SELECT id, content FROM inbox WHERE parent_id=?", (rid,))}


def _pulsos(fuente, desde, minutos, **extra):
    out, hecho = None, None
    for i in range(minutos):
        t = desde + i * 60
        out = tiempo_auto.pulso(tiempo_auto.PulsoIn(fuente=fuente, **extra), now=t)
        hecho = out.get("completado") or hecho
    return {**out, "completado": hecho} if hecho else out


def _hecho(item_id, dia=DIA):
    with get_db() as conn:
        return tiempo_auto._hecho(conn, item_id, dia)


def _asignatura(codigo, nombre):
    with get_db() as conn:
        aid = conn.execute(
            "INSERT INTO asignaturas (nombre, codigo) VALUES (?, ?) ON CONFLICT(codigo) DO UPDATE SET nombre=excluded.nombre "
            "RETURNING id",
            (nombre, codigo),
        ).fetchone()["id"]
        fid = conn.execute(
            "INSERT INTO uni_archivos (asignatura_id, ruta, nombre, ext) VALUES (?, ?, ?, 'pdf') "
            "ON CONFLICT(asignatura_id, ruta) DO UPDATE SET nombre=excluded.nombre RETURNING id",
            (aid, f"t1/{codigo}.pdf", f"{codigo}.pdf"),
        ).fetchone()["id"]
    return aid, fid


def test_clasificar_por_web_y_por_titulo():
    assert tiempo_auto.clasificar("Cualquier cosa", "https://www.lichess.org/abc") == "ajedrez"
    assert tiempo_auto.clasificar("Partida", "es.chess.com") == "ajedrez"
    assert tiempo_auto.clasificar("Magnus Carlsen destroza la Siciliana") == "ajedrez"
    assert tiempo_auto.clasificar("Las 5 mejores aperturas de AJEDREZ para principiantes") == "ajedrez"
    assert tiempo_auto.clasificar("Receta de lentejas") is None
    webs = [{"host": "chess.com", "clase": "ajedrez", "modo": "nunca"}]
    assert tiempo_auto.clasificar("Tablero", "chess.com", webs) is None


def test_el_pdf_cuenta_para_el_bloque_de_estudio_en_curso_y_lo_completa(client):
    m = _rutina("TA mañana", "09:30", [("Bloque de estudio TA", 20), ("Repaso de flashcards TA", 20)])
    t = _rutina("TA tarde", "16:00", [("Segundo bloque de estudio TA", 30)])
    aid, fid = _asignatura("TAX", "Teoría automática")

    # 10:00: la rutina en curso es la de la mañana
    r = _pulsos("pdf", ts("10:00"), 10, archivo_id=fid)
    assert r["clase"] == "estudio" and r["paso"]["id"] == m["Bloque de estudio TA"]
    assert r["asignatura_id"] == aid and r["paso"]["minutos"] == 10 and not r["paso"]["hecho"]
    # Pulsos seguidos = un solo tramo
    with get_db() as conn:
        tramos = conn.execute(
            "SELECT COUNT(*) FROM sesion_tramos t JOIN sesiones s ON s.id=t.sesion_id WHERE s.origen='pdf:estudio'"
        ).fetchone()[0]
    assert tramos == 1

    # Al llegar a los 20 minutos se marca solo
    r = _pulsos("pdf", ts("10:11"), 10, archivo_id=fid)
    assert r["completado"]["id"] == m["Bloque de estudio TA"] and _hecho(m["Bloque de estudio TA"])
    # Lo que sigue es extra del mismo paso (hasta que empiece la rutina de la tarde)
    r = _pulsos("pdf", ts("10:30"), 5, archivo_id=fid)
    assert r["paso"]["id"] == m["Bloque de estudio TA"] and r["paso"]["minutos"] >= 25
    # 16:30: la de la tarde
    r = _pulsos("pdf", ts("16:30"), 3, archivo_id=fid)
    assert r["paso"]["id"] == t["Segundo bloque de estudio TA"]

    # El Registro lo ve como minutos del hábito y como estudio de la asignatura
    mins = registro._minutos_contador(DIA, DIA)
    assert mins[m["Bloque de estudio TA"]][DIA] >= 25
    with get_db() as conn:
        est = registro._estudio(conn, registro._asignaturas(conn), DIA, DIA)
    assert est[DIA]["TAX"] >= 28


def test_un_pendiente_de_antes_va_primero_y_sin_paso_se_guarda_suelto(client):
    m = _rutina("TA2 mañana", "08:00", [("Activación: problemas de ajedrez TA2", 15)])
    t = _rutina("TA2 tarde", "16:00", [("Ajedrez: una partida TA2", 20)])
    # A las 12:00 solo ha empezado la de la mañana
    r = _pulsos("web", ts("12:00"), 1, clase="ajedrez")
    assert r["paso"]["id"] == m["Activación: problemas de ajedrez TA2"]
    # A las 17:00 manda la rutina en curso
    r = _pulsos("web", ts("17:00"), 1, clase="ajedrez")
    assert r["paso"]["id"] == t["Ajedrez: una partida TA2"]
    # Una clase sin pasos: el tiempo se guarda igual, suelto
    r = _pulsos("web", ts("18:00"), 2, clase="lectura")
    assert r["contado"] and "paso" not in r
    with get_db() as conn:
        assert conn.execute("SELECT titulo FROM sesiones WHERE origen='web:lectura'").fetchone()["titulo"] == "Lectura"


def test_nada_cuenta_dos_veces(client):
    p = _rutina("TA3", "09:00", [("Escribir notas nuevas TA3", 60)])
    # Dos fuentes a la vez (vídeo de fondo y escribir): el mismo minuto solo se cuenta una vez
    for i in range(6):
        tiempo_auto.pulso(tiempo_auto.PulsoIn(fuente="notas"), now=ts("10:00") + i * 60)
        tiempo_auto.pulso(tiempo_auto.PulsoIn(fuente="youtube_baul"), now=ts("10:00") + i * 60 + 5)
    with get_db() as conn:
        seg = tiempo_auto.segundos_dia(conn, [p["Escribir notas nuevas TA3"]], DIA, now=ts("11:00"))
    assert 290 <= seg <= 370
    # Un pulso repetido no suma
    a = tiempo_auto.pulso(tiempo_auto.PulsoIn(fuente="notas"), now=ts("10:05") + 5)
    assert not a["contado"]


def test_con_el_contador_en_marcha_cuenta_el_contador(client):
    _rutina("TA4", "09:00", [("Repaso de flashcards TA4", 20)])
    client.post("/api/contador/empezar", json={"titulo": "Algo a mano"})
    import time

    r = tiempo_auto.pulso(tiempo_auto.PulsoIn(fuente="flashcards"), now=time.time())
    assert r == {"contado": False, "motivo": "contador", "clase": "flashcards"}
    client.post("/api/contador/quitar")


def test_ajustes_apagan_y_fijan_el_paso(client):
    p = _rutina("TA5", "09:00", [("Bloque de estudio A TA5", 30), ("Bloque de estudio B TA5", 30)])
    client.put("/api/tiempo-auto/ajustes", json={"fuentes": {"pdf": False}})
    assert tiempo_auto.pulso(tiempo_auto.PulsoIn(fuente="pdf"), now=ts("10:00"))["motivo"] == "apagado"
    r = client.put(
        "/api/tiempo-auto/ajustes",
        json={
            "fuentes": {"pdf": True},
            "destinos": {"estudio": p["Bloque de estudio B TA5"]},
            "webs": [{"host": "https://www.uni-ejemplo.es/curso", "clase": "estudio", "modo": "preguntar"}],
        },
    )
    assert r.json()["ajustes"]["webs"] == [{"host": "uni-ejemplo.es", "clase": "estudio", "modo": "preguntar"}]
    r = _pulsos("pdf", ts("10:00"), 1)
    assert r["paso"]["id"] == p["Bloque de estudio B TA5"]
    reglas = client.get("/api/tiempo-auto/reglas").json()
    assert reglas["webs"][0]["host"] == "uni-ejemplo.es" and any(w["host"] == "lichess.org" for w in reglas["webs"])
    assert (
        client.put("/api/tiempo-auto/ajustes", json={"webs": [{"host": "nada", "clase": "estudio"}]}).status_code == 422
    )
    client.put("/api/tiempo-auto/ajustes", json={"destinos": {"estudio": None}, "webs": []})


def test_hoy_resume_cada_clase(client):
    p = _rutina("TA6", "09:00", [("Releer notas: recordar sin mirar TA6", 10)])
    _pulsos("lectura_nota", ts("09:10"), 4)
    h = tiempo_auto.hoy(now=ts("09:30"))
    rec = next(c for c in h["clases"] if c["clase"] == "recuerdo")
    paso = next(x for x in rec["pasos"] if x["id"] == p["Releer notas: recordar sin mirar TA6"])
    assert paso["minutos"] == 4 and paso["objetivo"] == 10 and paso["ahora"] and rec["auto_min"] >= 4


def test_un_paso_ligado_a_un_proyecto(client):
    hoy = date.today().isoformat()
    pid = client.post("/api/proyectos", json={"nombre": "Problemas TA"}).json()
    pid = pid.get("id") or pid.get("proyecto", {}).get("id")
    rid, _ = crear_con_pasos(
        ItemIn(text="TA7", type="rutina", repeat={"freq": "daily"}),
        [{"title": "Resolver un problema del proyecto «Problemas TA»", "duration_min": 30, "due_time": None}],
    )
    CREADAS.append(rid)
    with get_db() as conn:
        paso = conn.execute("SELECT id FROM inbox WHERE parent_id=?", (rid,)).fetchone()["id"]
        assert tiempo_auto.vinculos(conn)[paso] == pid
    tarea = client.post("/api/items", json={"text": "Problema 1 TA", "type": "tarea", "proyecto_id": pid}).json()
    tid = tarea.get("id") or tarea["item"]["id"]
    CREADAS.append(tid)
    client.patch(f"/api/items/{tid}", json={"done": True})
    assert _hecho(paso, hoy)
    client.delete(f"/api/proyectos/{pid}")


def test_la_pagina_de_un_curso_dice_su_asignatura(client):
    pasos = _rutina("Tarde campus", "16:00", [("Segundo bloque de estudio campus", 30)])
    aid, _ = _asignatura("GPC", "Gestión de proyectos de prueba")
    curso = "https://campus.example.edu/course/view.php?id=1234"
    with get_db() as conn:
        conn.execute(
            "UPDATE asignaturas SET enlaces=? WHERE id=?", (json.dumps([{"titulo": "Platea", "url": curso}]), aid)
        )
    misma = tiempo_auto.misma_pagina
    assert misma("https://www.campus.example.edu/course/view.php?id=1234&section=2", curso)
    assert not misma("https://campus.example.edu/course/view.php?id=1235", curso)
    assert not misma("https://campus.example.edu/my/courses.php", curso)
    assert next(a for a in tiempo_auto.reglas()["asignaturas"] if a["id"] == aid)["urls"] == [curso]
    # El título del curso no nombra la asignatura: la dice el enlace
    out = _pulsos("web", ts("16:10"), 2, clase="estudio", texto="Curso: Tema 4", url=curso + "&section=4")
    assert out["contado"] and out["asignatura_id"] == aid
    assert out["paso"]["id"] == pasos["Segundo bloque de estudio campus"]
