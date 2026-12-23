# Reloj de escritorio ESP32 (`esp32_deskclock/`)

Firmware de la pantalla de estudio: reloj, música que suena en el PC, calendario sincronizado con
iCloud, la rutina de hoy, el registro del día, pomodoro, repaso y lectura de las notas del Cerebro. Se maneja con el mando IR. El panel
(`estudio/` en la raíz del repo) se conecta a él por WebSocket como cliente y le manda la música,
el calendario, las notas, la rutina de hoy y el estado del pomodoro.

## Hardware

| Pieza | Pines |
|---|---|
| ESP32 DevKit (4 MB de flash) | — |
| Pantalla ILI9341 320×240 (SPI) | CS 15, DC 2, RST 4, MOSI 23, SCK 18, MISO 19 (táctil sin cablear, CS 21) |
| Tarjeta microSD (mismo bus SPI) | CS 5 |
| RTC DS3231 (I²C) | SDA 32, SCL 33 |
| Receptor IR HX1838 (mando NEC) | 34 |
| DHT22 / AM2302 (temperatura y humedad) | 25 |

Los pines de la pantalla van en `TFT_FLAGS` de `build_and_upload.sh`; el resto en `config.h`.

## Compilar y subir

```bash
cd esp32_deskclock
cp secrets.example.h secrets.h          # pon el WiFi; secrets.h está en .gitignore
./build_and_upload.sh /dev/ttyUSB0      # compila y sube (sin puerto, lo busca solo)
./build_and_upload.sh --compile-only    # solo compila (BUILD_DIR=<carpeta> para no ensuciar)
```

El script instala con `arduino-cli` el núcleo `esp32:esp32` y las librerías (TFT_eSPI, RTClib,
IRremote, ArduinoJson, DHT, AsyncTCP y ESPAsyncWebServer de ESP32Async) si faltan. Usa la partición
**«Huge APP»** (3 MB de programa, sin OTA): el primer volcado cambia la tabla de particiones, pero
la NVS (minutos del pomodoro, racha, ajustes) se conserva.

Al arrancar intenta el WiFi sin bloquear; la hora sale del RTC y se corrige por NTP cada 6 h
(hora de Madrid con cambio de horario). Si los colores salen invertidos en tu pantalla, añade
`-DTFT_INVERSION_ON=1` a `TFT_FLAGS`.

En el `.env` del panel basta `ESP32_HOST=auto`: el panel busca la placa sola (por su nombre mDNS
`panel-estudio.local`, la última IP, su MAC o la reserva `192.168.1.60`) y la sigue si cambia de dirección.
Se ve y se comprueba en Ajustes → «Red y dispositivos» o con `python -m scripts.red --redetectar`.
Conviene reservarle `192.168.1.60` en el DHCP del router. Guía: `docs/red.md`.

### Qué debe verse por el puerto serie (115200 baudios)

```
--- Panel ESP32: arrancando ---
flash: 8 de 896 KB usados
SD: no hay (no hace falta)
hora: tomada del RTC
arranque: firmware 2026.12.5, MAC 24:0a:c4:12:34:56, motivo: encendido
WiFi: 192.168.1.60 (-58 dBm), panel-estudio.local anunciado
hora: sincronizada por NTP
```

- `motivo: vigilante` = la placa se reinició sola porque `loop()` estuvo 20 s colgado; `tension` = alimentación
  floja (cable o cargador); `error` = fallo del programa (el volcado sale justo antes en el serie).
- `memoria: quedan N KB…` solo aparece si baja de 40 KB (no debería: en reposo hay unos 150 KB libres).
- `WiFi: sin conexión desde hace 30 s, reconectando` y, al volver, otra línea `WiFi: … anunciado`.
- Abrir el puerto serie reinicia la placa (es normal en estas placas: la línea DTR hace de botón de reset).

## Mando

| Tecla | Qué hace |
|---|---|
| 1 · 2 · 3 · 4 · 5 · 0 | Reloj · Calendario · Rutina · Pomodoro · Ajustes · Notas |
| ← → | Pantalla anterior / siguiente, en el orden Reloj, Calendario, Rutina, Notas, Pomodoro, Ajustes (en el calendario, día; con música, canción; leyendo una nota, la nota anterior / siguiente) |
| ↑ ↓ | Mover selección; con música, volumen; en el pomodoro parado, minutos de trabajo; leyendo una nota, desplazar el texto |
| OK | Acción principal: play/pausa, abrir día, marcar un paso de la rutina (opcional), arrancar pomodoro, abrir una nota (y, ya abierta, abrirla en el PC) |
| * | Atrás: cerrar, volver a hoy, reiniciar pomodoro. En el reloj, ver ya la nota de repaso que esté esperando (aunque el repaso automático esté apagado) |
| # | Ir al reloj |
| 6 · 7 · 8 | Pomodoro 25+5 · 50+10 · 90+15 |
| 9 | Registro del día (el de Rendimiento → «Registrar»): ↑ ↓ campo, ← → cambiar, OK guardar, * salir |

