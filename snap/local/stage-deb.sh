#!/bin/sh
set -eu

package=$1
destination=$2

if [ "$(dpkg-deb --field "$package" Package)" != red-space ] ||
   [ "$(dpkg-deb --field "$package" Architecture)" != amd64 ]; then
    printf '%s\n' 'Expected the RedSpace amd64 Debian package.' >&2
    exit 1
fi

dpkg-deb --extract "$package" "$destination"

desktop="$destination/usr/share/applications/RedSpace.desktop"
icon="$destination/usr/share/icons/hicolor/128x128/apps/redspace.png"
test -x "$destination/usr/bin/redspace"
test -f "$desktop"
test -f "$icon"
test -d "$destination/usr/lib/RedSpace"
sed -i 's|^Icon=.*|Icon=${SNAP}/usr/share/icons/hicolor/128x128/apps/redspace.png|' "$desktop"
