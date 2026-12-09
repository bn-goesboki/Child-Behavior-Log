// Two isolated browser contexts ("two computers") sync through an in-memory mock of Supabase's auth + REST endpoints.
const puppeteer = require('puppeteer-core'); const fs = require('fs'); const crypto = require('crypto');
const M = '/tmp/pt/node_modules/';
const MAP = { 'react@18.3.1/umd/react.production.min.js': M+'react/umd/react.production.min.js', 'react-dom@18.3.1/umd/react-dom.production.min.js': M+'react-dom/umd/react-dom.production.min.js', 'prop-types@15.8.1/prop-types.min.js': M+'prop-types/prop-types.min.js', 'recharts@2.12.7/umd/Recharts.js': M+'recharts/umd/Recharts.js' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const expect = (name, cond) => { if (!cond) throw new Error('EXPECT failed: ' + name); console.log('  ok:', name); };
const clickText = (p, sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find(x => x.textContent.trim().startsWith(text)); if (!b) throw new Error('no ' + text); b.click(); }, sel, text);
const setDate = (p, ds) => p.evaluate(ds => { const i = document.querySelector('input[type=date]'); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, ds); i.dispatchEvent(new Event('input', { bubbles: true })); }, ds);
const setVal = (p, sel, v) => p.evaluate((sel, v) => { const i = document.querySelector(sel); const s = Object.getOwnPropertyDescriptor(i.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set; s.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); }, sel, v);

