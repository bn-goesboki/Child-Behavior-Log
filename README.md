# Behavior Log

Single-file web app (`dist/index.html`). Everything runs in the browser; data is saved in the browser and, optionally, in a shared encrypted log.

## Build

    python3 build.py            # → dist/index.html, dist/behavior-log-<version>.html, dist/core.js
    python3 build.py --check    # syntax only

`src/*.js` are concatenated in the order `build.py` lists. `dist/core.js` is the non-UI part for Node tests.

## Shared storage (optional)

1. Create a free project at supabase.com. In **SQL Editor** run, in this order, `supabase/schema.sql`, `schema-v2.sql`, `schema-v3.sql`, `schema-v4.sql` (each once).

   **Existing project upgrading to v0.8.0:** run `supabase/schema-v4.sql` once *before* publishing the new build. v0.8.0 reads a new `server_at` column; until the script has run, the app shows "The shared log needs an update by the person who set it up" and keeps working offline. The check in `docs/schema-v4-check.md` tells you whether it is already applied.
2. In **Authentication → Providers → Email**, decide whether sign-ups need a confirmation email (either works).
3. In **Project Settings → API** copy the *Project URL* and the *anon public* key into `config.json` next to `build.py`:

        { "supabaseUrl": "https://xxxx.supabase.co", "supabaseAnonKey": "eyJ...", "weatherZip": "98074" }

   The anon key is public by design; row-level security in the schema is what protects the data.
4. `python3 build.py`, then publish `dist/index.html` (GitHub Pages: put it in the repo as `index.html`).
5. In the app: Settings → set a data password → Shared storage → create an account → create a shared log. Give the **join code** and the **data password** to each person. They open the same page, set the same data password, sign in and join.

What the server stores: per day one AES-256-GCM blob encrypted in the browser with the data password (PBKDF2-SHA256, 600k). It never sees notes, names or the password. Newest edit of a day wins. Free Supabase projects pause after a week without activity; the app keeps working offline and syncs when the project is back.

## Managing people on a shared log

The app shows the people on a log (Settings → Shared storage). Removing someone is not in the app yet; the owner does it in the Supabase **SQL Editor** with the `remove_member` function from `schema-v4.sql`:

    select remove_member('<vault id>', 'person@example.com');   -- vault id: Table Editor → vaults

A removed person keeps any copy already on their device but gets nothing new. To lock them out of future joins too, run `select rotate_join_code('<vault id>');` and share the new code.

## Release checklist

Before publishing a build to GitHub Pages:

1. `python3 build.py` passes, then `node tests/core.test.js` and `node tests/fuzz.test.js`.
2. Browser suites (`tests/browser.test.js`, `sync.test.js`, `summary-import.test.js`, `pen.test.js`) pass against `dist/index.html`.
3. Any new `supabase/schema-v*.sql` has been run on the live project **first**.
4. Copy `dist/index.html`, `sw.js`, `manifest.webmanifest`, `icon.svg` to the repo root and push. Older `behavior-log-<version>.html` files are kept only locally.
5. Open the live page once on a phone and on a desktop: sign in, type a note, confirm it appears on the other device.

## Tests

    node tests/core.test.js                 # pure logic (scorer, stats, migrations, merge, validation)
    node tests/browser.test.js dist/index.html   # headless Chrome (needs puppeteer-core, google-chrome, npm UMD files; see file header)
