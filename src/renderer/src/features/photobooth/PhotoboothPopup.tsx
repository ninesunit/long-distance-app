import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth';
import { useCoupleChannel } from '../realtime/useCoupleChannel';
import { useCoupleVideo } from './useCoupleVideo';
import { fetchPhotos, addPhoto, deletePhoto } from '../../lib/photosStore';

// Heavier vintage grade: warm sepia, faded colours, slight bloom.
const VINTAGE = 'sepia(0.55) contrast(1.15) saturate(0.85) brightness(1.06) hue-rotate(-8deg)';
const STICKERS = ['❤️', '⭐', '✨', '😻', '🌸', '🎀', '👑', '🕶️', '🔥', '🌈', '💖', '🍰', '🐱', '💫'];

type Mode = 'camera' | 'edit' | 'gallery';
interface Placed {
  id: string;
  emoji: string;
  x: number; // 0..1 of photo
  y: number;
}

// Cover-fit a video into a rect, optionally mirrored (for the selfie cam).
function drawCover(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, dx: number, dy: number, dw: number, dh: number, mirror = false) {
  const vw = v.videoWidth || 320;
  const vh = v.videoHeight || 240;
  const scale = Math.max(dw / vw, dh / vh);
  const sw = dw / scale;
  const sh = dh / scale;
  if (mirror) {
    ctx.save();
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, dw, dh);
    ctx.restore();
  } else {
    ctx.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, dx, dy, dw, dh);
  }
}

