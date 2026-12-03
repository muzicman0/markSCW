#!/bin/sh
# Registers the markSCW probe's stand-in helper with Chrome, Edge, Brave, Chromium and Firefox
# (Linux and macOS). Run ./install.sh --uninstall to remove it again.
set -e

NAME=com.devscw.markscw_probe
EXT_ID=jhkcjndbipmlmollpnepfjeeompdbcai
FF_ID=markscw-probe@devscw.com
DIR=$(cd "$(dirname "$0")" && pwd)
HOST="$DIR/host.py"

if [ "$(uname)" = Darwin ]; then
  BASE="$HOME/Library/Application Support"
  CHROME="$BASE/Google/Chrome"; EDGE="$BASE/Microsoft Edge"
  BRAVE="$BASE/BraveSoftware/Brave-Browser"; CHROMIUM="$BASE/Chromium"
  FIREFOX="$BASE/Mozilla"; FF_SUB=NativeMessagingHosts
else
  BASE="${XDG_CONFIG_HOME:-$HOME/.config}"
  CHROME="$BASE/google-chrome"; EDGE="$BASE/microsoft-edge"
  BRAVE="$BASE/BraveSoftware/Brave-Browser"; CHROMIUM="$BASE/chromium"
  FIREFOX="$HOME/.mozilla"; FF_SUB=native-messaging-hosts
fi

# $1 = browser profile folder, $2 = subfolder for host manifests, $3 = manifest JSON
place() {
  [ -d "$1" ] || return 0
  target="$1/$2/$NAME.json"
  if [ "$MODE" = uninstall ]; then
    rm -f "$target" && echo "removed  $target"
  else
    mkdir -p "$1/$2"
    printf '%s\n' "$3" > "$target"
    echo "added    $target"
  fi
}

MODE=install
[ "$1" = "--uninstall" ] && MODE=uninstall
chmod +x "$HOST"

CHROMIUM_JSON=$(printf '{"name":"%s","description":"markSCW probe helper","path":"%s","type":"stdio","allowed_origins":["chrome-extension://%s/"]}' "$NAME" "$HOST" "$EXT_ID")
FIREFOX_JSON=$(printf '{"name":"%s","description":"markSCW probe helper","path":"%s","type":"stdio","allowed_extensions":["%s"]}' "$NAME" "$HOST" "$FF_ID")

place "$CHROME" NativeMessagingHosts "$CHROMIUM_JSON"
place "$EDGE" NativeMessagingHosts "$CHROMIUM_JSON"
place "$BRAVE" NativeMessagingHosts "$CHROMIUM_JSON"
place "$CHROMIUM" NativeMessagingHosts "$CHROMIUM_JSON"
place "$FIREFOX" "$FF_SUB" "$FIREFOX_JSON"

echo "Done ($MODE). Browsers whose profile folder doesn't exist were skipped."
