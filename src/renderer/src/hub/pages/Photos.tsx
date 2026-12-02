import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, bus, uid, sendLive, useCollection, useIdentity, useLive, useStatus, usePrefs, blobUrl, whose } from '../../lib/api';
import { play } from '../../lib/sfx';
import { Empty, Icon, PageHeader, Segmented } from '../../ui/kit';
import { ago } from '../../lib/time';
import type { HubPage, Photo, Rec } from '@shared/types';

const FILTERS = [
  { id: 'none', label: 'Natural', css: 'none' },
  { id: 'warm', label: 'Warm', css: 'sepia(0.25) saturate(1.25) hue-rotate(-8deg) brightness(1.04)' },
  { id: 'vintage', label: 'Vintage', css: 'sepia(0.55) contrast(1.1) brightness(1.05) saturate(0.9)' },
  { id: 'dreamy', label: 'Dreamy', css: 'saturate(1.3) brightness(1.1) contrast(0.92) hue-rotate(-14deg)' },
  { id: 'mono', label: 'Black and white', css: 'grayscale(1) contrast(1.15)' },
  { id: 'night', label: 'Midnight', css: 'saturate(0.8) hue-rotate(195deg) brightness(0.95) contrast(1.1)' },
];

const FRAMES = [
  { id: 'polaroid', label: 'Polaroid' },
  { id: 'hearts', label: 'Hearts' },
  { id: 'film', label: 'Film' },
  { id: 'none', label: 'Plain' },
];

