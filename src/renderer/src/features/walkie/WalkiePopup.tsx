import { useEffect, useState } from 'react';

// Dedicated audio input/output config for the walkie-talkie (opened by
// right-clicking the dock's walkie button). Selection is stored in localStorage,
// which the dock's walkie hook reads when it captures the mic.
export default function WalkiePopup() {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState<string>(localStorage.getItem('walkie.mic') || '');
  const [speakerId, setSpeakerId] = useState<string>(localStorage.getItem('walkie.speaker') || '');

  useEffect(() => {
    const load = () =>
      navigator.mediaDevices.enumerateDevices().then((list) => {
        setMics(list.filter((d) => d.kind === 'audioinput'));
        setSpeakers(list.filter((d) => d.kind === 'audiooutput'));
      });
    // Ask for mic access once so device labels populate.
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((s) => {
        s.getTracks().forEach((t) => t.stop());
        load();
      })
      .catch(load);
  }, []);

  return (
    <div className="w-full h-full relative p-3 font-sans">
      <div className="drag-region absolute top-0 left-0 w-full h-5" />
      <div className="pixel-window relative w-full h-full flex flex-col gap-2 p-4 no-drag">
        <div className="flex items-center gap-1.5">
          <img src="./sprites/icon_walkie.png" className="w-5 h-5 pixel-art" alt="walkie" />
          <p className="font-pixel text-[10px] text-ink">Walkie Audio</p>
        </div>
        <p className="text-[9px] text-ink-soft leading-snug">Hold the walkie button on the dock to talk.</p>

        <label className="text-[10px] text-ink-soft mt-1">🎙️ Input</label>
        <select
          value={micId}
          onChange={(e) => {
            setMicId(e.target.value);
            localStorage.setItem('walkie.mic', e.target.value);
            window.api.setWalkieDevices({ micId: e.target.value || undefined, speakerId: speakerId || undefined });
          }}
          className="pixel-input text-[10px] px-2 py-1.5"
        >
          <option value="">Default microphone</option>
          {mics.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
            </option>
          ))}
        </select>

        <label className="text-[10px] text-ink-soft">🔈 Output</label>
        <select
          value={speakerId}
          onChange={(e) => {
            setSpeakerId(e.target.value);
            localStorage.setItem('walkie.speaker', e.target.value);
            window.api.setWalkieDevices({ micId: micId || undefined, speakerId: e.target.value || undefined });
          }}
          className="pixel-input text-[10px] px-2 py-1.5"
        >
          <option value="">Default speaker</option>
          {speakers.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Speaker ${d.deviceId.slice(0, 6)}`}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
