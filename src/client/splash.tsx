import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BIOMES, getDailyMission, getTodayUTC } from '../shared/levels';
import { simulateOrbit, WORLD_HEIGHT, WORLD_WIDTH } from '../shared/physics';
import type { InitPayload } from '../shared/types';
import { GHOST_COLORS, renderSystem } from './renderer';

export const Splash = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [init, setInit] = useState<InitPayload | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/init')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('no api'))))
      .then((data: InitPayload) => {
        if (active) setInit(data);
      })
      .catch(() => {
        if (!active) return;
        const today = getTodayUTC();
        const mission = getDailyMission(today);
        setInit({
          postId: 'local',
          mode: 'daily',
          username: 'pilot',
          streak: 0,
          bestStreak: 0,
          mission,
          progress: [
            { docked: false, attempts: 0, bestScore: 0, bestStars: 0, bestPathAU: 0 },
            { docked: false, attempts: 0, bestScore: 0, bestStars: 0, bestPathAU: 0 },
            { docked: false, attempts: 0, bestScore: 0, bestStars: 0, bestPathAU: 0 },
          ],
          ghostsByRound: mission.seededGhosts,
          leaderboard: [],
          recentDates: [today],
          playerCount: 0,
        });
      });
    return () => {
      active = false;
    };
  }, []);

  // Live animated orbital preview right inside the Reddit feed!
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const system =
      init?.mode === 'custom' && init.customSystem
        ? init.customSystem
        : (init?.mission ?? getDailyMission(getTodayUTC())).systems[0];

    const ghosts = init?.ghostsByRound?.[0] ?? [];
    const ghostTrails = ghosts.slice(0, 6).map((g, idx) => ({
      ghost: g,
      points: simulateOrbit(system, { angle: g.angle, power: g.power }).points,
      color: GHOST_COLORS[idx % GHOST_COLORS.length]!,
      isLeader: idx === 0,
    }));

    const demoPoints = ghostTrails[0]?.points ?? [];
    let raf = 0;
    const start = performance.now();

    const loop = (now: number) => {
      const t = (now - start) / 1000;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const targetW = Math.round(rect.width * dpr);
        const targetH = Math.round(rect.height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        ctx.save();
        ctx.scale(canvas.width / WORLD_WIDTH, canvas.height / WORLD_HEIGHT);

        let probePos = system.launch;
        let probeAngle = 0;
        let trail: { x: number; y: number }[] = [];
        if (demoPoints.length > 2) {
          const idx = Math.floor(((t * 0.28) % 1) * (demoPoints.length - 1));
          probePos = demoPoints[idx]!;
          const nextPt = demoPoints[Math.min(demoPoints.length - 1, idx + 1)]!;
          probeAngle = Math.atan2(nextPt.y - probePos.y, nextPt.x - probePos.x);
          trail = demoPoints.slice(0, idx + 1);
        }

        renderSystem(ctx, {
          system,
          timeSec: t,
          probePos,
          probeVelAngle: probeAngle,
          activeTrail: trail,
          collectedStars: new Set<number>(),
          ghostTrails,
          showGhosts: true,
          particles: [],
        });
        ctx.restore();
      }
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [init]);

  const isCustom = init?.mode === 'custom' && Boolean(init.customSystem);
  const mission = init?.mission ?? getDailyMission(getTodayUTC());
  const biome = BIOMES[isCustom && init?.customSystem ? init.customSystem.biome : mission.biome];
  const dockedCount = init?.progress.filter((p) => p.docked).length ?? 0;

  return (
    <div className="relative w-full h-full min-h-[340px] bg-[#070a1c] overflow-hidden flex flex-col justify-between">
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-cover opacity-90" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#070a1c] via-[#070a1c]/35 to-[#070a1c]/60 pointer-events-none" />

      {/* Top metadata bar */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-3">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wider uppercase bg-white/10 border border-white/15 backdrop-blur-md text-white">
            {isCustom ? '🌌 Community Forge' : `🚀 Day #${mission.dayNumber}`}
          </span>
          <span
            className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border backdrop-blur-md"
            style={{
              backgroundColor: biome.accentSoft,
              borderColor: `${biome.accent}66`,
              color: '#f8fafc',
            }}
          >
            {biome.name}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          {init && init.streak > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-orange-500/20 border border-orange-400/40 text-orange-200">
              🔥 {init.streak}d
            </span>
          )}
          {init && init.playerCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15">
              {init.playerCount} pilots
            </span>
          )}
        </div>
      </div>

      {/* Center hero title & Launch CTA */}
      <div className="relative z-10 px-5 pb-5 pt-2 flex flex-col items-center text-center gap-2.5">
        <div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-[0.18em] text-white drop-shadow-[0_2px_16px_rgba(255,107,53,0.45)]">
            APOAPSIS
          </h1>
          <p className="text-xs sm:text-sm text-slate-200/90 mt-1 max-w-md">
            {isCustom && init?.customSystem
              ? `"${init.customSystem.name}" by u/${init.customSystem.creator} — Land the slingshot!`
              : 'Drag back. Release once. Whip around planet gravity wells & beat the subreddit.'}
          </p>
        </div>

        <button
          onClick={(e) => {
            try {
              void requestExpandedMode(e.nativeEvent, 'game');
            } catch {
              window.location.href = '/game.html';
            }
          }}
          className="mt-1 px-7 py-2.5 rounded-full font-bold text-sm tracking-wide text-white bg-gradient-to-r from-[#ff4500] to-[#ff7a29] hover:from-[#ff571a] hover:to-[#ff8c42] shadow-[0_0_24px_rgba(255,69,0,0.55)] active:scale-95 transition cursor-pointer"
        >
          {dockedCount > 0 && !isCustom
            ? `CONTINUE MISSION (${dockedCount}/3) →`
            : 'LAUNCH MISSION →'}
        </button>

        <div className="flex items-center gap-3 text-[11px] text-slate-300/80">
          <span>3 Daily Systems</span>
          <span>•</span>
          <span>Live Subreddit Ghost Orbits</span>
          <span>•</span>
          <span>Forge Custom Systems</span>
        </div>
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
