import { context, reddit, redis } from '@devvit/web/server';
import { BIOMES, getDailyMission, getTodayUTC } from '../../shared/levels';
import type { CustomSystemDef } from '../../shared/types';

export const createDailyPost = async (dateStr?: string) => {
  const date = dateStr ?? getTodayUTC();
  const mission = getDailyMission(date);
  const biome = BIOMES[mission.biome];

  const post = await reddit.submitCustomPost({
    title: `🚀 APOAPSIS #${mission.dayNumber} — ${biome.name} (${date})`,
    postData: {
      mode: 'daily',
      date,
      dayNumber: mission.dayNumber,
      biome: mission.biome,
    },
  });

  await redis.set(`post:${post.id}:meta`, JSON.stringify({ mode: 'daily', date }));
  return post;
};

export const createCustomSystemPost = async (custom: CustomSystemDef) => {
  const biome = BIOMES[custom.biome];
  const post = await reddit.submitCustomPost({
    title: `🌌 APOAPSIS Forge: "${custom.name}" by u/${custom.creator} (${biome.name})`,
    postData: {
      mode: 'custom',
      customSystemId: custom.id,
      creator: custom.creator,
      biome: custom.biome,
    },
  });

  await Promise.all([
    redis.set(`custom:${custom.id}`, JSON.stringify(custom)),
    redis.set(
      `post:${post.id}:meta`,
      JSON.stringify({ mode: 'custom', customSystemId: custom.id })
    ),
  ]);

  return {
    post,
    postUrl: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
  };
};
