// ═══════════════════════════════════════════════════════════════════════════════
// UI COMPONENTS — React without JSX (no build tool needed), like MHT
// ═══════════════════════════════════════════════════════════════════════════════

const h = React.createElement;
const { useState, useEffect, useMemo, useRef, useCallback } = React;

const Badge = ({ kind, children, title, className }) => h('span', { className: 'badge ' + (kind || '') + ' ' + (className || ''), title }, children);
const Card = ({ title, right, children, className }) => h('section', { className: 'card ' + (className || '') }, title && h('h2', null, title, right && h('span', { className: 'right' }, right)), children);
const STATUS = { met: ['ok', 'Meeting goal'], notyet: ['bad', 'Not yet'], nodata: ['warn', 'Not enough data'] };
const fmtTone = s => Number.isFinite(s) ? (s > 0 ? '+' : '') + s.toFixed(2) : '—';

// ── Scored note chips (shown under every note box) ─────────────────────────
function CodeChips({ r, onReview }) {
  if (!r) return null;
  const gs = Object.entries(r.goals);
  return h('div', { className: 'codes', 'aria-label': 'How this note was scored' },
    gs.map(([g, c]) => { const sv = severityOf(c.severity); return h(Badge, { key: g, kind: sv.kind, className: r.human ? 'human' : '', title: (c.prompts === null ? 'Prompts not stated' : c.prompts + ' prompt(s)') + ' · tone ' + fmtTone(r.score) },
      (c.severity === 0 ? '✓ ' : '✕ ') + goalLabel(g) + (c.severity ? ' · ' + sv.label.toLowerCase() : '') + (c.prompts ? ' · ' + c.prompts + 'p' : '')); }),
    r.review && h('button', { className: 'badge warn', style: { border: 0, cursor: 'pointer' }, onClick: onReview, title: r.why }, 'Needs review'),
    !gs.length && (() => { const st = Scorer.sentiment(r.score); return h(Badge, { kind: st.kind, title: 'Overall tone of the words, no goal area named yet' + (r.review ? ' · counted as uncategorized until reviewed' : '') }, st.label); })(),
    r.human && h(Badge, { kind: 'info', title: 'A person confirmed this' }, 'Confirmed'),
    h('span', { className: 'muted', title: 'Reconciled tone of the note, −1 to +1' }, fmtTone(r.score)));
}

function VarInput({ def, value, onChange, ds }) {
  const id = 'var-' + def.id;
  const label = def.label + (def.unit ? ' (' + def.unit + ')' : '');
  if (def.type === 'yesno') {
    return h('div', { className: 'field' }, h('span', { className: 'muted' }, def.label),
      h('div', { className: 'row' }, [true, false].map(v => h('button', { key: String(v), className: 'chip', 'aria-pressed': value === v, onClick: () => onChange(value === v ? null : v) }, v ? 'Yes' : 'No'))));
  }
  if (def.type === 'choice') {
    return h('label', { className: 'field', htmlFor: id }, label,
      h('select', { id, value: value ?? '', onChange: e => onChange(e.target.value || null) }, h('option', { value: '' }, '—'), def.options.map(o => h('option', { key: o }, o))));
  }
  if (def.type === 'time') return h('label', { className: 'field', htmlFor: id }, label, h('input', { id, type: 'time', value: value ?? '', onChange: e => onChange(e.target.value || null) }));
  return h('label', { className: 'field', htmlFor: id }, label,
    h('input', { id, key: ds + def.id, type: 'number', inputMode: 'decimal', min: def.min, max: def.max, step: 'any', defaultValue: value ?? '', onBlur: e => { const v = e.target.value; if (String(value ?? '') === v) return; onChange(v); } }));   // an untouched blur is not an edit
}


// Download the browser's stored copy as a file. A plaintext store has its API keys removed first; an encrypted one is saved as is.
function downloadStored() {
  let raw = localStorage.getItem(Storage.KEY); if (!raw) return;
  try { const o = JSON.parse(raw); if (o && o.encrypted !== true && typeof o.data === 'string') { const d = JSON.parse(Storage._b64dec(o.data)); if (d && d.settings) { delete d.settings.apiKey; delete d.settings.geminiKey; o.data = Storage._b64enc(JSON.stringify(d)); raw = JSON.stringify(o); } } } catch { /* keep as stored */ }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' })); a.download = 'behavior-log-recovery-' + todayStr() + '.json'; a.click();
}

// Dialog behaviour every modal shares: focus moves into it on open, Escape cancels, focus returns to the opener on close.
function useDialog(onCancel) {
  const ref = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    const first = ref.current && ref.current.querySelector('input:not([disabled]), select, textarea, button:not([disabled])');
    if (first) first.focus();
    const key = e => { if (e.key === 'Escape' && onCancel) { e.stopPropagation(); onCancel(); } };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); if (opener && opener.focus) opener.focus(); };
  }, []);
  return ref;
}
let _dialogSeq = 0;
const dialogId = () => 'dlg' + (++_dialogSeq);

// ── Error boundary: a render crash shows a message and a way to get the data out, never a blank page
class ErrorBoundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { try { console.error(err); } catch {} }
  render() {
    if (!this.state.err) return this.props.children;
    return h('main', null, h('div', { className: 'card' }, h('h2', null, 'Something went wrong'),
      h('p', null, 'The page hit an error it could not recover from. Your data is still saved in this browser.'),
      h('p', { className: 'muted' }, String(this.state.err && this.state.err.message || this.state.err).slice(0, 300)),
      h('div', { className: 'row' }, h('button', { className: 'btn primary', onClick: () => location.reload() }, 'Reload'),
        h('button', { className: 'btn', onClick: () => downloadStored() }, 'Download saved data (as stored)'))));
  }
}

// ── Edit history of a day: who changed what (last 20 edits, synced with the day)
function HistoryLine({ e }) {
  const hist = Array.isArray(e.hist) ? e.hist : [];
  if (!hist.length) return null;
  return h('details', { className: 'card', style: { fontSize: 13 } }, h('summary', null, 'History · ' + hist.length + ' edit' + (hist.length > 1 ? 's' : '') + ', last by ' + hist[hist.length - 1].by),
    h('table', null, h('tbody', null, hist.slice().reverse().map((x, i) => h('tr', { key: x.at + '|' + i }, h('td', { style: { whiteSpace: 'nowrap' } }, new Date(x.at).toLocaleString()), h('td', null, x.by), h('td', { className: 'muted' }, x.f.join(', ')))))));
}

// ── Printable one-page summary: school and home side by side, problem / no problem per block, this week's heat map
function PrintSummary({ settings, notes, review, preview, onClose }) {
  const sum = useMemo(() => blockSummary(notes, settings, 28), [notes, settings]);
  const heat = useMemo(() => weekHeat(notes, settings), [notes, settings]);
  const Side = ({ title, data, color, rows }) => h('div', { className: 'ps-side' },
    h('h2', null, title),
    h('div', { className: 'ps-bars', 'aria-label': 'Weekly problem rate, last 8 weeks' }, data.weekly.map((w, i) => h('div', { key: i, className: 'ps-bar', role: 'img', 'aria-label': 'Week of ' + fmtDate(w.from) + ': ' + (w.pct === null ? 'no notes' : w.pct + '% of notes had a problem'), title: fmtDate(w.from) + ' – ' + fmtDate(w.to) + ': ' + (w.pct === null ? 'no notes' : w.pct + '% of notes had a problem (' + w.n + ')') },
      h('div', { className: 'ps-fill', style: { height: (w.pct === null ? 0 : Math.max(2, w.pct)) + '%', background: color } }), h('span', null, w.pct === null ? '–' : w.pct)))),
    h('div', { className: 'muted', style: { fontSize: 11, marginBottom: 4 } }, 'Bars: share of notes with a problem, each of the last 8 weeks (oldest left).'),
    h('table', null, h('thead', null, h('tr', null, h('th', null, 'Block'), h('th', null, 'Total notes'), h('th', null, 'Problems'), heat.days.map(ds => h('th', { key: ds, className: 'ps-day' }, fmtDate(ds, { weekday: 'short' }).slice(0, 2))), h('th', null, 'vs last week'))),
      h('tbody', null, data.blocks.map((b, i) => { const hr = rows[i] || { cells: [], change: null }; return h('tr', { key: b.id },
        h('td', null, b.label), h('td', null, b.noted || '–'), h('td', null, b.noted ? b.problems : '–'),
        hr.cells.map((c, j) => h('td', { key: j, className: 'ps-cell ' + c, title: fmtDate(heat.days[j]) + ': ' + c }, c === 'problem' ? '✕' : c === 'good' ? '✓' : '')),
        h('td', { className: 'ps-change ' + (hr.change === null ? '' : hr.change > 0 ? 'better' : hr.change < 0 ? 'worse' : 'same') }, hr.change === null ? '–' : hr.change > 0 ? '▲ better' : hr.change < 0 ? '▼ worse' : 'same')); }))));
  return h('section', { className: 'print-only' + (preview ? ' preview' : '') },
    preview && h('div', { className: 'row no-print', style: { marginBottom: 8 } }, h('button', { className: 'btn primary', onClick: () => window.print() }, 'Print'), h('button', { className: 'btn', onClick: onClose }, 'Close preview')),
    h('h1', null, settings.childName + ' · behavior summary'),
    h('p', null, fmtDate(sum.start) + ' to ' + fmtDate(sum.end) + ' (last 4 weeks), printed ' + new Date().toLocaleDateString() + '. Each note is read as "problem" or "no problem" for that block of the day. Day cells show this week (' + fmtDate(heat.days[0]) + ' – ' + fmtDate(heat.days[6]) + '): ✓ green = no problem, ✕ red = problem, blank = no note. "vs last week" compares this week\'s problem share with last week\'s. ' + review.length + ' note(s) still await a decision.'),
    h('div', { className: 'ps-cols' }, h(Side, { title: 'School', data: sum.school, color: '#2563eb', rows: heat.school }), h(Side, { title: 'Home', data: sum.home, color: '#059669', rows: heat.home })),
    h('p', { className: 'muted', style: { fontSize: 11 } }, 'Correlations between daily variables and behavior are on the Insights tab (top links first).'));
}

