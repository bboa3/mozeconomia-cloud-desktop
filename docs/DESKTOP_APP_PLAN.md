# MozEconomia Cloud desktop app: complete plan

## Context
Customers use MozEconomia Cloud (tenants at `<slug>.erp.mozeconomia.co.mz`) and POSNext in the browser. We want a real Windows app for two reasons. First, the till should feel like a product. Second, silent receipt printing should stop depending on QZ Tray (certificates, `size.height null` paper bugs, a separate install).

The GitHub study (2026-11-29) showed the existing shells are not worth forking:
- codfatherlogic stores plain passwords, its print bridge is mis-wired, and it uses the deprecated BrowserView.
- frappe-suite-desktop and 5zorro are AGPL or alpha.
- Pake has a fixed URL and no printing.
- POSNext's Tauri PR #242 was never merged and rewrites auth.

**Outcome:** one small Electron app, **MozEconomia Cloud**, over the live tenant site. Each PC gets a role at setup (**Caixa** or **Gestão**), so a cashier never sees anything but the POS. The server repos need only a small printing change and one tiny endpoint.

## Decisions taken
| Topic | Decision |
|---|---|
| Pattern | Native window over the live site. No local database, no second POS. |
| App shape | **One app, one installer, one update channel.** The PC role (Caixa / Gestão) is set at first run. There is no local admin PIN (removed 2026-11-29): access to company data is the server login and roles. Users are also routed by their roles. |
| Stack | Electron (pinned version), electron-builder (NSIS), electron-updater, electron-store. No UI framework. |
| Platform | Windows 10/11, 64-bit (plus 32-bit if a pilot needs it). |
| Signing | Unsigned for the pilot. Our team installs on site. A certificate comes before general release. |
| Code + updates | Private GitHub repo `mozeconomia-cloud-desktop`. Installer and update feed on `mozeconomia.co.mz/desktop/` (landing page domain). |

## The cashier's experience (the design goal)
- **Caixa PC, every day:** PC on → the app starts with Windows → POS fullscreen (still logged in, or the POS login) → sell. No menus, no mode switch, no ERP. `/app` cannot be reached.
- **Gestão PC:**
  - A cashier-only user logs in and lands on `/pos`.
  - A manager logs in, lands on `/app`, and has an **Abrir Caixa** item in the menu bar.
- **Who sees setup:** the technician or manager, once. Later changes go through the admin panel (`Ctrl+Shift+F12`), which only changes this PC's app settings.

**About data protection:** the PC role locks *that machine*. A cashier with a login can still open the site in any browser. Real protection is Frappe roles on the server: cashier users get POS roles only. Phase 5 includes that check per pilot tenant.

## Architecture

### Repo layout (`mozeconomia-cloud-desktop`)
```
src/main/
  main.js          lifecycle, single-instance lock, first-run → setup, otherwise open the tenant
  settings.js      own JSON store: tenants, pcRole, autostart
  tenants.js       add / validate (ping) / list / remove tenants
  windows.js       tenant window: partition, navigation policy per role, popups, downloads, offline page
  routing.js       Gestão: after login, ask the server for the launch context → /pos or /app
  offline-cache.js Caixa: last good /pos HTML per tenant (cold start without internet)
  printing.js      silent HTML printing queue (hidden window → webContents.print)
  updater.js       electron-updater, generic provider; Caixa installs on quit only
  security.js      session hardening (permissions, window-open, will-navigate, CSP for local pages)
  admin.js         admin panel: change tenant / PC role / autostart / exit kiosk / about
src/preload/
  tenant.js        contextBridge → window.mzDesktop (printing + app info only)
  local.js         contextBridge for the local setup/admin/offline pages
src/renderer/
  setup.html/.js   first run: Endereço da empresa · Este computador é: Caixa / Gestão
  admin.html/.js   admin actions
  offline.html     "Sem ligação à internet" + Tentar novamente
build/             icons, installer.nsh (Portuguese strings)
electron-builder.yml
.github/workflows/build.yml   windows-latest runner → installer + latest.yml as artefacts
docs/              this plan, RELEASING.md, INSTALL_PT.md (field staff)
```

