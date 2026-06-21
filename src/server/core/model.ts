// ─────────────────────────────────────────────────────────────────────────────
// Territory Wars — Redis data model & configurations
// ─────────────────────────────────────────────────────────────────────────────
//
// Key schema:
//   tile:{id}          → JSON TileState (owner, hp, shields, attacks)
//   ap:{userId}        → number (remaining action points, TTL resets daily)
//   faction:{userId}   → string (subreddit name the user represents, e.g. "r/funny")
//   season:meta        → JSON SeasonMeta (number, start, end)
//   leaderboard        → Redis sorted set (subredditName → tiles held score)
//   stats:{userId}     → JSON UserStats (totalAttacks, totalDefends, tilesFlipped, faction)
//   contributions      → Redis sorted set (userId → total contributions score)
//
// Map: 256 tiles arranged in a hex grid (16 columns × 16 rows offset grid)
// ─────────────────────────────────────────────────────────────────────────────

export const MAP_SIZE = 256;
export const TILE_BASE_HP = 3;      // attacks needed to flip a neutral tile
export const AP_PER_DAY = 1;        // action points each user gets per day
export const SEASON_DAYS = 30;

export interface SeasonMeta {
  number: number;
  startEpoch: number;
  endEpoch: number;
}

export interface UserStats {
  totalAttacks: number;
  totalDefends: number;
  tilesFlipped: number;
  faction: string | null;
}

// ── Key helpers ───────────────────────────────────────────────────────────────
export const tileKey = (id: number) => `tile:${id}`;
export const apKey = (userId: string) => `ap:${userId}`;
export const factionKey = (userId: string) => `faction:${userId}`;
export const statsKey = (userId: string) => `stats:${userId}`;
export const SEASON_KEY = 'season:meta';
export const LEADERBOARD_KEY = 'leaderboard';
export const CONTRIBUTIONS_KEY = 'contributions';

// ── Hex grid adjacency (offset grid, pointy-top) ──────────────────────────────
// Columns: 16, Rows: 16, tile id = row * 16 + col
export const COLS = 16;
export const ROWS = 16;

export function getAdjacentTileIds(tileId: number): number[] {
  const col = tileId % COLS;
  const row = Math.floor(tileId / COLS);
  const isEvenRow = row % 2 === 0;

  const neighbors: [number, number][] = isEvenRow
    ? [
        [row - 1, col - 1], [row - 1, col],
        [row,     col - 1], [row,     col + 1],
        [row + 1, col - 1], [row + 1, col],
      ]
    : [
        [row - 1, col], [row - 1, col + 1],
        [row,     col - 1], [row,     col + 1],
        [row + 1, col], [row + 1, col + 1],
      ];

  return neighbors
    .filter(([r, c]) => r >= 0 && r < ROWS && c >= 0 && c < COLS)
    .map(([r, c]) => r * COLS + c);
}
