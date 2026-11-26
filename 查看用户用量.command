#!/bin/zsh
cd "$(dirname "$0")" || exit 1
# Only listens on localhost; never attach this port to a public tunnel.
if curl -fsS --max-time 2 http://127.0.0.1:8790/api/users >/dev/null 2>&1; then
  open http://127.0.0.1:8790
  exit 0
fi
python3 scripts/user-admin/server.py --open-browser
