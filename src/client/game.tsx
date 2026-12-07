import './index.css';

import { navigateTo } from '@devvit/web/client';
import {
  type PointerEvent as ReactPointerEvent,
  StrictMode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import { BIOMES, getDailyMission, getRecentDates, getTodayUTC } from '../shared/levels';
import {
  clampPower,
  predictAimCurve,
  simulateOrbit,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../shared/physics';
import type {
  BiomeId,
  CreateCustomResponse,
  GhostRun,
  InitPayload,
  LaunchVector,
  Planet,
  PlanetKind,
  RoundProgress,
  SimResult,
  StarGate,
  SubmitRoundResponse,
  SystemDef,
  Vec2,
} from '../shared/types';
import { sound } from './audio';
import { GHOST_COLORS, type GhostTrail, type Particle, renderSystem } from './renderer';

type ModalTab = 'none' | 'debrief' | 'archive' | 'forge';
type ForgeTool = 'gas' | 'ice' | 'blackhole' | 'rocky' | 'star' | 'launch' | 'wormhole' | 'erase';

function makeLocalFallback(date: string): InitPayload {
  const mission = getDailyMission(date);
  return {
    postId: 'local',
    mode: 'daily',
    username: 'pilot',
    streak: 1,
    bestStreak: 1,
    mission,
    progress: [
      { docked: false, attempts: 0, bestScore: 0, bestStars: 0, bestPathAU: 0 },
      { docked: false, attempts: 0, bestScore: 0, bestStars: 0, bestPathAU: 0 },
      { docked: false, attempts: 0, bestScore: 0, bestStars: 0, bestPathAU: 0 },
    ],
    ghostsByRound: mission.seededGhosts,
    leaderboard: [
      {
        username: 'KeplerBot (Par)',
        totalScore: mission.seededGhosts.reduce((s, g) => s + (g[0]?.score ?? 0), 0),
        totalStars: mission.seededGhosts.reduce((s, g) => s + (g[0]?.stars ?? 0), 0),
        rank: 1,
      },
    ],
    recentDates: getRecentDates(7),
    playerCount: 1,
  };
}

function defaultForgeSystem(): SystemDef {
  return {
    id: 'forge-draft',
    roundIndex: 0,
    name: 'My Gravity Gauntlet',
    subtitle: 'Community Forge',
    biome: 'deep-nebula',
    launch: { x: 90, y: 250 },
    wormhole: { x: 710, y: 250, radius: 22 },
    planets: [
      {
        id: 'fp0',
        x: 400,
        y: 220,
        radius: 38,
        mass: 46,
        kind: 'gas',
        color: '#f2a65a',
        ringColor: 'rgba(255, 224, 178, 0.45)',
      },
    ],
    stars: [
      { id: 'fs0', x: 260, y: 315, radius: 13 },
      { id: 'fs1', x: 420, y: 335, radius: 13 },
      { id: 'fs2', x: 575, y: 300, radius: 13 },
    ],
    asteroids: [],
    parAU: 2.1,
  };
}

export const App = () => {
  const [init, setInit] = useState<InitPayload | null>(null);
  const [roundIndex, setRoundIndex] = useState(0);
  const [modal, setModal] = useState<ModalTab>('none');
  const [showGhosts, setShowGhosts] = useState(false);
  const [muted, setMuted] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [lastSim, setLastSim] = useState<SimResult | null>(null);
  const [flightActive, setFlightActive] = useState(false);
  const [aimHud, setAimHud] = useState<{ deg: number; powerPct: number } | null>(null);
  const [lastLaunch, setLastLaunch] = useState<LaunchVector | null>(null);
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  // Forge UGC state
  const [forgeSystem, setForgeSystem] = useState<SystemDef>(() => defaultForgeSystem());
  const [forgeTool, setForgeTool] = useState<ForgeTool>('gas');
  const [forgeTesting, setForgeTesting] = useState(false);
  const [forgeProof, setForgeProof] = useState<LaunchVector | null>(null);
  const [forgePublishing, setForgePublishing] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragOriginRef = useRef<Vec2 | null>(null);
  const aimLaunchRef = useRef<LaunchVector | null>(null);
  const aimPreviewRef = useRef<Vec2[]>([]);
  const flightSimRef = useRef<SimResult | null>(null);
  const flightIdxRef = useRef(0);
  const activeTrailRef = useRef<Vec2[]>([]);
  const lastTrailRef = useRef<Vec2[]>([]);
  const collectedStarsRef = useRef<Set<number>>(new Set());
  const particlesRef = useRef<Particle[]>([]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const loadMission = useCallback(async (date?: string) => {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    try {
      const res = await fetch(`/api/init${qs}`);
      if (!res.ok) throw new Error('API unavailable');
      const data = (await res.json()) as InitPayload;
      const firstIncomplete = data.progress.findIndex((p) => !p.docked);
      const nextRound = firstIncomplete >= 0 ? firstIncomplete : 0;
      setInit(data);
      setRoundIndex(nextRound);
      setShowGhosts(Boolean(data.progress[nextRound]?.docked));
      setLastSim(null);
      setAttempts(0);
    } catch {
      const fallback = makeLocalFallback(date ?? getTodayUTC());
      setInit(fallback);
      setRoundIndex(0);
      setShowGhosts(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/init')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('API unavailable'))))
      .then((data: InitPayload) => {
        if (!active) return;
        const firstIncomplete = data.progress.findIndex((p) => !p.docked);
        const nextRound = firstIncomplete >= 0 ? firstIncomplete : 0;
        setInit(data);
        setRoundIndex(nextRound);
        setShowGhosts(Boolean(data.progress[nextRound]?.docked));
      })
      .catch(() => {
        if (!active) return;
        setInit(makeLocalFallback(getTodayUTC()));
        setRoundIndex(0);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeSystem: SystemDef | null = useMemo(() => {
    if (modal === 'forge') return forgeSystem;
    if (!init) return null;
    if (init.mode === 'custom' && init.customSystem) return init.customSystem;
    return init.mission?.systems[roundIndex] ?? null;
  }, [init, roundIndex, modal, forgeSystem]);

  const currentGhosts: GhostRun[] = useMemo(() => {
    if (!init || modal === 'forge') return [];
    return init.ghostsByRound[roundIndex] ?? [];
  }, [init, roundIndex, modal]);

  const ghostTrails: GhostTrail[] = useMemo(() => {
    if (!activeSystem || currentGhosts.length === 0) return [];
    return currentGhosts.slice(0, 10).map((g, idx) => ({
      ghost: g,
      points: simulateOrbit(activeSystem, { angle: g.angle, power: g.power }).points,
      color: GHOST_COLORS[idx % GHOST_COLORS.length]!,
      isLeader: idx === 0,
    }));
  }, [activeSystem, currentGhosts]);

  const spawnBurst = useCallback((x: number, y: number, color: string, count = 18) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 40 + Math.random() * 140;
      particlesRef.current.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.55 + Math.random() * 0.35,
        maxLife: 0.9,
        color,
        size: 2.2 + Math.random() * 2.8,
      });
    }
  }, []);

  const resetRoundVisuals = useCallback(() => {
    flightSimRef.current = null;
    flightIdxRef.current = 0;
    activeTrailRef.current = [];
    collectedStarsRef.current = new Set();
    aimLaunchRef.current = null;
    aimPreviewRef.current = [];
    setFlightActive(false);
    setLastSim(null);
    setAimHud(null);
  }, []);

  const selectRound = useCallback(
    (idx: number) => {
      resetRoundVisuals();
      lastTrailRef.current = [];
      setLastLaunch(null);
      setHintLevel(0);
      setAttempts(0);
      setRoundIndex(idx);
      setShowGhosts(Boolean(init?.progress[idx]?.docked));
    },
    [init?.progress, resetRoundVisuals]
  );

  const leaderGhost = currentGhosts[0] ?? null;
  const hintTrajectory = useMemo(() => {
    if (hintLevel < 2 || !activeSystem || !leaderGhost) return undefined;
    return simulateOrbit(activeSystem, {
      angle: leaderGhost.angle,
      power: leaderGhost.power,
    }).points;
  }, [hintLevel, activeSystem, leaderGhost]);

  const submitToServer = useCallback(
    async (launch: LaunchVector, nextAttempts: number, localSim: SimResult) => {
      if (!init) return;
      try {
        const res = await fetch('/api/submit-round', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: init.mission?.date ?? getTodayUTC(),
            roundIndex,
            angle: launch.angle,
            power: launch.power,
            attempts: nextAttempts,
            customSystemId: init.mode === 'custom' ? init.customSystem?.id : undefined,
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as SubmitRoundResponse;
        setInit((prev) => {
          if (!prev) return prev;
          const nextProg: RoundProgress[] = prev.progress.map((p, i) =>
            i === roundIndex ? data.roundProgress : p
          );
          const nextGhosts = prev.ghostsByRound.map((g, i) =>
            i === roundIndex ? data.ghosts : g
          );
          return {
            ...prev,
            progress: nextProg,
            ghostsByRound: nextGhosts,
            leaderboard: data.leaderboard,
            streak: data.streak,
          };
        });
      } catch {
        // Local fallback update when running standalone without Devvit server
        if (localSim.docked) {
          setInit((prev) => {
            if (!prev) return prev;
            const nextProg = prev.progress.map((p, i) =>
              i === roundIndex
                ? {
                    docked: true,
                    attempts: nextAttempts,
                    bestScore: Math.max(p.bestScore, localSim.score),
                    bestStars: Math.max(p.bestStars, localSim.starCount),
                    bestPathAU: p.bestPathAU ? Math.min(p.bestPathAU, localSim.pathAU) : localSim.pathAU,
                    bestLaunch: launch,
                  }
                : p
            );
            return { ...prev, progress: nextProg };
          });
        }
      }
    },
    [init, roundIndex]
  );

  const fireLaunch = useCallback(
    (launch: LaunchVector) => {
      if (!activeSystem) return;
      if (activeTrailRef.current.length > 2) {
        lastTrailRef.current = [...activeTrailRef.current];
      }
      const nextAttempts = attempts + 1;
      setAttempts(nextAttempts);
      setLastLaunch(launch);
      aimLaunchRef.current = launch;
      sound.playLaunch(launch.power);

      const sim = simulateOrbit(activeSystem, launch, { attempts: nextAttempts });
      flightSimRef.current = sim;
      flightIdxRef.current = 0;
      activeTrailRef.current = [sim.points[0]!];
      collectedStarsRef.current = new Set();
      setLastSim(null);
      setFlightActive(true);

      if (modal !== 'forge') {
        void submitToServer(launch, nextAttempts, sim);
      }
    },
    [activeSystem, attempts, modal, submitToServer]
  );

  const nudgeAndFire = (dDeg: number, dPower: number) => {
    if (!lastLaunch || !activeSystem) return;
    const next: LaunchVector = {
      angle: lastLaunch.angle - (dDeg * Math.PI) / 180,
      power: clampPower(lastLaunch.power + dPower),
    };
    fireLaunch(next);
  };

  // Main 60fps animation loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeSystem) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let prevTime = performance.now();
    const startTime = prevTime;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;
      const t = (now - startTime) / 1000;

      // Advance particles
      const parts = particlesRef.current;
      for (let i = parts.length - 1; i >= 0; i--) {
        const pt = parts[i]!;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.life -= dt;
        if (pt.life <= 0) parts.splice(i, 1);
      }

      // Advance active orbital flight
      let probePos: Vec2 | undefined;
      let probeVelAngle: number | undefined;
      const sim = flightSimRef.current;

      if (sim) {
        const speedPtsPerSec = 105;
        const nextIdx = Math.min(
          sim.points.length - 1,
          flightIdxRef.current + Math.max(1, Math.round(speedPtsPerSec * dt))
        );
        for (let k = flightIdxRef.current + 1; k <= nextIdx; k++) {
          const pt = sim.points[k]!;
          activeTrailRef.current.push(pt);
          // Trigger star gate chimes & bursts in real time
          activeSystem.stars.forEach((st, idx) => {
            if (collectedStarsRef.current.has(idx)) return;
            const d = Math.hypot(pt.x - st.x, pt.y - st.y);
            if (d <= st.radius + 11) {
              collectedStarsRef.current.add(idx);
              sound.playStar(idx);
              spawnBurst(st.x, st.y, '#fde047', 16);
            }
          });
        }
        flightIdxRef.current = nextIdx;
        probePos = sim.points[nextIdx]!;
        const prevPt = sim.points[Math.max(0, nextIdx - 1)]!;
        probeVelAngle = Math.atan2(probePos.y - prevPt.y, probePos.x - prevPt.x);

        // Flight finished
        if (nextIdx >= sim.points.length - 1 && flightActive) {
          setFlightActive(false);
          setLastSim(sim);
          if (sim.docked) {
            sound.playDock();
            spawnBurst(activeSystem.wormhole.x, activeSystem.wormhole.y, '#38f2d6', 32);
            if (modal === 'forge') {
              const launch = aimLaunchRef.current;
              if (launch) setForgeProof(launch);
              showToast('Verified! Your custom system is solvable — ready to publish!');
            } else {
              setShowGhosts(true);
            }
          } else {
            sound.playCrash();
            if (sim.impactPoint) {
              spawnBurst(sim.impactPoint.x, sim.impactPoint.y, '#fb7185', 22);
            }
          }
        }
      }

      // HiDPI resize & render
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
        renderSystem(ctx, {
          system: activeSystem,
          timeSec: t,
          probePos,
          probeVelAngle,
          activeTrail: activeTrailRef.current,
          lastTrail: lastTrailRef.current,
          collectedStars: collectedStarsRef.current,
          aimLaunch: !sim ? aimLaunchRef.current : null,
          aimPreview: !sim ? aimPreviewRef.current : undefined,
          hintConeAngle:
            modal !== 'forge' && hintLevel >= 1 && leaderGhost ? leaderGhost.angle : null,
          hintTrajectory: modal !== 'forge' ? hintTrajectory : undefined,
          ghostTrails,
          showGhosts: modal !== 'forge' && showGhosts,
          particles: parts,
        });
        ctx.restore();
      }

      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [
    activeSystem,
    flightActive,
    ghostTrails,
    hintLevel,
    hintTrajectory,
    leaderGhost,
    modal,
    showGhosts,
    showToast,
    spawnBurst,
  ]);

  const toWorld = (e: ReactPointerEvent<HTMLCanvasElement>): Vec2 => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * WORLD_WIDTH,
      y: ((e.clientY - rect.top) / rect.height) * WORLD_HEIGHT,
    };
  };

  const handleForgeTap = (pt: Vec2) => {
    setForgeProof(null);
    if (forgeTool === 'launch') {
      setForgeSystem((s) => ({ ...s, launch: { x: Math.round(pt.x), y: Math.round(pt.y) } }));
      return;
    }
    if (forgeTool === 'wormhole') {
      setForgeSystem((s) => ({
        ...s,
        wormhole: { ...s.wormhole, x: Math.round(pt.x), y: Math.round(pt.y) },
      }));
      return;
    }
    if (forgeTool === 'erase') {
      setForgeSystem((s) => ({
        ...s,
        planets: s.planets.filter((p) => Math.hypot(p.x - pt.x, p.y - pt.y) > p.radius + 14),
        stars: s.stars.filter((st) => Math.hypot(st.x - pt.x, st.y - pt.y) > st.radius + 16),
      }));
      return;
    }
    if (forgeTool === 'star') {
      setForgeSystem((s) => {
        if (s.stars.length >= 3) {
          showToast('Max 3 Star Gates — tap Erase to remove one');
          return s;
        }
        const next: StarGate = {
          id: `fs-${Date.now()}`,
          x: Math.round(pt.x),
          y: Math.round(pt.y),
          radius: 13,
        };
        return { ...s, stars: [...s.stars, next] };
      });
      return;
    }
    // Planet placement
    const presets: Record<
      'gas' | 'ice' | 'blackhole' | 'rocky',
      { radius: number; mass: number; color: string; ringColor?: string }
    > = {
      gas: { radius: 38, mass: 46, color: '#f2a65a', ringColor: 'rgba(255, 224, 178, 0.45)' },
      ice: { radius: 30, mass: 34, color: '#60a5fa', ringColor: 'rgba(191, 219, 254, 0.4)' },
      blackhole: { radius: 26, mass: 68, color: '#0f071a', ringColor: 'rgba(244, 63, 94, 0.72)' },
      rocky: { radius: 26, mass: 26, color: '#e07a5f' },
    };
    const preset = presets[forgeTool];
    setForgeSystem((s) => {
      if (s.planets.length >= 4) {
        showToast('Max 4 planets — tap Erase to remove one');
        return s;
      }
      const p: Planet = {
        id: `fp-${Date.now()}`,
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        radius: preset.radius,
        mass: preset.mass,
        kind: forgeTool as PlanetKind,
        color: preset.color,
        ringColor: preset.ringColor,
      };
      return { ...s, planets: [...s.planets, p] };
    });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!activeSystem) return;
    const pt = toWorld(e);

    if (modal === 'forge' && !forgeTesting) {
      handleForgeTap(pt);
      return;
    }

    // Start aiming anywhere on canvas (super comfortable 1-thumb mobile slingshot!)
    e.currentTarget.setPointerCapture(e.pointerId);
    resetRoundVisuals();
    dragOriginRef.current = pt;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragOriginRef.current || !activeSystem) return;
    const pt = toWorld(e);
    const origin = dragOriginRef.current;
    const dx = origin.x - pt.x;
    const dy = origin.y - pt.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 8) {
      aimLaunchRef.current = null;
      aimPreviewRef.current = [];
      setAimHud(null);
      return;
    }
    const angle = Math.atan2(dy, dx);
    const power = clampPower(dist / 135);
    const launch: LaunchVector = { angle, power };
    aimLaunchRef.current = launch;
    aimPreviewRef.current = predictAimCurve(activeSystem, launch);
    const deg = Math.round(((-angle * 180) / Math.PI + 360) % 360);
    setAimHud({ deg, powerPct: Math.round(power * 100) });
  };

  const onPointerUp = () => {
    if (!dragOriginRef.current || !activeSystem) return;
    dragOriginRef.current = null;
    const launch = aimLaunchRef.current;
    setAimHud(null);
    if (!launch) return;
    fireLaunch(launch);
  };

  const buildScorecardText = (): string => {
    if (!init) return '';
    if (init.mode === 'custom' && init.customSystem) {
      const p = init.progress[0]!;
      const stars = '⭐'.repeat(p.bestStars) + '☆'.repeat(3 - p.bestStars);
      return `🌌 APOAPSIS Forge — "${init.customSystem.name}"\n${p.docked ? '🛸 DOCKED' : '💥 CRASHED'} | ${stars} | ${p.bestScore} pts | ${p.bestPathAU} AU`;
    }
    const mission = init.mission!;
    const totalScore = init.progress.reduce((s, r) => s + r.bestScore, 0);
    const totalStars = init.progress.reduce((s, r) => s + r.bestStars, 0);
    const lines = init.progress.map((r, i) => {
      const st = '⭐'.repeat(r.bestStars) + '☆'.repeat(3 - r.bestStars);
      return `R${i + 1}: ${r.docked ? st : '💥'} (${r.bestScore} pts)`;
    });
    return [
      `🚀 **APOAPSIS #${mission.dayNumber}** — ${BIOMES[mission.biome].name}`,
      lines.join(' | '),
      `🏆 **${totalScore} pts** • ${totalStars}/9 ⭐${init.streak > 0 ? ` • 🔥 ${init.streak}d streak` : ''}`,
    ].join('\n');
  };

  const handleShareComment = async () => {
    const text = buildScorecardText();
    setSharing(true);
    try {
      const res = await fetch('/api/share-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.ok) {
        showToast('Scorecard posted to Reddit comments!');
      } else {
        await navigator.clipboard?.writeText(text);
        showToast('Copied scorecard to clipboard!');
      }
    } catch {
      await navigator.clipboard?.writeText(text);
      showToast('Copied scorecard to clipboard!');
    } finally {
      setSharing(false);
    }
  };

  const handleCopyScorecard = async () => {
    try {
      await navigator.clipboard.writeText(buildScorecardText());
      showToast('Scorecard copied to clipboard!');
    } catch {
      showToast('Copy failed — try Post to Comments');
    }
  };

  const handlePublishForge = async () => {
    if (!forgeProof) {
      showToast('Test & dock 1 proof shot first to verify your system!');
      return;
    }
    setForgePublishing(true);
    try {
      const res = await fetch('/api/create-custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: forgeSystem.name,
          biome: forgeSystem.biome,
          launch: forgeSystem.launch,
          wormhole: forgeSystem.wormhole,
          planets: forgeSystem.planets,
          stars: forgeSystem.stars,
          proofLaunch: forgeProof,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { message?: string };
        showToast(err.message ?? 'Could not publish custom system');
        return;
      }
      const data = (await res.json()) as CreateCustomResponse;
      showToast('Published to subreddit! Opening your post...');
      setModal('none');
      try {
        navigateTo(data.postUrl);
      } catch {
        window.open(data.postUrl, '_blank');
      }
    } catch {
      showToast('Publishing requires running inside Reddit Devvit');
    } finally {
      setForgePublishing(false);
    }
  };

  if (!init || !activeSystem) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#070a1c] text-slate-300 text-sm">
        Initializing orbital telemetry...
      </div>
    );
  }

  const totalScore = init.progress.reduce((s, r) => s + r.bestScore, 0);
  const totalStars = init.progress.reduce((s, r) => s + r.bestStars, 0);
  const allDocked = init.progress.every((p) => p.docked);
  const isCustom = init.mode === 'custom';

  return (
    <div className="relative w-full h-full flex flex-col bg-[#040712] text-slate-100 overflow-hidden font-mono">
      {/* NASA-style Angular Telemetry Top Bar */}
      <header className="flex items-center justify-between px-3 py-1.5 bg-[#070d1f] border-b border-cyan-500/25 z-20 gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
            <span className="font-black tracking-[0.22em] text-xs sm:text-sm text-cyan-300">
              APOAPSIS
            </span>
          </div>
          <span className="hidden sm:inline-block px-2 py-0.5 text-[10px] tracking-wider uppercase border border-cyan-500/30 bg-cyan-950/50 text-cyan-200 truncate">
            {modal === 'forge'
              ? 'FORGE // STUDIO'
              : isCustom
                ? `CUSTOM // ${init.customSystem?.name}`
                : `DAY-${String(init.mission?.dayNumber ?? 1).padStart(2, '0')} // ${BIOMES[init.mission!.biome].name}`}
          </span>
        </div>

        {/* Mission Stage Tabs */}
        {!isCustom && modal !== 'forge' && (
          <div className="flex items-center border border-cyan-500/30 divide-x divide-cyan-500/30 bg-[#050a18]">
            {[0, 1, 2].map((idx) => {
              const p = init.progress[idx]!;
              const active = roundIndex === idx;
              return (
                <button
                  key={idx}
                  onClick={() => selectRound(idx)}
                  className={`px-2.5 py-1 text-[11px] font-bold tracking-wider transition cursor-pointer ${
                    active
                      ? 'bg-cyan-400 text-slate-950'
                      : p.docked
                        ? 'bg-emerald-950/70 text-emerald-300 hover:bg-emerald-900/60'
                        : 'text-slate-400 hover:text-cyan-200'
                  }`}
                >
                  SYS-{idx + 1} {p.docked ? '★'.repeat(p.bestStars) : ''}
                </button>
              );
            })}
          </div>
        )}

        {/* Right Telemetry Controls */}
        <div className="flex items-center gap-1.5">
          {modal !== 'forge' ? (
            <>
              <button
                onClick={() => {
                  const next = (hintLevel === 2 ? 0 : hintLevel + 1) as 0 | 1 | 2;
                  setHintLevel(next);
                  if (next === 1 && leaderGhost) {
                    showToast(
                      `NAV HINT 1: Aim inside the cyan cone (~${Math.round(leaderGhost.power * 100)}% thrust)`
                    );
                  } else if (next === 2) {
                    showToast('NAV HINT 2: Dotted target orbital vector unlocked!');
                  }
                }}
                className={`px-2 py-1 text-[11px] font-bold border transition cursor-pointer ${
                  hintLevel > 0
                    ? 'bg-cyan-400/20 border-cyan-300 text-cyan-200'
                    : 'bg-[#0b142b] border-cyan-500/30 text-cyan-300/90 hover:border-cyan-300'
                }`}
                title="Orbital Guidance Hint (Tap twice for full vector)"
              >
                {hintLevel === 0 ? '💡 HINT' : hintLevel === 1 ? '💡 VECTOR' : '💡 OFF'}
              </button>
              <button
                onClick={() => setModal('debrief')}
                className="px-2 py-1 text-[11px] font-bold bg-[#0b142b] hover:bg-cyan-950 border border-cyan-500/30 text-amber-300 cursor-pointer"
              >
                🏆 {totalScore}
              </button>
              <button
                onClick={() => setModal('archive')}
                className="px-2 py-1 text-[11px] bg-[#0b142b] hover:bg-cyan-950 border border-cyan-500/30 text-slate-200 cursor-pointer"
                title="Past 7 Days"
              >
                📅
              </button>
              <button
                onClick={() => {
                  setForgeTesting(false);
                  setForgeProof(null);
                  resetRoundVisuals();
                  setModal('forge');
                }}
                className="px-2 py-1 text-[11px] font-bold bg-orange-500/20 hover:bg-orange-500/35 border border-orange-400/50 text-orange-200 cursor-pointer"
              >
                +FORGE
              </button>
            </>
          ) : (
            <button
              onClick={() => {
                setForgeTesting(false);
                resetRoundVisuals();
                setModal('none');
              }}
              className="px-2.5 py-1 text-[11px] font-bold bg-[#0b142b] border border-cyan-400/40 text-cyan-200 cursor-pointer"
            >
              ← EXIT FORGE
            </button>
          )}
          <button
            onClick={() => {
              const next = !muted;
              sound.muted = next;
              setMuted(next);
            }}
            className="px-1.5 py-1 text-[11px] bg-[#0b142b] border border-cyan-500/25 cursor-pointer"
          >
            {muted ? '🔇' : '🔊'}
          </button>
        </div>
      </header>

      {/* Main Orbital Viewport */}
      <main className="relative flex-1 flex items-center justify-center overflow-hidden p-1.5 sm:p-2.5">
        <div className="relative w-full h-full max-w-[960px] max-h-[600px] aspect-[16/10] overflow-hidden border border-cyan-500/30 shadow-[0_0_40px_rgba(6,182,212,0.12)] bg-[#040712]">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            className="w-full h-full block cursor-crosshair"
          />

          {/* Top-left HUD telemetry readout */}
          <div className="absolute top-2.5 left-3 pointer-events-none flex flex-col gap-0.5">
            <div className="text-xs font-bold tracking-wider uppercase text-cyan-200">
              {activeSystem.name}
            </div>
            <div className="text-[10px] text-slate-400">
              {modal === 'forge'
                ? forgeTesting
                  ? 'TEST MODE // LAND 1 PROOF SHOT'
                  : 'TAP VIEWPORT TO PLACE BODY'
                : `${activeSystem.subtitle.toUpperCase()} // PAR ${activeSystem.parAU} AU`}
            </div>
          </div>

          {/* Top-right Crowd Orbits toggle */}
          {modal !== 'forge' && (
            <div className="absolute top-2.5 right-3 flex items-center gap-1.5">
              <button
                onClick={() => setShowGhosts((v) => !v)}
                className={`px-2.5 py-1 text-[10px] font-bold tracking-wider uppercase border transition cursor-pointer ${
                  showGhosts
                    ? 'bg-amber-400/20 border-amber-300 text-amber-200'
                    : 'bg-[#070d1f]/80 border-cyan-500/30 text-cyan-200 hover:border-cyan-300'
                }`}
              >
                {showGhosts ? `✦ CROWD ORBITS [${ghostTrails.length}]` : '✦ CROWD ORBITS'}
              </button>
            </div>
          )}

          {/* Live Aim Telemetry Pill */}
          {aimHud && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 bg-[#070d1f]/90 border border-orange-400/70 text-[11px] text-orange-200 pointer-events-none">
              HDG {aimHud.deg}° // Δv {aimHud.powerPct}%
            </div>
          )}

          {/* First-time hint */}
          {!flightActive && !lastSim && !aimHud && modal !== 'forge' && attempts === 0 && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 bg-[#070d1f]/85 border border-cyan-500/35 text-[11px] text-cyan-100 pointer-events-none">
              DRAG BACK ANYWHERE & RELEASE • STUCK? TAP 💡 HINT
            </div>
          )}

          {/* Bottom Flight Deck: Micro-Nudge Controls + Result Readout */}
          {lastSim && !flightActive && modal !== 'forge' && (
            <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#070d1f]/92 border border-cyan-500/40 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <div className="text-base">
                  {lastSim.docked
                    ? '⭐'.repeat(lastSim.starCount) + '☆'.repeat(3 - lastSim.starCount)
                    : '💥'}
                </div>
                <div>
                  <div className="text-xs font-bold text-white">
                    {lastSim.docked
                      ? `DOCKED // +${lastSim.score} PTS`
                      : lastSim.outcome === 'crashed_planet'
                        ? 'GRAVITY CAPTURE — NUDGE ANGLE OR Δv'
                        : lastSim.outcome === 'crashed_asteroid'
                          ? 'ASTEROID IMPACT — ADJUST VECTOR'
                          : 'ESCAPED ORBIT — LOWER Δv OR AIM CLOSER'}
                  </div>
                  <div className="text-[10px] text-cyan-200/80">
                    {lastLaunch
                      ? `LAST: ${Math.round(((-lastLaunch.angle * 180) / Math.PI + 360) % 360)}° @ ${Math.round(lastLaunch.power * 100)}% Δv`
                      : `${lastSim.pathAU} AU`}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {lastLaunch && (
                  <>
                    <button
                      onClick={() => nudgeAndFire(-2, 0)}
                      className="px-2 py-1 text-[11px] font-bold bg-[#0c1833] hover:bg-cyan-900 border border-cyan-500/35 text-cyan-200 cursor-pointer"
                      title="Nudge angle -2° and refire"
                    >
                      ◀ -2°
                    </button>
                    <button
                      onClick={() => nudgeAndFire(2, 0)}
                      className="px-2 py-1 text-[11px] font-bold bg-[#0c1833] hover:bg-cyan-900 border border-cyan-500/35 text-cyan-200 cursor-pointer"
                      title="Nudge angle +2° and refire"
                    >
                      +2° ▶
                    </button>
                    <button
                      onClick={() => nudgeAndFire(0, -0.04)}
                      className="px-2 py-1 text-[11px] font-bold bg-[#0c1833] hover:bg-cyan-900 border border-cyan-500/35 text-orange-200 cursor-pointer"
                      title="Decrease thrust 4% and refire"
                    >
                      -Δv
                    </button>
                    <button
                      onClick={() => nudgeAndFire(0, 0.04)}
                      className="px-2 py-1 text-[11px] font-bold bg-[#0c1833] hover:bg-cyan-900 border border-cyan-500/35 text-orange-200 cursor-pointer"
                      title="Increase thrust 4% and refire"
                    >
                      +Δv
                    </button>
                  </>
                )}
                {lastSim.docked && !isCustom && roundIndex < 2 && (
                  <button
                    onClick={() => selectRound(Math.min(2, roundIndex + 1))}
                    className="ml-1 px-3 py-1 text-[11px] font-black bg-cyan-400 hover:bg-cyan-300 text-slate-950 cursor-pointer"
                  >
                    NEXT SYS →
                  </button>
                )}
                {lastSim.docked && (isCustom || roundIndex === 2 || allDocked) && (
                  <button
                    onClick={() => setModal('debrief')}
                    className="ml-1 px-3 py-1 text-[11px] font-black bg-emerald-400 hover:bg-emerald-300 text-slate-950 cursor-pointer"
                  >
                    DEBRIEF →
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Forge Bottom Toolbar */}
      {modal === 'forge' && (
        <div className="px-3 py-2.5 bg-slate-950/90 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 z-20">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['gas', '🪐 Gas'],
                ['ice', '❄️ Ice'],
                ['blackhole', '🕳️ Singularity'],
                ['rocky', '🪨 Rocky'],
                ['star', '⭐ Star'],
                ['launch', '🚀 Launch'],
                ['wormhole', '🌀 Wormhole'],
                ['erase', '🗑️ Erase'],
              ] as [ForgeTool, string][]
            ).map(([tool, label]) => (
              <button
                key={tool}
                onClick={() => {
                  setForgeTesting(false);
                  setForgeTool(tool);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer ${
                  !forgeTesting && forgeTool === tool
                    ? 'bg-purple-500/40 border-purple-300 text-white'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              value={forgeSystem.name}
              onChange={(e) => setForgeSystem((s) => ({ ...s, name: e.target.value }))}
              maxLength={36}
              placeholder="System Name"
              className="px-2.5 py-1 rounded-lg text-xs bg-white/10 border border-white/15 text-white w-36 focus:outline-none focus:border-purple-400"
            />
            <select
              value={forgeSystem.biome}
              onChange={(e) =>
                setForgeSystem((s) => ({ ...s, biome: e.target.value as BiomeId }))
              }
              className="px-2 py-1 rounded-lg text-xs bg-slate-900 border border-white/15 text-white"
            >
              {Object.values(BIOMES).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                resetRoundVisuals();
                setForgeTesting((t) => !t);
              }}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                forgeTesting
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {forgeTesting ? 'Editing...' : '🎯 Test & Verify'}
            </button>
            <button
              disabled={!forgeProof || forgePublishing}
              onClick={handlePublishForge}
              className={`px-3.5 py-1 rounded-lg text-xs font-bold transition ${
                forgeProof && !forgePublishing
                  ? 'bg-gradient-to-r from-[#ff4500] to-[#ff7a29] text-white cursor-pointer'
                  : 'bg-white/10 text-slate-500 cursor-not-allowed'
              }`}
            >
              {forgePublishing ? 'Publishing...' : 'Publish to Subreddit →'}
            </button>
          </div>
        </div>
      )}

      {/* Mission Debrief & Leaderboard Modal */}
      {modal === 'debrief' && (
        <div className="absolute inset-0 z-30 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0e1329] border border-white/15 p-5 shadow-2xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black tracking-wide text-white">
                  {isCustom ? 'System Debrief' : `APOAPSIS #${init.mission?.dayNumber} Debrief`}
                </h2>
                <p className="text-xs text-slate-400">
                  Pilot u/{init.username} • 🔥 {init.streak}d streak
                </p>
              </div>
              <button
                onClick={() => setModal('none')}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-white/5 border border-white/10 p-2.5">
                <div className="text-[11px] text-slate-400">SCORE</div>
                <div className="text-lg font-black text-white">{totalScore}</div>
              </div>
              <div className="rounded-xl bg-white/5 border border-white/10 p-2.5">
                <div className="text-[11px] text-slate-400">STARS</div>
                <div className="text-lg font-black text-amber-300">
                  {totalStars}/{isCustom ? 3 : 9} ⭐
                </div>
              </div>
              <div className="rounded-xl bg-white/5 border border-white/10 p-2.5">
                <div className="text-[11px] text-slate-400">STREAK</div>
                <div className="text-lg font-black text-orange-400">🔥 {init.streak}d</div>
              </div>
            </div>

            {/* Subreddit Leaderboard */}
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                Subreddit Podium
              </div>
              <div className="flex flex-col gap-1.5">
                {init.leaderboard.slice(0, 6).map((entry) => (
                  <div
                    key={entry.username}
                    className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs border ${
                      entry.username === init.username
                        ? 'bg-orange-500/20 border-orange-400/50 text-white'
                        : 'bg-white/5 border-white/10 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-black w-5 text-amber-300">#{entry.rank}</span>
                      {entry.snoovatarUrl ? (
                        <img
                          src={entry.snoovatarUrl}
                          alt=""
                          className="w-6 h-6 rounded-full bg-white/10 object-cover"
                        />
                      ) : (
                        <span className="w-6 h-6 rounded-full bg-white/10 flex items-center justify-center text-[11px]">
                          🚀
                        </span>
                      )}
                      <span className="font-semibold truncate">{entry.username}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-amber-300">{entry.totalStars}★</span>
                      <span className="font-bold">{entry.totalScore}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Share Actions */}
            <div className="flex flex-col gap-2">
              <button
                disabled={sharing}
                onClick={handleShareComment}
                className="w-full py-2.5 rounded-xl font-bold text-sm text-white bg-gradient-to-r from-[#ff4500] to-[#ff7a29] hover:opacity-95 cursor-pointer"
              >
                {sharing ? 'Posting...' : '💬 Post Scorecard to Comments'}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={handleCopyScorecard}
                  className="py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 border border-white/15 cursor-pointer"
                >
                  📋 Copy Card
                </button>
                <button
                  onClick={() => {
                    setForgeTesting(false);
                    setForgeProof(null);
                    resetRoundVisuals();
                    setModal('forge');
                  }}
                  className="py-2 rounded-xl text-xs font-bold bg-purple-500/25 hover:bg-purple-500/40 border border-purple-400/40 text-purple-100 cursor-pointer"
                >
                  🌌 Forge a System
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Past 7 Days Archive Modal */}
      {modal === 'archive' && (
        <div className="absolute inset-0 z-30 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#0e1329] border border-white/15 p-5 shadow-2xl flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-black text-white">📅 Past Daily Missions</h2>
              <button
                onClick={() => setModal('none')}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex flex-col gap-1.5">
              {init.recentDates.map((d, idx) => {
                const m = getDailyMission(d);
                const selected = init.mission?.date === d;
                return (
                  <button
                    key={d}
                    onClick={() => {
                      setModal('none');
                      void loadMission(d);
                    }}
                    className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs border cursor-pointer transition ${
                      selected
                        ? 'bg-orange-500/25 border-orange-400/60 text-white'
                        : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <span className="font-bold">
                      Day #{m.dayNumber} {idx === 0 ? '(Today)' : ''}
                    </span>
                    <span className="text-slate-400">
                      {BIOMES[m.biome].name} • {d}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-slate-900/95 border border-orange-400/50 text-xs font-semibold text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
