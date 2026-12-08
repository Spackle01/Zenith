'use strict';
// `npm run dist`: the x64 Windows installer, from any OS.
// electron-builder makes the installer's uninstaller by running a helper installer under wine when it
// is not on Windows; where wine is missing or crashes (containers, CI), the build fails at that step.
// Off Windows this uses electron-builder's own JS reader instead (its macOS path), which copies the
// uninstaller out of the helper installer without running it.
const { build, Platform, Arch } = require('electron-builder');

if (process.platform !== 'win32') require('app-builder-lib/out/util/macosVersion').isMacOsCatalina = () => true;

build({ targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64) })
  .then((files) => console.log(files.join('\n')))
  .catch((e) => { console.error(e); process.exit(1); });
