export type Vec2 = {
  x: number;
  y: number;
};

export type BiomeId =
  | 'solar-amber'
  | 'deep-nebula'
  | 'cryo-drift'
  | 'event-horizon'
  | 'emerald-rift';

export type BiomeTheme = {
  id: BiomeId;
  name: string;
  bgTop: string;
  bgBottom: string;
  accent: string;
  accentSoft: string;
  wormhole: string;
  starColor: string;
};

export type PlanetKind = 'rocky' | 'gas' | 'ice' | 'blackhole' | 'sun';

export type Planet = {
  id: string;
  x: number;
  y: number;
  radius: number;
  mass: number;
  kind: PlanetKind;
  color: string;
  ringColor?: string | undefined;
};

export type StarGate = {
  id: string;
  x: number;
  y: number;
  radius: number;
};

export type Asteroid = {
  id: string;
  x: number;
  y: number;
  radius: number;
};

export type SystemDef = {
  id: string;
  roundIndex: number; // 0, 1, 2 (or 0 for custom)
  name: string;
  subtitle: string;
  biome: BiomeId;
  launch: Vec2;
  wormhole: { x: number; y: number; radius: number };
  planets: Planet[];
  stars: StarGate[];
  asteroids: Asteroid[];
  parAU: number;
};

export type LaunchVector = {
  angle: number; // radians
  power: number; // 0.15 .. 1.0
};

export type SimOutcome = 'docked' | 'crashed_planet' | 'crashed_asteroid' | 'lost_in_space' | 'timeout';

export type SimResult = {
  outcome: SimOutcome;
  docked: boolean;
  starsCollected: number[]; // indices of collected stars
  starCount: number;
  pathLengthPx: number;
  pathAU: number;
  steps: number;
  score: number;
  points: Vec2[]; // sampled trajectory points
  impactPoint?: Vec2 | undefined;
};

export type GhostRun = {
  id: string;
  username: string;
  snoovatarUrl?: string | undefined;
  angle: number;
  power: number;
  score: number;
  stars: number;
  pathAU: number;
  isSeeded?: boolean | undefined;
};

export type DailyMission = {
  date: string; // YYYY-MM-DD
  dayNumber: number;
  biome: BiomeId;
  title: string;
  systems: [SystemDef, SystemDef, SystemDef];
  seededGhosts: [GhostRun[], GhostRun[], GhostRun[]];
};

export type RoundProgress = {
  docked: boolean;
  attempts: number;
  bestScore: number;
  bestStars: number;
  bestPathAU: number;
  bestLaunch?: LaunchVector;
};

export type LeaderboardEntry = {
  username: string;
  snoovatarUrl?: string | undefined;
  totalScore: number;
  totalStars: number;
  rank: number;
};

export type CustomSystemDef = SystemDef & {
  creator: string;
  creatorSnoovatar?: string | undefined;
  createdAt: string;
  proofLaunch: LaunchVector;
};

export type InitPayload = {
  postId: string;
  mode: 'daily' | 'custom';
  username: string;
  snoovatarUrl?: string | undefined;
  streak: number;
  bestStreak: number;
  mission?: DailyMission | undefined;
  customSystem?: CustomSystemDef | undefined;
  progress: RoundProgress[];
  ghostsByRound: GhostRun[][];
  leaderboard: LeaderboardEntry[];
  recentDates: string[];
  playerCount: number;
};

export type SubmitRoundRequest = {
  date: string;
  roundIndex: number;
  angle: number;
  power: number;
  attempts: number;
  customSystemId?: string;
};

export type SubmitRoundResponse = {
  sim: Omit<SimResult, 'points'>;
  roundProgress: RoundProgress;
  totalScore: number;
  totalStars: number;
  streak: number;
  rank: number;
  ghosts: GhostRun[];
  leaderboard: LeaderboardEntry[];
};

export type CreateCustomRequest = {
  name: string;
  biome: BiomeId;
  launch: Vec2;
  wormhole: { x: number; y: number; radius: number };
  planets: Planet[];
  stars: StarGate[];
  proofLaunch: LaunchVector;
};

export type CreateCustomResponse = {
  postId: string;
  postUrl: string;
  systemId: string;
};
