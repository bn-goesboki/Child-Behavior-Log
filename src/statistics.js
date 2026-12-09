// ═══════════════════════════════════════════════════════════════════════════════
// STATISTICS — pure functions (no DOM). Methods and citations: Research tab.
// ═══════════════════════════════════════════════════════════════════════════════

const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

function ranks(a) {
  const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
  const r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i + 1; while (j < idx.length && idx[j][0] === idx[i][0]) j++;   // j starts past i: a NaN (never equal to itself) must not stall the loop
    for (let k = i; k < j; k++) r[idx[k][1]] = (i + j + 1) / 2;   // average rank for ties
    i = j;
  }
  return r;
}

function pearson(xs, ys) {
  const n = xs.length; if (n < 3) return null;
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy);
}
function spearman(xs, ys) {   // Pearson on ranks (exact with ties); only pairs where both values are finite numbers count
  const X = [], Y = [];
  const n = Math.min(Array.isArray(xs) ? xs.length : 0, Array.isArray(ys) ? ys.length : 0);
  for (let i = 0; i < n; i++) if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) { X.push(xs[i]); Y.push(ys[i]); }
  return pearson(ranks(X), ranks(Y));
}

function normCdf(z) {   // Abramowitz & Stegun 26.2.17
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
// Two-sided p for Spearman via Fisher z with Fieller-Hartley-Pearson variance 1.06/(n-3)
function spearmanP(rho, n) {
  if (n < 5 || rho === null) return 1;
  const r = Math.max(-0.9999, Math.min(0.9999, rho));
  const z = Math.atanh(r) / Math.sqrt(1.06 / (n - 3));
  return 2 * (1 - normCdf(Math.abs(z)));
}
function bhAdjust(ps) {   // Benjamini-Hochberg adjusted p-values (q)
  const m = ps.length, order = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]);
  const q = new Array(m); let prev = 1;
  for (let k = m - 1; k >= 0; k--) { prev = Math.min(prev, order[k][0] * m / (k + 1)); q[order[k][1]] = prev; }
  return q;
}
function partial(rxy, rxz, ryz) {   // first-order partial correlation r_xy·z
  const d = Math.sqrt((1 - rxz * rxz) * (1 - ryz * ryz));
  return d === 0 ? null : (rxy - rxz * ryz) / d;
}

// ── Notes → scored opportunities ────────────────────────────────────────────
// Every note (school block, home activity, home note) is scored once. Each goal it mentions is one "chance".
function noteList(entries, settings) {
  const list = [];
  const en = { ...settings.engines, [settings.onlineEngine]: settings.onlineEngine !== 'none' };
  for (const ds of Object.keys(entries).sort()) {
    const e = entries[ds];
    const push = (key, text, ctx, where) => {
      if (!text || !text.trim()) return;
      const r = scoreNote(text, { ...ctx, enabled: en, ai: e.ai[key] || null, human: e.reviews[key] || null });
      list.push({ ds, key, where, label: ctx.label, kind: ctx.kind, text, ...r });
    };
    if (isSchoolDay(e, ds)) for (const b of settings.blocks) if (b.active) push('b:' + b.id, e.blocks[b.id], { kind: b.kind, label: b.label }, 'school');
    for (const b of settings.homeBlocks) if (b.active) push('h:' + b.id, e.homeBlocks[b.id], { kind: b.kind, label: b.label }, 'home');
    e.activities.forEach((a, i) => push('a:' + i, a.note, { kind: 'home', label: a.name + (a.when ? ' (' + a.when.toLowerCase() + ')' : '') }, 'home'));
    push('home', e.home, { kind: 'home', label: 'Home notes' }, 'home');
  }
  return list;
}

const isUncategorized = n => !Object.keys(n.goals).length && !n.human && n.score <= -NEUTRAL_BAND;

function opportunities(notes) {
  const opps = [], review = [];
  for (const n of notes) {
    for (const [goal, g] of Object.entries(n.goals)) opps.push({ ds: n.ds, where: n.where, block: n.label, text: n.text, goal, severity: g.severity, prompts: g.prompts, success: g.met, key: n.key, human: n.human });
    if (n.review) review.push(n);
  }
  return { opps, review };
}