Mantener pulsada una flecha repite. Cada pantalla dibuja abajo las teclas que tiene.

## Archivos (flash interna)

Desde 2026.12.2 los datos van en la flash de la placa (LittleFS, 896 KB): `/eventos.json` (calendario, con `uid` y horas)
y `/background.bin` (fondo de 160×120). La SD ya no hace falta: solo se mira al arrancar y, si hay una, se copian a la
flash los archivos que falten. Se escriben de forma atómica y solo si han cambiado.

## Dibujo y movimiento

- Dos búferes: mientras uno viaja por DMA se pinta el otro. Un repintado entero cuesta unos 34 ms (lo que tarda el bus).
- El cambio de pantalla usa el desplazamiento por hardware del ILI9341: solo se pintan las columnas que entran.
- `src/ui/anim.h`: curvas y muelles de `static/css/ds.css`. En reposo no se repinta nada.
- `./build_and_upload.sh /dev/ttyUSB0 --debug`: medidas y capturas por el puerto serie (`src/app/debug.h`).

## Protocolo con el panel

WebSocket en `ws://<placa>/ws`, mensajes JSON (`src/app/protocol.cpp`). El panel manda
`nowplaying`, `review_note`, `calendar_sync_full` y, como binario, la carátula: 4 bytes de cabecera
(ancho y alto, big-endian) + píxeles RGB565 big-endian, hasta 160×160 (`estudio/main.py` la manda a
120×120). Una imagen de 160×120 se guarda como fondo. El ESP32 difunde a todos los clientes
`cmd` (mando de música), `open_note_request`, `rutina_marcar`, `pomodoro_action`, `registro_pedir` y `registro_guardar`.

### Rutina de hoy y pomodoro (firmware 2026.12, `estudio/dia_bridge.py`)

Sustituyen a las antiguas listas de tareas (sus mensajes `checklist_*` se ignoran). El latido lleva `"rutina": 1`
y solo entonces el panel manda:

- `{"type":"rutina_dia","fecha":"AAAA-MM-DD","titulo","grupos":[{"t","h"}],"pasos":[{"id","t","h":"HH:MM","f":"HH:MM","ok","g"}]}`: la rutina
  de hoy como guía (pantalla 3 y el «Ahora · …» del reloj). Vive en memoria; la de otro día no se enseña. OK marca o
  desmarca un paso y la placa manda `{"type":"rutina_marcar","id","ok"}` (marcar es opcional).
  Desde 2026.12.3, `grupos` son las rutinas del día (título y hora, máx. 8) y `g` dice a cuál va cada paso: la pantalla
  las separa con su título, su hora y lo que llevan (2/5). Si los pasos no tienen hora, «Ahora» es el primero sin marcar
  de la última rutina que empezó. Los dos campos son opcionales: sin ellos sale una sola lista.
- `{"type":"pomodoro_sync","run":"running|paused|stopped","phase":"work|break","work_min","break_min","remaining_sec","titulo"}`:
  el contador del panel en modo pomodoro (`app/contador.py`) manda; la placa lo adopta y sigue contando sola. Lo que
  se hace con el mando en el pomodoro (OK, *, 6 · 7 · 8) sale como
  `{"type":"pomodoro_action","action":"start_pause|reset|preset","run_state","work_min","break_min"}` y el panel lo
  aplica al contador (empieza, pausa, sigue, cierra o cambia los minutos).

### Registro del día (firmware 2026.12.4, `estudio/registro_placa.py`)

La tecla 9 abre el registro del día con los campos del formulario de la web, ya relleno con lo guardado y, en lo que falte,
con lo que dicen las rutinas, el contador y el último registro. Todo se elige con ← → (las horas, de 5 en 5 min; manteniendo
la flecha o pulsándola deprisa, de 30 en 30 a partir de la cuarta; por debajo del mínimo, vacío). ↑ en el primer campo va al último. No están la nota ni la hora de la caída de cada
bloque, que habría que escribir: si ya estaban, se conservan. Antes de las 5:00 se registra el día que acaba.

- Placa → panel: `{"type":"registro_pedir"}` al abrir y `{"type":"registro_guardar","fecha","valores":{campo: valor|null}}` con OK
  (solo lo tocado).
- Panel → placa: `{"type":"registro_dia","fecha","registrado","listas":{nombre:[[valor, texto]]},"secciones":[…],"campos":[…]}` (los
  atributos de cada campo, en `estudio/registro_placa.py`) y `{"type":"registro_guardado","ok","alertas"|"error"}`.
