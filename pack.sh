#!/usr/bin/env bash
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SRC_DIR"

gnome-extensions pack \
    --force \
    --schema=schemas/org.gnome.shell.extensions.shellfix.gschema.xml \
    --podir=po \
    --gettext-domain=shellfix \
    --extra-source=mediaEnhancer.js \
    --extra-source=shellTweaks.js \
    --extra-source=stylesheet-light.css \
    --extra-source=LICENSE \
    .

echo "Pacote gerado: $SRC_DIR/shellfix@maugustoldo.shell-extension.zip"
