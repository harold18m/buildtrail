#!/bin/sh
# Crea un link rastreable: scripts/link.sh x-reaper [https://destino]
# Sin destino apunta al repo propio que nombra el slug (x-cartero -> repo cartero) o al perfil.
set -eu
[ $# -ge 1 ] || { echo "uso: scripts/link.sh x-reaper [https://destino]" >&2; exit 1; }
KEY=$(security find-generic-password -s pulse-dash-key -w)
curl -sS -X POST "${PULSE_URL:-https://pulse.harold18m.dev}/links" \
  -H "Authorization: Bearer $KEY" -H "Accept: application/json" \
  --data-urlencode "q=$*"
echo
