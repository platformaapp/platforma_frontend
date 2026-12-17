#!/usr/bin/env bash
set -euo pipefail

branch=fix/mentor-slot-payment
backend_repo=/opt/platforma_backend
frontend_repo=/opt/platforma_frontend
compose=(docker compose --project-directory /opt -f /opt/docker-compose.yml)
nginx=platforma_frontend
api=https://platformaapp.ru/api/settings/head/events

cd /opt
exec 9>/opt/.platforma-deploy.lock
flock -n 9 || { echo 'Другая выкладка уже запущена.' >&2; exit 1; }
df -h /opt /tmp

for repo in "$backend_repo" "$frontend_repo"; do
  if [[ -n $(git -C "$repo" status --porcelain --untracked-files=no) ]]; then
    echo "Сначала сохраните локальные изменения в $repo." >&2
    exit 1
  fi
  git -C "$repo" switch "$branch"
  git -C "$repo" pull --ff-only origin "$branch"
done
git -C "$backend_repo" merge-base --is-ancestor 656b4ef12991ccd4c1c239ec89633cefcc1f0b82 HEAD
git -C "$frontend_repo" merge-base --is-ancestor 02227576d8a36ed745034653ff13c98334e21083 HEAD

docker exec "$nginx" nginx -t
backend_image=$("${compose[@]}" config --format json | python3 -c \
  'import json, sys; print(json.load(sys.stdin)["services"]["backend"]["image"])')
backend_container=$("${compose[@]}" ps -q backend)
old_image=$(docker inspect --format '{{.Image}}' "$backend_container")
database=$("${compose[@]}" exec -T backend node -e '
  const name = process.env.DB_NAME;
  if (!name) process.exit(1);
  console.log(name);
')

mkdir -p /opt/backups
backup_dir=$(mktemp -d /opt/backups/commission-XXXXXXXX)
rollback_image="platforma-backend:before-${backup_dir##*/}"
docker image tag "$old_image" "$rollback_image"
echo "Предыдущий образ — $rollback_image"

echo "Сборка бэкенда $(git -C "$backend_repo" rev-parse --short HEAD)"
git -C "$backend_repo" archive HEAD:backend | docker build --iidfile "$backup_dir/backend-image.id" -

echo "Резервная копия базы — $backup_dir/database.dump"
"${compose[@]}" exec -T postgres sh -ec '
  export PGPASSWORD="${POSTGRES_PASSWORD:-}"
  pg_dump --format=custom --no-password --username "$POSTGRES_USER" --dbname "$1"
' sh "$database" > "$backup_dir/database.dump.partial"
mv "$backup_dir/database.dump.partial" "$backup_dir/database.dump"

echo 'Перезапуск бэкенда и применение миграций'
docker image tag "$(cat "$backup_dir/backend-image.id")" "$backend_image"
"${compose[@]}" up -d --no-deps --force-recreate --no-build --pull never backend
docker exec "$nginx" nginx -t
docker exec "$nginx" nginx -s reload

for ((attempt = 1; attempt <= 30; attempt++)); do
  if curl -fsS --max-time 5 "$api" -o /dev/null 2>/dev/null; then
    break
  fi
  if ((attempt == 30)); then
    "${compose[@]}" logs --tail=80 backend >&2
    echo 'Бэкенд не ответил. Выкладка фронтенда остановлена.' >&2
    exit 1
  fi
  sleep 2
done

"${compose[@]}" exec -T backend node <<'NODE'
const { Client } = require('pg');

const db = new Client({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionTimeoutMillis: 5000,
  statement_timeout: 5000,
});

async function verifyCommission() {
  await db.connect();
  try {
    const { rows } = await db.query(`
      SELECT value FROM platform_settings
      WHERE key = 'commission_rate' AND EXISTS (
        SELECT 1 FROM migrations
        WHERE name = 'PlatformCommissionAndEventRevenue1793300000000'
      )
    `);
    if (Number(rows[0]?.value) !== 20) {
      throw new Error('Миграция ставки не подтверждена или общая комиссия отличается от 20%.');
    }
    console.log('Миграция применена. Общая комиссия — 20%.');
  } finally {
    await db.end();
  }
}

verifyCommission().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
NODE

echo "Публикация фронтенда $(git -C "$frontend_repo" rev-parse --short HEAD)"
bash "$frontend_repo/deploy/refresh-web.sh" --publish
echo 'Выкладка завершена.'
df -h /opt /tmp
