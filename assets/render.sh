#!/bin/sh
# Renders source/icon.svg to icon.png (256 px), the plugin and tab icon. Run: sh assets/render.sh
set -eu
cd "$(dirname "$0")"
swift rasterize.swift 256 source/icon.svg icon.png
