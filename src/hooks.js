// ═══════════════════════════════════════════════════════════════════════════════
// HOOKS — side effects kept out of App: toast, auto-save, online scoring
// ═══════════════════════════════════════════════════════════════════════════════

function useToast() {
  const [msg, setMsg] = useState(null);
  const timer = useRef(null);
  const toast = useCallback(m => { setMsg(m); clearTimeout(timer.current); timer.current = setTimeout(() => setMsg(null), 3500); }, []);
  return [msg, toast];
}

// Debounced save to this browser; never later than 8 s after the first unsaved change
// (background scoring changes state continuously and would otherwise starve the debounce).
function useAutoSave({ phase, entries, settings, isSample, password }) {
  const [saveState, setSaveState] = useState('');
  const first = useRef(true), lastSave = useRef(0);
  useEffect(() => {
    if (phase !== 'ready') return;
    if (first.current) { first.current = false; lastSave.current = Date.now(); return; }
    setSaveState('Saving…');
    const wait = Math.max(0, Math.min(SAVE_DEBOUNCE_MS, lastSave.current + 8000 - Date.now()));
    const id = setTimeout(() => {
      lastSave.current = Date.now();
      Storage.save(entries, { ...settings, isSample }, password)
        .then(() => setSaveState('Saved'))
        .catch(e => setSaveState('Not saved: ' + (e.name === 'QuotaExceededError' ? 'storage full' : e.message)));
    }, wait);
    return () => clearTimeout(id);
  }, [entries, settings, password, phase]);
  return saveState;
}

// Online engine (Claude or Gemini): one note per run, cached by hash in entry.ai[key]; turns itself off on error
// Status of the online engine for the status bar: { state: 'off'|'untested'|'ok'|'error', msg, at }
// Engine status for the status strip. The base status (off / untested / key verified) is a pure function of settings and is computed
// during render; state holds only the last event the engine reported (ok / waiting / fail), tagged with the engine+key+model it belongs to
// so a stale event never shows after the person switches engine or key.
function useEngineStatus(settings) {
  const [event, setEvent] = useState(null);
  const oe = ONLINE[settings.onlineEngine], key = oe && settings[oe.keyField], model = oe && settings[oe.modelField];
  const engineKey = (settings.onlineEngine || 'none') + '|' + (key || '') + '|' + (model || '');
  const base = !(oe && key) ? { state: 'off', msg: '', at: null }
    : settings.onlineVerified ? { state: 'ok', msg: oe.label + ' · ' + model + ' · key verified', at: null }
    : { state: 'untested', msg: oe.label + ' · ' + model + ' · press "Test key" in Settings; scoring starts once the key works', at: null };
  const shown = event && event.engineKey === engineKey ? event : base;
  const ok = useCallback((ms, queue, batch) => setEvent({ engineKey, state: 'ok', msg: oe.label + ' · ' + model + (ms === null ? ' · all notes scored' : ' · last batch of ' + (batch || 1) + ' in ' + ms + ' ms') + (queue ? ' · ' + queue + ' waiting' : ''), at: new Date() }), [oe, model, engineKey]);
  const waiting = useCallback((queue, ms, limited) => setEvent({ engineKey, state: limited ? 'limited' : 'ok', msg: oe.label + ' · ' + model + (limited ? ' · rate limited, retrying in ' + Math.ceil(ms / 1000) + ' s' : ' · pacing') + ' · ' + queue + ' waiting', at: new Date() }), [oe, model, engineKey]);
  const fail = useCallback(msg => setEvent({ engineKey, state: 'error', msg: (oe ? oe.label + ': ' : '') + msg, at: new Date() }), [oe, engineKey]);
  return useMemo(() => ({ ...shown, ok, waiting, fail }), [shown.state, shown.msg, shown.at, ok, waiting, fail]);
}

