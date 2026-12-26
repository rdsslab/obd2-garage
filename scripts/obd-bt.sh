#!/usr/bin/env bash
# =============================================================================
# obd-bt.sh — conecta el ELM327 Bluetooth en Linux y crea /dev/rfcommN
#               SIN sudo (la vía alternativa a `sudo rfcomm bind`).
#
# Uso:
#   ./scripts/obd-bt.sh up [MAC] [canal] [dev_id]   # crea /dev/rfcommN
#   ./scripts/obd-bt.sh status [dev_id]             # estado del enlace
#   ./scripts/obd-bt.sh down [dev_id]               # libera el dispositivo
#
# Variables:
#   OBD_BT_MAC   MAC del adaptador (si no se pasa por argumento ni se detecta)
#   OBD_BT_CHAN  canal RFCOMM (por defecto 1, el habitual del ELM327)
#   OBD_BT_DEV   id del dispositivo rfcomm (por defecto 0)
#
# Por qué existe:
#   En Linux el ELM327 necesita un puerto serie; el método documentado es
#   `sudo rfcomm bind 0 <MAC> 1`, que requiere root. Este script logra lo
#   mismo como usuario normal: conecta un socket RFCOMM y pide al kernel
#   (ioctl RFCOMMCREATEDEV) que convierta la sesión en el dispositivo tty
#   /dev/rfcommN. El nodo lo crea devtmpfs como root:dialout modo 660: basta
#   con pertenecer al grupo `dialout` (estándar para puertos serie).
#   Ver tools/rfcomm-holder/holder.c para los detalles del kernel (incluida
#   la razón del «Invalid argument» en kernels >= 6.10 por el cambio de
#   layout de sockaddr_rc).
#
# Notas:
#   - El adaptador debe estar EMPAREJADO (bluetoothctl pair <MAC>, PIN 1234
#     o 0000) y despierto; `up` despierta el adaptador con un scan corto.
#   - /dev/rfcommN se destruye solo cuando la última aplicación cierre el
#     puerto (RELEASE_ONHUP): al salir de la CLI/servidor hay que volver a
#     ejecutar `up`. Con `sudo rfcomm bind` el nodo persiste hasta reiniciar.
#   - La CLI, el servidor y la PWA (Web Serial) ven /dev/rfcommN como
#     cualquier otro puerto serie.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SRC="$ROOT_DIR/tools/rfcomm-holder/holder.c"
BIN="$ROOT_DIR/tools/rfcomm-holder/holder"

CHAN="${OBD_BT_CHAN:-1}"
DEV="${OBD_BT_DEV:-0}"

log()   { echo "[$(date -u +"%Y-%m-%d %H:%M:%S")] $*"; }
error() { echo "[$(date -u +"%Y-%m-%d %H:%M:%S")] ERROR: $*" >&2; }

need_bluez() {
    command -v bluetoothctl >/dev/null || {
        error "bluetoothctl no disponible. Instala bluez: sudo apt install -y bluez"; exit 1; }
}

node_name() { echo "/dev/rfcomm$DEV"; }

# ¿El nodo existe y el usuario actual puede abrirlo en lectura/escritura?
# OJO: NO abrir el dispositivo para probarlo — con RELEASE_ONHUP, cerrar el
# último fd destruye el dispositivo. access(2) (-r/-w) comprueba los permisos
# sin tocar el nodo.
node_usable() {
    local n; n="$(node_name)"
    [[ -c "$n" ]] || return 1
    [[ -r "$n" && -w "$n" ]] || return 1
    return 0
}

detect_mac() {
    # Dispositivos emparejados cuyo nombre sugiere un adaptador OBD/ELM327
    local devices line mac name
    devices="$(bluetoothctl devices 2>/dev/null || true)"
    while IFS= read -r line; do
        mac="$(echo "$line" | awk '{print $2}')"
        name="$(echo "$line" | cut -d' ' -f3-)"
        if echo "$name" | grep -qiE 'OBD|ELM[-_ ]?327|ELM327|V-LINK|VEEPEAK|SCAN( ?TOOL|Gauge)|CARBON|KIWI'; then
            echo "$mac"
            return 0
        fi
    done <<< "$devices"
    return 1
}

wake_adapter() {
    local mac="$1"
    if bluetoothctl info "$mac" 2>/dev/null | grep -q "Connected: yes"; then
        log "Adaptador ya conectado (ACL)."
        return 0
    fi
    log "Despertando adaptador (scan 8 s)..."
    bluetoothctl scan on >/dev/null 2>&1 || true
    sleep 8
    bluetoothctl scan off >/dev/null 2>&1 || true
}