// ── Status bar: always visible on School and Home, no toast to miss
function StatusBar({ status }) {
  const { engine, shared, password, saveState, onSignIn, onSetPassword } = status;
  const eng = engine.state === 'ok' ? ['ok', 'Online engine OK'] : engine.state === 'limited' ? ['warn', 'Online engine rate limited'] : engine.state === 'error' ? ['bad', 'Online engine failed'] : engine.state === 'untested' ? ['warn', 'Online engine not tested'] : ['', 'Offline scoring'];
  const nbad = Array.isArray(shared.bad) ? shared.bad.length : 0;
  // The shared badge is a button whenever the person can do something about it; otherwise a plain badge
  const sharedBadge = shared.status === 'unavailable' ? h(Badge, null, 'This browser only')
    : shared.status === 'resuming' ? h(Badge, { kind: '' }, 'Reconnecting…')
    : shared.status === 'ready' ? (shared.error ? h('button', { className: 'badge bad', title: shared.error, onClick: onSignIn }, 'Shared: problem · Open Settings')
      : nbad ? h('button', { className: 'badge warn', onClick: onSignIn }, 'Shared: ' + nbad + ' day(s) need attention · Open Settings')
      : shared.last ? h(Badge, { kind: 'ok' }, 'Shared: synced ' + shared.last.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) : h(Badge, { kind: 'warn' }, 'Shared: syncing…'))
    : h('button', { className: 'badge warn', onClick: onSignIn }, 'Not signed in · Sign in');
  return h('div', { className: 'card row statusbar', role: 'status', 'aria-label': 'Status', style: { padding: '8px 12px', gap: 8 } },
    h(Badge, { kind: eng[0], title: engine.msg || 'The three built-in engines score every note; no key needed' }, eng[1]),
    engine.msg && h('span', { className: 'muted', style: { fontSize: 12 } }, engine.msg),
    sharedBadge,
    shared.expired && h('span', { className: 'muted', style: { fontSize: 12 } }, 'Your sign-in has expired. Notes you add meanwhile stay on this device and upload after you sign in.'),
    password ? h(Badge, { kind: 'ok' }, 'Encrypted') : h('button', { className: 'badge warn', onClick: onSetPassword }, 'No data password · Set one'),
    h('span', { className: 'muted', style: { marginLeft: 'auto', fontSize: 12 } }, saveState || 'Saved'));
}

// ── Log ─────────────────────────────────────────────────────────────────────
// One list of blocks (school or home), each a free-text note with live chips
function BlockList({ blocks, values, prefix, idPrefix, setBlock, sc, openReview, date, placeholder }) {
  return blocks.map(b => { const r = sc(prefix + b.id); return h('div', { key: b.id, className: 'block' },
    h('label', { className: 'name', htmlFor: idPrefix + b.id }, b.label),
    h('div', null,
      h('textarea', { id: idPrefix + b.id, rows: 1, value: values[b.id] || '', placeholder, onChange: ev => setBlock(b.id, ev.target.value) }),
      (values[b.id] || '').trim() ? h(CodeChips, { r, onReview: () => openReview(date, prefix + b.id) }) : h('div', { className: 'codes' }, h('span', { className: 'muted' }, 'Skipped')))); });
}

function LogView({ tab, entries, settings, date, setDate, updateEntry, scored, openReview, toast, status }) {
  const e = entries[date] || blankEntry();
  const school = isSchoolDay(e, date), weekend = isWeekend(date);
  const blocks = settings.blocks.filter(b => b.active), homeBlocks = settings.homeBlocks.filter(b => b.active);
  const vars = settings.variables.filter(v => v.active);
  const [filling, setFilling] = useState(false);   // weather buttons are disabled while a request runs
  const wx = fn => { setFilling(true); fn().catch(e => toast(e instanceof TypeError ? 'No internet connection; try again later.' : e.message)).finally(() => setFilling(false)); };
  const noted = blocks.filter(b => (e.blocks[b.id] || '').trim()).length, hnoted = homeBlocks.filter(b => (e.homeBlocks[b.id] || '').trim()).length;
  const setBlock = (id, txt) => updateEntry(date, { blocks: { ...e.blocks, [id]: Security.sanitizeText(txt) } });
  const setHomeBlock = (id, txt) => updateEntry(date, { homeBlocks: { ...e.homeBlocks, [id]: Security.sanitizeText(txt) } });
  const setAct = (i, patch) => updateEntry(date, { activities: e.activities.map((a, j) => j === i ? Security.cleanActivity({ ...a, ...patch }) : a) });
  const plan = (settings.weekendPlans[dow(date)] || []);
  const usePlan = () => updateEntry(date, { activities: [...e.activities, ...plan.map(p => ({ ...p, note: '' }))] });
  const w = e.weather;
  const sc = key => scored[date + '|' + key];

  return h(React.Fragment, null,
    h('div', { className: 'card row' },
      h('button', { className: 'btn sm', 'aria-label': 'Previous day', onClick: () => setDate(addDays(date, -1)) }, '‹'),
      h('input', { type: 'date', value: date, 'aria-label': 'Date', onChange: ev => Security.isValidDate(ev.target.value) && setDate(ev.target.value) }),
      h('button', { className: 'btn sm', 'aria-label': 'Next day', onClick: () => setDate(addDays(date, 1)) }, '›'),
      h('button', { className: 'btn sm', onClick: () => setDate(todayStr()) }, 'Today'),
      h('strong', null, fmtDate(date, { weekday: 'long' })),
      weekend ? h(Badge, { kind: 'wk' }, 'Weekend') : school ? h(Badge, { kind: 'info' }, 'School day') : h(Badge, null, 'No school'),
      h('label', { className: 'row', style: { marginLeft: 'auto', fontSize: 14 } },
        h('input', { type: 'checkbox', checked: school, onChange: ev => updateEntry(date, { school: ev.target.checked === !weekend ? null : ev.target.checked }) }), 'School today')),
    h(StatusBar, { status }),

    tab === 'school' && (school ? h(Card, { title: 'School blocks', right: noted + ' of ' + blocks.length + ' blocks noted' },
      h('p', { className: 'muted', style: { marginTop: 0 } }, 'Write what happened in plain words; goals are scored from the note. Leave a block blank to skip it, it is simply not counted.'),
      h(BlockList, { blocks, values: e.blocks, prefix: 'b:', idPrefix: 'b-', setBlock, sc, openReview, date, placeholder: 'Blank = skipped · e.g. Good · Cried at clean-up, 3 prompts' }))
      : h(Card, { title: 'School blocks' }, h('p', { className: 'muted', style: { margin: 0 } }, 'No school on this day. Tick "School today" above if there was, or switch to the Home tab.'))),

    tab === 'home' && h(Card, { title: 'Home routine', right: hnoted + ' of ' + homeBlocks.length + ' blocks noted' },
      h('p', { className: 'muted', style: { marginTop: 0 } }, 'Same format as school: one line per part of the day, scored against the goal areas that apply at home. Blank = skipped. Edit the list in Settings.'),
      h(BlockList, { blocks: homeBlocks, values: e.homeBlocks, prefix: 'h:', idPrefix: 'h-', setBlock: setHomeBlock, sc, openReview, date, placeholder: 'Blank = skipped · e.g. Good · Meltdown when the tablet went off, 4 prompts' })),

    tab === 'home' && h(Card, { title: 'Home activities', right: weekend && plan.length ? h('button', { className: 'btn sm', onClick: usePlan }, 'Add ' + fmtDate(date, { weekday: 'long' }) + ' plan') : (e.activities.length + ' today') },
      h('p', { className: 'muted', style: { marginTop: 0 } }, 'Tracked every day, school or not. Each activity gets its own note, scored like a school block. Leave the note blank to skip it.'),
      e.activities.map((a, i) => { const r = sc('a:' + i); return h('div', { key: i, className: 'block' },
        h('div', { className: 'name' },
          h('select', { 'aria-label': 'Activity', style: { width: '100%' }, value: a.name, onChange: ev => setAct(i, { name: ev.target.value }) }, [...new Set([a.name, ...settings.activities])].map(n => h('option', { key: n }, n))),
          h('div', { className: 'row', style: { marginTop: 6, flexWrap: 'nowrap' } },
            h('select', { 'aria-label': 'Time of day', style: { flex: 1, padding: '4px 6px', fontSize: 13 }, value: a.when || '', onChange: ev => setAct(i, { when: ev.target.value || null }) }, h('option', { value: '' }, 'Time'), TIMES_OF_DAY.map(t => h('option', { key: t }, t))),
            h('input', { type: 'number', 'aria-label': 'Minutes for ' + a.name, style: { width: 64, padding: '4px 6px', fontSize: 13 }, placeholder: 'min', min: 0, max: 1440, value: a.minutes ?? '', onChange: ev => setAct(i, { minutes: ev.target.value }) })),
          h('button', { className: 'btn link sm', style: { marginTop: 4 }, 'aria-label': 'Remove ' + a.name, onClick: () => {
            // Reviews and the AI cache are keyed a:<index>; shift the ones after the removed row so decisions stay on their own note
            const shift = obj => Object.fromEntries(Object.entries(obj || {}).flatMap(([k, v]) => { const m = /^a:(\d+)$/.exec(k); if (!m) return [[k, v]]; const j = +m[1]; return j === i ? [] : [[j > i ? 'a:' + (j - 1) : k, v]]; }));
            updateEntry(date, { activities: e.activities.filter((_, j) => j !== i), reviews: shift(e.reviews), ai: shift(e.ai) }); } }, 'Remove')),
        h('div', null,
          h('textarea', { rows: 1, 'aria-label': 'Note for ' + a.name, placeholder: 'Blank = skipped · e.g. Good · Cried when it was time to leave', value: a.note || '', onChange: ev => setAct(i, { note: ev.target.value }) }),
          (a.note || '').trim() ? h(CodeChips, { r, onReview: () => openReview(date, 'a:' + i) }) : h('div', { className: 'codes' }, h('span', { className: 'muted' }, 'Skipped')))); }),
      h('div', { className: 'row', style: { marginTop: 10 } }, h('span', { className: 'muted' }, 'Add:'), settings.activities.map(n => h('button', { key: n, className: 'chip', onClick: () => updateEntry(date, { activities: [...e.activities, { name: n, when: null, minutes: null, note: '' }] }) }, '+ ' + n)))),

    tab === 'home' && h(Card, { title: 'Day summary & variables' },
      h('label', { className: 'field', htmlFor: 'home' }, 'Home notes',
        h('textarea', { id: 'home', rows: 2, value: e.home, placeholder: 'How was the evening or day at home? (blank = not scored)', onChange: ev => updateEntry(date, { home: Security.sanitizeText(ev.target.value, LIMITS.homeNote) }) })),
      (e.home || '').trim() && h(CodeChips, { r: sc('home'), onReview: () => openReview(date, 'home') }),
      h('div', { className: 'vars', style: { marginTop: 12 } }, vars.map(v => h(VarInput, { key: date + v.id, ds: date, def: v, value: e.vars[v.id],
        onChange: val => { const c = Security.cleanVarValue(v, val); const nv = { ...e.vars }; if (c === null) delete nv[v.id]; else nv[v.id] = c; updateEntry(date, { vars: nv }); } })))),

    tab === 'home' && h(Card, { title: 'Weather', right: 'Zip ' + WEATHER_LOC.zip },
      h('div', { className: 'row' },
        w ? h('span', null, [w.sky, w.high != null ? w.high + '°F' : null, w.rain != null ? w.rain + ' in rain' : null].filter(Boolean).join(' · ')) : h('span', { className: 'muted' }, 'No weather yet'),
        h('button', { className: 'btn sm', style: { marginLeft: 'auto' }, disabled: filling, onClick: () => wx(() => Weather.fetchRange(date, date).then(r => { if (!r[date]) return toast('No weather for that day yet'); updateEntry(date, { weather: r[date] }); toast('Weather filled'); })) }, filling ? 'Filling…' : 'Fill this day'),
        h('button', { className: 'btn sm', disabled: filling, onClick: () => {
          const days = Object.keys(entries).filter(ds => !entries[ds].weather && ds <= todayStr()).sort(); if (!days.length) return toast('Every logged day already has weather');
          wx(() => Weather.fetchRange(days[0], days[days.length - 1]).then(r => { let n = 0; for (const ds of days) if (r[ds]) { updateEntry(ds, { weather: r[ds] }); n++; } toast('Filled ' + n + ' of ' + days.length + ' days'); })); } }, filling ? 'Filling…' : 'Fill all missing days')),
      h('p', { className: 'muted', style: { margin: '6px 0 0' } }, 'Open-Meteo, free, no account. Only the zip\'s coordinates are sent.')),

    h(HistoryLine, { e }));
}

