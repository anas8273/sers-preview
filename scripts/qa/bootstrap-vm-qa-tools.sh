#!/usr/bin/env bash
# ==============================================================================
# SERS v8 Zero-Defect QA Factory — Idempotent VM Bootstrap Script
# ==============================================================================
# Installs and verifies all Gate 1–5 QA Factory prerequisites on Ubuntu 24.04:
#   1. System binaries:
#        - LibreOffice Writer / Calc / Impress (`soffice`) for DOCX/XLSX/PPTX visual renders
#        - Poppler (`pdftoppm`, `pdftotext`, `pdfinfo`, `pdfimages`) & `qpdf`
#        - `ffmpeg` & ImageMagick (`convert`, `compare`) for media & pixel-diff QA
#        - `fontconfig` & `util-linux` (`flock`, `prlimit`)
#   2. Arabic typography:
#        - System packages `fonts-noto-core` & `fonts-hosny-amiri`
#        - Repo-bundled TTFs (`Cairo`, `Tajawal`, `Noto Kufi Arabic`) copied into
#          `$HOME/.local/share/fonts/` and indexed via `fc-cache -f`
#   3. Isolated MySQL 8.4 QA Docker container (`sers-qa-mysql`):
#        - Exact `mysql:8.4` parity (Ubuntu apt ships 8.0, which fails 8.4 preflight!)
#        - UTF-8 (`utf8mb4` / `utf8mb4_unicode_ci`), loopback-only port binding
#        - Idempotent: reuses running container, starts stopped container, or creates fresh
#
# Usage:
#   ./scripts/qa/bootstrap-vm-qa-tools.sh               # Full idempotent bootstrap
#   ./scripts/qa/bootstrap-vm-qa-tools.sh --check-only  # Verify tools, fonts & DB without mutating
#   ./scripts/qa/bootstrap-vm-qa-tools.sh --skip-apt    # Skip apt-get install step
#   ./scripts/qa/bootstrap-vm-qa-tools.sh --skip-db     # Skip MySQL container step
#   ./scripts/qa/bootstrap-vm-qa-tools.sh --recreate-db # Recreate sers-qa-mysql from scratch
#
# Environment overrides:
#   SERS_QA_MYSQL_CONTAINER  (default: sers-qa-mysql)
#   SERS_QA_MYSQL_IMAGE      (default: mysql:8.4)
#   SERS_QA_MYSQL_PORT       (default: 3306)
#   SERS_QA_MYSQL_DATABASE   (default: sers_qa)
#   SERS_QA_MYSQL_USER       (default: sers_qa)
#   SERS_QA_MYSQL_PASSWORD   (default: sers_qa_pass)
#   SERS_QA_MYSQL_ROOT_PASS  (default: sers_qa_root)
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

MYSQL_CONTAINER="${SERS_QA_MYSQL_CONTAINER:-sers-qa-mysql}"
MYSQL_IMAGE="${SERS_QA_MYSQL_IMAGE:-mysql:8.4}"
MYSQL_PORT="${SERS_QA_MYSQL_PORT:-3306}"
MYSQL_DATABASE="${SERS_QA_MYSQL_DATABASE:-sers_qa}"
MYSQL_USER="${SERS_QA_MYSQL_USER:-sers_qa}"
MYSQL_PASSWORD="${SERS_QA_MYSQL_PASSWORD:-sers_qa_pass}"
MYSQL_ROOT_PASSWORD="${SERS_QA_MYSQL_ROOT_PASS:-sers_qa_root}"

CHECK_ONLY=0
SKIP_APT=0
SKIP_DB=0
RECREATE_DB=0

for arg in "$@"; do
  case "$arg" in
    --check-only|--verify) CHECK_ONLY=1 ;;
    --skip-apt)            SKIP_APT=1 ;;
    --skip-db)             SKIP_DB=1 ;;
    --recreate-db)         RECREATE_DB=1 ;;
    -h|--help)
      sed -n '2,37p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown argument: $arg (use --help)" >&2
      exit 2
      ;;
  esac
done

