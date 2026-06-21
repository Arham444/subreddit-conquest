import { Hono } from 'hono';
import { reddit, redis, realtime } from '@devvit/web/server';
import {
  getMapState,
  getUserAP,
  getPlayerFaction,
  setPlayerFaction,
  handleAttack,
  handleDefend,
} from '../core/actions.js';
import { LEADERBOARD_KEY, CONTRIBUTIONS_KEY } from '../core/model.js';

export const api = new Hono();

// ── GET Map & Profile State ──────────────────────────────────────────────────
api.get('/init', async (c) => {
  try {
    const [username, mapState] = await Promise.all([
      reddit.getCurrentUsername(),
      getMapState(),
    ]);

    const userId = username ?? 'anonymous';
    const [ap, faction] = await Promise.all([
      getUserAP(userId),
      getPlayerFaction(userId),
    ]);

    // Fetch top 10 factions (subreddits)
    const topFactionsRaw = await redis.zRange(LEADERBOARD_KEY, 0, 9, { by: 'rank', reverse: true });
    const leaderboard = topFactionsRaw.map((m) => ({
      faction: m.member,
      score: m.score ?? 0,
    }));

    // Fetch top 10 player contributors
    const topContributorsRaw = await redis.zRange(CONTRIBUTIONS_KEY, 0, 9, { by: 'rank', reverse: true });
    const topContributors = topContributorsRaw.map((m) => ({
      username: m.member,
      score: m.score ?? 0,
    }));

    return c.json({
      tiles: mapState.tiles,
      ap,
      username: userId,
      faction,
      leaderboard,
      topContributors,
    });
  } catch (error) {
    console.error('Failed initialization:', error);
    return c.json({ error: 'Failed to initialize game state' }, 500);
  }
});

// ── POST Join Faction ─────────────────────────────────────────────────────────
api.post('/join-faction', async (c) => {
  try {
    const { faction } = await c.req.json<{ faction: string }>();
    const username = await reddit.getCurrentUsername();
    
    if (!username) {
      return c.json({ success: false, error: 'You must be logged in to Reddit.' }, 401);
    }

    const result = await setPlayerFaction(username, faction);
    return c.json(result);
  } catch (error) {
    console.error('Error joining faction:', error);
    return c.json({ success: false, error: 'Failed to join faction' }, 500);
  }
});

// ── POST Attack Tile ──────────────────────────────────────────────────────────
api.post('/attack', async (c) => {
  try {
    const { tileId } = await c.req.json<{ tileId: number }>();
    const username = await reddit.getCurrentUsername();

    if (!username) {
      return c.json({ success: false, error: 'You must be logged in to Reddit.' }, 401);
    }

    const result = await handleAttack(username, tileId);
    
    if (result.success && result.tile) {
      // Broadcast the tile update to all active players in real-time
      await realtime.send('tile-update', {
        id: result.tile.id,
        owner: result.tile.owner,
        hp: result.tile.hp,
        shields: result.tile.shields,
        attacks: result.tile.attacks
      });
    }

    return c.json(result);
  } catch (error) {
    console.error('Error executing attack:', error);
    return c.json({ success: false, error: 'Failed to execute attack' }, 500);
  }
});

// ── POST Defend Tile ──────────────────────────────────────────────────────────
api.post('/defend', async (c) => {
  try {
    const { tileId } = await c.req.json<{ tileId: number }>();
    const username = await reddit.getCurrentUsername();

    if (!username) {
      return c.json({ success: false, error: 'You must be logged in to Reddit.' }, 401);
    }

    const result = await handleDefend(username, tileId);
    
    if (result.success && result.tile) {
      // Broadcast the tile update to all active players in real-time
      await realtime.send('tile-update', {
        id: result.tile.id,
        owner: result.tile.owner,
        hp: result.tile.hp,
        shields: result.tile.shields,
        attacks: result.tile.attacks
      });
    }

    return c.json(result);
  } catch (error) {
    console.error('Error executing defense:', error);
    return c.json({ success: false, error: 'Failed to execute defense' }, 500);
  }
});
