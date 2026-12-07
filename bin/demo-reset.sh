#!/usr/bin/env bash
# Demo rehearsal reset for the team beta instance: backs up, then takes the demo video back out of the client's
# Research and Plans (frames, takes and edits stay). Which client and videos: ~/beta/team/state/demo-reset.json.
# Open pages clear their stored copies on their next reload or when their tab comes back.
# Usage: bash bin/demo-reset.sh
set -eu
home="${BETA_HOME:-$HOME/beta}"
bash "$(dirname "$0")/beta-instance.sh" backup team
cd "$home/team/app"
"${TF_VENV:-$home/.venv}/bin/python" backend/server.py demo-reset
