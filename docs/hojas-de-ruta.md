# Hojas de ruta de los canales

Convierte cada canal de YouTube del Baúl en un tablero del Inbox: sus vídeos en ramas, en orden, con flechas de lo que
conviene ver antes y cuánto llevas visto.

## Uso

1. **Baúl → canal → «Hoja de ruta»**. Lee el canal en segundo plano; puedes cerrar la ventana y seguir.
2. **Revisa**: arrastra vídeos dentro de una rama o a otra (o con su menú: «Mover a otra rama…», «Conviene ver antes…»,
   «Quitar de la hoja»), quita dependencias con su ✕ y crea, renombra, ordena o elimina ramas.
3. **«Dibujar en el lienzo»** crea el tablero del canal y lo abre en su **vista propia** (`/ruta/<id>`): a pantalla completa,
   sin la lista del Inbox ni el selector de tableros, con «Baúl» para volver (F o Esc salen de la pantalla completa). En el
   Baúl, el botón ⤢ junto a «Hoja de ruta» la abre directamente. Es un tablero normal: se mueve, se edita, se le añade y se
   exporta; también sigue en el Inbox.

En el tablero, cada vídeo tiene marcador (quiero verlo) y círculo (visto); doble clic lo abre en YouTube. Doble clic en el
nombre de una rama la renombra, y «Hoja de ruta» (barra o cabecera del canal) abre la revisión. Volver a pulsar el botón del
Baúl, o «Buscar nuevos», añade solo los vídeos nuevos.

## De dónde salen los vídeos

| | Sin clave (por defecto) | Con `YOUTUBE_API_KEY` en `.env` |
|---|---|---|
| Fuente | Páginas públicas del canal | API oficial de YouTube |
| Alcance | Los ~30 más recientes y los de sus listas públicas | Todos |
| Fecha | Aproximada («hace 2 años») | Exacta |
| Si falla | Se reintenta; no se guarda nada a medias | Sin cuota o con clave mala, sigue con las páginas públicas y avisa |

La clave es gratuita y va solo en `.env`. Las listas que no han cambiado no se vuelven a pedir y las miniaturas se guardan en
la misma caché que las del Baúl.

## Cómo se ordena

Sin IA y siempre igual (`app/ruta_clasificar.py`): primero las listas del propio canal, luego las series («Parte 2», «#3»), y
por último los temas que se repiten en los títulos. Dentro de cada rama manda el orden de la lista o la fecha. Lo que no encaja
va a «Sin clasificar». Cada dependencia lleva su motivo (al pasar el ratón en la revisión); son propuestas deducidas de los
títulos, no del contenido.

## Lo que haces a mano manda

- Un vídeo colocado a mano no lo mueve ninguna sincronización; uno quitado no vuelve; una rama eliminada no se rehace; una
  dependencia quitada no se propone otra vez.
- Las flechas entre vídeos que dibujes o borres en el tablero también cuentan como dependencias puestas o quitadas.
- En el tablero, lo que muevas se queda donde esté. «Recolocar el tablero entero» (menú ⋯ de la revisión) es la única acción
  que lo devuelve todo a su sitio, y no toca lo demás que hayas dibujado.
- Hojas y ramas eliminadas van a la papelera 30 días.

## Estado

Es el del Baúl y la extensión: **visto**, **quiero verlo** («Para más tarde») o **pendiente**. Se actualiza al marcarlo en
cualquier sitio, al volver a la pestaña y, con el tablero a la vista, cada minuto. El **siguiente** de una rama es el primero
sin ver; si depende de otro que no has visto, la rama lo dice («Antes: …»).

## Por dentro

`app/youtube_canal.py` (leer) → `app/ruta_clasificar.py` (ordenar) → `app/rutas.py` (guardar, API, importación) →
`app/ruta_lienzo.py` (dibujar). Tablas `rutas`, `ruta_ramas`, `ruta_videos` y `ruta_deps` (migración 31). En el front,
`static/js/rutas.js` y `static/js/rutas-lienzo.js`. El tablero guarda solo qué es cada nodo y dónde está; título, número,
progreso y estado se leen de la hoja. Tests: `tests/test_rutas.py` y `tests/e2e/test_rutas.py` (sin tocar YouTube).
