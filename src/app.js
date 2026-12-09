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
  const [date, setDate] = useState('2026-12-04');           // sample opens on a school day
  const [dialog, setDialog] = useState(null);               // password dialog { title, confirmNew, error, onSubmit }
  const [reviewing, setReviewing] = useState(null);
  const [importing, setImporting] = useState(null);
  const [preview, setPreview] = useState(false);              // one-page summary shown on screen           // import choice dialog props         // { ds, key }
  const [toastMsg, toast] = useToast();

  const adopt = (raw, sample) => {
    const s = Security.validateSettings(raw.settings);
    for (const k of ['apiKey', 'geminiKey']) if (raw.settings && typeof raw.settings[k] === 'string') s[k] = Security.sanitizeText(raw.settings[k], 200);   // device-local keys
    setSettings(s); setEntries(Security.validateEntries(raw.entries, s)); setIsSample(!!sample); setPhase('ready');
  };

  useEffect(() => {   // load once
    (async () => {
      try {
        const r = await Storage.load(null);
        if (!r) return adopt(sampleData(), true);
        if (r.needsPassword) return setPhase('locked');
        adopt(r, r.settings && r.settings.isSample);
      } catch (e) { toast('Saved data could not be read: ' + e.message); adopt(sampleData(), true); }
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
      if (confirm('Remove the password? Data will be stored unencrypted in this browser.')) { setPassword(null); Storage.newPassword(); toast('Password removed'); }
      return;
    }
    setDialog({ title: mode === 'set' ? 'Set a password' : 'New password', confirmNew: true,
      onSubmit: async pw => { Storage.newPassword(); setPassword(pw); setDialog(null); toast('Password set. Data is now encrypted.'); } });
  };

  // ── Import / export
  const onExport = () => Storage.exportFile(entries, { ...settings, isSample }, password).then(() => toast('Exported' + (password ? ' (encrypted)' : ''))).catch(e => toast(e.message));
  const onImport = async file => {
    try {
      const stored = await Storage.readFile(file);
      const apply = raw => {
        const s = Security.validateSettings(raw.settings), days = Security.validateEntries(raw.entries, s), n = Object.keys(days).length;
        const keys = { apiKey: settings.apiKey, geminiKey: settings.geminiKey, onlineVerified: settings.onlineVerified };
        // An import is a deliberate restore: the file's settings win over this device and over the shared log (stamped now so they sync out),
        // and with Replace every day from the file is stamped now too, so it overwrites the shared copy instead of losing to it.
        const now = new Date().toISOString();
        const fileSettings = { ...raw.settings, ...keys, _u: now };
        const replace = () => { adopt({ entries: Object.fromEntries(Object.entries(days).map(([ds, e]) => [ds, { ...e, _u: now }])), settings: fileSettings }, false); setImporting(null); toast('Replaced with ' + n + ' days and the settings from the file'); };
        const merge = () => {
          const m = Sync.mergeDays(isSample ? {} : entries, Object.entries(days).map(([ds, entry]) => ({ ds, _u: entry._u, entry })));
          adopt({ entries: m.entries, settings: fileSettings }, false); setImporting(null);
          toast('Merged: ' + n + ' days from the file, ' + Object.keys(m.entries).length + ' days now, settings taken from the file');
        };
        setImporting({ fileName: file.name, days: n, onMerge: merge, onReplace: () => { if (confirm('Replace everything in this browser with the file? Export first if unsure.')) replace(); }, onCancel: () => setImporting(null) });
      };
      if (stored.encrypted) {
        const tryPw = async pw => { try { const r = await Storage.unpack(stored, pw); setDialog(null); apply(r); } catch { setDialog(d => ({ ...d, error: 'Wrong password' })); } };
        if (password) { try { return apply(await Storage.unpack(stored, password)); } catch { /* different password → ask */ } }
        setDialog({ title: 'Password for this file', onSubmit: tryPw, onCancel: () => setDialog(null) });
      } else apply(await Storage.unpack(stored, null));
    } catch (e) { toast('Import failed: ' + e.message); }
  };

  const onReset = () => { if (confirm('Replace everything with the sample data?')) { adopt(sampleData(), true); toast('Sample data loaded'); } };
  const onErase = (silent) => { if (silent === true || confirm('Erase all data and settings in this browser? This cannot be undone.')) { Storage.clear(); setPassword(null); adopt({ entries: {}, settings: defaultSettings() }, false); toast('Erased'); } };
  const openDay = (ds, tab) => { setDate(ds); setView(tab || 'school'); window.scrollTo(0, 0); };
  const openReview = (ds, key) => setReviewing({ ds, key });
  const saveReview = r => { updateEntry(reviewing.ds, { reviews: { ...entries[reviewing.ds].reviews, [reviewing.key]: r } }); setReviewing(null); toast('Decision saved'); };

  if (phase === 'loading') return h('main', null, h('p', { className: 'muted' }, 'Loading…'));
  if (phase === 'locked') return h(PasswordDialog, { title: 'Enter password to open', onSubmit: unlock, error: dialog && dialog.error });
  const reviewNote = reviewing && scored[reviewing.ds + '|' + reviewing.key];

  return h(React.Fragment, null,
    h('header', null,
      h('div', { className: 'bar' }, h('h1', { className: 'row', style: { gap: 8 } }, ICON_DATA && h('img', { src: ICON_DATA, alt: '', width: 26, height: 26, style: { display: 'block' } }), APP_NAME + ' · ' + settings.childName),
        password && h(Badge, { kind: 'ok', title: 'Data is encrypted' }, 'Encrypted'),
        shared.state.status === 'ready' && h(Badge, { kind: shared.state.error ? 'bad' : 'info', title: shared.state.error || (shared.state.last ? 'Last synced ' + shared.state.last.toLocaleTimeString() : 'Syncing…') }, shared.state.error ? 'Sync problem' : shared.state.last ? 'Shared' : 'Syncing…'),
        (() => { const oe = ONLINE[settings.onlineEngine], on = oe && settings[oe.keyField]; return h(Badge, { kind: on ? 'info' : '', title: 'Engines scoring your notes' }, on ? 'Offline + ' + oe.label.split(' ')[0] : 'Offline scoring'); })(),
        h('span', { className: 'status', role: 'status' }, saveState)),
      h('nav', { className: 'tabs', role: 'tablist' }, NAV.map(([id, label]) => h('button', { key: id, role: 'tab', 'aria-selected': view === id, onClick: () => { setView(id); window.scrollTo(0, 0); } }, label,
        id === 'iep' && review.length > 0 && h('span', { className: 'count', title: review.length + ' notes to review' }, review.length))))),
    h('main', null,
      isSample && h('div', { className: 'banner' }, 'Showing made-up sample data (Nov 2 – Dec 7, 2026). Edit anything to start your own, or erase it in Settings.'),
      !preview && (view === 'school' || view === 'home') && h(LogView, { tab: view, entries, settings, date, setDate, updateEntry, scored, openReview, toast, status: { onSignIn: () => { setView('settings'); setTimeout(() => { const i = document.querySelector('input[type=email]'); if (i) { i.scrollIntoView({ block: 'center' }); i.focus(); } }, 150); }, engine: engineStatus, shared: shared.state, password, saveState } }),
      view === 'iep' && !preview && h(IEPView, { status, review, uncat: notes.filter(n => isUncategorized(scored[n.ds + '|' + n.key])).length, openDay, openReview, onPreview: () => { setPreview(true); window.scrollTo(0, 0); } }),
      !preview && view === 'insights' && h(InsightsView, { insights, status }),
      !preview && view === 'charts' && h(ChartsView, { rows, settings }),
      !preview && view === 'settings' && h(SettingsView, { settings, setSettings, password, onExport, onImport, onPassword, onReset, onErase, notes: notesForCompare, toast, shared, engineStatus, entries }),
      !preview && view === 'research' && h(ResearchView, null),
      h(PrintSummary, { settings, notes, review, preview, onClose: () => setPreview(false) }),
      h('p', { className: 'muted', style: { textAlign: 'center', marginTop: 24 } }, APP_NAME + ' v' + APP_VERSION + (shared.state.status === 'ready' ? ' · shared log, encrypted before upload' : ' · data stays in this browser'))),
    importing && h(ImportDialog, importing),
    shared.state.link && shared.state.link.needsPassword && h(PasswordDialog, { title: 'Welcome' + (shared.state.link.email ? ', ' + shared.state.link.email : '') + ' · choose your account password', confirmNew: true,
      onSubmit: pw => shared.setAccountPassword(pw).then(() => toast('Account password set. Now set the data password under Data & privacy and enter the join code.')).catch(e => toast(e.message)), onCancel: shared.dismissLink }),
    dialog && h(PasswordDialog, { ...dialog, onCancel: dialog.onCancel || (() => setDialog(null)) }),
    reviewNote && h(ReviewDialog, { note: reviewNote, onSave: saveReview, onCancel: () => setReviewing(null) }),
    toastMsg && h('div', { className: 'toast', role: 'status' }, toastMsg));
}

ReactDOM.createRoot(document.getElementById('root')).render(h(ErrorBoundary, null, h(App)));
