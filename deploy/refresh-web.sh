#!/usr/bin/env bash
# Build the same static site as CI from the checked-out frontend branch.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  --check) publish=false ;;
  --publish) publish=true ;;
  *) echo 'Usage: bash deploy/refresh-web.sh --check | --publish' >&2; exit 2 ;;
esac

site=https://platformaapp.ru
container=platforma_frontend
if "$publish"; then
  root=$(docker inspect --format '{{range .Mounts}}{{if and (eq .Destination "/usr/share/nginx/html") (eq .Type "bind")}}{{.Source}}{{end}}{{end}}' "$container")
  if [[ "$root" != /opt/*/dist || ! -f "$root/index.html" ]]; then
    echo "Не удалось подтвердить каталог dist, который обслуживает Nginx. Публикация остановлена." >&2
    exit 1
  fi
  echo "Каталог Nginx — $root"
  docker exec "$container" nginx -t
  config=$(docker inspect --format '{{range .Mounts}}{{if and (eq .Destination "/etc/nginx/conf.d/default.conf") (eq .Type "bind")}}{{.Source}}{{end}}{{end}}' "$container")
  if [[ "$config" != /opt/*/nginx.conf || ! -f "$config" ]]; then
    echo 'Не удалось определить файл конфигурации Nginx.' >&2
    exit 1
  fi
  docker compose -f /opt/docker-compose.yml exec -T backend sh -c 'test -f /app/dist/src/seo/event-page.controller.js' || {
    echo 'Сначала обновите бэкенд для выдачи страниц событий.' >&2
    exit 1
  }
  if ! curl -fsS --max-time 15 "$site/api/settings/head/events" -o /dev/null; then
    echo 'Не удалось получить SEO страниц. Проверьте доступность и версию бэкенда перед публикацией.' >&2
    exit 1
  fi
  if ! curl -fsS --max-time 15 "$site/api/articles?view=cards&per_page=1" |
    python3 -c 'import json, sys; data = json.load(sys.stdin); sys.exit(data["pagination"]["per_page"] != 10 or any("content" in item for item in data["data"]))'; then
    echo 'Сначала обновите бэкенд для постраничной загрузки журнала.' >&2
    exit 1
  fi
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
out="$work/dist"
export EXPO_PUBLIC_API_BASE="$site" SITE_BASE_URL="$site" EXPO_NO_TELEMETRY=1
# Run the locked Expo CLI through Node even if npm did not create .bin links.
# Keep dependency installation and Metro cache away from the live PM2 checkout.
(
  export TMPDIR="$work/tmp"
  mkdir -p "$TMPDIR"
  cli=node_modules/expo/bin/cli
  if [[ ! -f "$cli" ]] || ! node "$cli" --version >/dev/null 2>&1; then
    echo 'Локальный Expo недоступен. Готовлю временную копию текущего коммита с зависимостями.'
    mkdir "$work/source"
    git archive HEAD | tar -x -C "$work/source"
    cd "$work/source"
    npm ci --include=dev --prefer-offline --no-audit --no-fund --ignore-scripts
  fi
  node "$cli" export --platform web --max-workers 1 --output-dir "$out"
)
node scripts/generate-public-pages.js "$out"
node scripts/generate-sitemap.js "$out"
curl -fsS --max-time 30 "$site/api/seo/sitemap.xml?check=$(date +%s)" -o "$work/api.xml"
python3 scripts/verify-sitemap.py "$out/sitemap.xml" --expect-file "$work/api.xml"
grep -oE 'https://platformaapp.ru/explore/[^<]+' "$out/sitemap.xml" || true
if ! "$publish"; then exit 0; fi

# Preserve previous assets for clients using older bundles. Do not swap the
# bind-mounted directory itself. Publish the sitemap only after testing HTML.
mkdir -p /opt/backups
backup_bytes=$(du -sb "$root" | cut -f1)
release_bytes=$(du -sb "$out" | cut -f1)
reserve_bytes=$((512 * 1024 * 1024))
backup_available=$(df -PB1 /opt/backups | awk 'NR == 2 {print $4}')
root_available=$(df -PB1 "$root" | awk 'NR == 2 {print $4}')
if [[ $(stat -c '%d' /opt/backups) == "$(stat -c '%d' "$root")" ]]; then
  root_available=$((root_available - backup_bytes))
fi
if ((backup_available < backup_bytes + reserve_bytes || root_available < release_bytes + reserve_bytes)); then
  echo 'Недостаточно места для резервной копии и публикации. Освободите место в /opt.' >&2
  exit 1
fi
backup=$(mktemp -d /opt/backups/web-XXXXXXXX)
echo "Резервная копия — $backup"
cp -a "$config" "$backup/nginx.conf"
python3 deploy/event-routes.py "$config" > "$work/nginx.conf"
cp -a "$root" "$backup/dist"
chmod -R a+rX "$out"
mv "$out/sitemap.xml" "$work/sitemap.xml"
cp -R "$out/_expo" "$out/assets" "$root/"
mv "$out/_expo" "$out/assets" "$work/"
cp -R "$out/." "$root/"
# Preserve the inode of the single-file Docker bind mount.
if ! cmp -s "$config" "$work/nginx.conf"; then
  cat "$work/nginx.conf" > "$config"
fi
if ! docker exec "$container" nginx -t; then
  cat "$backup/nginx.conf" > "$config"
  cp -a "$backup/dist/." "$root/"
  echo 'Nginx не принял конфигурацию. Восстановлены предыдущие файлы.' >&2
  exit 1
fi
docker exec "$container" nginx -s reload
sleep 2
if ! node scripts/verify-public-pages.js "$out" "$site" --events; then
  cat "$backup/nginx.conf" > "$config"
  cp -a "$backup/dist/." "$root/"
  docker exec "$container" nginx -t && docker exec "$container" nginx -s reload
  echo 'Проверка страниц не пройдена. Восстановлена предыдущая версия.' >&2
  exit 1
fi
install -m 644 "$work/sitemap.xml" "$root/.sitemap.xml.new"
mv -f "$root/.sitemap.xml.new" "$root/sitemap.xml"
python3 scripts/verify-sitemap.py "$site/sitemap.xml" --expect-file "$work/sitemap.xml"

# Keep the latest two deployment backups after a verified release.
find /opt/backups -mindepth 1 -maxdepth 1 -type d -name 'web-????????' -printf '%T@ %p\n' |
  sort -nr | tail -n +3 | cut -d ' ' -f2- |
  while IFS= read -r old_backup; do
    rm -rf -- "$old_backup"
  done
