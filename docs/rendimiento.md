# Auditoría de rendimiento

Página **Rendimiento** (menú «Vida») y tarjeta en **Hoy**. Funciona entera sin IA; la IA solo redacta la auditoría.

## Qué hace

- **Registro** (pestaña de partida, `app/registro.py` + `static/js/registro.js`): el mes natural de un vistazo,
  sacado de **todas tus rutinas**. Cada paso (o rutina sin pasos) es un hábito que toca los días de su regla desde que
  se creó: una rutina de los lunes sale 4 o 5 veces en el mes. Crear o borrar una rutina o un paso se ve al momento.
  Empieza de cero cada mes; dentro, semanas de lunes a domingo. Muestra las rutinas de hoy para marcarlas,
  cumplimiento y rachas, estudio por asignatura (contador), entreno y ajedrez (si hay pasos así), sueño, energía y
  palacio de la memoria, notas y flashcards y el resumen de cada semana.
- **Qué es cada paso** se lee de su título (`registro.CLASES`: gimnasio/abdomen/cardio → entreno, «ajedrez» al
  principio → ajedrez, estiramientos/ducha fría/meditación/activación → activación, luz solar, café, siesta, corte de
  pantallas, sin dopamina, registro…). Sin casar con nada, el paso cuenta igual para el cumplimiento.
- **Registro del día** (botón «Registrar»): la noche anterior, la mañana, los bloques de estudio, la tarde, cómo estás
  y el palacio. Viene relleno con lo que dicen tus rutinas marcadas (`registro.deducir`): activación matutina (pasos
  de activación de las rutinas de la mañana: todos = sí, algunos = parcial), despertar (hora de esa rutina), luz solar,
  café, siesta, entreno (minutos del contador o duración del paso; fin = su hora + duración o la hora de la marca),
  pantallas y hora de acostarte (corte y última marca de la rutina de la noche anterior) y blindaje de dopamina; lo que
  falte, de tu último registro. Sin bloques guardados, entran solos los del contador (con recall si ese día hubo
  flashcards o recuerdo activo). Cada campo precargado lleva su origen. Al guardar se marca el paso «Registro del
  día» de tus rutinas. En Ajustes se puede fijar una rutina para un campo o «Ninguna».
- **En la pantalla del ESP32**: la tecla 9 del mando abre ese mismo registro para rellenarlo con las flechas (OK guarda). Sin la
  nota ni la hora de la caída, que se conservan si ya estaban. Detalle en `esp32_deskclock/README.md`.
- **Hoy**: cuatro semáforos (balance metabólico, codificación, sueño y termorregulación, rotación) y las alertas. Sin
  registrar nada ya funcionan: miran el día «efectivo» (lo registrado y, en lo que falte, lo deducido de las rutinas
  y el contador). Desde las 18:00, **¿Cómo ha ido el día?** (energía, niebla y humor) con un toque. El aviso de la
  mañana (¿qué tal has dormido?) abre «Registrar»; en el portátil se sigue respondiendo desde la notificación.
- **Reglas** (código, sin IA; umbrales en Ajustes): alerta circadiana, termorregulación, ilusión de competencia,
  sobrecarga, blindaje de dopamina, fatiga persistente y desajuste circadiano. Cada alerta se guarda con su fecha
  y crea **una** tarea en la categoría «Rendimiento» (si ya hay una pendiente de la misma regla, no se repite).
- **Semana / mes**, **Exámenes** (salen de los eventos de tipo «Examen» del Calendario: la asignatura es la sigla
  antes de « · ») y **Correlaciones** (a partir de 21 días).
- **Auditoría**: «Auditar hoy» crea la tarea «Prioridad de mañana»; «Auditar la semana» la guarda también como nota
  en «Rendimiento - Auditorías».
- **Exportar** (Ajustes → Tus datos): JSON con todo, o CSV de días y de bloques.

## Configurar la IA

1. Consigue al menos una clave gratuita y ponla en `.env`:

   | Variable | Dónde se saca |
   |---|---|
   | `OPENROUTER_API_KEY` | https://openrouter.ai/settings/keys |
   | `GROQ_API_KEY` | https://console.groq.com/keys |
   | `GEMINI_API_KEY` | https://aistudio.google.com/apikey |
   | `GITHUB_MODELS_TOKEN` | Token de GitHub con permiso `models:read` |

2. Reinicia el panel (`systemctl --user restart panel-maestro`). En Ajustes de Rendimiento → «Modelos de IA» verás
   cuáles tienen clave, su uso de hoy y si alguno está en pausa.

**La lista de modelos** está en `app/llm_modelos.json`, ordenada de mejor a peor. Para cambiarla, cópiala a
`data/llm_modelos.json` (esa copia manda y no se sube a git) y edítala: añadir un proveedor compatible con la API de
OpenAI es añadir un bloque con `base_url`, `modelo`, `clave_env` y, si quieres, `limite_dia`, `cuota` (modelos que
comparten límite), `timeout_s`, `json_mode` y `extra` (campos que se envían tal cual). `"activo": false` lo desactiva.
Los límites por defecto salen de la lista [free-llm-api-resources](https://github.com/cheahjs/free-llm-api-resources)
(copia generada el 21 de mayo de 2026; el repositorio original ya no está publicado): revísalos de vez en cuando.

**Respaldo**: se prueba cada modelo en orden. Un 429 lo deja en pausa (lo que diga `Retry-After`, o 10 min); un 5xx o
un timeout se reintenta con espera creciente; una respuesta vacía, un JSON roto o que no cumple el esquema pasan al
siguiente. Un modelo sin clave, en pausa o sin cuota hoy se salta. Si no repites nada y los datos no cambiaron, se
devuelve la auditoría guardada sin llamar a nadie (botón «Repetir» para forzarla).

**Privacidad**: solo se envían métricas de 7 días, con fechas relativas (d-6 … d0) y asignaturas como letras; la
nota libre, solo si activas «Incluir mi nota libre». OpenRouter recibe `provider.data_collection = "deny"`. Aun así,
los niveles gratuitos de algunos proveedores pueden usar lo que reciben para entrenar (Google, fuera de la UE/EEE/UK).
El registro (`logs/panel.log` y la tabla `llm_registro`) guarda modelo, latencia y tipo de error, nunca el contenido.

**Instrucciones**: el prompt del sistema se edita en la pestaña Auditoría; el formato JSON se añade siempre al final.

## Tests

```bash
venv/bin/python -m pytest tests/test_rendimiento.py tests/test_rendimiento_ia.py tests/test_llm_router.py
```

El router se prueba con `httpx.MockTransport` (429 con y sin `Retry-After`, timeout, 5xx, JSON no válido, respuesta
vacía, esquema malo, cuotas compartidas, sin claves): ningún test sale a la red.
