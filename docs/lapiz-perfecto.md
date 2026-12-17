# Lápiz perfecto del tablero

El lápiz del Inbox tiene dos modos, junto a su botón: **Libre** (el de siempre) y **Perfecto** (lo dibujado se ordena al soltar).
`P` elige el lápiz; `P` otra vez cambia de modo. La chispa del botón indica que está en Perfecto.

## Qué hace

| Dibujas | Queda |
|---|---|
| Círculo, elipse, rectángulo, cuadrado, rombo, triángulo (de uno a cinco trazos) | La forma del tablero, en la cuadrícula si está activa |
| Línea o flecha (punta en el mismo trazo, en otro o en dos) | Una línea; si sus extremos llegan a formas, un conector anclado |
| Línea con vueltas entre formas | El conector curvo o en ángulo que más se parece |
| Letras, palabras, varias líneas | Un texto editable; dentro de una forma, el texto de esa forma |
| Punta junto a una línea recién hecha, o los lados que faltan | La línea pasa a flecha; las líneas, a figura |
| Lo que no se reconoce | La tinta, sin tocar |

- **Deshacer**: un `Ctrl+Z` devuelve los trazos originales, y no se vuelven a convertir.
- **Cuándo**: al instante, o preguntando antes (flecha junto al selector). Intro acepta, Esc deja el trazo. Aun «al instante», una
  lectura dudosa no cambia nada: solo se propone en la misma pastilla, que se va al seguir dibujando.
- Figuras grandes y líneas claras se convierten al soltar; lo pequeño espera 0,65 s y la escritura 1,5 s, por si faltan trazos.
  Si el lápiz vuelve a bajar mientras se lee lo anterior y el trazo nuevo va pegado, se lee todo junto (escribir deprisa o
  parar a pensar no corta la palabra).
- **Tamaño**: el texto sale con la letra del alto de lo escrito (0,85 del alto medio de la línea, entre 14 y 200 px en pantalla).

## Piezas

- `static/js/trazos.js` (`Trazos`): geometría pura. Ajusta cada figura al trazo y cuenta esquinas.
- `static/js/escritura.js` (`Escritura`): el lector. El mismo archivo es la página y el worker.
- `static/js/lapiz-perfecto.js` (`LapizPerfecto`): agrupa trazos, decide, crea los objetos y anima. `board.js` le pasa sus piezas en `montar`.
- `static/modelos/`: red (354 KB) y diccionario (32 000 palabras), con sus licencias. Se entrenan con `scripts/escritura/`.
- Preferencias: `tablero.lapiz` (`libre`/`perfecto`) y `tablero.lapiz-aplicar` (`instante`/`preguntar`).

Cada trazo entra primero en el tablero como trazo normal (un paso del historial) y la conversión es otro paso. Por eso ni el
autoguardado ni los conflictos necesitan saber nada: a medias siempre hay un tablero válido.

## Por qué un lector propio

- El reconocimiento del navegador (`navigator.createHandwritingRecognizer`) solo existe en ChromeOS.
- Un servicio externo obligaría a enviar los dibujos. Tesseract lee letra impresa, no manuscrita.
- Aquí todo ocurre en el navegador, en un worker, sin WebAssembly ni cambios en la CSP, y funciona sin conexión una vez cargado.

## Cuánto acierta

Con letra de 4 personas que no se usaron ni para entrenar ni para ajustar, y frases cotidianas que tampoco (520 muestras, 2026-12-12):

| | Frase entera bien leída | Se convierte sola (confianza ≥ 0,9) | De esas, correctas |
|---|---|---|---|
| Palabras corrientes | 81 % | 65 % | 96 % |
| Con nombres o términos fuera del diccionario | 64 % | 32 % | 93 % |
| Total | — | 53 % | 95 % |

Garabatos convertidos en texto: 0 de 80. Las mayúsculas no cuentan como error. La fila «fuera del diccionario» se midió antes de
añadir `vocabulario.txt`, así que con esos términos irá algo mejor; no hay una medida independiente.

Dos avisos sobre estas cifras: son pocas personas (varía mucho de una letra a otra: con las de ajuste salía 89 % y 74 %), y las
frases se componen juntando letras sueltas reales, no escritas de corrido.

## Límites

- **Letra ligada** (cursiva unida): no se ha entrenado con ella. Letra separada o de imprenta.
- Puntos flojos: la «I» mayúscula, «a»/«o», 5/S, y letras muy torcidas. Solo alfabeto español; no lee fórmulas.
- Estrellas, pentágonos, corazones y rectángulos claramente girados se quedan como trazo: el tablero no tiene esas formas.
- Una curva suelta que no une nada también se queda como trazo.
