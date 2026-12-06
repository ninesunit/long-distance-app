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
  const dir = path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), `Long Distance (${profile})`);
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

    // ---- one shared cat: it lives on exactly one screen at a time ----
    const ovA = await A.win('overlay.html');
    await wait(1500);
    await ovA.screenshot({ path: path.join(shots, 'a_overlay.png') });
    await ovB.screenshot({ path: path.join(shots, 'b_overlay.png') });
    ok('overlays render', true);

    // ---- real window detection: a plain window on screen becomes a ledge ----
    {
      await A.app.evaluate(({ BrowserWindow, screen }) => {
        const a = screen.getPrimaryDisplay().workArea;
        // off to the right, clear of the hub windows (a covered top edge is rightly no ledge)
        const w = new BrowserWindow({ x: a.x + a.width - 292, y: a.y + 240, width: 280, height: 300, title: 'e2e probe', show: true });
        w.loadURL('data:text/html,<title>e2e probe</title>');
        w.setAlwaysOnTop(true); // above whatever the developer has open
        w.moveTop();
        globalThis.__e2eProbe = w;
      });
      let found = null;
      await until(async () => (found = await ovA.evaluate(() => window.__ldEngine['desk'].ledges.find((l) => Math.abs(l.x1 - l.x0 - 280) < 30) ?? null)), 8000, 'probe ledge').catch(() => {});
      ok('a real window on screen is found as a ledge the cat can climb', !!found, found ? `${Math.round(found.x1 - found.x0)}px wide` : JSON.stringify(await A.app.evaluate(() => globalThis.__ldDesk?.debug)));
      await A.app.evaluate(() => globalThis.__e2eProbe?.destroy());
    }
    // The other checks below must not depend on what windows happen to be open
    // on this PC, so from here the real window feed is switched off.
    for (const ov of [ovA, ovB])
      await ov.evaluate(() => {
        const e = window.__ldEngine;
        e.__realSetDesk = e.setDesk.bind(e);
        e.setDesk = () => {};
        e.__realSetDesk({ ledges: [], idle: 0, t: Date.now() });
        // and so is what this PC is doing (a call or a fullscreen app here would hush the cat)
        e.__realSetSense = e.setSense.bind(e);
        e.setSense = () => {};
        e.__realSetSense({ full: false, fullHere: false, kind: 'other', mic: false, cpu: 0, t: Date.now() });
      });
    // the hub is zoomed out; that must never leak into the overlay (it broke clicks and the laser)
    const zoomInfo = await ovA.evaluate(() => ({ css: innerWidth, screen: window.__ldEngine.W }));
    ok('overlay renders at 100% so clicks and the laser line up', Math.abs(zoomInfo.css - zoomInfo.screen) < 2, `${zoomInfo.css} css px on a ${zoomInfo.screen} px screen`);

    const vis = async (w) => w.evaluate(() => window.__ldEngine.catVisible && !window.__ldEngine.sim.gone);
    const catDiag = (w) => w.evaluate(() => { const e = window.__ldEngine; return JSON.stringify({ me: e.me, partner: e.partnerId, conn: e.connected, has: e.hasCat, vis: e.catVisible, gone: e.sim.gone, mode: e.sim.mode, x: Math.round(e.sim.x), home: e['catHome'], trips: e['trips'].map((t) => Date.now() - t), refuse: e['refuseUntil'] - Date.now(), pend: e['pendingCall'], dep: e['departing'] }); });
    await until(async () => (await vis(ovA)) !== (await vis(ovB)), 15000, 'one cat').catch(async (err) => {
      console.log('  A', await catDiag(ovA));
      console.log('  B', await catDiag(ovB));
      throw err;
    });
    ok('the cat is on exactly one screen', true, `A=${await vis(ovA)} B=${await vis(ovB)}`);
    let [leader, follower] = (await vis(ovA)) ? [ovA, ovB] : [ovB, ovA];

    // ---- fling: throw the cat, it tumbles, bounces and lands ----
    await leader.evaluate(async () => {
      const e = window.__ldEngine;
      const b = e.catBox;
      let x = b.x + b.w / 2;
      let y = b.y + b.h / 2;
      e.pointerDown(x, y, 0);
      // up and a little to the side: a toss, not a throw across
      for (let k = 0; k < 8; k++) {
        x += 6;
        y -= 30;
        e.pointerMove(x, y);
        await new Promise((r) => setTimeout(r, 16));
      }
      e.pointerUp(x, y);
    });
    let spinning = false;
    for (let i = 0; i < 10 && !spinning; i++) {
      await wait(50);
      spinning = await leader.evaluate(() => Math.abs(window.__ldEngine.sim.rot) > 0.05 && window.__ldEngine.sim.mode === 'fall');
    }
    ok('a hard throw makes the cat tumble', spinning, spinning ? '' : await leader.evaluate(() => { const s = window.__ldEngine.sim; return JSON.stringify({ mode: s.mode, rot: s.rot, vy: s.vy, abs: s.abs, spin: s.spin, x: s.x, box: window.__ldEngine.catBox }); }));
    await until(async () => (await leader.evaluate(() => !['fall', 'held'].includes(window.__ldEngine.sim.mode) && window.__ldEngine.sim.abs < 1)), 8000, 'landing');
    ok('the thrown cat bounces off the walls and lands', true);

    // ---- throw it hard at the side edge: it sails over to the other screen ----
    // with real pointer events, as a person throws it (this once had zero throw speed)
    await leader.evaluate(async () => {
      const e = window.__ldEngine;
      e.sim.x = window.innerWidth * 0.4;
      await new Promise((r) => setTimeout(r, 300));
      const b = e.catBox;
      let x = b.x + b.w / 2;
      const y = b.y + b.h / 2;
      e.pointerDown(x, y, 0);
      for (let k = 0; k < 8; k++) {
        x += 45;
        e.pointerMove(x, y - k * 6);
        await new Promise((r) => setTimeout(r, 16));
      }
      e.pointerUp(x, y - 48);
      window.__throwDbg = { hit: !!b.w, mode: e.sim.mode, vx: e.sim.vx, exiting: e.sim.isExiting, can: e['canSendOver']() };
    });
    {
      const thrower = leader;
      const catcher = follower;
      await until(async () => (await vis(catcher)) && !(await vis(thrower)), 15000, 'thrown over').catch(async (err) => {
        console.log('  thrower', await catDiag(thrower));
        console.log('  catcher', await catDiag(catcher));
        throw err;
      });
      const how = await catcher.evaluate(() => window.__ldEngine['catHome']?.how);
      ok('a hard throw at the edge sends the cat flying to the other screen', how === 'fling', `how=${how}`);
      await until(async () => (await catcher.evaluate(() => !['fall', 'held'].includes(window.__ldEngine.sim.mode) && window.__ldEngine.sim.abs < 1)), 8000, 'landing after the throw').catch(async (err) => {
        console.log('  catcher', await catcher.evaluate(() => { const s = window.__ldEngine.sim; return JSON.stringify({ mode: s.mode, abs: s.abs, x: s.x, y: s.y, vx: s.vx, vy: s.vy, perch: s.perch, anchored: s.anchored }); }));
        throw err;
      });
      ok('it flies in and lands on the other side', true);
      // the partner holding it against the edge makes it peek out here
      await catcher.evaluate(() => {
        const e = window.__ldEngine;
        e['sendPeek']('cat', true, 1, 300);
      });
      await until(async () => !!(await thrower.evaluate(() => window.__ldEngine['peek'])), 5000, 'peek');
      ok('holding it at the edge makes it peek out on the other screen', true);
      await catcher.evaluate(() => window.__ldEngine['sendPeek']('cat', false, 1, 300));
    }

    // ---- call: the cat walks off one screen and onto the other ----
    const hops = async (n) => {
      for (let i = 0; i < n; i++) {
        [leader, follower] = (await vis(ovA)) ? [ovA, ovB] : [ovB, ovA];
        await follower.evaluate(() => window.__ldEngine.callCat());
        await until(async () => (await vis(follower)) && !(await vis(leader)), 15000, 'cat hop').catch(async (err) => {
          console.log('  hop', i, 'leader', await catDiag(leader));
          console.log('  hop', i, 'follower', await catDiag(follower));
          throw err;
        });
      }
    };
    // the throws above count as trips; start the back-and-forth count fresh
    await ovA.evaluate(() => { window.__ldEngine['trips'] = []; });
    await ovB.evaluate(() => { window.__ldEngine['trips'] = []; });
    const t0 = Date.now();
    await hops(1);
    ok('calling brings the cat over from the other screen', true, `${((Date.now() - t0) / 1000).toFixed(1)}s`);
    const home = await follower.evaluate(() => window.ld.get('couple', 'cat'));
    ok('both computers agree where the cat is', home?.data.home === (await follower.evaluate(() => window.__ldEngine.me)));

    // ---- spam: back and forth too often and it refuses for a while ----
    await hops(2);
    [leader, follower] = (await vis(ovA)) ? [ovA, ovB] : [ovB, ovA];
    await follower.evaluate(() => window.__ldEngine.callCat());
    await follower.waitForSelector('.ov-toast:has-text("dizzy")', { timeout: 8000 });
    await wait(800);
    ok('called back and forth too often, the cat refuses for a bit', (await vis(leader)) && (await leader.evaluate(() => window.__ldEngine.sim.mode)) === 'dizzy');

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

    // ---- a bath and a new coat, given from the computer without the cat ----
    const otherHub = leader === ovA ? hubB : hubA;
    // let the partner's laser run out first, or the cat goes straight back to chasing it
    await until(async () => !(await leader.evaluate(() => window.__ldEngine.remoteLaser && performance.now() - window.__ldEngine.remoteLaser.t < 900)), 6000, 'laser over');
    await wait(400);
    await leader.evaluate(() => { window.__ldEngine.cond.dirt = 80; });
    await otherHub.evaluate(() => window.ld.patch('pet', 'main', { bathAt: Date.now(), breed: 'tuxedo' }));
    await until(async () => (await leader.evaluate(() => window.__ldEngine.sim.mode)) === 'bath', 8000, 'bath');
    const after = await leader.evaluate(() => ({ dirt: window.__ldEngine.cond.dirt, breed: window.__ldEngine.pet.breed }));
    ok('a bath from the partner\'s computer washes the cat', after.dirt < 5 && after.breed === 'tuxedo', `dirt ${after.dirt}, coat ${after.breed}`);

    // ---- an accessory picked on one side shows on both, even while the cat's
    // needs keep being saved on the other (that used to undo it) ----
    {
      const holder = (await vis(ovA)) ? ovA : ovB;
      const picker = holder === ovA ? hubB : hubA;
      const total = (h) => h.evaluate(async () => { const p = (await window.ld.get('pet', 'main')).data; return (p.xp || 0) + Object.values(p.xpBy || {}).reduce((a, b) => a + b, 0); });
      const xpBefore = await total(hubA);
      await picker.evaluate(() => window.ld.patch('pet', 'main', { accessory: 'bow' }));
      // the cat's computer saves its needs right after (fed, petted...)
      await holder.evaluate(() => { const e = window.__ldEngine; e['feed']({ happiness: 3 }, 2); e['persistPet'](true); });
      await wait(3000);
      const acc = await Promise.all([hubA, hubB].map((h) => h.evaluate(async () => (await window.ld.get('pet', 'main')).data.accessory)));
      const worn = await holder.evaluate(() => window.__ldEngine.pet.accessory);
      ok('an accessory picked on one computer shows on both', acc[0] === 'bow' && acc[1] === 'bow' && worn === 'bow', `hubs ${acc.join('/')} cat ${worn}`);
      const xpAfter = await Promise.all([hubA, hubB].map(total));
      ok('XP earned is kept on both computers', xpAfter[0] >= xpBefore + 2 && xpAfter[0] === xpAfter[1], `${xpBefore} -> ${xpAfter.join('/')}`);
    }

    // ---- couple features ----
    const idB2 = await hubB.evaluate(() => window.ld.identity());
    await hubB.evaluate((me) => window.ld.patch('people', me, { flag: 'gaming', flagAt: Date.now() }), idB2.deviceId);
    await until(async () => (await ovA.evaluate(() => window.__ldEngine.partnerFlag)) === 'gaming', 8000, 'flag');
    ok('a status flag set on B dresses the cat on A', true);

    await ovA.waitForSelector('.ov-clock', { timeout: 8000 });
    ok('the clock and distance sign shows on the desktop', (await ovA.textContent('.ov-clock')).includes(idA.partnerName));
    await ovA.locator('.ov-clock').screenshot({ path: path.join(shots, 'a_clock.png') });
    await (await A.win('dock.html')).waitForSelector('.dock-partner-status.flag:has-text("Gaming")', { timeout: 5000 });
    ok("the partner's status shows on the dock", true);

    // the cat finds a trinket, it gets sent over and opened on the other screen
    [leader, follower] = (await vis(ovA)) ? [ovA, ovB] : [ovB, ovA];
    await leader.evaluate(() => window.__ldEngine.findGift());
    await leader.waitForSelector('.ov-found-item', { timeout: 8000 });
    await leader.click('.ov-found-item', { force: true });
    await leader.click('.ov-found-btns .send');
    // the cat picks it up, carries it over and sets it down there
    await follower.waitForSelector('.ov-parcel-box', { timeout: 40000 });
    await wait(1500);
    await follower.click('.ov-parcel-box');
    await follower.waitForSelector('.ov-parcel-card', { timeout: 4000 });
    await follower.click('.ov-parcel-card .send');
    const opened = await follower.evaluate(async () => (await window.ld.list('gifts')).some((g) => g.data.kind === 'trinket' && g.data.openedAt && g.data.from !== g.data.to));
    ok('a trinket the cat found travels to the partner as a parcel', opened);

    // a letter written on the screen without the cat: the cat fetches it and
    // sets it down on the other desktop, and only then does it count as delivered
    [leader, follower] = (await vis(ovA)) ? [ovA, ovB] : [ovB, ovA];
    const writerHub = follower === ovA ? hubA : hubB;
    const writerId = await writerHub.evaluate(() => window.ld.identity());
    await writerHub.evaluate((me) => window.ld.put('notes', 'e2e-post', { text: 'carried by the cat', by: me, at: Date.now(), paper: 'rose', seenAt: null, deliveredAt: null }), writerId.deviceId);
    await until(async () => (await leader.evaluate(async () => (await window.ld.get('notes', 'e2e-post'))?.data)) != null, 8000, 'letter synced');
    const hidden = await leader.evaluate(async () => (await window.ld.get('notes', 'e2e-post')).data.deliveredAt === null);
    await leader.waitForSelector('.ov-desk-letter', { timeout: 40000 });
    const delivered = await follower.evaluate(async () => typeof (await window.ld.get('notes', 'e2e-post'))?.data.deliveredAt === 'number');
    ok('a letter is carried over by the cat and set down on the desktop', hidden && delivered, hidden ? '' : 'was not held back');
    await leader.click('.ov-desk-letter', { force: true });
    await until(async () => (await leader.$('.ov-desk-letter')) == null, 5000, 'desk letter opened');

    // food dropped from the computer without the cat lands where the cat is, not here
    [leader, follower] = (await vis(ovA)) ? [ovA, ovB] : [ovB, ovA];
    const noCatHub = follower === ovA ? hubA : hubB;
    await noCatHub.evaluate(() => window.ld.bus({ t: 'spawn-toy', kind: 'fish' }));
    await until(async () => (await leader.evaluate(() => [...window.__ldEngine.toys.values()].some((t) => t.kind === 'fish'))), 8000, 'toy on cat screen').catch(async (err) => {
      console.log('  leader', await catDiag(leader));
      console.log('  follower', await catDiag(follower));
      console.log('  fish recs', JSON.stringify(await leader.evaluate(async () => (await window.ld.list('toys')).filter((r) => r.data.kind === 'fish').map((r) => ({ ...r.data, del: r.deleted })))));
      throw err;
    });
    await wait(800);
    const strayHere = await follower.evaluate(() => [...window.__ldEngine.toys.values()].some((t) => t.kind === 'fish'));
    ok('food sent from the other computer only shows where the cat is', !strayHere);

    // the cat eats it: the fish disappears and it is less hungry
    const needs = (w) => w.evaluate(() => { const e = window.__ldEngine; return { f: e.needs.fullness, t: e.needs.thirst }; });
    const before = await needs(leader);
    await until(async () => !(await leader.evaluate(() => [...window.__ldEngine.toys.values()].some((t) => t.kind === 'fish'))), 40000, 'fish eaten');
    const afterFood = await needs(leader);
    const fishLeft = await leader.evaluate(async () => (await window.ld.list('toys')).filter((r) => r.data.kind === 'fish' && !r.deleted).length);
    ok('the cat eats the food, it disappears and fullness goes up', fishLeft === 0 && afterFood.f > before.f - 1, `fullness ${before.f.toFixed(0)} -> ${afterFood.f.toFixed(0)}`);

    // water: it drinks even when it is not very thirsty, and thirst goes up
    await leader.evaluate(() => { window.__ldEngine.needs = { ...window.__ldEngine.needs, thirst: 60 }; });
    const leaderHub = leader === ovA ? hubA : hubB;
    await leaderHub.evaluate(() => window.ld.bus({ t: 'spawn-toy', kind: 'milk' }));
    await until(async () => (await leader.evaluate(() => [...window.__ldEngine.toys.values()].some((t) => t.kind === 'milk'))), 8000, 'milk down');
    await until(async () => !(await leader.evaluate(() => [...window.__ldEngine.toys.values()].some((t) => t.kind === 'milk'))), 40000, 'milk drunk');
    const afterDrink = await needs(leader);
    ok('the cat drinks the water, the bowl goes and thirst goes up', afterDrink.t > 80, `thirst 60 -> ${afterDrink.t.toFixed(0)}`);

    // ---- 1.9: bowls, tools, growing, planes, knocks, the scare ----
    // a filled bowl on the shared record: the hungry cat walks over and eats from it
    await leaderHub.evaluate(() => window.ld.patch('couple', 'bowls', { food: 80, water: 0, at: Date.now() }, { food: 0, water: 0, at: 0 }));
    await until(async () => (await leader.evaluate(() => window.__ldEngine.care.bowls.food)) >= 79, 8000, 'bowls synced');
    // (wide awake, or at night it may just sleep through the check)
    await leader.evaluate(() => { const e = window.__ldEngine; e.needs = { ...e.needs, fullness: 35, energy: 100, thirst: 90 }; e.sim['set']('idle', 0.2); });
    let bowlAfter = 80;
    await until(async () => (bowlAfter = await leader.evaluate(() => window.__ldEngine.care.bowls.food)) < 79, 45000, 'ate from bowl').catch(async () => console.log('  bowl diag', JSON.stringify(await leader.evaluate(() => { const e = window.__ldEngine; return { mode: e.sim.mode, toy: e.sim['toyId'], plan: e.sim['plan'], x: e.sim.x, bowl: e.care.bowlPos('food'), needs: e.needs, anchored: e.sim['anchored'] }; }))));
    const fedFromBowl = await needs(leader);
    ok('the hungry cat eats from the food bowl, the bowl goes down and fullness up', bowlAfter < 79 && fedFromBowl.f > 40, `bowl 80 -> ${bowlAfter.toFixed(0)}, fullness 35 -> ${fedFromBowl.f.toFixed(0)}`);
    const otherBowl = await (leader === ovA ? ovB : ovA).evaluate(() => window.__ldEngine.care.bowls.food);
    ok('both computers see the same bowl level', Math.abs(otherBowl - bowlAfter) < 2, `${bowlAfter.toFixed(0)} / ${otherBowl.toFixed(0)}`);
    // each bowl moves on its own, a right-click puts one away, picking up the food brings it back
    const bowlMoves = await leader.evaluate(() => {
      const e = window.__ldEngine, c = e.care, h = c['h'];
      const f0 = c.bowlPos('food'), w0 = c.bowlPos('water');
      const y = h.groundY - 5 * h.S;
      c.pointerDown(f0, y, 0);
      c.pointerMove(f0 + 40, y);
      c.pointerMove(f0 + 160, y);
      c.pointerUp();
      const f1 = c.bowlPos('food'), w1 = c.bowlPos('water');
      c.pointerDown(f1, y, 2);
      const away = { shown: c.bowlShown('food'), hit: c.overBowl(f1, y), catSees: e.sim['env'].bowls().food.level };
      c.setTool('food');
      const back = c.bowlShown('food');
      c.setTool(null);
      return { f0, f1, w0, w1, away, back, spills: 'spills' in c };
    });
    ok('the food bowl moves by itself (the water bowl stays put)', Math.abs(bowlMoves.f1 - bowlMoves.f0 - 160) < 4 && Math.abs(bowlMoves.w1 - bowlMoves.w0) < 1, JSON.stringify(bowlMoves));
    ok('right-click puts a bowl away, the cat ignores it, picking up the food brings it back', bowlMoves.away.shown === false && bowlMoves.away.hit === null && bowlMoves.back === true && bowlMoves.away.catSees === 0, JSON.stringify(bowlMoves.away));
    ok('nothing spills onto the desktop any more', bowlMoves.spills === false);
    // a thirsty cat sitting about gets up for the water by itself, and follows the bowl when it is moved
    const urge = await leader.evaluate(async () => {
      const e = window.__ldEngine, c = e.care, W = c['h'].W;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      c.setBowls({ ...c.bowls, water: 80 });
      c['bowlX'].water = 0.85;
      e.sim.x = W * 0.1;
      e.sim['perch'] = null;
      e.sim['base'] = 0;
      e.sim['anchored'] = null;
      e.needs = { ...e.needs, thirst: 15, fullness: 95, energy: 100, cared: Date.now() };
      e['cursor'] = null; // a fast pointer left over from earlier checks would set off the hunter
      e.sim['set']('sit', 60);
      e.sim['urgeT'] = 0.1;
      let went = false;
      for (let i = 0; i < 40 && !went; i++) {
        await wait(100);
        went = e.sim['plan']?.then?.toyId === 'bowl:water';
      }
      c['bowlX'].water = 0.45;
      await wait(250);
      const toX = e.sim['plan']?.toX ?? null;
      return { went, mode: e.sim.mode, toX, bowl: c.bowlPos('water'), catW: e.sim['catW'] };
    });
    ok('a thirsty cat gets up for the water bowl by itself', urge.went, JSON.stringify(urge));
    ok('it follows the bowl when the bowl is moved on the way', urge.toX != null && Math.abs(urge.toX - urge.bowl) < urge.catW * 1.2, JSON.stringify(urge));
    // in a call (Discord holding the mic all day) it still eats and drinks
    const quietMeal = await leader.evaluate(async () => {
      const e = window.__ldEngine, c = e.care;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      e.__realSetSense({ full: false, fullHere: false, kind: 'call', mic: true, cpu: 0, t: Date.now() });
      const quiet = e.quiet();
      c.setBowls({ ...c.bowls, water: 80, food: 80 });
      e.sim['anchored'] = null;
      // deciding afresh while hushed
      e.needs = { ...e.needs, thirst: 40, fullness: 95, energy: 100, cared: Date.now() };
      e.sim['plan'] = null;
      e.sim['set']('idle', 0.1);
      e.sim['decide']();
      const decided = e.sim['plan']?.then?.toyId ?? null;
      // already curled up by the edge when it gets thirsty
      e.sim['plan'] = null;
      e.sim['set']('loaf', 60);
      e.needs = { ...e.needs, thirst: 20, fullness: 95 };
      e.sim['urgeT'] = 0.1;
      let urged = null;
      for (let i = 0; i < 40 && !urged; i++) {
        await wait(100);
        urged = e.sim['plan']?.then?.toyId ?? null;
      }
      e.__realSetSense({ full: false, fullHere: false, kind: 'other', mic: false, cpu: 0, t: Date.now() });
      e.needs = { ...e.needs, thirst: 95, fullness: 95 };
      e.sim['plan'] = null;
      e.sim['set']('sit', 2);
      return { quiet, decided, urged };
    });
    ok('in a call it still goes to drink (deciding, and when already curled up)', quietMeal.quiet === 'call' && quietMeal.decided === 'bowl:water' && quietMeal.urged === 'bowl:water', JSON.stringify(quietMeal));
    // rest the cursor still by its face: it slow-blinks back
    const blink = await leader.evaluate(async () => {
      const e = window.__ldEngine;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      e.needs = { ...e.needs, thirst: 95, fullness: 95, energy: 100, cared: Date.now() };
      e.sim['plan'] = null;
      e.sim['set']('sit', 30);
      e.sim['lastBlinkBack'] = 0;
      await wait(120);
      const f = e['faceAt'];
      const now = performance.now();
      e['cursor'] = { x: f.x, y: f.y, t: now - 1800, speed: 0, movedAt: now - 1800 };
      await wait(200);
      return e.sim.mode;
    });
    ok('the cursor resting by its face gets a slow blink back', blink === 'blinkback', blink);

    // ---- 1.10: it lives in the computer ----
    const life = await leader.evaluate(async () => {
      const e = window.__ldEngine;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const calm = async () => {
        e.sim['plan'] = null;
        e.sim['set']('sit', 30);
        await wait(150);
      };
      const out = {};
      // up against the glass: big, then back to normal, leaving paw smudges
      await calm();
      const small = e.catBox.h;
      out.glassStart = e.glassPress();
      if (!out.glassStart) out.glassWhy = { mode: e.sim.mode, vy: e.view.y, perch: e.sim['perch'], quiet: e.quiet(), glass: !!e['glass'], tool: e.care.tool, scare: e['scareT'], vis: e.catVisible, has: e.hasCat };
      await wait(1600);
      const face = e['glass']?.face;
      out.glassBig = !!face && face.h > small * 4;
      // boop its nose through the screen: it backs off early
      if (face) e.pointerDown(face.x + face.w / 2, face.y + face.h * 0.45, 0);
      e.pointerUp(face ? face.x + face.w / 2 : 0, 0);
      out.booped = !!e['glass']?.booped;
      await wait(2200);
      out.glassEnded = !e['glass'];
      out.smudges = e['smudges'].length;
      out.backToNormal = Math.abs(e.catBox.h - small) < small * 0.3;
      // a fullscreen game: it hushes, goes to the edge and never catches the mouse
      e.__realSetSense({ full: true, fullHere: true, kind: 'game', mic: false, cpu: 0.2, t: Date.now() });
      out.quiet = e.quiet();
      e.sim['decide']();
      await wait(100);
      const toX = e.sim['plan']?.toX ?? e.sim.x;
      out.toEdge = toX < e.W * 0.1 || toX > e.W * 0.9;
      const b = e.catBox;
      out.capture = e.pointerMove(b.x + b.w / 2, b.y + b.h / 2);
      out.activity = e.activity();
      e.__realSetSense({ full: false, fullHere: false, kind: 'other', mic: false, cpu: 0, t: Date.now() });
      out.quietAfter = e.quiet();
      // a new download: a parcel floats down; a click shows it and it goes
      await calm();
      e.download({ name: 'photo.png', path: 'C:\\nope\\photo.png', size: 10 });
      await wait(200);
      out.parcel = e['parcels'].length;
      for (let i = 0; i < 60 && !e['parcels'][0]?.landed; i++) await wait(100);
      out.landed = !!e['parcels'][0]?.landed;
      await wait(50);
      const pb = e['parcels'][0]?.box;
      if (pb) e.pointerDown(pb.x + pb.w / 2, pb.y + pb.h / 2, 0);
      out.parcelGone = e['parcels'].length === 0;
      // sleeping on a window that gets minimized: it floats down under a leaf
      e.sim['set']('idle', 1);
      e.__realSetDesk({ ledges: [{ id: 'e2e-leaf', x0: e.W * 0.3, x1: e.W * 0.7, y: e.groundY - 300, front: false }], idle: 0, t: Date.now() });
      e.sim.x = e.W * 0.5;
      e.sim['landOn']('e2e-leaf', 300);
      e.sim['set']('sleep', 30);
      await wait(100);
      e.__realSetDesk({ ledges: [], idle: 0, t: Date.now() });
      await wait(150);
      out.chute = e.sim.chute && e.sim.mode === 'fall';
      const v0 = e.sim['vy'];
      for (let i = 0; i < 80 && e.sim.mode === 'fall'; i++) await wait(100);
      out.slowFall = v0 > -200;
      out.leafGone = !e.sim.chute;
      // a treat tossed above its head: it leaps and catches it
      await calm();
      const id = e['spawnToyAt']('fish', e.sim.x + 40);
      await wait(100);
      const t = e.toys.get(id);
      t.y = 160;
      out.catch = e.sim.catchToy(id, t.x, t.y, true);
      await wait(700);
      out.caught = !e.toys.get(id) || e.toys.get(id).removing > 0;
      return out;
    });
    ok('the cat presses its face up against the glass and goes back', life.glassStart && life.glassBig && life.glassEnded && life.backToNormal, JSON.stringify(life));
    ok('booping its nose through the screen works, and its paws leave smudges', life.booped && life.smudges >= 2);
    ok('a fullscreen game hushes it, sends it to the edge, and it never catches the mouse', life.quiet === 'full' && life.toEdge && life.capture === false && life.quietAfter === null && life.activity === 'gaming');
    ok('a new download floats down as a parcel, and a click takes it away', life.parcel === 1 && life.landed && life.parcelGone);
    ok('its window vanishing mid-nap floats it down under a leaf', life.chute && life.slowFall && life.leafGone);
    ok('a treat tossed over its head is caught in mid-air', life.catch && life.caught);

    // a care tool picked in the hub ends up in the hand on the desktop, and again puts it away
    await leaderHub.evaluate(() => window.ld.bus({ t: 'tool', kind: 'brush' }));
    await until(async () => (await leader.evaluate(() => window.__ldEngine.care.tool)) === 'brush', 4000, 'tool in hand').catch(() => {});
    const held = await leader.evaluate(() => window.__ldEngine.care.tool);
    await leaderHub.evaluate(() => window.ld.bus({ t: 'tool', kind: 'brush' }));
    await wait(300);
    const away = await leader.evaluate(() => window.__ldEngine.care.tool);
    ok('a care tool from the hub is held on the desktop and put away again', held === 'brush' && !away, `${held} -> ${away}`);

    // raising a kitten: growth stage and size follow meals
    await leaderHub.evaluate(async () => {
      const r = await window.ld.get('pet', 'main');
      window.ld.patch('pet', 'main', { grow: r?.data.grow ?? 0, growBase: r?.data.grow ?? 0, adoptedAt: Date.now() });
    });
    await until(async () => (await leader.evaluate(() => window.__ldEngine.growth)) < 0.1, 6000, 'kitten').catch(() => {});
    const kitten = await leader.evaluate(() => ({ g: window.__ldEngine.growth, w: window.__ldEngine.catBox.w }));
    await leader.evaluate(() => window.__ldEngine['grow'](30));
    await wait(400);
    const teen = await leader.evaluate(() => ({ g: window.__ldEngine.growth, w: window.__ldEngine.catBox.w }));
    ok('a kitten grows with meals and gets bigger', kitten.g < 0.1 && teen.g > 0.4 && teen.w > kitten.w, `growth ${kitten.g.toFixed(2)} -> ${teen.g.toFixed(2)}, ${kitten.w.toFixed(0)}px -> ${teen.w.toFixed(0)}px`);
    // a kitten trips over its own paws while running, then gets up and carries on
    const tripped = await leader.evaluate(async () => {
      const e = window.__ldEngine;
      const sim = e.sim;
      sim['walkTo'](sim.x > e.W / 2 ? e.W * 0.2 : e.W * 0.8, null, true);
      sim['trip']();
      const during = sim.mode;
      await new Promise((r) => setTimeout(r, 1600));
      return { during, after: sim.mode, rot: sim.rot };
    });
    ok('a kitten can trip while running and gets back up', tripped.during === 'trip' && tripped.after !== 'trip' && Math.abs(tripped.rot) < 0.1, `${tripped.during} -> ${tripped.after}`);
    // the diary noted the first bowl meal and growing up, on both computers
    const diaryHub = leaderHub === hubA ? hubB : hubA;
    let diary = [];
    await until(async () => (diary = await diaryHub.evaluate(async () => (await window.ld.list('moments')).filter((r) => !r.deleted).map((r) => r.id))).some((id) => id.startsWith('grew:teen')), 8000, 'diary').catch(() => {});
    ok('the diary remembers the first bowl meal and growing up, on both computers', diary.includes('first:bowl') && diary.some((id) => id.startsWith('grew:teen')), diary.join(', '));
    // back to grown up for the rest of the run
    await leader.evaluate(() => window.__ldEngine['grow'](60));

    // a paper plane from one computer glides in on the other and opens with a click
    await hubB.evaluate(() => window.ld.bus({ t: 'plane-local' }));
    await ovB.evaluate(() => window.ld.live({ t: 'plane', by: window.__ldEngine.me, text: 'hello from e2e' }));
    await until(async () => (await ovA.evaluate(() => window.__ldEngine['planes'].some((p) => !p.out && p.u >= 1))), 8000, 'plane landed').catch(() => {});
    const pl = await ovA.evaluate(() => { const p = window.__ldEngine['planes'].find((q) => !q.out); return p ? { x: p.x, y: p.y, text: p.text } : null; });
    if (pl) await ovA.evaluate(({ x, y }) => window.__ldEngine.pointerDown(x, y - 4 * window.__ldEngine.S, 0), pl);
    await wait(300);
    const planesLeft = await ovA.evaluate(() => window.__ldEngine['planes'].filter((q) => !q.out).length);
    ok('a paper plane lands on the partner screen and opens on click', !!pl && pl.text === 'hello from e2e' && planesLeft === 0, pl ? `landed at ${Math.round(pl.x)}` : 'no plane');

    // a knock shows on the other side
    await hubB.evaluate(() => window.ld.bus({ t: 'knock-local' }));
    await until(async () => (await ovA.evaluate(() => window.__ldEngine['knocks'].length)) > 0, 4000, 'knock').catch(() => {});
    ok('a knock thumps on the partner screen', (await ovA.evaluate(() => window.__ldEngine['knocks'].length)) > 0);

    // resting the cursor on the shared edge on both computers: the hands meet
    {
      const put = (ov, right) => ov.evaluate((right) => { const e = window.__ldEngine; e.pointerMove(right ? e.W - 1 : 0, e.H * 0.45); }, right);
      for (let i = 0; i < 12; i++) {
        await put(ovA, true);
        await put(ovB, false);
        await wait(150);
      }
      const hands = { a: await ovA.evaluate(() => window.__ldEngine.holdingHands), b: await ovB.evaluate(() => window.__ldEngine.holdingHands) };
      const pa = await ovB.evaluate(() => window.__ldEngine.partnerHand?.side ?? null);
      ok('both resting the cursor on the shared edge: they hold hands on both screens', hands.a && hands.b, `A ${hands.a} B ${hands.b} (B sees A's hand on the ${pa})`);
      await ovA.screenshot({ path: path.join(shots, 'hands.png') }).catch(() => {});
      for (const ov of [ovA, ovB]) await ov.evaluate(() => { const e = window.__ldEngine; e.pointerMove(e.W / 2, e.H / 2); });
      await wait(400);
      const apart = await ovA.evaluate(() => window.__ldEngine.holdingHands);
      ok('moving away lets go', !apart);
    }

    // the scare plays on the screen where the cat is: from the other computer...
    {
      const [catOv, noCatOv] = (await vis(ovA)) ? [ovA, ovB] : [ovB, ovA];
      const where = await noCatOv.evaluate(() => window.__ldEngine.sendScare());
      await until(async () => (await catOv.evaluate(() => window.__ldEngine['scareT'])) >= 0, 4000, 'scare').catch(() => {});
      const onCat = await catOv.evaluate(() => ({ t: window.__ldEngine['scareT'], hit: window.__ldEngine.pointerMove(5, 5) }));
      const onOther = await noCatOv.evaluate(() => window.__ldEngine['scareT']);
      await wait(350);
      await catOv.screenshot({ path: path.join(shots, 'scare.png') }).catch(() => {});
      await until(async () => (await catOv.evaluate(() => window.__ldEngine['scareT'])) < 0, 6000, 'scare over').catch(() => {});
      const over = await catOv.evaluate(() => window.__ldEngine['scareT']);
      ok('the scare plays on the screen where the cat is, blocks the mouse, then goes away', where === 'there' && onCat.t >= 0 && onCat.hit && onOther < 0 && over < 0, `cat ${onCat.t.toFixed(2)} other ${onOther}`);
      // ...and from the cat's own computer it plays right there
      const here = await catOv.evaluate(() => window.__ldEngine.sendScare());
      await wait(200);
      const self = await catOv.evaluate(() => window.__ldEngine['scareT']);
      const otherSelf = await noCatOv.evaluate(() => window.__ldEngine['scareT']);
      ok('with the cat on your own screen, the scare plays on yours', here === 'here' && self >= 0 && otherSelf < 0, `${here} ${self.toFixed(2)}`);
      await until(async () => (await catOv.evaluate(() => window.__ldEngine['scareT'])) < 0, 6000, 'scare over 2').catch(() => {});
    }

    // a toy thrown at the edge goes over to the partner's screen
    await leaderHub.evaluate(() => window.ld.bus({ t: 'spawn-toy', kind: 'yarn' }));
    await until(async () => (await leader.evaluate(() => [...window.__ldEngine.toys.values()].some((t) => t.kind === 'yarn' && !t.removing))), 8000, 'yarn down');
    await leader.evaluate(() => { const e = window.__ldEngine; const t = [...e.toys.values()].find((q) => q.kind === 'yarn' && !q.removing); e['throwToy'](t, 1); });
    await until(async () => (await follower.evaluate(() => [...window.__ldEngine.toys.values()].some((t) => t.kind === 'yarn' && !t.removing))), 8000, 'yarn over there');
    const yarnHere = await leader.evaluate(() => [...window.__ldEngine.toys.values()].some((t) => t.kind === 'yarn' && !t.removing));
    ok("a toy thrown at the edge lands on the partner's screen", !yarnHere);

    // a focus session that runs out on its own
    await hubA.evaluate(() => window.ld.put('couple', 'focus', { startAt: Date.now() - 25 * 60_000 + 2500, mins: 25, by: 'e2e', state: 'running' }));
    await until(async () => await ovB.evaluate(() => window.__ldEngine.focus), 6000, 'focus on');
    await ovB.waitForSelector('.ov-toast:has-text("minutes of focus")', { timeout: 10000 });
    ok('a shared focus session runs on both and finishes together', (await hubB.evaluate(() => window.ld.get('couple', 'focus'))).data.state === 'done');

    // a countdown reaching zero
    await hubB.evaluate(() => window.ld.put('dates', 'e2e-date', { title: 'Visit', at: Date.now() - 1000, by: 'e2e', createdAt: Date.now() - 86400000 }));
    await ovA.waitForSelector('.ov-party', { timeout: 30000 });
    await ovB.waitForSelector('.ov-party', { timeout: 30000 });
    ok('a countdown that reaches zero sets off confetti on both desktops', true);

    // ---- music state is shared ----
    await hubA.evaluate(() => window.ld.put('couple', 'player', { songId: null, playing: false, pos: 12, at: Date.now(), by: 'x' }));
    await until(async () => (await hubB.evaluate(() => window.ld.get('couple', 'player')))?.data.pos === 12, 6000, 'player');
    ok('shared music state syncs', true);

    // ---- board games are saved and synced (not live-only) ----
    await hubA.evaluate(
      ([a, b]) =>
        window.ld.put('couple', 'game', { game: 'ttt', board: [0, 0, 0, 0, 1, 0, 0, 0, 0], turn: 2, n: 1, p1: a, p2: b, winner: 0, line: [], last: 4, at: Date.now(), by: a }),
      [idA.deviceId, idB.deviceId]
    );
    for (const label of ['Open our little world', 'Continue in the background']) {
      const b = hubB.locator(`button:has-text("${label}")`);
      if (await b.count()) await b.first().click().catch(() => {});
    }
    await hubB.click('.nav-item:has-text("Games")');
    await hubB.waitForSelector('.board.ttt .cell:not([disabled])', { timeout: 8000 });
    await hubB.click('.board.ttt .cell >> nth=0');
    await until(async () => (await hubA.evaluate(() => window.ld.get('couple', 'game')))?.data.n === 2, 6000, 'game move');
    const g = (await hubA.evaluate(() => window.ld.get('couple', 'game'))).data;
    ok('a game move made on one computer is saved on the other', g.board[0] === 2 && g.turn === 1);

    // ---- the cat climbs onto a window and falls when it goes away ----
    // (the cat may have carried a parcel over: use whichever screen it is on now)
    await until(async () => ((await vis(ovA)) || (await vis(ovB))) && !(await ovA.evaluate(() => window.__ldEngine.sim.mode === 'leave')) && !(await ovB.evaluate(() => window.__ldEngine.sim.mode === 'leave')), 10000, 'cat settled');
    await wait(2500);
    const ovL = (await vis(ovA)) ? ovA : ovB;
    // let the partner's laser from the earlier check run out and the cat settle
    await until(async () => (await ovL.evaluate(() => !window.__ldEngine.laserTarget() && !['chase', 'jump', 'land'].includes(window.__ldEngine.sim.mode))), 8000, 'laser over');
    const stopInject = await ovL.evaluateHandle(() => {
      const e = window.__ldEngine;
      const ground = e.groundY;
      // Ignore the real window feed while the fake window is up: on a machine
      // whose windows are all maximized it keeps reporting "no ledges".
      const real = e.__realSetDesk;
      const put = () => real({ ledges: [{ id: 'e2e-win', x0: 300, x1: 1300, y: ground - 320, front: true }], idle: 0, t: Date.now() });
      put();
      const t = setInterval(put, 100);
      e.sim.goClimb(e.ledgeViews().find((l) => l.id === 'e2e-win'));
      return () => clearInterval(t);
    });
    await until(async () => (await ovL.evaluate(() => window.__ldEngine.sim.perch)) === 'e2e-win', 15000, 'perch').catch(async (err) => {
      console.log('  cat state:', JSON.stringify(await ovL.evaluate(() => ({ mode: window.__ldEngine.sim.mode, abs: window.__ldEngine.sim.abs, x: window.__ldEngine.sim.x }))));
      throw err;
    });
    const h = await ovL.evaluate(() => Math.round(window.__ldEngine.sim.abs));
    ok('the cat jumps up onto a window edge', h > 250, `${h}px up`);
    await ovL.evaluate((stop) => {
      stop();
      window.__ldEngine.__realSetDesk({ ledges: [], idle: 0, t: Date.now() });
    }, stopInject);
    await until(async () => (await ovL.evaluate(() => window.__ldEngine.sim.perch === null && window.__ldEngine.sim.abs < 1)), 6000, 'fall');
    ok('the cat falls back down when the window goes away', true);

    // ---- carry the cat onto a window and let go: it stays sitting up there ----
    {
      const stop2 = await ovL.evaluateHandle(() => {
        const e = window.__ldEngine;
        const put = () => e.__realSetDesk({ ledges: [{ id: 'e2e-anchor', x0: 300, x1: 1300, y: e.groundY - 320, front: true }], idle: 0, t: Date.now() });
        e.climb = false; // anchoring must work even with climbing turned off
        put();
        const t = setInterval(put, 100);
        return () => clearInterval(t);
      });
      await ovL.evaluate(async () => {
        const e = window.__ldEngine;
        e.sim.x = 700;
        await new Promise((r) => setTimeout(r, 400));
        const b = e.catBox;
        const x = b.x + b.w / 2;
        let y = b.y + b.h / 2;
        e.pointerDown(x, y, 0);
        for (let k = 0; k < 20; k++) {
          y -= 17;
          e.pointerMove(x, y);
          await new Promise((r) => setTimeout(r, 30));
        }
        await new Promise((r) => setTimeout(r, 250));
        e.pointerMove(x, y);
        await new Promise((r) => setTimeout(r, 200));
        e.pointerUp(x, y);
      });
      await wait(4000);
      const st = await ovL.evaluate(() => ({ anchored: window.__ldEngine.sim.anchored, perch: window.__ldEngine.sim.perch, abs: Math.round(window.__ldEngine.sim.abs) }));
      ok('a cat carried onto a window and let go stays sitting on it', st.anchored === 'e2e-anchor' && st.perch === 'e2e-anchor' && st.abs > 250, JSON.stringify(st));
      await ovL.evaluate((stop) => {
        stop();
        window.__ldEngine.climb = true;
        window.__ldEngine.__realSetDesk({ ledges: [], idle: 0, t: Date.now() });
      }, stop2);
      await until(async () => (await ovL.evaluate(() => window.__ldEngine.sim.perch === null && window.__ldEngine.sim.abs < 1)), 6000, 'anchor fall');
    }

    // ---- left alone while the partner is at their computer, it wanders over ----
    {
      const here = (await vis(ovA)) ? ovA : ovB;
      const there = here === ovA ? ovB : ovA;
      for (const ov of [ovA, ovB]) await ov.evaluate(() => { window.__ldEngine['trips'] = []; window.__ldEngine['refuseUntil'] = 0; });
      // the partner is active and says so; nobody has touched this PC for 10 minutes
      await there.evaluate(() => { const e = window.__ldEngine; e.__realSetDesk({ ledges: [], idle: 2, t: Date.now() }); e['lastAttnSend'] = 0; });
      await here.evaluate(() => window.__ldEngine.__realSetDesk({ ledges: [], idle: 600, t: Date.now() }));
      await until(async () => (await here.evaluate(() => window.__ldEngine['wanderWish']())) > 0, 20000, 'wander wish').catch(() => {});
      const wish = await here.evaluate(() => window.__ldEngine['wanderWish']());
      ok('the cat wants to wander off when you are away and your partner is around', wish > 0, `weight ${wish}`);
      await here.evaluate(() => window.__ldEngine.sim.wander());
      // (it may head straight back with a parcel, so catch the wander on its way in)
      let how = null;
      await until(async () => (how = await there.evaluate(() => window.__ldEngine['catHome']?.how)) === 'wander', 20000, 'wandered over').catch(() => {});
      let toast = false;
      try { await there.waitForSelector('.ov-toast:has-text("wandered over")', { timeout: 6000 }); toast = true; } catch {}
      ok('it wanders over to the partner and they are told', how === 'wander' && toast, `how=${how} toast=${toast}`);
      for (const ov of [ovA, ovB]) await ov.evaluate(() => window.__ldEngine.__realSetDesk({ ledges: [], idle: 0, t: Date.now() }));
    }

    // ---- dock folds into a small icon and opens again ----
    const dockA = await A.win('dock.html');
    await dockA.waitForSelector('.dock-collapse', { timeout: 8000 });
    await dockA.click('.dock-collapse');
    await dockA.waitForSelector('.dock-mini', { timeout: 5000 });
    await until(async () => (await dockA.evaluate(() => window.innerWidth)) < 120, 4000, 'mini window');
    ok('dock folds into a small icon', true, `${await dockA.evaluate(() => window.innerWidth)}px wide`);
    await dockA.click('.dock-mini');
    await dockA.waitForSelector('.dock-bar', { timeout: 5000 });
    await until(async () => (await dockA.evaluate(() => window.innerWidth)) > 600, 4000, 'full window');
    ok('dock opens again from the icon', true);

    // ---- the small panels next to the dock ----
    {
      await wait(600);
      await dockA.click('.dock-icon >> nth=0', { force: true });
      let pop = await dockA.waitForSelector('.dock-pop', { timeout: 4000 }).then(() => true).catch(() => false);
      const care = pop ? await dockA.$$eval('.pop-care button', (b) => b.length) : 0;
      await dockA.keyboard.press('Escape');
      const closed = await dockA.waitForSelector('.dock-pop', { state: 'detached', timeout: 3000 }).then(() => true).catch(() => false);
      await dockA.click('.dock-icon >> nth=1', { force: true });
      const letter = await dockA.waitForSelector('.dock-pop textarea', { timeout: 4000 }).then(() => true).catch(() => false);
      if (letter) {
        await dockA.fill('.dock-pop textarea', 'from the little panel');
        await dockA.click('.pop-go');
      }
      const sent = letter && (await until(async () => (await hubA.evaluate(async () => (await window.ld.list('notes')).some((n) => n.data.text === 'from the little panel'))), 5000, 'pop letter').then(() => true).catch(() => false));
      await dockA.keyboard.press('Escape');
      ok('the dock opens small panels: cat care, and a letter written right there', pop && care === 6 && closed && sent, JSON.stringify({ pop, care, closed, letter, sent }));
    }

    // ---- vertical dock ----
    await hubA.evaluate(() => window.ld.setPrefs({ dock: { edge: 'right' } }));
    await dockA.waitForSelector('.dock-root.vertical', { timeout: 5000 });
    await until(async () => (await dockA.evaluate(() => window.innerHeight)) > 500, 4000, 'tall dock');
    const vdims = await dockA.evaluate(() => [innerWidth, innerHeight]);
    await hubA.evaluate(() => window.ld.setPrefs({ dock: { edge: 'bottom' } }));
    await until(async () => (await dockA.evaluate(() => window.innerWidth)) > 600, 4000, 'wide dock');
    ok('the dock switches to a vertical bar and back', true, `${vdims[0]}x${vdims[1]}`);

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