// ── mock backend
const DB = { users: {}, tokens: {}, vaults: {}, members: [], days: {}, settings: {}, log: [] };
const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const json = (r, status, body) => r.respond({ status, headers: H, contentType: 'application/json', body: JSON.stringify(body) });
const uid = () => crypto.randomUUID();
function session(u) { const t = uid(), rt = uid(); DB.tokens[t] = u.id; DB.tokens['r:' + rt] = u.id; return { access_token: t, refresh_token: rt, expires_in: 3600, token_type: 'bearer', user: { id: u.id, email: u.email } }; }
function auth(r) { const a = r.headers()['authorization'] || ''; return DB.tokens[a.replace('Bearer ', '')] || null; }
function mock(r) {
  const u = new URL(r.url()); const path = u.pathname; const body = r.postData() ? JSON.parse(r.postData()) : null;
  DB.log.push(r.method() + ' ' + path + u.search + (body ? ' ' + JSON.stringify(body).slice(0, 120) : ''));
  if (r.method() === 'OPTIONS') return r.respond({ status: 204, headers: H });
  if (r.headers()['apikey'] !== 'anon-test-key') return json(r, 401, { message: 'No API key found in request' });
  if (path === '/auth/v1/signup') { if (DB.users[body.email]) return json(r, 422, { msg: 'User already registered' }); const usr = { id: uid(), email: body.email, pw: body.password }; DB.users[body.email] = usr; return json(r, 200, session(usr)); }
  if (path === '/auth/v1/token') {
    if (u.searchParams.get('grant_type') === 'password') { const usr = DB.users[body.email]; if (!usr || usr.pw !== body.password) return json(r, 400, { error_description: 'Invalid login credentials' }); return json(r, 200, session(usr)); }
    const id = DB.tokens['r:' + body.refresh_token]; if (!id) return json(r, 400, { error_description: 'Invalid Refresh Token' }); delete DB.tokens['r:' + body.refresh_token]; const usr = Object.values(DB.users).find(x => x.id === id); return json(r, 200, session(usr));
  }
  if (path === '/auth/v1/logout') return r.respond({ status: 204, headers: H });
  const me = auth(r); if (!me) return json(r, 401, { message: 'JWT missing' });
  const isMember = v => DB.members.some(m => m.vault_id === v && m.user_id === me);
  if (path === '/auth/v1/user' && r.method() === 'GET') { const usr = Object.values(DB.users).find(x => x.id === me); return json(r, 200, { id: usr.id, email: usr.email }); }
  if (path === '/auth/v1/user' && r.method() === 'PUT') { const usr = Object.values(DB.users).find(x => x.id === me); usr.pw = body.password; return json(r, 200, { id: usr.id, email: usr.email }); }
  if (path === '/rest/v1/rpc/vault_members') return json(r, 200, isMember(body.p_vault) ? DB.members.filter(m => m.vault_id === body.p_vault).map(m => ({ email: Object.values(DB.users).find(u => u.id === m.user_id).email, role: m.role, joined_at: new Date().toISOString() })) : []);
  if (path === '/rest/v1/rpc/wipe_vault') { const own = DB.members.some(m => m.vault_id === body.p_vault && m.user_id === me && m.role === 'owner'); if (!own) return json(r, 400, { message: 'only the owner of this shared log can delete it' }); let n = 0; for (const k of Object.keys(DB.days)) if (DB.days[k].vault_id === body.p_vault) { delete DB.days[k]; n++; } for (const k of Object.keys(DB.settings)) if (DB.settings[k].vault_id === body.p_vault) delete DB.settings[k]; return json(r, 200, n); }
  if (path === '/rest/v1/rpc/my_vaults') return json(r, 200, DB.members.filter(m => m.user_id === me).map(m => { const v = DB.vaults[m.vault_id]; return { id: v.id, name: v.name, salt: v.salt, check_blob: v.check_blob, join_code: m.role === 'owner' ? v.join_code : null, role: m.role }; }));
  if (path === '/rest/v1/rpc/set_vault_check') { const own = DB.members.some(m => m.vault_id === body.p_vault && m.user_id === me && m.role === 'owner'); if (!own) return json(r, 400, { message: 'only the owner of this shared log can change its data password check' }); DB.vaults[body.p_vault].check_blob = body.p_check; return json(r, 200, null); }
  if (path === '/rest/v1/rpc/create_vault') { const v = { id: uid(), name: body.p_name, salt: body.p_salt, check_blob: body.p_check, join_code: crypto.randomBytes(6).toString('hex'), created_by: me }; DB.vaults[v.id] = v; DB.members.push({ vault_id: v.id, user_id: me, role: 'owner' }); return json(r, 200, [{ id: v.id, join_code: v.join_code }]); }
  if (path === '/rest/v1/rpc/join_vault') { const v = Object.values(DB.vaults).find(x => x.join_code === body.p_code); if (!v) return json(r, 400, { message: 'no shared log has that code' }); if (!isMember(v.id)) DB.members.push({ vault_id: v.id, user_id: me, role: 'editor' }); return json(r, 200, v.id); }
  const vq = (u.searchParams.get('vault_id') || '').replace('eq.', '');
  if (path === '/rest/v1/days' || path === '/rest/v1/vault_settings') {
    const store = path.endsWith('days') ? DB.days : DB.settings;
    if (r.method() === 'GET') {
      if (!isMember(vq)) return json(r, 200, []);   // RLS: invisible, not an error
      const gt = (u.searchParams.get('server_at') || '').replace('gt.', '');
      if (u.searchParams.get('updated_at')) return json(r, 400, { message: 'mock: cursor must use server_at' });
      let rows = Object.values(store).filter(x => x.vault_id === vq && (!gt || Date.parse(x.server_at) > Date.parse(decodeURIComponent(gt))));
      rows.sort((a, b) => Date.parse(a.server_at) - Date.parse(b.server_at));
      return json(r, 200, rows.map(x => ({ ...x, updated_at: new Date(x.updated_at).toISOString().replace('Z', '+00:00'), server_at: new Date(x.server_at).toISOString().replace('Z', '+00:00') })));
    }
    // stamp_row trigger (schema-v4): server_at = now, updated_at clamped to now+5min
    for (const row of body) { if (!isMember(row.vault_id) || row.updated_by !== me) return json(r, 401, { message: 'new row violates row-level security policy' }); const now = Date.now(); const ua = Date.parse(row.updated_at); store[row.vault_id + '|' + (row.ds || 's')] = { ...row, updated_at: new Date(!Number.isFinite(ua) || ua > now + 300000 ? now : ua).toISOString(), server_at: new Date(now + (DB.tick = (DB.tick || 0) + 1)).toISOString() }; }
    return r.respond({ status: 201, headers: H, body: '' });
  }
  return json(r, 404, { message: 'mock: no route ' + path });
}

