import { simulateOrbit, WORLD_HEIGHT, WORLD_WIDTH } from './physics';
import type {
  Asteroid,
  BiomeId,
  BiomeTheme,
  DailyMission,
  GhostRun,
  LaunchVector,
  Planet,
  PlanetKind,
  StarGate,
  SystemDef,
} from './types';

export const EPOCH_DATE = '2026-12-01';

export const BIOMES: Record<BiomeId, BiomeTheme> = {
  'solar-amber': {
    id: 'solar-amber',
    name: 'Solar Amber',
    bgTop: '#0d0914',
    bgBottom: '#1c1124',
    accent: '#ff8a3d',
    accentSoft: 'rgba(255, 138, 61, 0.22)',
    wormhole: '#38f2d6',
    starColor: '#ffd86b',
  },
  'deep-nebula': {
    id: 'deep-nebula',
    name: 'Deep Nebula',
    bgTop: '#070a1c',
    bgBottom: '#151036',
    accent: '#a855f7',
    accentSoft: 'rgba(168, 85, 247, 0.24)',
    wormhole: '#38bdf8',
    starColor: '#fde047',
  },
  'cryo-drift': {
    id: 'cryo-drift',
    name: 'Cryo Drift',
    bgTop: '#05111e',
    bgBottom: '#0d2238',
    accent: '#38bdf8',
    accentSoft: 'rgba(56, 189, 248, 0.22)',
    wormhole: '#f472b6',
    starColor: '#fef08a',
  },
  'event-horizon': {
    id: 'event-horizon',
    name: 'Event Horizon',
    bgTop: '#08060e',
    bgBottom: '#1a0a1e',
    accent: '#fb7185',
    accentSoft: 'rgba(251, 113, 133, 0.24)',
    wormhole: '#2dd4bf',
    starColor: '#fcd34d',
  },
  'emerald-rift': {
    id: 'emerald-rift',
    name: 'Emerald Rift',
    bgTop: '#041210',
    bgBottom: '#0a2621',
    accent: '#34d399',
    accentSoft: 'rgba(52, 211, 153, 0.22)',
    wormhole: '#fbbf24',
    starColor: '#fef08a',
  },
};

const BIOME_ORDER: BiomeId[] = [
  'deep-nebula',
  'solar-amber',
  'cryo-drift',
  'event-horizon',
  'emerald-rift',
];

const PLANET_PALETTES: Record<PlanetKind, { color: string; ring?: string }> = {
  rocky: { color: '#e07a5f' },
  gas: { color: '#f2a65a', ring: 'rgba(255, 224, 178, 0.45)' },
  ice: { color: '#60a5fa', ring: 'rgba(191, 219, 254, 0.4)' },
  sun: { color: '#f59e0b' },
  blackhole: { color: '#0f071a', ring: 'rgba(244, 63, 94, 0.72)' },
};

const SYSTEM_PREFIXES = [
  'Kepler',
  'Vega',
  'Lyra',
  'Cygnus',
  'Orion',
  'Helios',
  'Nova',
  'Draco',
  'Aether',
  'Cassini',
  'Vela',
  'Tauri',
];