### Security baseline
- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true` on every window.
- The preload exposes only `window.mzDesktop` (no `ipcRenderer` passthrough). Every IPC handler checks that `event.senderFrame.url` is the window's own tenant origin. Local-page IPC accepts only `file://` app pages.
- `will-navigate`, `will-redirect`, `setWindowOpenHandler`: the per-role policy below decides. Foreign origins go to `shell.openExternal` (https only).
- `session.setPermissionRequestHandler`: deny everything except `clipboard-sanitized-write`.
- Electron fuses: `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off, `EnableNodeCliInspectArguments` off, cookie encryption on, ASAR integrity on.
- **No password storage.** The site's own `/login` runs in the window. The Frappe session cookie lives in partition `persist:tenant:<host>`.
- HTTPS only. `http://localhost` and `*.local` are allowed in dev builds only.

### First run / setup (`setup.html`)
1. **Endereço da empresa:** the user types `empresa` and we expand it to `empresa.erp.mozeconomia.co.mz` (a full hostname is accepted for partner or custom domains). To validate, `GET /api/method/ping` must return `{"message":"pong"}` within 8 s. Errors in Portuguese.
2. **Este computador é:** ( ) Caixa – só o POS · ( ) Gestão – faturação, stock, contabilidade.
3. **Caixa only:** "Iniciar com o Windows" is ticked by default (`app.setLoginItemSettings`).

Gestão can hold several tenants (accountants). A simple list appears when there is more than one. Caixa holds exactly one.

### Navigation policy per PC role (`windows.js`)
| | Caixa PC | Gestão PC |
|---|---|---|
| Start URL | `/pos` | `/login` → routed (below) |
| Window | Fullscreen kiosk, no menu | Maximised, menu bar: Empresa ▸ companies / Adicionar / Remover / Recarregar / Terminar sessão / Administração · Editar · Ver · **Abrir Caixa** (when allowed) · Ajuda ▸ Reiniciar para actualizar / Procurar actualizações / Sobre |
| Allowed on tenant origin | `/pos`, `/login`, `/api/`, `/assets/`, `/files/`, `/private/files/`, `/printview`, `/update-password` | everything |
| Anything else on tenant origin | redirected to `/pos` | allowed |
| Admin panel | `Ctrl+Shift+F12` | `Ctrl+Shift+F12` or Empresa ▸ Administração |
| Updates | install on quit only | background download → "Reiniciar para actualizar" |

### Role routing on Gestão PCs (`routing.js` + one pos_next endpoint) — built 2026-11-30
- New `apps/pos_next/pos_next/api/desktop.py` → `get_launch_context()` (whitelisted, logged-in users) returns `{can_pos, can_manage}`:
  - `can_pos`: the user has a row in `POS Profile User` on a non-disabled POS Profile. This is the same access test pos_next already uses in `api/pos_profile.py` and `api/shifts.py`.
  - `can_manage`: the user has any of `System Manager`, `Accounts Manager`, `Accounts User`. One module constant, easy to adjust.
- After Frappe's login redirect (the first `did-navigate` to `/app` or `/apps`), the shell calls it with `session.fetch` in the tenant partition:
  - `can_pos && !can_manage` → load `/pos`.
  - `can_pos && can_manage` → stay on `/app` and show **Abrir Caixa** (opens `/pos` in the same window; menu item "Voltar à Gestão" returns).
  - Otherwise → `/app` with no Caixa item.
  - 404 (tenant without pos_next) → `/app`.
- As built:
  - The check runs on every full navigation on the tenant. A user is redirected to `/pos` only from a landing page (`/app*`, `/apps`, `/me`, `/`).
  - The answer is cached per user (`user_id` cookie) for the life of the window.
  - Frappe answers 417 for a method that does not exist, so a 404 or 417 means "no pos_next" and the user stays on `/app`. A 401/403 or 5xx means ask again on the next page.
  - The switch is a plain item in the menu bar, "Abrir Caixa" on the desk and "Voltar à Gestão" on the POS, shown only to users with `can_manage`.
  - Verified on erp.local: Administrator stays on `/app/home` with Abrir Caixa, and both switch directions work. A temporary cashier-only user went from `/app` to `/pos` with no switch item (the user was deleted afterwards).
- We are not using Frappe's native `User.default_app` / `add_to_apps_screen` for this. Registering `/pos` on the apps screen would change the post-login landing (`frappe/apps.py:get_default_path` → `/apps`) for every multi-app user on every tenant.

