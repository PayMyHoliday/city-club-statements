import json, pathlib
root = pathlib.Path(__file__).parent
reg = (root/'register.json').read_text()
logo = (root/'logo.json').read_text()
css = (root/'src/app.css').read_text()
core = (root/'src/core.js').read_text()
app = (root/'src/app.js').read_text()
page = f'''<title>City Club Hotels Owner Statements</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;600&display=swap">
<style>
{css}
</style>
<div id="app"><div class="loading">Loading your statements…</div></div>
<script>window.HH_REGISTER = {reg};
window.HH_LOGO = {logo};</script>
<script>
{core}
</script>
<script>
{app}
</script>
'''
(root/'dist').mkdir(exist_ok=True)
(root/'dist/artifact.html').write_text(page)
full = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + page + '</body></html>'
(root/'dist/City Club Hotels Owner Statements.html').write_text(full)
print(len(page))

# Netlify copy: same page plus Firebase (config.js holds the project settings)
import shutil
FBV = '12.19.0'
nl = root/'dist/netlify'
if nl.exists(): shutil.rmtree(nl)
shutil.copytree(root/'netlify-extra', nl, ignore=shutil.ignore_patterns('firestore.rules'))
head = ('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
  '<link rel="icon" href="favicon.png"><style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}[hidden]{display:none!important}img{max-width:100%}</style>'
  '<script src="config.js"></script>'
  + ''.join(f'<script src="https://cdn.jsdelivr.net/npm/firebase@{FBV}/firebase-{m}-compat.js"></script>' for m in ('app', 'auth', 'firestore'))
  + '</head><body>')
(nl/'index.html').write_text(head + page + '</body></html>')
