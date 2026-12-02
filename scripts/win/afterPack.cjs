// Sets the Windows exe icon + version info without Wine (used when packaging on Linux).
const path = require('path');
const fs = require('fs');
module.exports = async (ctx) => {
  if (ctx.electronPlatformName !== 'win32') return;
  const { pathToFileURL } = require('url');
  const R = await import(pathToFileURL(path.join(__dirname, '..', '..', 'node_modules/resedit/dist/index.js')).href);
  const PE = await import(pathToFileURL(path.join(__dirname, '..', '..', 'node_modules/pe-library/dist/index.js')).href);
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  const exeData = PE.NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true });
  const res = PE.NtExecutableResource.from(exeData);
  const ico = R.Data.IconFile.from(fs.readFileSync(path.join(ctx.packager.projectDir, 'build', 'icon.ico')));
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, ico.icons.map((i) => i.data));
  const vi = R.Resource.VersionInfo.fromEntries(res.entries)[0] ?? R.Resource.VersionInfo.createEmpty();
  const v = ctx.packager.appInfo.version.split('.').map(Number);
  vi.setFileVersion(v[0], v[1], v[2], 0, 1033);
  vi.setProductVersion(v[0], v[1], v[2], 0, 1033);
  vi.setStringValues({ lang: 1033, codepage: 1200 }, {
    FileDescription: 'Long Distance', ProductName: 'Long Distance', CompanyName: 'Ninesunit',
    InternalName: 'Long Distance', OriginalFilename: 'Long Distance.exe', LegalCopyright: 'Copyright 2026 Ninesunit',
  });
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exeData);
  fs.writeFileSync(exe, Buffer.from(exeData.generate()));
  console.log('  • exe icon and version set');
};
