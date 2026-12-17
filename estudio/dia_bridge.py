"""El día en la placa: la rutina de hoy y el pomodoro del contador (Uso real, tanda 2; firmware 2026.12).

No abre conexión propia (la placa admite pocos clientes): va dentro de la de `SpotifyBridge`, que le pasa el
WebSocket (`bucle`) y los mensajes que llegan (`recibir`). Solo actúa si el latido de la placa trae `"rutina": 1`.

Panel → placa
  rutina_dia      la rutina de hoy como guía (pasos con hora; marcar es opcional). Se manda al conectar y cuando
                  cambia (se mira cada 30 s, o al momento tras una marca).
  pomodoro_sync   el contador en modo pomodoro (`app/contador.py`): manda el panel. Se manda cuando cambia
                  `contador.version()` y, en marcha, cada minuto para corregir la deriva del reloj de la placa.
Placa → panel
  rutina_marcar   {id, ok}: marca o desmarca hoy ese paso (`items.set_done`, como la casilla de Hoy).
  pomodoro_action lo que se hizo con el mando, con el estado en que quedó la placa (`run_state`): se aplica al contador
                  de forma idempotente (empezar, pausar, seguir, cerrar o cambiar los minutos), así un eco nunca
                  provoca un bucle: el contador cambia, sale un `pomodoro_sync` y la placa ya estaba así.

Todo lo que toca la BD va en un hilo (`asyncio.to_thread`): esto corre en el bucle de asyncio."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import date

from fastapi import HTTPException

log = logging.getLogger(__name__)

RUTINA_CADA_S = 30
POMO_MIRAR_S = 2
POMO_REENVIO_S = 60
MAX_PASOS = 24
TITULO_BYTES = 39  # char[40] en la placa (pomodoro::what, rutina::name)
PASO_BYTES = 47  # char[48]


def _corta(texto: str, max_bytes: int) -> str:
    """Recorta sin partir un carácter UTF-8 (la placa copia bytes) y con «…» si sobra."""
    texto = (texto or "").strip()
    if len(texto.encode()) <= max_bytes:
        return texto
    while texto and len((texto + "…").encode()) > max_bytes:
        texto = texto[:-1]
    return texto.rstrip() + "…"


# ─────────────────────────────────────────────
# Lo que se manda (puro: así se prueba sin placa)
# ─────────────────────────────────────────────


def rutina_payload(dia: dict, fecha: str) -> dict:
    """De `/api/routines/day` a `rutina_dia`: todos los pasos de hoy de todas las rutinas, en orden de reloj.
    Una rutina sin pasos es un paso ella misma."""
    pasos: list[dict] = []
    for r in dia.get("rutinas", []):
        if r.get("steps"):
            for s in r["steps"]:
                pasos.append({"id": s["id"], "t": s["title"], "h": s.get("at"), "f": s.get("end"), "ok": s["done"]})
        else:
            pasos.append({"id": r["id"], "t": r["title"], "h": r.get("due_time"), "f": None, "ok": r["done"]})
    pasos.sort(key=lambda p: p["h"] or "99:99")
    out = []
    for p in pasos[:MAX_PASOS]:
        q = {"id": p["id"], "t": _corta(p["t"], PASO_BYTES), "ok": bool(p["ok"])}
        if p["h"]:
            q["h"] = p["h"][:5]
        if p["f"]:
            q["f"] = p["f"][:5]
        out.append(q)
    rutinas = dia.get("rutinas", [])
    titulo = rutinas[0]["title"] if len(rutinas) == 1 else "Rutina de hoy"
    return {"type": "rutina_dia", "fecha": fecha, "titulo": _corta(titulo, TITULO_BYTES), "pasos": out}


def pomodoro_payload(estado: dict) -> dict:
    a = estado.get("activa")
    p = (a or {}).get("pomodoro")
    if not a or not p:
        return {"type": "pomodoro_sync", "run": "stopped"}
    return {
        "type": "pomodoro_sync",
        "run": "running" if a["estado"] == "marcha" else "paused",
        "phase": "work" if p["fase"] == "trabajo" else "break",
        "work_min": p["trabajo"],
        "break_min": p["descanso"],
        "remaining_sec": max(0, int(round(p["queda"]))),
        "titulo": _corta(a.get("titulo") or "", TITULO_BYTES),
    }


# ─────────────────────────────────────────────
# Lo que se aplica (en un hilo)
# ─────────────────────────────────────────────


def leer_rutina() -> dict:
    from app.calendar import api_routines_day

    hoy = date.today().isoformat()
    return rutina_payload(api_routines_day(date_=hoy), hoy)


def leer_pomodoro() -> dict:
    from app import contador

    return pomodoro_payload(contador.estado())


def marcar(item_id: int, ok: bool) -> None:
    from app.items import set_done

    set_done(int(item_id), bool(ok), date.today().isoformat())


def aplicar_accion(m: dict) -> None:
    """Una acción del mando sobre el contador. Idempotente: mira cómo quedó la placa (`run_state`)."""
    from app import contador

    accion, quedo = m.get("action"), m.get("run_state")
    trabajo = max(1, min(180, int(m.get("work_min") or 25)))
    descanso = max(1, min(60, int(m.get("break_min") or 5)))
    activa = contador.estado()["activa"]
    try:
        if accion == "start_pause":
            if quedo == "running":
                if not activa:
                    contador.empezar(
                        contador.EmpezarIn(
                            titulo="Pomodoro", pomodoro=contador.PomodoroIn(trabajo=trabajo, descanso=descanso)
                        )
                    )
                    return
                if not activa.get("pomodoro"):
                    contador.pomodoro(contador.PomodoroCambio(trabajo=trabajo, descanso=descanso))
                if activa["estado"] != "marcha":
                    contador.seguir()
                else:
                    contador.latido()  # quien usa el mando está ahí: que no salte la pausa «sin señal»
            elif quedo == "paused" and activa and activa["estado"] == "marcha":
                contador.pausar()
        elif accion == "reset":
            if activa and activa.get("pomodoro"):
                contador.completar(contador.CompletarIn(marcar=False))  # cierra la sesión; el tiempo cuenta
        elif accion == "preset":
            if activa and activa.get("pomodoro"):
                contador.pomodoro(contador.PomodoroCambio(trabajo=trabajo, descanso=descanso))
    except HTTPException as e:  # carrera con otro cliente (p. ej. ya no hay nada en marcha): nada que hacer
        log.info("dia-bridge: %s → %s", accion, e.detail)


# ─────────────────────────────────────────────
# El puente
# ─────────────────────────────────────────────


class DiaBridge:
    def __init__(self) -> None:
        self.activo = False  # la placa lo entiende (latido con "rutina": 1)
        self._despierta = asyncio.Event()
        self._ultima_rutina: str | None = None
        self._ultimo_pomo: str | None = None

    def latido(self, data: dict) -> None:
        nuevo = bool(data.get("rutina"))
        if nuevo and not self.activo:
            self._despierta.set()
        self.activo = nuevo

    async def recibir(self, data: dict) -> None:
        tipo = data.get("type")
        try:
            if tipo == "rutina_marcar" and data.get("id"):
                await asyncio.to_thread(marcar, data["id"], data.get("ok", True))
                self._ultima_rutina = None  # que se vuelva a mandar ya (y el resto de la rutina, al día)
                self._despierta.set()
            elif tipo == "pomodoro_action":
                await asyncio.to_thread(aplicar_accion, data)
                self._despierta.set()
        except Exception:  # noqa: BLE001 — un fallo de aquí no debe tirar la conexión de la música
            log.exception("dia-bridge: no se pudo aplicar %s", tipo)

    async def bucle(self, ws) -> None:
        from app import contador

        self._ultima_rutina = self._ultimo_pomo = None  # tras reconectar se manda todo otra vez
        version, rutina_t, pomo_t = None, 0.0, 0.0
        while not ws.closed:
            if self.activo:
                ahora = time.monotonic()
                if self._ultima_rutina is None or ahora - rutina_t >= RUTINA_CADA_S:
                    rutina_t = ahora
                    texto = json.dumps(await asyncio.to_thread(leer_rutina), ensure_ascii=False)
                    if texto != self._ultima_rutina:
                        self._ultima_rutina = texto
                        await ws.send_str(texto)
                v = contador.version()
                corre = self._ultimo_pomo is not None and '"running"' in self._ultimo_pomo
                if v != version or (corre and ahora - pomo_t >= POMO_REENVIO_S):
                    version, pomo_t = v, ahora
                    pomo = await asyncio.to_thread(leer_pomodoro)
                    texto = json.dumps(pomo, ensure_ascii=False)
                    # «parado» solo si antes había algo: al conectar no se para un pomodoro que la placa llevaba sola
                    nada = pomo["run"] == "stopped" and self._ultimo_pomo is None
                    if not nada and texto != self._ultimo_pomo:
                        await ws.send_str(texto)
                        self._ultimo_pomo = texto
            self._despierta.clear()
            try:
                await asyncio.wait_for(self._despierta.wait(), POMO_MIRAR_S)
            except TimeoutError:
                pass
