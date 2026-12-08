#!/bin/bash
set -euo pipefail

source_app="${1:-/Applications/FEN Explorer.app}"
output_dir="${2:?Indica una cartella di destinazione}"
here="$(cd "$(dirname "$0")" && pwd)"
app="$output_dir/FEN Explorer.app"
if [[ -e "$app" ]]; then
  printf '%s\n' "Scegli una cartella di destinazione priva di FEN Explorer.app" >&2
  exit 1
fi
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$source_app/Contents/Info.plist" "$app/Contents/Info.plist"
cp "$source_app/Contents/Resources/AppIcon.icns" "$app/Contents/Resources/"
python3 - "$source_app" "$app" <<'PY'
from pathlib import Path
import plistlib
import sys
source, app = map(Path, sys.argv[1:])
plist = app / 'Contents/Info.plist'
metadata = plistlib.loads(plist.read_bytes())
metadata.update(CFBundleShortVersionString='3.4', CFBundleVersion='3', LSMinimumSystemVersion='11.0',
                CFBundleURLTypes=[dict(CFBundleURLName='it.filippobianchi.fen-explorer.position',
                                       CFBundleURLSchemes=['fenexplorer'], CFBundleTypeRole='Viewer')])
plist.write_bytes(plistlib.dumps(metadata))
page = Path('Contents/Resources/FEN_Explorer_3_2.html')
source = (source / page).read_text()
hook = """window.loadSprintFen = fen => {
  $('positionInput').value = fen;
  load(fen);
};
const sprint = document.createElement('button');
sprint.type = 'button';
sprint.className = 'secondary';
sprint.textContent = 'Apri in Scacco Sprint Master';
$('copy').after(sprint);
sprint.addEventListener('click', async () => {
  if (!displayed) return;
  try { await window.webkit.messageHandlers.sendSprint.postMessage(displayed.fen); }
  catch { $('status').textContent = 'Impossibile aprire Scacco Sprint.'; }
});
"""
marker = "$('positionInput').value=initial;load(initial);"
if source.count(marker) != 1:
    raise SystemExit('Interfaccia FEN Explorer da aggiornare non riconosciuta.')
(app / page).write_text(source.replace(marker,hook+marker))
PY
xcrun clang -arch x86_64 -mmacosx-version-min=11.0 -fobjc-arc -Wall -Wextra \
  -framework AppKit -framework WebKit "$here/main.m" -o "$app/Contents/MacOS/FEN Explorer"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
