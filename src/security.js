// ═══════════════════════════════════════════════════════════════════════════════
// SECURITY — every value that enters state (typing, import, AI output) passes here.
// Pure functions, no DOM: the future fuzz/pen suite can load this file in Node.
// ═══════════════════════════════════════════════════════════════════════════════

const LIMITS = { note: 1000, homeNote: 2000, label: 60, listMax: 60, actsPerDay: 20, importBytes: 10 * 1024 * 1024 };
const ID_RE = /^[a-z0-9_-]{1,40}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const Security = {
  sanitizeText(s, maxLen = LIMITS.note) {
    if (typeof s !== 'string') return '';
    return s
      .slice(0, maxLen)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')      // control chars
      .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ''); // bidi overrides
  },

  clampNum(val, min, max, fallback = null) {
    if (val === '' || val === null || val === undefined) return fallback;
    const n = typeof val === 'number' ? val : parseFloat(String(val).replace(/[^\d.\-]/g, ''));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
  },

  isValidDate(ds) {
    if (typeof ds !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ds)) return false;
    const d = new Date(ds + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().startsWith(ds);
  },
  isTime(s) { return typeof s === 'string' && TIME_RE.test(s); },
  isIso(v) { return typeof v === 'string' && v.length <= 30 && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v); },
  isId(s) { return typeof s === 'string' && ID_RE.test(s) && !['__proto__', 'constructor', 'prototype'].includes(s); },

  makeId(label, taken) {
    const base = String(label || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 30) || 'item';
    let id = base, i = 2;
    while (taken.includes(id)) id = base + i++;
    return id;
  },

  cleanVarValue(def, v) {
    if (v === null || v === undefined || v === '') return null;
    if (def.type === 'number') return this.clampNum(v, def.min ?? -1e6, def.max ?? 1e6, null);
    if (def.type === 'yesno') return v === true || v === false ? v : null;
    if (def.type === 'choice') return (def.options || []).includes(v) ? v : null;
    if (def.type === 'time') return this.isTime(v) ? v : null;
    return null;
  },

  cleanPlanRow(r, activities) {
    if (!r || typeof r !== 'object') return null;
    const name = this.sanitizeText(r.name, 40).trim();
    if (!name) return null;
    return { name, when: TIMES_OF_DAY.includes(r.when) ? r.when : null, minutes: this.clampNum(r.minutes, 0, 1440, null) };
  },

  validateSettings(s) {
    const out = structuredCloneSafe(defaultSettings());
    if (!s || typeof s !== 'object') return out;
    out.childName = this.sanitizeText(s.childName || '', LIMITS.label).replace(/\s+/g, ' ').trim() || out.childName;
    if (this.isTime(s.targetBedtime)) out.targetBedtime = s.targetBedtime;
    if (this.isIso(s._u)) out._u = s._u;
    const cleanBlocks = (list, kinds, fallback) => {
      const seen = [];
      return list.slice(0, LIMITS.listMax).filter(b => b && this.isId(b.id) && !seen.includes(b.id) && seen.push(b.id))
        .map(b => ({ id: b.id, label: this.sanitizeText(b.label, LIMITS.label).replace(/\s+/g, ' ').trim() || b.id, kind: kinds.includes(b.kind) ? b.kind : fallback, active: b.active !== false, builtin: !!b.builtin }));
    };
    if (Array.isArray(s.blocks)) out.blocks = cleanBlocks(s.blocks, ['lesson', 'routine', 'materials'], 'routine');
    if (Array.isArray(s.homeBlocks)) out.homeBlocks = cleanBlocks(s.homeBlocks, ['home', 'hometrans'], 'home');
    if (Array.isArray(s.variables)) {
      const seen = [];
      out.variables = s.variables.slice(0, LIMITS.listMax).filter(v => v && this.isId(v.id) && !seen.includes(v.id) && seen.push(v.id))
        .map(v => {
          const type = VAR_TYPES.includes(v.type) ? v.type : 'number';
          const d = { id: v.id, label: this.sanitizeText(v.label, LIMITS.label) || v.id, type, active: v.active !== false && v.removed !== true, builtin: !!v.builtin, removed: v.removed === true };
          if (type === 'number') { d.unit = this.sanitizeText(v.unit || '', 20); d.min = this.clampNum(v.min, -1e6, 1e6, 0); d.max = this.clampNum(v.max, -1e6, 1e6, 1000); }
          if (type === 'choice') d.options = (Array.isArray(v.options) ? v.options : []).slice(0, 12).map(o => this.sanitizeText(o, 30)).filter(Boolean);
          return d;
        });
    }
    if (Array.isArray(s.activities)) out.activities = [...new Set(s.activities.slice(0, LIMITS.listMax).map(a => this.sanitizeText(a, 40).trim()).filter(Boolean))];
    if (s.weekendPlans && typeof s.weekendPlans === 'object') {
      out.weekendPlans = {};
      for (const d of [0, 6]) out.weekendPlans[d] = (Array.isArray(s.weekendPlans[d]) ? s.weekendPlans[d] : []).slice(0, LIMITS.actsPerDay).map(r => this.cleanPlanRow(r)).filter(Boolean);
    }
    if (s.engines && typeof s.engines === 'object') {
      out.engines = {};
      for (const e of ENGINES.filter(e => e.local)) out.engines[e.id] = s.engines[e.id] !== false;
    }
    out.onlineEngine = ONLINE[s.onlineEngine] ? s.onlineEngine : (s.engines && s.engines.claude === true ? 'claude' : 'none');
    out.onlineVerified = s.onlineVerified === true;
    out.onlineAck = s.onlineAck === true;   // device-local acknowledgement that notes go to the chosen company   // meaningless without the key, which never comes from a file
    for (const [id, o] of Object.entries(ONLINE)) out[o.modelField] = o.models.some(m => m.id === s[o.modelField]) ? s[o.modelField] : out[o.modelField];
    // API keys are deliberately NOT accepted from imports
    return out;
  },

  cleanActivity(a) {
    if (!a || typeof a !== 'object') return null;
    const name = this.sanitizeText(a.name, 40).trim();
    if (!name) return null;
    return { name, when: TIMES_OF_DAY.includes(a.when) ? a.when : null, minutes: this.clampNum(a.minutes, 0, 1440, null), note: this.sanitizeText(a.note || '') };
  },

  // Human review decision for one note: { goal: { severity, prompts } }
  cleanReview(r) {
    if (!r || typeof r !== 'object') return null;
    const out = {};
    for (const g of IEP_GOALS) {
      const x = r[g.id];
      if (x && typeof x === 'object' && [0, 1, 2, 3].includes(x.severity)) out[g.id] = { severity: x.severity, prompts: this.clampNum(x.prompts, 0, 20, null) };
    }
    if (r.mood !== undefined) { const m = this.clampNum(r.mood, -1, 1, null); if (m !== null) out.mood = m; }
    if (typeof r.at === 'string') out.at = r.at.slice(0, 30);
    if (r.engines && typeof r.engines === 'object') out.engines = Object.fromEntries(Object.entries(r.engines).filter(([k]) => ENGINES.some(e => e.id === k)).map(([k, v]) => [k, this.clampNum(v, -1, 1, 0)]));
    return Object.keys(out).length ? out : null;
  },

  validateEntries(entries, settings) {
    const clean = {};
    if (!entries || typeof entries !== 'object') return clean;
    const varDefs = Object.fromEntries(settings.variables.map(v => [v.id, v]));
    for (const [ds, e] of Object.entries(entries)) {
      if (!this.isValidDate(ds) || !e || typeof e !== 'object') continue;
      const c = blankEntry();
      if (this.isIso(e._u)) c._u = e._u;
      if (Array.isArray(e.hist)) c.hist = e.hist.slice(-20).filter(x => x && this.isIso(x.at) && typeof x.by === 'string' && Array.isArray(x.f))
        .map(x => ({ at: x.at, by: this.sanitizeText(x.by, 120), f: x.f.filter(k => typeof k === 'string').slice(0, 12).map(k => this.sanitizeText(k, 20)) }));
      c.school = e.school === true || e.school === false ? e.school : null;
      for (const field of ['blocks', 'homeBlocks']) {
        if (e[field] && typeof e[field] === 'object') for (const [bid, txt] of Object.entries(e[field])) {
          if (this.isId(bid) && typeof txt === 'string') { const t = this.sanitizeText(txt); if (t.trim()) c[field][bid] = t; }
        }
      }
      c.home = this.sanitizeText(e.home || '', LIMITS.homeNote);
      if (Array.isArray(e.activities)) c.activities = e.activities.slice(0, LIMITS.actsPerDay).map(a => typeof a === 'string' ? { name: a } : a).map(a => this.cleanActivity(a)).filter(Boolean);
      if (e.vars && typeof e.vars === 'object') {
        for (const [vid, val] of Object.entries(e.vars)) {
          if (!this.isId(vid)) continue;
          const cleaned = varDefs[vid] ? this.cleanVarValue(varDefs[vid], val) : null;
          if (cleaned !== null) c.vars[vid] = cleaned;
          else if (typeof val === 'number' && Number.isFinite(val)) c.vars[vid] = val;          // variable undefined, or its type changed in Settings: keep the data
          else if (typeof val === 'boolean') c.vars[vid] = val;
          else if (typeof val === 'string' && val.length <= 40) c.vars[vid] = this.sanitizeText(val, 40);
        }
      }
      if (e.weather && typeof e.weather === 'object') {
        c.weather = { high: this.clampNum(e.weather.high, -60, 130, null), rain: this.clampNum(e.weather.rain, 0, 20, null),
          sky: SKY.includes(e.weather.sky) ? e.weather.sky : null };
      }
      if (e.reviews && typeof e.reviews === 'object') {
        for (const [k, r] of Object.entries(e.reviews)) {
          if (!/^([bh]:[a-z0-9_-]{1,40}|a:\d{1,2}|home)$/.test(k)) continue;
          const cr = this.cleanReview(r); if (cr) c.reviews[k] = cr;
        }
      }
      if (e.ai && typeof e.ai === 'object') {   // cached Claude results: { noteKey: { hash, score, conf, goals } }
        for (const [k, r] of Object.entries(e.ai)) {
          if (/^([bh]:[a-z0-9_-]{1,40}|a:\d{1,2}|home)$/.test(k) && r && typeof r === 'object' && typeof r.hash === 'string') c.ai[k] = this.validateAI(r);
        }
      }
      clean[ds] = c;
    }
    return clean;
  },

  // Claude output is untrusted: keep only well-formed fields
  validateAI(r) {
    const out = { hash: String(r.hash).slice(0, 64), score: this.clampNum(r.score, -1, 1, 0), conf: this.clampNum(r.conf, 0, 1, 0.5), goals: {}, model: typeof r.model === 'string' ? r.model.slice(0, 40) : '', engine: ONLINE[r.engine] ? r.engine : 'claude' };
    if (r.goals && typeof r.goals === 'object') {
      for (const g of IEP_GOALS) {
        const x = r.goals[g.id];
        if (x && typeof x === 'object' && [0, 1, 2, 3].includes(x.severity)) out.goals[g.id] = { severity: x.severity, prompts: this.clampNum(x.prompts, 0, 20, null) };
      }
    }
    return out;
  }
};

function structuredCloneSafe(o) { return JSON.parse(JSON.stringify(o)); }
function blankEntry() { return { school: null, blocks: {}, homeBlocks: {}, home: '', activities: [], vars: {}, weather: null, reviews: {}, ai: {} }; }
function defaultSettings() {
  return { childName: 'Student', blocks: DEFAULT_BLOCKS, homeBlocks: DEFAULT_HOME_BLOCKS, variables: DEFAULT_VARIABLES, activities: DEFAULT_ACTIVITIES,
    weekendPlans: Object.fromEntries(Object.entries(DEFAULT_WEEKEND_PLANS).map(([d, rows]) => [d, rows.map(([name, when, minutes]) => ({ name, when, minutes }))])),
    targetBedtime: '19:30', engines: { rules: true, vader: true, afinn: true }, onlineEngine: 'none', claudeModel: 'claude-opus-5-5', geminiModel: 'gemini-3.5-flash-lite', apiKey: '', geminiKey: '' };
}
