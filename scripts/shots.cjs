// Visual check: starts one fresh copy of the app in solo mode and saves
// screenshots of the hub, the dock (full and folded) and the desktop overlay.
//   npx vite &  then  node scripts/shots.cjs

const { _electron } = require('playwright');
const path = require('path');
const fs = require('fs');
const os = require('os');

const root = path.join(__dirname, '..');
const exe = require(path.join(root, 'node_modules', 'electron'));
const shots = process.env.SHOTS || path.join(os.tmpdir(), 'ld-shots');
fs.mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const profile = 'shots';
  fs.rmSync(path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), `Long Distance (${profile})`), { recursive: true, force: true });
  const app = await _electron.launch({ executablePath: exe, args: [root, `--profile=${profile}`, '--no-sandbox'] });
  const errors = [];
  app.on('window', (w) => w.on('pageerror', (e) => errors.push(`${w.url()}: ${e.message}`)));
  const win = async (name) => {
    for (let i = 0; i < 100 && !app.windows().some((w) => w.url().includes(name)); i++) await wait(200);
    return app.windows().find((w) => w.url().includes(name));
  };
  try {
    const hub = await win('hub.html');
    await hub.waitForSelector("text=Let's set it up");
    await hub.screenshot({ path: path.join(shots, '1_welcome.png') });
    await hub.click("text=Let's set it up");
    await hub.fill('input.input.big', 'Nines');
    await hub.click('button:has-text("Continue")');
    await wait(500);
    await hub.screenshot({ path: path.join(shots, '2_path.png') });
    await hub.click('text=Just me for now');
    await wait(1200);
    await hub.screenshot({ path: path.join(shots, '3_home_solo.png') });
    await hub.click('.nav-item:has-text("Music")');
    await wait(900);
    await hub.screenshot({ path: path.join(shots, '4_music.png') });
    await hub.evaluate(() => window.ld.patch('pet', 'main', { breed: 'calico', condition: { weight: 84, dirt: 60 } }));
    await hub.click('.nav-item:has-text("cat")');
    await wait(1200);
    await hub.screenshot({ path: path.join(shots, '4b_cat.png'), fullPage: true });
    await hub.click('.nav-item:has-text("Games")');
    await wait(600);
    await hub.click('button:has-text("Play the cat")');
    await wait(400);
    await hub.click('.board.c4 .cell >> nth=3');
    await wait(1500);
    await hub.screenshot({ path: path.join(shots, '5_games.png') });
    await hub.click('.nav-item:has-text("Settings")');
    await wait(900);
    await hub.screenshot({ path: path.join(shots, '6_settings.png') });

    const dock = await win('dock.html');
    await wait(800);
    await dock.screenshot({ path: path.join(shots, '7_dock.png') });
    await dock.click('.dock-collapse');
    await wait(900);
    await dock.screenshot({ path: path.join(shots, '8_dock_mini.png') });

    const ov = await win('overlay.html');
    await wait(500);
    const info = await ov.evaluate(() => {
      const e = window.__ldEngine;
      return { ledges: e.ledgeViews().length, S: e.S, ground: e.groundY };
    });
    console.log('overlay', JSON.stringify(info));
    // climb the first real window edge, if there is one
    const climbed = await ov.evaluate(() => {
      const e = window.__ldEngine;
      const l = e.ledgeViews()[0];
      if (!l) return false;
      e.sim.goClimb(l);
      return true;
    });
    if (climbed) {
      for (let i = 0; i < 60; i++) {
        if (await ov.evaluate(() => !!window.__ldEngine.sim.perch)) break;
        await wait(250);
      }
    }
    await wait(600);
    await ov.screenshot({ path: path.join(shots, '9_overlay.png') });
    console.log('perched:', await ov.evaluate(() => window.__ldEngine.sim.perch));
  } catch (e) {
    console.log('error', e.message);
  } finally {
    if (errors.length) console.log('page errors:\n' + errors.join('\n'));
    await app.close().catch(() => {});
    console.log('shots in', shots);
  }
})();
