#!/usr/bin/env bash
# Makes the pictures of Atmos's mark that the boot splash (this folder: Plymouth's
# atmos theme) shows, from atmos-mark.png:
# Atmos's logo (core/assets/atmos-logo.png) cropped to the mark, in white, 670 px
# wide. Each is made smaller from it (Lanczos), never larger. Run again after
# changing the mark or a size here; what it makes is committed, so building the
# package needs no ImageMagick. ImageMagick 7.
#
#   mark-<height>.png   the mark, white, at each height the splash picks from
#                       (about a ninth of the screen's height)
#   aura-<height>.png   the light behind it: the mark's shape in Atmos's tint
#                       (#8b7cf6), blurred, 2.6 times its size
#   field.png, bullet.png   the password field (a disk that asks for one) and
#                       a typed character
set -euo pipefail
cd "$(dirname "$0")"
SOURCE=atmos-mark.png
TINT='#8b7cf6'
HEIGHTS=(72 96 120 144 168 200 240 288 336)

rm -f mark-*.png aura-*.png
for h in "${HEIGHTS[@]}"; do
  magick "$SOURCE" -filter Lanczos -resize "x$h" -strip "mark-$h.png"
  w=$(magick identify -format %w "mark-$h.png")
  aw=$((w * 26 / 10)) ah=$((h * 26 / 10))
  # The mark's shape, blurred, as the alpha of a sheet of the tint.
  magick -size "${aw}x${ah}" xc:"$TINT" \
    \( -size "${aw}x${ah}" xc:black \( "mark-$h.png" -alpha extract \) -gravity center -composite \
       -blur "0x$((h * 22 / 100))" -level 0,70% -evaluate multiply 0.85 \) \
    -alpha off -compose CopyOpacity -composite -strip "aura-$h.png"
done

# 320x44 at 1x: glass a shade lighter than the workspace, a hairline edge, the corners Atmos's windows have.
magick -size 320x44 xc:none -fill 'rgba(22,22,24,0.92)' -stroke 'rgba(255,255,255,0.16)' -strokewidth 1 \
  -draw 'roundrectangle 0.5,0.5 319.5,43.5 10,10' -strip field.png
magick -size 10x10 xc:none -fill white -draw 'circle 5,5 5,1.2' -strip bullet.png
