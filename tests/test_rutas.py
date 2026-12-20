"""Hojas de ruta de los canales del Baúl: leer YouTube (simulado), ordenar, corregir, dibujar y volver a importar."""

import json
import time

import httpx
import pytest

from app import ruta_clasificar as rc
from app import ruta_lienzo as rl
from app import rutas, vault
from app import youtube_canal as yc
from app.database import get_db

UC = "UC" + "a" * 22
CANAL = "https://www.youtube.com/@CanalDePrueba"


def vid(n) -> str:
    return f"vid{n:08d}"


def lockup(i, titulo, tipo="VIDEO", insignia="10:00", hace="hace 2 a", autor=UC):
    return {
        "lockupViewModel": {
            "contentId": i,
            "contentType": f"LOCKUP_CONTENT_TYPE_{tipo}",
            "contentImage": {"x": {"thumbnailBadgeViewModel": {"text": insignia}}},
            "metadata": {
                "lockupMetadataViewModel": {
                    "title": {"content": titulo},
                    "metadata": {
                        "contentMetadataViewModel": {
                            "metadataRows": [
                                {
                                    "metadataParts": [
                                        {"text": {"content": "X", "e": {"browseEndpoint": {"browseId": autor}}}}
                                    ]
                                },
                                {"metadataParts": [{"text": {"content": hace}}]},
                            ]
                        }
                    },
                }
            },
        }
    }


def pagina(items, sigue=False):
    datos = {
        "metadata": {"channelMetadataRenderer": {"externalId": UC, "title": "Canal de Prueba"}},
        "x": {"richGridRenderer": {"contents": [*items, *([{"continuationItemRenderer": {}}] if sigue else [])]}},
    }
    return f"<html><script>var ytInitialData = {json.dumps(datos)};</script></html>".encode()


class YouTube:
    """El canal de mentira: lo que enseñan sus páginas, y cuántas veces se ha pedido cada una."""

    def __init__(self):
        self.videos = {
            **{vid(n): f"Cuántica: lección suelta {n}" for n in range(1, 5)},
            **{vid(n): f"Relatividad rara {n}" for n in range(11, 14)},
            vid(21): "Los materiales cuánticos por dentro",
            vid(22): "Aleaciones curiosas",
            vid(31): "Una rareza sin tema",
        }
        self.listas = {
            "PLcuantica01": ("Cuántica", [vid(n) for n in range(1, 5)]),
            "PLrelativid1": ("Relatividad", [vid(n) for n in range(11, 14)]),
            "PLmateriales": ("Materiales", [vid(21), vid(22)]),
        }
        self.pedidas = []
        self.fallo = None
        self.fichas = {}  # vídeo → {"fecha": "2020-01-02", "tarjetas": [...], "descripcion": "…", "titulo": "…"}

    def ficha(self, v):
        f = self.fichas.get(v, {})
        tarjetas = [
            {"cardRenderer": {"content": {"x": {"watchEndpoint": {"videoId": o}}}}} for o in f.get("tarjetas", [])
        ]
        datos = {
            "videoDetails": {
                "videoId": v,
                "title": f.get("titulo", self.videos.get(v, "")),
                "lengthSeconds": "600",
                "shortDescription": f.get("descripcion", ""),
            },
            "microformat": {"playerMicroformatRenderer": {"publishDate": f.get("fecha", "")}},
            "cards": {"cardCollectionRenderer": {"cards": tarjetas}},
        }
        return f"<script>var ytInitialPlayerResponse = {json.dumps(datos)};</script>".encode()

    def safe_get(self, url, **_):
        self.pedidas.append(url)
        if self.fallo:
            raise self.fallo
        if "/watch?v=" in url:
            return None, self.ficha(url.rsplit("=", 1)[1])
        if url.endswith("/videos"):
            cuerpo = pagina([lockup(i, t) for i, t in self.videos.items()], sigue=True)
        elif url.endswith("/playlists"):
            cuerpo = pagina([lockup(i, t, "PLAYLIST", f"{len(v)} vídeos") for i, (t, v) in self.listas.items()])
        else:
            vs = self.listas[url.split("list=")[1]][1]
            cuerpo = pagina([lockup(i, self.videos[i]) for i in vs])
        return None, cuerpo


@pytest.fixture
def yt(client, monkeypatch):
    y = YouTube()
    monkeypatch.delenv("YOUTUBE_API_KEY", raising=False)
    monkeypatch.setattr(yc, "safe_get", y.safe_get)
    monkeypatch.setattr(yc._Web, "__init__", _sin_esperas)
    monkeypatch.setattr(yc, "PAUSA_S", 0)
    monkeypatch.setattr(rutas, "cache_thumbnail", lambda url, d: f"/static/uploads/thumbs/{url.split('/')[4]}.webp")
    monkeypatch.setattr(vault, "do_scrape_and_save", lambda *a: None)
    monkeypatch.setattr("app.extension.do_scrape_and_save", lambda *a: None)
    with get_db() as conn:
        for t in ("rutas", "boards", "yt_vistos"):
            conn.execute(f"DELETE FROM {t}")
        conn.execute("DELETE FROM resources WHERE url LIKE '%youtu%'")
        conn.execute(
            "INSERT INTO resources (url, title, category, resource_type) VALUES (?, 'Canal de Prueba', 'Ciencia', 'youtube')",
            (CANAL + "/videos",),
        )
    return y


