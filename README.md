# 🐱 Long Distance

**A cozy pixel-art desktop companion for couples who are far apart.**

Long Distance puts a shared, living pixel cat on both of your desktops. You raise it together, dress it up, drop it treats and toys, leave each other notes, listen to music in sync, snap vintage photos, and talk over a lo‑fi walkie‑talkie — all in real time. When one of you does something, the other sees it happen instantly.

![Long Distance — the shared pixel cat](docs/hero.png)

---

## ✨ Features

### 🐾 A shared, physics-driven pet
- One cat, rendered on a smooth **HTML5 Canvas + Matter.js physics engine**, synced live between both partners.
- It roams your taskbar, naps when idle, and can be picked up and playfully **thrown** around with real gravity.
- Whoever is online drives the cat; the other mirrors it in real time.

### 🍱 Toys & Treats sandbox
Drop pixel‑art snacks and toys onto your desktop and watch the cat pathfind to them (it even **jumps**):
- **Treats** — sushi, cupcake, milk: the cat sprints over, eats/drinks, and its needs go up.
- **Cozy** — 🔥 campfire (warms its paws), ☁️ pillow (curls up and falls asleep), 🌻 flower (sniffs it… *achoo!* and hops away).
- **Toys** — 🧶 yarn (bats it around endlessly), 🦋 butterfly (leaps high to pounce).
- **Chaos** — 📦 box (hops in — cat‑in‑a‑box!), 🥒 pickle (startled!), 💦 splash (a grumpy wet cat) — until you toggle them off.

### 👗 Real-time wardrobe
Dress the cat in pixel‑art hats, glasses, bows and scarves. Change the outfit and it updates on your partner's screen instantly.

![Wardrobe](docs/wardrobe.png)

### 💌 Notes, 📻 walkie-talkie, 📸 photobooth & 🔴 laser
- **Notes** — leave little letters that pop up as a speech bubble over the cat.
- **Walkie-Talkie** — hold the dock button to talk; your voice comes through your partner's speakers with a cozy lo‑fi radio filter (WebRTC, peer‑to‑peer).
- **Photobooth** — a vintage camera with a live couple‑cam mode, a countdown, film grain, stickers, a saved gallery, and **polaroids that float on both desktops**.
- **Laser Pointer** — a hidden hotkey turns your cursor into a red dot on your *partner's* screen, and their cat frantically chases it.
- **Music** — a shared lo‑fi player (MP3s + YouTube) synced between you.

---

## 🎮 How it works

Long Distance is an **Electron** app. It lives quietly in your system tray with a little dock at the bottom of your screen:

| Icon | |
|---|---|
| 🐱 Pet | Stats, name, gender, wardrobe, toys & treats |
| 💌 Notes | Leave and read little letters |
| 🔥 Lamp | Shared music + ambient light |
| 📻 Walkie | Hold to talk · right‑click for audio settings |
| 📸 Photobooth | Vintage couple cam + gallery |
| ⚙️ Settings | Pairing, cat size, connection |

Pair with your partner using a code, and you're connected.

**Zero server overload by design:** high‑frequency things (cat movement, laser, wardrobe, reactions) ride Supabase Realtime **Broadcast**; audio/video is **WebRTC** peer‑to‑peer; the database only stores the occasional snapshot.

---

## 🛠️ Tech

- **Electron** + **React** + **TypeScript** + **Vite** + **TailwindCSS**
- **Matter.js** canvas physics engine · GIF→sprite‑atlas renderer
- **Supabase** (auth, realtime broadcast, presence) · **WebRTC** for voice/video
- Auto‑updates via **electron‑updater** (GitHub Releases)

## 🚀 Development

```bash
npm install
npm run dev        # renderer + main + electron
npm run build      # production build
```

Schema lives in `supabase/*.sql` — run those in the Supabase SQL editor.

---

*Made with 💜 for staying close, no matter the distance.*
