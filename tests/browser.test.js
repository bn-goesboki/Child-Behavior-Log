const puppeteer = require('puppeteer-core'); const fs = require('fs');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js',
  'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const FILE = 'file://' + process.argv[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const setDate = (p, ds) => p.evaluate(ds => { const i = document.querySelector('input[type=date]'); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, ds); i.dispatchEvent(new Event('input', { bubbles: true })); }, ds);
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-') });
  const p = await b.newPage(); await p.setViewport({ width: 900, height: 1100 });
  const errs = []; p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); }); p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  await p.setRequestInterception(true);
  p.on('request', r => { const u = r.url(); if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); } if (u.startsWith('https://api.anthropic.com')) return r.respond({ status: 401, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '{}' }); r.continue(); });
  p.on('dialog', d => d.accept());
  await p.goto(FILE); await sleep(1200); console.log('load errs', errs);
  await p.screenshot({ path: '/tmp/shots/v2-1-log.png', fullPage: true });
  const tab = async name => { await clickText(p, '.tabs button', name); await sleep(600); };
  // typing scores live
  await p.click('#b-ufli', { clickCount: 3 }); await p.keyboard.press('Backspace'); await p.type('#b-ufli', 'Meltdown at clean-up, 4 prompts'); await sleep(1500);
  console.log('chips:', await p.$eval('#b-ufli', el => el.parentElement.querySelector('.codes').innerText.replace(/\n/g, ' | ')), '| status:', await p.$eval('.status', e => e.innerText));
  // review flow on the recess note
  const badge = await p.$('#b-recess ~ .codes button.badge'); console.log('review badge present:', !!badge);
  await badge.click(); await sleep(400); await p.screenshot({ path: '/tmp/shots/v2-2-review.png' });
  await p.evaluate(() => { const row = [...document.querySelectorAll('.modal tr')].find(r => r.innerText.includes('Emotional regulation')); [...row.querySelectorAll('.sevpick button')].find(x => x.innerText === 'Moderate').click(); });
  await clickText(p, '.modal button', 'Save decision'); await sleep(600);
  console.log('after review:', await p.$eval('#b-recess', el => el.parentElement.querySelector('.codes').innerText.replace(/\n/g, ' | ')));
  // activities (Home tab)
  await tab('Home'); await clickText(p, 'button.chip', '+ Swim'); await sleep(300);
  console.log('activities rows:', await p.$$eval('textarea[aria-label^="Note for"]', a => a.length));
  await tab('Goals'); await p.screenshot({ path: '/tmp/shots/v2-3-iep.png', fullPage: true });
  console.log('review count badge:', await p.$eval('.tabs .count', e => e.innerText).catch(() => 'none'));
  await tab('Insights'); await sleep(300); const rowsN = await p.$$eval('tr.click, tbody tr', r => r.length); console.log('insight rows:', rowsN);
  if (rowsN) { await p.click('tr.click'); await sleep(500); console.log('detail open:', await p.$$eval('tr.detail', r => r.length)); }
  await p.screenshot({ path: '/tmp/shots/v2-4-insights.png', fullPage: true });
  await tab('Charts'); await sleep(500); await p.screenshot({ path: '/tmp/shots/v2-5-charts.png', fullPage: true });
  await tab('Home'); await setDate(p, '2026-12-05'); await sleep(400); await p.screenshot({ path: '/tmp/shots/v2-6-weekend.png', fullPage: true });
  console.log('weekend plan button:', await p.evaluate(() => !![...document.querySelectorAll('button')].find(b => b.innerText.startsWith('Add Saturday plan'))));
  await clickText(p, 'button', 'Add Saturday plan'); await sleep(300); console.log('acts after plan:', await p.$$eval('textarea[aria-label^="Note for"]', a => a.length));
  await tab('Settings'); await p.screenshot({ path: '/tmp/shots/v2-7-settings.png', fullPage: true });
  console.log('test key disabled:', await p.evaluate(() => { const x = [...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Test ')); return x ? x.disabled : 'no online engine selected (ok)'; })); await clickText(p, 'button', 'Re-score all notes now'); await sleep(500); console.log('rescore toast:', await p.$eval('.toast', e => e.innerText).catch(() => 'none'));
  // password
  await clickText(p, 'button', 'Set data password'); await sleep(300); const pw = await p.$$('.modal input[type=password]'); await pw[0].type('correct horse'); await pw[1].type('correct horse'); await p.click('.modal button[type=submit]'); await sleep(2500);
  const t0 = Date.now(); await p.type('.card input[type=text], .card input:not([type])', 'X'); await sleep(2500); const saved = await p.$eval('.status', e => e.innerText); console.log('second save (cached key):', saved);
  const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('behavior_log_v1')));
  console.log('encrypted:', stored.encrypted, 'leak?', JSON.stringify(stored).includes('Meltdown'));
  await p.reload(); await sleep(1000); console.log('locked:', await p.$eval('.modal h2', e => e.innerText));
  await p.type('.modal input', 'wrongpass'); await p.click('.modal button[type=submit]'); await sleep(2500); console.log('wrong:', await p.$eval('.modal', e => e.innerText.includes('Wrong password')));
  const inp = await p.$('.modal input'); await inp.click({ clickCount: 3 }); await p.keyboard.press('Backspace'); await inp.type('correct horse'); await p.click('.modal button[type=submit]'); await sleep(2500);
  await setDate(p, '2026-12-04'); await sleep(300);
  console.log('unlocked; note kept:', await p.evaluate(() => document.querySelector('#b-ufli') && document.querySelector('#b-ufli').value), '| review kept:', await p.$eval('#b-recess', el => el.parentElement.querySelector('.codes').innerText.includes('Confirmed')));
  await tab('Research'); await p.screenshot({ path: '/tmp/shots/v2-8-research.png', fullPage: true });
  console.log('ERRORS:', errs.filter(e => !/DevTools|favicon|401/.test(e)));
  await b.close();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
