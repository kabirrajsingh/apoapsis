import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import { getDailyMission, getRecentDates, getTodayUTC } from '../../shared/levels';
import { clampPower, simulateOrbit } from '../../shared/physics';
import type {
  CreateCustomRequest,
  CreateCustomResponse,
  CustomSystemDef,
  GhostRun,
  InitPayload,
  LeaderboardEntry,
  RoundProgress,
  SubmitRoundRequest,
  SubmitRoundResponse,
  SystemDef,
} from '../../shared/types';
import { createCustomSystemPost } from '../core/post';

type ErrorResponse = { status: 'error'; message: string };

export const api = new Hono();

function emptyProgress(count: number): RoundProgress[] {
  return Array.from({ length: count }, () => ({
    docked: false,
    attempts: 0,
    bestScore: 0,
    bestStars: 0,
    bestPathAU: 0,
  }));
}

async function getCurrentPilot(): Promise<{ username: string; snoovatarUrl?: string }> {
  try {
    const user = await reddit.getCurrentUser();
    if (user) {
      let snoovatarUrl: string | undefined;
      try {
        snoovatarUrl = (await user.getSnoovatarUrl()) ?? undefined;
      } catch {
        snoovatarUrl = undefined;
      }
      return { username: user.username, snoovatarUrl };
    }
  } catch {
    // Fallback to username only
  }
  try {
    const username = await reddit.getCurrentUsername();
    return { username: username ?? 'anonymous' };
  } catch {
    return { username: 'anonymous' };
  }
}

async function loadGhostsForScope(
  scopeKey: string,
  seeded: GhostRun[]
): Promise<GhostRun[]> {
  const raw = await redis.get(`ghosts:${scopeKey}`);
  const realGhosts: GhostRun[] = raw ? (JSON.parse(raw) as GhostRun[]) : [];
  // Merge real Redditors first, then fill with seeded par ghosts up to 12 total
  const combined = [...realGhosts];
  for (const sg of seeded) {
    if (combined.length >= 12) break;
    combined.push(sg);
  }
  return combined.sort((a, b) => b.score - a.score).slice(0, 12);
}

async function loadLeaderboard(lbKey: string, seededGhosts?: GhostRun[][]): Promise<LeaderboardEntry[]> {
  const top = await redis.zRange(lbKey, 0, 9, { by: 'rank', reverse: true });
  const entries: LeaderboardEntry[] = [];

  for (let i = 0; i < top.length; i++) {
    const row = top[i]!;
    const metaRaw = await redis.get(`lbmeta:${lbKey}:${row.member}`);
    const meta = metaRaw
      ? (JSON.parse(metaRaw) as { stars: number; snoovatarUrl?: string })
      : { stars: 0 };
    entries.push({
      username: row.member,
      snoovatarUrl: meta.snoovatarUrl,
      totalScore: Math.round(row.score),
      totalStars: meta.stars,
      rank: i + 1,
    });
  }

  // If fewer than 3 real players have docked yet, show par benchmark bots cleanly at the bottom
  if (entries.length < 3 && seededGhosts && seededGhosts.length > 0) {
    const parScore = seededGhosts.reduce((acc, g) => acc + (g[0]?.score ?? 0), 0);
    const parStars = seededGhosts.reduce((acc, g) => acc + (g[0]?.stars ?? 0), 0);
    if (parScore > 0) {
      entries.push({
        username: 'KeplerBot (Par)',
        totalScore: parScore,
        totalStars: parStars,
        rank: entries.length + 1,
      });
      entries.sort((a, b) => b.totalScore - a.totalScore);
      entries.forEach((e, idx) => {
        e.rank = idx + 1;
      });
    }
  }

  return entries.slice(0, 10);
}

async function updateStreak(username: string, date: string): Promise<{ streak: number; bestStreak: number }> {
  if (!username || username === 'anonymous') return { streak: 0, bestStreak: 0 };
  const key = `streak:${username}`;
  const raw = await redis.get(key);
  const state = raw
    ? (JSON.parse(raw) as { lastDate: string; streak: number; bestStreak: number })
    : { lastDate: '', streak: 0, bestStreak: 0 };

  if (state.lastDate === date) {
    return { streak: state.streak, bestStreak: state.bestStreak };
  }

  const prevDay = new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const nextStreak = state.lastDate === prevDay ? state.streak + 1 : 1;
  const nextBest = Math.max(state.bestStreak, nextStreak);
  await redis.set(
    key,
    JSON.stringify({ lastDate: date, streak: nextStreak, bestStreak: nextBest })
  );
  return { streak: nextStreak, bestStreak: nextBest };
}

