import type { LaunchVector, SimResult, SystemDef, Vec2 } from './types';

export const WORLD_WIDTH = 800;
export const WORLD_HEIGHT = 500;
export const PROBE_RADIUS = 6;
export const GRAVITY_G = 145000;
export const SOFTENING_SQ = 180;
export const MIN_LAUNCH_SPEED = 115;
export const MAX_LAUNCH_SPEED = 365;
export const FIXED_DT = 1 / 120;
export const MAX_SIM_STEPS = 780; // 6.5 seconds of flight
export const OOB_MARGIN = 110;

export function clampPower(power: number): number {
  if (!Number.isFinite(power)) return 0.5;
  return Math.max(0.12, Math.min(1.0, power));
}

export function launchVelocity(launch: LaunchVector): Vec2 {
  const p = clampPower(launch.power);
  const speed = MIN_LAUNCH_SPEED + p * (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED);
  return {
    x: Math.cos(launch.angle) * speed,
    y: Math.sin(launch.angle) * speed,
  };
}

function accelerationAt(x: number, y: number, system: SystemDef): Vec2 {
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < system.planets.length; i++) {
    const p = system.planets[i]!;
    const dx = p.x - x;
    const dy = p.y - y;
    const distSq = dx * dx + dy * dy + SOFTENING_SQ;
    const dist = Math.sqrt(distSq);
    const force = (GRAVITY_G * p.mass) / (distSq * dist);
    ax += dx * force;
    ay += dy * force;
  }
  return { x: ax, y: ay };
}

/**
 * Deterministic 4th-order Runge-Kutta (RK4) orbital flight simulation.
 * Identical on client and server for anti-cheat verification & 16-byte Redis ghost replays.
 */