APT_PACKAGES=(
  libreoffice-writer
  libreoffice-calc
  libreoffice-impress
  poppler-utils
  qpdf
  ffmpeg
  imagemagick
  fonts-noto-core
  fonts-hosny-amiri
  fontconfig
  util-linux
)

REQUIRED_BINS=(
  node
  pnpm
  docker
  soffice
  pdftoppm
  pdftotext
  pdfinfo
  pdfimages
  qpdf
  ffmpeg
  convert
  compare
  fc-list
)

REQUIRED_ARABIC_FONTS=(
  "Cairo"
  "Tajawal"
  "Noto Kufi Arabic"
)

install_apt_packages() {
  if [[ "$CHECK_ONLY" -eq 1 || "$SKIP_APT" -eq 1 ]]; then
    echo "=== [1/4] Skipping apt-get installation ==="
    return 0
  fi

  local missing_pkgs=()
  for pkg in "${APT_PACKAGES[@]}"; do
    if ! dpkg -s "$pkg" >/dev/null 2>&1; then
      missing_pkgs+=("$pkg")
    fi
  done

  if [[ "${#missing_pkgs[@]}" -eq 0 ]]; then
    echo "=== [1/4] All required apt packages are already installed ==="
    return 0
  fi

  echo "=== [1/4] Installing missing apt QA packages: ${missing_pkgs[*]} ==="
  export DEBIAN_FRONTEND=noninteractive
  sudo apt-get update -qq
  sudo apt-get install -y --no-install-recommends "${missing_pkgs[@]}"
}

install_repo_arabic_fonts() {
  local font_dest="${HOME}/.local/share/fonts"
  if [[ "$CHECK_ONLY" -eq 1 ]]; then
    echo "=== [2/4] Skipping font installation (--check-only) ==="
    return 0
  fi

  echo "=== [2/4] Syncing bundled SERS Arabic TTF fonts (Cairo, Tajawal, Noto Kufi Arabic) ==="
  mkdir -p "$font_dest"

  local copied=0
  local src_dirs=(
    "${REPO_ROOT}/shared/report-assets"
    "${REPO_ROOT}/client/public/fonts"
  )

  for dir in "${src_dirs[@]}"; do
    if [[ -d "$dir" ]]; then
      while IFS= read -r -d '' ttf; do
        local base
        base="$(basename "$ttf")"
        if [[ ! -f "${font_dest}/${base}" ]] || ! cmp -s "$ttf" "${font_dest}/${base}"; then
          cp -f "$ttf" "${font_dest}/${base}"
          copied=$((copied + 1))
        fi
      done < <(find "$dir" -maxdepth 2 -type f -name '*.ttf' -print0)
    fi
  done

  if [[ "$copied" -gt 0 ]]; then
    echo "Copied/updated ${copied} bundled TTF file(s) into ${font_dest}; refreshing font cache..."
    fc-cache -f "$font_dest"
  else
    echo "Bundled SERS TTF fonts already up to date in ${font_dest}."
    fc-cache "$font_dest" >/dev/null 2>&1 || true
  fi
}

