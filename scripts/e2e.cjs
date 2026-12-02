// End-to-end test: runs two copies of the real app (two "partners") on one
// machine, pairs them through the onboarding UI in "same Wi-Fi" mode, and checks
// that data, files and live events flow both ways.
//
//   npm run build:main && npx vite &   (renderer dev server on :5173)
//   xvfb-run -a node scripts/e2e.cjs   (Linux; on Windows just: node scripts/e2e.cjs)

const { _electron } = require('playwright');
const path = require('path');
const fs = require('fs');
const os = require('os');

const root = path.join(__dirname, '..');
const exe = require(path.join(root, 'node_modules', 'electron'));
const shots = process.env.SHOTS || path.join(os.tmpdir(), 'ld-e2e');
fs.mkdirSync(shots, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000, label = 'condition') {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try {
      if (await fn()) return;
    } catch {}
    await wait(200);
  }
  throw new Error('timed out waiting for ' + label);
}

async function launch(profile) {
  // fresh profile each run
  const dir = path.join(os.homedir(), '.config', `Long Distance (${profile})`);
  fs.rmSync(dir, { recursive: true, force: true });
  const app = await _electron.launch({
    executablePath: exe,
    args: [root, `--profile=${profile}`, '--no-sandbox'],
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
  });
  const logs = [];
  app.on('window', (w) => {
    w.on('pageerror', (e) => logs.push(`[${profile}] pageerror ${w.url()}: ${e.message}`));
    w.on('console', (m) => m.type() === 'error' && logs.push(`[${profile}] console ${w.url().split('/').pop()}: ${m.text()}`));
  });
  const win = async (name) => {
    await until(() => app.windows().some((w) => w.url().includes(name)), 20000, `${profile} ${name} window`);
    return app.windows().find((w) => w.url().includes(name));
  };
  return { app, win, logs };
}