function useOnlineScoring({ phase, notes, entries, settings, isSample, setEntries, setSettings, toast, engineStatus }) {
  // Paced: newest notes first, one call per MIN_GAP ms; a 429 waits (Retry-After or doubling, max 5 min) and retries; never scores sample data.
  const busy = useRef(false), nextAt = useRef(0), backoff = useRef(0), timer = useRef(null), skipped = useRef(new Set());   // skipped: hashes the model returned nothing for, not retried this session
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const oe = ONLINE[settings.onlineEngine], okey = oe && settings[oe.keyField], omodel = oe && settings[oe.modelField];
    if (phase !== 'ready' || !oe || !okey || !settings.onlineVerified || busy.current || isSample) return;   // only a key that passed "Test key", never sample data
    const pending = [];
    (async () => {
      busy.current = true;
      try {
        const order = notes.slice().sort((a, b) => b.ds.localeCompare(a.ds));   // today's notes before old ones
        for (const n of order) {
          const hash = await Crypto.sha256(n.kind + '|' + n.text);
          const cached = entries[n.ds].ai[n.key];
          if (!skipped.current.has(hash) && !(cached && cached.hash === hash && cached.model === omodel && cached.engine === settings.onlineEngine)) pending.push({ n, hash });
        }
        if (!pending.length) { if (engineStatus.state !== 'ok') engineStatus.ok(null, 0); return; }
        const wait = nextAt.current - Date.now();
        if (wait > 0) { engineStatus.waiting(pending.length, wait); clearTimeout(timer.current); timer.current = setTimeout(() => setTick(t => t + 1), wait + 50); return; }
        const batch = pending.slice(0, ONLINE_BATCH);
        nextAt.current = Date.now() + (ONLINE_MIN_GAP_MS[omodel] || 5000);
        const r = await Scorer.onlineBatch(batch.map(({ n }) => ({ text: n.text, ctx: { kind: n.kind, label: n.label } })), settings);
        backoff.current = 0;
        engineStatus.ok(r.ms, pending.length - batch.length, batch.length);
        setEntries(prev => { const next = { ...prev }; batch.forEach(({ n, hash }, i) => { const res = r.results[i]; if (!res || !next[n.ds]) return; res.hash = hash; next[n.ds] = { ...next[n.ds], ai: { ...next[n.ds].ai, [n.key]: res } }; }); return next; });   // no _u: a cache, not an edit; the change schedules the next batch
        if (r.results.every(x => !x)) throw Object.assign(new Error('The model returned no usable results'), { status: 500 });
        batch.forEach(({ hash }, i) => { if (!r.results[i]) skipped.current.add(hash); });
      } catch (e) {
        if (e.status === 429 || e.status === 503 || e.status === 500) {
          backoff.current = Math.min(300000, e.retryAfter ? e.retryAfter * 1000 : backoff.current ? backoff.current * 2 : 15000);
          nextAt.current = Date.now() + backoff.current;
          engineStatus.waiting(pending.length, backoff.current, true);
          clearTimeout(timer.current); timer.current = setTimeout(() => setTick(t => t + 1), backoff.current + 50);
        } else { engineStatus.fail(e.message + ' · online scoring paused; test the key again in Settings'); toast(oe.label + ': ' + e.message); setSettings(s => ({ ...s, onlineVerified: false })); }
      } finally { busy.current = false; }
    })();
  }, [notes, settings.onlineEngine, settings.apiKey, settings.geminiKey, settings.claudeModel, settings.geminiModel, settings.onlineVerified, phase, isSample, tick]);
  useEffect(() => () => clearTimeout(timer.current), []);
}

