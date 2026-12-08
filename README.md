# Behavior Log

Single-file web app (`dist/index.html`). Everything runs in the browser; data is saved in the browser and, optionally, in a shared encrypted log.

## Build

    python3 build.py            # → dist/index.html, dist/behavior-log-<version>.html, dist/core.js
    python3 build.py --check    # syntax only

`src/*.js` are concatenated in the order `build.py` lists. `dist/core.js` is the non-UI part for Node tests.

## Shared storage (optional)

1. Create a free project at supabase.com. In **SQL Editor** paste `supabase/schema.sql` and run it.
2. In **Authentication → Providers → Email**, decide whether sign-ups need a confirmation email (either works).
3. In **Project Settings → API** copy the *Project URL* and the *anon public* key into `config.json` next to `build.py`:

        { "supabaseUrl": "https://xxxx.supabase.co", "supabaseAnonKey": "eyJ...", "weatherZip": "98074" }

   The anon key is public by design; row-level security in the schema is what protects the data.
4. `python3 build.py`, then copy `dist/index.html`, `dist/sw.js`, `dist/manifest.webmanifest` and `dist/icon.svg` to the repository root (GitHub Pages serves them from `main`).
5. In the app: Settings → set a data password → Shared storage → create an account → create a shared log. Give the **join code** and the **data password** to each person. They open the same page, set the same data password, sign in and join.

What the server stores: per day one AES-256-GCM blob encrypted in the browser with the data password (PBKDF2-SHA256, 600k). It never sees notes, names or the password. Newest edit of a day wins. Free Supabase projects pause after a week without activity; the app keeps working offline and syncs when the project is back.

## Tests

    node tests/core.test.js                 # pure logic (scorer, stats, migrations, merge, validation)
    node tests/browser.test.js dist/index.html   # headless Chrome (needs puppeteer-core, google-chrome, npm UMD files; see file header)
