#!/usr/bin/env bash
# Install the shared libraries Chromium needs into a project-local folder,
# WITHOUT root.
#
# Playwright's own `install-deps` needs sudo, which a CI container or a shared
# build box often does not grant. `apt-get download` does not need root, so this
# fetches the .deb files and unpacks them into .pw-libs/ instead. Nothing touches
# the system.
#
#   ./scripts/pw-deps.sh          # one-time, after `npm install`
#   ./scripts/pw-deps.sh --check  # verify only
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/.pw-libs/usr/lib/x86_64-linux-gnu"
LIBS=(libnss3 libnspr4 libasound2t64 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64
      libdrm2 libxkbcommon0 libatspi2.0-0t64 libxcomposite1 libxdamage1 libxfixes3
      libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libcairo-gobject2 libdbus-1-3
      libavahi-common3 libavahi-client3 libfontconfig1 libfreetype6 libharfbuzz0b
      libgraphite2-3 libthai0 libdatrie1 libpng16-16 libbrotli1 libbsd0 libmd0
      libxrender1 libxkbcommon-x11-0 libxcb-render0 libxcb-shm0 libxcb-shape0
      libxcb-randr0 libxcb-xfixes0 libxcb-sync1 libxcb-glx0 libxcb-dri2-0
      libxcb-dri3-0 libxcb-present0 libxcb-xkb1 libxcb-icccm4 libxcb-image0
      libxcb-keysyms1 libxcb-util1 libsm6 libice6 libpixman-1-0 libxi6 libxtst6
      libgtk-3-0t64 libgdk-3-0t64 libepoxy0 libx11-xcb1 libxcb-cursor0 libxinerama1
      libdbus-glib-1-2 libxt6t64 libcloudproviders0 libwayland-cursor0
      libwayland-egl1 libwayland-client0 libwayland-server0 libegl1 libglvnd0
      libglx-mesa0 liblcms2-2 libjpeg62-turbo libtiff6 libwebp7 libdeflate0
      libsharpyuv0 libproxy1v5 libduktape207)

if [[ "${1:-}" == "--check" ]]; then
  if [[ -f "$DEST/libnss3.so" ]]; then echo "PW_DEPS_OK"; exit 0; fi
  echo "PW_DEPS_MISSING"; exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$DEST"
cd "$TMP"
for p in "${LIBS[@]}"; do apt-get download "$p" >/dev/null 2>&1 || true; done
for f in *.deb; do [[ -e "$f" ]] && dpkg -x "$f" "$ROOT/.pw-libs" 2>/dev/null; done
# Workspace snapshots keep regular files but drop symlinks, which leaves every
# libfoo.so.N soname link missing and the loader unable to find the library
# (the .so.N.M.P file is there; the name the binary asks for is not). Recreate
# all soname links after every extraction.
python3 - "$DEST" <<'LINKS'
import os, re, sys, glob
dest = sys.argv[1]
os.chdir(dest)
created = 0
for f in glob.glob('*.so.*'):
    if os.path.islink(f):
        continue
    m = re.match(r'^(.*\.so)\.(\d+)(\.\d+)*$', f)
    if not m:
        continue
    base, parts = m.group(1), f.split('.so.')[1].split('.')
    acc = base
    for i, p in enumerate(parts):
        acc += '.' + p
        if not os.path.exists(acc) and not os.path.islink(acc):
            os.symlink(f, acc)
            created += 1
print(f'soname links: {created} recreated')
LINKS

if [[ -f "$DEST/libnss3.so" ]]; then
  echo "PW_DEPS_OK — libraries unpacked into .pw-libs/"
  echo "Run browser tests with: LD_LIBRARY_PATH=$ROOT/.pw-libs/usr/lib/x86_64-linux-gnu npm run test:matrix"
else
  echo "PW_DEPS_FAILED — could not unpack libnss3"; exit 1
fi