// Shared storage: pull → merge (newest day wins) → push dirty days; settings the same way. Only with a password, never pushes sample data.
function useSharedSync({ phase, entries, settings, isSample, password, setEntries, setSettings, setIsSample, toast }) {
  const a = Sync.adapter;
  const [state, setState] = useState({ status: a.kind === 'local' ? 'unavailable' : a.refresh ? 'resuming' : 'signed-out', user: null, vault: null, last: null, error: null, pwOk: null, vaults: [], members: undefined });
  const ref = useRef({}); ref.current = { entries, settings, isSample, password };
  const synced = useRef({}), since = useRef(null), busy = useRef(false), pwChecked = useRef(null);
  const refresh = (patch) => setState(s => ({ ...s, user: a.user(), vault: a.vault || null, status: !a.user() ? 'signed-out' : !a.vault ? 'no-vault' : 'ready', ...(patch || {}) }));

  // One sync pass. Order matters: check the data password (once per vault+password), pull, merge against the state as it is AFTER the
  // network round-trips (not the snapshot from before), commit with functional updaters so keystrokes typed meanwhile survive, then push.
  const run = useCallback(async () => {
    const { password } = ref.current;
    if (busy.current || !a.ready() || !password || phase !== 'ready') return;
    busy.current = true;
    try {
      const pwKey = a.vault.id + '|' + password;
      if (!pwChecked.current || pwChecked.current.key !== pwKey) {
        const ok = await a.checkPassword(password);
        pwChecked.current = ok ? { key: pwKey, ok } : null;   // a failed check is tried again at the next sync: the owner may fix the log meanwhile
        since.current = null; synced.current = {};   // new password or vault: read everything again and re-upload what this device pushed under the old key
        setState(s => ({ ...s, pwOk: ok, bad: [], error: ok ? null : 'Your data password is not this shared log\'s data password. Change it under Data & privacy to match.' }));
      }
      if (!pwChecked.current) return;   // a wrong data password never pushes: it would write days nobody else can read
      const full = since.current === null;
      const r = await a.pull(since.current, password);
      const { entries, settings, isSample } = ref.current;   // fresh: the person may have typed during the pull
      let cur = entries, curSettings = settings;
      if (r.days.length) {
        const m = Sync.mergeDays(isSample ? {} : entries, r.days);   // sample data is never merged with a real shared log; it is replaced
        for (const d of r.days) if (!m.toPush.includes(d.ds)) synced.current[d.ds] = (m.entries[d.ds] || {})._u;
        if (m.changed) {
          cur = Security.validateEntries(m.entries, settings);
          setEntries(prev => prev === entries ? cur : Security.validateEntries(Sync.mergeDays(isSample ? {} : prev, r.days).entries, settings));
          if (isSample) setIsSample(false);
        }
      }
      if (r.settings && Sync.t(r.settings._u) > Sync.t(settings._u)) {
        const fromServer = { ...Security.validateSettings(r.settings.value), apiKey: settings.apiKey, geminiKey: settings.geminiKey, onlineVerified: settings.onlineVerified, onlineAck: settings.onlineAck, _u: r.settings.value._u || r.settings._u };
        curSettings = fromServer;
        setSettings(prev => Sync.t(prev._u) >= Sync.t(fromServer._u) ? prev : { ...fromServer, apiKey: prev.apiKey, geminiKey: prev.geminiKey, onlineVerified: prev.onlineVerified, onlineAck: prev.onlineAck });
      }
      if (!isSample || r.days.length) {   // never seed a shared log with made-up sample data
        const dirty = Object.entries(cur).filter(([ds, e]) => e._u && synced.current[ds] !== e._u).map(([ds, entry]) => ({ ds, entry }));
        const pushSettings = curSettings._u && (!r.settings || Sync.t(curSettings._u) > Sync.t(r.settings._u)) && synced.current.__settings !== curSettings._u ? Sync.shareableSettings(curSettings) : null;
        if (dirty.length || pushSettings) await a.push(dirty, pushSettings, password);
        for (const d of dirty) synced.current[d.ds] = d.entry._u;
        if (pushSettings) synced.current.__settings = curSettings._u;
      }
      if (r.newest) since.current = r.newest;
      // Incremental pulls only carry rows that changed, so a date stays listed as unreadable until a readable copy of it arrives
      const readNow = new Set(r.days.map(d => d.ds).concat(r.settings ? ['settings'] : []));
      setState(s => ({ ...s, last: new Date(), error: null, bad: full ? r.bad : [...new Set([...(s.bad || []).filter(x => !readNow.has(x)), ...r.bad])] }));
    } catch (e) {
      if (e.auth) refresh({ error: e.message, expired: true });
      else if (/server_at/i.test(e.message)) setState(s => ({ ...s, error: 'The shared log needs an update by the person who set it up. Your notes stay on this device and upload when it is done.', needsSchema: true }));
      else setState(s => ({ ...s, error: e.message }));
    }
    finally { busy.current = false; }
  }, [phase]);

  useEffect(() => {
    if (a.kind === 'local' || phase !== 'ready') return;
    (async () => {
      try {
        const link = await a.fromLink();
        if (link) { if (link.conflict) { refresh({ link }); return; } await a._loadVault(); refresh({ link }); if (!link.needsPassword) run(); return; }
        await a.resume(); refresh(); run();
      } catch { refresh(); }
    })();
  }, [phase]);
  useEffect(() => { if (!a.ready()) return; const id = setTimeout(run, 3000); return () => clearTimeout(id); }, [entries, settings, password]);
  useEffect(() => { const id = setInterval(run, 60000); window.addEventListener('online', run); window.addEventListener('focus', run); return () => { clearInterval(id); window.removeEventListener('online', run); window.removeEventListener('focus', run); }; }, [run]);

  const wrap = fn => async (...args) => { try { const r = await fn(...args); refresh({ expired: false, error: null }); since.current = null; synced.current = {}; pwChecked.current = null; run(); return r; } catch (e) { refresh({ error: e.message }); throw e; } };
  return { state, run, kind: a.kind,
    signIn: wrap((email, pw) => a.signIn(email, pw)),
    signUp: async (email, pw) => { const r = await a.signUp(email, pw); refresh(); if (r === 'signed-in') { await a._loadVault(); refresh(); } return r; },
    signOut: async () => { await a.signOut(); since.current = null; synced.current = {}; pwChecked.current = null; refresh({ members: undefined, bad: [] }); },
    passwordChanged: () => { pwChecked.current = null; since.current = null; synced.current = {}; },   // the data password changed on this device: verify again and re-sync everything
    createVault: wrap((name) => a.createVault(name, ref.current.password)),
    joinVault: wrap(code => a.joinVault(code)),
    chooseVault: wrap(async v => { a.useVault(v); setState(st => ({ ...st, members: undefined, bad: [] })); }),
    listVaults: async () => { const vaults = await a.vaults(); setState(s => ({ ...s, vaults })); return vaults; },
    listMembers: async () => { try { const members = await a.members(); setState(s => ({ ...s, members, membersError: null })); return members; } catch (e) { setState(s => ({ ...s, membersError: e.message })); throw e; } },
    // Re-upload days (and/or settings) from this device under the current password: stamps them as edited now, so the next sync pushes them over the unreadable copies
    overwriteDays: list => {
      const now = new Date().toISOString(), { entries, settings } = ref.current; let n = 0;
      const ds = list.filter(x => x !== 'settings' && entries[x]);
      if (ds.length) { setEntries(prev => { const next = { ...prev }; ds.forEach(x => { if (next[x]) { next[x] = { ...next[x], _u: now }; n++; } }); return next; }); }
      if (list.includes('settings')) setSettings(s => ({ ...s, _u: now }));
      since.current = null;   // read the server again after the push so the list refreshes
      return ds.length;
    },
    // Owner: make this device's data password the log's password, then re-upload everything this device holds under it
    adoptPassword: async () => {
      const { password, entries } = ref.current; if (!password) throw new Error('Set the data password first');
      try { await a.setVaultCheck(password); }
      catch (e) { if (/set_vault_check|schema cache|PGRST202/i.test(e.message || '')) { setState(s => ({ ...s, needsSchema: true })); throw new Error('The shared log needs an update by the person who set it up (schema-v4.sql).'); } throw e; }
      const now = new Date().toISOString();
      setEntries(prev => Object.fromEntries(Object.entries(prev).map(([ds, e]) => [ds, { ...e, _u: now }])));
      setSettings(s => ({ ...s, _u: now }));
      pwChecked.current = null; since.current = null; synced.current = {};
      setState(s => ({ ...s, pwOk: true, error: null, bad: [] }));
      setTimeout(run, 50);
      return Object.keys(entries).length;
    },
    wipe: async () => { const n = await a.wipe(); since.current = null; synced.current = {}; setState(s => ({ ...s, last: null })); return n; },
    setAccountPassword: async pw => { await a.setAccountPassword(pw); setState(s => ({ ...s, link: null })); run(); },
    adoptLink: async () => { const l = state.link; if (!l || !l.tokens) return; await a.adoptLink(l.tokens); since.current = null; synced.current = {}; pwChecked.current = null; setState(s => ({ ...s, link: null })); refresh(); run(); },
    dismissLink: () => setState(s => ({ ...s, link: null })) };
}
