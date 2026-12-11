#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "========================================================================"
echo "  Ann & Associates - Organization Domain Configurator (macOS)"
echo "========================================================================"
echo ""

/bin/bash "$SCRIPT_DIR/scripts/configure_org_domain.sh" || true

echo ""
read -r -p "Press Enter to close this window..."