### Offline cold start (Caixa, `offline-cache.js`) — built 2026-11-29
pos_next's service worker scope is `/assets/pos_next/pos/` (`POS/vite.config.js`, `navigateFallback: null`), so it never controls the `/pos` page: a fresh `/pos` navigation with no internet fails, even in Chrome, and the page's scripts are not served by the worker either. The shell handles the Caixa partition's `http(s)` scheme with `session.protocol.handle`:
- `/pos` page loads and `/assets/*` files (plus `/files/*` images) go to the network with an 8 s timeout. A 200 answer is kept in `userData/offline/<host>/`. On a network failure, or 502/503/504, the kept copy is served.
- A new page copy waits aside until every script, stylesheet and modulepreload in its HTML is kept, then replaces the old one (deploy followed by an offline boot). Files unused for 45 days are pruned, except those the kept page needs.
- Everything else (API, login, uploads) passes through with `ses.fetch(req, { bypassCustomProtocolHandlers: true })`. Network failures come back as `Response.error()`, so the POS sees "Failed to fetch".
- Frappe's `user_id`, `full_name`, `user_image` and `system_user` are session cookies, so a restart drops them and the POS would show its login. The shell gives them `sid`'s expiry.
- Gestão PCs do not use it.

**pos_next fixes this needed (2026-11-29).** pos_next's offline mode assumed the page was already open, so an offline *start* failed in five places. Each one now falls back to data kept on the device only when the server gives no answer (`!error.response`):
- `main.js`: a failed `get_logged_user` was read as "logged out". It now uses the session cookie.
- `stores/posShift.js` `checkShift()`: `fetch()` rejected, and `initPOS` stopped before settings, the restaurant floor and the tax rules. It now goes on with the shift that `onError` restores from localStorage.
- `stores/itemSearch.js`: the item-group copy lived in sessionStorage, which a restart wipes, and with no copy the items were never loaded. It now lives in localStorage, and items load from IndexedDB either way.
- `components/sale/PaymentDialog.vue`: payment methods load at mount, before the POS knows it is offline. A failed server call now falls back to the IndexedDB copy.
- `composables/useInvoice.js`: the default customer and the **tax rules** are kept per profile in localStorage. Without this, offline sales after a restart were computed with no IVA.

Verified on erp.local with a TCP proxy switched off, across 11 restarts:
- offline cold start → floor, items, IVA 16% and payment methods present;
- offline sale → queued → synced on reconnect as FT-2026-0398 (155.00 + 24.80 IVA, the same as online), with no CSRF failure (`call()` refreshes the token);
- a deploy changed the script hash twice, and the copy moved over only once complete;
- with no copy, the offline page shows and recovers by itself.

### Printing bridge (`printing.js` + preload) — built 2026-11-29
`window.mzDesktop` (frozen; the only keys exposed):
```
isDesktop: true, pcRole: "caixa"|"gestao", version
findPrinters()                                        → [{name, displayName}]  via webContents.getPrintersAsync()
printHTML(html, printerName, {widthMm, orientation})  → Promise<true> (rejects with a reason in Portuguese)
```
IPC is accepted only from the tenant window's top frame on the tenant origin. Popups get no preload. Answers come back as `{ok, value | error}`, so the page sees a clean message.

Main process (`printing.js`, pure rules in `print-rules.js`):
1. Jobs run one at a time in a serial queue. A failed job does not block the next one.
2. The job is checked first: HTML ≤ 5 MB, a printer name is given, width clamped to 40–120 mm (default 80). The printer must be in `getPrintersAsync()`, otherwise "Impressora não encontrada: …".
3. The HTML goes to `userData/print/<uuid>.html` with a `<base>` to the tenant origin. It loads in a hidden, frameless window in the **tenant partition**, so `/files/…` images resolve, also from the offline copy. JavaScript is off, and the window is laid out at the paper width (mm × 96 / 25.4 px) and **40 px tall**, because the layout size is never less than the viewport.
4. The height comes from DevTools `Page.getLayoutMetrics` (`cssContentSize`), which works with page JavaScript off, then is converted to microns (`px × 25400 / 96`).
5. `webContents.print({ silent, deviceName, printBackground, color:false, margins:{marginType:'none'}, pageSize:{ width: widthMm*1000, height } })` with a 60 s timeout. The window is destroyed and the temp file deleted.
- Development: `MZ_PRINT_PDF_DIR` writes each job with `printToPDF` and the same page size instead of printing. Note that `printToPDF` takes margins in inches and ignores `marginType`.
- Verified on erp.local (PDF mode, Linux, 2026-11-29):
  - a real sale auto-printed through pos_next as one 80 × 116.8 mm page;
  - a 58 mm test page loaded its `/assets` logo, and its `<script>` did not run;
  - a missing printer and an empty job were refused in Portuguese;
  - the temp files were removed.