def _sin_esperas(self, progreso, cancelado, dormir):
    self.progreso, self.cancelado, self.dormir = progreso, cancelado, lambda s: None


def canal_id():
    with get_db() as conn:
        return conn.execute("SELECT id FROM resources WHERE url LIKE ?", (CANAL + "%",)).fetchone()["id"]


def importar(client, espera="listo"):
    t = client.post(f"/api/resources/{canal_id()}/ruta").json()
    fin = time.time() + 10
    while t["estado"] in rutas._EN_MARCHA and time.time() < fin:
        time.sleep(0.02)
        t = client.get(f"/api/rutas/trabajos/{t['id']}").json()
    assert t["estado"] == espera, t
    return t


def por_rama(h):
    return {r["nombre"]: [v["id"] for v in h["videos"] if v["rama_id"] == r["id"]] for r in h["ramas"]}


def rama(h, nombre):
    return next(r for r in h["ramas"] if r["nombre"] == nombre)


def tablero(client, bid):
    b = client.get(f"/api/boards/{bid}").json()
    return json.loads(b["data"]), b["rev"]


def guardar(client, bid, doc, rev):
    r = client.post(f"/api/boards/{bid}/canvas", json={"data": json.dumps(doc), "base_rev": rev})
    assert r.status_code == 200, r.text
    return r.json()["rev"]


# ── Lectura ───────────────────────────────────────────────────────────────────


def test_segundos_fechas_y_duracion_iso():
    assert yc.segundos("1:02:33") == 3753 and yc.segundos("0:59") == 59 and yc.segundos("EN DIRECTO") is None
    ahora = 1_000_000_000
    dias = lambda t: round((ahora - yc.fecha_relativa(t, ahora)) / 86400)  # noqa: E731
    assert [dias(t) for t in ("hace 3 días", "hace 2 sem", "hace 2 meses", "hace 1 a", "Emitido hace 5 años")] == [
        3,
        14,
        61,
        365,
        1826,
    ]
    assert yc.fecha_relativa("693 K") is None
    assert yc.duracion_iso("PT1H2M3S") == 3723 and yc.duracion_iso("P1DT1S") == 86401 and yc.duracion_iso("x") is None


def test_base_canal():
    assert yc.base_canal("https://www.youtube.com/@Nombre/videos?x=1") == "https://www.youtube.com/@Nombre"
    assert yc.base_canal("https://youtube.com/channel/UCabc/featured").endswith("/channel/UCabc")
    with pytest.raises(yc.YouTubeError):
        yc.base_canal("https://www.youtube.com/watch?v=aaaaaaaaaaa")


def test_lista_con_videos_de_otro_canal_y_privados(yt):
    yt.videos[vid(1)] = "[Private video]"
    html = pagina([lockup(vid(1), "[Private video]"), lockup(vid(2), "Mío"), lockup(vid(3), "De otro", autor="UCotro")])
    assert [v.id for v in yc.videos_de(yc.datos_iniciales(html.decode()), UC)] == [vid(2)]


def _api(url_a_json):
    def responde(req: httpx.Request):
        assert req.headers["x-goog-api-key"] == "clave-falsa" and "clave-falsa" not in str(req.url)
        r = url_a_json(req.url.path.rsplit("/", 1)[1], req.url.params)
        return r if isinstance(r, httpx.Response) else httpx.Response(200, json=r)

    return httpx.MockTransport(responde)


def test_api_oficial_pagina_y_deja_fuera_los_cortos(yt, monkeypatch):
    def responde(recurso, p):
        if recurso == "channels":
            assert p["forHandle"] == "@CanalDePrueba"
            return {
                "items": [
                    {
                        "id": UC,
                        "snippet": {"title": "Canal de Prueba"},
                        "statistics": {"videoCount": "4"},
                        "contentDetails": {"relatedPlaylists": {"uploads": "UUsubidas"}},
                    }
                ]
            }
        if recurso == "playlists":
            return {"items": [{"id": "PLuna", "snippet": {"title": "Una"}, "contentDetails": {"itemCount": 2}}]}
        if recurso == "videos":
            return {
                "items": [
                    {"id": i, "contentDetails": {"duration": "PT30S" if i in (vid(3), vid(4)) else "PT5M"}}
                    for i in p["id"].split(",")
                ]
            }
        item = lambda i: {
            "snippet": {"title": f"T{i}", "videoOwnerChannelId": UC},
            "contentDetails": {"videoId": i, "videoPublishedAt": "2024-01-02T00:00:00Z"},
        }  # noqa: E731
        if p["playlistId"] == "PLuna":
            return {"items": [item(vid(1)), item(vid(3))]}
        return (
            {"items": [item(vid(3)), item(vid(4))]}
            if p.get("pageToken")
            else {"items": [item(vid(1)), item(vid(2))], "nextPageToken": "dos"}
        )

    monkeypatch.setenv("YOUTUBE_API_KEY", "clave-falsa")
    monkeypatch.setattr(yc, "_transport", _api(responde))
    c = yc.leer_canal(CANAL)
    # el 4 es un corto suelto; el 3 también es corto, pero su autor lo puso en una lista
    assert list(c.videos) == [vid(1), vid(2), vid(3)] and c.completa and c.fuente == "api"
    assert c.videos[vid(1)].duracion_s == 300 and c.listas[0].videos == [vid(1), vid(3)]
    # la segunda vez no se vuelve a pedir la lista que no ha cambiado
    otra = yc.leer_canal(CANAL, conocidos=set(c.videos), listas={"PLuna": 2}, estaba_completa=True)
    assert otra.listas[0].videos is None