export default function Photos(_: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const me = id?.deviceId ?? '';
  const status = useStatus();
  const [prefs] = usePrefs();
  const connected = status?.link === 'connected';
  const { recs } = useCollection<Photo>('photos');
  const photos = recs.slice().sort((a, b) => b.data.at - a.data.at);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [camErr, setCamErr] = useState('');
  const [filter, setFilter] = useState('warm');
  const [frame, setFrame] = useState('polaroid');
  const [mode, setMode] = useState<'solo' | 'couple'>('solo');
  const [count, setCount] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [partnerFrame, setPartnerFrame] = useState<string | null>(null);
  const [partnerCam, setPartnerCam] = useState(false);
  const [view, setView] = useState<Rec<Photo> | null>(null);
  const partnerImg = useRef<HTMLImageElement>(null);

  // camera on while this page is open
  useEffect(() => {
    let s: MediaStream | null = null;
    navigator.mediaDevices
      .getUserMedia({ video: { width: 640, height: 480, deviceId: prefs.camId ? { exact: prefs.camId } : undefined }, audio: false })
      .then((st) => {
        s = st;
        setStream(st);
        if (videoRef.current) videoRef.current.srcObject = st;
      })
      .catch(() => setCamErr('No camera found, or camera access was blocked.'));
    return () => {
      s?.getTracks().forEach((t) => t.stop());
      sendLive({ t: 'cam', on: false, by: me });
    };
  }, []);

  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [stream]);

  // couple cam: stream small JPEG frames to the partner
  useEffect(() => {
    if (mode !== 'couple' || !stream) return;
    sendLive({ t: 'cam', on: true, by: me });
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 240;
    const ctx = c.getContext('2d')!;
    const t = setInterval(() => {
      const v = videoRef.current;
      if (!v || v.readyState < 2) return;
      ctx.save();
      ctx.translate(320, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(v, 0, 0, 320, 240);
      ctx.restore();
      c.toBlob(
        (b) => b && b.arrayBuffer().then((buf) => ld.liveBin('cam-jpeg', new Uint8Array(buf))),
        'image/jpeg',
        0.6
      );
    }, 110);
    return () => {
      clearInterval(t);
      sendLive({ t: 'cam', on: false, by: me });
    };
  }, [mode, stream]);

  useEffect(() => {
    let url: string | null = null;
    const off = ld.onLiveBin((kind: string, bytes: Uint8Array) => {
      if (kind !== 'cam-jpeg') return;
      const next = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
      setPartnerFrame(next);
      if (url) URL.revokeObjectURL(url);
      url = next;
      setPartnerCam(true);
    });
    return () => {
      off();
      if (url) URL.revokeObjectURL(url);
    };
  }, []);

  useLive((m) => {
    if (m.t === 'cam') {
      setPartnerCam(m.on);
      if (!m.on) setPartnerFrame(null);
      if (m.on && mode === 'solo') play('notify');
    }
    if (m.t === 'cam-shot' && mode === 'couple') runCountdown(false);
  });

  const runCountdown = (initiator: boolean) => {
    if (count !== null) return;
    if (initiator && mode === 'couple' && connected) sendLive({ t: 'cam-shot', by: me, at: Date.now() });
    let n = 3;
    setCount(n);
    play('beep');
    const t = setInterval(() => {
      n--;
      if (n > 0) {
        setCount(n);
        play('beep');
      } else {
        clearInterval(t);
        setCount(null);
        capture(initiator);
      }
    }, 800);
  };

  const capture = async (save: boolean) => {
    play('shutter');
    setFlash(true);
    setTimeout(() => setFlash(false), 260);
    const v = videoRef.current;
    if (!v) return;
    const couple = mode === 'couple' && partnerFrame;
    const W = couple ? 960 : 720;
    const H = 540;
    const pad = frame === 'none' ? 0 : 28;
    const bottom = frame === 'polaroid' ? 110 : frame === 'none' ? 0 : pad;
    const c = document.createElement('canvas');
    c.width = W + pad * 2;
    c.height = H + pad + bottom;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = frame === 'film' ? '#1d1626' : '#fffdf8';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.filter = FILTERS.find((f) => f.id === filter)?.css ?? 'none';
    const drawCover = (src: CanvasImageSource, sw: number, sh: number, x: number, y: number, w: number, h: number, mirror: boolean) => {
      const s = Math.max(w / sw, h / sh);
      const dw = sw * s;
      const dh = sh * s;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      if (mirror) {
        ctx.translate(x + w, y);
        ctx.scale(-1, 1);
        ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
      } else ctx.drawImage(src, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      ctx.restore();
    };
    if (couple && partnerImg.current) {
      drawCover(v, v.videoWidth, v.videoHeight, pad, pad, W / 2 - 4, H, true);
      drawCover(partnerImg.current, partnerImg.current.naturalWidth, partnerImg.current.naturalHeight, pad + W / 2 + 4, pad, W / 2 - 4, H, false);
    } else drawCover(v, v.videoWidth, v.videoHeight, pad, pad, W, H, true);
    ctx.filter = 'none';
    // film grain
    const g = ctx.getImageData(pad, pad, W, H);
    for (let i = 0; i < g.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 14;
      g.data[i] += n;
      g.data[i + 1] += n;
      g.data[i + 2] += n;
    }
    ctx.putImageData(g, pad, pad);
    if (frame === 'hearts') {
      for (let i = 0; i < 26; i++) {
        const x = Math.random() * c.width;
        const y = Math.random() < 0.5 ? Math.random() * pad : c.height - Math.random() * pad;
        heart(ctx, x, y, 6 + Math.random() * 6, ['#f27c9a', '#ffb3c6', '#ffd97d'][i % 3]);
      }
    }
    if (frame === 'film') {
      ctx.fillStyle = '#fffdf8';
      for (let x = 10; x < c.width; x += 34) {
        ctx.fillRect(x, 8, 16, 10);
        ctx.fillRect(x, c.height - 18, 16, 10);
      }
    }
    if (frame === 'polaroid') {
      ctx.fillStyle = '#2a1438';
      ctx.font = '600 34px "Pixelify Sans"';
      ctx.textAlign = 'center';
      const label = couple ? `${id?.name ?? ''} and ${id?.partnerName ?? ''}` : new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
      ctx.fillText(label, c.width / 2, c.height - 44);
    }
    if (!save && couple) return; // the partner who pressed the button saves the shared shot
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const blobId = await ld.putBlob(bytes, 'jpg');
    const pid = uid();
    await ld.put('photos', pid, { blob: blobId, by: me, at: Date.now(), w: c.width, h: c.height, frame } satisfies Photo);
    setLast(pid);
    setTimeout(() => setLast((l) => (l === pid ? null : l)), 4000);
  };

  const sendToDesk = (p: Rec<Photo>) => {
    sendLive({ t: 'polaroid', photoId: p.id, by: me });
    bus({ t: 'show-polaroid', photoId: p.id });
    play('send');
  };

  return (
    <div>
      <PageHeader icon="camera" title="Photobooth" sub="Snap a photo alone or together. Every photo lands in your shared album." />
      <div className="booth">
        <div className={`booth-stage card ${mode}`}>
          <div className="booth-feeds">
            <div className="feed">
              {camErr ? (
                <div className="feed-msg">{camErr}</div>
              ) : (
                <video ref={videoRef} autoPlay playsInline muted style={{ filter: FILTERS.find((f) => f.id === filter)?.css }} />
              )}
              <span className="feed-tag">{id?.name ?? 'You'}</span>
            </div>
            <AnimatePresence>
              {mode === 'couple' && (
                <motion.div className="feed" initial={{ opacity: 0, width: 0 }} animate={{ opacity: 1, width: '50%' }} exit={{ opacity: 0, width: 0 }}>
                  {partnerFrame ? (
                    <img ref={partnerImg} src={partnerFrame} style={{ filter: FILTERS.find((f) => f.id === filter)?.css }} />
                  ) : (
                    <div className="feed-msg">
                      <motion.div animate={{ y: [0, -6, 0] }} transition={{ repeat: Infinity, duration: 1.8 }}>
                        <Icon name="camera" size={40} />
                      </motion.div>
                      {connected ? `Waiting for ${id?.partnerName ?? 'your partner'} to open the photobooth and pick Together` : `${id?.partnerName ?? 'Your partner'} is offline`}
                    </div>
                  )}
                  <span className="feed-tag">{id?.partnerName ?? 'Partner'}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <AnimatePresence>
            {count !== null && (
              <motion.div key={count} className="booth-count" initial={{ scale: 2.2, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={{ type: 'spring', stiffness: 300, damping: 18 }}>
                {count}
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>{flash && <motion.div className="booth-flash" initial={{ opacity: 1 }} animate={{ opacity: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }} />}</AnimatePresence>
          <div className="booth-controls">
            <Segmented
              value={mode}
              onChange={(m) => {
                setMode(m);
                play('page');
              }}
              options={[
                { id: 'solo', label: 'Just me' },
                { id: 'couple', label: partnerCam ? 'Together (they are here)' : 'Together' },
              ]}
            />
            <div className="spacer" />
            <motion.button className="shutter" onClick={() => runCountdown(true)} disabled={!!camErr || count !== null} whileHover={{ scale: 1.06 }} whileTap={{ scale: 0.9 }} title="Take a photo">
              <span />
            </motion.button>
            <div className="spacer" />
            <select className="input sm" value={frame} onChange={(e) => setFrame(e.target.value)}>
              {FRAMES.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label} frame
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="booth-filters">
          {FILTERS.map((f) => (
            <motion.button key={f.id} className={`filter ${filter === f.id ? 'on' : ''}`} onClick={() => setFilter(f.id)} whileHover={{ y: -3 }} whileTap={{ scale: 0.94 }}>
              <span className="filter-sw" style={{ filter: f.css }} />
              {f.label}
            </motion.button>
          ))}
        </div>
      </div>

      <section className="card album">
        <div className="row section-head">
          <h3>Our album</h3>
          <span className="muted small">{photos.length} photos</span>
        </div>
        {photos.length === 0 ? (
          <Empty icon="memories" title="No photos yet" body="Take the first one. It will show up on both computers." />
        ) : (
          <div className="album-grid">
            <AnimatePresence initial={false}>
              {photos.map((p, i) => (
                <motion.button
                  key={p.id}
                  layout
                  className={`album-item ${last === p.id ? 'fresh' : ''}`}
                  style={{ rotate: ((i * 37) % 7) - 3 }}
                  onClick={() => setView(p)}
                  initial={{ opacity: 0, scale: 0.6, y: -30 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.7 }}
                  whileHover={{ scale: 1.06, rotate: 0, zIndex: 2 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                >
                  <img src={blobUrl(p.data.blob)} loading="lazy" />
                  <span>{ago(p.data.at)}</span>
                </motion.button>
              ))}
            </AnimatePresence>
          </div>
        )}
      </section>

      <AnimatePresence>
        {view && (
          <motion.div className="lightbox" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setView(null)}>
            <motion.div className="lightbox-inner" onClick={(e) => e.stopPropagation()} initial={{ scale: 0.85, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.9, opacity: 0 }} transition={{ type: 'spring', stiffness: 300, damping: 26 }}>
              <img src={blobUrl(view.data.blob)} />
              <div className="row">
                <span className="muted small">
                  {whose(view.data.by) === 'me' ? 'You' : id?.partnerName} · {new Date(view.data.at).toLocaleString()}
                </span>
                <div className="spacer" />
                <button className="btn sm" onClick={() => sendToDesk(view)}>
                  Drop on both desktops
                </button>
                <button
                  className="btn sm danger"
                  onClick={() => {
                    ld.del('photos', view.id);
                    setView(null);
                    play('whoosh');
                  }}
                >
                  Delete
                </button>
                <button className="btn sm ghost" onClick={() => setView(null)}>
                  Close
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function heart(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.3);
  ctx.bezierCurveTo(x, y, x - s, y, x - s, y + s * 0.3);
  ctx.bezierCurveTo(x - s, y + s * 0.8, x, y + s, x, y + s * 1.4);
  ctx.bezierCurveTo(x, y + s, x + s, y + s * 0.8, x + s, y + s * 0.3);
  ctx.bezierCurveTo(x + s, y, x, y, x, y + s * 0.3);
  ctx.fill();
}
