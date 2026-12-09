const puppeteer = require('puppeteer-core'); const fs = require('fs');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js', 'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-'), protocolTimeout: 20000 });
  for (const [scheme, w] of [['dark', 1100], ['light', 1100], ['dark', 390]]) {
    const p = await b.newPage(); await p.setViewport({ width: w, height: 900 }); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
    await p.setRequestInterception(true);
    p.on('request', r => { const u = r.url(); if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); } if (!u.startsWith('file:')) return r.abort(); r.continue(); });
    await p.goto('file://' + process.argv[2]); await p.waitForSelector('.tabs button', { timeout: 15000 }); await sleep(1500);
    await clickText(p, '.tabs button', 'Charts'); await sleep(1500);
    await clickText(p, '.chip', '● Sleep'); await clickText(p, '.chip', '● Screen'); await sleep(600);
    const box = await p.$eval('.card svg', e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    await p.evaluate(() => window.dispatchEvent(new Event('resize'))); await sleep(1200); await p.mouse.move(box.x + box.w * 0.6, box.y + box.h * 0.5); await sleep(500); console.log('paths', await p.$$eval('.card svg path.recharts-line-curve', ps => ps.map(x => (x.getAttribute('d')||'').length)));
    await p.screenshot({ path: `/tmp/shots/ch-${scheme}-${w}.png`, clip: { x: 0, y: 150, width: w, height: 480 } });
    console.log(scheme, w, 'errs', errs, 'tooltip:', await p.$eval('.qt', e => e.innerText.replace(/\n/g, ' | ')).catch(() => 'none'));
    await p.close();
  }
  await b.close();
})().catch(e => { console.log('FAIL', e); process.exit(1); });
