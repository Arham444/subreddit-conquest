import { redis } from '@devvit/web/server';
import { TileState, ActionResponse, JoinFactionResponse } from '../../shared/api.js';
import {
  MAP_SIZE, TILE_BASE_HP, AP_PER_DAY,
  tileKey, apKey, factionKey, statsKey, LEADERBOARD_KEY, CONTRIBUTIONS_KEY,
  getAdjacentTileIds,
} from './model.js';

// ── Tile helpers ──────────────────────────────────────────────────────────────

export async function getTile(id: number): Promise<TileState> {
  const raw = await redis.get(tileKey(id));
  if (raw) return JSON.parse(raw) as TileState;
  return { id, owner: null, hp: TILE_BASE_HP, shields: 0, attacks: 0 };
}

// ── AP helpers ────────────────────────────────────────────────────────────────

export async function getUserAP(userId: string): Promise<number> {
  const raw = await redis.get(apKey(userId));
  return raw !== undefined ? parseInt(raw, 10) : AP_PER_DAY;
}

// ── Faction helpers ───────────────────────────────────────────────────────────

export async function getPlayerFaction(userId: string): Promise<string | null> {
  const faction = await redis.get(factionKey(userId));
  return faction ?? null;
}

export async function setPlayerFaction(userId: string, faction: string): Promise<JoinFactionResponse> {
  const trimmed = faction.trim();
  const isValid = /^r\/[a-zA-Z0-9_]{2,21}$/.test(trimmed);
  if (!isValid) {
    return { success: false, error: 'Invalid subreddit name. Use format: r/subreddit (3-22 chars, alphanumeric).' };
  }

  await redis.set(factionKey(userId), trimmed);

  const rawStats = await redis.get(statsKey(userId));
  if (!rawStats) {
    await redis.set(statsKey(userId), JSON.stringify({
      totalAttacks: 0,
      totalDefends: 0,
      tilesFlipped: 0,
      faction: trimmed
    }));
  } else {
    const stats = JSON.parse(rawStats);
    stats.faction = trimmed;
    await redis.set(statsKey(userId), JSON.stringify(stats));
  }

  const ap = await getUserAP(userId);
  return { success: true, faction: trimmed, ap };
}

// ── Map state ─────────────────────────────────────────────────────────────────

export async function getMapState(): Promise<{ tiles: TileState[] }> {
  const keys = Array.from({ length: MAP_SIZE }, (_, i) => tileKey(i));
  const raws = await Promise.all(keys.map((k) => redis.get(k)));
  const tiles: TileState[] = raws.map((raw, i) =>
    raw ? (JSON.parse(raw) as TileState) : { id: i, owner: null, hp: TILE_BASE_HP, shields: 0, attacks: 0 }
  );
  return { tiles };
}

// ── Attack (Atomic via Redis WATCH/MULTI/EXEC) ────────────────────────────────

export async function handleAttack(
  userId: string,
  tileId: number
): Promise<ActionResponse> {
  if (tileId < 0 || tileId >= MAP_SIZE) {
    return { success: false, error: 'Invalid tile coordinate.' };
  }

  const maxRetries = 10;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const tilek = tileKey(tileId);
    const apk = apKey(userId);

    // Watch the tile key on the global client
    const txn = await redis.watch(tilek);

    const faction = await getPlayerFaction(userId);
    if (!faction) {
      return { success: false, error: 'Please choose a subreddit faction first!' };
    }

    // Read current tile state from the global redis client (watched key)
    const rawTile = await redis.get(tilek);
    const tile: TileState = rawTile 
      ? JSON.parse(rawTile) 
      : { id: tileId, owner: null, hp: TILE_BASE_HP, shields: 0, attacks: 0 };

    // Can't attack your own faction's tile
    if (tile.owner === faction) {
      return { success: false, error: 'Your faction already owns this tile. Defend it instead!' };
    }

    // Adjacency check
    const ownsAnyTile = await doesFactionOwnAnyTile(faction);
    if (ownsAnyTile) {
      const adjacent = getAdjacentTileIds(tileId);
      const adjacentTiles = await Promise.all(adjacent.map((id) => getTile(id)));
      const ownsAdjacent = adjacentTiles.some((t) => t.owner === faction);
      if (!ownsAdjacent) {
        return { success: false, error: 'You must attack from an adjacent tile your faction owns.' };
      }
    }

    // Read AP from global redis
    const rawAp = await redis.get(apk);
    const ap = rawAp !== undefined ? parseInt(rawAp, 10) : AP_PER_DAY;
    
    if (ap <= 0) {
      return { success: false, error: 'No action points left today. Resets at midnight UTC!' };
    }

    // Math calculation for state changes
    const nextAp = ap - 1;
    tile.attacks += 1;
    const effectiveHP = tile.hp + tile.shields;
    let flipped = false;
    let oldOwner: string | null = null;

    if (tile.attacks >= effectiveHP) {
      oldOwner = tile.owner;
      tile.owner = faction;
      tile.hp = TILE_BASE_HP;
      tile.shields = 0;
      tile.attacks = 0;
      flipped = true;
    }

    // Begin transaction block on transaction client
    await txn.multi();

    // Queue updates on the transaction client
    await txn.set(tilek, JSON.stringify(tile));
    await txn.set(apk, String(nextAp));

    if (flipped) {
      if (oldOwner) {
        await txn.zIncrBy(LEADERBOARD_KEY, oldOwner, -1);
      }
      await txn.zIncrBy(LEADERBOARD_KEY, faction, 1);
    }

    // Increment contributor score
    await txn.zIncrBy(CONTRIBUTIONS_KEY, userId, 1);

    // Execute transaction
    const execResult = await txn.exec();

    if (execResult !== null) {
      // Succeeded! Increment player stats asynchronously
      await incrementStat(userId, 'totalAttacks');
      if (flipped) {
        await incrementStat(userId, 'tilesFlipped');
      }
      return { success: true, tile, flipped, ap: nextAp };
    }

    // Aborted due to concurrent modification, loops back to retry
    console.warn(`[actions] handleAttack transaction conflict on tile ${tileId} for user ${userId}, retrying...`);
  }

  return { success: false, error: 'Server busy. Please try your action again.' };
}

