import { useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from './features/auth/useAuth';
import { useCoupleChannel } from './features/realtime/useCoupleChannel';
import { useWalkie } from './features/walkie/useWalkie';
import { getUnreadNoteCount } from './lib/noteStore';
import AuthScreen from './features/auth/AuthScreen';
import PairingScreen from './features/auth/PairingScreen';
import { playSound, SOUNDS } from './lib/sounds';


const SIZES = {
  auth: { width: 260, height: 320 },
  pairing: { width: 260, height: 260 },
  dock: { width: 392, height: 72 },
};

export default function DockApp() {
  const { session, profile, loading, refreshProfile } = useAuth();

  useEffect(() => {
    if (loading) return;

    if (!session || !profile) {
      window.api.resizeDock(SIZES.auth.width, SIZES.auth.height);
    } else if (!profile.partner_id) {
      window.api.resizeDock(SIZES.pairing.width, SIZES.pairing.height);
    } else {
      window.api.resizeDock(SIZES.dock.width, SIZES.dock.height);
    }
  }, [loading, session, profile]);

  if (loading) {
    return (
      <div className="w-full h-full flex items-center justify-center font-sans">
        <p className="text-xs text-gray-500">Loading...</p>
      </div>
    );
  }

  if (!session || !profile) {
    return <AuthScreen />;
  }

  if (!profile.partner_id) {
    return <PairingScreen profile={profile} onPaired={refreshProfile} />;
  }

  return <DockBar profileId={profile.id} partnerId={profile.partner_id} />;
}

function DockBar({ profileId, partnerId }: { profileId: string; partnerId: string }) {
  const [unreadCount, setUnreadCount] = useState(0);

  const refreshUnread = useCallback(() => {
    getUnreadNoteCount(profileId).then(setUnreadCount);
  }, [profileId]);

  useEffect(() => {
    refreshUnread();
  }, [refreshUnread]);

  // Refresh badge whenever ANY popup is shown (covers the case where the
  // user opens Notes directly and marks messages seen there)
  useEffect(() => {
    const unsubscribe = window.api.onPopupShown(() => {
      refreshUnread();
    });
    return unsubscribe;
  }, [refreshUnread]);

  // 📻 Walkie-talkie lives on the always-alive dock so the mic + WebRTC persist
  // even with every popup closed. Signaling rides the couple channel.
  const walkieSignalRef = useRef<(p: any) => void>(() => {});
  const [devices, setDevices] = useState<{ micId?: string; speakerId?: string }>({
    micId: localStorage.getItem('walkie.mic') || undefined,
    speakerId: localStorage.getItem('walkie.speaker') || undefined,
  });
  // Live device switches from the Walkie popup (a separate window) arrive here.
  useEffect(() => {
    return window.api.onWalkieDevices((d) =>
      setDevices({ micId: d.micId || undefined, speakerId: d.speakerId || undefined })
    );
  }, []);
  const { sendRtcSignal } = useCoupleChannel(profileId, partnerId, {
    onNoteSent: () => {
      playSound(SOUNDS.NOTIFICATION);
      refreshUnread();
    },
    onRtcSignal: (p) => walkieSignalRef.current(p),
  });
  const walkie = useWalkie(profileId, partnerId, sendRtcSignal, devices);
  useEffect(() => {
    walkieSignalRef.current = walkie.onSignal;
  }, [walkie.onSignal]);


  const handleNotesClick = () => {
    window.api.toggleWindow('note');
    setTimeout(refreshUnread, 500);
  };

  const icons: { key: 'pet' | 'note' | 'lamp' | 'walkie' | 'photobooth' | 'settings'; icon: string; label: string }[] = [
    { key: 'pet', icon: './sprites/pixel_cat.gif', label: 'Pet' },
    { key: 'note', icon: './sprites/pixel_letter.gif', label: 'Notes' },
    { key: 'lamp', icon: './sprites/pixel_flame.gif', label: 'Lamp' },
    { key: 'walkie', icon: './sprites/icon_walkie.png', label: 'Walkie — hold to talk · right-click for settings' },
    { key: 'photobooth', icon: './sprites/icon_camera.png', label: 'Photobooth' },
    { key: 'settings', icon: './sprites/pixel_settings.png', label: 'Settings' },
  ];

  return (
    <div className="w-full h-full flex items-center justify-center relative">
      {(walkie.transmitting || walkie.receiving) && (
        <div
          className={`absolute -top-1 left-1/2 -translate-x-1/2 font-pixel text-[8px] px-1.5 py-0.5 border-2 border-ink ${
            walkie.transmitting ? 'bg-campfire text-white' : 'bg-mint text-ink'
          }`}
        >
          {walkie.transmitting ? '● ON AIR' : '📻 …'}
        </div>
      )}
      <div className="drag-region pixel-window flex items-center gap-2.5 px-3.5 py-2.5">
        {icons.map((icon) => {
          const isWalkie = icon.key === 'walkie';
          // Walkie = hold-to-talk (left) + right-click opens audio settings.
          const handlers = isWalkie
            ? {
                onMouseDown: () => walkie.startTransmit(),
                onMouseUp: () => walkie.stopTransmit(),
                onMouseLeave: () => walkie.stopTransmit(),
                onContextMenu: (e: React.MouseEvent) => {
                  e.preventDefault();
                  window.api.toggleWindow('walkie');
                },
              }
            : {
                onClick: () =>
                  icon.key === 'note'
                    ? handleNotesClick()
                    : icon.key === 'pet'
                    ? window.api.petDockClick()
                    : window.api.toggleWindow(icon.key as 'lamp' | 'settings' | 'photobooth'),
              };
          return (
            <button
              key={icon.key}
              title={icon.label}
              {...handlers}
              className={`no-drag w-11 h-11 border-2 border-ink shadow-pixel-btn-sm flex items-center justify-center hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none transition-all relative ${
                isWalkie && walkie.transmitting ? 'bg-campfire' : 'bg-cozy hover:bg-blush'
              }`}
            >
              <img
                src={icon.icon}
                className={`w-7 h-7 pixel-art ${icon.key === 'walkie' || icon.key === 'photobooth' ? 'animate-dock-idle' : ''}`}
                alt={icon.label}
              />
              {icon.key === 'note' && unreadCount > 0 && (
                <span className="pixel-badge absolute -top-2.5 -right-2.5 min-w-[20px] h-[20px] px-1 flex items-center justify-center text-[10px] leading-none z-10">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
