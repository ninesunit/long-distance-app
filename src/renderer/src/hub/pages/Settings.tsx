import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, useIdentity, usePrefs, useRecord, useStatus, refreshIdentity } from '../../lib/api';
import { play, type SfxId } from '../../lib/sfx';
import { Icon, Modal, PageHeader, Segmented, Slider, Spinner, Toggle, rise, stagger } from '../../ui/kit';
import { ago } from '../../lib/time';
import type { HubPage, ImportProgress, Person } from '@shared/types';

export default function Settings({ arg }: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const st = useStatus();
  const [prefs, setPrefs] = usePrefs();
  const [name, setName] = useState(id?.name ?? '');
  const [invite, setInvite] = useState<string | null>(null);
  const [inviteErr, setInviteErr] = useState('');
  const [unpair, setUnpair] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [version, setVersion] = useState('');
  const [upd, setUpd] = useState<{ state: string; version?: string; percent?: number; message?: string }>({ state: 'idle' });
  const importRef = useRef<HTMLDivElement>(null);
  const pairRef = useRef<HTMLDivElement>(null);

  useEffect(() => setName(id?.name ?? ''), [id?.name]);
  useEffect(() => {
    ld.version().then(setVersion);
    navigator.mediaDevices?.enumerateDevices().then(setDevices).catch(() => {});
    ld.updateState().then((s: any) => s && setUpd(s));
    const off = ld.onUpdateState((s: any) => setUpd(s));
    if (arg === 'import') setTimeout(() => importRef.current?.scrollIntoView({ behavior: 'smooth' }), 300);
    if (arg === 'pair') setTimeout(() => pairRef.current?.scrollIntoView({ behavior: 'smooth' }), 300);
    return off;
  }, []);

  const connected = st?.link === 'connected';
  const mics = devices.filter((d) => d.kind === 'audioinput');
  const speakers = devices.filter((d) => d.kind === 'audiooutput');
  const cams = devices.filter((d) => d.kind === 'videoinput');

  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="settings">
      <PageHeader icon="settings" title="Settings" sub={`Long Distance ${version}`} />

      <motion.section className="card set-section" variants={rise}>
        <h3>You</h3>
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            await ld.setName(name);
            await refreshIdentity();
            play('success');
          }}
        >
          <input className="input grow" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
          <button className="btn" disabled={!name.trim() || name === id?.name}>
            Save name
          </button>
        </form>
      </motion.section>

      <div ref={pairRef} />
      <motion.section className="card set-section" variants={rise}>
        {!id?.partnerId && !st?.paired && (
          <div className="pair-hint">
            <Icon name="heart" size={22} />
            <div className="grow">
              <b>Using Long Distance on your own</b>
              <div className="muted small">Your cat lives on your desktop either way. Pair with your person any time to share it, plus letters, music, games and the walkie-talkie. One of you creates an invite code (needs a free Tailscale key, or use Same Wi-Fi), the other joins with it.</div>
            </div>
          </div>
        )}
        <div className="row">
          <h3>Connection</h3>
          <div className="spacer" />
          <span className={`chip ${connected ? 'mint' : ''}`}>
            <span className={`dot ${connected ? 'on' : st?.link === 'connecting' ? 'wait' : ''}`} />
            {!id?.partnerId && !st?.paired ? 'Not paired' : connected ? `Connected to ${id?.partnerName}` : st?.link === 'connecting' ? 'Looking for your partner' : 'Offline'}
          </span>
        </div>
        <div className="kv">
          <span>Method</span>
          <b>{st?.mode === 'direct' ? 'Same Wi-Fi (direct)' : 'Tailscale (private network)'}</b>
          {st?.mode !== 'direct' && (
            <>
              <span>Network</span>
              <b>
                {st?.tailnet.state ?? 'off'}
                {st?.tailnet.ip ? ` · ${st.tailnet.ip}` : ''}
              </b>
              {id?.partnerId && (
                <>
                  <span>Partner's computer</span>
                  <b>{st?.tailnet.partnerOnline === undefined ? 'unknown' : st.tailnet.partnerOnline ? (st.tailnet.partnerDirect ? 'online, direct connection' : 'online, relayed') : 'offline'}</b>
                </>
              )}
            </>
          )}
          {connected && (
            <>
              <span>Latency</span>
              <b>{st?.rtt ?? 0} ms</b>
            </>
          )}
          {!connected && st?.lastSeen && (
            <>
              <span>Last connected</span>
              <b>{ago(st.lastSeen)}</b>
            </>
          )}
          {(st?.pendingBlobs ?? 0) > 0 && (
            <>
              <span>Syncing files</span>
              <b>{st?.pendingBlobs} left</b>
            </>
          )}
        </div>
        {st?.tailnet.error && <div className="err">{st.tailnet.error}</div>}
        <div className="row wrap">
          <button
            className="btn sm"
            onClick={() => {
              ld.reconnect();
              play('pop');
            }}
          >
            Reconnect now
          </button>
          {(id?.isHost || !id?.partnerId) && st?.paired !== false && (
            <button
              className="btn sm"
              onClick={async () => {
                setInviteErr('');
                setInvite('');
                const r = await ld.createInvite();
                if (r.code) setInvite(r.code);
                else {
                  setInvite(null);
                  setInviteErr(r.error ?? 'Could not create an invite');
                }
              }}
            >
              New invite code
            </button>
          )}
          {!id?.partnerId && (
            <button className="btn sm" onClick={() => setJoinOpen(true)}>
              Join with a code
            </button>
          )}
          {(id?.isHost || !st?.paired) && (
            <button className="btn sm ghost" onClick={() => setKeyOpen(true)}>
              Tailscale key
            </button>
          )}
          <div className="spacer" />
          {st?.paired && (
            <button className="btn sm ghost danger-text" onClick={() => setUnpair(true)}>
              Unpair
            </button>
          )}
        </div>
        {inviteErr && <div className="err">{inviteErr}</div>}
      </motion.section>

      <motion.section className="card set-section" variants={rise}>
        <h3>Sound</h3>
        {(
          [
            ['volume', 'Master volume', 'notify'],
            ['sfx', 'Effects', 'sparkle'],
            ['music', 'Music', null],
            ['ambience', 'Ambience', null],
          ] as const
        ).map(([k, label, test]) => (
          <div key={k} className="set-row">
            <span>{label}</span>
            <Slider value={prefs[k]} onChange={(v) => setPrefs({ [k]: v })} onCommit={() => test && play(test as SfxId)} />
            <b className="set-val">{Math.round(prefs[k] * 100)}</b>
          </div>
        ))}
      </motion.section>

      {id && <WhereYouAre me={id.deviceId} partnerName={id.partnerName} />}

      <motion.section className="card set-section" variants={rise}>
        <h3>Cat and desktop</h3>
        <div className="set-row">
          <span>Cat size</span>
          <Slider value={prefs.catSize} min={0.6} max={1.8} step={0.05} onChange={(v) => setPrefs({ catSize: v })} />
          <b className="set-val">{Math.round(prefs.catSize * 100)}%</b>
        </div>
        <div className="set-row">
          <span>Climb on app windows</span>
          <Toggle on={prefs.climbWindows} onChange={(v) => setPrefs({ climbWindows: v })} />
        </div>
        <div className="set-row" title="Quiet during fullscreen games, films and calls. A parcel for new downloads, sleepy on low battery.">
          <span>Fit in around the computer</span>
          <Toggle on={prefs.deskLife !== false} onChange={(v) => setPrefs({ deskLife: v })} />
        </div>
        <div className="set-row" title="Only 'gaming', 'watching' or 'in a call'. Never which app, site or file.">
          <span>Let {id?.partnerName || 'your partner'} see if I am gaming, watching or in a call</span>
          <Toggle on={!!prefs.shareActivity} onChange={(v) => setPrefs({ shareActivity: v })} />
        </div>
        <div className="set-row">
          <span>Dock layout</span>
          <Segmented
            value={prefs.dock?.edge === 'right' ? 'right' : 'bottom'}
            options={[
              { id: 'bottom', label: 'Horizontal' },
              { id: 'right', label: 'Vertical' },
            ]}
            onChange={(v) => setPrefs({ dock: { edge: v } as any })}
          />
        </div>
        <div className="set-row">
          <span>Dock size</span>
          <Slider value={prefs.dockScale ?? 1} min={0.7} max={1.5} step={0.05} onChange={(v) => setPrefs({ dockScale: v })} />
          <b className="set-val">{Math.round((prefs.dockScale ?? 1) * 100)}%</b>
        </div>
        <DisplayPicker current={prefs.displayId ?? null} onPick={(d) => setPrefs({ displayId: d })} />
        {id?.partnerId && (
          <div className="set-row">
            <span>Clock and distance sign on the desktop</span>
            <Toggle on={prefs.clockBadge !== false} onChange={(v) => setPrefs({ clockBadge: v })} />
          </div>
        )}
        <div className="set-row">
          <span>Show the dock</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn sm" onClick={() => ld.findDock()} title="Brings the dock back onto this screen, for when it went missing after unplugging a monitor">
              Find it
            </button>
            <button className="btn sm" onClick={() => ld.toggleDock()}>
              Show or hide
            </button>
          </div>
        </div>
        <div className="set-row">
          <span>Start with Windows</span>
          <Toggle on={prefs.launchAtLogin} onChange={(v) => setPrefs({ launchAtLogin: v })} />
        </div>
      </motion.section>

      <motion.section className="card set-section" variants={rise}>
        <h3>Microphone, speakers and camera</h3>
        <DeviceSelect label="Microphone (walkie-talkie)" list={mics} value={prefs.micId} onChange={(v) => setPrefs({ micId: v })} />
        <DeviceSelect label="Speakers" list={speakers} value={prefs.speakerId} onChange={(v) => setPrefs({ speakerId: v })} />
        <DeviceSelect label="Camera (photobooth)" list={cams} value={prefs.camId} onChange={(v) => setPrefs({ camId: v })} />
      </motion.section>

      <motion.section className="card set-section" variants={rise}>
        <h3>Shortcuts</h3>
        <HotkeyRow label="Laser pointer" value={prefs.laserHotkey} onChange={(v) => setPrefs({ laserHotkey: v })} />
        <HotkeyRow label="Walkie-talkie (toggle)" value={prefs.walkieHotkey} onChange={(v) => setPrefs({ walkieHotkey: v })} />
        <div className="faint small">Or hold the walkie button in the dock to talk.</div>
      </motion.section>

      <div ref={importRef}>
        <ImportCard />
      </div>

      <motion.section className="card set-section" variants={rise}>
        <h3>Updates</h3>
        <div className="row">
          <span className="grow muted small">
            {upd.state === 'downloading'
              ? `Downloading version ${upd.version ?? ''}... ${upd.percent ?? 0}%`
              : upd.state === 'ready'
                ? `Version ${upd.version} is ready. It installs by itself the next time you step away, or restart now.`
                : upd.state === 'checking'
                  ? 'Checking for updates...'
                  : upd.state === 'none'
                    ? `You have the latest version (${version}).`
                    : upd.state === 'error'
                      ? `Could not check right now. ${upd.message ? '(' + upd.message.slice(0, 80) + ')' : ''}`
                      : `Installed version ${version}.`}
          </span>
          {upd.state === 'ready' && (
            <button className="btn sm primary" onClick={() => ld.installUpdate()}>
              Restart and update
            </button>
          )}
          {!['downloading', 'ready', 'checking'].includes(upd.state) && (
            <button className="btn sm" onClick={() => ld.checkUpdate().then((r: any) => r.state === 'dev' && setUpd({ state: 'none' }))}>
              Check now
            </button>
          )}
        </div>
        <div className="set-row">
          <span>Install updates automatically</span>
          <Toggle on={prefs.autoUpdate} onChange={(v) => setPrefs({ autoUpdate: v })} />
        </div>
        <div className="faint small">Updates keep your pairing, cat, letters and photos. Nothing needs setting up again.</div>
        <div className="row">
          <div className="spacer" />
          <button className="btn sm ghost danger-text" onClick={() => ld.quit()}>
            Quit Long Distance
          </button>
        </div>
      </motion.section>

      <Modal open={invite !== null} onClose={() => setInvite(null)}>
        <h2>Invite code</h2>
        <p className="muted">Send this to your partner. They paste it into "I have a code".</p>
        <div className="invite-box">{invite ? <code>{invite}</code> : <Spinner />}</div>
        <div className="row">
          <div className="spacer" />
          <button
            className="btn primary"
            disabled={!invite}
            onClick={() => {
              ld.copy(invite!);
              play('success');
            }}
          >
            Copy code
          </button>
        </div>
      </Modal>

      <Modal open={unpair} onClose={() => setUnpair(false)} width={420}>
        <h2>Unpair?</h2>
        <p className="muted">This disconnects your two computers. Your shared memories stay on this computer, and you can pair again later with a new code.</p>
        <div className="row">
          <div className="spacer" />
          <button className="btn ghost" onClick={() => setUnpair(false)}>
            Cancel
          </button>
          <button
            className="btn danger"
            onClick={async () => {
              await ld.unpair();
              await refreshIdentity();
              setUnpair(false);
            }}
          >
            Unpair
          </button>
        </div>
      </Modal>

      <KeyModal open={keyOpen} onClose={() => setKeyOpen(false)} />
      <JoinModal open={joinOpen} onClose={() => setJoinOpen(false)} />
    </motion.div>
  );
}

