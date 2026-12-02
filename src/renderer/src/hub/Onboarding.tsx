import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, useStatus, useIdentity, refreshIdentity } from '../lib/api';
import { play } from '../lib/sfx';
import { CatPreview, Icon, Spinner } from '../ui/kit';
import Confetti from '../ui/Confetti';

type Step = 'welcome' | 'name' | 'path' | 'host' | 'invite' | 'join' | 'joining' | 'done';

const TS = {
  start: 'https://login.tailscale.com/start',
  acl: 'https://login.tailscale.com/admin/acls/file',
  oauth: 'https://login.tailscale.com/admin/settings/trust-credentials',
  keys: 'https://login.tailscale.com/admin/settings/keys',
};

export default function Onboarding({ onDone }: { onDone: () => void }) {
  const id = useIdentity();
  const [step, setStep] = useState<Step>('welcome');
  const [name, setName] = useState(id?.name ?? '');
  const status = useStatus();

  useEffect(() => {
    if (id?.name && !name) setName(id.name);
  }, [id?.name]);

  // Jump to the celebration as soon as the partner connects.
  useEffect(() => {
    if ((step === 'invite' || step === 'joining') && status?.link === 'connected') {
      play('success');
      setStep('done');
    }
  }, [status?.link, step]);

  const next = (s: Step) => {
    play('page');
    setStep(s);
  };

  return (
    <div className="onb">
      <div className="onb-bg">
        {Array.from({ length: 14 }).map((_, i) => (
          <motion.span
            key={i}
            className="onb-float"
            style={{ left: `${(i * 73) % 100}%`, top: `${(i * 37) % 100}%` }}
            animate={{ y: [0, -14, 0], rotate: [0, i % 2 ? 8 : -8, 0] }}
            transition={{ repeat: Infinity, duration: 4 + (i % 5), ease: 'easeInOut', delay: i * 0.2 }}
          >
            <Icon name={['heart', 'star', 'paw', 'letter', 'music'][i % 5]} size={18 + (i % 3) * 6} />
          </motion.span>
        ))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          className="onb-card card"
          initial={{ opacity: 0, y: 24, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -16, scale: 0.98, transition: { duration: 0.15 } }}
          transition={{ type: 'spring', stiffness: 340, damping: 28 }}
        >
          {step === 'welcome' && (
            <div className="onb-center">
              <CatPreview accessory="bow" scale={4.5} className="onb-cat" />
              <h1 className="onb-title">Long Distance</h1>
              <p className="muted onb-lead">A pixel cat that lives on your desktop, climbs your windows and keeps you company. Pair with your person to share it across both of your computers, with letters, music, photos and little moments.</p>
              <button className="btn primary lg" onClick={() => next('name')}>
                Let's set it up
              </button>
            </div>
          )}

          {step === 'name' && (
            <form
              className="col onb-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!name.trim()) return;
                await ld.setName(name.trim());
                await refreshIdentity();
                next(id?.partnerId ? 'done' : 'path');
              }}
            >
              <h2>What should we call you?</h2>
              <p className="muted">Your cat will know you by this, and so will your partner if you pair up.</p>
              <input className="input big" autoFocus value={name} maxLength={32} placeholder="Your name" onChange={(e) => setName(e.target.value)} />
              <div className="row">
                <button type="button" className="btn ghost" onClick={() => next('welcome')}>
                  Back
                </button>
                <div className="spacer" />
                <button className="btn primary" disabled={!name.trim()}>
                  Continue
                </button>
              </div>
            </form>
          )}

          {step === 'path' && (
            <div className="col onb-form">
              <h2>How would you like to start?</h2>
              <p className="muted">Pairing connects two computers: one of you sets it up once, the other pastes a code. Or just enjoy the cat on your own, and pair later.</p>
              <div className="onb-choices">
                <motion.button className="onb-choice" whileHover={{ y: -4 }} whileTap={{ scale: 0.98 }} onClick={() => next('host')}>
                  <Icon name="star" size={34} />
                  <b>I'll set it up</b>
                  <span>About 3 minutes, one time only. You'll get a code to send.</span>
                </motion.button>
                <motion.button className="onb-choice" whileHover={{ y: -4 }} whileTap={{ scale: 0.98 }} onClick={() => next('join')}>
                  <Icon name="letter" size={34} />
                  <b>I have a code</b>
                  <span>Your partner already set it up and sent you an invite code.</span>
                </motion.button>
                <motion.button className="onb-choice" whileHover={{ y: -4 }} whileTap={{ scale: 0.98 }} onClick={onDone}>
                  <Icon name="cat" size={34} />
                  <b>Just me for now</b>
                  <span>A desktop cat all to yourself. You can pair with someone any time in Settings.</span>
                </motion.button>
              </div>
              <div className="row">
                <button className="btn ghost" onClick={() => next('name')}>
                  Back
                </button>
                <div className="spacer" />
              </div>
            </div>
          )}

          {step === 'host' && <HostSetup onBack={() => next('path')} onReady={() => next('invite')} />}
          {step === 'invite' && <InviteStep onBack={() => next('host')} />}
          {step === 'join' && <JoinStep onBack={() => next('path')} onJoined={() => next('joining')} />}

          {step === 'joining' && (
            <div className="onb-center">
              <motion.div animate={{ rotate: [0, -6, 6, 0] }} transition={{ repeat: Infinity, duration: 1.4 }}>
                <Icon name="heart" size={60} />
              </motion.div>
              <h2>Connecting to {id?.partnerName ?? 'your partner'}</h2>
              <ConnSteps />
              <p className="muted small">Their computer needs Long Distance open. This usually takes under a minute.</p>
              <button className="btn ghost sm" onClick={onDone}>
                Continue in the background
              </button>
            </div>
          )}

          {step === 'done' && (
            <div className="onb-center">
              <Confetti />
              <CatPreview accessory="flowercrown" pose="sit_happy" scale={4.5} className="onb-cat" />
              <h1 className="onb-title">You're together</h1>
              <p className="muted onb-lead">
                {id?.partnerName ? `You and ${id.partnerName} now share one cat, one desk and a direct line.` : 'All set.'} Everything syncs straight between your two computers.
              </p>
              <button className="btn primary lg" onClick={onDone}>
                Open our little world
              </button>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function ConnSteps() {
  const st = useStatus();
  const ts = st?.tailnet.state;
  const steps = [
    { label: 'Joining your private network', done: ts === 'running' || st?.mode === 'direct', active: ts === 'starting' },
    { label: 'Finding your partner', done: st?.link === 'connected', active: st?.link === 'connecting' },
    { label: 'Saying hello', done: st?.link === 'connected', active: false },
  ];
  return (
    <div className="conn-steps">
      {steps.map((s, i) => (
        <motion.div key={i} className={`conn-step ${s.done ? 'done' : ''}`} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.1 }}>
          <span className="conn-step-mark">{s.done ? <Check /> : s.active ? <Spinner size={14} /> : <i />}</span>
          {s.label}
        </motion.div>
      ))}
      {st?.tailnet.error && <div className="err">{st.tailnet.error}</div>}
    </div>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12">
      <path d="M2 6.5l2.5 2.5L10 3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function HostSetup({ onBack, onReady }: { onBack: () => void; onReady: () => void }) {
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [acl, setAcl] = useState('');
  const [simple, setSimple] = useState(false);
  const st = useStatus();

  useEffect(() => {
    ld.aclSnippet().then(setAcl);
    ld.hasHostKey().then((has: boolean) => has && st?.tailnet.state === 'running' && onReady());
  }, []);

  useEffect(() => {
    if (busy && st?.tailnet.state === 'running') {
      setBusy(false);
      play('success');
      onReady();
    }
    if (busy && st?.tailnet.error) {
      setErr(st.tailnet.error);
    }
  }, [st?.tailnet.state, st?.tailnet.error, busy]);

  return (
    <div className="col onb-form wide">
      <h2>Set up your private connection</h2>
      <p className="muted">
        Long Distance uses Tailscale (free) to connect your two computers directly through any router. Nothing gets installed and your partner won't need an account. You only do this once.
      </p>
      <ol className="steps">
        <li>
          <span className="step-num">1</span>
          <div className="grow">
            <b>Create a free Tailscale account</b>
            <div className="muted small">Sign in with Google, Microsoft or GitHub.</div>
          </div>
          <button className="btn sm" onClick={() => ld.openLink(TS.start)}>
            Open Tailscale
          </button>
        </li>
        {!simple && (
          <li>
            <span className="step-num">2</span>
            <div className="grow">
              <b>Allow Long Distance devices</b>
              <div className="muted small">In Access controls, paste this inside the policy (right after the first {'{'}), then Save.</div>
              <pre className="snippet">{acl}</pre>
            </div>
            <div className="col">
              <button
                className="btn sm"
                onClick={() => {
                  ld.copy(acl);
                  setCopied(true);
                  play('pop');
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button className="btn sm ghost" onClick={() => ld.openLink(TS.acl)}>
                Open
              </button>
            </div>
          </li>
        )}
        <li>
          <span className="step-num">{simple ? 2 : 3}</span>
          <div className="grow">
            {simple ? (
              <>
                <b>Generate an auth key</b>
                <div className="muted small">Turn on Reusable, then Generate. Copy the key that starts with tskey-auth.</div>
              </>
            ) : (
              <>
                <b>Create a key for Long Distance</b>
                <div className="muted small">
                  Generate an OAuth client with <b>Auth Keys: Write</b> and the tag <b>tag:longdistance</b>. Copy the secret that starts with tskey-client.
                </div>
              </>
            )}
          </div>
          <button className="btn sm" onClick={() => ld.openLink(simple ? TS.keys : TS.oauth)}>
            Open
          </button>
        </li>
      </ol>
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr('');
          const r = await ld.setHostKey(key);
          if (!r.ok) {
            setErr(r.error ?? 'That key did not work.');
            play('error');
            return;
          }
          setBusy(true);
        }}
      >
        <input className="input grow mono" placeholder="Paste your tskey-client-... or tskey-auth-... here" value={key} onChange={(e) => setKey(e.target.value)} />
        <button className="btn primary" disabled={!key.trim() || busy}>
          {busy ? <Spinner /> : 'Connect'}
        </button>
      </form>
      <AnimatePresence>
        {busy && (
          <motion.div className="hint" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <Spinner size={14} /> Joining your Tailscale network...
          </motion.div>
        )}
        {err && (
          <motion.div className="err" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: [0, -6, 6, -4, 0] }}>
            {err}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="row">
        <button className="btn ghost" onClick={onBack}>
          Back
        </button>
        <div className="spacer" />
        <button className="btn ghost sm" onClick={() => setSimple((s) => !s)}>
          {simple ? 'Use the recommended way' : 'Use a simple auth key instead'}
        </button>
        <button
          className="btn ghost sm"
          onClick={async () => {
            await ld.setMode('direct');
            onReady();
          }}
        >
          Same Wi-Fi only
        </button>
      </div>
    </div>
  );
}

function InviteStep({ onBack }: { onBack: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const id = useIdentity();

  const make = async () => {
    setErr('');
    setCode('');
    const r = await ld.createInvite();
    if (r.code) {
      setCode(r.code);
      play('sparkle');
    } else setErr(r.error ?? 'Could not create an invite.');
  };
  useEffect(() => {
    make();
  }, []);

  return (
    <div className="col onb-form">
      <h2>Send this code to your partner</h2>
      <p className="muted">They install Long Distance, choose "I have a code" and paste it. Any messenger works. The code is single-use and only works for your two computers.</p>
      <div className="invite-box">
        {code ? (
          <motion.code initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {code}
          </motion.code>
        ) : err ? (
          <div className="err">{err}</div>
        ) : (
          <div className="row muted">
            <Spinner /> Creating your invite...
          </div>
        )}
      </div>
      <div className="row">
        <button className="btn ghost" onClick={onBack}>
          Back
        </button>
        <div className="spacer" />
        {err && (
          <button className="btn" onClick={make}>
            Try again
          </button>
        )}
        <button
          className="btn primary"
          disabled={!code}
          onClick={() => {
            ld.copy(code);
            setCopied(true);
            play('success');
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? 'Copied to clipboard' : 'Copy code'}
        </button>
      </div>
      {code && (
        <motion.div className="waiting" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 }}>
          <span className="waiting-dots">
            <i />
            <i />
            <i />
          </span>
          Waiting for {id?.partnerName ?? 'your partner'} to join. You can close this, it connects on its own.
        </motion.div>
      )}
    </div>
  );
}

function JoinStep({ onBack, onJoined }: { onBack: () => void; onJoined: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="col onb-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr('');
        const r = await ld.acceptInvite(code);
        setBusy(false);
        if (!r.ok) {
          setErr(r.error ?? 'That code did not work.');
          play('error');
          return;
        }
        await refreshIdentity();
        play('success');
        onJoined();
      }}
    >
      <h2>Paste your invite code</h2>
      <p className="muted">It starts with LD1-. That's all you need, no accounts.</p>
      <div className="row">
        <textarea className="input grow mono" rows={4} autoFocus placeholder="LD1-..." value={code} onChange={(e) => setCode(e.target.value)} />
      </div>
      <div className="row">
        <button
          type="button"
          className="btn sm"
          onClick={async () => {
            const t = await ld.paste();
            if (t) setCode(t.trim());
          }}
        >
          Paste from clipboard
        </button>
      </div>
      <AnimatePresence>
        {err && (
          <motion.div className="err" initial={{ opacity: 0 }} animate={{ opacity: 1, x: [0, -6, 6, -4, 0] }} exit={{ opacity: 0 }}>
            {err}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="row">
        <button type="button" className="btn ghost" onClick={onBack}>
          Back
        </button>
        <div className="spacer" />
        <button className="btn primary" disabled={!code.trim().startsWith('LD1-') || busy}>
          {busy ? <Spinner /> : 'Connect'}
        </button>
      </div>
    </form>
  );
}