- **Hardware check pending**: `docs/RELEASING.md` (Windows + 80 mm thermal printer).

### pos_next changes (server-repo changes, all small)
1. **Printing seam (built 2026-11-29).** All silent printing goes through `printHTML`, `findPrinters` and `connect` in `POS/src/utils/qzTray.js`. Callers are `printInvoice.js`, `printKitchen.js`, `printAdvance.js`, `printPicking.js` and `AdvancePaymentsBoard.vue`, and they are unchanged.
   - New `POS/src/utils/desktopBridge.js`: `getDesktop()` returns `window.mzDesktop` when it is the app, otherwise null.
   - `qzTray.js`, when the app is present:
     - `connect()` sets `qzConnected = true` and `qzCertStatus = "trusted"`, and never opens the QZ websocket;
     - `disconnect()` only clears the flag;
     - `findPrinters()` returns the names from `findPrinters()`;
     - `printHTML()` → `desktop.printHTML(withPrintOverrides(html), printer, {widthMm: options.width || getSavedPaperWidth(), orientation})`;
     - the printer and paper-width localStorage keys stay as they are.
   - `composables/useQzTray.js` exposes `isDesktop` and skips the certificate API call in the app.
   - `components/settings/POSSettings.vue`, in the app:
     - shows "System printers (MozEconomia app)" instead of the QZ connection status;
     - hides the certificate panel and the QZ help;
     - neutral toggle text and "no printers" text;
     - the printer picker and paper width are unchanged.
   - Tests: 5 desktop cases in `POS/src/utils/__tests__/qzTray.test.js` (no QZ connect, printer names, overrides + width + orientation forwarded, default width, rejection passed through).
   - pt-MZ: 3 new strings in `pos_next/translations/pt-MZ.csv`. The existing QZ strings were never translated, which is pre-existing.
2. **Launch context endpoint (built 2026-11-30):** `pos_next/api/desktop.py` (`get_launch_context`, GET, logged-in users) plus `pos_next/api/test_desktop.py`, 7 cases:
   - a cashier with a POS profile only → `can_pos` true, `can_manage` false;
   - a disabled profile → `can_pos` false;
   - Administrator → `can_manage` true;
   - the pure `decide()` table.

The browser behaviour does not change.

### Updates and distribution — built 2026-11-30 (Windows check pending)
- Feed: generic provider at `https://mozeconomia.co.mz/desktop/` (`latest.yml` + `.exe` + `.blockmap`), on the landing page's domain: one `location ^~ /desktop/` block in its existing nginx server serves the static files (no new subdomain, DNS or certificate; decided 2026-11-30). The landing page footer (`fatura-me`, Produto ▸ Aplicação para Windows) links to `/desktop/MozEconomia-Cloud-Setup.exe`, a symlink to the newest installer.
- Build: GitHub Actions `windows-latest` runs `npm ci && npm test && electron-builder` and uploads the artefacts. Publishing is a manual `rsync` step in `docs/RELEASING.md`. You do the pushes and uploads.
- Unsigned pilot: SmartScreen shows "Mais informações → Executar assim mesmo" once at install. Auto-update works unsigned. Before general release, add Azure Trusted Signing or an OV certificate and set `publisherName` so updates verify the signature.
- As built:
  - **Installer:** a one-click, per-user NSIS installer (`electron-builder.yml`). It needs no admin rights, so updates never ask for UAC. It adds desktop and Start-menu shortcuts and uses Portuguese installer strings.
  - **Uninstall:** `build/installer.nsh` removes the start-with-Windows registry value (`MozEconomia Cloud`, set explicitly in `setLoginItemSettings`) and the updater cache, but not during an update. `%APPDATA%\MozEconomia Cloud` (offline outbox) is kept.
  - **Fuses:** RunAsNode, NODE_OPTIONS and `--inspect` off; cookie encryption, ASAR integrity and only-load-from-ASAR on.
  - **Locales:** pt-PT, pt-BR and en-US only.
  - **Updater** (`updater.js`, electron-updater 6.8.11): first check 30 s after start, then every 4 h, background download, `autoInstallOnAppQuit`.
    - Caixa never prompts; the admin panel offers "Instalar a versão X".
    - Gestão asks once ("Nova versão pronta") and keeps "Reiniciar para actualizar" in Ajuda.
  - **Feed server:** `docs/nginx-desktop.conf` (a location block for the existing `mozeconomia.co.mz` server). `latest.yml` and the `MozEconomia-Cloud-Setup.exe` symlink are no-cache, versioned files cache forever.
  - **Release steps:** `docs/RELEASING.md`.
  - **Local check:** the packaged build was checked on Linux (asar contents, fuses, setup page IPC from inside the asar). The Windows `.exe` needs the CI run, because NSIS packaging needs wine on Linux.

