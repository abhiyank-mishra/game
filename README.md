# Paper.io 2 Online (Next.js — Vercel Ready Multiplayer!)

Play Paper.io 2 online with friends on a **massive `96×96` 3D island** with **curved Taubin-smoothed territories**, **kill territory takeover**, **3-second auto-respawn + killer spectating**, **smooth `30 Hz` interpolated camera**, and **Vercel-ready WebRTC P2P multiplayer**.

## Deploy to Vercel (Zero Config!)
This project now runs **100% natively on Vercel** (including Hobby free tier) using **host-authoritative WebRTC P2P rooms** (`lib/p2pSession.mjs` + `peerjs` signaling) — no custom server, no Redis, no 5-minute serverless disconnect!

1. Push this folder to GitHub (or run `npx vercel` inside `paperio-online`).
2. Import into Vercel — auto-detected as Next.js (`npm run build`).
3. Click **Deploy** -> share the `/?room=CODE` invite link with friends!

*(Note: Host's browser runs the physics for that room; if the host closes their tab, the match ends. On strict mobile NATs without TURN, some peer connections may fail. Want a dedicated server instead? Set `NEXT_PUBLIC_WS_URL=wss://your-ws-host/ws` and run `npm run start:ws` on Render/Railway/Fly.io.)*

## Features
- **Massive `96×96` Island (~5,500+ cells)** with 5 random shapes (`Circle`, `Blob`, `Squircle`, `Clover`, `Diamond`)
- **Curved Territories (No Boxes)** — 16-pass shared-vertex Taubin smoothing + `C1` quadratic B-splines
- **Kill Territory Takeover** — cutting an enemy absorbs 100% of their land with a smooth ripple wash animation (`+X.X%`)
- **Killer Spectating & 3s Auto-Respawn** — camera follows your killer for 3 seconds, then automatically respawns you
- **Silky `60 FPS` Camera** — `30 Hz` dirty-RLE updates + constant-velocity timestamped interpolation (zero jitter/screen shake)
- **Private Room Codes & Quick Play** with `0–8` fill bots and live minimap viewport box

## Run Locally
```bash
npm install
npm run build
npm start
```
Open `http://localhost:3000`.
