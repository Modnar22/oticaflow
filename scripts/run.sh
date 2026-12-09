#!/usr/bin/env bash
# Inicia o servidor local do ÓticaFlow (Linux/macOS).
# Uso: scripts/run.sh [--demo] [--lan] [--port 8765] [--no-browser]
set -euo pipefail

PORT=8765
HOST=127.0.0.1
OPEN=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --demo) export OTICAFLOW_DEMO_PROVIDERS=1; echo "Modo demonstração: integrações simuladas." ;;
    --lan) HOST=0.0.0.0 ;;
    --port) PORT="$2"; shift ;;
    --no-browser) OPEN=0 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
  esac
  shift
done

BACKEND="$(cd "$(dirname "${BASH_SOURCE[0]}")/../backend" && pwd)"
cd "$BACKEND"

PY="${PYTHON:-python3}"
if ! "$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then
  echo "Python 3.10+ não encontrado (defina PYTHON=/caminho/do/python)." >&2
  exit 1
fi

if [[ ! -x .venv/bin/python ]]; then
  echo "Criando ambiente virtual em backend/.venv ..."
  "$PY" -m venv .venv
fi
HASH="$(sha256sum requirements.txt 2>/dev/null || shasum -a 256 requirements.txt)"
HASH="${HASH%% *}"
if [[ ! -f .venv/.requirements.sha256 || "$(cat .venv/.requirements.sha256)" != "$HASH" ]]; then
  echo "Instalando dependências (requirements.txt) ..."
  .venv/bin/python -m pip install --disable-pip-version-check -q --upgrade pip
  .venv/bin/python -m pip install --disable-pip-version-check -q -r requirements.txt
  echo "$HASH" > .venv/.requirements.sha256
fi

URL="http://localhost:$PORT"
if [[ "$OPEN" == 1 ]]; then
  (
    for _ in $(seq 1 40); do
      if curl -fs "$URL/api/health" >/dev/null 2>&1; then
        (xdg-open "$URL" || open "$URL") >/dev/null 2>&1 || true
        break
      fi
      sleep 0.5
    done
  ) &
fi

echo "ÓticaFlow em $URL  (documentação da API: $URL/docs)  -  Ctrl+C para parar"
exec .venv/bin/python -m uvicorn app.main:app --host "$HOST" --port "$PORT"