function iepStatus(opps) {
  return IEP_GOALS.map(g => {
    const all = opps.filter(o => o.goal === g.id);
    const last = all.slice(-IEP_CRITERION.window);
    const hits = last.filter(o => o.success).length;
    const days = new Set(all.map(o => o.ds)).size;
    const status = last.length < IEP_CRITERION.window ? 'nodata' : hits >= IEP_CRITERION.needed ? 'met' : 'notyet';
    const sev = all.filter(o => !o.success);
    return { ...g, total: all.length, days, last, hits, status, rate: pct(all.filter(o => o.success).length, all.length),
      meanSeverity: sev.length ? Math.round(10 * mean(sev.map(o => o.severity))) / 10 : null };
  });
}

// One row per calendar day with anything logged: outcomes (% met per goal, mood 0-100) + every predictor
function dailyRows(entries, settings, notes, opps) {
  const byDay = {}, notesByDay = {};
  opps.forEach(o => { (byDay[o.ds] = byDay[o.ds] || []).push(o); });
  notes.forEach(n => { (notesByDay[n.ds] = notesByDay[n.ds] || []).push(n); });
  const moodOf = l => l.length ? Math.round((mean(l.map(n => n.score)) + 1) * 50) : null;
  return Object.keys(entries).sort().map(ds => {
    const e = entries[ds], list = byDay[ds] || [], ns = notesByDay[ds] || [];
    const row = { ds, date: fmtDate(ds, { month: 'numeric', day: 'numeric' }), school: isSchoolDay(e, ds), weekend: isWeekend(ds) };
    const rate = l => l.length ? Math.round(100 * l.filter(o => o.success).length / l.length) : null;
    row.overall = rate(list.filter(o => o.where === 'school'));
    IEP_GOALS.forEach(g => { row[g.id] = rate(list.filter(o => o.goal === g.id && o.where === 'school')); });
    row.mood = moodOf(ns); row.moodSchool = moodOf(ns.filter(n => n.where === 'school')); row.moodHome = moodOf(ns.filter(n => n.where === 'home'));
    row.uncat = ns.filter(n => isUncategorized(n)).length;   // negative notes nobody has tied to a goal yet
    settings.variables.filter(v => v.active).forEach(v => {
      const val = e.vars[v.id];
      row['v_' + v.id] = val === undefined || val === null ? null : v.type === 'yesno' ? +val : v.type === 'choice' ? v.options.indexOf(val) : v.type === 'time' ? bedtimeMinutes(val) : val;
    });
    row.v__acts = e.activities.length;
    row.v__actmin = e.activities.reduce((s, a) => s + (a.minutes || 0), 0);
    row.v__high = e.weather?.high ?? null;
    row.v__rain = e.weather?.rain ?? null;
    row.v__sky = e.weather?.sky ? SKY.indexOf(e.weather.sky) : null;
    row.v__monday = dow(ds) === 1 ? 1 : 0;
    return row;
  });
}

function predictors(settings) {
  return [
    ...settings.variables.filter(v => v.active).map(v => ({ key: 'v_' + v.id, label: v.label, binary: v.type === 'yesno', more: v.type === 'time' ? 'Later' : 'More' })),
    { key: 'v__acts', label: 'Home activities (count)' }, { key: 'v__actmin', label: 'Home activity minutes' },
    { key: 'v__high', label: 'High temperature' }, { key: 'v__rain', label: 'Rain' }, { key: 'v__sky', label: 'Cloud cover' },
    { key: 'v__monday', label: 'Monday', binary: true }
  ];
}
const OUTCOMES = () => [{ id: 'mood', label: 'Mood (all notes)' }, { id: 'overall', label: 'All goals' }, ...IEP_GOALS];

