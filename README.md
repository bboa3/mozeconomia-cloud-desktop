# MozEconomia Cloud — desktop app

A Windows app that opens a company's live MozEconomia Cloud site in a native window. At first run each PC is set up as either:

- **Caixa**: the POS only (`/pos`), fullscreen kiosk, starts with Windows. The cashier cannot reach `/app` or close the till.
- **Gestão**: the full ERP (`/app`) in a normal window. A cashier-only login goes straight to the POS, and managers who also sell get **Abrir Caixa** in the menu bar.

The full design and the phase plan are in [docs/DESKTOP_APP_PLAN.md](docs/DESKTOP_APP_PLAN.md).

## Status

Phases 1–4 are built: the Caixa PC opens the POS, starts with no internet, and prints silently without QZ Tray; Gestão PCs route each login, hold several companies, and save downloads; the Windows installer and automatic updates are ready. Pending: the checks on Windows and real printers ([docs/RELEASING.md](docs/RELEASING.md)), then the pilot (Phase 5).

## Develop

```bash
npm install
npm test                 # unit tests (node:test)
npm start                # run the app
npm run dist             # Windows installer in dist/ (on Windows; CI does this for v* tags)
npm run dist:docker      # same on Linux, in electron-builder's wine image (Docker)
npm run pack             # unpacked app for this system, to try the packaged build
```

Run against a throwaway profile, so your real settings, cookies and offline data stay untouched (development builds only):

```bash
MZ_USER_DATA=/path/to/scratch-profile npm start
```

In development builds, `http://localhost` and `*.local` addresses (e.g. `http://erp.local:8000`) are accepted. Packaged builds accept https only.

**Admin panel:** `Ctrl+Shift+F12` on any PC, or Empresa ▸ Administração… on Gestão. It has no PIN: company data is protected by each user's login and roles on the server, and the panel only changes this PC's app settings (reload, fullscreen, start with Windows, end session, change company or role, install a downloaded update, close). Unsynced offline sales live in the app's data folder (`%APPDATA%\MozEconomia Cloud`), so sync before changing company.

## Desktop comforts

- Right-click menu in Portuguese (Cortar, Copiar, Colar, Seleccionar tudo; Copiar endereço da ligação).
- Zoom with `Ctrl +`, `Ctrl -`, `Ctrl 0` or `Ctrl` + mouse wheel, on Caixa too. The level is saved per PC.
- Gestão: Back/Forward with `Alt ←` / `Alt →`, the mouse side buttons, or the Ver menu.
- Caixa: pinch-zoom is locked, so a touch screen cannot be blown up by accident.
- The POS keeps running at full speed in the background (no timer throttling), so offline sales keep syncing.
- Chromium's own texts (date pickers, form messages) and `Accept-Language` are Portuguese (`pt-PT`).
- Tray icon: Abrir, Administração…, Fechar a aplicação.
- Development builds: `F12` opens DevTools, and the right-click menu has Inspeccionar.

## Gestão PCs

- **Where each login lands.** After login the app asks the server (`pos_next.api.desktop.get_launch_context`) what the user can do:
  - POS only (on a POS Profile, none of System Manager / Accounts Manager / Accounts User) → `/pos`;
  - POS and back office → `/app`, with **Abrir Caixa** in the menu bar (and **Voltar à Gestão** on the POS);
  - back office only → `/app`.

  The answer is kept per user while the window is open. A tenant without that endpoint (older pos_next) simply stays on `/app`. This routes the window only: what a user may see is still decided by their roles on the server.
- **Several companies** (accountants): Empresa ▸ Adicionar empresa… asks only for the address. With more than one, Empresa lists them (the active one ticked), and Remover esta empresa… takes the active one off the list and deletes its cookies and data on this PC. Each company has its own session.
- **Terminar sessão** logs out on the server, then clears the cookies.
- **Downloads** (Excel exports, attachments) go straight to the Transferências folder, never overwriting (`fatura (1).pdf`). The taskbar shows progress, and a notification opens the file. A popup opened only to fetch a file closes by itself.
- **PDFs** (print previews, the PDF button) open in the built-in PDF viewer, where they can be printed or saved.
- **Unsaved changes:** closing a page with unsaved changes asks "Sair sem guardar?". Switching company does not ask.

## Installer and updates

- `MozEconomia-Cloud-Setup-<version>.exe` is a one-click, per-user install: no admin rights and no pages. It installs to `%LOCALAPPDATA%\Programs\MozEconomia Cloud`, adds desktop and Start-menu shortcuts, and opens the app.
- Updates come from `https://mozeconomia.co.mz/desktop/` (`latest.yml`), checked 30 s after start and every 4 h, and downloaded in the background. **Caixa** installs only when the app is closed, or from the admin panel ("Instalar a versão X"). **Gestão** offers "Reiniciar agora" once and keeps "Reiniciar para actualizar" in the Ajuda menu. Development runs never check.
- Uninstall removes the program, the shortcuts, the start-with-Windows entry and the downloaded updates. It keeps `%APPDATA%\MozEconomia Cloud`, which holds the POS offline outbox, so sales not yet sent survive a reinstall.
- Built by GitHub Actions on `windows-latest` for `v*` tags (`.github/workflows/build.yml`). Release steps and the server setup are in [docs/RELEASING.md](docs/RELEASING.md).
- Customers download it from the landing page footer ("Aplicação para Windows" → `https://mozeconomia.co.mz/desktop/MozEconomia-Cloud-Setup.exe`, always the newest version).
- Unsigned for the pilot: SmartScreen asks once at install (Mais informações ▸ Executar assim mesmo).