// ── Review dialog: a person decides severity per goal ───────────────────────
function ReviewDialog({ note, onSave, onCancel }) {
  const [sev, setSev] = useState(() => Object.fromEntries(IEP_GOALS.map(g => [g.id, note.goals[g.id] ? note.goals[g.id].severity : null])));
  const [prompts, setPrompts] = useState(() => Object.fromEntries(IEP_GOALS.map(g => [g.id, note.goals[g.id] ? note.goals[g.id].prompts : null])));
  const save = () => {
    const r = { at: new Date().toISOString(), engines: Object.fromEntries(Object.entries(note.engines).filter(([, e]) => e).map(([k, e]) => [k, e.score])) };
    for (const g of IEP_GOALS) if (sev[g.id] !== null) r[g.id] = { severity: sev[g.id], prompts: prompts[g.id] };
    onSave(r);
  };
  const box = useDialog(onCancel), [hid] = useState(dialogId);
  return h('div', { className: 'modal', role: 'dialog', 'aria-modal': true, 'aria-labelledby': hid },
    h('div', { className: 'card wide', ref: box },
      h('h2', { id: hid }, 'Review this note', h('span', { className: 'right' }, fmtDate(note.ds) + ' · ' + note.label)),
      h('p', { style: { margin: '0 0 6px' } }, '“' + note.text + '”'),
      note.why && h('p', { className: 'muted', style: { marginTop: 0 } }, 'Why: ' + note.why + '. Engines: ' + Object.entries(note.engines).filter(([, e]) => e).map(([k, e]) => k + ' ' + fmtTone(e.score)).join(', ')),
      h('table', { className: 'stack' }, h('tbody', null, IEP_GOALS.map(g => h('tr', { key: g.id },
        h('td', null, h('strong', null, g.label)),
        h('td', null, h('div', { className: 'sevpick' },
          h('button', { 'aria-pressed': sev[g.id] === null, onClick: () => setSev({ ...sev, [g.id]: null }) }, 'Not about this'),
          SEVERITY.map(s => h('button', { key: s.v, className: s.kind, 'aria-pressed': sev[g.id] === s.v, onClick: () => setSev({ ...sev, [g.id]: s.v }) }, s.label)))),
        h('td', null, sev[g.id] !== null && h('input', { type: 'number', min: 0, max: 20, style: { width: 70 }, placeholder: 'prompts', value: prompts[g.id] ?? '', 'aria-label': 'Prompts', onChange: e => setPrompts({ ...prompts, [g.id]: Security.clampNum(e.target.value, 0, 20, null) }) })))))),
      h('div', { className: 'row', style: { marginTop: 12, justifyContent: 'flex-end' } },
        h('button', { className: 'btn', onClick: onCancel }, 'Cancel'),
        h('button', { className: 'btn primary', onClick: save }, 'Save decision'))));
}

// ── Goals ───────────────────────────────────────────────────────────────
function IEPView({ status, review, uncat, openDay, openReview, onPreview }) {
  return h(React.Fragment, null,
    h('div', { className: 'row', style: { marginBottom: 8 } }, h('button', { className: 'btn sm', onClick: onPreview }, 'One-page summary'), h('span', { className: 'muted' }, 'School and home side by side, problem or no problem per block, runs, patterns. Preview, then print.')),
    h('p', { className: 'muted', style: { marginTop: 0 } }, 'A goal area is on track when ' + IEP_CRITERION.needed + ' of the last ' + IEP_CRITERION.window + ' chances had no problem. Scored from teacher and parent notes; colors show how hard the miss was.'),
    status.map(g => h('section', { key: g.id, className: 'card' },
      h('div', { className: 'goal' },
        h('div', null, h('strong', null, g.label), h('div', { className: 'muted' }, g.desc)),
        h(Badge, { kind: STATUS[g.status][0] }, STATUS[g.status][1]),
        h('div', { className: 'dots', 'aria-label': 'Last ' + IEP_CRITERION.window + ' chances' },
          Array.from({ length: IEP_CRITERION.window }, (_, i) => {
            const o = g.last[i - (IEP_CRITERION.window - g.last.length)];
            return o ? h('span', { key: i, className: 'dot ' + severityOf(o.success ? 0 : o.severity).kind, title: fmtDate(o.ds) + ' · ' + o.block + ': ' + o.text }, o.success ? '✓' : '✕') : h('span', { key: i, className: 'dot e' });
          })),
        h('div', { className: 'muted', style: { textAlign: 'right' } },
          g.total ? g.hits + ' of last ' + g.last.length + ' · ' + g.rate + '% overall · ' + g.total + ' chances on ' + g.days + ' days' + (g.meanSeverity ? ' · misses avg ' + g.meanSeverity + '/3' : '') : 'No notes scored yet')),
      g.status === 'nodata' && h('p', { className: 'muted', style: { margin: '8px 0 0' } }, 'Flag: fewer than ' + IEP_CRITERION.window + ' scored chances. Ask teachers to mention this goal in their notes.'),
      g.last.length > 0 && h('details', null, h('summary', null, 'Show the notes behind the last ' + g.last.length),
        h('table', null, h('tbody', null, g.last.map((o, i) => h('tr', { key: i },
          h('td', null, fmtDate(o.ds)), h('td', null, o.block), h('td', null, o.text), h('td', null, h(Badge, { kind: severityOf(o.success ? 0 : o.severity).kind }, o.success ? 'Met' : severityOf(o.severity).label))))))))),
    h(Card, { title: 'Notes to review', right: review.length + ' waiting' + (uncat ? ' · ' + uncat + ' uncategorized' : '') },
      uncat > 0 && h('p', { className: 'muted', style: { marginTop: 0 } }, uncat + ' negative note' + (uncat > 1 ? 's name' : ' names') + ' no goal area. They count toward mood but not toward any goal until a person decides.'),
      review.length === 0 ? h('p', { className: 'muted', style: { margin: 0 } }, 'Nothing waiting. Notes land here when the engines disagree, all read neutral, or a problem names no goal.') :
      h('table', { className: 'stack' }, h('tbody', null, review.map(r => h('tr', { key: r.ds + '|' + r.key },
        h('td', null, fmtDate(r.ds)), h('td', null, r.label), h('td', { className: 'grow' }, r.text, h('div', { className: 'muted' }, r.why)),
        h('td', null, !Object.keys(r.goals).length && h(Badge, { kind: Scorer.sentiment(r.score).kind, title: 'Tone only; counted as uncategorized until decided' }, Scorer.sentiment(r.score).label)),
        h('td', { style: { whiteSpace: 'nowrap' } }, h('button', { className: 'btn sm primary', onClick: () => openReview(r.ds, r.key) }, 'Decide'), ' ', h('button', { className: 'btn sm', onClick: () => openDay(r.ds, r.where === 'home' ? 'home' : 'school') }, 'Open day'))))))));
}

// ── Insights ────────────────────────────────────────────────────────────────
const BAND_KIND = { low: '', med: 'warn', high: 'ok' };
const BAND_COLOR = { low: '#9ca3af', med: '#d97706', high: '#15803d' };
const lagLabel = k => k === 0 ? 'same day' : k === 1 ? 'day before' : k + ' days before';
function InsightDetail({ t }) {
  const R = window.Recharts;
  return h('div', null,
    h('div', { className: 'kv' },
      h('b', null, 'Spearman ρ'), h('span', null, t.rho.toFixed(2) + ' on ' + t.n + ' days (' + lagLabel(t.lag) + ')'),
      h('b', null, 'p / q'), h('span', null, t.p.toFixed(3) + ' / ' + t.q.toFixed(3) + (t.sig ? ' · passes the 5% false-discovery check' : ' · not reliable yet')),
      h('b', null, 'Other factors'), h('span', null, t.confound ? 'Drops to ' + t.partial + ' once ' + t.confound.toLowerCase() + ' is held constant, so that may be the real driver' : (t.sig ? 'No other factor explains it away' : '—')),
      h('b', null, 'Lags'), h('span', null, t.lags.map((u, i) => u ? lagLabel(LAGS[i]) + ' ρ ' + u.rho.toFixed(2) + (u.sig ? '*' : '') : lagLabel(LAGS[i]) + ' —').join(' · ')),
      h('b', null, 'Research'), h('span', null, t.direction === 'unexpected' ? 'Unexpected: ' + t.expected.note + '.' : t.direction === 'expected' ? 'As expected: ' + t.expected.note + '.' : 'No established direction for this factor.',
        t.expected.ref && h('div', { className: 'muted' }, REFS[t.expected.ref]))),
    R && h('div', { style: { marginTop: 10 } }, h(R.ResponsiveContainer, { width: '100%', height: 180 },
      h(R.ScatterChart, { margin: { top: 5, right: 10, left: -10, bottom: 14 } },
        h(R.CartesianGrid, { strokeDasharray: '3 3', stroke: 'rgba(128,128,128,.2)' }),
        h(R.XAxis, { dataKey: 'x', type: 'number', name: t.pred.label, tick: { fontSize: 12 }, stroke: '#9ca3af', domain: ['auto', 'auto'], label: { value: t.pred.label + (t.pred.key === 'v_bedtime' ? ' (min after 6 PM)' : ''), position: 'insideBottom', offset: -2, fontSize: 12, fill: '#9ca3af' } }),
        h(R.YAxis, { dataKey: 'y', type: 'number', name: t.out.label, tick: { fontSize: 12 }, stroke: '#9ca3af', domain: [0, 100] }),
        h(R.Tooltip, { formatter: (v, n) => [v, n], labelFormatter: () => '', content: ({ payload }) => payload && payload.length ? h('div', { className: 'card', style: { padding: 8, fontSize: 12 } }, payload[0].payload.date + ': ' + t.pred.label + ' ' + payload[0].payload.x + ', ' + t.out.label + ' ' + payload[0].payload.y) : null }),
        h(R.Scatter, { data: t.points, fill: GOAL_COLORS[t.out.id] || '#2563eb', isAnimationActive: false })))));
}

