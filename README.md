# APOAPSIS — Daily 1-Shot Gravity Slingshot for Reddit

**Drag back. Release once. Whip around planet gravity wells, thread 3 Star Gates, and dock into the Wormhole.**

APOAPSIS is a native Reddit daily orbital-mechanics game built on **Devvit Web** (React 19 + Vite + Hono + built-in Redis). Every day at `00:00 UTC`, a fresh 3-system solar gauntlet drops with a new biome theme, deterministic RK4 gravity physics, live **Subreddit Crowd Orbits**, Snoovatar leaderboards, streak flairs, and a **Community Forge** to design and publish custom solar systems directly as playable Reddit posts.

---

## How to Play

1. **Click "LAUNCH MISSION"** on the live animated feed splash card.
2. **Drag back anywhere on the canvas** to aim your Snoo Probe — a dotted predictive orbital arc shows the first ~35% of your flight curve so you can feel each planet's gravitational pull.
3. **Release** to launch! Whip around planets, collect all **3 Star Gates** for bonus points, avoid asteroids and singularities, and **dock inside the glowing Wormhole**.
4. **Toggle `✦ Crowd Orbits`** after docking to overlay translucent neon flight ribbons of how other Redditors slingshotted around today's planets (the `#1` leader glows gold with an animated orbital pulse).
5. **Complete all 3 daily systems** (Single-Well Slingshot → Dual-Gravity Binary → Event Horizon Gauntlet), check the **Subreddit Podium**, and **Post your spoiler-free Scorecard** directly to the Reddit comments!

---

## Features Built for Reddit

- **Live Animated Feed Splash (`splash.tsx`):** Renders today's actual solar system and an animated orbital preview directly inside the Reddit feed post.
- **Deterministic RK4 Orbital Physics (`src/shared/physics.ts`):** Shared between client and Hono server for server-side anti-cheat verification and ultra-compact (~16-byte `{angle, power}`) Redis ghost replays.
- **Guaranteed 3-Star Solvable Daily Generator (`src/shared/levels.ts`):** Every `YYYY-MM-DD` mission runs a deterministic solver sweep during generation to guarantee curved slingshot solutions and anchor Star Gates along real orbital arcs.
- **Crowd Orbits & Snoovatar Podium:** Stored in Devvit Redis (`ZADD/ZRANGE` sorted sets + per-round ghost lists) with seeded par benchmarks so Day-1 playtests are alive immediately.
- **Automated Daily Posts & Streak Flairs:** `00:00 UTC` Devvit scheduler drops a fresh daily mission post + updates pilot user flair (`🚀 Astrogator • 🔥 Nd`).
- **Community Forge (UGC):** Tap to place planets, black holes, star gates, launch pad, and wormhole → land 1 verified proof shot (server-checked so impossible troll levels can't be published) → publish straight to the subreddit as a playable interactive post.
- **7-Day Mission Archive & Procedural Web Audio SFX:** Play past daily missions anytime, with zero-asset synthesized sound effects and a mute toggle.

---

## Development & Deployment

```bash
npm install
npm run test:types   # TypeScript verification
npm run lint         # ESLint check
npm run build        # Production Devvit Web bundle (dist/client + dist/server)
npm run dev          # Live playtest in your Reddit test subreddit
npm run deploy       # Upload to developers.reddit.com (upload-only for hackathon)
```
