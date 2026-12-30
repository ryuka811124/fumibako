#!/usr/bin/env bash
# Local services for Fumibako, without root or Docker:
#   PostgreSQL 16 on localhost:5439, Meilisearch on localhost:7711, Mailpit (SMTP localhost:1036, web localhost:8036).
#   scripts/services.sh start [extra databases...] | stop | status | psql
# PG_BIN / MEILISEARCH / MAILPIT may point at the binaries when they are not on PATH.
set -euo pipefail
pick() { for p in "$@"; do [ -n "$p" ] && [ -x "$p" ] && { echo "$p"; return; }; done; echo ""; }
PG_CTL=$(pick "${PG_BIN:+$PG_BIN/pg_ctl}" "$(command -v pg_ctl || true)" "$HOME/.local/opt/pgroot/usr/lib/postgresql/16/bin/pg_ctl" /usr/lib/postgresql/16/bin/pg_ctl)
[ -n "$PG_CTL" ] || { echo "PostgreSQL 16 が見つかりません（PG_BIN で場所を指定してください）" >&2; exit 1; }
PG_BIN=$(dirname "$PG_CTL")
MEILI=$(pick "${MEILISEARCH:-}" "$(command -v meilisearch || true)" "$HOME/.local/opt/meilisearch/meilisearch")
MAILPIT=$(pick "${MAILPIT:-}" "$(command -v mailpit || true)" "$HOME/.local/opt/mailpit/mailpit")
# a user-local package keeps its shared libraries next to it
[ -d "$HOME/.local/opt/pgroot/usr/lib/x86_64-linux-gnu" ] && export LD_LIBRARY_PATH="$HOME/.local/opt/pgroot/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
DATA=${FUMIBAKO_PGDATA:-$HOME/.local/share/pg-fumibako}
SOCK="$DATA-sock"
PGPORT=${FUMIBAKO_DB_PORT:-5439}
MS_DIR=${FUMIBAKO_MEILI_DIR:-$HOME/.local/share/meili-fumibako}
MS_KEY=${MEILI_MASTER_KEY:-fumibako-local-master-key-0001}
MP_DIR=${FUMIBAKO_MAILPIT_DIR:-$HOME/.local/share/mailpit-fumibako}

alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }

start_pg() {
  if [ ! -f "$DATA/PG_VERSION" ]; then
    mkdir -p "$SOCK"
    "$PG_BIN/initdb" -D "$DATA" -U fumibako --auth=trust --encoding=UTF8 --no-locale >/dev/null
    echo "PostgreSQL のクラスタを作成しました: $DATA"
  fi
  mkdir -p "$SOCK"
  if "$PG_BIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1; then echo "PostgreSQL は起動済みです（localhost:$PGPORT）"; else
    "$PG_BIN/pg_ctl" -D "$DATA" -l "$DATA.log" -w -o "-p $PGPORT -k $SOCK -c listen_addresses=localhost -c jit=off -c shared_buffers=64MB" start >/dev/null
    echo "PostgreSQL 16 を起動しました（localhost:$PGPORT）"
  fi
  for db in fumibako "$@"; do
    "$PG_BIN/psql" -h localhost -p "$PGPORT" -U fumibako -d postgres -tAc "select 1 from pg_database where datname='$db'" | grep -q 1 \
      || { "$PG_BIN/createdb" -h localhost -p "$PGPORT" -U fumibako "$db"; echo "データベース $db を作成しました"; }
  done
}

start_meili() {
  [ -n "$MEILI" ] || { echo "Meilisearch が見つかりません（MEILISEARCH で場所を指定してください）" >&2; exit 1; }
  if alive "$MS_DIR/pid"; then echo "Meilisearch は起動済みです（localhost:7711）"; return; fi
  mkdir -p "$MS_DIR"
  nohup "$MEILI" --db-path "$MS_DIR/data" --dump-dir "$MS_DIR/dumps" --http-addr 127.0.0.1:7711 --master-key "$MS_KEY" \
    --no-analytics --env development --max-indexing-memory 256MiB >"$MS_DIR/meili.log" 2>&1 &
  echo $! >"$MS_DIR/pid"
  for _ in $(seq 1 50); do curl -sf http://127.0.0.1:7711/health >/dev/null && break; sleep 0.2; done
  echo "Meilisearch $("$MEILI" --version | awk '{print $2}') を起動しました（localhost:7711）"
}

start_mail() {
  if [ -z "$MAILPIT" ]; then echo "Mailpit が見つかりません（メールは送らず、アプリ内通知だけになります）"; return; fi
  if alive "$MP_DIR/pid"; then echo "Mailpit は起動済みです（http://localhost:8036）"; return; fi
  mkdir -p "$MP_DIR"
  nohup "$MAILPIT" --smtp 127.0.0.1:1036 --listen 127.0.0.1:8036 --database "$MP_DIR/mailpit.db" \
    --max 2000 --disable-version-check >"$MP_DIR/mailpit.log" 2>&1 &
  echo $! >"$MP_DIR/pid"
  echo "Mailpit を起動しました（SMTP localhost:1036・受信箱 http://localhost:8036）"
}

stop_all() {
  "$PG_BIN/pg_ctl" -D "$DATA" -w stop >/dev/null 2>&1 && echo "PostgreSQL を停止しました" || true
  for s in "$MS_DIR:Meilisearch" "$MP_DIR:Mailpit"; do
    d=${s%%:*}; n=${s##*:}
    if [ -f "$d/pid" ]; then kill "$(cat "$d/pid")" 2>/dev/null && echo "$n を停止しました" || true; rm -f "$d/pid"; fi
  done
}

case "${1:-start}" in
  start) shift || true; start_pg "$@"; start_meili; start_mail ;;
  stop) stop_all ;;
  status)
    "$PG_BIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1 && echo "PostgreSQL: 起動中" || echo "PostgreSQL: 停止"
    alive "$MS_DIR/pid" && echo "Meilisearch: 起動中" || echo "Meilisearch: 停止"
    alive "$MP_DIR/pid" && echo "Mailpit: 起動中" || echo "Mailpit: 停止" ;;
  psql) shift; exec "$PG_BIN/psql" -h localhost -p "$PGPORT" -U fumibako -d "${FUMIBAKO_DB_NAME:-fumibako}" "$@" ;;
  *) echo "使い方: scripts/services.sh start [追加DB...]|stop|status|psql" >&2; exit 2 ;;
esac
