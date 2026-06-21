// ─────────────────────────────────────────────────────────────────────────────
// Hex grid utilities — pointy-top offset grid
// Grid: 16 columns × 16 rows = 256 tiles
// ─────────────────────────────────────────────────────────────────────────────

export const COLS = 16;
export const ROWS = 16;

export interface HexPoint {
  x: number;
  y: number;
}

/**
 * Returns the pixel center of a hex tile given its id.
 * Pointy-top hex layout with odd-row offset.
 */
export function hexCenter(tileId: number, hexSize: number, originX: number, originY: number): HexPoint {
  const col = tileId % COLS;
  const row = Math.floor(tileId / COLS);

  const w = hexSize * Math.sqrt(3);
  const h = hexSize * 2;
  
  // Shift odd rows by half the width of a hex
  const x = originX + col * w + (row % 2 === 1 ? w / 2 : 0);
  const y = originY + row * (h * 0.75);

  return { x, y };
}

/**
 * Returns the 6 corner points of a pointy-top hex centered at (cx, cy).
 */
export function hexCorners(cx: number, cy: number, size: number): number[] {
  const pts: number[] = [];
  for (let i = 0; i < 6; i++) {
    const angleDeg = 60 * i - 30; // pointy-top: start at -30°
    const angleRad = (Math.PI / 180) * angleDeg;
    pts.push(cx + size * Math.cos(angleRad), cy + size * Math.sin(angleRad));
  }
  return pts;
}

/**
 * Given pixel coordinates, returns the nearest tile id (or -1 if none).
 */
export function pixelToTileId(
  px: number,
  py: number,
  hexSize: number,
  originX: number,
  originY: number
): number {
  let bestId = -1;
  let bestDist = Infinity;
  const threshold = hexSize * 1.15; // slight buffer for selection tolerance

  for (let id = 0; id < COLS * ROWS; id++) {
    const { x, y } = hexCenter(id, hexSize, originX, originY);
    const dist = Math.hypot(px - x, py - y);
    if (dist < bestDist && dist < threshold) {
      bestDist = dist;
      bestId = id;
    }
  }
  return bestId;
}

/**
 * Owner color palette — deterministic HSL color from faction name.
 */
export function ownerColor(owner: string | null): number {
  if (!owner) return 0x22223b; // neutral dark (custom premium dark gray/blue)

  // Hash faction name (e.g. "r/funny") to a hue
  let hash = 0;
  for (let i = 0; i < owner.length; i++) {
    hash = owner.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  // Use a premium looking HSL (70% saturation, 45% lightness)
  return hslToHex(hue, 70, 45);
}

function hslToHex(h: number, s: number, l: number): number {
  s /= 100; l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color);
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}