async function loadStreak(username: string): Promise<{ streak: number; bestStreak: number }> {
  if (!username || username === 'anonymous') return { streak: 0, bestStreak: 0 };
  const raw = await redis.get(`streak:${username}`);
  if (!raw) return { streak: 0, bestStreak: 0 };
  const parsed = JSON.parse(raw) as { streak: number; bestStreak: number };
  return { streak: parsed.streak ?? 0, bestStreak: parsed.bestStreak ?? 0 };
}

async function tryUpdateFlair(username: string, streak: number, totalStars: number) {
  if (!username || username === 'anonymous' || !context.subredditName) return;
  try {
    const title = totalStars >= 9 ? 'Astrogator' : totalStars >= 6 ? 'Navigator' : 'Pilot';
    const text = `🚀 ${title} • 🔥 ${streak}d`;
    await reddit.setUserFlair({
      subredditName: context.subredditName,
      username,
      text,
    });
  } catch {
    // Gracefully ignore if subreddit flairs are disabled or app lacks mod flair permission
  }
}

api.get('/init', async (c) => {
  const { postId } = context;
  const queryDate = c.req.query('date');
  const pilot = await getCurrentPilot();
  const streakInfo = await loadStreak(pilot.username);

  let mode: 'daily' | 'custom' = 'daily';
  let date = queryDate && /^\d{4}-\d{2}-\d{2}$/.test(queryDate) ? queryDate : getTodayUTC();
  let customSystem: CustomSystemDef | undefined;

  if (postId && !queryDate) {
    const metaRaw = await redis.get(`post:${postId}:meta`);
    if (metaRaw) {
      const meta = JSON.parse(metaRaw) as {
        mode: 'daily' | 'custom';
        date?: string;
        customSystemId?: string;
      };
      if (meta.mode === 'custom' && meta.customSystemId) {
        const sysRaw = await redis.get(`custom:${meta.customSystemId}`);
        if (sysRaw) {
          mode = 'custom';
          customSystem = JSON.parse(sysRaw) as CustomSystemDef;
        }
      } else if (meta.date) {
        date = meta.date;
      }
    }
  }

  if (mode === 'custom' && customSystem) {
    const progKey = `prog:custom:${customSystem.id}:${pilot.username}`;
    const progRaw = await redis.get(progKey);
    const progress: RoundProgress[] = progRaw
      ? (JSON.parse(progRaw) as RoundProgress[])
      : emptyProgress(1);

    const proofSim = simulateOrbit(customSystem, customSystem.proofLaunch, { attempts: 1 });
    const creatorGhost: GhostRun = {
      id: `creator-${customSystem.id}`,
      username: `u/${customSystem.creator}`,
      snoovatarUrl: customSystem.creatorSnoovatar,
      angle: customSystem.proofLaunch.angle,
      power: customSystem.proofLaunch.power,
      score: proofSim.score,
      stars: proofSim.starCount,
      pathAU: proofSim.pathAU,
    };

    const ghosts = await loadGhostsForScope(`custom:${customSystem.id}`, [creatorGhost]);
    const lbKey = `lb:custom:${customSystem.id}`;
    const [leaderboard, playerCount] = await Promise.all([
      loadLeaderboard(lbKey, [[creatorGhost]]),
      redis.zCard(lbKey),
    ]);

    return c.json<InitPayload>({
      postId: postId ?? 'local',
      mode: 'custom',
      username: pilot.username,
      snoovatarUrl: pilot.snoovatarUrl,
      streak: streakInfo.streak,
      bestStreak: streakInfo.bestStreak,
      customSystem,
      progress,
      ghostsByRound: [ghosts],
      leaderboard,
      recentDates: getRecentDates(7),
      playerCount: Number(playerCount ?? 0),
    });
  }

  const mission = getDailyMission(date);
  const progKey = `prog:daily:${date}:${pilot.username}`;
  const progRaw = await redis.get(progKey);
  const progress: RoundProgress[] = progRaw
    ? (JSON.parse(progRaw) as RoundProgress[])
    : emptyProgress(3);

  const [g0, g1, g2] = await Promise.all([
    loadGhostsForScope(`daily:${date}:r0`, mission.seededGhosts[0]),
    loadGhostsForScope(`daily:${date}:r1`, mission.seededGhosts[1]),
    loadGhostsForScope(`daily:${date}:r2`, mission.seededGhosts[2]),
  ]);

  const lbKey = `lb:daily:${date}`;
  const [leaderboard, playerCount] = await Promise.all([
    loadLeaderboard(lbKey, mission.seededGhosts),
    redis.zCard(lbKey),
  ]);

  return c.json<InitPayload>({
    postId: postId ?? 'local',
    mode: 'daily',
    username: pilot.username,
    snoovatarUrl: pilot.snoovatarUrl,
    streak: streakInfo.streak,
    bestStreak: streakInfo.bestStreak,
    mission,
    progress,
    ghostsByRound: [g0, g1, g2],
    leaderboard,
    recentDates: getRecentDates(7),
    playerCount: Number(playerCount ?? 0),
  });
});

