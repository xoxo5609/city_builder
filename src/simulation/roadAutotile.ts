export type RoadPieceType = 'isolated' | 'deadend' | 'straight' | 'corner' | 'tee' | 'cross';

export interface RoadTileInfo {
  mask: number;
  piece: RoadPieceType;
  /** Clockwise rotation steps (0, 1, 2, 3 => 0°, 90°, 180°, 270°) */
  rotationSteps: 0 | 1 | 2 | 3;
  /** Angle in radians for Three.js Y rotation */
  rotationY: number;
}

/**
 * Bitmask convention from Spec 02 §5:
 * N = 1 (x, y+1), E = 2 (x+1, y), S = 4 (x, y-1), W = 8 (x-1, y)
 */
export function computeRoadMask(
  x: number,
  y: number,
  width: number,
  height: number,
  isRoadAt: (cx: number, cy: number) => boolean,
): number {
  const n = y + 1 < height && isRoadAt(x, y + 1) ? 1 : 0;
  const e = x + 1 < width && isRoadAt(x + 1, y) ? 2 : 0;
  const s = y - 1 >= 0 && isRoadAt(x, y - 1) ? 4 : 0;
  const w = x - 1 >= 0 && isRoadAt(x - 1, y) ? 8 : 0;
  return n | e | s | w;
}

/**
 * Maps 4-bit neighbor mask (0..15) to road piece archetype and clockwise 90° rotation steps.
 * Prototype orientations (step 0):
 * - deadend: points N (mask 1 -> +Z in grid y+1)
 * - straight: N-S (mask 5)
 * - corner: N+E (mask 3)
 * - tee: N+E+S (mask 7)
 * - cross / isolated: symmetric (0°)
 */
export function resolveRoadTile(mask: number): RoadTileInfo {
  let piece: RoadPieceType = 'isolated';
  let rotationSteps: 0 | 1 | 2 | 3 = 0;

  switch (mask & 0x0f) {
    case 0:
      piece = 'isolated';
      rotationSteps = 0;
      break;

    // Dead ends (N=1 -> 0°, E=2 -> 90°, S=4 -> 180°, W=8 -> 270°)
    case 1:
      piece = 'deadend';
      rotationSteps = 0;
      break;
    case 2:
      piece = 'deadend';
      rotationSteps = 1;
      break;
    case 4:
      piece = 'deadend';
      rotationSteps = 2;
      break;
    case 8:
      piece = 'deadend';
      rotationSteps = 3;
      break;

    // Straight (N+S=5 -> 0°, E+W=10 -> 90°)
    case 5:
      piece = 'straight';
      rotationSteps = 0;
      break;
    case 10:
      piece = 'straight';
      rotationSteps = 1;
      break;

    // Corners (N+E=3 -> 0°, E+S=6 -> 90°, S+W=12 -> 180°, W+N=9 -> 270°)
    case 3:
      piece = 'corner';
      rotationSteps = 0;
      break;
    case 6:
      piece = 'corner';
      rotationSteps = 1;
      break;
    case 12:
      piece = 'corner';
      rotationSteps = 2;
      break;
    case 9:
      piece = 'corner';
      rotationSteps = 3;
      break;

    // T-junctions (N+E+S=7 -> 0°, E+S+W=14 -> 90°, S+W+N=13 -> 180°, W+N+E=11 -> 270°)
    case 7:
      piece = 'tee';
      rotationSteps = 0;
      break;
    case 14:
      piece = 'tee';
      rotationSteps = 1;
      break;
    case 13:
      piece = 'tee';
      rotationSteps = 2;
      break;
    case 11:
      piece = 'tee';
      rotationSteps = 3;
      break;

    // 4-way cross
    case 15:
      piece = 'cross';
      rotationSteps = 0;
      break;
  }

  // Note: In Three.js XZ plane (+X = East, +Z = y+1 = N), rotating +Z toward +X (90° CW in grid)
  // corresponds to +Math.PI/2 around +Y.
  const rotationY = rotationSteps * (Math.PI * 0.5);
  return { mask, piece, rotationSteps, rotationY };
}

/**
 * Returns the affected cell and its in-bounds 4 cardinal neighbors (for local O(5) road update).
 */
export function getRoadUpdateCoords(
  x: number,
  y: number,
  width: number,
  height: number,
): Array<{ x: number; y: number }> {
  const coords: Array<{ x: number; y: number }> = [];
  if (x >= 0 && x < width && y >= 0 && y < height) coords.push({ x, y });
  if (y + 1 < height && x >= 0 && x < width) coords.push({ x, y: y + 1 });
  if (x + 1 < width && y >= 0 && y < height) coords.push({ x: x + 1, y });
  if (y - 1 >= 0 && x >= 0 && x < width) coords.push({ x, y: y - 1 });
  if (x - 1 >= 0 && y >= 0 && y < height) coords.push({ x: x - 1, y });
  return coords;
}
