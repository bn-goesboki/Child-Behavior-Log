// ═══════════════════════════════════════════════════════════════════════════════
// SYNC — the seam between the app and shared storage.
// Every adapter stores the SAME thing: an encrypted blob per day plus one for settings.
// Encryption happens in the browser with the shared password (Crypto); the server
// only ever sees ciphertext. Conflicts: last write wins per day, by `_u` (ISO time).
//
//   Sync.adapter        LocalSync (default) | SupabaseSync (when CONFIG.supabaseUrl is set, v0.5)
//   adapter.ready()     → bool   can talk to the backend right now
//   adapter.signIn(email, password) / signOut() / user()
//   adapter.pull(since) → { days: [{ ds, blob, _u, by }], settings: { blob, _u } | null }
//   adapter.push(days, settings)   days: [{ ds, blob, _u }]
//
// Merge is pure and tested in Node (dist/core.js): mergeDays(local, remote).
// ═══════════════════════════════════════════════════════════════════════════════

const Sync = {
  adapter: null,
  init() { this.adapter = CONFIG.supabaseUrl && CONFIG.supabaseAnonKey ? new SupabaseSync(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey) : new LocalSync(); return this.adapter; },
  // What leaves the device (encrypted): settings without keys or sample flag
  shareableSettings(s) { const { apiKey, geminiKey, isSample, onlineVerified, onlineAck, ...rest } = s; return rest; },

  // Per-day merge, newest `_u` wins; ties keep local. Returns { entries, toPush: [ds...], changed: bool }
  t(iso) { const n = Date.parse(iso || ''); return Number.isFinite(n) ? n : 0; },   // timestamps compare as numbers: Postgres returns +00:00, browsers write Z
  mergeDays(localEntries, remoteDays) {
    const entries = { ...localEntries }, toPush = new Set(Object.keys(localEntries));
    let changed = false;
    for (const r of remoteDays || []) {
      const l = entries[r.ds], ru = this.t(r._u), lu = l ? this.t(l._u) : -1;
      if (!l || ru > lu) { entries[r.ds] = r.entry; changed = true; toPush.delete(r.ds); }
      else if (ru === lu) toPush.delete(r.ds);
    }
    return { entries, toPush: [...toPush], changed };
  }
};

// This-browser-only: nothing leaves the device. Present so the app has one code path.
class LocalSync {
  get kind() { return 'local'; }
  ready() { return false; }
  user() { return null; }
  async signIn() { throw new Error('Shared storage is not set up in this build'); }
  async signOut() {}
  async wipe() { throw new Error('Shared storage is not in this build'); }
  async pull() { return { days: [], settings: null }; }
  async push() {}
}

// ── Supabase adapter: GoTrue (email + password) and PostgREST over fetch; no SDK, keeps the single file.
// Device-local state (never synced, never exported): refresh token, chosen vault.
class SupabaseSync {
  constructor(url, anonKey) { this.url = url.replace(/\/$/, ''); this.anon = anonKey; this.session = null; this.vault = null; this._load(); this._watchOtherTabs(); }
  get kind() { return 'supabase'; }
  static DEVICE_KEY = 'behavior_log_device_v1';

  _load() { try { const d = JSON.parse(localStorage.getItem(SupabaseSync.DEVICE_KEY) || '{}'); this.refresh = typeof d.refresh === 'string' ? d.refresh : null; this.vaultId = typeof d.vaultId === 'string' ? d.vaultId : null; this.userId = typeof d.userId === 'string' ? d.userId : null; this.userEmail = typeof d.userEmail === 'string' ? d.userEmail : null; } catch { this.refresh = null; this.vaultId = null; } }
  _store() { localStorage.setItem(SupabaseSync.DEVICE_KEY, JSON.stringify({ refresh: this.refresh, vaultId: this.vaultId, userId: this.userId || null, userEmail: this.userEmail || null })); }

  ready() { return !!(this.session && this.vault); }
  user() { return this.session ? { id: this.session.user.id, email: this.session.user.email } : null; }

