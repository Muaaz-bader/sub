"""Builds dist/Sub.zip (the extension) and dist/Sub-Setup.zip (what you send a client)."""
import json
import pathlib
import re
import zipfile

root = pathlib.Path(__file__).parent
dist = root / 'dist'
dist.mkdir(exist_ok=True)
repo = re.search(r"UPDATE_REPO = '([^']*)'", (root / 'extension/src/config.js').read_text(encoding='utf-8')).group(1)
version = json.loads((root / 'extension/manifest.json').read_text(encoding='utf-8'))['version']

with zipfile.ZipFile(dist / 'Sub.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for f in sorted((root / 'extension').rglob('*')):
        if f.is_file():
            z.write(f, f.relative_to(root / 'extension').as_posix())

# Sub.zip is included so the first install works offline; updates download the latest one.
with zipfile.ZipFile(dist / 'Sub-Setup.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for name in ('Setup.bat', 'install.ps1'):
        text = (root / 'setup' / name).read_text(encoding='utf-8').replace('__REPO__', repo)
        z.writestr('Sub/' + name, text.replace('\r', '').replace('\n', '\r\n'))
    z.write(dist / 'Sub.zip', 'Sub/Sub.zip')
print('Built Sub', version, 'for', 'updates' if repo else 'no updates')
