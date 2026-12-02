# Long Distance

**A cozy pixel-art desktop world for two.** One shared cat walks along the bottom of both of your screens. You can pet it, throw it, dress it up and drop toys for it. Around it sit letters, music in sync, a photobooth, a doodle board, a daily question, date countdowns, a memories timeline, a walkie-talkie and little games.

Version 1.0 is a full rebuild. There are **no servers and no usage limits**: the two computers talk directly to each other, and each one keeps its own complete copy of everything.

![Long Distance](docs/hero.png)

---

## How it works

```
 Your PC                                             Partner's PC
┌──────────────────────────┐                       ┌──────────────────────────┐
│ App + full local copy    │◄── direct, encrypted ─►│ App + full local copy    │
│ of all your shared data  │    peer-to-peer link   │ of all your shared data  │
└──────────────────────────┘                       └──────────────────────────┘
```

- **Peer-to-peer.** When you're both online, every change goes straight to the other computer within milliseconds. The cat, the laser, the walkie-talkie and the doodle board stream directly too. Nothing passes through a cloud database, so there are no quotas.
- **Local-first.** Each computer stores everything (letters, photos, songs, the cat) on disk. The app works fully on its own. Anything written while the other person is offline is delivered when you're next both online, and nothing is lost if one side restarts.
- **Built-in Tailscale.** Getting two home computers to reach each other through routers is the hard part. The app embeds [Tailscale](https://tailscale.com) as a small helper (`ld-net.exe`), so there is nothing extra to install and no admin prompt. The person setting it up creates a free Tailscale account once. The partner never needs an account and just pastes an invite code.
- **Conflict-free.** Every write is stamped with a hybrid logical clock, and the newest version wins. Both copies always converge.

## Setting it up

**The person setting it up (one time, about 3 minutes):**

1. Install and open Long Distance, enter your name and choose **I'll set it up**.
2. Create a free Tailscale account (the app has a button for this).
3. In Tailscale's *Access controls*, paste the snippet the app shows you and save. It allows devices tagged `tag:longdistance`.
4. In Tailscale's *Trust credentials* (OAuth clients), create a client with **Auth Keys: Write** and the tag **tag:longdistance**. Paste the `tskey-client-...` secret into the app.
   *Simpler option:* use a reusable auth key (`tskey-auth-...`) from *Settings > Keys* instead.
5. The app gives you an invite code. Send it to your partner in any messenger.

**The partner:**

1. Install and open Long Distance, enter your name and choose **I have a code**.
2. Paste the code. Done.

On the same Wi-Fi you can skip Tailscale entirely with **Same Wi-Fi only**.

> Windows may ask once whether `ld-net` (the network helper) can use the network. Click Allow.

### Bringing over the old version's data

Go to **Settings > Import from the old version** and sign in with your old email and password. Your cat's name, outfit and stats, letters, photos, desktop stickers and songs are copied over, then synced to your partner. Only one of you needs to do this, and running it twice won't create duplicates. If you build the app with your old `.env` still in place, the old project address fills in automatically.

## Features

| | |
|---|---|
| **Shared cat** | High-detail pixel cat with walk, run, sit, sleep, jump and pounce poses, blinking and happy eyes. Its needs (food, water, energy, love) decay over time, and it gains XP and levels that unlock outfits. Click to pet, drag to carry, fling to throw. One computer runs the cat's brain and the other mirrors it; whoever grabs the cat takes control seamlessly. |
| **Toys and treats** | Sushi, fish, cupcake, milk, campfire (animated flames and embers), pillow, lamp, yarn, toy mouse, butterfly, box (it sits inside), sunflower (it sneezes), plant, heart, and chaos items like the cucumber and the puddle. Drag them around and right-click to remove. Pin one so it never gets used up. |
| **Wardrobe** | 12 accessories, placed automatically on every pose. Changes show on both screens instantly. |
| **Letters** | Six paper styles, an animated envelope reader, read receipts, and sealed "open when..." letters that unlock at a chosen time. New letters fly onto your partner's desktop. |
| **Music and lamp** | Shared library (mp3 files or YouTube links). Play, pause, skip and seek happen on both computers at once. A shared warm lamp glow on both desktops, plus synthesized ambience (rain, fireplace, ocean, summer night). |
| **Photobooth** | Six filters, polaroid, hearts and film frames, a 3-2-1 countdown with flash, couple-cam (your partner's camera streamed live next to yours), a shared album, and dropping a polaroid onto both desktops. |
| **Doodle together** | A live shared canvas with your partner's cursor, colors, brush sizes, eraser, undo, and saving to a gallery. |
| **Daily question** | A new question each day. Answers stay hidden until you've both replied. |
| **Dates** | Days-together counter with milestones and live countdowns to your next dates. |
| **Memories** | A timeline of photos, letters, doodles, dates and your own milestones. |
| **Little gestures** | Thinking of you, kiss, hug, boop and goodnight, each with its own animation and sound. Hold the heart in the dock to hold hands: when you both hold it, something special happens. |
| **Walkie-talkie** | Hold to talk, with a lo-fi radio filter, streamed directly between your computers. |
| **Laser pointer** | `Ctrl+Alt+L` turns your cursor into a red dot on your partner's screen, and the cat chases it. |
| **Games** | Four in a row and tic-tac-toe, played live. If your partner is away, the cat plays you. |

Every sound is synthesized in code with small variations, except the cat's meow.

## Development

```bash
npm install
npm run dev          # renderer (Vite) + main (tsc --watch) + Electron
npm run dev:second   # a second instance with its own profile, to test pairing on one PC
npm test             # unit tests: clock, store, link, sync, file transfer
npm run e2e          # two real app instances pair and sync (needs `npx vite` running)
npm run dist         # Windows installer (run on Windows)
npm run build:sidecar  # rebuild ld-net.exe (needs Go 1.24+)
npm run art          # rebuild all sprites from scripts/art
```

You can open the renderer pages in a normal browser at `http://localhost:5173/hub.html`, `dock.html` and `overlay.html`. A built-in mock fills in demo data there. Add `?paired=0` to see onboarding.

### Project layout

```
sidecar/              Go: ld-net, the embedded Tailscale node (tsnet)
resources/bin/        ld-net.exe, bundled with the installer
src/main/core/        DocStore (local DB), BlobStore, Link (peer connection),
                      Sync, Sidecar manager, pairing, Supabase importer
src/main/             windows, IPC, tray, hotkeys, updater
src/renderer/src/
  overlay/            desktop canvas: cat simulation, toys, laser, effects
  dock/               floating dock + music player, ambience, walkie engines
  hub/                main window: onboarding and all pages
  lib/                API hooks, sound engine, sprites, needs, ambience
scripts/art/          sprite pipeline (generated cat poses + procedural pixel art)
assets/               sprites, sounds, icons (served to the renderer)
```

### Art

The cat poses were generated once and then snapped to a true pixel grid with a shared 18-color palette (`scripts/art/pixelize.py`). Blink and happy-eye frames, plus the anchor points used to place accessories, are derived from them automatically. Toys, accessories and icons are drawn procedurally with automatic outline and 3-step shading (`scripts/art/pixelart.py`, `build_sprites.py`), so everything shares one look.

---

*Made for staying close, no matter the distance.*
