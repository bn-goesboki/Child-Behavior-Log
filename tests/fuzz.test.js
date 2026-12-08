// Fuzz + property tests for the non-UI core (dist/core.js). Run: node tests/fuzz.test.js [iterations]
// Checks: no uncaught exception other than a controlled Error with a message; no prototype pollution;
// no input takes > 50 ms in the scorer (ReDoS); validators always return the documented shape; crypto round-trips and rejects tampering.
global.window = { crypto: globalThis.crypto };
const c = require('../dist/core.js');
const N = Number(process.argv[2] || 3000);
let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = a => a[Math.floor(rnd() * a.length)];
const ALPHA = 'abcdefghijklmnopqrstuvwxyz ,.!?-\'"0123456789';
const NASTY = ['constructor', 'toString', 'hasOwnProperty', 'valueOf', 'good constructor', 'bad toString day', '', ' ', '\u0000', '‮', '￼', '𝕏'.repeat(50), '<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'javascript:alert(1)', '{{7*7}}', '${7*7}', '__proto__', 'constructor', 'prototype', '\n'.repeat(500), 'a'.repeat(5000), '((((((((((a))))))))))', '(a+)+$', 'x'.repeat(100) + '!', 'not not not not not not good', 'no no no no no issues', 'prompt'.repeat(300), '3 prompts '.repeat(200), '😀'.repeat(300), '\uD800', 'NaN', 'Infinity', '1e309', '-0', 'null', 'undefined', 'true', '[object Object]'];
function rstr(max = 200) { if (rnd() < 0.3) return pick(NASTY); let s = ''; const n = Math.floor(rnd() * max); for (let i = 0; i < n; i++) s += rnd() < 0.05 ? pick(NASTY) : ALPHA[Math.floor(rnd() * ALPHA.length)]; return s; }
function rval(depth = 0) {
  const t = rnd();
  if (depth > 4 || t < 0.25) return rstr();
  if (t < 0.35) return pick([0, -1, 1, 1.5, 1e308, -1e308, NaN, Infinity, -Infinity, 2 ** 53, 0.1]);
  if (t < 0.42) return pick([true, false, null, undefined]);
  if (t < 0.6) { const a = []; const n = Math.floor(rnd() * 6); for (let i = 0; i < n; i++) a.push(rval(depth + 1)); return a; }
  const o = {}; const n = Math.floor(rnd() * 6);
  for (let i = 0; i < n; i++) o[rnd() < 0.15 ? pick(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'length']) : rnd() < 0.5 ? pick(['school', 'blocks', 'homeBlocks', 'home', 'activities', 'vars', 'weather', 'reviews', 'ai', '_u', 'id', 'label', 'kind', 'active', 'type', 'options', 'min', 'max', 'unit', 'engines', 'onlineEngine', 'apiKey', 'geminiKey', 'claudeModel', 'geminiModel', 'variables', 'weekendPlans', 'childName', 'schema', 'entries', 'settings', 'name', 'when', 'minutes', 'note', 'severity', 'prompts', 'score', 'conf', 'goals', 'hash', 'model', 'engine']) : rstr(12)] = rval(depth + 1);
  return o;
}
const rdate = () => rnd() < 0.7 ? '20' + String(Math.floor(rnd() * 100)).padStart(2, '0') + '-' + String(Math.floor(rnd() * 14)).padStart(2, '0') + '-' + String(Math.floor(rnd() * 33)).padStart(2, '0') : rstr(12);

const fails = [], slow = [];
let calls = 0;
function run(name, fn, input) {
  calls++;
  const t0 = process.hrtime.bigint();
  try { fn(input); }
  catch (e) { if (!(e instanceof Error) || !e.message || /ASSERT|TypeError|ReferenceError|RangeError|Maximum call stack/.test(e.constructor.name + e.message)) fails.push({ name, err: String(e && e.stack || e).split('\n').slice(0, 2).join(' | '), input: JSON.stringify(input, (k, v) => typeof v === 'string' && v.length > 80 ? v.slice(0, 80) + '…' : v).slice(0, 300) }); }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (ms > 50) slow.push({ name, ms: Math.round(ms), input: JSON.stringify(input).slice(0, 120) });
}
const en = { rules: true, vader: true, afinn: true };
const ctxs = [{ kind: 'lesson', label: 'UFLI' }, { kind: 'routine', label: 'Recess' }, { kind: 'materials', label: 'Unpack' }, { kind: 'home', label: 'Dinner' }, { kind: 'hometrans', label: 'Bath' }];

