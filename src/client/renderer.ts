import { BIOMES } from '../shared/levels';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../shared/physics';
import type { GhostRun, LaunchVector, SystemDef, Vec2 } from '../shared/types';

export type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
};

export type GhostTrail = {
  ghost: GhostRun;
  points: Vec2[];
  color: string;
  isLeader: boolean;
};

export type RenderState = {
  system: SystemDef;
  timeSec: number;
  probePos?: Vec2 | undefined;
  probeVelAngle?: number | undefined;
  activeTrail: Vec2[];
  lastTrail?: Vec2[] | undefined;
  collectedStars: Set<number>;
  aimLaunch?: LaunchVector | null | undefined;
  aimPreview?: Vec2[] | undefined;
  hintConeAngle?: number | null | undefined;
  hintTrajectory?: Vec2[] | undefined;
  ghostTrails?: GhostTrail[] | undefined;
  showGhosts?: boolean | undefined;
  particles: Particle[];
  forgeSelected?: string | null | undefined;
};

const BG_STARS = Array.from({ length: 95 }, (_, i) => {
  const s = Math.sin(i * 12.9898) * 43758.5453;
  const r1 = s - Math.floor(s);
  const s2 = Math.sin(i * 78.233 + 1.3) * 43758.5453;
  const r2 = s2 - Math.floor(s2);
  const s3 = Math.sin(i * 45.164 + 7.1) * 43758.5453;
  const r3 = s3 - Math.floor(s3);
  return {
    x: r1 * WORLD_WIDTH,
    y: r2 * WORLD_HEIGHT,
    size: 0.7 + r3 * 1.6,
    phase: r1 * Math.PI * 2,
  };
});

export const GHOST_COLORS = [
  '#fbbf24', // #1 leader gold
  '#38bdf8',
  '#c084fc',
  '#34d399',
  '#fb7185',
  '#60a5fa',
  '#f472b6',
];

