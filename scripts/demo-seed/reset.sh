#!/usr/bin/env bash
# Reset the Unifold judge instance to a fresh, seeded state. Safe for a daily cron job.
#
#   scripts/demo-seed/reset.sh --init        first run: create directories, marker file and master key, then reset
#   scripts/demo-seed/reset.sh               stop, wipe database and caches, restart GreenMail and Unifold, reseed
#   scripts/demo-seed/reset.sh --build       same, rebuilding the Unifold image first
#   scripts/demo-seed/reset.sh --init-only   create directories, marker file and master key, then stop
#   scripts/demo-seed/reset.sh --no-seed     reset without running the seeder
#
# Environment: JUDGE_ENV_FILE (default scripts/demo-seed/judge.env), JUDGE_PROJECT (default unifold-judge).
# Wiped: everything in JUDGE_DATA_DIR except the .unifold-judge marker. Never touched: JUDGE_SECRETS_DIR (master key).
# GreenMail keeps mail in memory only, so recreating its container wipes all fake mail.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${JUDGE_ENV_FILE:-$SCRIPT_DIR/judge.env}"
PROJECT="${JUDGE_PROJECT:-unifold-judge}"
COMPOSE_FILE="$SCRIPT_DIR/compose.judge.yml"
MARKER=".unifold-judge"
WIPE_IMAGE="alpine:3.20"

DO_INIT=0 INIT_ONLY=0 DO_BUILD=0 DO_SEED=1
for arg in "$@"; do
  case "$arg" in
    --init) DO_INIT=1 ;;
    --init-only) DO_INIT=1 INIT_ONLY=1 ;;
    --build) DO_BUILD=1 ;;
    --no-seed) DO_SEED=0 ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "reset: unknown option: $arg" >&2; exit 64 ;;
  esac
done

die() { echo "reset: $*" >&2; exit 1; }

# Read KEY from the env file without sourcing it (the file holds secrets and is not trusted shell code).
env_get() {
  local line
  line="$(grep -E "^$1=" "$ENV_FILE" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%\"}"; line="${line#\"}"
  printf '%s' "$line"
}

[ -f "$ENV_FILE" ] || die "missing $ENV_FILE; copy judge.env.example to judge.env and fill it in"
command -v docker >/dev/null 2>&1 || die "docker is required"

DATA_DIR="$(env_get JUDGE_DATA_DIR)"
SECRETS_DIR="$(env_get JUDGE_SECRETS_DIR)"
for path in "$DATA_DIR" "$SECRETS_DIR"; do
  case "$path" in /?*) ;; *) die "JUDGE_DATA_DIR and JUDGE_SECRETS_DIR must be absolute paths in $ENV_FILE" ;; esac
done
# The master key must never sit next to (or inside) the database volume.
case "$SECRETS_DIR/" in "$DATA_DIR"/*) die "JUDGE_SECRETS_DIR must not be inside JUDGE_DATA_DIR" ;; esac
case "$DATA_DIR/" in "$SECRETS_DIR"/*) die "JUDGE_DATA_DIR must not be inside JUDGE_SECRETS_DIR" ;; esac
case "$DATA_DIR" in /|/home|/root|/etc|/usr|/var|/tmp) die "refusing to use $DATA_DIR as the judge data directory" ;; esac

compose() {
  docker compose -p "$PROJECT" -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

init_dirs() {
  mkdir -p "$DATA_DIR" "$SECRETS_DIR"
  chmod 700 "$SECRETS_DIR"
  [ -f "$DATA_DIR/$MARKER" ] || { printf 'unifold judge instance\n' > "$DATA_DIR/$MARKER"; echo "reset: created $DATA_DIR/$MARKER"; }
  local key="$SECRETS_DIR/master.key"
  if [ ! -f "$key" ]; then
    ( umask 077
      if command -v openssl >/dev/null 2>&1; then openssl rand -hex 32 > "$key"
      else head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$key"; fi )
    chmod 600 "$key"
    echo "reset: created master key $key (back it up; it is never wiped)"
  fi
}

[ "$DO_INIT" = 1 ] && init_dirs
[ "$INIT_ONLY" = 1 ] && exit 0

# Safety guard: only wipe a directory that this script initialised.
[ -f "$DATA_DIR/$MARKER" ] || die "$DATA_DIR has no $MARKER marker; refusing to wipe it. Run with --init for a new judge instance."
[ -f "$SECRETS_DIR/master.key" ] || die "$SECRETS_DIR/master.key is missing; run with --init to generate one"

# One reset at a time (cron overlap).
if command -v flock >/dev/null 2>&1; then
  exec 9>"${TMPDIR:-/tmp}/unifold-judge-reset.lock"
  flock -n 9 || die "another reset is already running"
fi

echo "reset: stopping the judge stack"
compose stop >/dev/null 2>&1 || true
compose --profile seed rm -f -s >/dev/null 2>&1 || true

echo "reset: wiping database and caches in $DATA_DIR (marker and master key stay)"
# Files are owned by the container's root user, so delete them from a throwaway container.
docker run --rm -v "$DATA_DIR:/wipe" "$WIPE_IMAGE" \
  find /wipe -mindepth 1 -maxdepth 1 ! -name "$MARKER" -exec rm -rf {} +

echo "reset: starting Unifold and a fresh, empty GreenMail"
UP_FLAGS=(-d --force-recreate)
[ "$DO_BUILD" = 1 ] && UP_FLAGS+=(--build)
compose up "${UP_FLAGS[@]}" unifold greenmail

if [ "$DO_SEED" = 1 ]; then
  echo "reset: seeding"
  compose run --rm seed
fi
echo "reset: done"