function InsightsView({ insights, status }) {
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(null);
  const { tests, flags } = insights;
  const shown = (showAll ? tests : tests.filter(t => t.sig)).filter((t, i, arr) => showAll || t.lag === 0 || !arr.some(u => u !== t && u.pred.key === t.pred.key && u.out.id === t.out.id && u.strength >= t.strength));
  const unexpected = tests.filter(t => t.sig && t.direction === 'unexpected');
  const top = insightSentences(insights, 3);
  return h(React.Fragment, null,
    h(Card, { title: 'Top links, in plain words' }, h('ol', { style: { margin: 0, paddingLeft: 20 } }, top.map((l, i) => h('li', { key: i }, l)))),
    (flags.length > 0) && h(Card, { title: 'Not enough data yet' },
      h('ul', { style: { margin: 0, paddingLeft: 18 } }, flags.map(f => h('li', { key: f.goal }, h('strong', null, f.goal), ': ' + f.n + ' days with notes, need ' + MIN_DAYS_FOR_INSIGHT + ' to look for causes.')))),
    unexpected.length > 0 && h(Card, { title: 'Unexpected links', right: 'opposite of what research usually finds' },
      h('ul', { style: { margin: 0, paddingLeft: 18 } }, unexpected.map(t => h('li', { key: t.id }, h('strong', null, t.pred.label + ' → ' + t.out.label), ': ' + t.expected.note + '. Worth a closer look before acting on it.')))),
    h(Card, { title: 'Potential factors', right: h('label', { className: 'row' }, h('input', { type: 'checkbox', checked: showAll, onChange: e => setShowAll(e.target.checked) }), 'Show weak links and every lag') },
      h('p', { className: 'muted', style: { marginTop: 0 } }, 'Strength 0–100. Low 0–30 (or not reliable yet) · Medium 31–69 · High 70–100. Click a row for the detail. Links are not proof of cause.'),
      shown.length === 0 ? h('p', null, 'No reliable links yet. Keep logging; this list updates on its own.') :
      h('table', { className: 'ins' },
        h('thead', null, h('tr', null, h('th', null, 'Factor'), h('th', null, 'Outcome'), h('th', null, 'Strength'), h('th', { className: 'wide-only' }, 'What it means'), h('th', { className: 'wide-only' }, 'Days'))),
        h('tbody', null, shown.flatMap(t => [h('tr', { key: t.id, className: 'click', onClick: () => setOpen(open === t.id ? null : t.id) },
          h('td', null, h('button', { className: 'btn link', style: { padding: 0, textAlign: 'left' }, 'aria-expanded': open === t.id, 'aria-controls': 'ins-' + t.id, onClick: ev => { ev.stopPropagation(); setOpen(open === t.id ? null : t.id); } }, t.pred.label), t.lag ? h('div', { className: 'muted' }, lagLabel(t.lag)) : null), h('td', null, t.out.label),
          h('td', null, h('div', { className: 'row', style: { flexWrap: 'nowrap' } }, h('div', { className: 'meter' }, h('i', { style: { width: t.strength + '%', background: BAND_COLOR[t.band.key] } })), h(Badge, { kind: BAND_KIND[t.band.key] }, t.strength + ' ' + t.band.label))),
          h('td', { className: 'wide-only' }, (t.pred.binary ? t.pred.label : (t.pred.more || 'More') + ' ' + t.pred.label.toLowerCase().replace(/ \(.*\)/, '')) + ' → ' + (t.rho > 0 ? 'better ' : 'worse ') + (t.out.id === 'overall' ? 'overall' : t.out.label.toLowerCase()),
            !t.sig && h('div', { className: 'muted' }, 'Not reliable yet'),
            t.confound && h('div', { className: 'muted' }, 'May be explained by ' + t.confound.toLowerCase()),
            t.direction === 'unexpected' && h('div', null, h(Badge, { kind: 'warn' }, 'Unexpected direction')),
            t.direction === 'expected' && t.sig && h('div', { className: 'muted' }, 'Matches research')),
          h('td', { className: 'wide-only' }, t.n)),
          open === t.id && h('tr', { key: t.id + 'd', className: 'detail' }, h('td', { colSpan: 5 }, h(InsightDetail, { t })))])))));
}

// ── Charts ──────────────────────────────────────────────────────────────────
function ChartsView({ rows, settings }) {
  const R = window.Recharts;
  const [goals, setGoals] = useState(['mood', 'moodSchool', 'moodHome']);
  const [range, setRange] = useState('all');
  const [days, setDays] = useState('all');   // all | school | weekend
  const cut = range === 'all' ? '' : addDays(todayStr(), range === '2w' ? -14 : -28);
  const vars = settings.variables.filter(v => v.active);   // every active variable gets a chart; a new one appears here on its own
  // Right axis (minutes): time-of-day variables as minutes late (+) or early (−) against the target bedtime; durations in minutes or hours at their real value. Counts and yes/no keep their own charts below.
  const series = ['mood', 'moodSchool', 'moodHome'];   // the top chart is mood only; every variable has its own chart below
  const target = bedtimeMinutes(settings.targetBedtime || '19:30');
  const base = useMemo(() => rows.filter(r => days === 'all' || (days === 'weekend' ? r.weekend : r.school)), [rows, days]);
  const smoothed = useMemo(() => {
    const out = base.map(r => ({ ...r }));
    for (const k of [...series, ...vars.map(v => 'v_' + v.id)]) { const sm = rollingMean(out, k, days === 'all' ? ROLLING_DAYS : ROLLING_DAYS * 2); out.forEach((r, i) => { r[k + '_s'] = sm[i]; }); }
    return out;
  }, [base, settings, days]);
  if (!R) return h(Card, null, 'Charts library did not load (offline?).');
  const data = smoothed.filter(r => r.ds >= cut);
  const axis = { stroke: '#9ca3af', fontSize: 12 };
  const PAL = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];   // themed: light and dark values in the stylesheet
  const nameOf = k => k === 'mood' ? 'Mood (all notes)' : k === 'moodSchool' ? 'Mood at school' : k === 'moodHome' ? 'Mood at home' : goalLabel(k);
  const colorOf = k => k === 'mood' ? 'var(--ink)' : k === 'moodSchool' ? 'var(--c1)' : k === 'moodHome' ? 'var(--c2)' : 'var(--c4)';
  // Quiet tooltip: date plus the averaged lines only, no cursor line
  const Quiet = ({ active, payload, label, fmt }) => active && payload && payload.length ? h('div', { className: 'qt' }, h('b', null, label), payload.filter(p => String(p.dataKey).endsWith('_s') && p.value != null).map(p => h('div', null, p.name.replace(/ \(\d+-day avg\)$/, '') + ': ' + (fmt ? fmt(p.value) : Math.round(p.value))))) : null;
  const pair = (k, color, yAxisId) => [
    h(R.Line, { key: k, yAxisId, type: 'linear', dataKey: k, name: nameOf(k) + ' (daily)', stroke: color, strokeWidth: 1, strokeOpacity: 0.3, dot: false, connectNulls: false, isAnimationActive: false }),
    h(R.Line, { key: k + '_s', yAxisId, type: 'linear', dataKey: k + '_s', name: nameOf(k) + ' (' + ROLLING_DAYS + '-day avg)', stroke: color, strokeWidth: 2.5, dot: false, connectNulls: true, isAnimationActive: false })];
  const yAxisFor = v => v.type === 'yesno' ? { domain: [0, 1], ticks: [0, 1], tickFormatter: x => x ? 'Yes' : 'No' } : v.type === 'choice' ? { domain: [0, Math.max(1, v.options.length - 1)], ticks: v.options.map((_, i) => i), tickFormatter: i => v.options[i] || '' } : {};
  const unitFor = v => v.unit ? ' (' + v.unit + ')' : v.type === 'time' ? ' (minutes after 6 PM)' : '';
  return h(React.Fragment, null,
    h('div', { className: 'row', style: { marginBottom: 12 } }, ['2w', '4w', 'all'].map(r => h('button', { key: r, className: 'chip', 'aria-pressed': range === r, onClick: () => setRange(r) }, r === 'all' ? 'All' : r === '2w' ? '2 weeks' : '4 weeks')),
      h('span', { className: 'muted', style: { margin: '0 6px' } }, '·'),
      [['all', 'All days'], ['school', 'School days'], ['weekend', 'Weekends only']].map(([k, l]) => h('button', { key: k, className: 'chip', 'aria-pressed': days === k, onClick: () => setDays(k) }, l)),
      h('span', { className: 'muted' }, 'Bold line = ' + (days === 'all' ? ROLLING_DAYS : ROLLING_DAYS * 2) + '-day centered average; faint line = each day')),
    h(Card, { title: 'Mood, 0–100', right: '50 is neutral, higher is better. Average tone of the day\'s notes' },
      h('div', { className: 'row', style: { marginBottom: 8 } }, series.map(id => h('button', { key: id, className: 'chip', 'aria-pressed': goals.includes(id),
        onClick: () => setGoals(goals.includes(id) ? goals.filter(x => x !== id) : [...goals, id]) }, h('span', { style: { color: colorOf(id) } }, '● '), nameOf(id)))),
      h(R.ResponsiveContainer, { width: '100%', height: 260 },
        h(R.LineChart, { data, margin: { top: 5, right: 10, left: 8, bottom: 0 } },
          h(R.CartesianGrid, { strokeDasharray: '3 3', stroke: 'rgba(128,128,128,.2)' }),
          h(R.XAxis, { dataKey: 'date', tick: axis, stroke: '#9ca3af' }),
          h(R.YAxis, { yAxisId: 'left', domain: [0, 100], ticks: [0, 20, 40, 60, 80, 100], tick: axis, stroke: '#9ca3af', width: 56, tickFormatter: y => y === 100 ? 'better' : y === 0 ? 'worse' : y === 50 ? 'neutral' : y }),
          h(R.ReferenceArea, { yAxisId: 'left', y1: 40, y2: 60, fill: 'var(--band)', stroke: 'none', label: { value: 'neutral 40–60', position: 'insideTopLeft', fill: '#9ca3af', fontSize: 11 } }),
          h(R.ReferenceLine, { yAxisId: 'left', y: 50, stroke: '#9ca3af', strokeDasharray: '4 4' }),
          h(R.Tooltip, { content: h(Quiet), cursor: false, isAnimationActive: false }),
          goals.flatMap(g => pair(g, colorOf(g), 'left'))))),
    vars.map(v => h(Card, { key: v.id, title: v.label + unitFor(v), right: data.some(r => r['v_' + v.id] != null) ? null : 'no values yet' },
      h(R.ResponsiveContainer, { width: '100%', height: 140 },
        h(R.LineChart, { data, margin: { top: 5, right: 10, left: v.type === 'choice' ? 20 : -20, bottom: 0 } },
          h(R.CartesianGrid, { strokeDasharray: '3 3', stroke: 'rgba(128,128,128,.2)' }),
          h(R.XAxis, { dataKey: 'date', tick: axis, stroke: '#9ca3af' }), h(R.YAxis, { tick: axis, stroke: '#9ca3af', ...yAxisFor(v) }),
          v.type === 'time' && h(R.ReferenceLine, { y: target, stroke: 'var(--c3)', strokeDasharray: '2 4', label: { value: 'target ' + (settings.targetBedtime || '19:30'), position: 'insideTopRight', fill: '#9ca3af', fontSize: 11 } }),
          h(R.Tooltip, { content: h(Quiet, { fmt: x => v.type === 'yesno' ? (x >= 0.5 ? 'Yes' : 'No') : v.type === 'choice' ? (v.options[Math.round(x)] || Math.round(x * 10) / 10) : Math.round(x * 10) / 10 }), cursor: false, isAnimationActive: false }), ...pair('v_' + v.id, 'var(--c1)'))))));
}

