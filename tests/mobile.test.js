const puppeteer = require('puppeteer-core'); const fs = require('fs');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js', 'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-'), protocolTimeout: 20000 });
  const p = await b.newPage(); await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.setRequestInterception(true);
  p.on('request', r => { const u = r.url(); if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); } if (!u.startsWith('file:')) return r.abort(); r.continue(); });
  await p.goto('file://' + process.argv[2]); await p.waitForSelector('.tabs button', { timeout: 15000 }); await sleep(1500);
  const over = () => p.evaluate(() => { const w = document.documentElement.clientWidth; const bad = [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > w + 2 && getComputedStyle(e).display !== 'none'); return { scrollW: document.documentElement.scrollWidth, w, n: bad.length, first: bad.slice(0, 4).map(e => e.tagName + '.' + String(e.className).split(' ').slice(0, 2).join('.') + ' r=' + Math.round(e.getBoundingClientRect().right)) }; });
  for (const t of ['School', 'Home', 'Goals', 'Insights', 'Charts', 'Settings', 'Research']) {
    await clickText(p, '.tabs button', t); await sleep(1500);
    if (t === 'Insights') { await p.evaluate(() => document.querySelector('tbody tr')?.click()); await sleep(400); }
    console.log(t, JSON.stringify(await over()));
    await p.screenshot({ path: '/tmp/shots/m-' + t + '.png', fullPage: true });
  }
  await clickText(p, '.tabs button', 'Goals'); await sleep(300); await clickText(p, 'button', 'One-page summary'); await sleep(800);
  console.log('preview', JSON.stringify(await over())); await p.screenshot({ path: '/tmp/shots/m-preview.png', fullPage: true });
  await b.close();
})().catch(e => { console.log('FAIL', e); process.exit(1); });