export function renderSystem(ctx: CanvasRenderingContext2D, state: RenderState) {
  const { system, timeSec } = state;
  const theme = BIOMES[system.biome];

  // 1. Deep cosmic gradient backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
  bg.addColorStop(0, theme.bgTop);
  bg.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // Subtle nebula glow behind center
  const neb = ctx.createRadialGradient(
    WORLD_WIDTH * 0.52,
    WORLD_HEIGHT * 0.48,
    30,
    WORLD_WIDTH * 0.52,
    WORLD_HEIGHT * 0.48,
    380
  );
  neb.addColorStop(0, theme.accentSoft);
  neb.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = neb;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // 2. Twinkling background starfield
  for (let i = 0; i < BG_STARS.length; i++) {
    const st = BG_STARS[i]!;
    const alpha = 0.28 + 0.52 * (0.5 + 0.5 * Math.sin(timeSec * 1.8 + st.phase));
    ctx.fillStyle = `rgba(241, 245, 249, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(st.x, st.y, st.size, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2b. Subtle NASA telemetry coordinate grid
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.05)';
  ctx.lineWidth = 1;
  for (let gx = 80; gx < WORLD_WIDTH; gx += 80) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, WORLD_HEIGHT);
    ctx.stroke();
  }
  for (let gy = 80; gy < WORLD_HEIGHT; gy += 80) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(WORLD_WIDTH, gy);
    ctx.stroke();
  }
  ctx.restore();

  // 2c. Previous attempt faint dashed reference trail (so players can adjust!)
  if (state.lastTrail && state.lastTrail.length > 1) {
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(state.lastTrail[0]!.x, state.lastTrail[0]!.y);
    for (let i = 1; i < state.lastTrail.length; i++) {
      ctx.lineTo(state.lastTrail[i]!.x, state.lastTrail[i]!.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 2d. Hint Stage 1 (Launch Cone) & Stage 2 (Full Guided Trajectory)
  if (state.hintConeAngle !== null && state.hintConeAngle !== undefined) {
    const lp = system.launch;
    ctx.save();
    ctx.translate(lp.x, lp.y);
    const spread = 0.16;
    const grad = ctx.createRadialGradient(0, 0, 12, 0, 0, 150);
    grad.addColorStop(0, 'rgba(56, 242, 214, 0.35)');
    grad.addColorStop(1, 'rgba(56, 242, 214, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 150, state.hintConeAngle - spread, state.hintConeAngle + spread);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  if (state.hintTrajectory && state.hintTrajectory.length > 1) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 242, 214, 0.58)';
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 6]);
    ctx.beginPath();
    ctx.moveTo(state.hintTrajectory[0]!.x, state.hintTrajectory[0]!.y);
    for (let i = 1; i < state.hintTrajectory.length; i++) {
      ctx.lineTo(state.hintTrajectory[i]!.x, state.hintTrajectory[i]!.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 3. Crowd Ghost Orbits overlay (translucent glowing orbital ribbons)
  if (state.showGhosts && state.ghostTrails && state.ghostTrails.length > 0) {
    ctx.save();
    for (let i = state.ghostTrails.length - 1; i >= 0; i--) {
      const gt = state.ghostTrails[i]!;
      if (gt.points.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(gt.points[0]!.x, gt.points[0]!.y);
      for (let j = 1; j < gt.points.length; j++) {
        ctx.lineTo(gt.points[j]!.x, gt.points[j]!.y);
      }
      ctx.strokeStyle = gt.color;
      ctx.globalAlpha = gt.isLeader ? 0.78 : 0.28;
      ctx.lineWidth = gt.isLeader ? 2.6 : 1.5;
      if (gt.isLeader) {
        ctx.shadowColor = gt.color;
        ctx.shadowBlur = 10;
      } else {
        ctx.shadowBlur = 0;
      }
      ctx.stroke();

      // Animated pulse dot traveling along the #1 leader's orbit
      if (gt.isLeader) {
        const idx = Math.floor(((timeSec * 0.45) % 1) * (gt.points.length - 1));
        const pt = gt.points[idx]!;
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // 4. Planet Gravity Wells & Bodies
  for (const p of system.planets) {
    const wellMax = p.radius + Math.min(125, p.mass * 2.1);
    // Concentric pulsing gravity rings
    for (let r = 1; r <= 3; r++) {
      const frac = r / 3;
      const pulse = ((timeSec * 0.25 + frac) % 1);
      const ringR = p.radius + (wellMax - p.radius) * (1 - pulse);
      const alpha = (1 - Math.abs(pulse - 0.5) * 2) * (p.kind === 'blackhole' ? 0.26 : 0.16);
      ctx.strokeStyle = p.kind === 'blackhole' ? '#f43f5e' : theme.accent;
      ctx.globalAlpha = Math.max(0.02, alpha);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Outer atmosphere halo
    const halo = ctx.createRadialGradient(p.x, p.y, p.radius * 0.75, p.x, p.y, p.radius * 1.55);
    halo.addColorStop(0, p.kind === 'blackhole' ? 'rgba(244,63,94,0.55)' : `${p.color}55`);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius * 1.55, 0, Math.PI * 2);
    ctx.fill();

    // Planet sphere
    ctx.save();
    if (p.kind === 'blackhole') {
      // Accretion disk
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(-0.35 + timeSec * 0.25);
      ctx.strokeStyle = p.ringColor ?? 'rgba(244,63,94,0.75)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.radius * 1.75, p.radius * 0.45, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#04020a';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      const sphere = ctx.createRadialGradient(
        p.x - p.radius * 0.32,
        p.y - p.radius * 0.32,
        p.radius * 0.15,
        p.x,
        p.y,
        p.radius
      );
      sphere.addColorStop(0, '#ffffffcc');
      sphere.addColorStop(0.28, p.color);
      sphere.addColorStop(1, '#090d1c');
      ctx.fillStyle = sphere;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();

      // Tilted ring for gas/ice planets
      if (p.ringColor) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(-0.32);
        ctx.strokeStyle = p.ringColor;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.radius * 1.58, p.radius * 0.38, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // 5. Asteroids
  for (const ast of system.asteroids) {
    ctx.save();
    ctx.translate(ast.x, ast.y);
    ctx.rotate(timeSec * 0.5);
    ctx.fillStyle = '#64748b';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const sides = 7;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const rad = ast.radius * (i % 2 === 0 ? 1.05 : 0.82);
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 6. Collectible Star Gates
  system.stars.forEach((st, idx) => {
    const collected = state.collectedStars.has(idx);
    const bob = Math.sin(timeSec * 3.2 + idx * 1.4) * 2.5;
    ctx.save();
    ctx.translate(st.x, st.y + bob);

    if (collected) {
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, st.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Outer halo
    ctx.strokeStyle = `${theme.starColor}66`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, st.radius + 3 + Math.sin(timeSec * 4 + idx) * 1.5, 0, Math.PI * 2);
    ctx.stroke();

    // 4-point diamond star
    ctx.rotate(timeSec * 0.9 + idx);
    ctx.fillStyle = theme.starColor;
    ctx.shadowColor = theme.starColor;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    const outer = st.radius * 0.95;
    const inner = st.radius * 0.34;
    for (let k = 0; k < 8; k++) {
      const r = k % 2 === 0 ? outer : inner;
      const a = (k / 8) * Math.PI * 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });

  // 7. Wormhole Target Vortex
  {
    const wh = system.wormhole;
    ctx.save();
    ctx.translate(wh.x, wh.y);

    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, wh.radius * 2.1);
    glow.addColorStop(0, '#ffffff');
    glow.addColorStop(0.35, theme.wormhole);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, wh.radius * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // Rotating swirl rings
    ctx.rotate(timeSec * 2.2);
    ctx.strokeStyle = '#ffffffcc';
    ctx.lineWidth = 2.2;
    for (let arm = 0; arm < 3; arm++) {
      ctx.rotate((Math.PI * 2) / 3);
      ctx.beginPath();
      ctx.arc(0, 0, wh.radius * 0.92, 0, Math.PI * 0.65);
      ctx.stroke();
    }

    ctx.fillStyle = '#04121c';
    ctx.beginPath();
    ctx.arc(0, 0, wh.radius * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 8. Launch Pad
  {
    const lp = system.launch;
    ctx.save();
    ctx.translate(lp.x, lp.y);
    ctx.strokeStyle = '#ff6b35';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 14 + Math.sin(timeSec * 3.5) * 1.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 107, 53, 0.2)';
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 9. Predictive Aim Curve & Slingshot Elastic
  if (state.aimLaunch && state.aimPreview && state.aimPreview.length > 1) {
    const lp = system.launch;
    const pullDist = 22 + state.aimLaunch.power * 62;
    const handleX = lp.x - Math.cos(state.aimLaunch.angle) * pullDist;
    const handleY = lp.y - Math.sin(state.aimLaunch.angle) * pullDist;

    // Elastic tension line behind probe
    ctx.save();
    ctx.strokeStyle = '#ff6b35';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(lp.x, lp.y);
    ctx.lineTo(handleX, handleY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#ff6b35';
    ctx.beginPath();
    ctx.arc(handleX, handleY, 6, 0, Math.PI * 2);
    ctx.fill();

    // Dotted orbital preview fading out at ~35% of flight
    const pts = state.aimPreview;
    for (let i = 1; i < pts.length; i += 2) {
      const frac = i / pts.length;
      const alpha = Math.max(0.05, (1 - frac) * 0.92);
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(pts[i]!.x, pts[i]!.y, 2.6 * (1 - frac * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 10. Active Probe Ribbon Trail
  if (state.activeTrail.length > 1) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ff6b35';
    ctx.shadowColor = '#ff6b35';
    ctx.shadowBlur = 12;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(state.activeTrail[0]!.x, state.activeTrail[0]!.y);
    for (let i = 1; i < state.activeTrail.length; i++) {
      ctx.lineTo(state.activeTrail[i]!.x, state.activeTrail[i]!.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 11. Snoo Probe (on launch pad or in flight)
  const probe = state.probePos ?? system.launch;
  const heading = state.probeVelAngle ?? state.aimLaunch?.angle ?? 0;
  drawSnooProbe(ctx, probe.x, probe.y, heading, Boolean(state.probePos));

  // 12. Particle VFX
  for (const pt of state.particles) {
    const alpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size * alpha, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSnooProbe(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  inFlight: boolean
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Thruster flame when flying
  if (inFlight) {
    ctx.fillStyle = '#fb923c';
    ctx.beginPath();
    ctx.moveTo(-7, -3.5);
    ctx.lineTo(-16 - Math.random() * 5, 0);
    ctx.lineTo(-7, 3.5);
    ctx.closePath();
    ctx.fill();
  }

  // Space helmet pod (Reddit-inspired white Snoo capsule)
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = 8;
  ctx.beginPath();
  ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  // Orange-red visor
  ctx.fillStyle = '#ff4500';
  ctx.beginPath();
  ctx.arc(2.8, 0, 3.3, -Math.PI * 0.55, Math.PI * 0.55);
  ctx.fill();

  // Iconic tiny Snoo antenna bobble
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-2, -6);
  ctx.lineTo(-6, -10.5);
  ctx.stroke();
  ctx.fillStyle = '#ff4500';
  ctx.beginPath();
  ctx.arc(-6.5, -11, 2.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}