def test_sin_cuota_sigue_con_las_paginas_publicas(yt, monkeypatch):
    monkeypatch.setenv("YOUTUBE_API_KEY", "clave-falsa")
    agotada = httpx.Response(403, json={"error": {"errors": [{"reason": "quotaExceeded"}]}})
    monkeypatch.setattr(yc, "_transport", _api(lambda *_: agotada))
    c = yc.leer_canal(CANAL)
    assert c.fuente == "web" and len(c.videos) == 10 and "cuota" in c.avisos[0]


# ── Clasificar ────────────────────────────────────────────────────────────────


def V(**t):
    return {k: rc.Vid(k, v) for k, v in t.items()}


def test_serie_del_titulo():
    assert rc.serie("Curso de SQL · Parte 3") == rc.serie("Curso de SQL - Parte 3: joins")
    assert rc.serie("El Campo | Electromagnetismo (2)") is None and rc.serie("Trilogía, parte II")[1] == 2
    assert rc.serie("Los 10 mejores trucos") is None


def test_listas_repetidas_se_unen_y_las_que_abarcan_todo_no_cuentan():
    vs = {f"v{i}": rc.Vid(f"v{i}", f"t{i}") for i in range(30)}
    g = rc.agrupar_listas(
        [
            ("a", "La Serie de Física Cuántica", ["v1", "v2", "v3"]),
            ("b", "Física Cuántica", ["v1", "v2", "v4"]),
            ("c", "Todo", [f"v{i}" for i in range(30)]),
            ("d", "Sola", ["v9"]),
        ],
        vs,
    )
    assert [(x.nombre, x.claves, x.videos) for x in g] == [("Física Cuántica", ["a", "b"], ["v1", "v2", "v4", "v3"])]


def test_lista_al_reves_se_endereza():
    dia = 86400
    vs = {k: rc.Vid(k, k, p * dia * 30) for k, p in (("x", 4), ("y", 3), ("z", 2), ("w", 1))}
    assert rc.agrupar_listas([("a", "Curso", ["x", "y", "z", "w"])], vs)[0].videos == ["w", "z", "y", "x"]


def test_lo_que_ya_estaba_no_se_mueve():
    vs = V(a="Cuántica uno", b="Cuántica dos", c="Cuántica tres", d="Otra cosa")
    ramas = [rc.Rama("A mano", ["L1"], ["d", "c", "a"], 7)]
    r = rc.incorporar(["b"], vs, [rc.Grupo(["L1"], "Cuántica", ["a", "b", "c"])], ramas)
    assert r.ramas[0].nombre == "A mano" and r.ramas[0].videos == ["d", "c", "a", "b"]


def test_dependencias_sin_circulos():
    vs = V(a="Uno", b="Dos", c="Tres", d="Cuatro", e="Cinco", f="Seis")
    g = [rc.Grupo(["A"], "Aves", ["a", "b", "c", "e"]), rc.Grupo(["B"], "Barcos", ["d", "e", "f", "b"])]
    ramas = [rc.Rama("Aves", ["A"], ["a", "b", "c"], 1), rc.Rama("Barcos", ["B"], ["d", "e", "f"], 2)]
    deps = rc.dependencias(set(vs), vs, g, ramas)
    aristas = rc.cadena([r.videos for r in ramas])
    for d in deps:
        assert not rc.alcanza(aristas, d.necesita, d.video), d
        aristas[d.video].add(d.necesita)
    assert deps and all(d.motivo for d in deps)


# ── Importar ──────────────────────────────────────────────────────────────────


def test_primera_importacion(client, yt):
    t = importar(client)
    assert t["primera"] and t["nuevos"] == 10
    h = client.get(f"/api/rutas/{t['ruta_id']}").json()
    r = por_rama(h)
    assert r["Cuántica"] == [vid(n) for n in range(1, 5)] and r["Materiales"] == [vid(21), vid(22)]
    assert r["Sin clasificar"] == [vid(31)] and h["total"] == 10 and h["vistos"] == 0 and not h["completa"]
    assert {"video": vid(21), "necesita": vid(1), "motivo": "Habla de «Cuántica»", "manual": False} in h["deps"]
    assert all(v["miniatura"] for v in h["videos"]) and [
        v["num"] for v in h["videos"] if v["rama_id"] == rama(h, "Cuántica")["id"]
    ] == [1, 2, 3, 4]
    assert client.get("/api/rutas").json()["rutas"][0]["resource_id"] == canal_id()