(async () => {
  const results = [];
  const ok = (name, pass, extra = '') => {
    results.push({ name, pass });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  };
  const A = await launch('a');
  const B = await launch('b');
  try {
    const hubA = await A.win('hub.html');
    const hubB = await B.win('hub.html');
    await hubA.waitForSelector('text=Let\'s set it up');
    await hubB.waitForSelector('text=Let\'s set it up');
    ok('both apps start and show onboarding', true);

    // ---- A: host in same Wi-Fi mode ----
    await hubA.click('text=Let\'s set it up');
    await hubA.fill('input.input.big', 'Nines');
    await hubA.click('button:has-text("Continue")');
    await hubA.click('text=I\'ll set it up');
    await hubA.click('button:has-text("Same Wi-Fi only")');
    await hubA.waitForSelector('.invite-box code', { timeout: 15000 });
    const code = (await hubA.textContent('.invite-box code')).trim();
    ok('host creates an invite code', code.startsWith('LD1-'), code.slice(0, 16) + '...');
    await hubA.screenshot({ path: path.join(shots, 'a_invite.png') });

    // ---- B: join with the code ----
    await hubB.click('text=Let\'s set it up');
    await hubB.fill('input.input.big', 'Mia');
    await hubB.click('button:has-text("Continue")');
    await hubB.click('text=I have a code');
    await hubB.fill('textarea', code);
    await hubB.click('button:has-text("Connect")');

    await until(async () => (await hubA.evaluate(() => window.ld.status())).link === 'connected' && (await hubB.evaluate(() => window.ld.status())).link === 'connected', 30000, 'link');
    ok('partners connect', true);
    await hubA.waitForSelector('text=You\'re together', { timeout: 10000 });
    ok('host sees the celebration screen', true);
    await hubA.screenshot({ path: path.join(shots, 'a_together.png') });
    await hubB.waitForSelector('text=You\'re together', { timeout: 10000 }).catch(() => {});
    await hubA.click('text=Open our little world');
    await hubB.click('text=Open our little world').catch(() => {});

    const idA = await hubA.evaluate(() => window.ld.identity());
    const idB = await hubB.evaluate(() => window.ld.identity());
    ok('identities learned each other', idA.partnerId === idB.deviceId && idB.partnerId === idA.deviceId, `${idA.partnerName} / ${idB.partnerName}`);

    // ---- records sync both ways ----
    await hubA.evaluate(() => window.ld.put('notes', 'e2e-1', { text: 'hello from A', by: 'x', at: Date.now(), paper: 'rose', seenAt: null }));
    await until(async () => !!(await hubB.evaluate(() => window.ld.get('notes', 'e2e-1'))), 8000, 'note A->B');
    ok('letter written on A appears on B', true);
    await hubB.evaluate(() => window.ld.patch('notes', 'e2e-1', { seenAt: Date.now() }));
    await until(async () => !!(await hubA.evaluate(() => window.ld.get('notes', 'e2e-1'))).data.seenAt, 8000, 'read receipt');
    ok('read receipt from B reaches A', true);

    // ---- files sync ----
    const blobId = await hubA.evaluate(async () => {
      const bytes = new Uint8Array(400 * 1024).map((_, i) => (i * 31) % 251);
      const id = await window.ld.putBlob(bytes, 'jpg');
      await window.ld.put('photos', 'e2e-p', { blob: id, by: 'x', at: Date.now(), w: 1, h: 1 });
      return id;
    });
    await until(async () => await hubB.evaluate((id) => window.ld.hasBlob(id), blobId), 10000, 'blob');
    ok('photo file transfers and verifies', true);

    // ---- pet record + shared cat ----
    await until(async () => !!(await hubB.evaluate(() => window.ld.get('pet', 'main'))), 8000, 'pet record');
    ok('shared pet record exists on both', true);

    // ---- live events: a tap from A shows a toast on B's desktop ----
    const ovB = await B.win('overlay.html');
    await hubA.evaluate((by) => window.ld.live({ t: 'tap', kind: 'think', by }), idA.deviceId);
    await ovB.waitForSelector('.ov-toast:has-text("thinking of you")', { timeout: 6000 });
    ok('live "thinking of you" tap shows on partner desktop', true);

    // ---- cat authority: the follower receives snapshots ----
    const ovA = await A.win('overlay.html');
    await wait(1500);
    await ovA.screenshot({ path: path.join(shots, 'a_overlay.png') });
    await ovB.screenshot({ path: path.join(shots, 'b_overlay.png') });
    ok('overlays render', true);

    // ---- cat hand-off: the follower grabs and throws the cat ----
    const auth = async (w) => w.evaluate(() => window.__ldEngine.authority);
    const aAuth = await auth(ovA);
    const bAuth = await auth(ovB);
    ok('exactly one computer runs the cat', aAuth !== bAuth, `A=${aAuth} B=${bAuth}`);
    const [leader, follower, fName] = aAuth ? [ovA, ovB, 'B'] : [ovB, ovA, 'A'];
    const box = await follower.evaluate(() => {
      const e = window.__ldEngine;
      return { x: e.catScreen.x, top: e.catScreen.top, ground: e.catScreen.ground };
    });
    const cx = box.x, cy = (box.top + box.ground) / 2;
    await follower.mouse.move(cx, cy);
    await follower.mouse.down();
    for (let i = 1; i <= 10; i++) await follower.mouse.move(cx + i * 8, cy - i * 30);
    await wait(150);
    ok(`${fName} (follower) takes control while holding the cat`, await auth(follower));
    const leaderSeesLift = await leader.evaluate(() => window.__ldEngine['view'].y);
    ok('the other screen sees the cat lifted', leaderSeesLift > 50, `height ${Math.round(leaderSeesLift)}px`);
    await follower.mouse.move(cx + 140, cy - 330);
    await follower.mouse.up();
    await until(async () => (await leader.evaluate(() => window.__ldEngine.authority)) === true, 8000, 'authority returns');
    ok('control returns to the leader after the cat lands', true);
    await wait(600);
    const xs = await Promise.all([ovA, ovB].map((w) => w.evaluate(() => window.__ldEngine['view'].x / window.innerWidth)));
    ok('cat position agrees on both screens', Math.abs(xs[0] - xs[1]) < 0.05, xs.map((x) => x.toFixed(3)).join(' vs '));

    // ---- laser: partner's dot makes the cat chase ----
    await follower.evaluate((by) => {
      let i = 0;
      const t = setInterval(() => {
        window.ld.live({ t: 'laser', on: true, x: 0.85, y: 0.9, by });
        if (++i > 40) clearInterval(t);
      }, 40);
    }, 'x');
    await until(async () => (await leader.evaluate(() => window.__ldEngine.sim.mode)) === 'chase', 4000, 'chase');
    ok('cat chases the partner\'s laser dot', true);

    // ---- music state is shared ----
    await hubA.evaluate(() => window.ld.put('couple', 'player', { songId: null, playing: false, pos: 12, at: Date.now(), by: 'x' }));
    await until(async () => (await hubB.evaluate(() => window.ld.get('couple', 'player')))?.data.pos === 12, 6000, 'player');
    ok('shared music state syncs', true);

    // ---- reconnect after the partner quits and comes back ----
    await B.app.close();
    await until(async () => (await hubA.evaluate(() => window.ld.status())).link !== 'connected', 15000, 'disconnect');
    await hubA.evaluate(() => window.ld.put('notes', 'e2e-2', { text: 'written while you were away', by: 'x', at: Date.now(), paper: 'cream', seenAt: null }));
    const B2 = await (async () => {
      const app = await _electron.launch({ executablePath: exe, args: [root, '--profile=b', '--no-sandbox'] });
      return app;
    })();
    await until(() => B2.windows().some((w) => w.url().includes('hub.html') || w.url().includes('overlay.html')), 20000, 'B2 window');
    const anyB2 = B2.windows()[0];
    await until(async () => !!(await anyB2.evaluate(() => window.ld.get('notes', 'e2e-2'))), 30000, 'offline note delivery');
    ok('letter written while partner was offline arrives when they return', true);
    await hubA.screenshot({ path: path.join(shots, 'a_home.png') });
    await B2.close();
  } catch (e) {
    ok('e2e run', false, e.message);
  } finally {
    const logs = [...A.logs, ...B.logs].filter((l) => !/Autofill|Electron Security|DevTools/.test(l));
    if (logs.length) console.log('\nRenderer errors:\n' + logs.slice(0, 20).join('\n'));
    await A.app.close().catch(() => {});
    await B.app.close().catch(() => {});
    const failed = results.filter((r) => !r.pass).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed. Screenshots in ${shots}`);
    process.exit(failed ? 1 : 0);
  }
})();
