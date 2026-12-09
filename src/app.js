// ═══════════════════════════════════════════════════════════════════════════════
// APP — state, load/save, import/export, password flows, Claude background scoring, navigation
// ═══════════════════════════════════════════════════════════════════════════════

if (location.protocol === 'https:' && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});   // offline + installable when hosted
Sync.init();   // picks the adapter for this build (local, or Supabase when configured)

function App() {
  const [phase, setPhase] = useState('loading');           // loading | locked | ready
  const [entries, setEntries] = useState({});
  const [settings, setSettings] = useState(defaultSettings());
  const [password, setPassword] = useState(null);
  const [isSample, setIsSample] = useState(false);
  const [view, setView] = useState('school');
  const [date, setDate] = useState(todayStr());              // real data opens on today; the sample picks a school day (see adopt)
  const [dialog, setDialog] = useState(null);               // password dialog { title, confirmNew, error, onSubmit }
  const [reviewing, setReviewing] = useState(null);
  const [importing, setImporting] = useState(null);         // null | { stage: 'reading' } | { stage: 'choose', ... } | { stage: 'confirm-replace', ... }
  const [loadError, setLoadError] = useState(null);         // recovery screen: why the saved data could not be opened
  const [importError, setImportError] = useState(null);     // persistent inline import error (not a toast)
  const [preview, setPreview] = useState(false);              // one-page summary shown on screen           // import choice dialog props         // { ds, key }
  const [toastMsg, toast] = useToast();

  const adopt = (raw, sample) => {
    const s = Security.validateSettings(raw.settings);
    for (const k of ['apiKey', 'geminiKey']) if (raw.settings && typeof raw.settings[k] === 'string') s[k] = Security.sanitizeText(raw.settings[k], 200);   // device-local keys
    setSettings(s); setEntries(Security.validateEntries(raw.entries, s)); setIsSample(!!sample); setPhase('ready');
    if (sample) setDate('2026-12-04');   // the sample opens on a school day with notes
  };

  useEffect(() => {   // load once
    (async () => {
      try {
        const r = await Storage.load(null);
        if (!r) return adopt(sampleData(), true);
        if (r.needsPassword) return setPhase('locked');
        adopt(r, r.settings && r.settings.isSample);
      } catch (e) { setLoadError(e.message); setPhase('recovery'); }   // never replace unreadable data with the sample: the person downloads a copy first
    })();
  }, []);

  const saveState = useAutoSave({ phase, entries, settings, isSample, password });

  const who = useRef('this device');
  const updateEntry = useCallback((ds, patch) => {
    const at = new Date().toISOString();
    setEntries(prev => {
      const old = prev[ds] || blankEntry(), next = { ...blankEntry(), ...old, ...patch, _u: at };
      const f = Object.keys(patch).filter(k => k !== 'reviews' && k !== 'ai' || k === 'reviews');   // what changed, by field
      const hist = Array.isArray(old.hist) ? old.hist : [];
      const lastH = hist[hist.length - 1];
      if (lastH && lastH.by === who.current && Date.parse(at) - Date.parse(lastH.at) < 10 * 60 * 1000) next.hist = [...hist.slice(0, -1), { ...lastH, at, f: [...new Set([...lastH.f, ...f])].slice(0, 12) }];   // same person within 10 min: one line
      else next.hist = [...hist, { at, by: who.current, f: f.slice(0, 12) }].slice(-20);
      return { ...prev, [ds]: next };
    });
    setIsSample(false);
  }, []);

  // Derived (recomputed only when data changes)
  const notes = useMemo(() => noteList(entries, settings), [entries, settings]);
  const scored = useMemo(() => Object.fromEntries(notes.map(n => [n.ds + '|' + n.key, n])), [notes]);
  const { opps, review } = useMemo(() => opportunities(notes), [notes]);
  const status = useMemo(() => iepStatus(opps), [opps]);
  const rows = useMemo(() => dailyRows(entries, settings, notes, opps), [entries, settings, notes, opps]);
  const insights = useMemo(() => computeInsights(rows, settings), [rows, settings]);
  const notesForCompare = useMemo(() => notes.map(n => ({ ...n, humanReview: entries[n.ds].reviews[n.key] || null })), [notes, entries]);

  const engineStatus = useEngineStatus(settings);
  useOnlineScoring({ phase, notes, entries, settings, isSample, setEntries, setSettings, toast, engineStatus });
  const shared = useSharedSync({ phase, entries, settings, isSample, password, setEntries, setSettings, setIsSample, toast });
  who.current = shared.state.user ? shared.state.user.email : 'this device';

  // ── Password flows
  const unlock = async pw => {
    try { const r = await Storage.load(pw); setPassword(pw); setDialog(null); adopt(r, r.settings && r.settings.isSample); }
    catch { setDialog(d => ({ ...d, error: 'Wrong password' })); }
  };
  const onPassword = mode => {
    if (mode === 'remove') {
      if (confirm('Remove the data password? Notes will be stored unscrambled in this browser, and the shared log stops syncing until a data password is set again.')) { setPassword(null); Storage.newPassword(); shared.passwordChanged(); toast('Data password removed'); }
      return;
    }
    setDialog({ title: mode === 'set' ? 'Set the data password' : 'New data password', confirmNew: true,
      onSubmit: async pw => { Storage.newPassword(); setPassword(pw); shared.passwordChanged(); setDialog(null); toast('Data password set. Notes are now scrambled before they are saved or sent.'); } });
  };

  // ── Import / export
  const onExport = () => Storage.exportFile(entries, { ...settings, isSample }, password).then(() => toast('Exported' + (password ? ' (encrypted)' : ''))).catch(e => toast(e.message));
  const onImport = async file => {
    if (importing) return;   // a second click while a file is open is ignored
    setImporting({ stage: 'reading' }); setImportError(null);
    try {
      const stored = await Storage.readFile(file);
      const apply = raw => {
        // A file may carry days only (for example a restore built from an older spreadsheet); then this device's settings stay as they are
        const hasSettings = !!raw.settings && typeof raw.settings === 'object';
        const s = Security.validateSettings(hasSettings ? raw.settings : settings), days = Security.validateEntries(raw.entries, s), n = Object.keys(days).length;
        const keys = { apiKey: settings.apiKey, geminiKey: settings.geminiKey, onlineVerified: settings.onlineVerified, onlineAck: settings.onlineAck };
        // An import is a deliberate restore: the file's settings win over this device and over the shared log (stamped now so they sync out),
        // and with Replace every day from the file is stamped now too, so it overwrites the shared copy instead of losing to it.
        const now = new Date().toISOString();
        const fileSettings = hasSettings ? { ...s, ...keys, _u: now } : settings;
        const settingsNote = hasSettings ? 'settings taken from the file' : 'settings unchanged (the file has none)';
        const dates = Object.keys(days).sort();
        const replace = () => { adopt({ entries: Object.fromEntries(Object.entries(days).map(([ds, e]) => [ds, { ...e, _u: now }])), settings: fileSettings }, false); setImporting(null); toast('Replaced with ' + n + ' days, ' + settingsNote); };
        const merge = () => {
          const m = Sync.mergeDays(isSample ? {} : entries, Object.entries(days).map(([ds, entry]) => ({ ds, _u: entry._u, entry })));
          adopt({ entries: m.entries, settings: fileSettings }, false); setImporting(null);
          toast('Merged: ' + n + ' days from the file, ' + Object.keys(m.entries).length + ' days now, ' + settingsNote);
        };
        const choose = { stage: 'choose', fileName: file.name, days: n, first: dates[0], last: dates[dates.length - 1], onMerge: merge, onCancel: () => setImporting(null) };
        choose.onReplace = () => setImporting({ stage: 'confirm-replace', fileName: file.name, days: n, local: isSample ? 0 : Object.keys(entries).length, shared: shared.state.status === 'ready', onExport, onConfirm: replace, onCancel: () => setImporting(choose) });
        setImporting(choose);
      };
      const fail = e => { setImporting(null); setImportError(e.message); };
      if (stored.encrypted) {
        const tryPw = async pw => { try { const r = await Storage.unpack(stored, pw); setDialog(null); apply(r); } catch (e) { if (/Decryption failed/.test(e.message)) setDialog(d => ({ ...d, error: 'That is not the data password this file was saved with.' })); else { setDialog(null); fail(e); } } };
        if (password) { try { return apply(await Storage.unpack(stored, password)); } catch (e) { if (!/Decryption failed/.test(e.message)) return fail(e); /* saved with another data password → ask */ } }
        setImporting(null);
        setDialog({ title: 'Data password for this file', onSubmit: tryPw, onCancel: () => setDialog(null) });
      } else apply(await Storage.unpack(stored, null));
    } catch (e) { setImporting(null); setImportError(e.message); }
  };

  const onReset = () => { if (confirm('Replace everything in this browser with the sample data?')) { adopt(sampleData(), true); toast('Sample data loaded'); } };
  const onErase = async (silent) => {
    if (silent !== true && !confirm('Erase everything in this browser? Notes, settings, the data password and your shared-log sign-in are removed from this device. The shared log itself is not touched. This cannot be undone.')) return;
    if (silent !== true) { try { await shared.signOut(); } catch { /* best effort */ } Sync.adapter.forgetDevice && Sync.adapter.forgetDevice(); }   // after a wipe the owner keeps the session (silent path)
    Storage.clear(); setPassword(null); shared.passwordChanged(); adopt({ entries: {}, settings: defaultSettings() }, false); toast('Erased');
  };
  const goSignIn = () => { setView('settings'); setTimeout(() => { const i = document.querySelector('input[type=email]'); if (i) { i.scrollIntoView({ block: 'center' }); i.focus(); } }, 150); };
  const openDay = (ds, tab) => { setDate(ds); setView(tab || 'school'); window.scrollTo(0, 0); };
  const openReview = (ds, key) => setReviewing({ ds, key });
  const saveReview = r => { updateEntry(reviewing.ds, { reviews: { ...entries[reviewing.ds].reviews, [reviewing.key]: r } }); setReviewing(null); toast('Decision saved'); };

  if (phase === 'loading') return h('main', null, h('p', { className: 'muted' }, 'Loading…'));
  if (phase === 'locked') return h(PasswordDialog, { title: 'Enter the data password to open', onSubmit: unlock, error: dialog && dialog.error });
  if (phase === 'recovery') return h('main', null, h(Card, { title: 'Your saved notes could not be opened' },
    h('p', { style: { color: 'var(--bad)', fontWeight: 600 } }, loadError),
    h('p', null, 'Nothing has been deleted. Download a copy now and keep it; then you can try again, or send the file to whoever supports this app.'),
    h('div', { className: 'row' }, h('button', { className: 'btn primary', onClick: () => downloadStored() }, 'Download a copy'), h('button', { className: 'btn', onClick: () => location.reload() }, 'Try again')),
    h('hr', { style: { margin: '14px 0', border: 0, borderTop: '1px solid var(--border)' } }),
    h('button', { className: 'btn danger', onClick: () => { if (confirm('Start fresh? The unreadable copy is removed from this browser. Keep the file you downloaded.')) { Storage.clear(); adopt(sampleData(), true); } } }, 'Start fresh (keeps the downloaded copy only)')));
  const reviewNote = reviewing && scored[reviewing.ds + '|' + reviewing.key];

  return h(React.Fragment, null,
    h('header', null,
      h('div', { className: 'bar' }, h('h1', { className: 'row', style: { gap: 8 } }, ICON_DATA && h('img', { src: ICON_DATA, alt: '', width: 26, height: 26, style: { display: 'block' } }), APP_NAME + ' · ' + settings.childName),
        password && h(Badge, { kind: 'ok', title: 'Data is encrypted' }, 'Encrypted'),
        shared.state.status === 'ready' && h(Badge, { kind: shared.state.error ? 'bad' : 'info', title: shared.state.error || (shared.state.last ? 'Last synced ' + shared.state.last.toLocaleTimeString() : 'Syncing…') }, shared.state.error ? 'Sync problem' : shared.state.last ? 'Shared' : 'Syncing…'),
        shared.state.status === 'resuming' && h(Badge, { kind: '' }, 'Reconnecting…'),
        (shared.state.status === 'signed-out' || shared.state.status === 'no-vault') && shared.state.expired && h('button', { className: 'badge warn', onClick: goSignIn }, 'Not signed in · Sign in'),
        (() => { const oe = ONLINE[settings.onlineEngine], on = oe && settings[oe.keyField]; return h(Badge, { kind: on ? 'info' : '', title: 'Engines scoring your notes' }, on ? 'Offline + ' + oe.label.split(' ')[0] : 'Offline scoring'); })(),
        h('span', { className: 'status', role: 'status' }, saveState)),
      h('nav', { className: 'tabs', role: 'tablist' }, NAV.map(([id, label]) => h('button', { key: id, role: 'tab', 'aria-selected': view === id, onClick: () => { setView(id); window.scrollTo(0, 0); } }, label,
        id === 'iep' && review.length > 0 && h('span', { className: 'count', 'aria-label': review.length + ' notes to review', title: review.length + ' notes to review' }, review.length))))),
    h('main', null,
      isSample && h('div', { className: 'banner' }, 'Showing made-up sample data (Nov 2 – Dec 7, 2026). Edit anything to start your own, or erase it in Settings.'),
      !preview && (view === 'school' || view === 'home') && h(LogView, { tab: view, entries, settings, date, setDate, updateEntry, scored, openReview, toast, status: { onSignIn: goSignIn, onSetPassword: () => { setView('settings'); onPassword('set'); }, engine: engineStatus, shared: shared.state, password, saveState } }),
      view === 'iep' && !preview && h(IEPView, { status, review, uncat: notes.filter(n => isUncategorized(scored[n.ds + '|' + n.key])).length, openDay, openReview, onPreview: () => { setPreview(true); window.scrollTo(0, 0); } }),
      !preview && view === 'insights' && h(InsightsView, { insights, status }),
      !preview && view === 'charts' && h(ChartsView, { rows, settings }),
      !preview && view === 'settings' && h(SettingsView, { settings, setSettings, password, onExport, onImport, onPassword, onReset, onErase, notes: notesForCompare, toast, shared, engineStatus, entries, importError, dismissImportError: () => setImportError(null), importBusy: !!importing }),
      !preview && view === 'research' && h(ResearchView, null),
      h(PrintSummary, { settings, notes, review, preview, onClose: () => setPreview(false) }),
      h('p', { className: 'muted', style: { textAlign: 'center', marginTop: 24 } }, APP_NAME + ' v' + APP_VERSION + (shared.state.status === 'ready' ? ' · shared log, encrypted before upload' : ' · data stays in this browser'))),
    importing && importing.stage === 'reading' && h('div', { className: 'modal', role: 'dialog', 'aria-label': 'Opening file' }, h('div', { className: 'card' }, h('p', { style: { margin: 0 } }, 'Opening file…'))),
    importing && importing.stage === 'choose' && h(ImportDialog, importing),
    importing && importing.stage === 'confirm-replace' && h(ReplaceDialog, importing),
    shared.state.link && shared.state.link.conflict && h(LinkConflictDialog, { link: shared.state.link, onStay: shared.dismissLink, onSwitch: () => shared.adoptLink().catch(e => toast(e.message)) }),
    shared.state.link && shared.state.link.needsPassword && h(PasswordDialog, { title: 'Welcome' + (shared.state.link.email ? ', ' + shared.state.link.email : '') + ' — choose your account password', note: 'This password is only for signing in. Next you will enter the data password and the join code.', confirmNew: true,
      onSubmit: pw => shared.setAccountPassword(pw).then(() => { toast('Account password set. Next: step 1, the data password.'); setView('settings'); }).catch(e => toast(e.message)), onCancel: shared.dismissLink }),
    dialog && h(PasswordDialog, { ...dialog, onCancel: dialog.onCancel || (() => setDialog(null)) }),
    reviewNote && h(ReviewDialog, { note: reviewNote, onSave: saveReview, onCancel: () => setReviewing(null) }),
    toastMsg && h('div', { className: 'toast', role: 'status' }, toastMsg));
}

ReactDOM.createRoot(document.getElementById('root')).render(h(ErrorBoundary, null, h(App)));