## Phases (each ends with something usable)
1. **A Caixa PC opens the POS.** Repo skeleton, security baseline, setup screen (address, PC role), Caixa kiosk on `/pos` with the allow-list, admin panel, offline page. *Done when:* on Windows 10 the dev build is set up as Caixa against a test tenant, the cashier logs in and sells, `/app` bounces back to `/pos`, and the admin panel opens with `Ctrl+Shift+F12`.
2. **Caixa starts with no internet.** `offline-cache.js` (built 2026-11-29; Windows check pending). *Done when:* the PC boots offline, the POS opens from the cached page, a sale goes to the outbox and syncs after reconnect, and the first online call after the stale cached boot does not fail on CSRF.
3. **Silent printing without QZ Tray.** `printing.js`, preload, pos_next printing seam and tests (built 2026-11-29; hardware check pending, see `docs/RELEASING.md`). *Done when:* receipt, kitchen ticket, advance receipt, EOD and picking list print silently on the 80 mm printer chosen in POS Settings, QZ Tray is not installed, and Chrome with QZ Tray still works.
4. **Gestão PCs + installer + updates.** Gestão window and menu, role routing plus the pos_next endpoint, downloads, multi-tenant list, NSIS installer (Portuguese), CI build, update feed and vhost (built 2026-11-30; repo, the nginx block and the Windows checks are pending, see `docs/RELEASING.md`). *Done when:*
   - A cashier login on an Gestão PC lands on `/pos`, and a manager lands on `/app` with Abrir Caixa.
   - v0.1.1 auto-updates from `mozeconomia.co.mz/desktop/` (Caixa only on quit).
   - The uninstall is clean.
5. **Pilot.** One or two customers, installed by our team with `docs/INSTALL_PT.md`. Server-side role check for cashier users on those tenants. *Done when:* one week of real shifts with no printing or startup tickets.
6. **General release (later).** Code signing, public download page, optional extras: ESC/POS cash-drawer kick, 32-bit build, Linux.

## Risks to watch
- **Windows 7/8 PCs cannot run current Electron** (support dropped at v23). Survey pilot till PCs first.
- **Silent-print regressions across Electron versions.** Pin the version and test on hardware before every bump.
- **Offline cold start after a deploy.** Handled by keeping the previous cached page until its scripts and stylesheets are kept too (verified 2026-11-29).
- **Unsigned installs** are fine for an attended pilot, but not for self-service downloads.

## Out of scope for v1
A local database or sync engine, macOS, mobile, cash drawer and raw ESC/POS, Tauri, changes to ERPNext/Frappe core or to tenant provisioning.

## Verification (end to end)
- Desktop repo `npm test`: tenant validation, the navigation policy table (Caixa: `/pos` ok, `/app` → `/pos`, foreign → external; Gestão: all tenant paths ok), routing decisions from `{can_pos, can_manage}`, print page-size maths.
- pos_next:
  - `npx vitest run src/utils/__tests__/qzTray.test.js` (both branches).
  - `bench --site erp.local run-tests --app pos_next --module pos_next.tests.test_desktop` (back up Item Price first, see memory).
  - `bench build --app pos_next` as erp-user, then a browser check that QZ printing still works.
- Manual on Windows 10 + an 80 mm thermal printer: the "done when" checks of Phases 1–4. In DevTools: `typeof require === "undefined"` and `window.mzDesktop` has only the documented keys.

## After approval
1. Save this plan as `apps/erpnext_mz/docs/DESKTOP_APP_PLAN.md`. It moves into the new repo's `docs/` once you create `mozeconomia-cloud-desktop`.
2. Start Phase 1 in a local folder you choose for the new repo. I will not create remotes, commit or push.
