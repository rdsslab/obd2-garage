#!/usr/bin/env bash
# =============================================================================
# Backup script para OBD2 Garage (SQLite local / PostgreSQL Heroku/Docker)
# Uso:
#   ./scripts/backup.sh [local|heroku|docker] [--encrypt]
# =============================================================================
set -euo pipefail

MODE="${1:-local}"
ENCRYPT="${2:-}"
TIMESTAMP=$(date -u +"%Y%m%d-%H%M%S")
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
GPG_RECIPIENT="${GPG_RECIPIENT:-}"  # Para cifrado: email de la clave GPG

mkdir -p "$BACKUP_DIR"

log() { echo "[$(date -u +"%Y-%m-%d %H:%M:%S")] $*"; }
error() { echo "[$(date -u +"%Y-%m-%d %H:%M:%S")] ERROR: $*" >&2; }

# -----------------------------------------------------------------------------
# SQLite (desarrollo local)
# -----------------------------------------------------------------------------
backup_sqlite() {
    local db_file="${DB_FILE:-./data/shop.sqlite3}"
    if [[ ! -f "$db_file" ]]; then
        error "SQLite no encontrado: $db_file"
        return 1
    fi

    local outfile="$BACKUP_DIR/shop-sqlite-$TIMESTAMP.sqlite3"
    log "Backing up SQLite: $db_file -> $outfile"

    # Usar .backup para consistencia (requiere sqlite3 CLI)
    if command -v sqlite3 >/dev/null; then
        sqlite3 "$db_file" ".backup '$outfile'"
    else
        # Fallback: copia simple (puede ser inconsistente si hay writes concurrentes)
        cp "$db_file" "$outfile"
    fi

    # Verificar integridad
    if command -v sqlite3 >/dev/null; then
        sqlite3 "$outfile" "PRAGMA integrity_check;" | grep -q "ok" || {
            error "Integrity check falló en $outfile"
            return 1
        }
    fi

    compress_and_encrypt "$outfile"
}

# -----------------------------------------------------------------------------
# PostgreSQL (Heroku / Docker / VPS)
# -----------------------------------------------------------------------------
backup_postgres() {
    local db_url="${DATABASE_URL:-}"
    if [[ -z "$db_url" ]]; then
        error "DATABASE_URL no definida"
        return 1
    fi

    local outfile="$BACKUP_DIR/shop-pg-$TIMESTAMP.dump"
    log "Backing up PostgreSQL -> $outfile"

    # pg_dump en formato custom (comprimido, parallel)
    pg_dump --no-password --format=custom --compress=6 --jobs=4 \
        --file="$outfile" "$db_url" || {
        error "pg_dump falló"
        return 1
    }

    compress_and_encrypt "$outfile"
}

# -----------------------------------------------------------------------------
# Compresión y cifrado opcional
# -----------------------------------------------------------------------------
compress_and_encrypt() {
    local file="$1"

    # Comprimir si no está ya comprimido (pg_dump -Fc ya lo está)
    if [[ "$file" != *.gz && "$file" != *.dump ]]; then
        log "Comprimiendo $file..."
        gzip -9 "$file"
        file="${file}.gz"
    fi

    # Cifrar con GPG si se pidió
    if [[ -n "$ENCRYPT" && -n "$GPG_RECIPIENT" ]]; then
        log "Cifrando con GPG para $GPG_RECIPIENT..."
        gpg --trust-model always --encrypt --recipient "$GPG_RECIPIENT" \
            --output "${file}.gpg" "$file" && rm "$file"
        file="${file}.gpg"
    fi

    log "Backup completado: $file"
    echo "$file"  # Para uso en upload a S3/GCS/etc.
}

# -----------------------------------------------------------------------------
# Limpieza de backups antiguos
# -----------------------------------------------------------------------------
cleanup_old() {
    log "Limpiando backups > $RETENTION_DAYS días..."
    find "$BACKUP_DIR" -type f -name 'shop-*' -mtime +"$RETENTION_DAYS" -delete
}

# -----------------------------------------------------------------------------
# Subida a almacenamiento remoto (opcional)
# -----------------------------------------------------------------------------
upload_remote() {
    local file="$1"
    # Ejemplo para AWS S3 (requiere aws-cli configurado)
    if [[ -n "${BACKUP_S3_BUCKET:-}" ]]; then
        log "Subiendo a S3: s3://$BACKUP_S3_BUCKET/$(basename "$file")"
        aws s3 cp "$file" "s3://$BACKUP_S3_BUCKET/$(basename "$file")" \
            --storage-class GLACIER_IR
    fi
    # Ejemplo para Google Cloud Storage
    if [[ -n "${BACKUP_GCS_BUCKET:-}" ]]; then
        log "Subiendo a GCS: gs://$BACKUP_GCS_BUCKET/$(basename "$file")"
        gsutil cp "$file" "gs://$BACKUP_GCS_BUCKET/$(basename "$file")" \
            -o "GSUtil:default_storage_class=NEARLINE"
    fi
}

# -----------------------------------------------------------------------------
# Main
# -----------------------------------------------------------------------------
main() {
    log "Iniciando backup modo: $MODE"

    case "$MODE" in
        local)
            backup_sqlite
            ;;
        heroku|docker|postgres)
            backup_postgres
            ;;
        *)
            error "Modo inválido: $MODE. Usa: local|heroku|docker|postgres"
            exit 1
            ;;
    esac

    cleanup_old

    # Si hay archivo de resultado, subir a remoto
    # (compress_and_encrypt imprime la ruta final)
}

main "$@"