api.post('/submit-round', async (c) => {
  const body = await c.req.json<SubmitRoundRequest>();
  const pilot = await getCurrentPilot();

  const angle = Math.round(Number(body.angle) * 10000) / 10000;
  const power = Math.round(clampPower(Number(body.power)) * 1000) / 1000;
  const attempts = Math.max(1, Math.min(99, Math.round(Number(body.attempts) || 1)));

  let system: SystemDef;
  let roundCount = 3;
  let roundIndex = Math.max(0, Math.min(2, Math.round(Number(body.roundIndex) || 0)));
  let progKey: string;
  let scopeKey: string;
  let lbKey: string;
  let seededGhosts: GhostRun[] = [];
  let allSeededGhosts: GhostRun[][] = [];

  if (body.customSystemId) {
    const raw = await redis.get(`custom:${body.customSystemId}`);
    if (!raw) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Custom system not found' }, 404);
    }
    const custom = JSON.parse(raw) as CustomSystemDef;
    system = custom;
    roundCount = 1;
    roundIndex = 0;
    progKey = `prog:custom:${custom.id}:${pilot.username}`;
    scopeKey = `custom:${custom.id}`;
    lbKey = `lb:custom:${custom.id}`;
  } else {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : getTodayUTC();
    const mission = getDailyMission(date);
    system = mission.systems[roundIndex]!;
    progKey = `prog:daily:${date}:${pilot.username}`;
    scopeKey = `daily:${date}:r${roundIndex}`;
    lbKey = `lb:daily:${date}`;
    seededGhosts = mission.seededGhosts[roundIndex]!;
    allSeededGhosts = mission.seededGhosts;
  }

  // Server-side deterministic RK4 verification (anti-cheat)
  const sim = simulateOrbit(system, { angle, power }, { attempts });
  const progRaw = await redis.get(progKey);
  const progress: RoundProgress[] = progRaw
    ? (JSON.parse(progRaw) as RoundProgress[])
    : emptyProgress(roundCount);

  const cur = progress[roundIndex]!;
  cur.attempts = Math.max(cur.attempts + 1, attempts);

  if (sim.docked) {
    cur.docked = true;
    if (sim.score > cur.bestScore) {
      cur.bestScore = sim.score;
      cur.bestStars = sim.starCount;
      cur.bestPathAU = sim.pathAU;
      cur.bestLaunch = { angle, power };
    }
  }

  await redis.set(progKey, JSON.stringify(progress));

  const totalScore = progress.reduce((acc, r) => acc + r.bestScore, 0);
  const totalStars = progress.reduce((acc, r) => acc + r.bestStars, 0);

  // Store player's ghost orbit for Crowd Orbits visualization
  if (sim.docked && pilot.username !== 'anonymous') {
    const ghostsKey = `ghosts:${scopeKey}`;
    const existingRaw = await redis.get(ghostsKey);
    const existing: GhostRun[] = existingRaw ? (JSON.parse(existingRaw) as GhostRun[]) : [];
    const filtered = existing.filter((g) => g.username !== `u/${pilot.username}`);
    filtered.push({
      id: `${scopeKey}-${pilot.username}`,
      username: `u/${pilot.username}`,
      snoovatarUrl: pilot.snoovatarUrl,
      angle,
      power,
      score: cur.bestScore,
      stars: cur.bestStars,
      pathAU: cur.bestPathAU,
    });
    filtered.sort((a, b) => b.score - a.score);
    await redis.set(ghostsKey, JSON.stringify(filtered.slice(0, 15)));

    await Promise.all([
      redis.zAdd(lbKey, { member: pilot.username, score: totalScore }),
      redis.set(
        `lbmeta:${lbKey}:${pilot.username}`,
        JSON.stringify({ stars: totalStars, snoovatarUrl: pilot.snoovatarUrl })
      ),
    ]);
  }

  let streak = (await loadStreak(pilot.username)).streak;
  if (sim.docked && !body.customSystemId) {
    const st = await updateStreak(pilot.username, body.date || getTodayUTC());
    streak = st.streak;
    if (progress.every((p) => p.docked)) {
      await tryUpdateFlair(pilot.username, streak, totalStars);
    }
  }

  const [ghosts, leaderboard] = await Promise.all([
    loadGhostsForScope(scopeKey, seededGhosts),
    loadLeaderboard(lbKey, allSeededGhosts),
  ]);

  const myRank = leaderboard.find((e) => e.username === pilot.username)?.rank ?? 0;

  const { points: _omit, ...simSummary } = sim;
  return c.json<SubmitRoundResponse>({
    sim: simSummary,
    roundProgress: cur,
    totalScore,
    totalStars,
    streak,
    rank: myRank,
    ghosts,
    leaderboard,
  });
});

