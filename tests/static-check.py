from pathlib import Path
from html.parser import HTMLParser
import json,re
root=Path(__file__).resolve().parents[1]

class P(HTMLParser):
    def __init__(self):
        super().__init__(); self.ids=set()
    def handle_starttag(self,tag,attrs):
        d=dict(attrs)
        if 'id' in d:self.ids.add(d['id'])

html=(root/'index.html').read_text(encoding='utf-8')
js=(root/'app.js').read_text(encoding='utf-8')
calc=(root/'calc-core.js').read_text(encoding='utf-8')
p=P();p.feed(html)
refs=set(re.findall(r"\$\('([^']+)'\)",js))
missing=sorted(refs-p.ids)
assert not missing,f'Missing DOM ids: {missing}'

manifest=json.loads((root/'manifest.webmanifest').read_text(encoding='utf-8'))
assert manifest['start_url']=='./'
for icon in manifest['icons']:
    assert (root/icon['src']).exists(),icon['src']

sw=(root/'service-worker.js').read_text(encoding='utf-8')
assets=re.search(r"const ASSETS=\[(.*?)\];",sw,re.S).group(1)
for item in re.findall(r"'([^']+)'",assets):
    if item=='./': continue
    assert (root/item[2:] if item.startswith('./') else root/item).exists(),item

combined='\n'.join((root/f).read_text(encoding='utf-8') for f in ['app.js','service-worker.js','calc-core.js','xlsx-lite.js'])
assert 'localStorage.clear' not in combined
assert 'cone_pwa_' not in combined
for key in ['moriken_sieve_draft_v1','moriken_sieve_saved_v1','moriken_sieve_trash_v1','moriken_sieve_migration_backup_v1']:
    assert key in js
assert "slice(0,100)" not in js
assert "APP_VERSION='0.1.0'" in js
assert "DATA_VERSION=2" in js
assert "CALC_VERSION=2" in calc
assert "'LEVEE-B'" in calc and "'CUSTOM'" in calc
assert 'designLimits' in js and 'customMaterialName' in js
assert 'backupLegacyRaw' in js
assert 'localStorage.setItem(MIGRATION_BACKUP_KEY' in js
assert '旧形式をコピーして読み込みました' in js
assert (root/'xlsx-lite.js').exists()
assert 'exportExcel' in js
assert 'checkForUpdate' in js
assert 'moriken-sieve-pwa-v0.1.0-build3' in sw
# This PWA may delete only its own caches, not other same-origin app caches.
assert "k.startsWith('moriken-sieve-pwa-')" in sw
print('static checks: OK')
