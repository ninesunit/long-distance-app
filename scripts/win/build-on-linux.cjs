// Builds the Windows NSIS installer on Linux without Wine:
//  - exe icon/version via resedit (afterPack.cjs) instead of rcedit
//  - the uninstaller is extracted from the stub (electron-builder's macOS path) instead of run under Wine
const path = require('path');
const root = path.join(__dirname, '..', '..');
const mv = require(path.join(root, 'node_modules/app-builder-lib/out/util/macosVersion'));
mv.isMacOsCatalina = () => true;
const { build, Platform, Arch } = require(path.join(root, 'node_modules/electron-builder'));
const pkg = require(path.join(root, 'package.json'));
build({
  projectDir: root,
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  publish: 'never',
  config: { ...pkg.build, win: { ...pkg.build.win, signAndEditExecutable: false }, afterPack: path.join(__dirname, 'afterPack.cjs') },
}).then((files) => console.log('built:\n' + files.join('\n'))).catch((e) => { console.error(e.message); process.exit(1); });
