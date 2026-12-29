#!/usr/bin/env bash
# Установка «Куда идём?» на чистый сервер Ubuntu 22.04/24.04 (под root). Повторный запуск безопасен.
#   bash setup.sh <домен API> [домен зеркала сайта]
# Например:  bash setup.sh api.kuda-idem.ru kuda-idem.ru
# Без своего домена (для теста):  bash setup.sh api.<IP-через-дефисы>.sslip.io   — например api.203-0-113-7.sslip.io
set -euo pipefail
API_DOMAIN="${1:?укажи домен API, например api.kuda-idem.ru или api.203-0-113-7.sslip.io}"
SITE_DOMAIN="${2:-}"
REPO="${REPO:-https://github.com/kirillpavlov-21/love.git}"
BRANCH="${BRANCH:-main}"
DIR=/opt/kuda
PAGES="${PAGES:-https://kirillpavlov-21.github.io}"     # сайт на GitHub Pages
PAGES_PATH="${PAGES_PATH:-/love/}"
CONF=/etc/kuda     # секреты и Caddyfile — вне репозитория: git reset их не перезапишет, зеркало сайта не покажет

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "запусти под root (sudo -i)"; exit 1; }

say "1/6 Docker и утилиты"
if ! command -v docker >/dev/null; then
  apt-get update -qq && apt-get install -y -qq ca-certificates curl git openssl >/dev/null
  curl -fsSL https://get.docker.com | sh
fi
command -v git >/dev/null || apt-get install -y -qq git >/dev/null

say "2/6 Код из $REPO ($BRANCH)"
if [ -d "$DIR/.git" ]; then
  # двумя строками, а не через &&: иначе set -e не остановит скрипт, когда GitHub не ответил, и «Готово» покажется на старом коде
  git -C "$DIR" fetch -q origin "$BRANCH"
  git -C "$DIR" reset -q --hard "origin/$BRANCH"
else
  # core.symlinks=false: ссылка из чужого коммита (например, на /data с ключами HTTPS) станет простым текстом, а не дырой в зеркале
  for i in 1 2 3; do git clone -q -c core.symlinks=false --depth 1 -b "$BRANCH" "$REPO" "$DIR" && break || { echo "GitHub не ответил, ещё раз через 10 с"; sleep 10; }; done
fi
cd "$DIR/deploy/vps"

say "3/6 Секреты (создаются один раз, лежат в $CONF/.env)"
ORIGINS="$PAGES"; SITES="$PAGES$PAGES_PATH"
[ -n "$SITE_DOMAIN" ] && ORIGINS="$ORIGINS https://$SITE_DOMAIN" && SITES="$SITES https://$SITE_DOMAIN/"
# id приложения Яндекса (не секрет) — из config.js: без него отзывы не получают отметку «Яндекс ID»
YANDEX_CLIENT_ID="${YANDEX_CLIENT_ID:-$(sed -n "s/^ *yandexClientId: *['\"]\([A-Za-z0-9_-]*\)['\"].*/\1/p" "$DIR/config.js" | head -1)}"
umask 077
mkdir -p "$CONF" && chmod 700 "$CONF"
touch "$CONF/.env"
{
  # адреса и id обновляем при каждом запуске; остальное (секреты, свои строки) не трогаем
  echo "ALLOWED_ORIGINS=$ORIGINS"
  echo "SITE_ORIGINS=$SITES"
  echo "YANDEX_CLIENT_ID=$YANDEX_CLIENT_ID"
  grep -vE '^(ALLOWED_ORIGINS|SITE_ORIGINS|YANDEX_CLIENT_ID)=' "$CONF/.env" || true
  if ! grep -q '^HASH_SALT=.' "$CONF/.env"; then echo "HASH_SALT=$(openssl rand -hex 24)"; fi
  # журнал ограничен по размеру: строка на каждый запрос вытеснила бы из него [kuda-sec]. Для отладки — 1
  if ! grep -q '^LOG_REQUESTS=' "$CONF/.env"; then echo "LOG_REQUESTS=0"; fi
} > "$CONF/.env.new"
if ! grep -q '^ADMIN_TOKEN=.' "$CONF/.env.new"; then
  # в файл — только хэш; сам пароль печатаем при выходе, даже если установка дальше упала: второго раза не будет
  PW="$(openssl rand -hex 24)"
  HASH="$(printf %s "$PW" | docker run --rm -i -v "$DIR/server/lib:/kuda-lib:ro" node:22-alpine node /kuda-lib/password.mjs)"
  echo "ADMIN_TOKEN=$HASH" >> "$CONF/.env.new"
  trap 'printf "\nПароль модерации (сохрани, больше не покажу — на сервере только его хэш):\n%s\n" "$PW"' EXIT
fi
mv "$CONF/.env.new" "$CONF/.env"

say "4/6 Caddyfile (HTTPS-сертификаты Caddy получит сам)"
{
  echo "$API_DOMAIN {"
  echo "  encode zstd gzip"
  echo '  header Strict-Transport-Security "max-age=31536000"'
  echo "  reverse_proxy api:8787"
  echo "}"
  if [ -n "$SITE_DOMAIN" ]; then
    cat <<SITE
$SITE_DOMAIN {
  encode zstd gzip
  header Strict-Transport-Security "max-age=31536000"
  root * /srv/site
  @private path /.git* /.github/* /.claude/* /.pipeline-data/* /server/* /relay/* /deploy/* /pipeline/* /_import/* *.md
  respond @private 404
  header /assets/* Cache-Control "public, max-age=604800"
  header /sw.js Cache-Control "no-cache"
  file_server
  handle_errors {
    rewrite * /404.html
    file_server
  }
}
SITE
  fi
} > "$CONF/Caddyfile"

say "5/6 Запуск"
# --pull и pull: без них базовые образы Node и Caddy навсегда останутся теми, что скачались в первый раз
docker compose pull caddy
docker compose build --pull
docker compose up -d
docker compose restart caddy     # Caddyfile мог поменяться, а «up» этого не замечает
for i in $(seq 1 30); do curl -fsS -o /dev/null "http://127.0.0.1:80" 2>/dev/null && break; sleep 2; done

say "6/6 Расписание: копия базы каждый день в 04:10${SITE_DOMAIN:+, обновление зеркала сайта каждые 15 минут}"
# cron не запускает под root ничего из репозитория: иначе любая запись в main — это root на сервере с данными людей.
# Поэтому код API обновляется только руками — повторным запуском setup.sh
install -m 700 "$DIR/deploy/vps/backup.sh" /usr/local/sbin/kuda-backup
{
  echo "10 4 * * * root /usr/local/sbin/kuda-backup >> /var/log/kuda-backup.log 2>&1"
  if [ -n "$SITE_DOMAIN" ]; then echo "*/15 * * * * root cd $DIR && git fetch -q origin $BRANCH && git reset -q --hard origin/$BRANCH"; fi
} > /etc/cron.d/kuda
if command -v ufw >/dev/null; then ufw limit 22/tcp >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443 >/dev/null; ufw --force enable >/dev/null || true; fi

say "Готово"
echo "API:        https://$API_DOMAIN   (проверка: curl https://$API_DOMAIN/?ratings=1)"
echo "Модерация:  https://$API_DOMAIN/admin"
[ -n "$SITE_DOMAIN" ] && echo "Зеркало:    https://$SITE_DOMAIN/start.html"
echo
echo "Дальше: в config.js сайта → api: { url: 'https://$API_DOMAIN' }"
