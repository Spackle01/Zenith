# Updates

The round arrow at the bottom left is the update button. It lights up by itself when a newer version of Zenith
has been released; pressing it installs that version.

| State | Button |
| --- | --- |
| up to date | dark; the tooltip says `Zenith is up to date (0.0.9a)` |
| a newer release is out | lit with a breathing dot; the tooltip says `Update to 0.0.18a` |
| checking, installing | the arrow spins |
| downloading | the arrow spins inside a progress ring |

Pressing the button while it is dark checks right now.

## Where it looks

`app/updater.cjs` reads the releases of the project's GitHub page, `Spackle01/Zenith`, through the public API
(no account, no token). It checks 15 seconds after start and then every 4 hours, asks with the ETag so an
unchanged answer costs nothing, and sends only a generic `Zenith-Updater/<version>` user agent.

A release counts as an update when

- its version is higher than the running one, and
- it has a Windows installer attached (an `.exe` asset, preferably with `Setup` in its name).

Drafts, releases without an installer and tags that are not versions are ignored, so publishing a release
before uploading the installer does not light the button. Pre-releases count: Zenith's own versions are
alphas. Versions read the way the releases are named: the tag `v0.0.18a` is the package version `0.0.18-a`;
`a < a2 < a10 < b < rc1`, and a finished `0.0.10` is higher than all of them.

## What pressing it does

In an installed copy:

1. Asks first (native dialog: version, size, the release notes). Agents that are working are stopped.
2. Downloads the installer over https, from GitHub hosts only, to `%TEMP%\zenith-update\`.
3. Checks it: the size GitHub lists, the SHA-256 GitHub lists (`digest`), and that it is a Windows program. A
   file that fails any of that is deleted and nothing is started.
4. Runs it silently (`/S --updated --force-run`) and quits. The installer replaces the files and opens the new
   version. If Windows wants more rights than a silent start has, the installer's own window opens instead.

A copy that is not installed (`npm start`) cannot replace itself, so the button opens the release page in the
browser.

## Publishing a release the button can see

Build with `npm run dist`. It always builds the **x64** version (runs on Intel/AMD PCs, and emulated on ARM PCs):
electron-builder downloads the matching Electron itself, and `scripts/check-arch.cjs` runs afterwards and fails the
build if any program in it is not x64. Do not point `build.electronDist` at `node_modules/electron`: on an ARM laptop
that is an ARM64 Electron and produces an installer no x64 PC can start. Off Windows, `scripts/dist.cjs` copies the
installer's uninstaller out with electron-builder's own reader instead of running it under wine, so Linux and CI
builds need no wine. The backend is packed from `rust/target/x86_64-pc-windows-gnullvm/release/zenith-backend.exe`;
build it first. Then create a GitHub release whose tag is the new version (`v0.0.18a`; the package
version is `0.0.18-a`) and attach `dist/Zenith-Setup-<version>.exe`. The installer is a one-click, per-user
installer (no wizard, no administrator rights, so nothing can fail on a protected temp folder or an elevation prompt);
the icon of the installer, the .exe and every window is `build/icon.png` (`build/icon.svg` is its source). Within four hours, or when someone presses
the button, every installed Zenith older than that lights up.

## Trying it without publishing

`ZENITH_UPDATE_API=http://127.0.0.1:<port>` points the check at a local stand-in for the releases API (loopback
addresses only) and `ZENITH_UPDATE_FIRST_MS` shortens the first delay. `test/updater.test.cjs` runs the whole
flow against such a fake, including redirects, checksum and size mismatches and a link that leaves GitHub.
