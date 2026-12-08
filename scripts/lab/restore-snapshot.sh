#!/usr/bin/env bash
# @komerce-arch-lite
# @role lab-snapshot-restore
# @purpose Restaurer la dernière copie assainie du staging dans un PostgreSQL local (agents Work/Opus/Sonnet).
# Usage : scripts/lab/restore-snapshot.sh [postgresql://user:pass@localhost:5432/komerce_lab]
# Comptes : e-mails E2E conservés, autres comptes u-<id>@lab.invalid ; mot de passe commun : Lab-Komerce-2026!
# La copie est assainie (aucune donnée personnelle, aucun secret) : elle ne vaut jamais preuve staging.
set -euo pipefail
DB_URL="${1:-postgresql://komerce:komerce@localhost:5432/komerce_lab}"
REPO="${LAB_REPO:-SamyrFateh/komerce-backend}"
DIR="$(mktemp -d)"
RUN=$(gh run list -R "$REPO" -w staging-lab-snapshot.yml -s success -L 1 --json databaseId --jq '.[0].databaseId')
[ -n "$RUN" ] && [ "$RUN" != "null" ] || { echo "Aucun snapshot disponible : ouvrir l'issue [staging-op] lab-snapshot" >&2; exit 2; }
gh run download "$RUN" -R "$REPO" -n lab-snapshot -D "$DIR"
( cd "$DIR" && echo "$(node -p "require('./manifest.json').sha256")  lab-snapshot.sql.gz" | sha256sum -c --quiet )
NAME="${DB_URL##*/}"; ADMIN_URL="${DB_URL%/*}/postgres"
psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS \"$NAME\" WITH (FORCE)" -c "CREATE DATABASE \"$NAME\""
gunzip -c "$DIR/lab-snapshot.sql.gz" | psql -q "$DB_URL" 2>&1 | grep -E "^psql:.*ERROR" | head -5 || true
cat "$DIR/manifest.json"; rm -rf "$DIR"
echo "OK : $DB_URL restaurée (run $RUN)"
