const puppeteer = require('puppeteer-core'); const fs = require('fs');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js', 'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
const setDate = (p, ds) => p.evaluate(ds => { const i = document.querySelector('input[type=date]'); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, ds); i.dispatchEvent(new Event('input', { bubbles: true })); }, ds);
const wx = [];
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-'), protocolTimeout: 20000 });
  const p = await b.newPage(); await p.setViewport({ width: 900, height: 1100 });
  const errs = []; p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 100)); }); p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  await p.setRequestInterception(true);
  p.on('request', r => { const u = r.url(); const H = { 'Access-Control-Allow-Origin': '*' };
    if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: H, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); }
    if (u.includes('open-meteo.com')) { wx.push(u); const q = new URL(u).searchParams; const from = q.get('start_date'), to = q.get('end_date'); const time = []; for (let d = new Date(from); d <= new Date(to); d.setDate(d.getDate() + 1)) time.push(d.toISOString().slice(0, 10));
      return r.respond({ status: 200, headers: H, contentType: 'application/json', body: JSON.stringify({ daily: { time, temperature_2m_max: time.map((_, i) => 40 + i % 10), precipitation_sum: time.map((_, i) => i % 3 ? 0 : 0.25), weather_code: time.map((_, i) => [0, 2, 3, 61][i % 4]) } }) }); }
    if (!u.startsWith('file:')) return r.abort(); r.continue(); });
  p.on('dialog', d => d.accept());
  await p.goto('file://' + process.argv[2]); await sleep(1200); console.log('load errs', errs);
  await clickText(p, '.tabs button', 'Home'); await setDate(p, '2026-12-04'); await sleep(300);
  await clickText(p, 'button', 'Fill this day'); await sleep(2000);
  console.log('weather text:', await p.evaluate(() => [...document.querySelectorAll('.card')].find(c => c.innerText.startsWith('Weather')).innerText.replace(/\n/g,' | ').slice(0,80)), '| urls:', wx.map(u => u.split('?')[0]));
  await p.evaluate(() => { const d = JSON.parse(atob(JSON.parse(localStorage.getItem('behavior_log_v1')).data)); for (const e of Object.values(d.entries)) delete e.weather; localStorage.setItem('behavior_log_v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('behavior_log_v1')), data: btoa(JSON.stringify(d)) })); }); await p.reload(); await sleep(1200);
  await clickText(p, '.tabs button', 'Home'); await clickText(p, 'button', 'Fill all missing days'); await sleep(1500);
  console.log('fill all toast:', await p.$eval('.toast', e => e.innerText).catch(() => 'none'), '| requests:', wx.length, wx.slice(-2).map(u => u.replace(/.*\?/, '').match(/start_date=[^&]+&end_date=[^&]+/)[0]));
  await p.type('#h-dinner', ' extra'); await sleep(500);
  console.log('history:', await p.evaluate(() => (document.querySelector('details.card summary') || {}).innerText));
  console.log('print summary rows:', await p.$$eval('.print-only tbody tr', r => r.length), '| hidden on screen:', await p.$eval('.print-only', e => getComputedStyle(e).display));
  await p.emulateMediaType('print'); console.log('visible in print:', await p.$eval('.print-only', e => getComputedStyle(e).display), '| main cards hidden:', await p.$eval('main .card', e => getComputedStyle(e).display)); await p.emulateMediaType('screen');
  await clickText(p, '.tabs button', 'IEP goals'); await sleep(300); console.log('print button:', await p.evaluate(() => !![...document.querySelectorAll('button')].find(b => b.innerText === 'Print summary')));
  console.log('errs:', errs.filter(e => !/manifest|icon.svg|ERR_FILE_NOT_FOUND|Failed to load resource/.test(e)), '| ignored:', errs.filter(e => /manifest|icon.svg|ERR_FILE_NOT_FOUND|Failed to load resource/.test(e)).length);
  await b.close();
})().catch(e => { console.log('FAIL', e); process.exit(1); });
