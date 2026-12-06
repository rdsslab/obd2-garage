#!/usr/bin/env bash
# =============================================================================
# Monitoring / Health check script para OBD2 Garage
# Uso:
#   ./scripts/monitor.sh [check|metrics|alerts] [--json]
#   # En cron: */5 * * * * /path/scripts/monitor.sh check --json >> /var/log/obd2-monitor.log
# =============================================================================
set -euo pipefail

ACTION="${1:-check}"
FORMAT="${2:-text}"
BASE_URL="${MONITOR_BASE_URL:-http://localhost:8787}"
API_BASE="/api/obd2-garage"
TIMEOUT=10
JWT_KEY="${JWT_KEY:-}"

log() { [[ "$FORMAT" != "json" ]] && echo "[$(date -u +"%Y-%m-%d %H:%M:%S")] $*"; }
json_out() { [[ "$FORMAT" == "json" ]] && echo "$1"; }

# -----------------------------------------------------------------------------
# Helpers HTTP
# -----------------------------------------------------------------------------
http_get() {
    local path="$1"
    local headers="${2:-}"
    curl -sSf --max-time "$TIMEOUT" \
        -H "Accept: application/json" \
        ${headers:+-H "$headers"} \
        "${BASE_URL}${API_BASE}${path}"
}

http_get_auth() {
    local path="$1"
    local token="$2"
    local org="$3"
    http_get "$path" "Authorization: Bearer $token" "X-Org-Id: $org"
}

# -----------------------------------------------------------------------------
# Checks de salud
# -----------------------------------------------------------------------------
check_health() {
    local start=$(date +%s%3N)
    local resp
    resp=$(http_get "/health") || return 1
    local elapsed=$(($(date +%s%3N) - start))

    local status schema version
    status=$(echo "$resp" | jq -r '.status // "unknown"')
    schema=$(echo "$resp" | jq -r '.schema // 0')
    version=$(echo "$resp" | jq -r '.version // "unknown"')

    if [[ "$status" == "ok" && "$schema" -ge 9 ]]; then
        json_out "{\"check\":\"health\",\"status\":\"pass\",\"latency_ms\":$elapsed,\"schema\":$schema,\"version\":\"$version\"}"
        return 0
    else
        json_out "{\"check\":\"health\",\"status\":\"fail\",\"latency_ms\":$elapsed,\"schema\":$schema,\"version\":\"$version\",\"response\":$resp}"
        return 1
    fi
}

check_db() {
    # Verificar que la DB responde (via endpoint que hace query)
    local start=$(date +%s%3N)
    local resp
    resp=$(http_get "/admin/health") || return 1
    local elapsed=$(($(date +%s%3N) - start))

    local db_ok
    db_ok=$(echo "$resp" | jq -r '.db // false')
    if [[ "$db_ok" == "true" ]]; then
        json_out "{\"check\":\"database\",\"status\":\"pass\",\"latency_ms\":$elapsed}"
        return 0
    else
        json_out "{\"check\":\"database\",\"status\":\"fail\",\"latency_ms\":$elapsed,\"response\":$resp}"
        return 1
    fi
}

check_auth() {
    # Verificar que login/registro funciona (solo en dev/staging)
    if [[ "$NODE_ENV" == "production" ]]; then
        json_out "{\"check\":\"auth\",\"status\":\"skipped\",\"reason\":\"production\"}"
        return 0
    fi

    local email="monitor-${RANDOM}@test.local"
    local password="MonitorPass123!"
    local orgName="Monitor Test $(date +%s)"

    local start=$(date +%s%3N)
    local reg
    reg=$(curl -sSf --max-time "$TIMEOUT" -X POST \
        -H "Content-Type: application/json" \
        -d "{\"email\":\"$email\",\"password\":\"$password\",\"name\":\"Monitor\",\"orgName\":\"$orgName\"}" \
        "${BASE_URL}${API_BASE}/auth/register") || return 1
    local elapsed=$(($(date +%s%3N) - start))

    local token
    token=$(echo "$reg" | jq -r '.token // empty')
    if [[ -n "$token" ]]; then
        json_out "{\"check\":\"auth\",\"status\":\"pass\",\"latency_ms\":$elapsed}"
        return 0
    else
        json_out "{\"check\":\"auth\",\"status\":\"fail\",\"latency_ms\":$elapsed}"
        return 1
    fi
}

check_notification_queue() {
    # Requiere token admin - solo si hay credenciales de monitor
    if [[ -z "${MONITOR_ADMIN_TOKEN:-}" || -z "${MONITOR_ADMIN_ORG:-}" ]]; then
        json_out "{\"check\":\"notification_queue\",\"status\":\"skipped\",\"reason\":\"no_admin_credentials\"}"
        return 0
    fi

    local start=$(date +%s%3N)
    local resp
    resp=$(http_get_auth "/notifications?status=failed&limit=1" "$MONITOR_ADMIN_TOKEN" "$MONITOR_ADMIN_ORG") || return 1
    local elapsed=$(($(date +%s%3N) - start))

    local failed_count
    failed_count=$(echo "$resp" | jq -r '.items | length')
    if [[ "$failed_count" -eq 0 ]]; then
        json_out "{\"check\":\"notification_queue\",\"status\":\"pass\",\"latency_ms\":$elapsed,\"failed\":0}"
        return 0
    else
        json_out "{\"check\":\"notification_queue\",\"status\":\"warn\",\"latency_ms\":$elapsed,\"failed\":$failed_count}"
        return 1  # warning no es fallo crítico
    fi
}