def test_volver_a_importar_solo_trae_lo_nuevo_y_respeta_lo_corregido(client, yt):
    rid = importar(client)["ruta_id"]
    h = client.get(f"/api/rutas/{rid}").json()
    cuantica, rel = rama(h, "Cuántica")["id"], rama(h, "Relatividad")["id"]
    # a mano: el 3 a Relatividad delante del 12; la rama Cuántica cambia de nombre; fuera la dependencia; el 22, quitado
    client.patch(f"/api/rutas/{rid}/videos/{vid(3)}", json={"rama_id": rel, "antes_de": vid(12)})
    client.patch(f"/api/rutas/{rid}/ramas/{cuantica}", json={"nombre": "Lo cuántico"})
    client.delete(f"/api/rutas/{rid}/deps/{vid(21)}/{vid(1)}")
    client.patch(f"/api/rutas/{rid}/videos/{vid(22)}", json={"oculto": True})
    assert client.put(f"/api/rutas/{rid}/deps", json={"video": vid(12), "necesita": vid(2)}).status_code == 200
    antes = client.get(f"/api/rutas/{rid}").json()
    assert por_rama(antes)["Relatividad"] == [vid(11), vid(3), vid(12), vid(13)]

    yt.pedidas.clear()
    assert importar(client)["nuevos"] == 0
    assert not [u for u in yt.pedidas if "list=" in u], "las listas que no cambian no se vuelven a pedir"
    quita = lambda x: {k: v for k, v in x.items() if k != "synced_at"}  # noqa: E731
    assert quita(client.get(f"/api/rutas/{rid}").json()) == quita(antes)

    yt.videos[vid(5)] = "Cuántica: lección suelta 5"
    yt.listas["PLcuantica01"][1].insert(2, vid(5))
    yt.pedidas.clear()
    assert importar(client)["nuevos"] == 1
    assert [u for u in yt.pedidas if "list=" in u] == ["https://www.youtube.com/playlist?list=PLcuantica01"]
    h = client.get(f"/api/rutas/{rid}").json()
    assert por_rama(h)["Lo cuántico"] == [vid(1), vid(2), vid(5), vid(4)]
    assert por_rama(h)["Relatividad"] == [vid(11), vid(3), vid(12), vid(13)] and [o["id"] for o in h["ocultos"]] == [
        vid(22)
    ]
    assert [(d["video"], d["necesita"]) for d in h["deps"]] == [(vid(12), vid(2))]


def test_rama_borrada_no_vuelve_y_se_puede_deshacer(client, yt):
    rid = importar(client)["ruta_id"]
    h = client.get(f"/api/rutas/{rid}").json()
    r = client.delete(f"/api/rutas/{rid}/ramas/{rama(h, 'Relatividad')['id']}").json()
    assert "Relatividad" not in por_rama(r) and set(por_rama(r)["Sin clasificar"]) >= {vid(11), vid(12), vid(13)}
    yt.videos[vid(14)] = "Relatividad rara 14"
    yt.listas["PLrelativid1"][1].append(vid(14))
    importar(client)
    h = client.get(f"/api/rutas/{rid}").json()
    assert "Relatividad" not in por_rama(h)
    assert client.post(f"/api/trash/brain/{r['undo_token']}/restore").json()["restored"] == 1
    h = client.get(f"/api/rutas/{rid}").json()
    assert por_rama(h)["Relatividad"] == [vid(11), vid(12), vid(13)]


@pytest.mark.parametrize("fallo", [httpx.ConnectError("sin red"), ValueError("raro")])
def test_si_falla_la_red_no_queda_nada_a_medias(client, yt, fallo):
    yt.fallo = fallo
    t = importar(client, "error")
    assert "conexión" in t["error"] and client.get("/api/rutas").json()["rutas"] == []
    yt.fallo = None
    rid = importar(client)["ruta_id"]
    antes = client.get(f"/api/rutas/{rid}").json()
    yt.fallo = fallo
    importar(client, "error")
    assert client.get(f"/api/rutas/{rid}").json() == antes


def test_una_lista_que_falla_se_reintenta_la_proxima_vez(client, yt):
    bueno = yt.safe_get

    def a_ratos(url, **k):
        if "PLmateriales" in url:
            raise httpx.ReadTimeout("lento")
        return bueno(url, **k)

    yc.safe_get = a_ratos
    t = importar(client)
    assert any("Materiales" in a for a in t["avisos"])
    yc.safe_get = bueno
    yt.pedidas.clear()
    importar(client)
    assert [u for u in yt.pedidas if "list=" in u] == ["https://www.youtube.com/playlist?list=PLmateriales"]


def test_un_video_o_una_web_no_tienen_hoja_de_ruta(client, yt):
    with get_db() as conn:
        rid = conn.execute(
            "INSERT INTO resources (url, title) VALUES ('https://www.youtube.com/watch?v=aaaaaaaaaaa', 'V')"
        ).lastrowid
    assert client.post(f"/api/resources/{rid}/ruta").status_code == 422
    assert client.post("/api/resources/999999/ruta").status_code == 404


def test_lo_del_baul_que_youtube_no_ensena_tambien_entra(client, yt):
    with get_db() as conn:
        conn.execute(
            "INSERT INTO yt_vistos (video_id, channel, title) VALUES ('antiguo0001', '@canaldeprueba', 'Relatividad de hace años')"
        )
        conn.execute(
            "INSERT INTO resources (url, title, channel, resource_type, watch_later) VALUES ('https://www.youtube.com/watch?v=antiguo0002', 'Guardado', 'Canal de prueba', 'youtube', 1)"
        )
    h = client.get(f"/api/rutas/{importar(client)['ruta_id']}").json()
    estado = {v["id"]: v["estado"] for v in h["videos"]}
    assert h["total"] == 12 and estado["antiguo0001"] == "visto" and estado["antiguo0002"] == "quiero"


# ── Estado ────────────────────────────────────────────────────────────────────


