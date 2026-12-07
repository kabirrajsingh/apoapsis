import { Hono } from 'hono';
import { reddit } from '@devvit/web/server';
import { createDailyPost } from '../core/post';
import { getTodayUTC } from '../../shared/levels';

export const scheduler = new Hono();

scheduler.post('/daily-post', async (c) => {
  try {
    const today = getTodayUTC();
    const post = await createDailyPost(today);
    try {
      await reddit.submitComment({
        id: post.id,
        text: `🚀 **Daily Mission Thread (${today})** — Drop your spoiler-free telemetry card below and compare your orbital slingshot routes!`,
      });
    } catch {
      // Optional pinned comment
    }
    return c.json({ status: 'ok', postId: post.id, date: today });
  } catch (error) {
    console.error('Daily scheduler error:', error);
    return c.json({ status: 'error', message: 'Failed to create daily post' }, 500);
  }
});