async function page(browser, file) {
  const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 900, height: 1100 });
  const errs = []; p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', e => errs.push('PAGEERR ' + e.message)); p.on('response', r => { if (r.status() >= 400) errs.push('HTTP ' + r.status() + ' ' + r.request().method() + ' ' + r.url().slice(0, 120)); }); p.errs = errs;
  await p.setRequestInterception(true);
  p.on('request', r => { const u = r.url(); if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: H, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); } if (u.startsWith('https://testproj.supabase.co')) return mock(r); r.continue(); });
  p.on('dialog', d => d.accept());
  await p.goto('file://' + file); await sleep(1200); return p;
}
const settingsTab = async p => { await clickText(p, '.tabs button', 'Settings'); await sleep(400); };
const setPassword = async (p, pw) => { await settingsTab(p); await clickText(p, 'button', 'Set data password'); await sleep(300); const i = await p.$$('.modal input[type=password]'); await i[0].type(pw); await i[1].type(pw); await p.click('.modal button[type=submit]'); await sleep(2500); };
const signUp = async (p, email) => { await setVal(p, 'input[type=email]', email); await setVal(p, 'input[placeholder="Account password"]', 'account-pass-123'); await clickText(p, 'button', 'Create account'); await sleep(1500); };
const cardText = p => p.evaluate(() => [...document.querySelectorAll('.card')].find(c => c.innerText.startsWith('Shared storage')).innerText.replace(/\n/g, ' | '));

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new', userDataDir: fs.mkdtempSync('/tmp/pt/prof-') });
  const FILE = process.argv[2];
  // ── Computer A: erase sample, set password, create account + shared log, write a note
  const A = await page(b, FILE);
  await settingsTab(A); await clickText(A, 'button', 'Erase all data'); await sleep(800);
  await setPassword(A, 'shared-secret');
  console.log('A before sign-in:', (await cardText(A)).slice(0, 160));
  await signUp(A, 'teacher@example.com');
  await setVal(A, 'input[placeholder^="Name for the new"]', 'Rhea test'); await clickText(A, 'button', 'Create'); await sleep(1500);
  const txt = await cardText(A); const code = (txt.match(/Join code \| ([a-f0-9]{12})/) || [])[1]; console.log('A vault created, code:', code, '| badge:', await A.$$eval('header .badge', b => b.map(x => x.innerText).join(',')));
  await clickText(A, '.tabs button', 'School'); await setDate(A, '2026-12-08'); await sleep(300);
  await A.type('#b-ufli', 'Great start, no prompts'); await sleep(4500);   // 3 s debounce + push
  console.log('A pushed days:', Object.keys(DB.days).length, 'settings rows:', Object.keys(DB.settings).length);
  const stored = Object.values(DB.days)[0]; console.log('server sees plaintext?', JSON.stringify(stored).includes('Great start'), '| blob keys:', Object.keys(stored.blob).join(','), '| updated_at:', stored.updated_at);
  // ── Computer B: same password, join with code, expect the note to appear; sample data must be replaced
  const B = await page(b, FILE);
  await setPassword(B, 'shared-secret');
  await signUp(B, 'parent@example.com');
  await setVal(B, 'input[aria-label="Join code"]', code); await clickText(B, 'button', 'Join'); await sleep(3000);
  console.log('B card:', (await cardText(B)).slice(0, 200));
  await clickText(B, '.tabs button', 'School'); await setDate(B, '2026-12-08'); await sleep(300);
  console.log('B sees A note:', await B.$eval('#b-ufli', e => e.value), '| B sample banner gone:', !(await B.$('main .banner')), '| B day count:', await B.evaluate(() => Object.keys(JSON.parse(atob(JSON.parse(localStorage.getItem('behavior_log_v1')).data || '') || '{}').entries || {}).length).catch(() => 'enc'));
  // ── B edits another day, A should receive it within the 60 s poll; force with focus event
  await clickText(B, '.tabs button', 'Home'); await setDate(B, '2026-12-07'); await sleep(300); await B.type('#h-dinner', 'Calm dinner'); await sleep(4500);
  await A.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(2500);
  await clickText(A, '.tabs button', 'Home'); await setDate(A, '2026-12-07'); await sleep(300);
  console.log('A sees B note:', await A.$eval('#h-dinner', e => e.value));
  // ── conflict: both edit same block offline-ish; newer wins
  await setDate(A, '2026-12-06'); await sleep(200); await A.type('#h-dinner', 'A version'); await sleep(300);
  await setDate(B, '2026-12-06'); await sleep(200); await B.type('#h-dinner', 'B version later'); await sleep(5000);
  await A.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(2500);
  console.log('conflict A shows:', await A.$eval('#h-dinner', e => e.value), '| B shows:', await B.$eval('#h-dinner', e => e.value));
  // ── wrong data password on a third device
  const C = await page(b, FILE);
  await setPassword(C, 'wrong-secret'); await setVal(C, 'input[type=email]', 'parent@example.com'); await setVal(C, 'input[placeholder="Account password"]', 'account-pass-123'); await clickText(C, 'button', 'Sign in'); await sleep(3000);
  console.log('C wrong password:', (await cardText(C)).match(/Last sync \| [^|]*/)[0]);
  expect('wrong data password is reported', (await cardText(C)).includes('is not this shared log'));
  // Bob's bug (v0.7.5): a device with the wrong data password pushed its days on the SECOND sync, which made those days unreadable for everyone else
  await clickText(C, '.tabs button', 'Home'); await setDate(C, '2026-11-30'); await C.type('#home', 'Typed with the wrong password'); await sleep(9000);
  await C.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(4000); await C.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(4000);
  expect('wrong-password device uploaded nothing', !Object.values(DB.days).some(x => x.ds === '2026-11-30'));
  await clickText(A, '.tabs button', 'School'); await A.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(2500);
  expect('A still reads every shared day', !(await A.$eval('.statusbar', e => e.innerText)).includes('need attention'));
  // ── reload A: session resumes from refresh token, data still there, no re-pull of everything
  const before = DB.log.length; await A.reload(); await sleep(1500); const pw = await A.$('.modal input'); await pw.type('shared-secret'); await A.click('.modal button[type=submit]'); await sleep(4000);
  console.log('A after reload badges:', await A.$$eval('header .badge', b => b.map(x => x.innerText).join(',')), '| requests on reload:', DB.log.slice(before).map(l => l.split(' ').slice(0, 2).join(' ')).join('; '));
  // ── settings sync: A renames a home block, B gets it
  await settingsTab(A); await A.evaluate(() => { const inp = [...document.querySelectorAll('.card')].find(c => c.innerText.startsWith('Home routine blocks')).querySelector('tbody input'); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(inp, 'Morning wake'); inp.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(4500);
  await B.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(2500); await clickText(B, '.tabs button', 'Home'); await sleep(300);
  console.log('B first home block label:', await B.$eval('label[for=h-wakeup]', e => e.innerText));
  await settingsTab(A); await clickText(A, 'button', 'Show'); await sleep(800);
  console.log('A members:', await A.evaluate(() => [...document.querySelectorAll('.card')].find(c => c.innerText.startsWith('Shared storage')).innerText.match(/People on this log[\s\S]*?joined[^\n]*/)[0].replace(/\n/g, ' | ')));
  const inv = { id: crypto.randomUUID(), email: 'aide@example.com', pw: null }; DB.users[inv.email] = inv; const ses = session(inv);
  const D = await (async () => { const ctx = await b.createBrowserContext(); const p = await ctx.newPage(); await p.setRequestInterception(true);
    p.on('request', r => { const u = r.url(); if (u.startsWith('https://unpkg.com/')) { const f = MAP[u.slice(18)]; return f ? r.respond({ status: 200, headers: H, contentType: 'application/javascript', body: fs.readFileSync(f) }) : r.abort(); } if (u.startsWith('https://testproj.supabase.co')) return mock(r); r.continue(); });
    p.on('dialog', d => d.accept()); await p.goto('file://' + FILE + '#access_token=' + ses.access_token + '&refresh_token=' + ses.refresh_token + '&expires_in=3600&token_type=bearer&type=invite'); await sleep(1500); return p; })();
  console.log('invite dialog:', await D.$eval('.modal h2', e => e.innerText).catch(() => 'none'), '| hash cleared:', await D.evaluate(() => location.hash === ''));
  const pw2 = await D.$$('.modal input[type=password]'); await pw2[0].type('aide-pass-123'); await pw2[1].type('aide-pass-123'); await D.click('.modal button[type=submit]'); await sleep(1200);
  console.log('invitee password stored on mock:', inv.pw, '| toast:', await D.$eval('.toast', e => e.innerText).catch(() => 'none'));
  await settingsTab(D); console.log('invitee card:', ((await cardText(D)).match(/Signed in as [^|]*/) || [(await cardText(D)).slice(0, 120)])[0]);
  console.log('local storage has account password or token in A?', await A.evaluate(() => { const d = localStorage.getItem('behavior_log_device_v1'); return { device: Object.keys(JSON.parse(d)), accountPw: Object.values(localStorage).join('').includes('account-pass') }; }));
  // Session expiry: A's refresh token is revoked server-side while the access token runs out; A must see a Sign in button, the form, and local edits must upload after signing in
  await A.evaluate(() => { Sync.adapter.session.expires_at = 0; });
  for (const k of Object.keys(DB.tokens)) if (k.startsWith('r:') && DB.tokens[k] === DB.users['teacher@example.com'].id) delete DB.tokens[k];
  await clickText(A, '.tabs button', 'School'); await A.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(1500);
  expect('expired session shows a Sign in button in the status bar', (await A.$eval('.statusbar', e => e.innerText)).includes('Sign in'));
  console.log('A status bar after expiry:', await A.$eval('.statusbar', e => e.innerText.replace(/\n/g, ' | ')).catch(() => 'no bar'));
  const aDate = await A.$eval('input[type=date]', e => e.value); await A.type('#b-lunch', 'Written while signed out'); await sleep(9000);   // auto-save; sync attempt fails quietly
  await clickText(A, '.statusbar button', 'Not signed in · Sign in'); await sleep(600);
  console.log('A sign-in form shown:', await A.evaluate(() => !!document.querySelector('input[type=email]') && document.activeElement.type === 'email'), '| expired note:', (await cardText(A)).includes('sign-in has expired'));
  await A.type('input[type=email]', 'teacher@example.com'); await A.type('input[placeholder="Account password"]', 'account-pass-123'); await clickText(A, 'button', 'Sign in'); await sleep(2500);
  console.log('A back in:', (await cardText(A)).slice(0, 700), '| server has signed-out note:', Object.values(DB.days).length);
  await B.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(2500); await clickText(B, '.tabs button', 'School'); await setDate(B, aDate); await sleep(300);
  console.log('B sees note written while A was signed out:', await B.$eval('#b-lunch', e => e.value));
  expect('note written while signed out uploads after signing in', (await B.$eval('#b-lunch', e => e.value)) === 'Written while signed out');
  // A day saved under another password: shows the date, offers overwrite from this device, B gets the readable copy back
  const badRow = Object.values(DB.days).find(x => x.ds === '2026-12-08'); const goodBlob = badRow.blob; badRow.blob = { ...goodBlob, data: 'AAAA' + String(goodBlob.data).slice(4) }; badRow.updated_at = new Date().toISOString(); badRow.server_at = new Date(Date.now() + 50).toISOString();
  await clickText(A, '.tabs button', 'School'); await A.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(2000);
  console.log('A status bar unreadable:', (await A.$eval('.statusbar', e => e.innerText)).includes('need attention'));
  await settingsTab(A); console.log('A notice:', ((await cardText(A)).match(/Could not be read[^|]*/) || ['none'])[0]);
  expect('unreadable day is named in Settings', /Could not be read[^|]*Dec\s*8/.test(await cardText(A)));
  await clickText(A, 'button', 'Overwrite from this device'); await sleep(6000);
  console.log('server row readable again:', Object.values(DB.days).find(x => x.ds === '2026-12-08').blob.data !== 'AAAA' + String(goodBlob.data).slice(4), '| notice gone:', !(await cardText(A)).includes('Could not be read'));
  expect('overwrite from this device clears the notice', !(await cardText(A)).includes('Could not be read'));
  // Owner wipes the shared log: editor B has no button; A needs the code; server rows go; A keeps or clears local copy
  // Owner changed the data password on their device (Bob's case): the log still checks against the password it was created with, so
  // other devices typing the owner's current password are refused. The owner re-stamps the log from Settings; B switches and reads again.
  const changePw = async (p, pw) => { await settingsTab(p); await clickText(p, 'button', 'Change data password'); await sleep(300); const i = await p.$$('.modal input[type=password]'); await i[0].type(pw); await i[1].type(pw); await p.click('.modal button[type=submit]'); await sleep(2500); };
  await changePw(A, 'second-secret'); await clickText(A, '.tabs button', 'School'); await A.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(2500);
  expect('owner with a changed password is refused by the old check', (await A.$eval('.statusbar', e => e.innerText)).includes('Shared: problem'));
  await settingsTab(A); await clickText(A, 'button', "Use this device's data password for the log"); await sleep(8000);
  expect('owner syncs again after re-stamp', /Last sync \| \d/.test(await cardText(A)));
  await changePw(B, 'second-secret'); await clickText(B, '.tabs button', 'School'); await B.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(4000); await setDate(B, aDate); await sleep(300);
  expect('B with the new password reads the owner days', (await B.$eval('#b-lunch', e => e.value)) === 'Written while signed out');
  await changePw(C, 'second-secret'); await clickText(C, '.tabs button', 'School'); await C.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(4000);
  expect('C (was wrong) now passes the check with the new password', !(await C.$eval('.statusbar', e => e.innerText)).includes('Shared: problem'));
  await settingsTab(B); console.log('B (editor) sees delete button?', await B.evaluate(() => [...document.querySelectorAll('button')].some(b => b.textContent.startsWith('Delete shared log'))));
  await settingsTab(A); const daysBefore = Object.keys(DB.days).length;
  await clickText(A, 'button', 'Delete shared log'); await sleep(300);
  console.log('wipe dialog:', await A.$eval('.modal', e => e.innerText.slice(0, 90).replace(/\n/g, ' | ')), '| delete enabled before code:', await A.$eval('.modal .btn.danger', b => !b.disabled));
  await A.type('.modal input[aria-label="Delete code"]', '1234'); await sleep(100); console.log('enabled with wrong code:', await A.$eval('.modal .btn.danger', b => !b.disabled));
  await A.click('.modal input[aria-label="Delete code"]', { clickCount: 3 }); await A.type('.modal input[aria-label="Delete code"]', '3865'); await sleep(100); console.log('enabled with right code:', await A.$eval('.modal .btn.danger', b => !b.disabled));
  await A.click('.modal .btn.danger'); await sleep(1500);
  console.log('server days before/after wipe:', daysBefore, '/', Object.keys(DB.days).length, '| settings rows:', Object.keys(DB.settings).length, '| toast:', await A.$eval('.toast', e => e.innerText).catch(() => 'none'));
  console.log('A local copy erased too (dialog auto-accepted), sample banner back:', await A.evaluate(() => !!document.querySelector('.banner')));
  await settingsTab(A); console.log('A after erase, no password: card:', (await cardText(A)).slice(0, 500));
  console.log('errors A/B/C:', A.errs, B.errs, C.errs);
  await b.close();
})().catch(e => { console.log('FAIL', e); process.exit(1); });