- Los campos los decide el panel: añadir uno o cambiar sus opciones no pide volver a grabar la placa (límites en
  `src/model/registro.h`; los vigila `tests/test_registro_placa.py`).
- Salir sin guardar conserva lo tocado mientras sea el mismo día y la placa no se apague.

La placa es siempre el **servidor**: nunca llama al panel, así que no le afecta que el panel vaya por HTTPS,
que escuche solo en `127.0.0.1` ni que cambie de IP, y no guarda ninguna dirección del panel. El navegador (Ajustes →
«Red y dispositivos») tampoco le habla directamente: entra por el puente `wss://<panel>/estudio/ws` (`estudio/main.py`).

**Latido** (`heartbeat`): cada 30 s, y en cuanto entra un cliente o cambia el WiFi, la placa difunde
`{"type":"heartbeat","ip","mac","host","fw","uptime","heap","heap_min","rssi","clients","sd","reset"}`.
El panel lo usa para anotar dónde está la placa y cómo está (`core/red.py`); `heartbeat_get` lo pide al momento.

**Carátula**: va después del `nowplaying` que estrena su título, pero el firmware ya no depende del orden: una
imagen que llega justo antes de su título (2,5 s) se conserva, y `"has_art": false` suelta la anterior.

**mDNS**: `panel-estudio.local`, servicio `_http._tcp` con TXT `app=panel-estudio`, `fw=<versión>`, `ws=/ws`.
`GET /` responde `Panel de estudio ESP32` (así comprueba el panel que una IP es la placa).

**Vigilante**: si `loop()` deja de dar vueltas 20 s, la placa se reinicia; el motivo del último arranque va en el
latido (`reset`) y en el serie.

### Calendario (Panel ↔ ESP32)

El calendario del Panel (`/calendario`, tabla `events`) es el centro; `estudio/calendar_sync.py` lo
sincroniza cada 8 min (o con «Sincronizar ahora») con iCloud y con la placa, en tres vías y por `uid`:

1. El panel pide la lista: `{"type": "calendar_get"}` → el ESP32 contesta
   `{"type": "calendar_list", "events": [{"uid", "date": "AAAA-MM-DD", "title", "type": "evento|examen|entrega"}]}`.
2. Compara con el Panel y con la «última vez» (`estudio/calendar_sync_v2.json`): lo creado, cambiado o
   borrado en la placa pasa al Panel (el día, el título y el tipo; la hora se conserva), y al revés.
3. Manda la lista completa: `{"type": "calendar_sync_full", "events": [{"uid", "date", "title", "type",
   "time"?: "HH:MM", "end"?: "HH:MM"}]}`. `time` y `end` solo van en eventos con hora; la placa los enseña y ordena
   el día con ellos (desde 2026.12.2), pero no los devuelve.
   Un evento de tipo `bloque` del Panel llega como `evento`.

Guardas: si la placa devuelve 0 eventos cuando antes había más de 3, o el Panel está vacío, ese ciclo
no toca nada. Lo borrado en el Panel por la sincronía va a su papelera (30 días).

Pantalla Notas: el ESP32 difunde `notes_list_request` y el panel contesta `notes_list`
(`[{id, title, category}]`, sin notas cifradas ni índices); al abrir una, `note_request` con su
`note_id` y el panel contesta `note_content` (texto plano, sin Markdown). La web activa o desactiva
que la nota de repaso salga sola con `review_set` (`enabled`); el ESP32 lo guarda en NVS
(`review_auto`) y difunde `review_state`, también en la respuesta a `get_state`.

## Desarrollo en el PC (sin placa)

```bash
make -C tools/host test                    # tests de la lógica con ASan/UBSan
make -C tools/host preview OUT=/tmp/capt   # PNG de cada pantalla
python3 tools/make_fonts.py                # regenera fuentes e iconos (Inter y Lucide del panel)
```

Necesitan `g++` y ArduinoJson en `~/Arduino/libraries/ArduinoJson` (lo deja el script de
compilación; otra ruta con `ARDUINOJSON=...`). La interfaz se compila igual para la placa y para el
PC (`src/platform/platform.h` separa lo que depende del hardware).

## Estructura

- `esp32_deskclock.ino`: `setup()` / `loop()`; solo `loop()` dibuja y toca la SD, la red solo encola.
- `src/gfx/`: compositor por franjas con suavizado; repinta solo lo que cambia. Fuentes Inter.
- `src/ui/`: pantallas, ventanas (repaso, día, avisos) y teclas.
- `src/model/`: calendario, rutina, registro del día, pomodoro, música, repaso y fondo.
- `src/app/`: dispositivo (WiFi, SD, RTC, IR, DHT, servidor) y protocolo.
- `tools/`: fuentes y compilación en el PC.
