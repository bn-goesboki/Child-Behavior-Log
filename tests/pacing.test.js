const puppeteer = require('puppeteer-core'); const fs = require('fs');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js', 'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
const setDate = (p, ds) => p.evaluate(ds => { const i = document.querySelector('input[type=date]'); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, ds); i.dispatchEvent(new Event('input', { bubbles: true })); }, ds);
let calls = 0; const times = [], sizes = [];
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-'), protocolTimeout: 20000 });
  const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.setRequestInterception(true);
  p.on('request', r => { const u = r.url(); const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: H, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); }
    if (u.includes('googleapis')) { if (r.method() === 'OPTIONS') return r.respond({ status: 204, headers: H }); calls++; times.push(Date.now());
      if (calls === 2) return r.respond({ status: 429, headers: H, contentType: 'application/json', body: JSON.stringify({ error: { code: 429, message: 'Resource exhausted. Please retry in 3.2s.' } }) });
      const body = JSON.parse(r.postData() || '{}'); const n = (String(body.input || '').match(/\nText: /g) || []).length; sizes.push(n); return r.respond({ status: 200, headers: H, contentType: 'application/json', body: JSON.stringify({ output_text: JSON.stringify({ results: Array.from({ length: n }, (_, i) => ({ i, score: -0.6, conf: 0.8, goals: { regulation: { severity: 2, prompts: 3 } } })) }) }) }); }
    if (!u.startsWith('file:')) return r.abort(); r.continue(); });
  p.on('dialog', d => d.accept());
  await p.goto('file://' + process.argv[2]); await sleep(1200);
  const bar = () => p.$eval('.statusbar', e => e.innerText.replace(/\n/g, ' | ')).catch(() => 'no bar');
  // sample data: key verified but no calls should happen
  await clickText(p, '.tabs button', 'Settings'); await sleep(300);
  await p.evaluate(() => [...document.querySelectorAll('input[type=radio][name=online]')][2].click()); await sleep(200); await p.type('input[placeholder^="Gemini"]', 'AIza-good'); await sleep(300);
  await clickText(p, 'button', 'Test Gemini key'); await sleep(1500); console.log('after test, calls:', calls, '(1 expected: sample data is not scored)');
  await clickText(p, '.tabs button', 'School'); await sleep(2000); console.log('bar on sample:', await bar(), '| calls:', calls);
  // own data: three notes → paced calls with a 429 in the middle
  await clickText(p, '.tabs button', 'Settings'); await clickText(p, 'button', 'Erase all data'); await sleep(600);
  await p.evaluate(() => [...document.querySelectorAll('input[type=radio][name=online]')][2].click()); await sleep(200); await p.type('input[placeholder^="Gemini"]', 'AIza-good'); await sleep(200); await clickText(p, 'button', 'Test Gemini key'); await sleep(1200);
  await clickText(p, '.tabs button', 'School'); await setDate(p, '2026-12-08'); await sleep(300);
  await p.type('#b-ufli', 'Meltdown, 3 prompts'); await p.type('#b-recess', 'Pushed a friend'); await p.type('#b-lunch', 'Fine'); await sleep(500);
  const seen = new Set(); for (let i = 0; i < 24; i++) { await sleep(1000); const t = await bar(); const key = t.split(' | ').slice(0, 2).join(' | '); if (!seen.has(key)) { seen.add(key); console.log('t+' + (i + 1) + 's:', key); } }
  console.log('batch sizes:', sizes.join(','), '| calls total:', calls, '| gaps (s):', times.slice(1).map((t, i) => ((t - times[i]) / 1000).toFixed(1)).join(', '));
  console.log('chips:', await p.$eval('#b-ufli', el => el.parentElement.querySelector('.codes').innerText.replace(/\n/g, ' | ')));
  console.log('errs', errs);
  await b.close();
})().catch(e => { console.log('FAIL', e); process.exit(1); });
