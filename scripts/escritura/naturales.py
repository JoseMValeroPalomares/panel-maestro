# Frases naturales, con y sin palabras de diccionario. `ajuste` y `prueba` no comparten ni personas ni frases.
import json
import random
import re

import datos

W = datos.leer()
todos = sorted(W)
random.Random(7).shuffle(todos)
F = todos[:8]
A = """Comprar pan|Hola|Llamar a mamá|Examen 25 mayo|Repasar tema 3|mañana|¿Qué hora es?|Ideas para el proyecto|Reunión a las 10|Pagar luz|lunes|Entregar práctica|año nuevo|Copia de seguridad|Servidor|Base de datos|Cuenta atrás|Ir al gimnasio|Niño|Revisar código|Versión 2|Gastos|Vacaciones|Cumpleaños Marta|Planificación semanal|Leer 20 páginas|Resumen|Urgente!|Cena con Álex|Física|Integral|Ejercicio 14|Redes|Pruebas|Diseño|Sí|No|Inicio|Fin|Objetivo
Uvicorn|Kubernetes|Iñaki|Docker|FastAPI|Waybar|Arduino|Zubiri|Hyprland|Grafana|Backend|Frontend|Git push|Nginx|SQLite|Raspberry|Beatriz Olmedo|Torredonjimeno|Linares|ESP32|Trello|Moodle|Notion|Pytest|Webhook"""
B = """Hacer la compra|Buenas|Escribir a Pablo|Entrega 12 junio|Estudiar tema 5|ayer|¿Cuándo es?|Tareas de casa|Clase a las 9|Cambiar bombilla|viernes|Preparar presentación|baño|Pedir cita médico|Red|Interfaz|Lista de espera|Salir a correr|Pequeño|Arreglar error|Fase 4|Ahorro|Viaje a Granada|Regalo Lucía|Plan del mes|Ver 3 vídeos|Conclusión|Importante!|Comida con Raúl|Química|Derivada|Problema 27|Sistemas|Errores|Dibujo|Entrada|Salida|Idea|Dudas|Corazón
Postgres|Ansible|Begoña|Podman|Django|Sway|Micropython|Etxebarria|Wayland|Prometheus|Middleware|Endpoint|Git pull|Caddy|MariaDB|Banana Pi|Rocío Valenzuela|Mancha Real|Úbeda|STM32|Jira|Obsidian|Todoist|Eslint|Websocket"""
D = {l.split()[0].lower() for l in open("palabras.txt") if l.strip()}
pal = lambda t: [p for p in (re.sub(r"[^a-záéíóúñü]", "", x.lower()) for x in t.split()) if len(p) > 1]
for nombre, txt, gente, sem in (("ajuste", A, F[:4], 1), ("prueba", B, F[4:], 2)):
    r = random.Random(sem)
    out = []
    frases = [x for l in txt.split("\n") for x in l.split("|")]
    for quien in gente:
        for t in frases:
            for _ in range(2):
                fuera = any(p not in D for p in pal(t))
                out.append(
                    [
                        t,
                        [
                            [[round(float(a), 1), round(float(b), 1)] for a, b in q]
                            for q in datos.deformar(datos.componer({k: W[k] for k in gente}, quien, t, r), r)
                        ],
                        fuera,
                    ]
                )
    for _ in range(80):
        out.append(["", [q.tolist() for q in datos.deformar(datos.garabato(r), r)], False])
    r.shuffle(out)
    json.dump(out, open(f"{nombre}.json", "w"))
    print(nombre, len(out), "fuera de diccionario", sum(o[2] for o in out))
