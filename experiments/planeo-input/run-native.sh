#!/bin/bash
set -eu
umask 077
ao=$(realpath "${1:?path to built ao CLI}")
driver=$(realpath "${2:?path to cua-driver}")
test "$(basename "$driver")" = cua-driver
destination=$(realpath -m "${3:?new output directory}")
mkdir -m 700 "$destination"
here=$(cd "$(dirname "$0")" && pwd)
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
cd "$temp"
mkdir home runtime
env -i QA_XVFB=1 QA_TOOLKIT="${4:-tk}" PATH="$(dirname "$driver"):$(dirname "$(command -v xvfb-run)"):$(dirname "$(command -v node)"):/usr/bin:/bin" HOME="$temp/home" XDG_RUNTIME_DIR="$temp/runtime" SHELL=/bin/bash LANG=C.UTF-8 GTK_THEME=Adwaita XDG_SESSION_TYPE=x11 \
    xvfb-run -a -s "-screen 0 1040x768x24 -nolisten tcp" dbus-run-session -- bash -eu -c '
    xfwm4 --compositor=off >wm.log 2>&1 &
    wm=$!
    cua-driver serve >driver.log 2>&1 &
    drv=$!
    trap "kill $drv $wm 2>/dev/null || true" EXIT
    sleep 1
    kill -0 "$drv"
    /usr/bin/python3 -Bu "$1" "$2" "$3"
' _ "$here/native.py" "$ao" "$destination"
