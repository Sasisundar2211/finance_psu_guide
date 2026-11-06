#!/usr/bin/env bash
# Owner-run wrapper for data_api_probe.mjs (development branch only). Reads two Keychain items and passes them to the probe
# on stdin, so no secret appears in arguments, environment variables, files or the terminal.
#   once:  security add-generic-password -s psu-d62-dev-student -a <verified DEV student e-mail> -w   (prompts for the password)
#   run:   bash data_api_probe.sh <out dir>
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); SERVERLESS=$(cd "$HERE/../.." && pwd); OUT=${1:?out dir}
email=$(security find-generic-password -s psu-d62-dev-student | sed -n 's/.*"acct"<blob>="\([^"]*\)".*/\1/p')
[ -n "$email" ] || { echo "Keychain item psu-d62-dev-student is missing (see the comment at the top)"; exit 1; }
security find-generic-password -s psu-d62-dev-site-jwt -w >/dev/null || { echo "Keychain item psu-d62-dev-site-jwt is missing"; exit 1; }
pw=$(security find-generic-password -s psu-d62-dev-student -w); key=$(security find-generic-password -s psu-d62-dev-site-jwt -w)
# printf is a bash builtin: the secrets go straight to the probe's stdin, never into any process's arguments.
printf '%s\n%s\n%s\n' "$email" "$pw" "$key" | node "$HERE/data_api_probe.mjs" "$SERVERLESS" "$OUT"
