// ═══════════════════════════════════════════════════════════════════════════════
// STORAGE — browser localStorage, optional AES-256-GCM password, JSON import/export
// Stored shape: { app, version, encrypted, data | salt+iv+data+iterations }
// ═══════════════════════════════════════════════════════════════════════════════

const Storage = {
  KEY: 'behavior_log_v1',
  BACKUP_KEY: 'behavior_log_backup_v1',
  _salt: null,   // salt of the vault currently open (reused so the key is derived once)

  _b64enc(str) { return Crypto.arrayToBase64(new TextEncoder().encode(str)); },
  _b64dec(b64) { return new TextDecoder().decode(Crypto.base64ToArray(b64)); },

  async pack(payload, password, reuseSalt) {
    const json = JSON.stringify(payload);
    if (password) return { app: APP_NAME, version: APP_VERSION, schema: SCHEMA_VERSION, encrypted: true, ...(await Crypto.encrypt(json, password, reuseSalt ? this._salt : null)) };
    return { app: APP_NAME, version: APP_VERSION, schema: SCHEMA_VERSION, encrypted: false, data: this._b64enc(json) };
  },

  async unpack(stored, password) {
    if (!stored || typeof stored !== 'object') throw new Error('Not a Behavior Log file');
    const withSchema = p => migratePayload({ schema: stored.schema, ...p });
    if (stored.encrypted) {
      if (!password) return { needsPassword: true };
      return withSchema(JSON.parse(await Crypto.decrypt(stored, password)));
    }
    if (typeof stored.data !== 'string') throw new Error('Not a Behavior Log file');
    return withSchema(JSON.parse(this._b64dec(stored.data)));
  },

  async save(entries, settings, password) {
    const cur = localStorage.getItem(this.KEY);
    // The backup is a copy of the last GOOD store: never copy garbage over it, and never keep a plaintext backup once a data password is on
    if (cur) { try { const o = JSON.parse(cur); if (o && o.app === APP_NAME) { if (password && o.encrypted !== true) localStorage.removeItem(this.BACKUP_KEY); else localStorage.setItem(this.BACKUP_KEY, cur); } } catch (e) { /* unreadable: leave the backup alone */ } }
    const packed = await this.pack({ entries, settings }, password, true);
    if (packed.encrypted) this._salt = packed.salt;
    localStorage.setItem(this.KEY, JSON.stringify(packed));
  },

  // → null (nothing saved) | { needsPassword } | { entries, settings }   (throws on bad password/corruption)
  async load(password) {
    const raw = localStorage.getItem(this.KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    const r = await this.unpack(stored, password);
    if (stored.encrypted && password) this._salt = stored.salt;
    return r;
  },

  newPassword() { this._salt = null; Crypto.forget(); },   // next save derives a fresh key with a fresh salt
  isEncrypted() { try { return JSON.parse(localStorage.getItem(this.KEY) || '{}').encrypted === true; } catch { return false; } },
  clear() { localStorage.removeItem(this.KEY); localStorage.removeItem(this.BACKUP_KEY); this.newPassword(); },

  // Export: same format as storage; encrypted when a password is set. API key never leaves the device.
  async exportFile(entries, settings, password) {
    const { apiKey, geminiKey, onlineVerified, onlineAck, ...shareable } = settings;   // device-local: keys, the key-tested flag and the one-time acknowledgement
    const out = await this.pack({ entries, settings: shareable }, password, true);
    out.exportDate = new Date().toISOString();
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'behavior-log-' + todayStr() + (password ? '-encrypted' : '') + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  readFile(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file'));
      if (file.size > LIMITS.importBytes) return reject(new Error('File is larger than 10 MB'));
      const r = new FileReader();
      r.onload = () => { try { resolve(JSON.parse(r.result)); } catch { reject(new Error('File is not valid JSON')); } };
      r.onerror = () => reject(new Error('Could not read file'));
      r.readAsText(file);
    });
  }
};