// ── Defend (Atomic via Redis WATCH/MULTI/EXEC) ────────────────────────────────

export async function handleDefend(
  userId: string,
  tileId: number
): Promise<ActionResponse> {
  if (tileId < 0 || tileId >= MAP_SIZE) {
    return { success: false, error: 'Invalid tile coordinate.' };
  }

  const maxRetries = 10;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const tilek = tileKey(tileId);
    const apk = apKey(userId);

    // Watch the tile key
    const txn = await redis.watch(tilek);

    const faction = await getPlayerFaction(userId);
    if (!faction) {
      return { success: false, error: 'Please choose a subreddit faction first!' };
    }

    // Read current tile state from global redis
    const rawTile = await redis.get(tilek);
    const tile: TileState = rawTile 
      ? JSON.parse(rawTile) 
      : { id: tileId, owner: null, hp: TILE_BASE_HP, shields: 0, attacks: 0 };

    // Can only defend tiles owned by your faction
    if (tile.owner !== faction) {
      return { success: false, error: 'You can only defend tiles owned by your faction.' };
    }

    // Read AP from global redis
    const rawAp = await redis.get(apk);
    const ap = rawAp !== undefined ? parseInt(rawAp, 10) : AP_PER_DAY;

    if (ap <= 0) {
      return { success: false, error: 'No action points left today. Resets at midnight UTC!' };
    }

    const nextAp = ap - 1;
    tile.shields += 1;

    // Begin transaction
    await txn.multi();

    // Queue writes
    await txn.set(tilek, JSON.stringify(tile));
    await txn.set(apk, String(nextAp));
    await txn.zIncrBy(CONTRIBUTIONS_KEY, userId, 1);

    // Execute
    const execResult = await txn.exec();

    if (execResult !== null) {
      await incrementStat(userId, 'totalDefends');
      return { success: true, tile, ap: nextAp };
    }

    // Aborted, retry
    console.warn(`[actions] handleDefend transaction conflict on tile ${tileId} for user ${userId}, retrying...`);
  }

  return { success: false, error: 'Server busy. Please try your action again.' };
}

// ── Utilities ─────────────────────────────────────────────────────────────────

async function doesFactionOwnAnyTile(faction: string): Promise<boolean> {
  const score = await redis.zScore(LEADERBOARD_KEY, faction);
  return typeof score === 'number' && score > 0;
}

async function incrementStat(
  userId: string,
  field: 'totalAttacks' | 'totalDefends' | 'tilesFlipped'
): Promise<void> {
  const raw = await redis.get(statsKey(userId));
  const faction = await getPlayerFaction(userId);
  const stats = raw ? JSON.parse(raw) : { totalAttacks: 0, totalDefends: 0, tilesFlipped: 0, faction };
  stats[field] = (stats[field] || 0) + 1;
  await redis.set(statsKey(userId), JSON.stringify(stats));
}
