global.localStorage = {}; global.window = { crypto: require('crypto').webcrypto }; global.performance = require('perf_hooks').performance;
const C = require('/home/user/bt/dist/core.js');
const { entries, settings } = C.sampleData();
const s = C.Security.validateSettings(settings); const e = C.Security.validateEntries(entries, s);
const notes = C.noteList(e, s);
const { opps, review } = C.opportunities(notes);
console.log('days', Object.keys(e).length, 'notes', notes.length, 'opps', opps.length, 'review', review.length);
review.forEach(r => console.log('  REVIEW', r.ds, r.label, '|', r.text, '|', r.why));
for (const g of C.iepStatus(opps)) console.log(g.id, g.status, g.total, 'days', g.days, 'hits', g.hits, g.rate + '%', 'sev', g.meanSeverity);
const rows = C.dailyRows(e, s, notes, opps); const ins = C.computeInsights(rows, s);
console.log('rows', rows.length, 'tests', ins.tests.length, 'flags', JSON.stringify(ins.flags));
ins.tests.filter(t => t.sig).forEach(t => console.log('SIG', t.pred.label, 'lag', t.lag, '|', t.out.label, t.rho.toFixed(2), t.n, 'q', t.q.toFixed(3), t.strength, t.band.label, t.direction, t.confound || ''));
console.log('rolling', C.rollingMean(rows, 'mood', 7).slice(0, 10));
const ctx = { kind: 'lesson', label: 'UFLI', enabled: s.engines };
for (const t of ['Good', 'Fine', 'Got upset but calmed down with 1 prompt', 'Hard time leaving recess, 3 prompts', 'Pushed a friend in line', 'Rough recess, talk at pickup', 'Meltdown over seat, took 10 min', 'Good, but cried at snack', 'Great job', 'Did not want to stop, mild whining', '<img src=x onerror=alert(1)>'])
  { const r = C.scoreNote(t, ctx); console.log(JSON.stringify(t), '=>', r.score, Object.entries(r.goals).map(([g, v]) => g + ':' + v.severity + (v.prompts !== null ? '/' + v.prompts + 'p' : '')).join(' '), r.review ? 'REVIEW: ' + r.why : '', 'eng', Object.entries(r.engines).map(([k, v]) => k + ' ' + v.score.toFixed(2)).join(', ')); }
// human override
const hr = C.scoreNote('Rough recess, talk at pickup', { ...ctx, human: { regulation: { severity: 2, prompts: null } } });
console.log('human =>', hr.score, JSON.stringify(hr.goals), hr.review);
// validation fuzz
const bad = C.Security.validateEntries({ '2026-12-01': { activities: [{ name: '<b>x</b>', when: 'Night', minutes: 99999, note: 'x‮y' }, 'Park', 5], reviews: { 'b:ufli': { regulation: { severity: 9 }, space: { severity: 2, prompts: 'a' }, mood: 5 }, '__proto__': {} }, ai: { 'b:ufli': { hash: 1, score: 'x', goals: { task: { severity: 1 } } } }, vars: { bedtime: '25:00', sleep: '7' } } }, s);
console.log('fuzz', JSON.stringify(bad));
