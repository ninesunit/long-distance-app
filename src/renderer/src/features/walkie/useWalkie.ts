import { useCallback, useEffect, useRef, useState } from 'react';
import type { RtcSignalPayload } from '../../../../shared/types';

// Push-to-talk walkie-talkie over WebRTC. Supabase is ONLY the signaling relay
// (offer/answer/ICE) — the audio itself is peer-to-peer, never through the DB.
// Uses the "perfect negotiation" pattern so the two peers can't deadlock on glare.

const RTC_CONFIG: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

// A gentle waveshaper curve for crunchy radio distortion.
function distortionCurve(amount: number): Float32Array {
  const n = 44100;
  const curve = new Float32Array(n);
  const deg = Math.PI / 180;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

export function useWalkie(
  userId: string | undefined,
  partnerId: string | undefined,
  sendSignal: (p: RtcSignalPayload) => void,
  devices: { micId?: string; speakerId?: string }
) {
  const [transmitting, setTransmitting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [receiving, setReceiving] = useState(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const senderRef = useRef<RTCRtpSender | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  // The remote stream we've already wired into the audio graph, so a repeated
  // ontrack (renegotiation) doesn't stack a second graph on top (echo/garble).
  const wiredStreamRef = useRef<MediaStream | null>(null);

  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  // The "polite" peer (larger UUID) yields on collisions; the impolite one wins.
  const politeRef = useRef(false);
  politeRef.current = !!userId && !!partnerId ? userId > partnerId : false;

  // Keep the latest device selection in a ref so callbacks always see it.
  const devicesRef = useRef(devices);
  devicesRef.current = devices;

  // Route the chosen output device onto the audible <audio> sink.
  const applySink = useCallback(() => {
    const el = audioElRef.current;
    const speakerId = devicesRef.current.speakerId;
    if (el && speakerId && (el as any).setSinkId) (el as any).setSinkId(speakerId).catch(() => {});
  }, []);

  // Web Audio can start suspended; nudge it (and the sink element) back to life.
  const resumeAudio = useCallback(() => {
    const ctx = ctxRef.current;
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    audioElRef.current?.play().catch(() => {});
  }, []);

  const applyLoFi = useCallback(
    (stream: MediaStream) => {
      // Same stream as before → just make sure it's audible + on the right device.
      if (wiredStreamRef.current === stream && ctxRef.current) {
        resumeAudio();
        applySink();
        return;
      }
      const ctx = ctxRef.current ?? new AudioContext();
      ctxRef.current = ctx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});

      const src = ctx.createMediaStreamSource(stream);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 350;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1500;
      bp.Q.value = 0.8;
      const shaper = ctx.createWaveShaper();
      shaper.curve = distortionCurve(6) as any;
      shaper.oversample = '2x';
      const gain = ctx.createGain();
      gain.gain.value = 1.0;
      // Feed the processed audio into a MediaStream we can play through an
      // <audio> element — that's the ONLY path that honours setSinkId (output
      // device) AND is reliably audible. (Connecting to ctx.destination ignores
      // the device choice and can stay silent on the pure-listener side.)
      const dest = ctx.createMediaStreamDestination();
      src.connect(hp);
      hp.connect(bp);
      bp.connect(shaper);
      shaper.connect(gain);
      gain.connect(dest);

      const el = audioElRef.current ?? new Audio();
      audioElRef.current = el;
      el.srcObject = dest.stream;
      el.muted = false;
      el.autoplay = true;
      el.play().catch(() => {});
      applySink();
      wiredStreamRef.current = stream;
    },
    [applySink, resumeAudio]
  );

  const teardown = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
    senderRef.current = null;
    wiredStreamRef.current = null;
    setConnected(false);
    setReceiving(false);
    setTransmitting(false);
  }, []);

  const ensurePc = useCallback(() => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pc.onnegotiationneeded = async () => {
      try {
        makingOfferRef.current = true;
        await pc.setLocalDescription();
        if (userId) sendSignal({ kind: 'offer', data: pc.localDescription, purpose: 'walkie', fromId: userId });
      } catch {
        /* ignore */
      } finally {
        makingOfferRef.current = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && userId) sendSignal({ kind: 'ice', data: candidate, purpose: 'walkie', fromId: userId });
    };
    pc.ontrack = ({ streams }) => {
      applyLoFi(streams[0]);
      resumeAudio();
      setReceiving(true);
    };
    pc.onconnectionstatechange = () => setConnected(pc.connectionState === 'connected');
    // Recover from a dropped/failed connection without needing an app restart —
    // this is the usual "suddenly can't hear each other" culprit on flaky Wi-Fi.
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        try {
          pc.restartIce();
        } catch {
          /* ignore */
        }
      }
    };
    pcRef.current = pc;
    return pc;
  }, [userId, sendSignal, applyLoFi, resumeAudio]);

  // Incoming signaling — feed this from the couple channel's onRtcSignal.
  const onSignal = useCallback(
    async (p: RtcSignalPayload) => {
      if (p.purpose !== 'walkie' || p.fromId === userId) return;
      const pc = ensurePc();
      try {
        if (p.kind === 'offer' || p.kind === 'answer') {
          const desc = p.data as RTCSessionDescriptionInit;
          const collision = p.kind === 'offer' && (makingOfferRef.current || pc.signalingState !== 'stable');
          ignoreOfferRef.current = !politeRef.current && collision;
          if (ignoreOfferRef.current) return;
          await pc.setRemoteDescription(desc);
          if (p.kind === 'offer') {
            await pc.setLocalDescription();
            if (userId) sendSignal({ kind: 'answer', data: pc.localDescription, purpose: 'walkie', fromId: userId });
          }
        } else if (p.kind === 'ice') {
          try {
            await pc.addIceCandidate(p.data as RTCIceCandidateInit);
          } catch {
            if (!ignoreOfferRef.current) throw new Error('ice');
          }
        } else if (p.kind === 'bye') {
          teardown();
        }
      } catch {
        /* swallow — signaling is best-effort */
      }
    },
    [userId, ensurePc, sendSignal, teardown]
  );

  const startTransmit = useCallback(async () => {
    try {
      resumeAudio();
      const pc = ensurePc();
      if (!micRef.current) {
        const micId = devicesRef.current.micId;
        micRef.current = await navigator.mediaDevices.getUserMedia({
          audio: micId ? { deviceId: { exact: micId } } : true,
        });
      }
      const track = micRef.current.getAudioTracks()[0];
      if (!senderRef.current) senderRef.current = pc.addTrack(track, micRef.current); // triggers negotiation once
      else await senderRef.current.replaceTrack(track);
      track.enabled = true;
      setTransmitting(true);
    } catch {
      setTransmitting(false);
    }
  }, [ensurePc, resumeAudio]);

  const stopTransmit = useCallback(() => {
    const track = micRef.current?.getAudioTracks()[0];
    if (track) track.enabled = false;
    setTransmitting(false);
  }, []);

  const toggleTransmit = useCallback(() => {
    if (transmitting) stopTransmit();
    else startTransmit();
  }, [transmitting, startTransmit, stopTransmit]);

  // ── Hot-swap the OUTPUT device live (no restart): re-point the sink. ────────
  useEffect(() => {
    applySink();
  }, [devices.speakerId, applySink]);

  // ── Hot-swap the INPUT device live: re-acquire the mic + replace the track
  // that's already on the peer connection, so a device change takes effect at
  // once instead of requiring an app restart. ────────────────────────────────
  useEffect(() => {
    const swap = async () => {
      if (!micRef.current) return; // nothing captured yet — next transmit picks it up
      const wasEnabled = micRef.current.getAudioTracks()[0]?.enabled ?? false;
      try {
        const micId = devicesRef.current.micId;
        const next = await navigator.mediaDevices.getUserMedia({
          audio: micId ? { deviceId: { exact: micId } } : true,
        });
        micRef.current.getTracks().forEach((t) => t.stop());
        micRef.current = next;
        const track = next.getAudioTracks()[0];
        track.enabled = wasEnabled;
        if (senderRef.current) await senderRef.current.replaceTrack(track);
      } catch {
        /* keep the old mic if the new one can't be opened */
      }
    };
    swap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devices.micId]);

  // Resume audio on the first user gesture anywhere (covers a pure listener who
  // never presses talk but still needs their AudioContext running).
  useEffect(() => {
    const onGesture = () => resumeAudio();
    window.addEventListener('pointerdown', onGesture);
    window.addEventListener('keydown', onGesture);
    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, [resumeAudio]);

  useEffect(() => () => teardown(), [teardown]);

  return { transmitting, connected, receiving, startTransmit, stopTransmit, toggleTransmit, onSignal };
}