## Offline start (Caixa)

A Caixa PC opens the POS even when it starts with no internet:

- The app keeps a copy of the `/pos` page and the files it loads in `%APPDATA%\MozEconomia Cloud\offline\<host>\`. It serves that copy only when the network fails or the server answers 502/503/504. API calls are never answered from the copy: the POS sees them fail, works from its own IndexedDB data, and syncs its outbox when the network is back.
- After a server update, the new page replaces the copy only once every script and stylesheet it loads is stored too, so an offline start right after a deploy still has a complete version.
- Frappe sends `user_id` and `full_name` as session cookies, which a restart deletes. The app gives them the expiry of `sid`, so the POS still knows the cashier after an offline restart.
- A Caixa that has never been online shows the "Sem ligação" page and opens the POS when the network returns.
- The till must have been used online once (items opened, shift open) for the POS to have data to sell from offline.
- Gestão PCs are online-only: none of this runs there.

## Silent printing (no QZ Tray)

Inside the app, pos_next prints through `window.mzDesktop` instead of QZ Tray. No certificate, no websocket, nothing else to install.

- In POS ▸ Definições ▸ Impressão Silenciosa, choose the printer and the paper width (per PC, as before). The QZ connection and certificate panels are hidden inside the app.
- Each job is laid out in a hidden window at the paper width (96 CSS px per inch, 80 mm = 302 px). The page is as long as the receipt and has no margins, and it prints in grayscale on the chosen printer with no dialog. Jobs print one at a time. A failure comes back to the POS with the reason in Portuguese, and the POS falls back to the browser print dialog.
- Receipt images under `/files/…` load from the tenant site, from the offline copy when there is no internet. Scripts in the receipt HTML do not run.
- The browser with QZ Tray works as before.
- Development: `MZ_PRINT_PDF_DIR=<dir>` writes each job as a PDF instead of printing, so the layout can be checked without paper.

Every Electron upgrade must pass the printer check in [docs/RELEASING.md](docs/RELEASING.md).

## Layout

```
src/main/      Electron main process (ESM)
  main.js        lifecycle, single-instance lock, IPC for local pages
  policy.js      pure rules: tenant address, navigation policy per PC role
  settings.js    settings.json (atomic writes)
  tenants.js     /api/method/ping check
  ux.js          right-click menu, zoom, Back/Forward, DevTools (dev)
  zoom.js        zoom maths (pure, tested)
  offline-cache.js  Caixa offline start: /pos page + /assets copy, login cookies kept
  offline-rules.js  pure rules for the offline cache (tested)
  printing.js    silent print queue: hidden window → webContents.print
  print-rules.js pure rules: paper maths, job checks, <base> (tested)
  tray.js        notification-area icon: Abrir · Administração… · Fechar
  routing.js     Gestão: where a login lands, the Abrir Caixa switch (pure, tested)
  menu-template.js  Gestão menu bar: companies, Abrir Caixa, Ajuda/updates (pure, tested)
  downloads.js   downloads → Transferências, progress, notification
  download-rules.js  unique download names (pure, tested)
  updater.js     electron-updater: background download, Caixa installs on quit only
  windows.js     tenant window, setup window, admin window
  security.js    session hardening, permissions
src/preload/   tenant.cjs → window.mzDesktop · local.cjs → window.mzLocal (local pages only)
src/renderer/  setup, admin and offline pages (Portuguese, strict CSP)
src/assets/    app icon (.ico for Windows, .png elsewhere)
build/         installer resources: icons, installer.nsh (uninstall clean-up)
electron-builder.yml  installer, update feed, Electron fuses
test/          node:test unit tests
```

## Security

- All windows: `contextIsolation`, `sandbox`, no Node integration.
- Tenant pages see only `window.mzDesktop`. The local IPC channels reject any sender that is not a bundled `file://` page.
- No passwords are stored. Login happens on the site itself, and the session cookie lives in the partition `persist:tenant:<host>`.
- "Terminar sessão" ends the server session and clears cookies. IndexedDB, which holds the POS offline outbox, is kept.
- Electron fuses in the installed app: no `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no `--inspect`, encrypted cookies, ASAR integrity check, and the app loads only from its ASAR.
# mozeconomia-cloud-desktop
# mozeconomia-cloud-desktop
# mozeconomia-cloud-desktop
# mozeconomia-cloud-desktop
# mozeconomia-cloud-desktop