ensure_mysql_container() {
  if [[ "$CHECK_ONLY" -eq 1 || "$SKIP_DB" -eq 1 ]]; then
    echo "=== [3/4] Skipping MySQL 8.4 container provisioning ==="
    return 0
  fi

  echo "=== [3/4] Ensuring MySQL 8.4 QA Docker container (${MYSQL_CONTAINER}) ==="
  if ! command -v docker >/dev/null 2>&1; then
    echo "[ERROR] docker binary not found on PATH." >&2
    exit 1
  fi

  if [[ "$RECREATE_DB" -eq 1 ]] && docker ps -a --format '{{.Names}}' | grep -qx "${MYSQL_CONTAINER}"; then
    echo "Recreating existing container ${MYSQL_CONTAINER} (--recreate-db)..."
    docker rm -f "${MYSQL_CONTAINER}" >/dev/null
  fi

  if docker ps --format '{{.Names}}' | grep -qx "${MYSQL_CONTAINER}"; then
    echo "Container ${MYSQL_CONTAINER} is already running."
  elif docker ps -a --format '{{.Names}}' | grep -qx "${MYSQL_CONTAINER}"; then
    echo "Starting stopped container ${MYSQL_CONTAINER}..."
    docker start "${MYSQL_CONTAINER}" >/dev/null
  else
    echo "Creating container ${MYSQL_CONTAINER} (${MYSQL_IMAGE}) on 127.0.0.1:${MYSQL_PORT}..."
    docker run -d \
      --name "${MYSQL_CONTAINER}" \
      -e "MYSQL_ROOT_PASSWORD=${MYSQL_ROOT_PASSWORD}" \
      -e "MYSQL_DATABASE=${MYSQL_DATABASE}" \
      -e "MYSQL_USER=${MYSQL_USER}" \
      -e "MYSQL_PASSWORD=${MYSQL_PASSWORD}" \
      -p "127.0.0.1:${MYSQL_PORT}:3306" \
      "${MYSQL_IMAGE}" \
      --character-set-server=utf8mb4 \
      --collation-server=utf8mb4_unicode_ci >/dev/null
  fi

  echo "Waiting for ${MYSQL_CONTAINER} readiness..."
  local ready=0
  for _ in $(seq 1 45); do
    if docker exec "${MYSQL_CONTAINER}" mysqladmin ping -h 127.0.0.1 --silent >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 2
  done

  if [[ "$ready" -ne 1 ]]; then
    echo "[FAIL] ${MYSQL_CONTAINER} did not become ready within 90s." >&2
    exit 1
  fi
  echo "[OK] MySQL 8.4 container ${MYSQL_CONTAINER} is ready on 127.0.0.1:${MYSQL_PORT}."
}

verify_environment() {
  echo "=== [4/4] Verifying VM QA Factory binaries, Arabic fonts & MySQL 8.4 ==="
  local failures=0

  for bin in "${REQUIRED_BINS[@]}"; do
    if command -v "$bin" >/dev/null 2>&1; then
      echo "  [OK]   bin:${bin} -> $(command -v "$bin")"
    else
      echo "  [FAIL] bin:${bin} is missing" >&2
      failures=$((failures + 1))
    fi
  done

  # Browser check (google-chrome-stable or chromium)
  if command -v google-chrome-stable >/dev/null 2>&1; then
    echo "  [OK]   browser -> $(command -v google-chrome-stable)"
  elif command -v chromium >/dev/null 2>&1; then
    echo "  [OK]   browser -> $(command -v chromium)"
  else
    echo "  [WARN] Neither google-chrome-stable nor chromium found on PATH (Puppeteer cache may still provide Chrome)"
  fi

  # Arabic fonts check
  local available_fonts
  available_fonts="$(fc-list :lang=ar family 2>/dev/null | sort -u || true)"
  for fam in "${REQUIRED_ARABIC_FONTS[@]}"; do
    if printf '%s\n' "$available_fonts" | grep -Fqx "$fam"; then
      echo "  [OK]   font:${fam}"
    else
      echo "  [FAIL] font:${fam} is not registered in fontconfig" >&2
      failures=$((failures + 1))
    fi
  done

  # MySQL 8.4 container check
  if [[ "$SKIP_DB" -eq 0 ]]; then
    if docker ps --format '{{.Names}} {{.Image}}' | grep -Eq "^${MYSQL_CONTAINER} mysql:8\.4"; then
      echo "  [OK]   docker:${MYSQL_CONTAINER} (mysql:8.4 running)"
    else
      echo "  [FAIL] docker:${MYSQL_CONTAINER} (mysql:8.4) is not running" >&2
      failures=$((failures + 1))
    fi
  fi

  if [[ "$failures" -gt 0 ]]; then
    echo "[FAIL] VM QA Factory verification failed with ${failures} issue(s)." >&2
    exit 1
  fi

  echo "[PASS] SERS v8 VM QA Factory environment is 100% verified."
}

install_apt_packages
install_repo_arabic_fonts
ensure_mysql_container
verify_environment
