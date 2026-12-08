const puppeteer = require('puppeteer-core'); const fs = require('fs');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js',
  'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const FILE = 'file://' + process.argv[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
const GEM = JSON.stringify({ outputs: [{ content: [{ type: 'text', text: JSON.stringify({ score: -0.8, conf: 0.9, goals: { regulation: { severity: 2, prompts: 3 } } }) }] }], usage: { input_tokens: 300, output_tokens: 40 } });
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-') });
  const p = await b.newPage(); await p.setViewport({ width: 900, height: 1100 });
  const errs = [], gem = []; p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); }); p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  await p.setRequestInterception(true);
  p.on('request', r => { const u = r.url(); const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: H, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); }
    if (u.startsWith('https://api.anthropic.com')) return r.respond({ status: 401, headers: H, contentType: 'application/json', body: '{}' });
    if (u.startsWith('https://generativelanguage.googleapis.com')) { gem.push(r.method() + ' ' + u.slice(45) + ' ' + JSON.stringify(r.headers()['x-goog-api-key'] || null)); return r.respond({ status: 200, headers: H, contentType: 'application/json', body: GEM }); }
    r.continue(); });
  p.on('dialog', d => d.accept());
  await p.goto(FILE); await sleep(1200); console.log('load errs', errs);
  const tabs = await p.$$eval('.tabs button', bs => bs.map(b => b.textContent.trim())); console.log('tabs:', tabs.join(' / '));
  const tab = async name => { await clickText(p, '.tabs button', name); await sleep(600); };
  await p.screenshot({ path: '/tmp/shots/v3-1-school.png', fullPage: true });
  console.log('school cards:', await p.$$eval('main .card h2, main .card h3, main section.card > div:first-child strong', x => x.map(e => e.innerText).join(' | ')).catch(()=>'?'));
  // Bad in a school block -> needs review + Negative tag
  await p.click('#b-ufli', { clickCount: 3 }); await p.keyboard.press('Backspace'); await p.type('#b-ufli', 'bad'); await sleep(1200);
  console.log('school "bad" chips:', await p.$eval('#b-ufli', el => el.parentElement.querySelector('.codes').innerText.replace(/\n/g, ' | ')));
  await p.click('#b-ufli', { clickCount: 3 }); await p.keyboard.press('Backspace'); await p.type('#b-ufli', 'great day'); await sleep(1200);
  console.log('school "great day" chips:', await p.$eval('#b-ufli', el => el.parentElement.querySelector('.codes').innerText.replace(/\n/g, ' | ')));
  await tab('Home'); await p.screenshot({ path: '/tmp/shots/v3-2-home.png', fullPage: true });
  console.log('home blocks:', await p.$$eval('textarea[id^=h-]', t => t.length), 'dinner chips:', await p.$eval('#h-dinner', el => el.parentElement.querySelector('.codes').innerText.replace(/\n/g, ' | ')));
  await p.type('#h-bath', 'Cried getting out of the bath, 3 prompts'); await sleep(1200);
  console.log('bath chips:', await p.$eval('#h-bath', el => el.parentElement.querySelector('.codes').innerText.replace(/\n/g, ' | ')));
  console.log('school textareas visible on home tab:', await p.$$eval('textarea[id^=b-]', t => t.length));
  await tab('IEP goals'); await p.screenshot({ path: '/tmp/shots/v3-3-iep.png', fullPage: true });
  console.log('review card title:', await p.evaluate(() => [...document.querySelectorAll('.card')].map(c => c.innerText.split('\n')[0]).find(t => t.startsWith('Notes to review'))));
  await tab('Charts'); await sleep(600); console.log('chart paths:', await p.$$eval('svg path.recharts-curve', x => x.length));
  await tab('Settings'); await p.screenshot({ path: '/tmp/shots/v3-4-settings.png', fullPage: true });
  console.log('radios:', await p.$$eval('input[type=radio][name=online]', r => r.map(x => x.checked)), 'checkboxes:', await p.$$eval('.card input[type=checkbox]', c => c.length));
  console.log('header badge:', await p.$eval('header .badge', e => e.innerText));
  // select Gemini, enter key, test
  await p.evaluate(() => [...document.querySelectorAll('input[type=radio][name=online]')][2].click()); await sleep(300);
  console.log('radios after:', await p.$$eval('input[type=radio][name=online]', r => r.map(x => x.checked)));
  await p.type('input[placeholder^="Gemini"]', 'AIza-test'); await sleep(300);
  console.log('header badge:', await p.$eval('header .badge', e => e.innerText), 'models:', await p.$$eval('select[aria-label=Model] option', o => o.map(x => x.innerText)));
  await clickText(p, 'button', 'Test Gemini key'); await sleep(1500);
  console.log('toast:', await p.$eval('.toast', e => e.innerText).catch(() => 'none'), '| gemini calls:', gem.length, gem[0]);
  await sleep(4000); console.log('background gemini calls:', gem.length);
  // the background result must be in storage and reconciled
  const st = await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('behavior_log_v1')); const es = d.entries || (d.data && d.data.entries); if (!es) return 'enc?'; const ai = Object.values(es).flatMap(e => Object.values(e.ai || {})); return { aiN: ai.length, sample: ai[0], online: (d.settings || d.data.settings).onlineEngine, keyInStorage: JSON.stringify(d).includes('AIza-test') }; });
  console.log('storage:', JSON.stringify(st));
  // switch to Claude: radio exclusive, Gemini key kept but not used
  await p.evaluate(() => [...document.querySelectorAll('input[type=radio][name=online]')][1].click()); await sleep(300);
  console.log('radios claude:', await p.$$eval('input[type=radio][name=online]', r => r.map(x => x.checked)), 'badge:', await p.$eval('header .badge', e => e.innerText));
  // export must not contain keys
  await p.evaluate(() => [...document.querySelectorAll('input[type=radio][name=online]')][2].click()); await sleep(300);
  const exp = await p.evaluate(() => Storage.exportFile ? 'has' : 'no');
  const ex = await p.evaluate(async () => { const d = JSON.parse(localStorage.getItem('behavior_log_v1')); const s = d.settings || d.data.settings; const packed = Storage.pack ? JSON.stringify(Storage.pack(d.entries || d.data.entries, s)) : ''; return packed.includes('AIza') || packed.includes('apiKey"') ; }).catch(e => 'err ' + e.message);
  console.log('export leaks key:', ex, exp);
  console.log('errs:', errs.filter(e => !e.includes('401') && !e.includes('Failed to load resource')));
  await b.close();
})();
