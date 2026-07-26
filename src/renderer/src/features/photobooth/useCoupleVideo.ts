import { useCallback, useRef, useState } from 'react';
import type { RtcSignalPayload } from '../../../../shared/types';

// WebRTC video for the photobooth "couple mode". Same perfect-negotiation shape
// as the walkie hook, but streams the webcam. Purpose-tagged so it shares the
// couple channel with the walkie audio without cross-talk.
const RTC_CONFIG: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

export function useCoupleVideo(
  userId: string | undefined,
  partnerId: string | undefined,
  sendSignal: (p: RtcSignalPayload) => void
) {
  const [connected, setConnected] = useState(false);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  const politeRef = useRef(false);
  politeRef.current = !!userId && !!partnerId ? userId > partnerId : false;

  const ensurePc = useCallback(() => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pc.onnegotiationneeded = async () => {
      try {
        makingOfferRef.current = true;
        await pc.setLocalDescription();
        if (userId) sendSignal({ kind: 'offer', data: pc.localDescription, purpose: 'photobooth', fromId: userId });
      } catch {
        /* ignore */
      } finally {
        makingOfferRef.current = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && userId) sendSignal({ kind: 'ice', data: candidate, purpose: 'photobooth', fromId: userId });
    };
    pc.ontrack = ({ streams }) => setRemoteStream(streams[0]);
    pc.onconnectionstatechange = () => setConnected(pc.connectionState === 'connected');
    pcRef.current = pc;
    return pc;
  }, [userId, sendSignal]);

  const start = useCallback(
    (localStream: MediaStream) => {
      localRef.current = localStream;
      const pc = ensurePc();
      localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    },
    [ensurePc]
  );

  const stop = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    setRemoteStream(null);
    setConnected(false);
    if (userId) sendSignal({ kind: 'bye', data: null, purpose: 'photobooth', fromId: userId });
  }, [userId, sendSignal]);

  const onSignal = useCallback(
    async (p: RtcSignalPayload) => {
      if (p.purpose !== 'photobooth' || p.fromId === userId) return;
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
            if (userId) sendSignal({ kind: 'answer', data: pc.localDescription, purpose: 'photobooth', fromId: userId });
          }
        } else if (p.kind === 'ice') {
          try {
            await pc.addIceCandidate(p.data as RTCIceCandidateInit);
          } catch {
            if (!ignoreOfferRef.current) throw new Error('ice');
          }
        } else if (p.kind === 'bye') {
          setRemoteStream(null);
          setConnected(false);
        }
      } catch {
        /* best-effort */
      }
    },
    [userId, ensurePc, sendSignal]
  );

  return { connected, remoteStream, start, stop, onSignal };
}
