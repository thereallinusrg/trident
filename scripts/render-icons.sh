#!/usr/bin/env bash
# Render app/icons/harbour-trident.svg to the launcher sizes sailfishapp installs, and it and the status variants in
# app/icons/status/ to the cover's connection icon (app/qml/cover/icons/, 172 px like Whisperfish's). Needs
# rsvg-convert (nix shell nixpkgs#librsvg). The PNGs are committed, so this only runs when an SVG changes.
set -euo pipefail
cd "$(dirname "$0")/../app/icons"
for size in 86 108 128 172; do
    mkdir -p "${size}x${size}"
    rsvg-convert -w "$size" -h "$size" harbour-trident.svg -o "${size}x${size}/harbour-trident.png"
done
mkdir -p ../qml/cover/icons
rsvg-convert -w 172 -h 172 harbour-trident.svg -o ../qml/cover/icons/green.png
for color in yellow red grey; do
    rsvg-convert -w 172 -h 172 "status/harbour-trident-$color.svg" -o "../qml/cover/icons/$color.png"
done
