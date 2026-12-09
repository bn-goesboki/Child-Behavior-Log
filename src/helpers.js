// ═══════════════════════════════════════════════════════════════════════════════
// HELPERS — dates use local calendar days, keys are YYYY-MM-DD
// ═══════════════════════════════════════════════════════════════════════════════

const pad2 = n => String(n).padStart(2, '0');
const dateKey = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const parseKey = ds => { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d); };
const todayStr = () => dateKey(new Date());
const addDays = (ds, n) => { const d = parseKey(ds); d.setDate(d.getDate() + n); return dateKey(d); };
const dow = ds => parseKey(ds).getDay();
const isWeekend = ds => { const w = dow(ds); return w === 0 || w === 6; };
const fmtDate = (ds, opts) => parseKey(ds).toLocaleDateString(undefined, opts || { weekday: 'short', month: 'short', day: 'numeric' });
// School day: explicit choice wins; otherwise weekdays are school days
const isSchoolDay = (entry, ds) => (entry && typeof entry.school === 'boolean') ? entry.school : !isWeekend(ds);
const bandOf = s => BANDS.find(b => s <= b.max) || BANDS[BANDS.length - 1];
const pct = (a, b) => b ? Math.round(100 * a / b) : null;
// "HH:MM" → minutes after 18:00 (so 20:30 = 150, 01:00 = 420); later bedtime = larger number
const bedtimeMinutes = t => { if (typeof t !== 'string' || !/^\d{1,2}:\d{2}$/.test(t)) return null; const [h, m] = t.split(':').map(Number); let x = h * 60 + m - 18 * 60; if (x < -6 * 60) x += 24 * 60; return x; };
const severityOf = v => SEVERITY[v] || SEVERITY[0];
const goalLabel = id => (IEP_GOALS.find(g => g.id === id) || {}).label || id;
// Centered rolling mean over ±k days of a {ds, value} series (nulls skipped); window is by calendar day
function rollingMean(series, key, days) {
  const half = Math.floor(days / 2), out = [];
  for (let i = 0; i < series.length; i++) {
    const d0 = parseKey(series[i].ds).getTime();
    let s = 0, n = 0;
    for (let j = Math.max(0, i - days); j <= Math.min(series.length - 1, i + days); j++) {
      const v = series[j][key]; if (v === null || v === undefined) continue;
      const dd = Math.abs(parseKey(series[j].ds).getTime() - d0) / 86400000;
      if (dd <= half) { s += v; n++; }
    }
    out.push(n >= 2 ? Math.round(10 * s / n) / 10 : null);
  }
  return out;
}