// All predictor × lag × outcome Spearman tests, BH-corrected, with a confound check and an expected-direction flag
function computeInsights(rows, settings) {
  const preds = predictors(settings), outcomes = OUTCOMES();
  const byDs = Object.fromEntries(rows.map(r => [r.ds, r]));
  const lagged = (r, key, k) => { if (!k) return r[key]; const p = byDs[addDays(r.ds, -k)]; return p ? p[key] : null; };   // value k days before
  const pairs = (pk, k, out, zk) => rows.filter(r => r[out] != null)
    .map(r => ({ x: lagged(r, pk, k), y: r[out], z: zk ? r[zk] : 0, ds: r.ds, date: r.date })).filter(p => p.x != null && p.y != null && p.z != null);
  const tests = [], flags = [];
  for (const o of outcomes) {
    const nDays = rows.filter(r => r[o.id] != null).length;
    if (nDays < MIN_DAYS_FOR_INSIGHT) { flags.push({ goal: o.label, n: nDays }); continue; }
    for (const p of preds) for (const lag of LAGS) {
      if (p.key === 'v__monday' && lag) continue;
      const pr = pairs(p.key, lag, o.id);
      if (pr.length < MIN_DAYS_FOR_INSIGHT) continue;
      const rho = spearman(pr.map(r => r.x), pr.map(r => r.y));
      if (rho === null) continue;   // no variation
      tests.push({ id: p.key + '|' + lag + '|' + o.id, pred: p, lag, out: o, rho, n: pr.length, p: spearmanP(rho, pr.length), points: pr });
    }
  }
  const q = bhAdjust(tests.map(t => t.p));
  tests.forEach((t, i) => {
    t.q = q[i]; t.sig = t.q < ALPHA;
    t.strength = Math.round(Math.abs(t.rho) * 100);
    if (!t.sig) t.strength = Math.min(t.strength, 30);   // not reliable yet → stays in the Low band
    t.band = bandOf(t.strength);
    const ex = EXPECTED[t.pred.key];
    t.expected = ex || { dir: 0, ref: null, note: 'no established direction' };
    t.direction = !ex || ex.dir === 0 ? 'none' : Math.sign(t.rho) === ex.dir ? 'expected' : 'unexpected';
  });
  // Second-order check: does another factor (same day) explain this link?
  tests.filter(t => t.sig).forEach(t => {
    for (const z of preds) {
      if (z.key === t.pred.key) continue;
      const pr = pairs(t.pred.key, t.lag, t.out.id, z.key);
      if (pr.length < MIN_DAYS_FOR_INSIGHT) continue;
      const X = pr.map(r => r.x), Y = pr.map(r => r.y), Z = pr.map(r => r.z);
      const rxy = spearman(X, Y), rxz = spearman(X, Z), ryz = spearman(Y, Z);
      if ([rxy, rxz, ryz].includes(null)) continue;
      const pc = partial(rxy, rxz, ryz);
      if (pc !== null && Math.abs(pc) < Math.abs(rxy) / 2) { t.confound = z.label; t.partial = Math.round(pc * 100) / 100; break; }
    }
  });
  tests.forEach(t => { t.lags = LAGS.map(k => tests.find(u => u.pred.key === t.pred.key && u.out.id === t.out.id && u.lag === k) || null); });
  tests.sort((a, b) => b.strength - a.strength || a.q - b.q);
  return { tests, flags };
}

// ── Block summary for the one-page report: problem / no problem per block, weekly trend, streaks ──
// A note is a "problem" when any goal has severity > 0, or when its tone is negative and no goal was named.
const isProblem = n => Object.values(n.goals).some(g => g.severity > 0) || (!Object.keys(n.goals).length && n.score <= -NEUTRAL_BAND);

