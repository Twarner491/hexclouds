#!/bin/sh
# Rebuild the example from the upright Lands End original.
# The crop excludes the people in the foreground and retains the sea horizon.
# All source identifiers and camera tags are stripped. Restore only the rounded
# site, time and optical parameters for the narrower field. No altitude result,
# selected pixel, horizon, tilt or weather data goes in the photo.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -f "$tmp/full.jpg" "$tmp/sky.jpg"; rmdir "$tmp"' EXIT
sips -s format jpeg -s formatOptions best --matchTo '/System/Library/ColorSync/Profiles/sRGB Profile.icc' -Z 2880 "$1" --out "$tmp/full.jpg"
magick "$tmp/full.jpg" -crop 916x1104+1400+0 +repage -strip -quality 96 "$tmp/sky.jpg"
# Diagonal crop factor 3600 / hypot(916,1104). Horizontal offset from
# principal point 418 px, focal length 2330 px. Rectilinear approximation.
exiftool -overwrite_original -ExifIFD:DateTimeOriginal='2026:11:14 17:18:14' \
  -ExifIFD:OffsetTimeOriginal='-08:00' -ExifIFD:FocalLengthIn35mmFormat=70 \
  -ExifIFD:ExifImageWidth=916 -ExifIFD:ExifImageHeight=1104 \
  -GPSLatitude=37.8 -GPSLatitudeRef=N -GPSLongitude=122.5 -GPSLongitudeRef=W \
  -GPSAltitude=20 -GPSAltitudeRef=0 -GPSImgDirection=248.94 -GPSImgDirectionRef=T "$tmp/sky.jpg"
cp "$tmp/sky.jpg" public/lands-end.jpg
