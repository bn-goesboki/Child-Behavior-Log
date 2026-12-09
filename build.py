#!/usr/bin/env python3
from urllib.parse import quote
"""Assemble src/*.js into one HTML file (same pattern as MHT).

    python3 build.py           # → dist/behavior-log-<version>.html  and  dist/core.js
    python3 build.py --check   # syntax check only

dist/core.js holds the non-UI modules (security, crypto, constants, helpers, nlp,
statistics, sample) so a Node fuzz / pen-test suite can load them without a browser.
"""
import os, re, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.abspath(__file__))
# App icon: a notebook page with a rising line, friendly and legible at 16 px. Used for the favicon, the manifest and the home-screen icon.
ICON_SVG = ("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'>"
            "<rect x='26' y='14' width='64' height='78' rx='12' fill='#fff' stroke='#111' stroke-width='4'/>"   # back page
            "<rect x='16' y='6' width='64' height='78' rx='12' fill='#f9a8d4' stroke='#111' stroke-width='4'/>"   # pink cover
            "<rect x='16' y='6' width='16' height='78' rx='6' fill='#f472b6'/><line x1='32' y1='10' x2='32' y2='80' stroke='#111' stroke-width='4' stroke-linecap='round'/>"   # spine
            "<rect x='8' y='18' width='16' height='14' rx='4' fill='#fde68a' stroke='#111' stroke-width='3.5'/>"
            "<rect x='8' y='38' width='16' height='14' rx='4' fill='#fde68a' stroke='#111' stroke-width='3.5'/>"
            "<rect x='8' y='58' width='16' height='14' rx='4' fill='#fde68a' stroke='#111' stroke-width='3.5'/>"   # yellow rings
            "<path d='M56 66 L41 50 C35 43 40 32 48 32 C52 32 55 34 56 37 C57 34 60 32 64 32 C72 32 77 43 71 50 Z' fill='#fff' stroke='#111' stroke-width='4' stroke-linejoin='round'/></svg>")
CORE = ['config.js', 'constants.js', 'security.js', 'migrations.js', 'crypto.js', 'storage.js', 'sync.js', 'weather.js', 'helpers.js', 'vendor-vader.js', 'vendor-afinn.js', 'nlp.js', 'statistics.js', 'sample.js']
UI = ['components.js', 'hooks.js', 'app.js']


def read(p):
    with open(os.path.join(ROOT, p), encoding='utf-8') as f:
        return f.read()


def bundle(mods):
    return '"use strict";\n' + ''.join(f'\n// === {m} ===\n' + read('src/' + m) + '\n' for m in mods)


def check(js):
    with tempfile.NamedTemporaryFile('w', suffix='.js', delete=False) as f:
        f.write(js)
    r = subprocess.run(['node', '--check', f.name], capture_output=True, text=True)
    os.remove(f.name)
    if r.returncode:
        sys.exit('SYNTAX ERROR\n' + r.stderr)


def load_config():
    """config.json (optional, not secret): { "supabaseUrl": "https://xyz.supabase.co", "supabaseAnonKey": "...", "weatherZip": "98074" }"""
    import json
    path = os.path.join(ROOT, 'config.json')
    cfg = {'supabaseUrl': '', 'supabaseAnonKey': '', 'weatherZip': '98074'}
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            user = json.load(f)
        for k in cfg:
            if k in user:
                if not isinstance(user[k], str) or len(user[k]) > 400 or '<' in user[k] or '/*' in user[k]:
                    sys.exit(f'config.json: {k} must be a short plain string')
                cfg[k] = user[k]
        if cfg['supabaseUrl'] and not re.fullmatch(r'https://[a-z0-9-]+\.supabase\.co', cfg['supabaseUrl']):
            sys.exit('config.json: supabaseUrl must look like https://xyz.supabase.co')
    return cfg


