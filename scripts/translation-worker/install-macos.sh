#!/bin/bash
# Instala el worker de traducción como servicio del usuario en macOS (arranca al iniciar sesión).
# Se copia fuera de ~/Documents porque macOS no deja que los servicios lean esa carpeta.
set -euo pipefail

LABEL="org.conozca.translation-worker"
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.conozca-translation-worker"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/conozca-translation-worker.log"

if [ "${1:-}" = "--uninstall" ]; then
    launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Servicio quitado. La configuración sigue en $DEST"
    exit 0
fi

NODE="$(command -v node)" || { echo "Falta Node.js"; exit 1; }
"$NODE" -e 'process.exit(typeof process.loadEnvFile === "function" ? 0 : 1)' || { echo "Hace falta Node 20.12 o más nuevo"; exit 1; }

umask 077
mkdir -p "$DEST" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cp "$SRC/worker.mjs" "$SRC/html.mjs" "$DEST/"
if [ ! -f "$DEST/config.env" ]; then
    cat > "$DEST/config.env" <<CONFIG
CONOZCA_URL=https://conozca.org
TRANSLATION_WORKER_TOKEN=$(openssl rand -hex 32)
OLLAMA_MODEL=translategemma:12b
# true: además de lo que piden los lectores y lo reciente, traduce todo el archivo.
TRANSLATE_BACKLOG=false
CONFIG
fi

cat > "$PLIST" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>$LABEL</string>
    <key>ProgramArguments</key><array><string>$NODE</string><string>$DEST/worker.mjs</string></array>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><true/>
    <key>ThrottleInterval</key><integer>60</integer>
    <key>StandardOutPath</key><string>$LOG</string>
    <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
XML
launchctl bootout "gui/$UID/$LABEL" 2>/dev/null && sleep 1 || true
launchctl bootstrap "gui/$UID" "$PLIST"

echo "Worker instalado y en marcha."
echo
echo "En el .env del servidor tiene que estar esta línea (es secreta):"
grep '^TRANSLATION_WORKER_TOKEN=' "$DEST/config.env"
echo
echo "Ver qué hace: tail -f $LOG"