// Film grain + a warm light-leak + strong vignette over the photo area.
function applyFilmLook(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  // grain
  const img = ctx.getImageData(x, y, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 38;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, x, y);
  // warm light-leak from a corner
  const leak = ctx.createLinearGradient(x, y, x + w, y + h);
  leak.addColorStop(0, 'rgba(255,180,90,0.16)');
  leak.addColorStop(0.4, 'rgba(255,200,120,0.04)');
  leak.addColorStop(1, 'rgba(120,40,20,0.0)');
  ctx.fillStyle = leak;
  ctx.fillRect(x, y, w, h);
  // vignette
  const g = ctx.createRadialGradient(x + w / 2, y + h / 2, h * 0.15, x + w / 2, y + h / 2, h * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(30,15,8,0.5)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
}

export default function PhotoboothPopup() {
  const { profile } = useAuth();
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const draggingStickerRef = useRef<string | null>(null);

  const [mode, setMode] = useState<Mode>('camera');
  const [coupleMode, setCoupleMode] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [snap, setSnap] = useState<string | null>(null);
  const [stickers, setStickers] = useState<Placed[]>([]);
  const [gallery, setGallery] = useState<{ id: string; dataUrl: string }[]>([]);
  const [camError, setCamError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  const videoSignalRef = useRef<(p: any) => void>(() => {});
  const snapRef = useRef<() => void>(() => {});
  const { sendPolaroid, sendRtcSignal, sendPhotoSnap, sendPhotosChanged } = useCoupleChannel(
    profile?.id,
    profile?.partner_id ?? undefined,
    {
      onRtcSignal: (p) => videoSignalRef.current(p),
      // Partner hit "Snap" — run the identical countdown so both booths fire together.
      onPhotoSnap: () => snapRef.current(),
      // A photo was saved/deleted on the other machine — refresh the shared gallery.
      onPhotosChanged: () => loadGallery(),
    }
  );
  const video = useCoupleVideo(profile?.id, profile?.partner_id ?? undefined, sendRtcSignal);
  useEffect(() => {
    videoSignalRef.current = video.onSignal;
  }, [video.onSignal]);

  // Webcam runs only while ON and the popup is visible (no lingering camera light).
  useEffect(() => {
    let active = true;
    const start = async () => {
      if (!active || localStreamRef.current) return;
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false });
        if (!active) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = s;
        if (localVideoRef.current) localVideoRef.current.srcObject = s;
        setCamError(null);
      } catch (e: any) {
        setCamError(String(e?.message ?? e));
      }
    };
    const stop = () => {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    };
    const sync = () => (cameraOn && document.visibilityState === 'visible' ? start() : stop());
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', sync);
      stop();
    };
  }, [cameraOn]);

  useEffect(() => {
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = video.remoteStream;
  }, [video.remoteStream]);

  // Re-attach the live stream whenever we come BACK to the camera view (the
  // <video> element is unmounted in gallery/edit, so it loses its srcObject and
  // would otherwise show black until the popup was reopened).
  useEffect(() => {
    if (mode !== 'camera') return;
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play?.().catch(() => {});
    }
    if (coupleMode && remoteVideoRef.current && video.remoteStream) {
      remoteVideoRef.current.srcObject = video.remoteStream;
    }
  }, [mode, coupleMode, video.remoteStream]);

  const loadGallery = () => {
    if (!profile?.partner_id) return;
    fetchPhotos(profile.id, profile.partner_id).then((rows) =>
      setGallery(rows.map((r) => ({ id: r.id, dataUrl: r.data_url })))
    );
  };
  useEffect(() => {
    loadGallery();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const toggleCouple = () => {
    if (coupleMode) {
      video.stop();
      setCoupleMode(false);
    } else {
      if (localStreamRef.current) video.start(localStreamRef.current);
      setCoupleMode(true);
    }
  };

  const capture = () => {
    const W = 220;
    const H = 262;
    const pad = 12;
    const photoH = 192;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fdfdf6';
    ctx.fillRect(0, 0, W, H);
    const areaW = W - 2 * pad;
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, pad, areaW, photoH);
    ctx.clip();
    ctx.filter = VINTAGE;
    const lv = localVideoRef.current;
    const rv = remoteVideoRef.current;
    if (coupleMode && video.remoteStream && rv && lv) {
      drawCover(ctx, lv, pad, pad, areaW / 2, photoH, true); // self mirrored
      drawCover(ctx, rv, pad + areaW / 2, pad, areaW / 2, photoH);
    } else if (lv) {
      drawCover(ctx, lv, pad, pad, areaW, photoH, true); // selfie mirror
    }
    ctx.restore();
    ctx.filter = 'none';
    applyFilmLook(ctx, pad, pad, areaW, photoH);
    ctx.fillStyle = '#7a6470';
    ctx.font = '11px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('♡ ' + new Date().toLocaleDateString(), W / 2, H - 16);

    setSnap(canvas.toDataURL('image/jpeg', 0.7));
    setStickers([]);
    setMode('edit');
  };

  // The countdown itself — shared by the local button and a partner's remote
  // trigger, so both booths flash "3·2·1" and capture together.
  const runCountdown = () => {
    if (countdown !== null || camError || !cameraOn || mode !== 'camera') return;
    let n = 3;
    setCountdown(n);
    const iv = window.setInterval(() => {
      n -= 1;
      if (n <= 0) {
        clearInterval(iv);
        setCountdown(null);
        capture();
      } else setCountdown(n);
    }, 800);
  };
  snapRef.current = runCountdown;

  // Pressing Snap locally also tells the partner to snap at the same time.
  const snapWithCountdown = () => {
    if (countdown !== null || camError || !cameraOn) return;
    if (profile) sendPhotoSnap({ startAt: Date.now(), actorId: profile.id });
    runCountdown();
  };

  // Bake the base photo + placed stickers into a final JPEG.
  const bake = (): Promise<string> =>
    new Promise((resolve) => {
      if (!snap) return resolve('');
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const size = Math.round(img.width * 0.16);
        ctx.font = `${size}px serif`;
        stickers.forEach((s) => ctx.fillText(s.emoji, s.x * img.width, s.y * img.height));
        resolve(canvas.toDataURL('image/jpeg', 0.6));
      };
      img.src = snap;
    });

  const sendToDesktop = async () => {
    const dataUrl = await bake();
    if (profile && dataUrl) {
      sendPolaroid({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl,
        x: 0.15 + Math.random() * 0.6,
        y: 0.32 + Math.random() * 0.35,
        actorId: profile.id,
      });
    }
    setMode('camera');
    setSnap(null);
  };

  const saveToGallery = async () => {
    const dataUrl = await bake();
    if (dataUrl && profile?.partner_id) {
      await addPhoto(profile.id, profile.partner_id, dataUrl);
      loadGallery();
      sendPhotosChanged(); // partner's gallery refreshes too
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1200);
    }
  };

  // Sticker dragging on the photo (edit mode).
  const startStickerDrag = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    draggingStickerRef.current = id;
  };
  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (!draggingStickerRef.current || !photoRef.current) return;
      const r = photoRef.current.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      setStickers((prev) => prev.map((s) => (s.id === draggingStickerRef.current ? { ...s, x, y } : s)));
    };
    const up = () => (draggingStickerRef.current = null);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, []);

  const addSticker = (emoji: string) =>
    setStickers((prev) => [...prev, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, emoji, x: 0.5, y: 0.4 }]);

  return (
    <div className="w-full h-full relative p-3 font-sans">
      <div className="drag-region absolute top-0 left-0 w-full h-5" />
      <div className="pixel-window relative w-full h-full flex flex-col gap-2 p-3.5 overflow-y-auto no-drag">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <img src="./sprites/icon_camera.png" className="w-5 h-5 pixel-art" alt="cam" />
            <p className="font-pixel text-[10px] text-ink">Photobooth</p>
          </div>
          <button
            onClick={() => {
              setMode(mode === 'gallery' ? 'camera' : 'gallery');
              if (mode !== 'gallery') loadGallery();
            }}
            className="pixel-btn text-[8px] px-2 py-1"
          >
            {mode === 'gallery' ? '📷 Booth' : `🖼️ Gallery (${gallery.length})`}
          </button>
        </div>

        {mode === 'camera' && (
          <>
            <div className="relative border-2 border-ink bg-black aspect-[4/3] overflow-hidden">
              {camError ? (
                <div className="absolute inset-0 flex items-center justify-center text-center text-[10px] text-white/80 p-2">
                  Camera unavailable
                </div>
              ) : !cameraOn ? (
                <div className="absolute inset-0 flex items-center justify-center text-center text-[10px] text-white/70">
                  📷 Camera off
                </div>
              ) : (
                <div className="w-full h-full flex">
                  <video
                    ref={localVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className="h-full object-cover"
                    style={{ filter: VINTAGE, width: coupleMode ? '50%' : '100%', transform: 'scaleX(-1)' }}
                  />
                  {coupleMode && (
                    <video ref={remoteVideoRef} autoPlay playsInline className="h-full w-1/2 object-cover" style={{ filter: VINTAGE }} />
                  )}
                </div>
              )}
              {countdown !== null && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="font-pixel text-4xl text-white drop-shadow-lg">{countdown}</span>
                </div>
              )}
            </div>
            <div className="flex gap-1.5">
              <button onClick={() => setCameraOn((v) => !v)} className="pixel-btn text-[9px] px-2 py-1.5" title="Turn the camera on/off">
                {cameraOn ? '📷 On' : '📷 Off'}
              </button>
              <button onClick={toggleCouple} className={`pixel-btn flex-1 text-[9px] py-1.5 ${coupleMode ? 'pixel-btn--primary' : ''}`}>
                {coupleMode ? (video.connected ? '👥 Synced' : '👥 …') : '👥 Couple'}
              </button>
              <button onClick={snapWithCountdown} disabled={!!camError || !cameraOn} className="pixel-btn pixel-btn--pink flex-1 text-[9px] py-1.5">
                📸 Snap
              </button>
            </div>
          </>
        )}

        {mode === 'edit' && snap && (
          <>
            <div ref={photoRef} className="relative self-center border border-ink" style={{ width: 180 }}>
              <img src={snap} className="w-full block select-none" draggable={false} alt="snap" />
              {stickers.map((s) => (
                <div
                  key={s.id}
                  className="absolute cursor-grab active:cursor-grabbing select-none"
                  style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%`, transform: 'translate(-50%,-50%)', fontSize: 26 }}
                  onMouseDown={(e) => startStickerDrag(e, s.id)}
                  onDoubleClick={() => setStickers((prev) => prev.filter((q) => q.id !== s.id))}
                  title="Drag · double-click to remove"
                >
                  {s.emoji}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-0.5 justify-center">
              {STICKERS.map((e) => (
                <button key={e} onClick={() => addSticker(e)} className="w-6 h-6 text-sm hover:scale-125 transition" title="Add sticker">
                  {e}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <button
                onClick={() => {
                  setMode('camera');
                  setSnap(null);
                }}
                className="pixel-btn text-[9px] px-2 py-1.5"
              >
                ↩ Retake
              </button>
              <button onClick={saveToGallery} className="pixel-btn pixel-btn--accent flex-1 text-[9px] py-1.5">
                {savedFlash ? '✓ Saved' : '💾 Save'}
              </button>
              <button onClick={sendToDesktop} className="pixel-btn pixel-btn--primary flex-1 text-[9px] py-1.5">
                ✨ To desktop
              </button>
            </div>
          </>
        )}

        {mode === 'gallery' && (
          <div className="flex-1 overflow-y-auto">
            {gallery.length === 0 ? (
              <p className="text-[10px] text-ink-soft text-center py-6">No photos yet — snap one!</p>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {gallery.map((p) => (
                  <div key={p.id} className="relative group">
                    <img src={p.dataUrl} className="w-full border border-ink" alt="saved" />
                    <button
                      onClick={async () => {
                        await deletePhoto(p.id);
                        loadGallery();
                        sendPhotosChanged(); // partner's gallery refreshes too
                      }}
                      className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-white border border-ink text-[8px] leading-none opacity-0 group-hover:opacity-100"
                      title="Delete"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
