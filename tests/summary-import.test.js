const puppeteer = require('puppeteer-core'); const fs = require('fs');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js', 'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const expect = (name, cond) => { if (!cond) throw new Error('EXPECT failed: ' + name); console.log('  ok:', name); };
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-'), protocolTimeout: 20000 });
  const p = await b.newPage(); await p.setViewport({ width: 1000, height: 1200 }); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.setRequestInterception(true);
  p.on('request', r => { const u = r.url(); if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); } if (!u.startsWith('file:')) return r.abort(); r.continue(); });
  p.on('dialog', d => d.accept());
  await p.goto('file://' + process.argv[2]); await sleep(1200);
  await clickText(p, '.tabs button', 'Goals'); await sleep(300); await clickText(p, 'button', 'One-page summary'); await sleep(600);
  await p.screenshot({ path: '/tmp/shots/v6-summary.png', fullPage: true });
  console.log('preview text:', await p.$eval('.print-only', e => e.innerText.replace(/\n/g, ' | ').slice(0, 900)));
  console.log('tables:', await p.$$eval('.print-only table', t => t.length), 'bars:', await p.$$eval('.ps-bar', t => t.length), 'other views hidden:', !(await p.$('.statusbar')));
  await p.pdf({ path: '/tmp/shots/v6-summary.pdf', format: 'Letter', printBackground: true }); const pdfBytes = fs.statSync('/tmp/shots/v6-summary.pdf').size; console.log('pdf bytes', pdfBytes);
  await clickText(p, 'button', 'Close preview'); await sleep(300); console.log('closed → IEP visible:', await p.evaluate(() => document.body.innerText.includes('Notes to review')));
  // merge import: export current, erase, add one day, import with merge
  await clickText(p, '.tabs button', 'Settings'); await sleep(300);
  const data = await p.evaluate(async () => { const d = JSON.parse(localStorage.getItem('behavior_log_v1') || 'null'); return d; });
  const file = data || await p.evaluate(async () => Storage.pack({ entries: sampleData().entries, settings: sampleData().settings }, null, false));
  fs.writeFileSync('/tmp/pt/sample-export.json', JSON.stringify(file));
  await clickText(p, 'button', 'Erase all data'); await sleep(500); await clickText(p, '.tabs button', 'School'); await p.evaluate(() => { const i = document.querySelector('input[type=date]'); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, '2026-12-08'); i.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(200); await p.type('#b-ufli', 'My own note'); await sleep(1200);
  // Bob's bug (v0.7.4): after Erase, any Settings edit (here: the student name) got a newer edit time than the file, so the import did not restore the name
  await clickText(p, '.tabs button', 'Settings'); await sleep(300); await p.evaluate(() => { const i = [...document.querySelectorAll('label.field')].filter(l => l.innerText.startsWith('Name shown in the header')).map(l => l.querySelector('input'))[0]; if (!i) throw new Error('no student name input'); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, 'Typed after erase'); i.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(500);
  const input = await p.$('input[type=file]'); await input.uploadFile('/tmp/pt/sample-export.json'); await sleep(800);
  console.log('import dialog:', await p.$eval('.modal', e => e.innerText.split('\n')[0]).catch(() => 'none'));
  await clickText(p, '.modal button', 'Merge (keep what is here, add the file)'); await sleep(800); console.log('toast:', await p.$eval('.toast', e => e.innerText).catch(() => 'none'));
  await clickText(p, '.tabs button', 'School'); await sleep(300); console.log('own note kept after merge:', await p.$eval('#b-ufli', e => e.value));
  expect('own note kept after merge', (await p.$eval('#b-ufli', e => e.value)).length > 0);
  const fileName = JSON.parse(Buffer.from(file.data, 'base64').toString()).settings.childName;
  await clickText(p, '.tabs button', 'Settings'); await sleep(300);
  const nameNow = await p.evaluate(() => { const i = [...document.querySelectorAll('label.field')].filter(l => l.innerText.startsWith('Name shown in the header')).map(l => l.querySelector('input'))[0]; return i && i.value; });
  expect('import restores the student name from the file (' + fileName + ')', nameNow === fileName);
  console.log('favicon:', await p.$eval('link[rel=icon]', l => l.href.slice(0, 40)), '| errs', errs);
  await b.close();
})().catch(e => { console.log('FAIL', e); process.exit(1); });
