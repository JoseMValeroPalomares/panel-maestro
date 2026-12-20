# Hojas de ruta

Convierte cada canal de YouTube del Baúl en un tablero del Inbox: sus vídeos en ramas, en orden, con flechas de lo que
conviene ver antes y cuánto llevas visto. También se hacen **a mano**, sin canal: ramas con vídeos de cualquier canal,
enlaces o pasos escritos.

## Hacer una a mano

**Inbox → «Nuevo» → «Hoja de ruta…»** (o «Nueva hoja de ruta» en la lista de acciones, `/`). Pide el título y, si quieres,
las ramas (una por línea); crea su tablero y abre la revisión. En cada rama, el campo de abajo añade una cosa por línea:

- la dirección de un vídeo de YouTube (el título, la miniatura y la fecha llegan solos en unos segundos);
- «Título https://…» o solo un enlace: un paso con enlace;
- cualquier otro texto: un paso escrito.

Pegar varias líneas añade varias. Los pasos se marcan como hechos aquí (los vídeos, como siempre: su estado es el del Baúl,
aunque su canal no esté en él). Doble clic en un paso del lienzo abre su enlace o, si no tiene, lo renombra.

## Cambiarla a tu gusto

En la revisión (en cualquier hoja, también las de un canal): el lápiz junto al título lo cambia; el menú de una rama cambia
su nombre, su color y su sitio; el de un vídeo o paso, su título (y el enlace de un paso). Lo renombrado a mano no lo pisa
ninguna importación. En el lienzo, las dependencias entre ramas se ven tenues y se iluminan las del vídeo elegido o bajo el
ratón; «Dependencias siempre a la vista» (clic derecho o `/`) las enseña todas.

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

Sin IA y siempre igual (`app/ruta_clasificar.py`): primero las listas del propio canal, luego las series («Parte 2», «#3»),
después las **categorías de tus notas** que salen en los títulos de al menos dos vídeos (muchas notas nacen de vídeos: «Física/
Cuántica» da la rama «Cuántica») y por último los temas que se repiten en los títulos. Dentro de cada rama manda el orden de la
lista o la fecha. Lo que no encaja va a «Sin clasificar». Cada dependencia lleva su motivo (al pasar el ratón en la revisión).

Tras leer el canal se abre la página de cada vídeo (hasta 60 por importación; los demás, la próxima vez, y cada uno una sola
vez). De ahí salen:

- **lo que sugiere el autor**: los vídeos de las tarjetas «i»/«?», de la pantalla final y de la descripción. Si el enlazado es
  más antiguo, conviene verlo antes («El autor lo enlaza desde…»); si es más nuevo, es su continuación. Solo entre vídeos de la
  hoja, sin círculos y sin repetir lo que ya dice el orden de la rama;
- **la fecha exacta** (las páginas del canal solo dicen «hace 2 años»): las ramas que salieron de un tema o de una categoría
  y que no has tocado se ordenan por ella, porque un vídeo más nuevo suele continuar a uno anterior.

Si YouTube no responde, se deja para la próxima vez: no es imprescindible.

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
`app/ruta_lienzo.py` (dibujar). Tablas `rutas`, `ruta_ramas`, `ruta_videos` y `ruta_deps` (migración 31); la 37 añade las hojas a
mano (clave `manual:…`), los pasos (`ruta_videos.tipo = 'paso'`, id «~» + 10 cifras, con `url` y `estado` propios), los títulos
cambiados a mano (`titulo_manual`) y la caché de lo que enlaza cada vídeo (`sugeridos`, `youtube_canal.leer_video`). En el front,
`static/js/rutas.js` y `static/js/rutas-lienzo.js`. El tablero guarda solo qué es cada nodo y dónde está; título, número,
progreso y estado se leen de la hoja. Tests: `tests/test_rutas.py` y `tests/e2e/test_rutas.py` (sin tocar YouTube).