for (let i = 0; i < N; i++) {
  // 1. scorer on arbitrary text, with random AI and human overrides
  const text = rstr(400), ctx = pick(ctxs);
  run('scoreNote', t => { const r = c.scoreNote(t, { ...ctx, enabled: en, ai: rnd() < 0.3 ? rval() : null, human: rnd() < 0.3 ? rval() : null }); if (typeof r.score !== 'number' || !(r.score >= -1 && r.score <= 1)) throw new Error('ASSERT: ' + 'score out of range ' + r.score); if (!r.goals || typeof r.goals !== 'object') throw new Error('ASSERT: ' + 'no goals'); }, text);
  run('Rules.run', t => c.Rules.run(t, ctx.kind), text);
  run('Vader.run', t => c.Vader.run(t), text);
  run('Afinn.run', t => c.Afinn.run(t), text);
  // 2. validators on arbitrary structures
  const s = rval(); run('validateSettings', v => { const o = c.Security.validateSettings(v); if (!Array.isArray(o.blocks) || !Array.isArray(o.homeBlocks) || !Array.isArray(o.variables) || typeof o.engines !== 'object') throw new Error('ASSERT: ' + 'bad shape'); if (o.apiKey || o.geminiKey) throw new Error('ASSERT: ' + 'key accepted from import'); }, s);
  const e = {}; const nd = Math.floor(rnd() * 4); for (let k = 0; k < nd; k++) e[rdate()] = rval();
  run('validateEntries', v => { const o = c.Security.validateEntries(v, c.defaultSettings()); for (const [ds, x] of Object.entries(o)) { if (!c.Security.isValidDate(ds)) throw new Error('ASSERT: ' + 'bad date kept ' + ds); if (typeof x.blocks !== 'object' || !Array.isArray(x.activities)) throw new Error('ASSERT: ' + 'bad entry shape'); } }, e);
  run('validateAI', v => c.Security.validateAI(v), rval());
  run('migratePayload', v => c.migratePayload(v), rnd() < 0.5 ? { schema: pick([undefined, 0, 1, 2, 3, -1, 'x', 1.5, null]), entries: e, settings: s } : rval());
  // 3. merge + stats
  run('mergeDays', v => c.Sync.mergeDays(v[0] && typeof v[0] === 'object' ? v[0] : {}, Array.isArray(v[1]) ? v[1] : []), [rval(), rval()]);
  run('spearman', v => { const r = c.spearman(v[0], v[1]); if (r !== null && typeof r === 'object' && Number.isNaN(r.rho)) throw new Error('ASSERT: ' + 'NaN rho'); }, [Array.from({ length: Math.floor(rnd() * 15) }, () => pick([rnd() * 10, NaN, Infinity, null, undefined, 'x'])), Array.from({ length: Math.floor(rnd() * 15) }, () => pick([rnd() * 10, NaN, 0, -1]))]);
}
// 4. full pipeline on a mutated sample
const d = c.sampleData();
for (let i = 0; i < 200; i++) {
  const ent = JSON.parse(JSON.stringify(d.entries)); const keys = Object.keys(ent);
  for (let k = 0; k < 5; k++) { const ds = pick(keys); const path = pick(['blocks', 'homeBlocks', 'vars', 'activities', 'reviews', 'ai', 'home', 'school', '_u']); ent[ds][path] = rval(); }
  run('pipeline', v => { const st = c.Security.validateSettings(d.settings); const ve = c.Security.validateEntries(v, st); const n = c.noteList(ve, st); const { opps } = c.opportunities(n); const rows = c.dailyRows(ve, st, n, opps); c.iepStatus(opps); const ins = c.computeInsights(rows, st); for (const t of ins.tests) if (Number.isNaN(t.p) || Number.isNaN(t.q)) throw new Error('ASSERT: ' + 'NaN p/q'); }, ent);
}
// 5. crypto: round-trip, tamper, wrong password, bad payloads
(async () => {
  const pw = 'correct horse', msg = JSON.stringify(d.entries).slice(0, 5000);
  const encd = await c.Crypto.encrypt(msg, pw, null);
  if (await c.Crypto.decrypt(encd, pw) !== msg) fails.push({ name: 'crypto', err: 'round trip mismatch' });
  for (const mut of [o => ({ ...o, data: o.data.slice(0, -4) + 'AAAA' }), o => ({ ...o, iv: c.Crypto.arrayToBase64(new Uint8Array(12)) }), o => ({ ...o, salt: c.Crypto.arrayToBase64(new Uint8Array(16)) }), o => ({ ...o, iterations: 1000 }), o => ({ ...o, iterations: 1 }), o => ({ ...o, data: '' }), o => ({ ...o, data: 'not base64!!' }), () => null, () => ({}), () => ({ salt: 1, iv: 2, data: 3 })]) {
    try { await c.Crypto.decrypt(mut(encd), pw); fails.push({ name: 'crypto', err: 'tampered payload decrypted' }); } catch (e) { if (!(e instanceof Error) || !e.message) fails.push({ name: 'crypto', err: 'non-Error thrown' }); }
  }
  try { await c.Crypto.decrypt(encd, 'wrong'); fails.push({ name: 'crypto', err: 'wrong password accepted' }); } catch {}
  const e2 = await c.Crypto.encrypt('a', pw, encd.salt); if (e2.iv === encd.iv) fails.push({ name: 'crypto', err: 'IV reused' });
  // prototype pollution check
  if (({}).polluted !== undefined || Object.prototype.hasOwnProperty('polluted') || ({}).toString !== Object.prototype.toString || typeof ({}).length !== 'undefined') fails.push({ name: 'pollution', err: 'Object.prototype changed' });
  console.log(JSON.stringify({ calls, failures: fails.length, slow: slow.length }));
  for (const f of fails.slice(0, 25)) console.log('FAIL', f.name, f.err, f.input || '');
  for (const s of slow.slice(0, 10)) console.log('SLOW', s.name, s.ms + 'ms', s.input);
  process.exit(fails.length ? 1 : 0);
})();
