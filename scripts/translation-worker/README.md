# Worker de traducción local

Traduce los artículos de Conozca con un modelo de Ollama en tu computadora, sin costo por uso.
El worker consulta al sitio por HTTPS: no hay que abrir puertos ni exponer Ollama a internet.

## Instalar (macOS)

1. `ollama pull translategemma:12b`
2. `npm run translate:worker:install` — lo deja corriendo y muestra el `TRANSLATION_WORKER_TOKEN`.
3. Pegar ese token en el `.env` del servidor y volver a desplegar.

Configuración: `~/.conozca-translation-worker/config.env`. Después de cambiarla, o de actualizar
el código del worker, repetir el paso 2. Para quitarlo:
`bash scripts/translation-worker/install-macos.sh --uninstall`.

Registro: `tail -f ~/Library/Logs/conozca-translation-worker.log`

## Qué traduce y en qué orden

1. Los artículos que un lector abrió en un idioma que falta.
2. Los publicados en los últimos 30 días.
3. Con `TRANSLATE_BACKLOG=true`, todo el archivo, del más nuevo al más viejo.

Cada traducción se hace una sola vez y queda guardada; las versiones de los editores no se tocan.
La bibliografía queda en su idioma. Si la Mac se apaga o duerme, retoma donde estaba.

Con `DEEPL_API_KEY` en el servidor, DeepL cubre los pedidos mientras el worker está apagado.