check_disk_space() {
    local threshold_pct=85
    local usage
    usage=$(df -P "${BASE_URL#*://}" | awk 'NR==2 {print $5}' | sed 's/%//')
    if [[ "$usage" -lt "$threshold_pct" ]]; then
        json_out "{\"check\":\"disk_space\",\"status\":\"pass\",\"usage_pct\":$usage}"
        return 0
    else
        json_out "{\"check\":\"disk_space\",\"status\":\"fail\",\"usage_pct\":$usage,\"threshold\":$threshold_pct}"
        return 1
    fi
}

check_memory() {
    # Solo en Linux
    if [[ "$(uname)" != "Linux" ]]; then
        json_out "{\"check\":\"memory\",\"status\":\"skipped\",\"reason\":\"not_linux\"}"
        return 0
    fi
    local mem_info
    mem_info=$(free | awk 'NR==2 {printf "%.0f %.0f", $3/$2*100, $7/$2*100}')
    local used_pct available_pct
    read -r used_pct available_pct <<< "$mem_info"
    if [[ "$used_pct" -lt 90 ]]; then
        json_out "{\"check\":\"memory\",\"status\":\"pass\",\"used_pct\":$used_pct,\"available_pct\":$available_pct}"
        return 0
    else
        json_out "{\"check\":\"memory\",\"status\":\"warn\",\"used_pct\":$used_pct,\"available_pct\":$available_pct}"
        return 1
    fi
}

# -----------------------------------------------------------------------------
# Métricas de negocio (requiere auth admin)
# -----------------------------------------------------------------------------
metrics_business() {
    if [[ -z "${MONITOR_ADMIN_TOKEN:-}" || -z "${MONITOR_ADMIN_ORG:-}" ]]; then
        json_out "{\"metrics\":\"skipped\",\"reason\":\"no_admin_credentials\"}"
        return 0
    fi

    local resp
    resp=$(http_get_auth "/admin/usage" "$MONITOR_ADMIN_TOKEN" "$MONITOR_ADMIN_ORG") || return 1

    local stats usage limits
    stats=$(echo "$resp" | jq '.stats')
    usage=$(echo "$resp" | jq '.usage')
    limits=$(echo "$resp" | jq '.limits')

    json_out "{\"metrics\":{\"stats\":$stats,\"usage\":$usage,\"limits\":$limits}}"
}

# -----------------------------------------------------------------------------
# Alertas (verificar umbrales)
# -----------------------------------------------------------------------------
check_alerts() {
    local alerts=()

    # Health
    local health
    health=$(check_health 2>/dev/null || echo '{"status":"fail"}')
    if [[ $(echo "$health" | jq -r '.status') != "pass" ]]; then
        alerts+=("health: $(echo "$health" | jq -c .)")
    fi

    # DB
    local db
    db=$(check_db 2>/dev/null || echo '{"status":"fail"}')
    if [[ $(echo "$db" | jq -r '.status') != "pass" ]]; then
        alerts+=("database: $(echo "$db" | jq -c .)")
    fi

    # Disk
    local disk
    disk=$(check_disk_space 2>/dev/null || echo '{"status":"fail"}')
    if [[ $(echo "$disk" | jq -r '.status') == "fail" ]]; then
        alerts+=("disk_space: $(echo "$disk" | jq -c .)")
    fi

    # Notificaciones fallidas
    local notif
    notif=$(check_notification_queue 2>/dev/null || echo '{"status":"fail"}')
    if [[ $(echo "$notif" | jq -r '.status') == "fail" ]]; then
        alerts+=("notifications_failed: $(echo "$notif" | jq -c .)")
    fi

    if [[ ${#alerts[@]} -eq 0 ]]; then
        json_out "{\"alerts\":[],\"status\":\"ok\"}"
        return 0
    else
        json_out "{\"alerts\":$(printf '%s\n' "${alerts[@]}" | jq -R . | jq -s .),\"status\":\"alerting\"}"
        return 1
    fi
}

# -----------------------------------------------------------------------------
# Main
# -----------------------------------------------------------------------------
main() {
    case "$ACTION" in
        check)
            local results=()
            local exit_code=0

            results+=("$(check_health)") || exit_code=1
            results+=("$(check_db)") || exit_code=1
            results+=("$(check_auth)") || exit_code=1
            results+=("$(check_disk_space)") || exit_code=1
            results+=("$(check_memory)") || true  # warning only
            results+=("$(check_notification_queue)") || true  # warning only

            if [[ "$FORMAT" == "json" ]]; then
                echo "{\"checks\":[$(IFS=,; echo "${results[*]}")],\"exit_code\":$exit_code,\"timestamp\":\"$(date -u +"%Y-%m-%dT%H:%M:%SZ")\"}"
            else
                for r in "${results[@]}"; do
                    local status check
                    status=$(echo "$r" | jq -r '.status')
                    check=$(echo "$r" | jq -r '.check')
                    printf "%-20s %s\n" "[$check]" "[$status]"
                done
                exit $exit_code
            fi
            ;;
        metrics)
            metrics_business
            ;;
        alerts)
            check_alerts
            ;;
        *)
            echo "Uso: $0 {check|metrics|alerts} [--json]" >&2
            exit 1
            ;;
    esac
}

main "$@"