def main():
    cfg = load_config()
    js = bundle(CORE + UI)
    js = re.sub(r'/\*__CONFIG__\*/.*?/\*__END_CONFIG__\*/', __import__('json').dumps(cfg), js, count=1, flags=re.S)
    js = re.sub(r'/\*__ICON__\*/.*?/\*__END_ICON__\*/', __import__('json').dumps('data:image/svg+xml,' + quote(ICON_SVG, safe="/:=,'")), js, count=1, flags=re.S)
    check(js)
    if '--check' in sys.argv:
        return print('Syntax OK')
    version = re.search(r"APP_VERSION = '([^']+)'", read('src/constants.js')).group(1)
    os.makedirs(os.path.join(ROOT, 'dist'), exist_ok=True)
    head = read('template_head.html')
    if cfg['supabaseUrl']:   # CSP only opens the one backend this build talks to
        head = head.replace('connect-src ', 'connect-src ' + cfg['supabaseUrl'] + ' ' + cfg['supabaseUrl'].replace('https://', 'wss://') + ' ', 1)
    body_js = '\n' + js.replace('</script', '<\\/script')
    # Hash-based CSP: only these exact inline scripts may run, so an injected <script> or onclick= is blocked (no 'unsafe-inline').
    import base64, hashlib
    inline = re.findall(r'<script>(.*?)</script>', head, flags=re.S) + [body_js]
    hashes = ' '.join("'sha256-" + base64.b64encode(hashlib.sha256(x.encode('utf-8')).digest()).decode() + "'" for x in inline)
    # script-src is pinned to the four exact CDN paths the page loads (plus SRI on each tag), not the whole CDN
    cdn = ' '.join('https://unpkg.com/' + p + '/' for p in ('react@18.3.1', 'react-dom@18.3.1', 'prop-types@15.8.1', 'recharts@2.12.7'))
    for p in cdn.split(): assert p in head, 'template_head.html no longer loads ' + p + '; update the CSP pin in build.py'
    marker = "script-src 'unsafe-inline' https://unpkg.com"
    assert head.count(marker) == 1, 'CSP script-src marker not found exactly once in template_head.html'
    head = head.replace(marker, 'script-src ' + hashes + ' ' + cdn, 1)
    assert "'unsafe-inline'" not in head.split('</head>')[0].split('script-src')[1].split(';')[0], 'script-src still allows unsafe-inline'
    head = re.sub(r'<link rel="icon" href="[^"]*">', '<link rel="icon" href="data:image/svg+xml,' + quote(ICON_SVG, safe="/:=,'") + '">', head, count=1)
    html = head + '<script>' + body_js + '</script>\n</body>\n</html>\n'
    out = os.path.join(ROOT, 'dist', f'behavior-log-{version}.html')
    for path in (out, os.path.join(ROOT, 'dist', 'index.html')):   # index.html = what GitHub Pages serves
        with open(path, 'w', encoding='utf-8') as f:
            f.write(html)
    icon = ICON_SVG
    manifest = {'name': 'Behavior Log', 'short_name': 'Behavior Log', 'start_url': './index.html', 'scope': './', 'display': 'standalone', 'background_color': '#f6f7f9', 'theme_color': '#2563eb',
                'icons': [{'src': 'icon.svg', 'sizes': 'any', 'type': 'image/svg+xml', 'purpose': 'any'}]}
    sw = ("// Behavior Log service worker: cache the app shell and its libraries so it opens offline once visited.\n"
          "const CACHE = 'behavior-log-" + version + "';\n"
          "const SHELL = ['./index.html', './manifest.webmanifest', './icon.svg', 'https://unpkg.com/react@18.3.1/umd/react.production.min.js', 'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js', 'https://unpkg.com/prop-types@15.8.1/prop-types.min.js', 'https://unpkg.com/recharts@2.12.7/umd/Recharts.js'];\n"
          "self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });\n"
          "self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });\n"
          "self.addEventListener('fetch', e => {\n"
          "  const u = new URL(e.request.url);\n"
          "  if (e.request.method !== 'GET' || !(u.origin === self.location.origin || u.hostname === 'unpkg.com')) return;   // API calls are never cached\n"
          "  const own = u.origin === self.location.origin;\n"
          "  const fromNet = () => fetch(e.request).then(res => { if (res.ok) caches.open(CACHE).then(c => c.put(e.request, res.clone())); return res; });\n"
          "  const fromCache = () => caches.match(e.request, { ignoreSearch: own });\n"
          "  e.respondWith(own ? fromNet().catch(() => fromCache()) : fromCache().then(r => r || fromNet()));   // own files: network first so a new version shows at once; libraries: cache first\n"
          "});\n")
    for name, content in (('icon.svg', icon), ('manifest.webmanifest', __import__('json').dumps(manifest)), ('sw.js', sw)):
        with open(os.path.join(ROOT, 'dist', name), 'w', encoding='utf-8') as f:
            f.write(content)
    with open(os.path.join(ROOT, 'dist', 'core.js'), 'w', encoding='utf-8') as f:
        f.write(bundle(CORE) + '\nif (typeof module !== "undefined") module.exports = { CONFIG, Weather, blockSummary, insightSentences, isProblem, weekHeat, SCHEMA_VERSION, migratePayload, Sync, LocalSync, Security, Crypto, Rules, Vader, Afinn, Scorer, scoreNote, spearman, spearmanP, bhAdjust, partial, noteList, opportunities, iepStatus, dailyRows, computeInsights, sampleData, defaultSettings, blankEntry, rollingMean };\n')
    print(f'Built {out} ({len(html.encode()) // 1024} KB)')


if __name__ == '__main__':
    main()