def test_el_estado_es_el_del_baul_y_el_de_la_extension(client, yt):
    rid = importar(client)["ruta_id"]
    ver = lambda: client.get(f"/api/rutas/{rid}").json()  # noqa: E731
    estado = lambda i: next(v["estado"] for v in ver()["videos"] if v["id"] == i)  # noqa: E731
    poner = lambda i, e: client.put(f"/api/resources/youtube/{i}/estado", json={"estado": e, "ruta_id": rid})  # noqa: E731
    # la extensión detecta que se ha visto
    client.post("/api/ext/youtube/visto", json={"video_id": vid(1), "channel": "@CanalDePrueba", "title": "x"})
    h = ver()
    r = rama(h, "Cuántica")
    assert (
        estado(vid(1)) == "visto" and (r["vistos"], r["total"], r["siguiente"]) == (1, 4, vid(2)) and h["vistos"] == 1
    )
    # desde la hoja, los tres estados acaban en el Baúl
    assert poner(vid(2), "quiero").status_code == 200 and estado(vid(2)) == "quiero"
    with get_db() as conn:
        g = conn.execute("SELECT * FROM resources WHERE url LIKE ?", (f"%{vid(2)}%",)).fetchone()
        assert g["watch_later"] == 1 and g["category"] == "Ciencia"
    poner(vid(2), "visto")
    assert estado(vid(2)) == "visto"
    poner(vid(2), "pendiente")
    poner(vid(1), "pendiente")
    assert estado(vid(2)) == estado(vid(1)) == "pendiente" and ver()["vistos"] == 0
    # desmarcarlo en el Baúl cuenta más que lo que la extensión vio un día
    client.post("/api/ext/youtube/visto", json={"video_id": vid(3), "channel": "@CanalDePrueba", "title": "x"})
    with get_db() as conn:
        g = conn.execute("SELECT id FROM resources WHERE url LIKE ?", (f"%{vid(3)}%",)).fetchone()
    client.patch(f"/api/resources/{g['id']}/watched")
    assert estado(vid(3)) == "quiero"
    assert poner("noexiste000", "visto").status_code == 404


def test_el_siguiente_dice_que_falta_por_ver(client, yt):
    rid = importar(client)["ruta_id"]
    m = rama(client.get(f"/api/rutas/{rid}").json(), "Materiales")
    assert m["siguiente"] == vid(21) and m["siguiente_necesita"] == [vid(1)]


# ── Correcciones ──────────────────────────────────────────────────────────────


def test_dependencias_a_mano(client, yt):
    rid = importar(client)["ruta_id"]
    poner = lambda v, n: client.put(f"/api/rutas/{rid}/deps", json={"video": v, "necesita": n})  # noqa: E731
    assert poner(vid(13), vid(4)).status_code == 200
    assert poner(vid(4), vid(13)).status_code == 422 and poner(vid(1), vid(13)).status_code == 422, "círculo"
    assert poner(vid(1), vid(1)).status_code == 422 and poner(vid(1), "noexiste000").status_code == 404


def test_ramas_nuevas_y_orden(client, yt):
    rid = importar(client)["ruta_id"]
    h = client.post(f"/api/rutas/{rid}/ramas", json={"nombre": "Mía"}).json()
    mia = rama(h, "Mía")["id"]
    h = client.patch(f"/api/rutas/{rid}/ramas/{mia}", json={"antes_de": h["ramas"][0]["id"]}).json()
    assert h["ramas"][0]["nombre"] == "Mía"
    h = client.patch(f"/api/rutas/{rid}/videos/{vid(31)}", json={"rama_id": mia}).json()
    assert por_rama(h)["Mía"] == [vid(31)] and "Sin clasificar" not in por_rama(h)
    h = client.patch(f"/api/rutas/{rid}/videos/{vid(31)}", json={"rama_id": 0}).json()
    assert por_rama(h)["Sin clasificar"] == [vid(31)]
    assert client.post(f"/api/rutas/{rid}/ramas", json={"nombre": "  "}).status_code == 422
    assert client.patch(f"/api/rutas/{rid}/videos/{vid(31)}", json={"rama_id": 99999}).status_code == 404


def test_borrar_y_restaurar_la_hoja_con_su_tablero(client, yt):
    rid = importar(client)["ruta_id"]
    bid = client.post(f"/api/rutas/{rid}/tablero", json={}).json()["board_id"]
    antes, doc = client.get(f"/api/rutas/{rid}").json(), tablero(client, bid)
    token = client.delete(f"/api/rutas/{rid}").json()["undo_token"]
    assert client.get(f"/api/rutas/{rid}").status_code == 404 and client.get(f"/api/boards/{bid}").status_code == 404
    assert client.post(f"/api/trash/brain/{token}/restore").json()["restored"] == 1
    assert client.get(f"/api/rutas/{rid}").json() == antes and tablero(client, bid) == doc
    # si mientras tanto se ha hecho otra del mismo canal, no se pisa y la borrada sigue en la papelera
    token = client.delete(f"/api/rutas/{rid}").json()["undo_token"]
    otra = importar(client)["ruta_id"]
    assert client.post(f"/api/trash/brain/{token}/restore").status_code == 409
    assert any(e["token"] == token for e in client.get("/api/trash").json()["entries"])
    assert client.get(f"/api/rutas/{otra}").status_code == 200


# ── Tablero ───────────────────────────────────────────────────────────────────