function blockSummary(notes, settings, days, today) {
  const end = today || todayStr(), start = addDays(end, -(days - 1)), prevStart = addDays(start, -days);
  const side = (blocks, prefix) => blocks.filter(b => b.active).map(b => {
    const all = notes.filter(n => n.key === prefix + b.id).sort((x, y) => x.ds.localeCompare(y.ds));
    const win = all.filter(n => n.ds >= start && n.ds <= end), prev = all.filter(n => n.ds >= prevStart && n.ds < start);
    const probs = win.filter(isProblem).length, prevProbs = prev.filter(isProblem).length;
    // current streak: most recent logged days in a row with the same outcome
    let streak = { kind: null, n: 0, since: null };
    for (let i = all.length - 1; i >= 0; i--) { const k = isProblem(all[i]) ? 'problem' : 'good'; if (!streak.kind) streak.kind = k; if (k !== streak.kind) break; streak.n++; streak.since = all[i].ds; }
    let longestProblem = 0, run = 0; for (const n of all) { run = isProblem(n) ? run + 1 : 0; longestProblem = Math.max(longestProblem, run); }
    return { id: b.id, label: b.label, noted: win.length, problems: probs, pct: win.length ? Math.round(100 * probs / win.length) : null,
      prevPct: prev.length ? Math.round(100 * prevProbs / prev.length) : null, streak, longestProblem };
  });
  // weekly problem % for the last 8 weeks, per side, for a small bar chart
  const weekly = prefixes => { const out = []; for (let w = 7; w >= 0; w--) { const e = addDays(end, -7 * w), s = addDays(e, -6); const ns = notes.filter(n => prefixes.some(p => n.key.startsWith(p)) && n.ds >= s && n.ds <= e); out.push({ from: s, to: e, n: ns.length, pct: ns.length ? Math.round(100 * ns.filter(isProblem).length / ns.length) : null }); } return out; };
  return { start, end, days,
    school: { blocks: side(settings.blocks, 'b:'), weekly: weekly(['b:']) },
    home: { blocks: side(settings.homeBlocks, 'h:'), weekly: weekly(['h:', 'a:', 'home']) } };
}

// Plain-language one-liners for the report: the strongest reliable links, else what is still needed
function insightSentences(insights, max) {
  const sig = insights.tests.filter(t => t.sig && !t.confound).slice(0, max || 3);
  const say = t => {
    const what = t.pred.binary ? t.pred.label : (t.pred.more || 'More') + ' ' + t.pred.label.toLowerCase().replace(/ \(.*\)/, '');
    const lag = t.lag ? ' the day before' : '';
    const out = t.out.id === 'overall' ? 'school goals overall' : t.out.id === 'mood' ? 'mood' : t.out.label.toLowerCase();
    return what + lag + ' goes with ' + (t.rho > 0 ? 'better ' : 'worse ') + out + ' (' + String(t.band.label || t.band).toLowerCase() + ' strength, ' + t.n + ' days' + (t.direction === 'unexpected' ? ', opposite of what research usually finds' : '') + ').';
  };
  if (sig.length) return sig.map(say);
  const weak = insights.tests[0];
  return [insights.flags.length ? 'Not enough days yet for reliable patterns (' + MIN_DAYS_FOR_INSIGHT + ' needed per measure).' : 'No reliable link found yet' + (weak ? '; strongest hint so far: ' + say(weak).replace(/\($/, '') : '.')];
}

// Heat map for the one-page summary: for each block, one cell per day of the current week (Mon–Sun) and the change against last week
function weekHeat(notes, settings, today) {
  const end = today || todayStr();
  const d = new Date(end + 'T12:00:00'); const dowI = (d.getDay() + 6) % 7;   // Monday = 0
  const monday = addDays(end, -dowI), days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const prevDays = days.map(ds => addDays(ds, -7));
  const rate = (list) => list.length ? list.filter(isProblem).length / list.length : null;
  const side = (blocks, prefix) => blocks.filter(b => b.active).map(b => {
    const mine = notes.filter(n => n.key === prefix + b.id);
    const cells = days.map(ds => { const ns = mine.filter(n => n.ds === ds); return ns.length ? (ns.some(isProblem) ? 'problem' : 'good') : (ds > end ? 'future' : 'none'); });
    const cur = rate(mine.filter(n => days.includes(n.ds))), prev = rate(mine.filter(n => prevDays.includes(n.ds)));
    const change = cur === null || prev === null ? null : Math.round(100 * (prev - cur));   // positive = fewer problems than last week
    return { id: b.id, label: b.label, cells, cur, prev, change };
  });
  return { days, school: side(settings.blocks, 'b:'), home: side(settings.homeBlocks, 'h:') };
}
