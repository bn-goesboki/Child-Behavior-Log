# Behavior Log v0.4.0 · fuzz and penetration test report

Date: Dec 8, 2026. Target: `dist/index.html` (single-file app) and `dist/core.js` (non-UI logic). Tester: automated scripts in `tests/` run in headless Chrome and Node; no live Supabase project was reachable from the test machine, so the server side was exercised against a mock that enforces the same membership rules as `supabase/schema.sql`.

## What was tested

| Area | Method | Script |
|---|---|---|
| Scorer, validators, migrations, merge, statistics, crypto | 50,200 random and adversarial inputs (type confusion, prototype keys, control characters, huge and deeply nested values, regex-DoS probes, NaN/Infinity) | `tests/fuzz.test.js` |
| Stored XSS | 9 payloads typed into school notes, home notes, activities, child name, block and variable labels; then every tab rendered | `tests/pen.test.js` |
| Hostile import files | script payloads, `__proto__` keys, injected API keys, bad dates and ids, 5,000-char labels, 500 choice options, invalid JSON, wrong file type, future schema, 11 MB file, 100,000-deep nesting | `tests/pen.test.js` |
| Tampered browser storage | corrupted encrypted vault, garbage, type-confused payload | `tests/pen.test.js` |
| Secrets | export contents, local storage after sign-in, every network request body | `tests/pen.test.js`, `tests/sync.test.js` |
| Content Security Policy | outbound fetch to an unlisted host, inline event handler injection | `tests/pen.test.js` |
| Shared storage | two isolated browsers, wrong data password, session resume, conflict resolution, settings sync | `tests/sync.test.js` |

## Findings and fixes

1. **Page freeze on certain notes (high).** A `NaN` in a chart or correlation series made the ranking loop in Spearman spin forever, freezing the tab. Trigger found: any note containing the word "constructor" (see 2). Fixed: the loop can no longer stall, and non-finite values are dropped before ranking.
2. **Lexicon read JavaScript's built-in object keys (medium).** AFINN looked words up with `AFINN[word]`, so "constructor", "toString", "valueOf" returned functions instead of numbers and produced a `NaN` tone. Fixed: own-key lookups only; the reconciler also ignores non-numeric engine results and clamps the final tone.
3. **Inline script policy too loose (medium).** The CSP allowed `'unsafe-inline'`, so an injected `onclick=` would have run if any HTML injection had existed. Fixed: the build now hashes its two inline scripts and lists the hashes; the test confirms injected inline handlers are blocked. (`eval` cannot be measured through the test harness because the automation channel bypasses CSP; the policy does not grant `'unsafe-eval'`.)
4. **Migration crashed on a non-object settings value (low).** Fixed with a type guard; fuzzing is clean since.
5. **`frame-ancestors` in a meta tag is ignored by browsers (info).** Replaced with a script that breaks out of frames. A real header is only possible on a host that sets headers, which GitHub Pages does not.

## Confirmed safe

- No payload executed script or rendered as HTML; React escapes all text and the app never uses `innerHTML` with data.
- Prototype pollution: `__proto__`, `constructor`, `prototype` are rejected as ids and keys; `Object.prototype` unchanged after 50,000 fuzz calls and a hostile import.
- API keys are never read from an import, never written to an export, and never sent anywhere except their own provider. The account password is not stored; only a refresh token and the chosen log id are kept on the device.
- Imports: invalid JSON, foreign files, files from a newer app version, files over 10 MB and absurdly nested files are refused with a message; labels are cut to 60 characters, choice lists to 12, dates and ids validated, severities and prompt counts range-checked.
- Encryption: AES-256-GCM with PBKDF2-SHA256 (600,000 iterations); tampered ciphertext, IV, salt or iteration count, and wrong passwords are all rejected; a new IV is used on every save; the server receives only `{iv, data, iterations}` per day.
- Outbound network: CSP limits connections to the configured Supabase project, the two AI providers and Open-Meteo. A fetch to any other host fails.
- Shared storage: a device with the wrong data password is told so and never writes; sample data is never uploaded; the newest edit of a day wins on both sides.

## Residual risks and limits

- **Shared password model.** Anyone holding the join code and the data password can read and write everything. There is no per-person revocation beyond changing the data password and re-encrypting (not yet built). Rotate the password if a device is lost.
- **Last write wins per day.** Two people editing the same day within the same minute on different computers will keep the later save in full; the earlier one's edits to that day are lost. Editing different days is always safe.
- **Row-level security is only as good as the SQL.** The policies were reviewed and mirrored in the mock, but they have not been exercised against the live project. A quick live check: sign in as a second account that is not a member and confirm it sees no rows.
- **Browser storage is not encrypted at rest without a password.** With no data password set, notes sit in plain text in the browser profile.
- **Third-party scripts.** React, ReactDOM, prop-types and Recharts load from unpkg with integrity hashes; if unpkg is down the app shows a notice and does not run. Self-hosting them alongside index.html removes that dependency.
- **Clock skew.** Conflict resolution trusts each device's clock. A device with a badly wrong clock could win or lose conflicts it should not.

## How to re-run

    node tests/fuzz.test.js 5000
    node tests/pen.test.js dist/index.html
    node tests/sync.test.js dist/index.html    # expects the test config (see file header)