def dibujada(client):
    rid = importar(client)["ruta_id"]
    return rid, client.post(f"/api/rutas/{rid}/tablero", json={}).json()["board_id"]


def solapes(doc):
    vs = [n for n in doc["nodes"] if n["kind"] == "video"]
    return [
        (a["id"], b["id"])
        for i, a in enumerate(vs)
        for b in vs[i + 1 :]
        if abs(a["x"] - b["x"]) < 200 and abs(a["y"] - b["y"]) < 200
    ]


def test_dibuja_un_tablero_propio(client, yt):
    rid, bid = dibujada(client)
    doc, _ = tablero(client, bid)
    tipos = [n["kind"] for n in doc["nodes"]]
    assert tipos.count("video") == 10 and tipos.count("rama") == 4 and tipos.count("ruta") == 1 and not solapes(doc)
    ids = {e["id"]: e for e in doc["edges"]}
    assert f"ruta_c:{vid(1)}:{vid(2)}" in ids and ids[f"ruta_d:{vid(1)}:{vid(21)}"]["dash"] == "dashed"
    por = {n["id"]: n for n in doc["nodes"]}
    for n in doc["nodes"]:  # cada vídeo, dentro del bloque de su rama
        if n["kind"] == "video":
            b = por[f"ruta_b:{n['rama']}"]
            assert (
                b["x"] <= n["x"]
                and n["x"] + n["w"] <= b["x"] + b["w"]
                and b["y"] < n["y"]
                and n["y"] + n["h"] <= b["y"] + b["h"]
            )
    # repetirlo no cambia nada ni hace otro tablero
    r = client.post(f"/api/rutas/{rid}/tablero", json={}).json()
    assert r["board_id"] == bid and tablero(client, bid)[0] == doc
    assert len(client.get("/api/boards").json()["boards"]) == 1


def test_resincronizar_respeta_el_tablero_tocado(client, yt):
    rid, bid = dibujada(client)
    doc, rev = tablero(client, bid)
    por = {n["id"]: n for n in doc["nodes"]}
    por[f"ruta_v:{vid(2)}"].update(x=5000, y=40, stroke="#ff0000")
    doc["nodes"].append({"id": "mia", "kind": "sticky", "x": 0, "y": 5000, "w": 100, "h": 100, "text": "nota"})
    doc["nodes"] = [n for n in doc["nodes"] if n["id"] != f"ruta_v:{vid(31)}"]
    doc["edges"].append({"id": "e1", "from": f"ruta_v:{vid(4)}", "to": f"ruta_v:{vid(13)}", "endHead": "arrow"})
    doc["edges"] = [e for e in doc["edges"] if e["id"] != f"ruta_d:{vid(1)}:{vid(21)}"]
    guardar(client, bid, doc, rev)
    for n in (5, 6, 7):
        yt.videos[vid(n)] = f"Cuántica: lección suelta {n}"
        yt.listas["PLcuantica01"][1].append(vid(n))
    importar(client)
    d2, _ = tablero(client, bid)
    p2 = {n["id"]: n for n in d2["nodes"]}
    for i, n in por.items():  # nada se mueve en horizontal, y lo de arriba tampoco en vertical
        if i in p2 and i != f"ruta_v:{vid(31)}":
            assert p2[i]["x"] == n["x"], i
    assert p2[f"ruta_v:{vid(2)}"]["x"] == 5000 and p2[f"ruta_v:{vid(2)}"]["stroke"] == "#ff0000" and "mia" in p2
    assert f"ruta_v:{vid(31)}" not in p2, "lo borrado del tablero no vuelve"
    assert all(f"ruta_v:{vid(n)}" in p2 for n in (5, 6, 7)) and not solapes(d2)
    h = client.get(f"/api/rutas/{rid}").json()
    deps = {(d["video"], d["necesita"]): d["manual"] for d in h["deps"]}
    assert deps.get((vid(13), vid(4))) is True and (vid(21), vid(1)) not in deps, "las flechas del tablero mandan"
    assert not [e for e in d2["edges"] if e["id"] == f"ruta_d:{vid(4)}:{vid(13)}"], "sin flecha doble"
    # recolocar lo devuelve todo a su sitio, con la nota intacta
    client.post(f"/api/rutas/{rid}/tablero", json={"recolocar": True})
    d3, _ = tablero(client, bid)
    p3 = {n["id"]: n for n in d3["nodes"]}
    assert p3[f"ruta_v:{vid(2)}"]["x"] < 2000 and f"ruta_v:{vid(31)}" in p3 and "mia" in p3 and not solapes(d3)


def test_mover_de_rama_se_refleja_en_el_tablero(client, yt):
    rid, bid = dibujada(client)
    h = client.get(f"/api/rutas/{rid}").json()
    rel = rama(h, "Relatividad")
    client.patch(f"/api/rutas/{rid}/videos/{vid(2)}", json={"rama_id": rel["id"], "antes_de": vid(11)})
    client.post(f"/api/rutas/{rid}/tablero", json={})
    doc, _ = tablero(client, bid)
    n = next(n for n in doc["nodes"] if n["id"] == f"ruta_v:{vid(2)}")
    ids = {e["id"] for e in doc["edges"]}
    assert n["rama"] == rel["id"] and n["num"] == 1 and n["stroke"] == rel["color"]
    assert (
        f"ruta_c:{vid(1)}:{vid(3)}" in ids
        and f"ruta_c:{vid(2)}:{vid(11)}" in ids
        and f"ruta_c:{vid(1)}:{vid(2)}" not in ids
    )


