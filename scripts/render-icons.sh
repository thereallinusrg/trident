#!/usr/bin/env bash
# Render app/icons/harbour-trident.svg to the launcher sizes sailfishapp installs. Needs rsvg-convert
# (nix shell nixpkgs#librsvg). The PNGs are committed, so this only runs when the SVG changes.
set -euo pipefail
cd "$(dirname "$0")/../app/icons"
for size in 86 108 128 172; do
    mkdir -p "${size}x${size}"
    rsvg-convert -w "$size" -h "$size" harbour-trident.svg -o "${size}x${size}/harbour-trident.png"
done
