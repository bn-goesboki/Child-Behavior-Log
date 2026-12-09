// ═══════════════════════════════════════════════════════════════════════════════
// ENCRYPTION — AES-256-GCM, PBKDF2-SHA256 600k (OWASP). Adapted from MHT.
// One salt per vault: the key is derived once per session and reused with a fresh IV per save.
// ═══════════════════════════════════════════════════════════════════════════════

const Crypto = {
  SALT_LENGTH: 16,
  IV_LENGTH: 12,
  ITERATIONS: 600000,
  _cache: [],   // up to 4 of { password, saltB64, iterations, key }: this browser's vault and the shared one use different salts

  validateEncryptedPayload(obj) {
    if (!obj || typeof obj !== 'object') return 'Missing encrypted payload';
    if (typeof obj.salt !== 'string' || typeof obj.iv !== 'string' || typeof obj.data !== 'string') return 'Encrypted payload missing required fields (salt, iv, data)';
    try {
      if (this.base64ToArray(obj.salt).length !== this.SALT_LENGTH) return 'Invalid salt length';
      if (this.base64ToArray(obj.iv).length !== this.IV_LENGTH) return 'Invalid IV length';
    } catch (e) { return 'Corrupted base64 in encrypted payload'; }
    if (obj.iterations !== undefined && (!Number.isInteger(obj.iterations) || obj.iterations < 1000 || obj.iterations > 5000000)) return 'Invalid iteration count';
    return null;
  },

  async deriveKey(password, salt, iterations) {
    const enc = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return window.crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iterations || this.ITERATIONS, hash: 'SHA-256' },
      keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  },

  // Derive once per (password, salt); later calls with the same pair reuse the key
  async keyFor(password, saltB64, iterations) {
    const it = iterations || this.ITERATIONS;
    const hit = this._cache.find(c => c.password === password && c.saltB64 === saltB64 && c.iterations === it);
    if (hit) return hit.key;
    const key = await this.deriveKey(password, this.base64ToArray(saltB64), it);
    this._cache = [{ password, saltB64, iterations: it, key }, ...this._cache].slice(0, 4);
    return key;
  },
  forget() { this._cache = []; },

  // saltB64: reuse the vault's salt when given (fast path), else a new one (first save / new password)
  async encrypt(plaintext, password, saltB64) {
    const salt = saltB64 || this.arrayToBase64(window.crypto.getRandomValues(new Uint8Array(this.SALT_LENGTH)));
    const iv = window.crypto.getRandomValues(new Uint8Array(this.IV_LENGTH));
    const key = await this.keyFor(password, salt, this.ITERATIONS);
    const ciphertext = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
    return { salt, iv: this.arrayToBase64(iv), data: this.arrayToBase64(new Uint8Array(ciphertext)), iterations: this.ITERATIONS };
  },

  async decrypt(obj, password) {
    const err = this.validateEncryptedPayload(obj);
    if (err) throw new Error(err);
    try {
      const key = await this.keyFor(password, obj.salt, obj.iterations || this.ITERATIONS);
      const plain = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.base64ToArray(obj.iv) }, key, this.base64ToArray(obj.data));
      return new TextDecoder().decode(plain);
    } catch (e) { throw new Error('Decryption failed - wrong password or corrupted data'); }   // the cache stays: one bad blob must not force a 600k-iteration re-derivation for every other row
  },

  arrayToBase64(arr) {
    let bin = '';
    for (let i = 0; i < arr.length; i += 0x8000) bin += String.fromCharCode.apply(null, arr.subarray(i, i + 0x8000));
    return btoa(bin);
  },
  base64ToArray(b64) {
    const binary = atob(b64);
    const arr = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
    return arr;
  },
  async sha256(str) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
  }
};