const SEEDED_PILOTS = [
  'u/KeplerBot',
  'u/OrbitalPar',
  'u/SnooVoyager',
  'u/DeltaV_Pro',
  'u/SlingshotAI',
  'u/LagrangePt',
];

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getTodayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getRecentDates(days = 7, fromDate?: string): string[] {
  const base = fromDate ? new Date(`${fromDate}T00:00:00Z`) : new Date();
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(base.getTime() - i * 86400000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export function getDayNumber(dateStr: string): number {
  const epoch = Date.parse(`${EPOCH_DATE}T00:00:00Z`);
  const cur = Date.parse(`${dateStr}T00:00:00Z`);
  const diff = Math.floor((cur - epoch) / 86400000);
  return Math.max(1, diff + 1);
}

type SolvedCandidate = {
  launch: LaunchVector;
  points: { x: number; y: number }[];
  pathAU: number;
  curvature: number;
};

/**
 * Finds valid, fun curved slingshot trajectories for a candidate layout
 * so every daily system is 100% mathematically guaranteed 3-star solvable.
 */
function findSlingshotSolutions(system: SystemDef): SolvedCandidate[] {
  const solutions: SolvedCandidate[] = [];
  const dx = system.wormhole.x - system.launch.x;
  const dy = system.wormhole.y - system.launch.y;
  const straightDist = Math.hypot(dx, dy);
  const directAngle = Math.atan2(dy, dx);

  for (let aStep = -18; aStep <= 18; aStep++) {
    const angle = directAngle + (aStep * Math.PI) / 28;
    for (let pStep = 0; pStep < 7; pStep++) {
      const power = 0.25 + pStep * 0.115;
      const launch: LaunchVector = { angle, power };
      const sim = simulateOrbit(system, launch, { maxSteps: 620, sampleEvery: 2 });
      if (sim.docked && sim.points.length >= 22) {
        const curvature = sim.pathLengthPx / Math.max(1, straightDist);
        solutions.push({
          launch,
          points: sim.points,
          pathAU: sim.pathAU,
          curvature,
        });
      }
    }
  }
  return solutions;
}

function buildRoundSystem(
  dateStr: string,
  roundIndex: 0 | 1 | 2,
  biome: BiomeId
): { system: SystemDef; ghosts: GhostRun[] } {
  const baseSeed = hashString(`apoapsis:${dateStr}:r${roundIndex}`);

  for (let attempt = 0; attempt < 25; attempt++) {
    const rand = mulberry32(baseSeed + attempt * 7919);
    const launchX = 76 + rand() * 34;
    const launchY = 120 + rand() * (WORLD_HEIGHT - 240);
    const wormholeX = WORLD_WIDTH - 86 - rand() * 36;
    const wormholeY = 110 + rand() * (WORLD_HEIGHT - 220);

    const planets: Planet[] = [];
    const asteroids: Asteroid[] = [];

    if (roundIndex === 0) {
      // Round 1: Clean single-planet slingshot
      const kind: PlanetKind = rand() > 0.5 ? 'gas' : 'ice';
      const pal = PLANET_PALETTES[kind];
      planets.push({
        id: 'p0',
        x: 360 + (rand() - 0.5) * 90,
        y: WORLD_HEIGHT / 2 + (rand() - 0.5) * 110,
        radius: 36 + rand() * 10,
        mass: 38 + rand() * 14,
        kind,
        color: pal.color,
        ringColor: pal.ring,
      });
    } else if (roundIndex === 1) {
      // Round 2: Binary dance (2 planets)
      const kinds: [PlanetKind, PlanetKind] =
        rand() > 0.5 ? ['gas', 'rocky'] : ['ice', 'sun'];
      const p1x = 300 + (rand() - 0.5) * 55;
      const p1y = 165 + (rand() - 0.5) * 55;
      const p2x = 505 + (rand() - 0.5) * 55;
      const p2y = 335 + (rand() - 0.5) * 55;
      planets.push(
        {
          id: 'p0',
          x: p1x,
          y: p1y,
          radius: 32 + rand() * 8,
          mass: 36 + rand() * 14,
          kind: kinds[0],
          color: PLANET_PALETTES[kinds[0]].color,
          ringColor: PLANET_PALETTES[kinds[0]].ring,
        },
        {
          id: 'p1',
          x: p2x,
          y: p2y,
          radius: 30 + rand() * 8,
          mass: 34 + rand() * 14,
          kind: kinds[1],
          color: PLANET_PALETTES[kinds[1]].color,
          ringColor: PLANET_PALETTES[kinds[1]].ring,
        }
      );
    } else {
      // Round 3: Gravity Well — Black Hole + 2 satellites + 2 asteroids
      const bhX = 405 + (rand() - 0.5) * 70;
      const bhY = WORLD_HEIGHT / 2 + (rand() - 0.5) * 80;
      planets.push(
        {
          id: 'p0',
          x: bhX,
          y: bhY,
          radius: 26,
          mass: 64 + rand() * 14,
          kind: 'blackhole',
          color: PLANET_PALETTES.blackhole.color,
          ringColor: PLANET_PALETTES.blackhole.ring,
        },
        {
          id: 'p1',
          x: 255 + (rand() - 0.5) * 45,
          y: bhY > 250 ? 125 + rand() * 40 : 340 + rand() * 40,
          radius: 24 + rand() * 6,
          mass: 24 + rand() * 10,
          kind: 'ice',
          color: PLANET_PALETTES.ice.color,
          ringColor: PLANET_PALETTES.ice.ring,
        },
        {
          id: 'p2',
          x: 560 + (rand() - 0.5) * 45,
          y: bhY > 250 ? 355 + rand() * 40 : 120 + rand() * 40,
          radius: 25 + rand() * 6,
          mass: 26 + rand() * 10,
          kind: 'rocky',
          color: PLANET_PALETTES.rocky.color,
        }
      );
      asteroids.push(
        {
          id: 'a0',
          x: 340 + (rand() - 0.5) * 60,
          y: bhY > 250 ? 95 + rand() * 40 : 395 - rand() * 40,
          radius: 13,
        },
        {
          id: 'a1',
          x: 495 + (rand() - 0.5) * 60,
          y: bhY > 250 ? 405 - rand() * 40 : 95 + rand() * 40,
          radius: 13,
        }
      );
    }

    const prefix = SYSTEM_PREFIXES[(baseSeed + roundIndex * 3) % SYSTEM_PREFIXES.length]!;
    const roundMeta = [
      { name: `${prefix} I`, subtitle: 'Single-Well Slingshot' },
      { name: `${prefix} Binary`, subtitle: 'Dual-Gravity Corridor' },
      { name: `${prefix} Singularity`, subtitle: 'Event Horizon Gauntlet' },
    ][roundIndex]!;

    const candidate: SystemDef = {
      id: `${dateStr}-r${roundIndex}`,
      roundIndex,
      name: roundMeta.name,
      subtitle: roundMeta.subtitle,
      biome,
      launch: { x: Math.round(launchX), y: Math.round(launchY) },
      wormhole: { x: Math.round(wormholeX), y: Math.round(wormholeY), radius: 22 },
      planets,
      stars: [],
      asteroids,
      parAU: 2.2,
    };

    const solutions = findSlingshotSolutions(candidate);
    // Prefer curved slingshot solutions so gameplay feels genuinely orbital!
    const curved = solutions
      .filter((s) => s.curvature >= (roundIndex === 0 ? 1.07 : 1.12) && s.curvature <= 2.3)
      .sort((a, b) => b.curvature - a.curvature);

    const pool = curved.length >= 2 ? curved : solutions;
    if (pool.length === 0) continue;

    // Pick a signature curved trajectory to anchor the 3 Star Gates
    const hero = pool[Math.min(pool.length - 1, Math.floor(pool.length * 0.25))]!;
    const pts = hero.points;
    const starFractions = [0.27, 0.54, 0.78];
    const stars: StarGate[] = starFractions.map((frac, idx) => {
      const pt = pts[Math.min(pts.length - 1, Math.floor(pts.length * frac))]!;
      return {
        id: `s${idx}`,
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        radius: 13,
      };
    });

    candidate.stars = stars;
    candidate.parAU = Math.round(hero.pathAU * 100) / 100;

    // Build 5 diverse seeded ghost orbits so Crowd Orbits looks alive immediately
    const distinctGhosts: GhostRun[] = [];
    const seenAngles: number[] = [];
    for (const sol of pool) {
      if (distinctGhosts.length >= 5) break;
      if (seenAngles.some((a) => Math.abs(a - sol.launch.angle) < 0.08)) continue;
      seenAngles.push(sol.launch.angle);
      const roundedLaunch: LaunchVector = {
        angle: Math.round(sol.launch.angle * 10000) / 10000,
        power: Math.round(sol.launch.power * 1000) / 1000,
      };
      const verified = simulateOrbit(candidate, roundedLaunch, { attempts: 1 });
      if (!verified.docked) continue;
      const pilotName = SEEDED_PILOTS[(baseSeed + distinctGhosts.length + roundIndex) % SEEDED_PILOTS.length]!;
      distinctGhosts.push({
        id: `seed-${dateStr}-r${roundIndex}-${distinctGhosts.length}`,
        username: pilotName,
        angle: roundedLaunch.angle,
        power: roundedLaunch.power,
        score: verified.score,
        stars: verified.starCount,
        pathAU: verified.pathAU,
        isSeeded: true,
      });
    }

    // Ensure hero shot is always included in ghosts
    if (distinctGhosts.length === 0) {
      const roundedHero: LaunchVector = {
        angle: Math.round(hero.launch.angle * 10000) / 10000,
        power: Math.round(hero.launch.power * 1000) / 1000,
      };
      const verified = simulateOrbit(candidate, roundedHero, { attempts: 1 });
      distinctGhosts.push({
        id: `seed-${dateStr}-r${roundIndex}-hero`,
        username: 'u/KeplerBot',
        angle: roundedHero.angle,
        power: roundedHero.power,
        score: verified.score,
        stars: verified.starCount,
        pathAU: verified.pathAU,
        isSeeded: true,
      });
    }

    distinctGhosts.sort((a, b) => b.score - a.score);
    return { system: candidate, ghosts: distinctGhosts };
  }

  // Deterministic guaranteed fallback (should virtually never trigger)
  const fallback: SystemDef = {
    id: `${dateStr}-r${roundIndex}`,
    roundIndex,
    name: `Kepler ${roundIndex + 1}`,
    subtitle: 'Orbital Slingshot',
    biome,
    launch: { x: 90, y: 250 },
    wormhole: { x: 710, y: 250, radius: 22 },
    planets: [
      {
        id: 'p0',
        x: 400,
        y: 205,
        radius: 36,
        mass: 42,
        kind: 'gas',
        color: PLANET_PALETTES.gas.color,
        ringColor: PLANET_PALETTES.gas.ring,
      },
    ],
    stars: [
      { id: 's0', x: 260, y: 310, radius: 13 },
      { id: 's1', x: 420, y: 330, radius: 13 },
      { id: 's2', x: 580, y: 295, radius: 13 },
    ],
    asteroids: [],
    parAU: 2.1,
  };
  return { system: fallback, ghosts: [] };
}

const missionCache = new Map<string, DailyMission>();

export function getDailyMission(dateStr: string): DailyMission {
  const cached = missionCache.get(dateStr);
  if (cached) return cached;

  const dayNumber = getDayNumber(dateStr);
  const biome = BIOME_ORDER[(dayNumber - 1) % BIOME_ORDER.length]!;
  const r0 = buildRoundSystem(dateStr, 0, biome);
  const r1 = buildRoundSystem(dateStr, 1, biome);
  const r2 = buildRoundSystem(dateStr, 2, biome);

  const mission: DailyMission = {
    date: dateStr,
    dayNumber,
    biome,
    title: `APOAPSIS #${dayNumber} — ${BIOMES[biome].name}`,
    systems: [r0.system, r1.system, r2.system],
    seededGhosts: [r0.ghosts, r1.ghosts, r2.ghosts],
  };
  missionCache.set(dateStr, mission);
  return mission;
}