api.post('/share-comment', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>({ status: 'error', message: 'Missing postId' }, 400);
  }
  const { text } = await c.req.json<{ text: string }>();
  if (!text || text.trim().length === 0 || text.length > 600) {
    return c.json<ErrorResponse>({ status: 'error', message: 'Invalid scorecard text' }, 400);
  }
  try {
    await reddit.submitComment({
      id: postId,
      text: text.trim(),
      runAs: 'USER',
    });
    return c.json({ status: 'ok' });
  } catch (err) {
    console.error('share-comment error:', err);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Could not post comment directly — copied to clipboard instead.' },
      400
    );
  }
});

api.post('/create-custom', async (c) => {
  const body = await c.req.json<CreateCustomRequest>();
  const pilot = await getCurrentPilot();

  const name = (body.name || 'Deep Space Challenge').trim().slice(0, 42);
  if (!body.planets || body.planets.length < 1 || body.planets.length > 4) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Place between 1 and 4 planets.' },
      400
    );
  }

  const systemId = `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const custom: CustomSystemDef = {
    id: systemId,
    roundIndex: 0,
    name,
    subtitle: `Community Forge by u/${pilot.username}`,
    biome: body.biome ?? 'deep-nebula',
    launch: body.launch,
    wormhole: { ...body.wormhole, radius: 22 },
    planets: body.planets.slice(0, 4),
    stars: (body.stars ?? []).slice(0, 3),
    asteroids: [],
    parAU: 2.0,
    creator: pilot.username,
    creatorSnoovatar: pilot.snoovatarUrl,
    createdAt: new Date().toISOString(),
    proofLaunch: {
      angle: Math.round(body.proofLaunch.angle * 10000) / 10000,
      power: Math.round(clampPower(body.proofLaunch.power) * 1000) / 1000,
    },
  };

  // Anti-troll guarantee: server verifies the creator's proof shot actually docks!
  const proof = simulateOrbit(custom, custom.proofLaunch, { attempts: 1 });
  if (!proof.docked) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Your proof shot must dock in the wormhole before publishing!' },
      400
    );
  }
  custom.parAU = proof.pathAU;

  try {
    const { post, postUrl } = await createCustomSystemPost(custom);
    return c.json<CreateCustomResponse>({
      postId: post.id,
      postUrl,
      systemId: custom.id,
    });
  } catch (err) {
    console.error('create-custom error:', err);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to publish custom system post.' },
      500
    );
  }
});