  async _fetch(path, opts = {}, auth = true) {
    const headers = { apikey: this.anon, 'content-type': 'application/json', ...(opts.headers || {}) };
    if (auth) { await this._ensureToken(); headers.authorization = 'Bearer ' + this.session.access_token; }
    const res = await fetch(this.url + path, { ...opts, headers, signal: AbortSignal.timeout(20000) });   // one hung request must not stall every later sync
    const text = await res.text();
    let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!res.ok) {
      const msg = body && (body.msg || body.message || body.error_description || body.error || body.hint) || ('HTTP ' + res.status);
      const e = new Error(String(msg).slice(0, 200)); e.status = res.status; throw e;
    }
    return body;
  }
  _setSession(s) {
    if (!s || !s.access_token || !s.refresh_token || !s.user) throw new Error('Unexpected sign-in response');
    this.session = { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: Date.now() + Math.max(60, (s.expires_in || 3600) - 60) * 1000, user: { id: s.user.id, email: s.user.email } };
    this.refresh = s.refresh_token; this.userId = s.user.id; this.userEmail = s.user.email; this._store();
  }
  _storedRefresh() { try { return (JSON.parse(localStorage.getItem(SupabaseSync.DEVICE_KEY) || '{}') || {}).refresh || null; } catch { return null; } }
  _refreshCall(rt) { return this._fetch('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: rt }) }, false); }
  // Refresh tokens rotate: each one works once. So: one refresh at a time (sync, member list and scoring can overlap), prefer the token another tab
  // stored most recently, and give up the sign-in only on a definite "invalid token" answer, never on a network blip or a server error.
  async _ensureToken() {
    if (this.session && Date.now() < this.session.expires_at) return;
    if (this._refreshing) return this._refreshing;
    this._refreshing = (async () => {
      let rt = this.session ? this.session.refresh_token : this.refresh;
      const stored = this._storedRefresh(); if (stored && stored !== rt) rt = stored;
      if (!rt) { const e = new Error('Not signed in'); e.auth = true; throw e; }
      const definite = e => e && (e.status === 400 || e.status === 401 || e.status === 403);
      try { this._setSession(await this._refreshCall(rt)); return; }
      catch (e) {
        if (!definite(e)) { const t = new Error('Cannot reach the sign-in server right now; retrying'); t.transient = true; throw t; }
        const again = this._storedRefresh();   // another tab may have rotated the token while this call was in flight
        if (again && again !== rt) { try { this._setSession(await this._refreshCall(again)); return; } catch (e2) { if (!definite(e2)) { const t = new Error('Cannot reach the sign-in server right now; retrying'); t.transient = true; throw t; } } }
        this.session = null; this.refresh = null; this._store();
        const x = new Error('Session expired, sign in again'); x.auth = true; throw x;
      }
    })().finally(() => { this._refreshing = null; });
    return this._refreshing;
  }
  // Another tab of this browser signed in, signed out or rotated the refresh token: follow it instead of fighting over it
  _watchOtherTabs() {
    if (typeof window === 'undefined' || this._watching) return; this._watching = true;
    window.addEventListener('storage', ev => {
      if (ev.key !== SupabaseSync.DEVICE_KEY) return;
      const now = this._storedRefresh();
      if (now && now !== this.refresh) { this.refresh = now; if (this.session) this.session.refresh_token = now; }
      if (!now && this.refresh) { this.refresh = null; this.session = null; }
    });
  }

  // Resume on page load: refresh token → session → vault. Returns true when ready.
  async resume() {
    if (!this.refresh) return false;
    try { await this._ensureToken(); } catch { return false; }
    await this._loadVault();
    return this.ready();
  }
  async signUp(email, password) {
    const r = await this._fetch('/auth/v1/signup', { method: 'POST', body: JSON.stringify({ email, password }) }, false);
    if (r && r.access_token) { this._setSession(r); return 'signed-in'; }
    return 'confirm-email';   // project has "Confirm email" on: the person must click the link, then sign in
  }
  async signIn(email, password) {
    this._setSession(await this._fetch('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) }, false));
    await this._loadVault();
  }
  async signOut() {
    try { if (this.session) await this._fetch('/auth/v1/logout', { method: 'POST' }); } catch { /* best effort */ }
    this.session = null; this.refresh = null; this.vault = null; this._store();
  }

  async vaults() { return (await this._fetch('/rest/v1/rpc/my_vaults', { method: 'POST', body: '{}' })) || []; }
  // Owner only (enforced by the database, supabase/schema-v3.sql): deletes every day and the settings row of the current shared log. Returns the number of days removed.
  async wipe() { if (!this.vault) throw new Error('No shared log selected'); const n = await this._fetch('/rest/v1/rpc/wipe_vault', { method: 'POST', body: JSON.stringify({ p_vault: this.vault.id }) }); return Number(n) || 0; }
  async members() { if (!this.vault) return []; const r = await this._fetch('/rest/v1/rpc/vault_members', { method: 'POST', body: JSON.stringify({ p_vault: this.vault.id }) }); return Array.isArray(r) ? r : []; }
  // An invite, confirmation or password-reset link from Supabase lands here with tokens in the URL fragment. Adopt them, then clear the URL.
  async fromLink() {
    const frag = location.hash.startsWith('#') ? new URLSearchParams(location.hash.slice(1)) : null;
    if (!frag || !frag.get('access_token') || !frag.get('refresh_token')) return null;
    const type = frag.get('type') || '';
    if (!['invite', 'recovery', 'magiclink', 'signup', 'email_change'].includes(type)) { history.replaceState(null, '', location.pathname + location.search); return null; }   // only links Supabase itself sends
    const me = await fetch(this.url + '/auth/v1/user', { headers: { apikey: this.anon, authorization: 'Bearer ' + frag.get('access_token') }, signal: AbortSignal.timeout(20000) }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (!me || !me.id) return null;
    const tokens = { access_token: frag.get('access_token'), refresh_token: frag.get('refresh_token'), expires_in: Number(frag.get('expires_in')) || 3600, user: me };
    history.replaceState(null, '', location.pathname + location.search);
    // A device that is already signed in as someone else never switches silently: the app asks first (login CSRF guard)
    if ((this.refresh || this.userId) && this.userId && me.id !== this.userId) return { type, conflict: true, email: me.email, current: this.userEmail || 'another account', tokens };
    this._setSession(tokens);
    return { type, email: me.email, needsPassword: type === 'invite' || type === 'recovery' || type === 'magiclink' };
  }
  async adoptLink(tokens) { this._setSession(tokens); this.vault = null; this.vaultId = null; this._store(); await this._loadVault(); }
  forgetDevice() { this.session = null; this.refresh = null; this.vault = null; this.vaultId = null; this.userId = null; this.userEmail = null; try { localStorage.removeItem(SupabaseSync.DEVICE_KEY); } catch { /* storage unavailable */ } }
  async setAccountPassword(password) { await this._fetch('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password }) }); }
  async _loadVault() {
    const list = await this.vaults();
    this.vault = list.find(v => v.id === this.vaultId) || (list.length === 1 ? list[0] : null);
    if (this.vault) { this.vaultId = this.vault.id; this._store(); }
    return list;
  }
  useVault(v) { this.vault = v; this.vaultId = v ? v.id : null; this._store(); }

  // A new shared log: fresh salt, check blob = encrypt('ok') so other devices can verify the password
  async createVault(name, password) {
    if (!password) throw new Error('Set the data password first');   // Crypto.encrypt('ok', null) would encrypt with the string "null"
    const check = await Crypto.encrypt('ok', password, null);
    const salt = check.salt; delete check.salt;
    const r = await this._fetch('/rest/v1/rpc/create_vault', { method: 'POST', body: JSON.stringify({ p_name: name, p_salt: salt, p_check: check }) });
    const row = Array.isArray(r) ? r[0] : r;
    await this._loadVault();
    this.useVault(this.vault || { id: row.id, name, salt, check_blob: check, join_code: row.join_code, role: 'owner' });
    return this.vault;
  }
  async joinVault(code) {
    const id = await this._fetch('/rest/v1/rpc/join_vault', { method: 'POST', body: JSON.stringify({ p_code: String(code).trim().toLowerCase() }) });
    this.vaultId = typeof id === 'string' ? id : (id && id.join_vault) || this.vaultId;
    await this._loadVault();
    return this.vault;
  }
  // Owner only: this password becomes the log's data password (new check blob, same salt). Needs schema-v4.sql.
  async setVaultCheck(password) {
    if (!this.vault) throw new Error('No shared log selected');
    if (!password) throw new Error('Set the data password first');
    const check = await Crypto.encrypt('ok', password, this.vault.salt); delete check.salt;
    await this._fetch('/rest/v1/rpc/set_vault_check', { method: 'POST', body: JSON.stringify({ p_vault: this.vault.id, p_check: check }) });
    this.vault = { ...this.vault, check_blob: check }; this._store();
  }
  // Does this password open the vault? (decrypts the check blob; also warms the key cache)
  async checkPassword(password) {
    const once = async () => { try { return (await Crypto.decrypt({ ...this.vault.check_blob, salt: this.vault.salt }, password)) === 'ok'; } catch { return false; } };
    if (await once()) return true;
    // The owner may have made a new password the log's password since this device loaded the vault row: read it again and try once more
    try { await this._loadVault(); } catch { return false; }
    return this.vault ? once() : false;
  }

  async _enc(obj, password) { const c = await Crypto.encrypt(JSON.stringify(obj), password, this.vault.salt); delete c.salt; return c; }
  async _dec(blob, password) { return JSON.parse(await Crypto.decrypt({ ...blob, salt: this.vault.salt }, password)); }

  // Rows changed after `since` (ISO) → decrypted. Rows this password cannot open are skipped and counted.
  async pull(since, password) {
    // The cursor is server_at (set by the database, schema-v4.sql), never the device clock: a late upload or a wrong clock cannot hide rows.
    const q = '/rest/v1/days?select=ds,blob,updated_at,updated_by,server_at&vault_id=eq.' + this.vault.id + (since ? '&server_at=gt.' + encodeURIComponent(since) : '') + '&order=server_at.asc&limit=2000';
    const rows = (await this._fetch(q)) || [];
    const days = [], bad = [], cap = Date.now() + 5 * 60 * 1000;
    for (const r of rows) {
      if (!Security.isValidDate(r.ds)) continue;
      try {
        const entry = await this._dec(r.blob, password);
        if (!entry._u || Sync.t(entry._u) > cap) entry._u = new Date(r.updated_at).toISOString();   // a future-dated edit must not win every merge forever
        days.push({ ds: r.ds, _u: entry._u, by: r.updated_by, entry });
      } catch { bad.push(r.ds); }
    }
    let settings = null;
    const sr = await this._fetch('/rest/v1/vault_settings?select=blob,updated_at,server_at&vault_id=eq.' + this.vault.id + (since ? '&server_at=gt.' + encodeURIComponent(since) : ''));
    if (Array.isArray(sr) && sr[0]) { try { settings = { _u: sr[0].updated_at, server_at: sr[0].server_at, value: await this._dec(sr[0].blob, password) }; } catch { bad.push('settings'); } }
    const stamps = rows.map(r => r.server_at).concat(settings && settings.server_at ? [settings.server_at] : []).filter(Boolean).sort();
    return { days, settings, bad, newest: stamps.length ? stamps[stamps.length - 1] : since };
  }
  // Upsert days (each { ds, entry }) and optionally settings. The server never sees plaintext.
  async push(days, settings, password) {
    const me = this.session.user.id;
    if (days.length) {
      const rows = [];
      for (const d of days) rows.push({ vault_id: this.vault.id, ds: d.ds, blob: await this._enc(d.entry, password), updated_at: d.entry._u, updated_by: me });
      for (let i = 0; i < rows.length; i += 100) await this._fetch('/rest/v1/days?on_conflict=vault_id,ds', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(i, i + 100)) });
    }
    if (settings) await this._fetch('/rest/v1/vault_settings?on_conflict=vault_id', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ vault_id: this.vault.id, blob: await this._enc(settings, password), updated_at: settings._u, updated_by: me }]) });
  }
}