function DeviceSelect({ label, list, value, onChange }: { label: string; list: MediaDeviceInfo[]; value?: string; onChange: (v: string | undefined) => void }) {
  return (
    <div className="set-row">
      <span>{label}</span>
      <select className="input sm grow" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">System default</option>
        {list.map((d) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || d.deviceId.slice(0, 10)}
          </option>
        ))}
      </select>
    </div>
  );
}

function HotkeyRow({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [rec, setRec] = useState(false);
  useEffect(() => {
    if (!rec) return;
    const k = (e: KeyboardEvent) => {
      e.preventDefault();
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      const parts = [];
      if (e.ctrlKey) parts.push('CommandOrControl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      if (parts.length === 0) return;
      parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
      onChange(parts.join('+'));
      setRec(false);
      play('success');
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [rec]);
  return (
    <div className="set-row">
      <span>{label}</span>
      <kbd className={rec ? 'recording' : ''}>{rec ? 'Press keys...' : value.replace('CommandOrControl', 'Ctrl')}</kbd>
      <button className="btn sm ghost" onClick={() => setRec((r) => !r)}>
        {rec ? 'Cancel' : 'Change'}
      </button>
    </div>
  );
}

function KeyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  return (
    <Modal open={open} onClose={onClose}>
      <h2>Tailscale key</h2>
      <p className="muted">Paste an OAuth client secret (tskey-client-...) or a reusable auth key (tskey-auth-...).</p>
      <form
        className="col"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await ld.setHostKey(key);
          if (!r.ok) return setErr(r.error ?? 'That key did not work');
          play('success');
          onClose();
        }}
      >
        <input className="input mono" value={key} onChange={(e) => setKey(e.target.value)} placeholder="tskey-..." />
        {err && <div className="err">{err}</div>}
        <div className="row">
          <button type="button" className="btn ghost sm" onClick={() => ld.openLink('https://login.tailscale.com/admin/settings/trust-credentials')}>
            Open Tailscale
          </button>
          <div className="spacer" />
          <button className="btn primary" disabled={!key.trim()}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function JoinModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  return (
    <Modal open={open} onClose={onClose}>
      <h2>Join with a code</h2>
      <form
        className="col"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await ld.acceptInvite(code);
          if (!r.ok) return setErr(r.error ?? 'That code did not work');
          await refreshIdentity();
          play('success');
          onClose();
        }}
      >
        <textarea className="input mono" rows={4} value={code} onChange={(e) => setCode(e.target.value)} placeholder="LD1-..." />
        {err && <div className="err">{err}</div>}
        <div className="row">
          <div className="spacer" />
          <button className="btn primary" disabled={!code.trim()}>
            Connect
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ImportCard() {
  const [def, setDef] = useState<{ url: string; key: string; done: string | null } | null>(null);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [prog, setProg] = useState<ImportProgress | null>(null);
  const [result, setResult] = useState<{ ok: boolean; error?: string; counts?: Record<string, number> } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ld.importDefaults().then((d: any) => {
      setDef(d);
      setUrl(d.url);
      setKey(d.key);
    });
    return ld.onImportProgress((p: ImportProgress) => setProg(p));
  }, []);
  const needsProject = !def?.url || !def?.key;
  return (
    <motion.section className="card set-section import" variants={rise}>
      <div className="row">
        <Icon name="memories" size={26} />
        <h3>Import from the old version</h3>
        {def?.done && <span className="chip mint">imported</span>}
      </div>
      <p className="muted small">Copies your cat, letters, photos, desktop stickers and songs from the old Supabase version. Only one of you needs to do this; it syncs to the other computer. Running it again will not create duplicates.</p>
      <form
        className="col"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setResult(null);
          const r = await ld.runImport({ url, key, email, password: pw });
          setBusy(false);
          setResult(r);
          play(r.ok ? 'success' : 'error');
        }}
      >
        {needsProject && (
          <div className="row">
            <input className="input grow" placeholder="Old project URL (https://xxxx.supabase.co)" value={url} onChange={(e) => setUrl(e.target.value)} />
            <input className="input grow mono" placeholder="Old anon key" value={key} onChange={(e) => setKey(e.target.value)} />
          </div>
        )}
        <div className="row">
          <input className="input grow" type="email" placeholder="Old account email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className="input grow" type="password" placeholder="Old password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <button className="btn primary" disabled={busy || !email || !pw || !url || !key}>
            {busy ? <Spinner /> : 'Import'}
          </button>
        </div>
      </form>
      <AnimatePresence>
        {busy && prog && (
          <motion.div className="import-prog" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <div className="small">{prog.stage}</div>
            <div className="ms-track">
              <motion.i animate={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 10}%` }} />
            </div>
          </motion.div>
        )}
        {result && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={result.ok ? 'ok-text' : 'err'}>
            {result.ok ? `Imported ${result.counts?.letters ?? 0} letters, ${result.counts?.photos ?? 0} photos, ${result.counts?.songs ?? 0} songs and ${result.counts?.stickers ?? 0} desktop items.` : result.error}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}

/** Your city: for the clock sign's distance and for weather the cat reacts to. */
function WhereYouAre({ me, partnerName }: { me: string; partnerName: string | null }) {
  const rec = useRecord<Person>('people', me);
  const p = rec?.data;
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ name: string; lat: number; lon: number; tz: string }[] | null>(null);
  const [err, setErr] = useState('');
  const search = async () => {
    if (!q.trim()) return;
    setBusy(true);
    setErr('');
    const r = await ld.geoSearch(q.trim());
    setBusy(false);
    if (!r) return setErr('Could not look that up. Are you online?');
    if (!r.length) return setErr('No place found with that name.');
    setResults(r);
  };
  const choose = (r: { name: string; lat: number; lon: number }) => {
    // two decimals is about a kilometre: plenty for a distance and the weather
    ld.patch('people', me, { city: r.name, lat: Math.round(r.lat * 100) / 100, lon: Math.round(r.lon * 100) / 100, wx: null });
    setResults(null);
    setQ('');
    play('success');
  };
  return (
    <motion.section className="card set-section" variants={rise}>
      <h3>Where you are</h3>
      <div className="muted small">
        Your city {partnerName ? `shows ${partnerName} how far apart you are, and ` : ''}lets the cat react to your weather (it shivers in the cold and flops flat when it is hot). Only the
        rounded location of the city is saved. Lookups use the free Open-Meteo service.
      </div>
      {p?.city && (
        <div className="set-row">
          <span>
            <b>{p.city}</b>
          </span>
          <button
            className="btn sm ghost"
            onClick={() => {
              ld.patch('people', me, { city: null, lat: null, lon: null, wx: null });
              play('toggleOff');
            }}
          >
            Remove
          </button>
        </div>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <input className="input grow" placeholder={p?.city ? 'Change city' : 'Your city, for example Manila'} value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" disabled={!q.trim() || busy}>
          {busy ? 'Looking...' : 'Find'}
        </button>
      </form>
      {err && <div className="small" style={{ color: 'var(--rose-d)' }}>{err}</div>}
      {results && (
        <div className="city-results">
          {results.map((r) => (
            <button key={`${r.lat},${r.lon}`} className="btn sm ghost" onClick={() => choose(r)}>
              {r.name}
            </button>
          ))}
        </div>
      )}
    </motion.section>
  );
}

interface DisplayInfo {
  id: number;
  label: string;
  width: number;
  height: number;
  primary: boolean;
  current: boolean;
  x: number;
}

/** With more than one monitor: which one the cat and the dock live on. */
function DisplayPicker({ current, onPick }: { current: number | null; onPick: (id: number | null) => void }) {
  const [list, setList] = useState<DisplayInfo[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => ld.displays?.().then((l: DisplayInfo[]) => live && setList(l ?? []));
    load();
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [current]);
  if (list.length < 2) return null;
  // left to right, as they sit on the desk
  const sorted = list.slice().sort((a, b) => a.x - b.x);
  const sel = sorted.find((d) => d.current) ?? sorted.find((d) => d.primary);
  return (
    <div className="set-row">
      <span>Monitor for the cat and dock</span>
      <Segmented
        value={String(sel?.id ?? '')}
        options={sorted.map((d, i) => ({ id: String(d.id), label: `${i + 1}${d.primary ? ' (main)' : ''}`, title: `${d.label}, ${d.width} x ${d.height}` }))}
        onChange={(v) => {
          const d = sorted.find((q) => String(q.id) === v);
          if (!d) return;
          play('toggleOn');
          onPick(d.primary ? null : d.id);
        }}
      />
    </div>
  );
}
