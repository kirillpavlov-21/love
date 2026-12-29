#!/usr/bin/env bash
# Ежедневная копия базы: снимок на ходу (VACUUM INTO), хранится 14 дней в /opt/kuda-backups.
# Если в /etc/kuda/backup.env задан RCLONE_REMOTE (например «RCLONE_REMOTE=kuda-crypt:»), копия уходит ещё и к другому
# провайдеру в другом регионе. В копии имена и ответы людей — remote должен быть шифрованным (rclone crypt).
# setup.sh ставит этот файл в /usr/local/sbin/kuda-backup: cron не должен запускать под root код прямо из репозитория.
set -euo pipefail
cd /opt/kuda/deploy/vps
if [ -f /etc/kuda/backup.env ]; then . /etc/kuda/backup.env; fi
OUT="${BACKUP_DIR:-/opt/kuda-backups}"
umask 077
mkdir -p "$OUT"
chmod 700 "$OUT"
trap 'docker compose exec -T api rm -f /data/backup.db' EXIT   # вторая полная копия в контейнере не нужна
docker compose exec -T api node -e "
const fs = require('node:fs'); const { DatabaseSync } = require('node:sqlite');
fs.rmSync('/data/backup.db', { force: true });
new DatabaseSync('/data/kuda.db').exec(\"VACUUM INTO '/data/backup.db'\");"
FILE="$OUT/kuda-$(date +%F).db"
docker compose cp api:/data/backup.db "$FILE"
chmod 600 "$FILE"
find "$OUT" -name 'kuda-*.db' -mtime +14 -delete
if [ -n "${RCLONE_REMOTE:-}" ] && command -v rclone >/dev/null; then
  rclone copy "$FILE" "$RCLONE_REMOTE" --quiet
  rclone delete "$RCLONE_REMOTE" --min-age 14d --include 'kuda-*.db' --quiet
fi
echo "backup: $FILE"
