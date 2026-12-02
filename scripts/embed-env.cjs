// Copies the old Supabase project address + public anon key from .env (if you
// still have it) into the build, so the one-time importer is pre-filled and you
// only need to type your old email and password.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist', 'main', 'main', 'import-defaults.json');
const env = {};
try {
  for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch {}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ url: env.VITE_SUPABASE_URL || '', key: env.VITE_SUPABASE_ANON_KEY || '' }));
console.log(env.VITE_SUPABASE_URL ? 'Importer pre-filled from .env' : 'No .env found: importer will ask for the old project address');
