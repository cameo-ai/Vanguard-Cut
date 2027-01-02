# Dónde continuar (al 2 de enero de 2027)

## Punto de partida
- Repositorio (privado): https://github.com/cameo-ai/Vanguard-Cut
- Rama de trabajo: `feat/preserve-foundation-phase-01`. **No partir de `main`**: está atrasada.
- PC del usuario: Windows, PowerShell, `C:\Users\Fer\Documents\Vanguard-Cut`.

## Cómo trabajar con el usuario
- Responder en español.
- Incluir siempre `npm run desktop` en los comandos.
- **Al terminar cada trabajo, actualizar este archivo y subirlo**: el usuario alterna entre varias IA.
- Si no se puede leer o subir al repositorio, decirlo antes de programar, para no repetir trabajo sobre código viejo.
- Cada video, audio, foto y texto debe tener su propia fila en la línea de tiempo, sin montarse.
- Pruebas: `npm test` (259 pasaban).

## Hecho el 1-2 de enero de 2027
- Audio importado en su pista y una fila por archivo, foto y texto.
- Vista general sobre la línea de tiempo: `www/timeline-overview.js`.
- Stickers con fila propia, mover y cambiar duración (también los 12 emojis del panel).

## Ramas duplicadas (no fusionar)
- `vista-general`: otra versión de la vista general hecha sobre código antiguo (`www/overview.js`).
- `feat/vista-general`: ya incluida en la rama de trabajo.
Se pueden borrar si el usuario lo aprueba.

## Por comprobar
- Todo lo anterior en el PC del usuario (probado en un navegador).
- Archivo exportado: audio en A2, transiciones, subtítulos, stickers, textos, imágenes y fundidos.
- En la prueba de navegador aparece `Timed out waiting for video loadedmetadata`; no se investigó la causa.

## Pendiente
1. Guardar textos, stickers, carátula e imágenes en el proyecto (hoy se pierden al cerrar). Es lo más urgente.
2. Los subtítulos comparten una fila.
3. Carátula e imágenes no desplazan música, textos ni stickers; las imágenes tampoco los subtítulos.
4. La imagen puesta al final no se reproduce (la vista previa para al acabar el video).
5. La misma transición se aplica a todos los cortes.
6. Marcas al ritmo de la música (propuesta desde DaVinci Resolve).

## Ideas propuestas, no pedidas aún
Bajar la música cuando hay voz, marcadores, normalizar audio, voz en off, fotogramas clave, aislar la voz.

## Archivos clave
- `www/src/platform/timeline-workspace.mjs`: línea de tiempo.
- `www/src/core/timeline-rows.mjs`: filas por archivo.
- `www/src/platform/timeline-media-import.mjs`: importación.
- `www/timeline-export.js`: exportación.
- `www/extras.mjs` (imágenes, favoritos, fundidos), `www/texts.js` (textos), `www/captions-stickers.js` (subtítulos y stickers), `www/timeline-overview.js`.
