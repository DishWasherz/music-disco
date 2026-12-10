#!/bin/bash
# Helper to run scripts with Supabase credentials.
# Usage: ./scripts/run.sh scripts/backfill-covers.mjs

SCRIPT="$1"
if [ -z "$SCRIPT" ]; then
  echo "Usage: ./scripts/run.sh <script.mjs>"
  exit 1
fi

export SUPABASE_URL="https://chypceyeelzsqyzbpphv.supabase.co"

if [ -z "$SUPABASE_SERVICE_ROLE_KEY" ]; then
  echo ""
  echo "Paste your Supabase service role key (hidden):"
  read -s SUPABASE_SERVICE_ROLE_KEY
  export SUPABASE_SERVICE_ROLE_KEY
  echo "Got it. Starting..."
  echo ""
fi

node "$SCRIPT"
