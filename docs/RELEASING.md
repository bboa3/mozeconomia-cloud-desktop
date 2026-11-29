# Releasing

How a new version reaches the PCs: the version goes up, a `v*` tag builds the installer on GitHub Actions (Windows), and the files are copied to `https://mozeconomia.co.mz/desktop/` (the landing page domain, served by nginx, not by Next.js). The landing page footer links to `/desktop/MozEconomia-Cloud-Setup.exe`, which is always the newest installer. Every installed app checks that folder 30 s after it starts and then every 4 hours, and downloads the new version in the background:

- **Caixa** installs it only when the app is closed (admin panel ▸ Fechar a aplicação, or the tray), or right away with admin panel ▸ "Instalar a versão X". Never during a shift.
- **Gestão** asks once, "Nova versão pronta", with Reiniciar agora / Mais tarde, and the Ajuda menu keeps "Reiniciar para actualizar". If the user never restarts, it installs when the app is closed.

Steps marked **(you)** are pushes, uploads and server changes, which only you do.

## One-time setup (you)

1. Create the private GitHub repo `mozeconomia-cloud-desktop` and push `main`. The `build` workflow then runs the tests on every push.
2. On the server, paste the block from [nginx-desktop.conf](nginx-desktop.conf) into the `mozeconomia.co.mz` 443 server and create `/var/www/mozeconomia/desktop` (commands at the top of the file). Check with `curl -I https://mozeconomia.co.mz/desktop/latest.yml`: an nginx 404 until the first release, not the Next.js page.
3. Deploy the landing page with the footer link ("Aplicação para Windows") after the first installer is uploaded, so the link never leads to a 404.

The update address is built into every installed app: never move `/desktop/` once apps are out.

## Each release

1. Version: `npm version 0.1.1 --no-git-tag-version`. This changes `package.json` and `package-lock.json`.
2. **(you)** Commit, tag and push: `git commit -am "Release 0.1.1" && git tag v0.1.1 && git push && git push --tags`.
3. The `build` workflow runs the tests, checks that the tag matches `package.json`, and builds the installer. Download the artefact: `gh run download --name MozEconomia-Cloud-v0.1.1 --dir release/0.1.1`. You get `MozEconomia-Cloud-Setup-0.1.1.exe`, its `.blockmap`, and `latest.yml`.
   Without CI, the same files come from `npm run dist:docker` on Linux (Docker, electron-builder's wine image) or `npm run dist` on a Windows PC, in `dist/`.
4. Install it on a test PC first (the checklist below).
5. **(you)** Upload. The installer and blockmap go first and `latest.yml` last, so no app ever reads a `latest.yml` that points to a file not there yet:
   ```bash
   cd release/0.1.1
   rsync -av MozEconomia-Cloud-Setup-0.1.1.exe MozEconomia-Cloud-Setup-0.1.1.exe.blockmap <server>:/var/www/mozeconomia/desktop/
   rsync -av latest.yml <server>:/var/www/mozeconomia/desktop/
   ssh <server> 'cd /var/www/mozeconomia/desktop && ln -sfn MozEconomia-Cloud-Setup-0.1.1.exe MozEconomia-Cloud-Setup.exe'
   curl -s https://mozeconomia.co.mz/desktop/latest.yml
   ```
6. Keep older installers and blockmaps on the server. Removing one never breaks an update, but keeping them makes rolling back easy.

**Rolling back:** apps never install an older version. To undo a bad release, publish the previous code with a higher version number (0.1.2).

**Signing (Phase 6):** the pilot builds are unsigned. Windows SmartScreen shows "O Windows protegeu o computador" once at install: Mais informações ▸ Executar assim mesmo. Updates install without that prompt. With a certificate, set `win.publisherName` in `electron-builder.yml`. Updates then also check the signature.

## Installer check (every release, on a test PC)

- [ ] The installer runs with no admin prompt and opens the app. Desktop and Start-menu shortcuts are called "MozEconomia Cloud" and have the logo.
- [ ] The app starts at all. With the asar integrity fuse on, a broken package does not start.
- [ ] Caixa with "Abrir quando o Windows inicia": after a Windows restart the POS opens by itself.
- [ ] Update: with 0.1.0 installed, publish 0.1.1 to the feed.
  - Gestão shows "Nova versão pronta (0.1.1)", and Reiniciar agora restarts into 0.1.1 (Ajuda ▸ Sobre).
  - Caixa: after at least a minute, close it from the admin panel and open it again: it is 0.1.1. Also check that a Caixa left open when Windows shuts down is on 0.1.1 after the next start. If it is not, note it here: it then only updates when closed from the app.
- [ ] Uninstall (Definições ▸ Aplicações): the shortcuts and `%LOCALAPPDATA%\Programs\MozEconomia Cloud` are gone. So are the `MozEconomia Cloud` value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` and `%LOCALAPPDATA%\mozeconomia-cloud-desktop-updater`. `%APPDATA%\MozEconomia Cloud` stays.
- [ ] Reinstall after an offline sale was left unsent: the sale is still in the POS and syncs.

## Electron version

Pinned: **Electron 45.5.0** (`package.json`, exact version, no caret).

Silent printing (`webContents.print({ silent: true, deviceName })`) has regressed in some Electron releases. Never bump Electron without passing the printer check below on real hardware.

## Printer check (every Electron bump, and before the first pilot)

On Windows 10/11, with the 80 mm thermal printer installed and QZ Tray **not** installed:

1. Set the PC up as Caixa. In POS ▸ Definições ▸ Impressão Silenciosa, press refresh, pick the thermal printer, and set the paper width (80, or 72 if the edges are cut).
2. Sell one item. The receipt prints with no dialog, full width, not cut on the right, and with no long blank tail.
3. Print a kitchen ticket (restaurant mode), an advance receipt and a picking list (all silent). The end-of-day report opens the print dialog: pos_next never printed it silently.
4. Pick a printer that is off or unplugged and sell again. The POS falls back to the print dialog and does not freeze.
5. Turn the internet off and restart the app. An offline sale still prints, and the logo, if any, is still there.

Write the date, Electron version, Windows version and printer model at the end of this file.

## Results

| Date | Electron | Windows | Printer | Result |
|---|---|---|---|---|