// ── Settings ────────────────────────────────────────────────────────────────
// Gives every bare <input>/<select> in a rendered cell an accessible name ("Type for Snack"), so screen readers and axe know what the box is
function nameControls(node, name) {
  if (Array.isArray(node)) return node.map(n => nameControls(n, name));
  if (!node || typeof node !== 'object' || !node.type) return node;
  if ((node.type === 'input' || node.type === 'select') && !node.props['aria-label'] && !node.props.id) return React.cloneElement(node, { 'aria-label': name });
  if (node.props && node.props.children) return React.cloneElement(node, {}, nameControls(node.props.children, name));
  return node;
}
function ListEditor({ title, items, onChange, columns, makeNew, note, softRemove }) {
  const set = (i, patch) => onChange(items.map((x, j) => j === i ? { ...x, ...patch } : x));
  const shown = items.map((it, i) => [it, i]).filter(([it]) => !it.removed), removed = items.map((it, i) => [it, i]).filter(([it]) => it.removed);
  return h(Card, { title, right: items.filter(x => x.active).length + ' active' },
    note && h('p', { className: 'muted', style: { marginTop: 0 } }, note),
    h('table', { className: 'stack' },
      h('thead', null, h('tr', null, columns.map(c => h('th', { key: c.label }, c.label)), h('th', null, 'Active'), h('th', null, h('span', { className: 'sr-only' }, 'Actions')))),
      h('tbody', null, shown.map(([it, i]) => { const rowName = it.label || ('new row ' + (i + 1)); return h('tr', { key: it.id },
        columns.map(c => h('td', { key: c.label }, nameControls(c.render(it, p => set(i, p)), c.label + ' for ' + rowName))),
        h('td', null, h('label', null, h('input', { type: 'checkbox', checked: it.active, onChange: e => set(i, { active: e.target.checked }) }), h('span', { className: 'sr-only' }, 'Active: ' + rowName))),
        h('td', null, !it.builtin && h('button', { className: 'btn sm danger', 'aria-label': 'Remove ' + it.label, onClick: () => confirm('Remove "' + it.label + '" from the list? Its saved values are kept and it can be restored.') && (softRemove ? set(i, { removed: true, active: false }) : onChange(items.filter((_, j) => j !== i))) }, 'Remove'))); }))),
    h('button', { className: 'btn', style: { marginTop: 10 }, onClick: () => onChange([...items, makeNew(items.map(x => x.id))]) }, '+ Add'),
    removed.length > 0 && h('details', null, h('summary', null, removed.length + ' removed (data kept)'),
      removed.map(([it, i]) => h('div', { key: it.id, className: 'row', style: { marginTop: 4 } }, it.label, h('button', { className: 'btn sm', onClick: () => set(i, { removed: false, active: true }) }, 'Restore')))));
}

function PlanEditor({ day, rows, activities, onChange }) {
  const set = (i, patch) => onChange(rows.map((r, j) => j === i ? Security.cleanPlanRow({ ...r, ...patch }) : r).filter(Boolean));
  return h('div', { style: { marginBottom: 10 } },
    h('strong', null, day),
    rows.map((r, i) => h('div', { key: i, className: 'row', style: { marginTop: 6 } },
      h('select', { value: r.name, 'aria-label': 'Activity', onChange: e => set(i, { name: e.target.value }) }, [...new Set([r.name, ...activities])].map(n => h('option', { key: n }, n))),
      h('select', { value: r.when || '', 'aria-label': 'Time of day', onChange: e => set(i, { when: e.target.value || null }) }, h('option', { value: '' }, 'Time of day'), TIMES_OF_DAY.map(t => h('option', { key: t }, t))),
      h('input', { type: 'number', style: { width: 80 }, placeholder: 'min', 'aria-label': 'Minutes for ' + r.name, value: r.minutes ?? '', onChange: e => set(i, { minutes: e.target.value }) }),
      h('button', { className: 'btn sm', 'aria-label': 'Remove ' + r.name, onClick: () => onChange(rows.filter((_, j) => j !== i)) }, '×'))),
    h('button', { className: 'btn sm', style: { marginTop: 6 }, onClick: () => onChange([...rows, { name: activities[0] || 'Activity', when: null, minutes: null }]) }, '+ Add'));
}

function CompareCard({ settings, notes, toast }) {
  const [state, setState] = useState({ running: false, progress: '', result: null });
  const pool = useMemo(() => {
    const withHuman = notes.filter(n => n.human), rest = notes.filter(n => !n.human);
    return [...withHuman, ...rest].slice(0, 40).map(n => ({ text: n.text, ctx: { kind: n.kind, label: n.label }, human: n.humanReview || null, local: n.score }));
  }, [notes]);
  const run = async () => {
    if (settings.onlineEngine !== 'claude' || !settings.apiKey) return toast('Select Claude as the online engine and enter its key first');
    setState({ running: true, progress: 'Starting…', result: null });
    try {
      const r = await Scorer.compareModels(pool, settings.apiKey, CLAUDE_MODELS.map(m => m.id), (m, i, n) => setState(s => ({ ...s, progress: m + ' ' + i + '/' + n })));
      setState({ running: false, progress: '', result: r });
    } catch (e) { setState({ running: false, progress: '', result: null }); toast(e.message); }
  };
  const est = m => { const mm = CLAUDE_MODELS.find(x => x.id === m); return (CLAUDE_TOKENS_PER_NOTE.input * mm.inPerM + CLAUDE_TOKENS_PER_NOTE.output * mm.outPerM) / 1e6; };
  const r = state.result;
  return h(Card, { title: 'Compare models on your notes', right: pool.length + ' notes (' + pool.filter(n => n.human).length + ' decided by a person)' },
    h('p', { className: 'muted', style: { marginTop: 0 } }, 'Runs both models on the same notes and reports agreement, speed and real token cost. Both calls are billed to your key; the run costs roughly $' + (pool.length * (est(CLAUDE_MODELS[0].id) + est(CLAUDE_MODELS[1].id))).toFixed(2) + '.'),
    h('div', { className: 'row' }, h('button', { className: 'btn', disabled: state.running || !pool.length || settings.onlineEngine !== 'claude' || !settings.apiKey, onClick: run }, state.running ? 'Running… ' + state.progress : 'Run comparison'),
      (settings.onlineEngine !== 'claude' || !settings.apiKey) && h('span', { className: 'muted' }, 'Claude models only; needs Claude selected above with a key.')),
    r && h('table', { style: { marginTop: 10 } },
      h('thead', null, h('tr', null, h('th', null, 'Model'), h('th', null, 'Agrees with a person'), h('th', null, 'Agrees with local engines'), h('th', null, 'Avg time'), h('th', null, 'Cost per note'), h('th', null, 'Errors'))),
      h('tbody', null, CLAUDE_MODELS.map(m => { const x = r[m.id]; const cost = (x.inTok * m.inPerM + x.outTok * m.outPerM) / 1e6 / Math.max(1, x.n);
        return h('tr', { key: m.id }, h('td', null, m.label), h('td', null, x.humanN ? Math.round(100 * x.agreeHuman / x.humanN) + '% of ' + x.humanN : 'no decisions by a person yet'),
          h('td', null, x.n ? Math.round(100 * x.agreeLocal / x.n) + '%' : '—'), h('td', null, x.n ? Math.round(x.ms / x.n) + ' ms' : '—'), h('td', null, x.n ? '$' + cost.toFixed(4) : '—'), h('td', null, x.errors + (x.lastError ? ' (' + x.lastError + ')' : ''))); }))),
    r && r.pairAgree !== null && h('p', { className: 'muted' }, 'The two models agree with each other on ' + r.pairAgree + '% of notes.'));
}