def test_si_se_borra_el_tablero_se_dibuja_otro(client, yt):
    rid, bid = dibujada(client)
    client.delete(f"/api/boards/{bid}")
    assert client.get(f"/api/rutas/{rid}").json()["board_id"] is None
    otro = client.post(f"/api/rutas/{rid}/tablero", json={}).json()["board_id"]
    assert otro != bid and len([n for n in tablero(client, otro)[0]["nodes"] if n["kind"] == "video"]) == 10


def test_lienzo_de_cientos_de_videos():
    ramas = [
        {"id": i, "nombre": f"R{i}", "videos": [{"id": f"{i:03d}{k:08d}", "titulo": "t"} for k in range(n)]}
        for i, n in enumerate([3, 120, 45, 2, 1, 80, 60, 9], 1)
    ]
    t = time.perf_counter()
    doc, puesto = rl.dibujar({}, {"id": 1, "titulo": "X", "ramas": ramas, "deps": []}, {})
    vacio = {"id": 9, "nombre": "Nueva", "videos": [{"id": "999" + "0" * 8, "titulo": "t"}]}
    doc["nodes"][3]["x"] += 7
    doc2, _ = rl.dibujar(doc, {"id": 1, "titulo": "X", "ramas": [*ramas, vacio], "deps": []}, puesto)
    assert time.perf_counter() - t < 1.5 and not solapes(doc) and not solapes(doc2)
    w, h = max(n["x"] + n["w"] for n in doc["nodes"]), max(n["y"] + n["h"] for n in doc["nodes"])
    assert 0.8 < w / h < 3.5


# ── Hojas a mano ──────────────────────────────────────────────────────────────


def test_hoja_a_mano_con_videos_enlaces_y_pasos(client, yt):
    h = client.post("/api/rutas", json={"titulo": "Aprender Rust", "ramas": ["Básico", "Avanzado"]}).json()
    assert h["a_mano"] and h["board_id"] and [r["nombre"] for r in h["ramas"]] == ["Básico", "Avanzado"]
    rid, basico = h["id"], rama(h, "Básico")["id"]
    texto = "\n".join(
        [
            "https://www.youtube.com/watch?v=abcdefghijk",
            "Leer el libro https://doc.rust-lang.org/book/",
            "Hacer los ejercicios",
            "",
        ]
    )
    r = client.post(f"/api/rutas/{rid}/videos", json={"texto": texto, "rama_id": basico}).json()
    assert len(r["anadidos"]) == 3
    vs = [v for v in r["videos"] if v["rama_id"] == basico]
    assert [(v["tipo"], v["titulo"], v["url"], v["num"]) for v in vs] == [
        ("video", "Vídeo de YouTube", None, 1),
        ("paso", "Leer el libro", "https://doc.rust-lang.org/book/", 2),
        ("paso", "Hacer los ejercicios", None, 3),
    ]
    paso = vs[2]["id"]
    assert paso.startswith(rutas.PASO) and len(paso) == 11
    # delante de otro; repetido = 409
    r = client.post(f"/api/rutas/{rid}/videos", json={"texto": "Instalar", "rama_id": basico, "antes_de": vs[0]["id"]})
    assert [v["titulo"] for v in r.json()["videos"] if v["rama_id"] == basico][0] == "Instalar"
    assert client.post(f"/api/rutas/{rid}/videos", json={"texto": "https://youtu.be/abcdefghijk"}).status_code == 409
    # un paso se marca aquí; un vídeo, como siempre (aunque su canal no esté en el Baúl)
    h = client.patch(f"/api/rutas/{rid}/videos/{paso}", json={"estado": "visto", "titulo": "Ejercicios 1–10"}).json()
    v = next(x for x in h["videos"] if x["id"] == paso)
    assert (v["estado"], v["titulo"], h["vistos"]) == ("visto", "Ejercicios 1–10", 1)
    assert client.patch(f"/api/rutas/{rid}/videos/abcdefghijk", json={"estado": "visto"}).status_code == 422
    r = client.put("/api/resources/youtube/abcdefghijk/estado", json={"estado": "visto", "ruta_id": rid})
    assert r.status_code == 200 and client.get(f"/api/rutas/{rid}").json()["vistos"] == 2
    # dependencias entre pasos, título y color
    assert client.put(f"/api/rutas/{rid}/deps", json={"video": paso, "necesita": vs[1]["id"]}).status_code == 200
    h = client.patch(f"/api/rutas/{rid}", json={"titulo": "Rust en serio"}).json()
    assert h["titulo"] == "Rust en serio"
    h = client.patch(f"/api/rutas/{rid}/ramas/{basico}", json={"color": "#FF0000"}).json()
    assert rama(h, "Básico")["color"] == "#ff0000"
    assert client.get("/api/rutas").json()["rutas"][0]["a_mano"]
    # el tablero se pone al día con lo añadido
    client.post(f"/api/rutas/{rid}/tablero", json={})
    doc, _ = tablero(client, h["board_id"])
    assert f"ruta_v:{paso}" in {n["id"] for n in doc["nodes"]}