export function simulateOrbit(
  system: SystemDef,
  launch: LaunchVector,
  options?: { maxSteps?: number; sampleEvery?: number; attempts?: number }
): SimResult {
  const maxSteps = options?.maxSteps ?? MAX_SIM_STEPS;
  const sampleEvery = options?.sampleEvery ?? 2;
  const attempts = Math.max(1, options?.attempts ?? 1);

  let x = system.launch.x;
  let y = system.launch.y;
  const v0 = launchVelocity(launch);
  let vx = v0.x;
  let vy = v0.y;

  const points: Vec2[] = [{ x, y }];
  const collectedSet = new Set<number>();
  let pathLengthPx = 0;
  let outcome: SimResult['outcome'] = 'timeout';
  let impactPoint: Vec2 | undefined;
  let step: number;

  for (step = 1; step <= maxSteps; step++) {
    const prevX = x;
    const prevY = y;

    // RK4 integration
    const a1 = accelerationAt(x, y, system);
    const k1vx = a1.x;
    const k1vy = a1.y;
    const k1x = vx;
    const k1y = vy;

    const x2 = x + 0.5 * FIXED_DT * k1x;
    const y2 = y + 0.5 * FIXED_DT * k1y;
    const vx2 = vx + 0.5 * FIXED_DT * k1vx;
    const vy2 = vy + 0.5 * FIXED_DT * k1vy;
    const a2 = accelerationAt(x2, y2, system);

    const x3 = x + 0.5 * FIXED_DT * vx2;
    const y3 = y + 0.5 * FIXED_DT * vy2;
    const vx3 = vx + 0.5 * FIXED_DT * a2.x;
    const vy3 = vy + 0.5 * FIXED_DT * a2.y;
    const a3 = accelerationAt(x3, y3, system);

    const x4 = x + FIXED_DT * vx3;
    const y4 = y + FIXED_DT * vy3;
    const vx4 = vx + FIXED_DT * a3.x;
    const vy4 = vy + FIXED_DT * a3.y;
    const a4 = accelerationAt(x4, y4, system);

    x += (FIXED_DT / 6) * (k1x + 2 * vx2 + 2 * vx3 + vx4);
    y += (FIXED_DT / 6) * (k1y + 2 * vy2 + 2 * vy3 + vy4);
    vx += (FIXED_DT / 6) * (k1vx + 2 * a2.x + 2 * a3.x + a4.x);
    vy += (FIXED_DT / 6) * (k1vy + 2 * a2.y + 2 * a3.y + a4.y);

    const segLen = Math.hypot(x - prevX, y - prevY);
    pathLengthPx += segLen;

    if (step % sampleEvery === 0) {
      points.push({ x, y });
    }

    // Check star gate pickups
    for (let i = 0; i < system.stars.length; i++) {
      if (collectedSet.has(i)) continue;
      const st = system.stars[i]!;
      const hitR = st.radius + PROBE_RADIUS + 4;
      if ((x - st.x) * (x - st.x) + (y - st.y) * (y - st.y) <= hitR * hitR) {
        collectedSet.add(i);
      }
    }

    // Check wormhole dock
    const wh = system.wormhole;
    const dockR = wh.radius + PROBE_RADIUS;
    if ((x - wh.x) * (x - wh.x) + (y - wh.y) * (y - wh.y) <= dockR * dockR) {
      outcome = 'docked';
      impactPoint = { x: wh.x, y: wh.y };
      points.push({ x: wh.x, y: wh.y });
      break;
    }

    // Check planet collisions
    let hitPlanet = false;
    for (let i = 0; i < system.planets.length; i++) {
      const p = system.planets[i]!;
      const collR = p.radius + PROBE_RADIUS - 1;
      if ((x - p.x) * (x - p.x) + (y - p.y) * (y - p.y) <= collR * collR) {
        outcome = 'crashed_planet';
        impactPoint = { x, y };
        points.push({ x, y });
        hitPlanet = true;
        break;
      }
    }
    if (hitPlanet) break;

    // Check asteroid collisions
    let hitAsteroid = false;
    for (let i = 0; i < system.asteroids.length; i++) {
      const ast = system.asteroids[i]!;
      const collR = ast.radius + PROBE_RADIUS - 1;
      if ((x - ast.x) * (x - ast.x) + (y - ast.y) * (y - ast.y) <= collR * collR) {
        outcome = 'crashed_asteroid';
        impactPoint = { x, y };
        points.push({ x, y });
        hitAsteroid = true;
        break;
      }
    }
    if (hitAsteroid) break;

    // Check out of bounds
    if (
      x < -OOB_MARGIN ||
      x > WORLD_WIDTH + OOB_MARGIN ||
      y < -OOB_MARGIN ||
      y > WORLD_HEIGHT + OOB_MARGIN
    ) {
      outcome = 'lost_in_space';
      impactPoint = { x, y };
      points.push({ x, y });
      break;
    }
  }

  const starsCollected = Array.from(collectedSet).sort((a, b) => a - b);
  const pathAU = Math.round((pathLengthPx / 320) * 100) / 100;
  const docked = outcome === 'docked';

  let score = 0;
  if (docked) {
    const baseDock = 1000;
    const starBonus = starsCollected.length * 300;
    const efficiencyRatio = Math.max(0, Math.min(1, system.parAU / Math.max(0.4, pathAU)));
    const efficiencyBonus = Math.round(efficiencyRatio * 250);
    const fuelBonus = Math.round((1 - clampPower(launch.power)) * 100);
    const attemptBonus = attempts === 1 ? 150 : attempts === 2 ? 75 : attempts === 3 ? 25 : 0;
    score = baseDock + starBonus + efficiencyBonus + fuelBonus + attemptBonus;
  }

  return {
    outcome,
    docked,
    starsCollected,
    starCount: starsCollected.length,
    pathLengthPx,
    pathAU,
    steps: step,
    score,
    points,
    impactPoint,
  };
}

/**
 * Generates the short predictive aim preview (first ~35% of orbital curve)
 * so players feel the gravitational pull immediately while still reading the back half.
 */
export function predictAimCurve(system: SystemDef, launch: LaunchVector): Vec2[] {
  const sim = simulateOrbit(system, launch, { maxSteps: 145, sampleEvery: 3 });
  return sim.points;
}