// ── Shared storage card (Supabase): account, shared log, status
function SharedStorageCard({ shared, password, toast, onExport, onEraseLocal, onPassword, localDays = [] }) {
  const [wiping, setWiping] = useState(false);
  const [email, setEmail] = useState(''), [pw, setPw] = useState(''), [name, setName] = useState(''), [code, setCode] = useState(''), [busy, setBusy] = useState(false);
  const st = shared.state;
  const [err, setErr] = useState(null);   // inline, persistent error under the step it belongs to (sign-in, join, create)
  // Supabase's built-in email sender allows 2 emails per hour per project, so the second sign-up (with "Confirm email" on) is refused
  const friendly = m => /invalid login credentials/i.test(m) ? 'Email or account password is wrong.'
    : /email rate limit/i.test(m) ? 'The hosting company sends at most 2 sign-up emails per hour. Ask the owner of the log to add you (Supabase → Authentication → Users → Add user, with "Auto Confirm User" on), then use Sign in here; or try again in an hour.'
    : /rate limit/i.test(m) ? 'Too many attempts; wait a few minutes and try again.'
    : /already registered|already exists/i.test(m) ? 'This email already has an account: use Sign in.'
    : m;
  const go = async (fn, okMsg, where) => { setBusy(true); setErr(null); try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); return true; } catch (e) { if (where) setErr({ where, msg: friendly(e.message) }); else toast(e.message); return false; } finally { setBusy(false); } };
  const errLine = where => err && err.where === where && h('p', { role: 'alert', style: { color: 'var(--bad)', margin: '6px 0 0' } }, (where === 'join' ? 'Could not join: ' : where === 'create' ? 'Could not create: ' : where === 'adopt' ? 'Could not change: ' : 'Could not sign in: ') + err.msg);
  const body = () => {
    if (shared.kind === 'local') return h('p', { className: 'muted', style: { margin: 0 } }, 'This build keeps data in this browser only. A shared build needs a config.json with the Supabase project URL and anon key (see tracker-app/README.md), then everyone opens the same web page.');
    if (st.status === 'resuming') return h('p', { className: 'muted', style: { margin: 0 } }, 'Reconnecting to your shared log…');
    const signedIn = !!st.user, hasVault = signedIn && !!st.vault;
    // Three steps, always visible: the current one is bold, done ones show a check, later ones are shown but disabled (never hidden)
    if (!hasVault) {
      const step = (n, done, active, title, children) => h('div', { style: { marginTop: 10, opacity: done || active ? 1 : 0.75 } },
        h('div', { style: { fontWeight: active ? 700 : 500 } }, (done ? '✓ ' : n + ' ') + title), children);
      return h(React.Fragment, null,
        h('p', { className: 'muted', style: { marginTop: 0 } }, 'To use the shared log on this device:'),
        step(1, !!password, !password, 'Data password — the same one everyone on this log uses. It scrambles every note before it leaves this device.',
          h('div', { className: 'row', style: { marginTop: 4 } }, password ? h('button', { className: 'btn sm', onClick: () => onPassword('change') }, 'Change') : h('button', { className: 'btn primary', onClick: () => onPassword('set') }, 'Enter the data password'))),
        step(2, signedIn, !!password && !signedIn, signedIn ? 'Signed in as ' + st.user.email : 'Sign in — your email and your account password (yours only; it can differ from the data password).',
          !signedIn && h(React.Fragment, null,
            st.expired && h('p', { role: 'alert', style: { color: 'var(--bad)', margin: '4px 0' } }, 'Your sign-in has expired. Sign in again with your email and account password. Nothing is lost: notes you added on this device upload at the next sync.'),
            h('div', { className: 'row', style: { marginTop: 4 } },
              h('input', { type: 'email', className: 'grow', placeholder: 'Email', 'aria-label': 'Email', autoComplete: 'username', disabled: !password, value: email, onChange: e => setEmail(e.target.value.trim().slice(0, 120)) }),
              h('input', { type: 'password', className: 'grow', placeholder: 'Account password', 'aria-label': 'Account password', autoComplete: 'current-password', disabled: !password, value: pw, onChange: e => setPw(e.target.value.slice(0, 200)) }),
              h('button', { className: 'btn primary', disabled: !password || busy || !email || pw.length < 8, onClick: () => go(() => shared.signIn(email, pw), 'Signed in', 'signin') }, 'Sign in'),
              h('button', { className: 'btn', disabled: !password || busy || !email || pw.length < 8, onClick: () => go(() => shared.signUp(email, pw), r => r === 'confirm-email' ? 'Check your email for a confirmation link, then sign in' : 'Account created', 'signin') }, 'Create account')),
            pw && pw.length < 8 && h('p', { className: 'muted', style: { margin: '4px 0 0' } }, 'Account password: at least 8 characters.'),
            errLine('signin'))),
        step(3, false, signedIn, 'Join code — from the person who owns the log. Skip this if you already belong to a log.',
          h(React.Fragment, null,
            h('div', { className: 'row', style: { marginTop: 4 } },
              h('input', { className: 'grow', placeholder: 'Join code', 'aria-label': 'Join code', disabled: !signedIn || !password, value: code, onChange: e => setCode(e.target.value.replace(/[^a-z0-9]/gi, '').slice(0, 20)) }),
              h('button', { className: 'btn primary', disabled: !signedIn || !password || busy || code.length < 6, onClick: () => go(() => shared.joinVault(code), 'Joined', 'join') }, 'Join'),
              h('button', { className: 'btn', disabled: !signedIn || busy, onClick: () => go(() => shared.listVaults().then(v => { if (!v.length) toast('You are not on any shared log yet. Create one or enter a join code.'); })) }, 'Show my shared logs')),
            errLine('join'),
            signedIn && st.vaults.length > 0 && h('div', { className: 'row', style: { marginTop: 6 } }, h('span', { className: 'muted' }, 'Your shared logs:'), st.vaults.map(v => h('button', { key: v.id, className: 'chip', onClick: () => go(() => shared.chooseVault(v), 'Using ' + v.name) }, v.name))),
            signedIn && h('details', { style: { marginTop: 8 } }, h('summary', { className: 'muted' }, 'Start a new shared log instead (you become its owner)'),
              h('div', { className: 'row', style: { marginTop: 6 } },
                h('input', { className: 'grow', placeholder: 'Name for the new shared log, e.g. Rhea 2026-27', 'aria-label': 'Name for the new shared log', disabled: !password, value: name, onChange: e => setName(Security.sanitizeText(e.target.value, 60)) }),
                h('button', { className: 'btn', disabled: !password || busy || !name.trim(), onClick: () => go(() => shared.createVault(name.trim()), 'Shared log created', 'create') }, 'Create')),
              errLine('create')),
            signedIn && h('div', { style: { marginTop: 8 } }, h('button', { className: 'btn link', disabled: busy, onClick: () => go(() => shared.signOut(), 'Signed out') }, 'Sign out')))));
    }
    return h(React.Fragment, null,
      h('div', { className: 'kv' },
        h('span', null, 'Shared log'), h('strong', null, st.vault.name + (st.vault.role === 'owner' ? ' (you own it)' : '')),
        h('span', null, 'Signed in as'), h('span', null, st.user.email),
        st.vault.join_code && h('span', null, 'Join code'), st.vault.join_code && h('code', null, st.vault.join_code),
        h('span', null, 'Last sync'), h('span', null, st.error ? h('span', { role: 'alert', style: { color: 'var(--bad)' } }, st.error) : st.last ? st.last.toLocaleString() : 'Not yet')),
      st.needsSchema && h('details', { className: 'muted', style: { marginBottom: 8 } }, h('summary', null, 'For the person who set this up'), 'Run supabase/schema-v4.sql once in the Supabase SQL Editor, then reload.'),
      // The log remembers the data password it was created with. If other devices are told "not this shared log's data password" even though
      // they typed what the owner uses, the owner can make their current password the log's password from here.
      st.vault.role === 'owner' && h('details', { className: 'muted', style: { marginBottom: 8 } }, h('summary', null, 'Others get "not this shared log\'s data password"?'),
        h('p', { style: { margin: '6px 0' } }, 'The log checks against the data password it was created with. If that is no longer the one you use, make this device\'s data password the log\'s password: every day on this device is re-uploaded with it, and everyone else must use this same password. Days that only exist on other devices become unreadable until those devices sync with the new password.'),
        h('button', { className: 'btn', disabled: busy || !password, onClick: () => { if (!confirm('Make this device\'s data password the shared log\'s data password? Everyone else must then use the same password.')) return; go(() => shared.adoptPassword(), n => 'Done: ' + n + ' day(s) will be re-uploaded with this password', 'adopt'); } }, 'Use this device\'s data password for the log'),
        errLine('adopt')),
      Array.isArray(st.bad) && st.bad.length > 0 && (() => {
        const days = st.bad.filter(x => x !== 'settings'), haveLocal = days.filter(ds => localDays.includes(ds)), missing = days.filter(ds => !localDays.includes(ds));
        return h('div', { style: { border: '1px solid var(--warn)', borderRadius: 8, padding: 10, margin: '8px 0' } },
          h('p', { style: { color: 'var(--warn)', fontWeight: 600, margin: '0 0 4px' } }, 'Could not be read with the current data password: ' + (days.length ? days.map(ds => fmtDate(ds)).join(', ') : '') + (st.bad.includes('settings') ? (days.length ? ' and ' : '') + 'the shared settings' : '') + '.'),
          h('p', { className: 'muted', style: { marginTop: 0 } }, 'They were saved by a device whose data password differs from yours. Either change your password under Data & privacy to the one that device used, or overwrite the shared copies from this device.' + (missing.length ? ' This device has no copy of ' + missing.map(ds => fmtDate(ds)).join(', ') + '; a device that has them can overwrite from there.' : '')),
          h('div', { className: 'row' },
            (haveLocal.length > 0 || st.bad.includes('settings')) && h('button', { className: 'btn', disabled: busy, onClick: () => { shared.overwriteDays(st.bad); toast('Uploading ' + (haveLocal.length ? haveLocal.length + ' day(s)' : '') + (st.bad.includes('settings') ? (haveLocal.length ? ' and ' : '') + 'settings' : '') + ' from this device at the next sync'); setTimeout(() => go(() => shared.run()), 3500); } }, 'Overwrite from this device' + (haveLocal.length ? ' (' + haveLocal.length + ' day' + (haveLocal.length > 1 ? 's' : '') + ')' : '')),
            h('button', { className: 'btn link', onClick: () => onPassword('change') }, 'Change my data password'))); })(),
      st.vault.join_code && h('p', { className: 'muted' }, 'Give the join code and the data password to each teacher or parent. Keep both private: together they open the log.'),
      h('div', { style: { marginTop: 8 } }, h('div', { className: 'row' }, h('strong', null, 'People on this log'), h('button', { className: 'btn sm', disabled: busy, onClick: () => go(() => shared.listMembers()) }, st.members ? 'Refresh' : 'Show')),
        st.membersError ? h('p', { role: 'alert', style: { color: 'var(--bad)' } }, 'Could not load the list: ' + st.membersError)
          : st.members === undefined ? h('p', { className: 'muted' }, 'Press Show to list the people on this log.')
          : !st.members.length ? h('p', { className: 'muted' }, 'Only you are listed so far.')
          : h('table', null, h('tbody', null, st.members.map(m => h('tr', { key: m.email }, h('td', null, m.email + (m.email === st.user.email ? ' (you)' : '')), h('td', null, m.role), h('td', { className: 'muted' }, m.joined_at ? 'joined ' + new Date(m.joined_at).toLocaleDateString() : ''))))),
        h('p', { className: 'muted', style: { marginBottom: 0 } }, 'To add someone yourself: Supabase → Authentication → Users → Invite user. They get an email, click the link, land here, choose an account password, then set the data password and enter the join code. Or they create their own account on this card.')),
      h('div', { className: 'row' },
        h('button', { className: 'btn', disabled: busy, onClick: () => go(() => shared.run(), 'Synced') }, 'Sync now'),
        h('button', { className: 'btn', disabled: busy, onClick: () => go(() => shared.chooseVault(null)) }, 'Switch shared log'),
        h('button', { className: 'btn link', disabled: busy, onClick: () => go(() => shared.signOut(), 'Signed out on this device') }, 'Sign out')),
      st.vault.role === 'owner' && h('div', { style: { marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' } },
        h('button', { className: 'btn danger', disabled: busy, onClick: () => setWiping(true) }, 'Delete shared log…'),
        h('span', { className: 'muted', style: { marginLeft: 8 } }, 'Removes every note on the server for everyone. "Erase all data" above only clears this browser.')),
      wiping && h(WipeDialog, { name: st.vault.name, onExport, onCancel: () => setWiping(false), onConfirm: async () => {
        setWiping(false);
        const ok = await go(() => shared.wipe(), n => 'Shared log deleted on the server (' + n + ' day(s) removed)');
        if (ok && confirm('Also erase the copy in this browser?\n\nIf you keep it, the next sync uploads it again and the shared log fills back up from this device.')) onEraseLocal();
      } }));
  };
  return h(Card, { title: 'Shared storage', right: shared.kind === 'local' ? h(Badge, null, 'Not in this build') : h(Badge, { kind: st.status === 'ready' ? (st.error ? 'bad' : 'ok') : '' }, st.status === 'ready' ? (st.error ? 'Problem' : 'On') : 'Off') },
    h('p', { className: 'muted', style: { marginTop: 0 } }, 'Lets several people log from different computers. Everything is encrypted in the browser with the shared password before it is uploaded; the hosting company only ever stores ciphertext. This browser stays the offline copy. Newest edit of a day wins.'),
    body());
}

function SettingsView({ settings, setSettings, password, onExport, onImport, onPassword, onReset, onErase, notes, toast, shared, engineStatus, entries, importError, dismissImportError, importBusy }) {
  const fileRef = useRef(null);
  const upd = patch => setSettings(s => ({ ...s, ...patch, _u: new Date().toISOString() }));   // functional: a sync commit in between is not overwritten
  const [newAct, setNewAct] = useState('');
  const [testing, setTesting] = useState(false);
  const txt = (val, on, w) => h('input', { value: val, style: { width: w || '100%' }, onChange: e => on(Security.sanitizeText(e.target.value, LIMITS.label)) });
  return h(React.Fragment, null,
    h(Card, { title: 'Data & privacy' },
      h('p', { className: 'muted', style: { marginTop: 0 } }, 'Notes are saved in this browser. Export a file to hand to a teacher or parent, who then imports it. ',
        password ? 'Data password is ON: notes, exports and uploads are scrambled (AES-256).' : 'Data password is OFF: notes are stored unscrambled in this browser.'),
      h('div', { className: 'row' },
        h('button', { className: 'btn primary', onClick: onExport }, 'Export file'),
        h('button', { className: 'btn', disabled: importBusy, onClick: () => fileRef.current.click() }, importBusy ? 'Opening file…' : 'Import file'),
        h('input', { ref: fileRef, type: 'file', accept: '.json,application/json', hidden: true, disabled: importBusy, onChange: e => { onImport(e.target.files[0]); e.target.value = ''; } }),
        h('button', { className: 'btn', onClick: () => onPassword(password ? 'change' : 'set') }, password ? 'Change data password' : 'Set data password'),
        password && h('button', { className: 'btn', onClick: () => onPassword('remove') }, 'Remove data password')),
      importError && h('p', { role: 'alert', style: { color: 'var(--bad)', margin: '8px 0 0' } }, 'Import failed: ' + importError, ' ', h('button', { className: 'btn sm', onClick: dismissImportError }, 'Dismiss')),
      h('div', { className: 'row', style: { marginTop: 10 } },
        h('button', { className: 'btn', onClick: onReset }, 'Reload sample data'),
        h('button', { className: 'btn danger', onClick: onErase }, 'Erase all data'))),
    h(SharedStorageCard, { shared, password, toast, onExport, onEraseLocal: () => onErase(true), onPassword, localDays: Object.keys(entries || {}) }),
    h(Card, { title: 'Student' }, h('div', { className: 'row', style: { gap: 16, alignItems: 'flex-end' } }, h('label', { className: 'field' }, 'Name shown in the header', txt(settings.childName, v => upd({ childName: v }), 240)),
      h('label', { className: 'field' }, 'Target bedtime (charts show minutes early or late against it)', h('input', { type: 'time', value: settings.targetBedtime || '19:30', onChange: e => Security.isTime(e.target.value) && upd({ targetBedtime: e.target.value }) })))),
    h(Card, { title: 'Note scoring engines', right: h(Badge, { kind: 'ok' }, notes.length + ' notes scored · no key needed') },
      h('p', { className: 'muted', style: { marginTop: 0 } }, 'Scoring is automatic: every note is scored the moment it is typed or loaded by each engine that is on, then reconciled (weights in brackets). The three local engines run offline in this file and need no key or internet. One online model can be added on top; only one can be selected at a time.'),
      h('div', { className: 'row' }, ENGINES.filter(e => e.local).map(e => h('label', { key: e.id, className: 'row', style: { marginRight: 12 } },
        h('input', { type: 'checkbox', checked: settings.engines[e.id] !== false, onChange: ev => upd({ engines: { ...settings.engines, [e.id]: ev.target.checked } }) }), e.label + ' (' + e.weight + ')'))),
      h('div', { className: 'row', style: { marginTop: 10 }, role: 'radiogroup', 'aria-label': 'Online engine' }, h('span', { className: 'muted' }, 'Online engine (0.6):'),
        [['none', 'None (offline only)'], ...Object.entries(ONLINE).map(([id, o]) => [id, o.label])].map(([id, label]) => h('label', { key: id, className: 'row', style: { marginRight: 12 } },
          h('input', { type: 'radio', name: 'online', checked: (settings.onlineEngine || 'none') === id, onChange: () => upd({ onlineEngine: id, onlineVerified: false }) }), label))),
      settings.onlineEngine && settings.onlineEngine !== 'none' && (() => { const id = settings.onlineEngine, o = ONLINE[id], key = settings[o.keyField] || '', model = settings[o.modelField];
        const cost = m => m.inPerM == null ? 'price not published' : '~$' + ((CLAUDE_TOKENS_PER_NOTE.input * m.inPerM + CLAUDE_TOKENS_PER_NOTE.output * m.outPerM) / 1e6).toFixed(4) + '/note';
        return h('div', { className: 'row', style: { marginTop: 10 } },
          h('input', { type: 'password', autoComplete: 'off', className: 'grow', 'aria-label': o.label + ' API key', placeholder: 'Paste the ' + o.label + ' key here', value: key, onChange: e => upd({ [o.keyField]: Security.sanitizeText(e.target.value, 200).trim(), onlineVerified: false }) }),
          h('select', { value: model, 'aria-label': 'Model', onChange: e => upd({ [o.modelField]: e.target.value, onlineVerified: false }) }, o.models.map(m => h('option', { key: m.id, value: m.id }, m.label + ' · ' + cost(m)))),
          h('button', { className: 'btn', disabled: !key || testing, onClick: () => { if (testing) return; if (!settings.onlineAck && !confirm('Send notes to ' + (id === 'gemini' ? 'Google' : 'Anthropic') + ' for scoring? When this is on, the text of each note and its block name (for example \'Reading\') are sent to the company you chose, from this device, using your key. The student\'s name is not sent. Notes are scored offline on this device either way; the online model only adds a second opinion. You can turn this off at any time in Settings.')) return; if (!settings.onlineAck) upd({ onlineAck: true }); setTesting(true); Scorer.online('Good', { kind: 'lesson', label: 'UFLI' }, settings).then(r => { engineStatus.ok(r.ms); upd({ onlineVerified: true }); toast('OK: ' + model + ' answered in ' + r.ms + ' ms. Online scoring is on.'); }).catch(e => { if (e.status === 429) { engineStatus.waiting(0, (e.retryAfter || 30) * 1000, true); upd({ onlineVerified: true }); toast('Key accepted, but ' + o.label + ' is rate limiting right now. Scoring will retry on its own.'); } else { engineStatus.fail(e.message); upd({ onlineVerified: false }); toast('Failed: ' + e.message); } }).finally(() => setTesting(false)); } }, testing ? 'Testing…' : 'Test ' + id.charAt(0).toUpperCase() + id.slice(1) + ' key'),
          h('span', { style: { width: '100%' } }, h(Badge, { kind: engineStatus.state === 'ok' ? 'ok' : engineStatus.state === 'error' ? 'bad' : 'warn' }, engineStatus.state === 'ok' ? 'Key works' : engineStatus.state === 'limited' ? 'Key accepted · rate limited, retrying' : engineStatus.state === 'error' ? 'Failed' : 'Not tested yet'), ' ', h('span', { className: 'muted' }, engineStatus.msg + (engineStatus.at ? ' · ' + engineStatus.at.toLocaleTimeString() : ''))),
          h('span', { className: 'muted', style: { width: '100%' } }, 'The key stays in this browser and is never exported or shared.'),
          id === 'gemini' && h('span', { className: 'muted', style: { width: '100%' } }, 'Gemini support is written from Google\'s docs and not yet tried with a live key; use the test button and tell me what it says.'));
      })(),
      h('div', { className: 'row', style: { marginTop: 10 } },
        h('button', { className: 'btn', onClick: () => { _scoreCache.clear(); upd({ engines: { ...settings.engines } }); toast('Re-scored ' + notes.length + ' notes with: ' + ENGINES.filter(e => e.local ? settings.engines[e.id] !== false : (settings.onlineEngine === e.id && settings[ONLINE[e.id].keyField])).map(e => e.label).join(', ')); } }, 'Re-score all notes now'),
        h('span', { className: 'muted' }, 'Not normally needed; scoring already happens as you type. Notes a person has decided on are never changed by re-scoring.'))),
    h(CompareCard, { settings, notes, toast }),
    h(ListEditor, { title: 'Daily variables', items: settings.variables, onChange: v => upd({ variables: v }), softRemove: true,
      note: 'Logged on the Home card every day, for any date, past ones included. New ones go at the end and get their own chart. Inactive or removed ones are hidden but their data is never deleted.',
      columns: [
        { label: 'Name', render: (it, set) => txt(it.label, v => set({ label: v })) },
        { label: 'Type', render: (it, set) => h('select', { value: it.type, onChange: e => set({ type: e.target.value, options: it.options || ['Low', 'Medium', 'High'], min: it.min ?? 0, max: it.max ?? 100 }) },
          h('option', { value: 'number' }, 'Number'), h('option', { value: 'yesno' }, 'Yes / No'), h('option', { value: 'choice' }, 'Choice'), h('option', { value: 'time' }, 'Time of day')) },
        { label: 'Unit or choices', render: (it, set) => it.type === 'number' ? txt(it.unit || '', v => set({ unit: v }), 90)
          : it.type === 'choice' ? h('input', { defaultValue: (it.options || []).join(', '), onBlur: e => set({ options: e.target.value.split(',').map(s => Security.sanitizeText(s, 30).trim()).filter(Boolean).slice(0, 12) }) }) : h('span', { className: 'muted' }, '—') }
      ],
      makeNew: ids => ({ id: Security.makeId('custom', ids), label: 'New variable', type: 'number', unit: '', min: 0, max: 100, active: true, builtin: false }) }),
    h(ListEditor, { title: 'School blocks', items: settings.blocks, onChange: b => upd({ blocks: b }),
      note: 'In schedule order. Type decides what a plain "Good" counts toward: every block → transitions, regulation, personal space; Lesson → also start & finish work; Materials → also materials.',
      columns: [
        { label: 'Block', render: (it, set) => txt(it.label, v => set({ label: v })) },
        { label: 'Type', render: (it, set) => h('select', { value: it.kind, onChange: e => set({ kind: e.target.value }) }, ['lesson', 'routine', 'materials'].map(k => h('option', { key: k, value: k }, k[0].toUpperCase() + k.slice(1)))) }
      ],
      makeNew: ids => ({ id: Security.makeId('block', ids), label: 'New block', kind: 'routine', active: true, builtin: false }) }),
    h(ListEditor, { title: 'Home routine blocks', items: settings.homeBlocks, onChange: b => upd({ homeBlocks: b }),
      note: 'Shown on the Home tab in this order, every day. A plain "Good" counts toward regulation and personal space; Home transition → also transitions.',
      columns: [
        { label: 'Block', render: (it, set) => txt(it.label, v => set({ label: v })) },
        { label: 'Type', render: (it, set) => h('select', { value: it.kind, onChange: e => set({ kind: e.target.value }) }, h('option', { value: 'home' }, 'Home'), h('option', { value: 'hometrans' }, 'Home transition')) }
      ],
      makeNew: ids => ({ id: Security.makeId('hblock', ids), label: 'New block', kind: 'home', active: true, builtin: false }) }),
    h(Card, { title: 'Home activities' },
      h('p', { className: 'muted', style: { marginTop: 0 } }, 'The list offered on the Log screen. A plain "Good" on a home note counts toward emotional regulation and personal space.'),
      h('div', { className: 'row' }, settings.activities.map(a => h('span', { key: a, className: 'chip' }, a, ' ',
        h('button', { className: 'btn sm', style: { border: 0, padding: '0 4px' }, 'aria-label': 'Remove ' + a, onClick: () => upd({ activities: settings.activities.filter(x => x !== a) }) }, '×')))),
      h('form', { className: 'row', style: { marginTop: 10 }, onSubmit: e => { e.preventDefault(); const a = Security.sanitizeText(newAct, 40).trim(); if (a && !settings.activities.includes(a)) upd({ activities: [...settings.activities, a] }); setNewAct(''); } },
        h('input', { value: newAct, placeholder: 'Add an activity', onChange: e => setNewAct(e.target.value) }), h('button', { className: 'btn', type: 'submit' }, 'Add'))),
    h(Card, { title: 'Weekend plans' },
      h('p', { className: 'muted', style: { marginTop: 0 } }, 'Default activities for each weekend day. On the Log screen, "Add plan" fills them in for that date; edit any date freely afterwards.'),
      h(PlanEditor, { day: 'Saturday', rows: settings.weekendPlans[6] || [], activities: settings.activities, onChange: rows => upd({ weekendPlans: { ...settings.weekendPlans, 6: rows } }) }),
      h(PlanEditor, { day: 'Sunday', rows: settings.weekendPlans[0] || [], activities: settings.activities, onChange: rows => upd({ weekendPlans: { ...settings.weekendPlans, 0: rows } }) })));
}

// ── Research (always last) ──────────────────────────────────────────────────
function ResearchView() {
  const Ref = ({ id }) => h('p', { className: 'ref' }, REFS[id]);
  return h(React.Fragment, null,
    h(Card, { title: 'How notes are scored' },
      h('p', null, 'Each note runs through up to four engines. Codebook rules tie words to the five IEP goals (directed content analysis) and read prompt counts; VADER and AFINN-165 are published word lists that give a tone from −1 to +1; the Claude API, when turned on, returns a severity per goal. Each engine also says how confident it is. The final tone is the confidence-weighted mean. Severity per goal: 0 met, 1 mild, 2 moderate, 3 severe. A chance is met when severity is 0 with ' + IEP_CRITERION.maxPrompts + ' or fewer prompts; the goal is met when ' + IEP_CRITERION.needed + ' of the last ' + IEP_CRITERION.window + ' chances are met, as the IEP states.'),
      h('p', null, 'A person is asked to decide when engines disagree on good vs bad, when they differ by more than ' + REVIEW_SPREAD + ', when every engine reads the note as neutral, or when a problem names no goal. Human decisions override the engines and are kept, so engine accuracy can be measured against them.'),
      h(Ref, { id: 'hsieh2005' }), h(Ref, { id: 'hutto2014' }), h(Ref, { id: 'nielsen2011' })),
    h(Card, { title: 'How insights work' },
      h('p', null, 'Each day gets a % of chances met per goal and a mood score (mean tone of all notes, 0–100). Every factor is compared with each outcome by Spearman rank correlation at lags of 0, 1 and 2 days (the factor from a day or two before against today\'s behavior), which suits small, skewed daily data. Strength = |ρ| × 100. A link needs ' + MIN_DAYS_FOR_INSIGHT + '+ days and must pass a false-discovery-rate check (Benjamini–Hochberg, 5%) across all tests or it is capped in the Low band. Each reliable link is re-checked against every other factor with a partial correlation; if it halves, the other factor is named as a possible explanation. The direction of each reliable link is compared with what peer-reviewed research usually finds; a link in the opposite direction is flagged as unexpected.'),
      h(Ref, { id: 'spearman1904' }), h(Ref, { id: 'fieller1957' }), h(Ref, { id: 'bh1995' }), h(Ref, { id: 'kazdin2011' })),
    h(Card, { title: 'Expected directions used for the flag' },
      h(Ref, { id: 'astill2012' }), h(Ref, { id: 'eirich2022' }), h(Ref, { id: 'wood2020' }), h(Ref, { id: 'essa1990' }), h(Ref, { id: 'campos2026' }),
      h('p', { className: 'muted' }, 'Weather, activity count, and Monday have no established direction for behavior, so links to them are never flagged either way.')),
    h(Card, { title: 'Limitations' },
      h('ul', { style: { margin: 0, paddingLeft: 18 } },
        ['Links are not causes. One child, observational data.', 'Word lists miss sarcasm, negation chains and new phrasing; that is why disagreements go to a person.',
          'Notes are written by different adults in different styles, so scores vary by writer.', 'Days next to each other are not independent (autocorrelation), so p-values are approximate; lagged tests share this caveat.',
          'The 7-day chart average is centered, so the last 3 days use fewer points.', 'Nothing here is a clinical assessment.'].map(s => h('li', { key: s }, s)))));
}

// ── Password dialog ─────────────────────────────────────────────────────────
// ── Import choice: merge (newest day wins) or replace
function ImportDialog({ fileName, days, first, last, onMerge, onReplace, onCancel }) {
  const box = useDialog(onCancel), [hid] = useState(dialogId);
  return h('div', { className: 'modal', role: 'dialog', 'aria-modal': true, 'aria-labelledby': hid }, h('div', { className: 'card', ref: box },
    h('h2', { id: hid }, 'Import "' + fileName + '"'),
    h('p', { className: 'muted' }, days ? days + ' day(s) in the file, from ' + fmtDate(first) + ' to ' + fmtDate(last) + '.' : 'This file has no days in it.'),
    h('div', { className: 'row' },
      h('button', { className: 'btn primary', onClick: onMerge }, 'Merge (keep what is here, add the file)'),
      h('button', { className: 'btn danger', disabled: !days, onClick: onReplace }, 'Replace (start over from the file)…'),
      h('button', { className: 'btn', onClick: onCancel }, 'Cancel')),
    h('p', { className: 'muted', style: { marginBottom: 0 } }, 'Merge keeps every day you already have; where both have the same day, the newer edit wins. Settings come from the file. Replace throws away what is here first.')));
}

// Second step of Replace: says exactly what is thrown away, and that a shared log is overwritten for everyone
function ReplaceDialog({ fileName, days, local, shared, onExport, onConfirm, onCancel }) {
  const box = useDialog(onCancel), [hid] = useState(dialogId);
  return h('div', { className: 'modal', role: 'dialog', 'aria-modal': true, 'aria-labelledby': hid },
    h('div', { className: 'card', ref: box, style: { borderColor: 'var(--bad)' } },
      h('h2', { id: hid, style: { color: 'var(--bad)' } }, 'Replace everything with "' + fileName + '"?'),
      h('p', { style: { fontWeight: 600, marginTop: 0 } }, 'The ' + local + ' day(s) in this browser are thrown away and replaced by the ' + days + ' day(s) in the file.' + (shared ? ' Within a few seconds the shared log is overwritten too, for everyone on it.' : '')),
      h('div', { className: 'row' },
        h('button', { className: 'btn', onClick: onExport }, 'Export a copy first'),
        h('button', { className: 'btn danger', onClick: onConfirm }, 'Replace'),
        h('button', { className: 'btn', onClick: onCancel }, 'Cancel'))));
}

// An invite or sign-in link opened on a device that is already signed in as someone else: ask, never switch silently
function LinkConflictDialog({ link, onStay, onSwitch }) {
  const box = useDialog(onStay), [hid] = useState(dialogId);
  return h('div', { className: 'modal', role: 'dialog', 'aria-modal': true, 'aria-labelledby': hid },
    h('div', { className: 'card', ref: box },
      h('h2', { id: hid }, 'This link signs you in as a different account'),
      h('p', null, 'You are signed in as ' + link.current + '. The link you opened is for ' + link.email + '. Which one should this device use?'),
      h('div', { className: 'row' },
        h('button', { className: 'btn primary', onClick: onStay }, 'Stay as ' + link.current),
        h('button', { className: 'btn', onClick: onSwitch }, 'Switch to ' + link.email))));
}

// Strong-warning dialog before wiping a shared log: a 4-digit code typed by hand, an export reminder, and the button stays disabled until the code matches.
function WipeDialog({ name, onExport, onCancel, onConfirm }) {
  const [code, setCode] = useState(''), box = useDialog(onCancel), [hid] = useState(dialogId);
  return h('div', { className: 'modal', role: 'dialog', 'aria-modal': true, 'aria-labelledby': hid, onClick: e => e.target === e.currentTarget && onCancel() },
    h('div', { className: 'card', ref: box, style: { borderColor: 'var(--bad)' } },
      h('h2', { id: hid, style: { color: 'var(--bad)' } }, 'Delete the shared log "' + name + '"?'),
      h('p', { style: { color: 'var(--bad)', fontWeight: 600, marginTop: 0 } }, 'This cannot be undone. Every note, every day and the shared settings are deleted on the server for everyone on this log, teachers and parents included.'),
      h('p', { className: 'muted' }, 'Export a copy first. The file can be imported again later with Merge.'),
      h('div', { className: 'row', style: { marginBottom: 10 } }, h('button', { className: 'btn', onClick: onExport }, 'Export file now')),
      h('label', { className: 'field' }, 'Type the 4-digit delete code to continue',
        h('input', { inputMode: 'numeric', autoComplete: 'off', maxLength: 4, value: code, 'aria-label': 'Delete code', onChange: e => setCode(e.target.value.replace(/\D/g, '').slice(0, 4)) })),
      h('div', { className: 'row', style: { marginTop: 12 } },
        h('button', { className: 'btn danger', disabled: code !== WIPE_CODE, onClick: onConfirm }, 'Delete for everyone'),
        h('button', { className: 'btn', onClick: onCancel }, 'Cancel'))));
}

function PasswordDialog({ title, note, confirmNew, error, onSubmit, onCancel }) {
  const [a, setA] = useState(''), [b, setB] = useState(''), [busy, setBusy] = useState(false);
  const box = useDialog(onCancel), [hid] = useState(dialogId);
  const mismatch = confirmNew && b && a !== b;
  const tooShort = confirmNew && a.length > 0 && a.length < 8;
  const submit = async e => { e.preventDefault(); if (mismatch || tooShort || !a) return; setBusy(true); try { await onSubmit(a); } finally { setBusy(false); } };
  return h('div', { className: 'modal', role: 'dialog', 'aria-modal': true, 'aria-labelledby': hid },
    h('form', { className: 'card', ref: box, onSubmit: submit },
      h('h2', { id: hid }, title),
      note && h('p', { className: 'muted', style: { marginTop: 0 } }, note),
      confirmNew && h('p', { className: 'muted', style: { marginTop: 0 } }, 'If you forget it, the data cannot be recovered. Keep an exported copy.'),
      h('label', { className: 'field' }, 'Password', h('input', { type: 'password', autoFocus: true, autoComplete: confirmNew ? 'new-password' : 'current-password', value: a, onChange: e => setA(e.target.value) })),
      confirmNew && h('label', { className: 'field', style: { marginTop: 8 } }, 'Repeat password', h('input', { type: 'password', autoComplete: 'new-password', value: b, onChange: e => setB(e.target.value) })),
      (error || mismatch || tooShort) && h('p', { style: { color: 'var(--bad)', fontSize: 13 } }, error || (mismatch ? 'Passwords do not match' : 'At least 8 characters')),
      h('div', { className: 'row', style: { marginTop: 12, justifyContent: 'flex-end' } },
        onCancel && h('button', { type: 'button', className: 'btn', onClick: onCancel }, 'Cancel'),
        h('button', { type: 'submit', className: 'btn primary', disabled: busy || !a || mismatch || tooShort }, busy ? 'Working…' : 'OK'))));
}