def test_lo_renombrado_a_mano_no_lo_pisa_importar(client, yt):
    rid = importar(client)["ruta_id"]
    client.patch(f"/api/rutas/{rid}", json={"titulo": "Mi canal favorito"})
    client.patch(f"/api/rutas/{rid}/videos/{vid(1)}", json={"titulo": "La primera"})
    yt.videos[vid(1)] = "Cuántica: lección 1 (nuevo título)"
    importar(client)
    h = client.get(f"/api/rutas/{rid}").json()
    assert (
        h["titulo"] == "Mi canal favorito"
        and next(v for v in h["videos"] if v["id"] == vid(1))["titulo"] == "La primera"
    )


# ── Lo que sugiere el autor, fechas exactas y categorías de las notas ─────────


def test_ficha_de_un_video():
    datos = {
        "videoDetails": {
            "title": "Uno",
            "lengthSeconds": "61",
            "channelId": UC,
            "shortDescription": "Antes: https://youtu.be/bbbbbbbbbbb y https://www.youtube.com/watch?v=ccccccccccc&t=3",
        },
        "microformat": {"playerMicroformatRenderer": {"publishDate": "2021-03-04T10:00:00-08:00"}},
        "cards": {"x": [{"watchEndpoint": {"videoId": "ddddddddddd"}}, {"watchEndpoint": {"videoId": "aaaaaaaaaaa"}}]},
        "endscreen": {"y": {"watchEndpoint": {"videoId": "eeeeeeeeeee"}}},
    }
    f = yc.ficha_de(datos, "aaaaaaaaaaa")
    assert (f.titulo, f.duracion_s, f.canal_id) == ("Uno", 61, UC) and f.publicado
    assert f.sugeridos == ["ddddddddddd", "eeeeeeeeeee"] and f.en_descripcion == ["bbbbbbbbbbb", "ccccccccccc"]


def test_lo_que_enlaza_el_autor_y_la_fecha_exacta(client, yt):
    # el 3 enlaza al 1 (más antiguo: va antes) y al 21 (más nuevo: es su continuación); el 13, en la descripción, al 2
    yt.fichas = {
        vid(1): {"fecha": "2020-01-01"},
        vid(3): {"fecha": "2020-06-01", "tarjetas": [vid(1), vid(21)]},
        vid(21): {"fecha": "2022-01-01"},
        vid(13): {"fecha": "2021-01-01", "descripcion": f"Mira antes https://youtu.be/{vid(2)}"},
        vid(2): {"fecha": "2020-02-01"},
    }
    rid = importar(client)["ruta_id"]
    h = client.get(f"/api/rutas/{rid}").json()
    deps = {(d["video"], d["necesita"]): d["motivo"] for d in h["deps"]}
    assert (vid(21), vid(3)) in deps and deps[(vid(21), vid(3))].startswith("Continuación")
    assert (vid(13), vid(2)) in deps and "descripción" in deps[(vid(13), vid(2))]
    assert (vid(3), vid(1)) not in deps  # ya lo dice el orden de la rama Cuántica
    v1 = next(v for v in h["videos"] if v["id"] == vid(1))
    assert time.localtime(v1["publicado"]).tm_year == 2020 and v1["duracion_s"] == 600
    # se leen una vez: importar otra vez no vuelve a pedir las páginas de los vídeos
    yt.pedidas.clear()
    importar(client)
    assert not [u for u in yt.pedidas if "/watch?v=" in u]
    # una dependencia del autor quitada a mano no vuelve
    client.delete(f"/api/rutas/{rid}/deps/{vid(21)}/{vid(3)}")
    with get_db() as conn:
        conn.execute("UPDATE ruta_videos SET sugeridos=NULL WHERE ruta_id=?", (rid,))
    importar(client)
    assert (vid(21), vid(3)) not in {
        (d["video"], d["necesita"]) for d in client.get(f"/api/rutas/{rid}").json()["deps"]
    }


def test_un_video_anadido_a_mano_toma_titulo_y_fecha_de_su_pagina(client, yt):
    yt.fichas = {"abcdefghijk": {"titulo": "El de verdad", "fecha": "2019-05-05"}}
    rid = client.post("/api/rutas", json={"titulo": "A mano", "dibujar": False}).json()["id"]
    client.post(f"/api/rutas/{rid}/videos", json={"texto": "https://youtu.be/abcdefghijk"})
    v = client.get(f"/api/rutas/{rid}").json()["videos"][0]
    assert v["titulo"] == "El de verdad" and time.localtime(v["publicado"]).tm_year == 2019


def test_categorias_de_las_notas_como_ramas():
    vs = {
        "a1": rc.Vid("a1", "Qué es la entropía de verdad", 1),
        "a2": rc.Vid("a2", "La entropía y el tiempo", 2),
        "a3": rc.Vid("a3", "Un viaje a Marte", 3),
        "a4": rc.Vid("a4", "Volcanes de Marte", 4),
        "a5": rc.Vid("a5", "Recetas fáciles", 5),
    }
    res = rc.incorporar(list(vs), vs, [], [], categorias=["Ciencia/Física/Entropía", "Espacio/Marte"])
    assert {r.nombre: r.videos for r in res.ramas} == {"Entropía": ["a1", "a2"], "Marte": ["a3", "a4"]}
    assert res.sueltos == ["a5"]
    # una rama de categoría que borraste no vuelve
    res = rc.incorporar(list(vs), vs, [], [], quitadas={"nota:entropia"}, categorias=["Ciencia/Física/Entropía"])
    assert "Entropía" not in {r.nombre for r in res.ramas}
