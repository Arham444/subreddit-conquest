import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import {
  tileKey,
  apKey,
  LEADERBOARD_KEY,
  CONTRIBUTIONS_KEY,
  SEASON_KEY,
  MAP_SIZE,
  SEASON_DAYS,
  SeasonMeta,
} from '../core/model.js';
import { getTile } from '../core/actions.js';

export const scheduler = new Hono();

// ── Daily Reset Endpoint ──────────────────────────────────────────────────────
scheduler.post('/daily-reset', async (c) => {
  try {
    console.log('[scheduler] Daily cron execution started.');

    // 1. Reset Daily AP for all players who contributed
    const members = await redis.zRange(CONTRIBUTIONS_KEY, 0, -1);
    if (members.length > 0) {
      await Promise.all(members.map((m) => redis.del(apKey(m.member))));
      console.log(`[scheduler] Reset AP for ${members.length} active players.`);
    }

    // 2. Shield decay & clear accumulated attacks for the day
    // This decay prevents permanent "turtling" (defensive blocks)
    for (let id = 0; id < MAP_SIZE; id++) {
      const tile = await getTile(id);
      let updated = false;

      // Decay shields by 1 point if they have any
      if (tile.shields > 0) {
        tile.shields = Math.max(0, tile.shields - 1);
        updated = true;
      }
      
      // Reset attacks if they didn't flip the tile in this cycle
      if (tile.attacks > 0) {
        tile.attacks = 0;
        updated = true;
      }

      if (updated) {
        await redis.set(tileKey(id), JSON.stringify(tile));
      }
    }

    // 3. Post Daily War Feed Recap
    await postWarFeed();

    // 4. Check & Resolve Seasonal Milestones
    await checkSeasonEnd();

    return c.json({ status: 'success', message: 'Daily reset complete.' }, 200);
  } catch (error) {
    console.error('[scheduler] Daily reset error:', error);
    return c.json({ status: 'error', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

// ── Post War Feed ─────────────────────────────────────────────────────────────
async function postWarFeed(): Promise<void> {
  try {
    // 1. Get Top Factions
    const top = await redis.zRange(LEADERBOARD_KEY, 0, 4, { by: 'rank', reverse: true });
    const topFactions = top.map((m) => ({ faction: m.member, score: m.score ?? 0 }));

    // 2. Scan map stats
    let neutralCount = 0;
    let ownedCount = 0;
    let highContestCount = 0; // tiles with shields or attacks

    for (let id = 0; id < MAP_SIZE; id++) {
      const tile = await getTile(id);
      if (!tile.owner) {
        neutralCount++;
      } else {
        ownedCount++;
      }
      if (tile.shields > 0 || tile.attacks > 0) {
        highContestCount++;
      }
    }

    // 3. Build text body
    const day = await getDayNumber();
    const title = `⚔️ Subreddit Conquest War Report — Day ${day}`;
    
    const leaderboardText = topFactions.length > 0
      ? topFactions.map((f, i) => `${i + 1}. **${f.faction}** — \`${f.score}\` hexes held`).join('\n')
      : '_No territories captured yet. Lead your community and conquer the first tile!_';

    const body = `## 🗺️ Territory Status Report

- 🟢 Controlled Hexes: **${ownedCount}**
- 🛡️ Contested/Fortified Border zones: **${highContestCount}**
- ⬜ Neutral/Wilderness Hexes: **${neutralCount}**

---

## 🏆 Faction Rankings

${leaderboardText}

---

### How to play:
1. Find a Territory Wars interactive post in this subreddit.
2. Select your faction (e.g. \`r/gaming\`, \`r/funny\`).
3. Spend your **1 Action Point (AP)** for today. Attack an adjacent hex to expand, or defend your faction's boundaries!
4. The map resets every 30 days. Fight for your subreddit!

*Updates reset at midnight UTC. Coordinate with your community!*`;

    // Post to current subreddit or a fallback
    const subredditName = context.subredditName ?? 'SubredditConquest';
    await reddit.submitPost({
      subredditName,
      title,
      text: body,
    });

    console.log(`[scheduler] Daily war feed posted to r/${subredditName}.`);
  } catch (error) {
    console.error('[scheduler] Failed to post war feed:', error);
  }
}

// ── Check Season End ─────────────────────────────────────────────────────────
async function checkSeasonEnd(): Promise<void> {
  const raw = await redis.get(SEASON_KEY);
  if (!raw) {
    await initSeason(1);
    return;
  }

  const meta = JSON.parse(raw) as SeasonMeta;
  if (Date.now() < meta.endEpoch) return;

  // Season over! Determine winner
  const top = await redis.zRange(LEADERBOARD_KEY, 0, 0, { by: 'rank', reverse: true });
  const winner = top[0]?.member ?? 'Neutral';

  const subredditName = context.subredditName ?? 'SubredditConquest';
  
  // Post announcement
  await reddit.submitPost({
    subredditName,
    title: `🏆 Season ${meta.number} Victory Announcement!`,
    text: `### 🎉 Season ${meta.number} has ended!\n\n**${winner}** has dominated the map, holding the most hexes and winning the season!\n\nAll leaderboard scores have been logged. The grid has been soft-reset for a fresh campaign. Let the borders be redrawn!\n\n---\n*Subreddit Conquest — coordinate, conquer, control.*`,
  });

  // Soft reset
  for (let id = 0; id < MAP_SIZE; id++) {
    await redis.del(tileKey(id));
  }
  await redis.del(LEADERBOARD_KEY);

  // Start new season
  await initSeason(meta.number + 1);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function getDayNumber(): Promise<number> {
  const raw = await redis.get(SEASON_KEY);
  if (!raw) return 1;
  const meta = JSON.parse(raw) as SeasonMeta;
  const diffMs = Date.now() - meta.startEpoch;
  return Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1;
}

async function initSeason(number: number): Promise<void> {
  const now = Date.now();
  const meta: SeasonMeta = {
    number,
    startEpoch: now,
    endEpoch: now + SEASON_DAYS * 24 * 60 * 60 * 1000,
  };
  await redis.set(SEASON_KEY, JSON.stringify(meta));
}
