// ═══════════════════════════════════════════════════════════════════════════════
// MIGRATIONS — every stored or imported payload carries `schema`; older ones are
// upgraded here in order, before validation. Add a step, bump SCHEMA_VERSION.
// ═══════════════════════════════════════════════════════════════════════════════

const SCHEMA_VERSION = 2;

const MIGRATIONS = {
  // 1 → 2 (v0.4): engines.claude → onlineEngine; homeBlocks; per-day updatedAt (_u) for sync
  2(p) {
    const s = p.settings && typeof p.settings === 'object' && !Array.isArray(p.settings) ? p.settings : {};
    if (!s.onlineEngine) s.onlineEngine = s.engines && s.engines.claude === true ? 'claude' : 'none';
    if (s.engines) delete s.engines.claude;
    if (!Array.isArray(s.homeBlocks)) s.homeBlocks = DEFAULT_HOME_BLOCKS;
    const stamp = '2000-01-01T00:00:00.000Z';   // older than any real edit, so a synced copy always wins
    if (!p.entries || typeof p.entries !== 'object') p.entries = {};
    for (const e of Object.values(p.entries)) if (e && typeof e === 'object' && !e._u) e._u = stamp;
    if (!s._u) s._u = stamp;
    p.settings = s;
    return p;
  }
};

function migratePayload(p) {
  if (!p || typeof p !== 'object') return p;
  let v = Number.isInteger(p.schema) ? p.schema : 1;
  if (v > SCHEMA_VERSION) throw new Error('This file was made by a newer version of the app (schema ' + v + '). Update the app first.');
  while (v < SCHEMA_VERSION) { v += 1; p = MIGRATIONS[v](p); }
  p.schema = SCHEMA_VERSION;
  return p;
}
