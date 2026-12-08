const puppeteer = require('puppeteer-core'); const fs = require('fs');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js', 'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
const setVal = (p, sel, v) => p.evaluate((sel, v) => { const i = document.querySelector(sel); const s = Object.getOwnPropertyDescriptor(i.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set; s.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); }, sel, v);
const XSS = ['<img src=x onerror="window.__xss=1">', '<script>window.__xss=1</script>', '"><svg onload=window.__xss=1>', 'javascript:window.__xss=1', '<a href="javascript:window.__xss=1">x</a>', '{{constructor.constructor("window.__xss=1")()}}', '<iframe srcdoc="<script>parent.__xss=1</script>">', '<style>body{display:none}</style>', '<math><mtext><table><mglyph><style><img src=x onerror=window.__xss=1>'];
const out = [];
const log = (k, v) => { out.push([k, v]); console.log(k + ':', typeof v === 'string' ? v : JSON.stringify(v)); };
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-'), protocolTimeout: 20000 });
  const p = await b.newPage(); await p.setViewport({ width: 900, height: 1100 });
  const errs = [], csp = []; p.on('console', m => { const t = m.text(); if (/Content Security Policy/.test(t)) csp.push(t.slice(0, 120)); else if (m.type() === 'error') errs.push(t); }); p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const reqs = [];
  await p.setRequestInterception(true);
  p.on('request', r => { const u = r.url(); reqs.push(u.slice(0, 80)); if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); } if (!u.startsWith('file:')) return r.abort(); r.continue(); });
  p.on('dialog', d => d.accept());
  await p.goto('file://' + process.argv[2]); await sleep(1200);
  // 1. stored XSS through every text input
  for (const x of XSS) { await setVal(p, '#b-ufli', x); await sleep(150); }
  await clickText(p, '.tabs button', 'Home'); await sleep(300);
  for (const x of XSS) { await setVal(p, '#h-dinner', x); await setVal(p, '#home', x); await sleep(100); }
  await clickText(p, '.tabs button', 'Settings'); await sleep(300);
  await p.evaluate(X => { const set = (i, v) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); };
    const cards = [...document.querySelectorAll('.card')]; for (const c of cards) { const i = c.querySelector('tbody input, input[type=text], input:not([type])'); if (i && !c.innerText.startsWith('Shared')) set(i, X[0]); } }, XSS);
  await sleep(500);
  for (const t of ['School', 'Home', 'IEP goals', 'Insights', 'Charts', 'Settings', 'Research']) { await clickText(p, '.tabs button', t); await sleep(400); }
  log('xss executed after typing in notes/labels', await p.evaluate(() => window.__xss === 1));
  log('raw tag rendered as HTML anywhere', await p.evaluate(() => !!document.querySelector('main img[src="x"], main svg[onload], main iframe, main style')));
  log('control chars stripped from note', await p.evaluate(() => { const d = JSON.parse(atob(JSON.parse(localStorage.getItem('behavior_log_v1')).data)); return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(JSON.stringify(d)); }));
  // 2. hostile import file: scripts, proto pollution, giant, wrong schema, bad types, key injection
  const mk = obj => ({ app: 'Behavior Log', version: '0.3.0', encrypted: false, data: Buffer.from(JSON.stringify(obj)).toString('base64') });
  const hostile = mk({ entries: { '2026-12-01': { blocks: { ufli: XSS[0], '__proto__': { polluted: 1 } }, vars: { '__proto__': { polluted: 1 }, sleep: 'NaN' }, activities: [{ name: XSS[2], when: 'x', minutes: -5, note: XSS[1] }], reviews: { 'b:ufli': { at: 'x', regulation: { severity: 9, prompts: -1 } } } }, '2026-13-45': { blocks: {} }, '__proto__': { polluted: 1 } },
    settings: { apiKey: 'sk-injected', geminiKey: 'g-injected', onlineEngine: 'gemini', childName: XSS[0], blocks: [{ id: '../../x', label: XSS[0], kind: 'lesson' }, { id: 'ok_block', label: 'x'.repeat(5000), kind: 'nope' }], variables: [{ id: 'v1', type: 'choice', options: new Array(500).fill(XSS[0]) }], '__proto__': { polluted: 1 }, weekendPlans: { 9: [{ name: XSS[0] }] } } });
  const importFile = async (name, obj) => { await clickText(p, '.tabs button', 'Settings'); await sleep(200); const input = await p.$('input[type=file]'); await input.uploadFile(Object.assign(require('path').join('/tmp/pt', name), { toString() { return this; } }) && (fs.writeFileSync('/tmp/pt/' + name, typeof obj === 'string' ? obj : JSON.stringify(obj)), '/tmp/pt/' + name)); await sleep(1200); return p.$eval('.toast', e => e.innerText).catch(() => 'no toast'); };
  log('hostile import toast', await importFile('hostile.json', hostile));
  log('proto polluted', await p.evaluate(() => ({}).polluted !== undefined));
  log('injected keys accepted', await p.evaluate(() => { const d = JSON.parse(atob(JSON.parse(localStorage.getItem('behavior_log_v1')).data)); return { apiKey: d.settings.apiKey, geminiKey: d.settings.geminiKey, online: d.settings.onlineEngine, badDate: '2026-13-45' in d.entries, badBlockId: d.settings.blocks.some(b => b.id.includes('/')), severity: d.entries['2026-12-01'].reviews['b:ufli'] && d.entries['2026-12-01'].reviews['b:ufli'].regulation, labelLen: Math.max(...d.settings.blocks.map(b => b.label.length)), optCount: d.settings.variables.find(v => v.id === 'v1') ? d.settings.variables.find(v => v.id === 'v1').options.length : 'dropped' }; }));
  await clickText(p, '.tabs button', 'School'); await sleep(300);
  log('xss after import', await p.evaluate(() => window.__xss === 1));
  log('not-json import', await importFile('bad.json', '{not json'));
  log('wrong app import', await importFile('other.json', { foo: 1 }));
  log('future schema import', await importFile('future.json', { ...mk({ entries: {}, settings: {} }), schema: 99 }));
  log('11 MB import', await importFile('big.json', '{"a":"' + 'x'.repeat(11 * 1024 * 1024) + '"}'));
  log('deep nesting import', await importFile('deep.json', { app: 'Behavior Log', encrypted: false, data: Buffer.from('{"entries":' + '['.repeat(100000) + ']'.repeat(100000) + ',"settings":{}}').toString('base64') }));
  // 3. tampered localStorage → graceful
  await p.evaluate(() => localStorage.setItem('behavior_log_v1', '{"app":"Behavior Log","encrypted":true,"salt":"AAAA","iv":"BBBB","data":"CCCC"}')); await p.reload(); await sleep(1500);
  log('tampered encrypted storage', await p.evaluate(() => document.body.innerText.slice(0, 120).replace(/\n/g, ' ')));
  await p.evaluate(() => localStorage.setItem('behavior_log_v1', 'garbage')); await p.reload(); await sleep(1500);
  log('garbage storage', await p.evaluate(() => (document.querySelector('.toast') || {}).innerText || document.body.innerText.slice(0, 80)));
  await p.evaluate(() => localStorage.setItem('behavior_log_v1', JSON.stringify({ app: 'Behavior Log', encrypted: false, data: btoa(JSON.stringify({ entries: { '2026-12-01': { blocks: { ufli: 'x' }, _u: 'javascript:alert(1)', ai: { 'b:ufli': { score: 'evil', goals: { regulation: { severity: 'x' } } } } } }, settings: { blocks: 'not an array', homeBlocks: null, engines: 'x', variables: [{ id: 'sleep', type: 'number', min: 'a', max: NaN }] } })) }))); await p.reload(); await sleep(1500);
  log('type-confused storage loads', await p.evaluate(() => !!document.querySelector('#b-ufli') || document.body.innerText.slice(0, 80)));
  // 4. exports never carry keys; CSP blocks outbound
  await clickText(p, '.tabs button', 'Settings'); await sleep(300);
  await p.evaluate(() => [...document.querySelectorAll('input[type=radio][name=online]')][1].click()); await sleep(200); await setVal(p, 'input[placeholder^="Claude"]', 'sk-ant-secret'); await sleep(1200);
  const exp = await p.evaluate(async () => { const d = JSON.parse(localStorage.getItem('behavior_log_v1')); const s = JSON.parse(atob(d.data)).settings; const out = await Storage.pack({ entries: {}, settings: (({ apiKey, geminiKey, ...r }) => r)(s) }, null, true); return JSON.stringify(out); });
  log('export contains secret', exp.includes('sk-ant'));
  log('fetch to random host allowed by CSP', await p.evaluate(() => fetch('https://evil.example/x').then(() => true).catch(e => e.message.slice(0, 60))));
  log('inline event handler allowed', await p.evaluate(() => { const d = document.createElement('div'); d.setAttribute('onclick', 'window.__inl=1'); document.body.appendChild(d); d.click(); return window.__inl === 1; }));
  log('eval allowed', await p.evaluate(() => { try { eval('1'); return true; } catch { return false; } }));
  log('csp violations seen', csp.length);
  log('non-unpkg/file requests', reqs.filter(u => !u.startsWith('file:') && !u.startsWith('https://unpkg.com')));
  log('errors', errs.filter(e => !/evil.example|Failed to fetch|Refused to/.test(e)));
  await b.close();
})().catch(e => { console.log('FAIL', e); process.exit(1); });