build_holder() {
    [[ -f "$SRC" ]] || { error "Falta la fuente: $SRC"; exit 1; }
    if [[ -x "$BIN" && "$SRC" -ot "$BIN" ]]; then
        return 0
    fi
    local cc_bin=""
    command -v cc  >/dev/null && cc_bin="cc"
    [[ -z "$cc_bin" ]] && command -v gcc >/dev/null && cc_bin="gcc"
    if [[ -z "$cc_bin" ]]; then
        error "No hay compilador C (cc/gcc). Instala build-essential o usa la vía con sudo: sudo rfcomm bind $DEV <MAC> $CHAN"
        exit 1
    fi
    log "Compilando holder..."
    "$cc_bin" -O2 -Wall -o "$BIN" "$SRC"
    log "Compilado: $BIN"
}

cmd_up() {
    need_bluez
    local mac="${1:-${OBD_BT_MAC:-}}"

    if node_usable; then
        log "$(node_name) ya existe y es utilizable. Nada que hacer."
        log "Siguiente paso: npm start  (elegir $(node_name))  ·  o  npm run server -- --com $(node_name)"
        return 0
    fi
    [[ -e "$(node_name)" ]] && {
        error "$(node_name) existe pero no se puede abrir. ¿Permisos? Prueba: sudo rfcomm release $DEV && sudo rfcomm bind $DEV <MAC> $CHAN"
        exit 1; }

    if [[ -z "$mac" ]]; then
        mac="$(detect_mac || true)"
        if [[ -z "$mac" ]]; then
            error "No se detectó ningún adaptador OBD/ELM327 emparejado."
            error "Empareja primero: bluetoothctl (power on, scan on, pair <MAC>, PIN 1234/0000, trust <MAC>)"
            error "O pasa la MAC: $0 up AA:BB:CC:DD:EE:FF"
            exit 1
        fi
        log "Adaptador detectado automáticamente: $mac"
    fi

    wake_adapter "$mac"
    build_holder
    log "Creando $(node_name) (MAC $mac, canal $CHAN)..."
    if ! "$BIN" "$mac" "$CHAN" "$DEV"; then
        error "El holder no pudo crear el dispositivo."
        error "Posibles causas: adaptador dormido (ejecuta de nuevo 'up'),"
        error "MAC equivocada, o el adaptador ya está conectado desde otro sitio."
        exit 1
    fi

    # Verificación
    sleep 1
    if ! node_usable; then
        error "$(node_name) no aparece utilizable tras crearlo."
        exit 1
    fi
    command -v rfcomm >/dev/null && rfcomm show all 2>/dev/null | grep -q "rfcomm$DEV" || true
    log "OK: $(node_name) listo (root:dialout, sesión RFCOMM viva)."
    log "Siguiente paso: npm start  (elegir $(node_name))  ·  npm run server -- --com $(node_name)  ·  npm run pwa"
}

cmd_status() {
    need_bluez
    local n; n="$(node_name)"
    echo "Nodo:      $n"
    if [[ -e "$n" ]]; then
        ls -la "$n"
        node_usable && echo "Abrible: sí (usuario actual)" || echo "Abrible: NO (permisos)"
    else
        echo "Abrible: no existe — ejecuta: ./scripts/obd-bt.sh up"
    fi
    command -v rfcomm >/dev/null && { echo; echo "Dispositivos RFCOMM del kernel:"; rfcomm show all 2>/dev/null || true; }
    local mac="${OBD_BT_MAC:-}"
    if [[ -z "$mac" ]]; then mac="$(detect_mac || true)"; fi
    if [[ -n "$mac" ]]; then
        echo
        echo "Bluetooth ($mac):"
        bluetoothctl info "$mac" 2>/dev/null | grep -E "Name|Paired|Connected" || true
    fi
}

cmd_down() {
    need_bluez
    if command -v rfcomm >/dev/null; then
        if rfcomm release "$DEV" 2>/dev/null; then
            log "rfcomm$DEV liberado."
        else
            log "No se pudo liberar sin sudo (¿creado con 'sudo rfcomm bind'?)."
            log "Prueba: sudo rfcomm release $DEV   (o sudo rfcomm unbind $DEV)"
        fi
    fi
    # cerrar el nodo también cierra la sesión si fue creado por el holder
}

CMD="${1:-up}"
shift || true
case "$CMD" in
    up)     cmd_up "$@" ;;
    status) cmd_status "${1:-$DEV}" ;;
    down)   cmd_down ;;
    *)      error "Comando desconocido: $CMD (usa up|status|down)"; exit 1 ;;
esac