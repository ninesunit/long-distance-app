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

  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  // The "polite" peer (larger UUID) yields on collisions; the impolite one wins.
  const politeRef = useRef(false);
  politeRef.current = !!userId && !!partnerId ? userId > partnerId : false;

  const applyLoFi = useCallback(
    (stream: MediaStream) => {
      const ctx = ctxRef.current ?? new AudioContext();
      ctxRef.current = ctx;
      if (ctx.state === 'suspended') ctx.resume();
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
      src.connect(hp);
      hp.connect(bp);
      bp.connect(shaper);
      shaper.connect(gain);
      gain.connect(ctx.destination);

      // A muted <audio> sink keeps the remote MediaStream flowing in Chromium
      // (Web Audio alone sometimes stalls it). Output routing via setSinkId.
      const el = audioElRef.current ?? new Audio();
      audioElRef.current = el;
      el.srcObject = stream;
      el.muted = true;
      el.autoplay = true;
      el.play().catch(() => {});
      if (devices.speakerId && (el as any).setSinkId) (el as any).setSinkId(devices.speakerId).catch(() => {});
    },
    [devices.speakerId]
  );

  const teardown = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
    senderRef.current = null;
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
      setReceiving(true);
    };
    pc.onconnectionstatechange = () => setConnected(pc.connectionState === 'connected');
    pcRef.current = pc;
    return pc;
  }, [userId, sendSignal, applyLoFi]);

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
      const pc = ensurePc();
      if (!micRef.current) {
        micRef.current = await navigator.mediaDevices.getUserMedia({
          audio: devices.micId ? { deviceId: { exact: devices.micId } } : true,
        });
      }
      const track = micRef.current.getAudioTracks()[0];
      if (!senderRef.current) senderRef.current = pc.addTrack(track, micRef.current); // triggers negotiation once
      track.enabled = true;
      setTransmitting(true);
    } catch {
      setTransmitting(false);
    }
  }, [ensurePc, devices.micId]);

  const stopTransmit = useCallback(() => {
    const track = micRef.current?.getAudioTracks()[0];
    if (track) track.enabled = false;
    setTransmitting(false);
  }, []);

  const toggleTransmit = useCallback(() => {
    if (transmitting) stopTransmit();
    else startTransmit();
  }, [transmitting, startTransmit, stopTransmit]);

  useEffect(() => () => teardown(), [teardown]);

  return { transmitting, connected, receiving, startTransmit, stopTransmit, toggleTransmit, onSignal };
}
