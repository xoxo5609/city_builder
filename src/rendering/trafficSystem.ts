import { CityGrid, GRID_SIZE, coordToKey } from '../simulation/core';

export const TRAFFIC_POOL_SIZE = 150;
export const FIRE_TRUCK_POOL_SIZE = 3;
export const THAI_LANE_OFFSET = 0.2;
export const BASE_CAR_SPEED = 1.5;
export const CONGESTED_CAR_SPEED = 0.6;
export const CONGESTED_TRAFFIC_THRESHOLD = 180;
export const MIN_CAR_SPACING_TILES = 0.35;

export interface TrafficCarSlot {
  active: boolean;
  cellX: number;
  cellY: number;
  dirX: number; // -1, 0, 1
  dirZ: number; // -1, 0, 1
  nextCellX: number;
  nextCellY: number;
  nextDirX: number;
  nextDirZ: number;
  t: number; // 0..1 along current segment
  speed: number;
  p0x: number;
  p0z: number;
  p1x: number;
  p1z: number;
  p2x: number;
  p2z: number;
  worldX: number;
  worldZ: number;
  yaw: number;
  tintHex: number;
}

const CAR_TINTS = [0xe2e8f0, 0xf59e0b, 0xef4444, 0x38bdf8];
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1], // North (-Z)
  [1, 0],  // East (+X)
  [0, 1],  // South (+Z)
  [-1, 0], // West (-X)
];

/**
 * Computes Thai left-hand drive lateral offset vector (dz, -dx) * offset in Three.js XZ plane
 * (+X East, -Z North, +Z South, -X West).
 */
export function getThaiLeftLaneOffset(
  dx: number,
  dz: number,
  offset = THAI_LANE_OFFSET,
): { ox: number; oz: number } {
  return {
    ox: dz * offset || 0,
    oz: -dx * offset || 0,
  };
}

export class VisualTrafficPool {
  readonly slots: TrafficCarSlot[];
  private readonly spawnKeys = new Int32Array(2048);
  private readonly spawnCumWeights = new Float32Array(2048);
  private spawnCandidateCount = 0;
  private visibleTrafficSum = 0;
  private rngState = 0x9e3779b9;
  private spawnCooldown = 0;

  constructor(poolSize = TRAFFIC_POOL_SIZE) {
    this.slots = Array.from({ length: poolSize }, (_, i) => ({
      active: false,
      cellX: 0,
      cellY: 0,
      dirX: 1,
      dirZ: 0,
      nextCellX: 0,
      nextCellY: 0,
      nextDirX: 1,
      nextDirZ: 0,
      t: 0,
      speed: BASE_CAR_SPEED,
      p0x: 0,
      p0z: 0,
      p1x: 0,
      p1z: 0,
      p2x: 0,
      p2z: 0,
      worldX: 0,
      worldZ: 0,
      yaw: 0,
      tintHex: CAR_TINTS[i % CAR_TINTS.length],
    }));
  }

  private nextRand(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) % 100000) / 100000;
  }

  private refreshSpawnCandidates(
    grid: CityGrid,
    centerX: number,
    centerZ: number,
    viewHalfSpan: number,
  ): void {
    const minX = Math.max(0, Math.floor(centerX - viewHalfSpan));
    const maxX = Math.min(GRID_SIZE - 1, Math.ceil(centerX + viewHalfSpan));
    const minY = Math.max(0, Math.floor(centerZ - viewHalfSpan));
    const maxY = Math.min(GRID_SIZE - 1, Math.ceil(centerZ + viewHalfSpan));

    let count = 0;
    let totalW = 0;
    let trafficSum = 0;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (!grid.isRoad(x, y)) continue;
        const load = grid.traffic[coordToKey(x, y)];
        trafficSum += load;
        if (count < 2048) {
          const weight = load + 1;
          totalW += weight;
          this.spawnKeys[count] = coordToKey(x, y);
          this.spawnCumWeights[count] = totalW;
          count++;
        }
      }
    }
    this.spawnCandidateCount = count;
    this.visibleTrafficSum = trafficSum;
  }

  private pickWeightedRoadCell(): { x: number; y: number } | null {
    if (this.spawnCandidateCount === 0) return null;
    const total = this.spawnCumWeights[this.spawnCandidateCount - 1];
    if (total <= 0) return null;
    const r = this.nextRand() * total;
    let lo = 0;
    let hi = this.spawnCandidateCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.spawnCumWeights[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const key = this.spawnKeys[lo];
    return { x: key % GRID_SIZE, y: Math.floor(key / GRID_SIZE) };
  }

  setupNextSegment(
    grid: CityGrid,
    slot: TrafficCarSlot,
    fromCellX: number,
    fromCellY: number,
    inDirX: number,
    inDirZ: number,
    forcedOutDir?: readonly [number, number],
  ): boolean {
    if (!grid.isRoad(fromCellX, fromCellY)) return false;

    const validDirs: Array<readonly [number, number]> = [];
    const validWeights: number[] = [];
    let weightSum = 0;

    if (!forcedOutDir) {
      for (let i = 0; i < 4; i++) {
        const [dx, dz] = DIRS[i];
        if (dx === -inDirX && dz === -inDirZ) continue; // no U-turn unless dead end
        const nx = fromCellX + dx;
        const ny = fromCellY + dz;
        if (grid.isRoad(nx, ny)) {
          const w = grid.traffic[coordToKey(nx, ny)] + 1;
          validDirs.push(DIRS[i]);
          validWeights.push(w);
          weightSum += w;
        }
      }
    }

    let outDirX = inDirX;
    let outDirZ = inDirZ;
    if (forcedOutDir) {
      outDirX = forcedOutDir[0];
      outDirZ = forcedOutDir[1];
    } else if (validDirs.length > 0) {
      // Spec 10 §2: weighted random choice by traffic + 1
      let r = this.nextRand() * weightSum;
      let picked = validDirs[validDirs.length - 1];
      for (let i = 0; i < validDirs.length; i++) {
        r -= validWeights[i];
        if (r <= 0) {
          picked = validDirs[i];
          break;
        }
      }
      outDirX = picked[0];
      outDirZ = picked[1];
    } else if (grid.isRoad(fromCellX - inDirX, fromCellY - inDirZ)) {
      // Dead end: turn around
      outDirX = -inDirX;
      outDirZ = -inDirZ;
    } else {
      return false;
    }

    const leftIn = getThaiLeftLaneOffset(inDirX, inDirZ);
    const leftOut = getThaiLeftLaneOffset(outDirX, outDirZ);
    const cx = fromCellX + 0.5;
    const cz = fromCellY + 0.5;

    slot.cellX = fromCellX;
    slot.cellY = fromCellY;
    slot.dirX = inDirX;
    slot.dirZ = inDirZ;
    slot.nextDirX = outDirX;
    slot.nextDirZ = outDirZ;
    slot.nextCellX = fromCellX + outDirX;
    slot.nextCellY = fromCellY + outDirZ;

    slot.p0x = cx - inDirX * 0.5 + leftIn.ox;
    slot.p0z = cz - inDirZ * 0.5 + leftIn.oz;
    slot.p2x = cx + outDirX * 0.5 + leftOut.ox;
    slot.p2z = cz + outDirZ * 0.5 + leftOut.oz;

    if (inDirX === outDirX && inDirZ === outDirZ) {
      // Straight: midpoint control makes Bezier identical to linear lerp
      slot.p1x = (slot.p0x + slot.p2x) * 0.5;
      slot.p1z = (slot.p0z + slot.p2z) * 0.5;
    } else if (inDirX === -outDirX && inDirZ === -outDirZ) {
      // Dead-end 180 turn inside the cell
      slot.p1x = cx - inDirX * 0.25;
      slot.p1z = cz - inDirZ * 0.25;
    } else {
      // Spec 10 §2: Quadratic Bezier control point = intersection of incoming and outgoing lane lines
      if (inDirX !== 0) {
        slot.p1x = slot.p2x;
        slot.p1z = slot.p0z;
      } else {
        slot.p1x = slot.p0x;
        slot.p1z = slot.p2z;
      }
    }

    const load = grid.traffic[coordToKey(fromCellX, fromCellY)];
    slot.speed = load > CONGESTED_TRAFFIC_THRESHOLD ? CONGESTED_CAR_SPEED : BASE_CAR_SPEED;
    slot.t = 0;
    return true;
  }

  private hasNearbyCarInCell(
    cellX: number,
    cellY: number,
    dirX: number,
    dirZ: number,
    targetT: number,
    excludeSlot?: TrafficCarSlot,
  ): boolean {
    for (let i = 0; i < this.slots.length; i++) {
      const other = this.slots[i];
      if (!other.active || other === excludeSlot) continue;
      if (
        other.cellX === cellX &&
        other.cellY === cellY &&
        other.dirX === dirX &&
        other.dirZ === dirZ &&
        Math.abs(other.t - targetT) < MIN_CAR_SPACING_TILES
      ) {
        return true;
      }
    }
    return false;
  }

  private trySpawnCar(grid: CityGrid): boolean {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.active) continue;

      const cell = this.pickWeightedRoadCell();
      if (!cell) return false;

      const dirs: Array<readonly [number, number]> = [];
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[d];
        if (grid.isRoad(cell.x + dx, cell.y + dz)) {
          dirs.push(DIRS[d]);
        }
      }
      if (dirs.length === 0) return false;
      const pick = dirs[Math.floor(this.nextRand() * dirs.length)];
      const initialT = this.nextRand() * 0.35;
      if (this.hasNearbyCarInCell(cell.x, cell.y, pick[0], pick[1], initialT)) {
        return false;
      }
      if (!this.setupNextSegment(grid, slot, cell.x, cell.y, pick[0], pick[1])) {
        return false;
      }

      slot.active = true;
      slot.t = initialT;
      this.evaluateSlotTransform(slot);
      return true;
    }
    return false;
  }

  evaluateSlotTransform(slot: TrafficCarSlot): void {
    const t = slot.t;
    const omt = 1 - t;
    slot.worldX = omt * omt * slot.p0x + 2 * omt * t * slot.p1x + t * t * slot.p2x;
    slot.worldZ = omt * omt * slot.p0z + 2 * omt * t * slot.p1z + t * t * slot.p2z;

    const tx = 2 * omt * (slot.p1x - slot.p0x) + 2 * t * (slot.p2x - slot.p1x);
    const tz = 2 * omt * (slot.p1z - slot.p0z) + 2 * t * (slot.p2z - slot.p1z);
    if (tx * tx + tz * tz > 1e-6) {
      // Vehicle mesh faces +Z natively; atan2(tx, tz) aligns +Z nose with travel tangent
      slot.yaw = Math.atan2(tx, tz);
    }
  }

  step(
    grid: CityGrid,
    dt: number,
    centerX: number,
    centerZ: number,
    viewHalfSpan: number,
    maxActiveCars = this.slots.length,
  ): number {
    const despawnHalf = viewHalfSpan + 9;
    let activeCount = 0;

    // 1. Evict cars whose current road tile was bulldozed or scrolled far outside viewport
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;

      if (
        !grid.isRoad(slot.cellX, slot.cellY) ||
        Math.abs(slot.cellX + 0.5 - centerX) > despawnHalf ||
        Math.abs(slot.cellY + 0.5 - centerZ) > despawnHalf
      ) {
        slot.active = false;
        continue;
      }

      const cellLoad = grid.traffic[coordToKey(slot.cellX, slot.cellY)];
      slot.speed = cellLoad > CONGESTED_TRAFFIC_THRESHOLD ? CONGESTED_CAR_SPEED : BASE_CAR_SPEED;

      // Spec 10 §2: Maintain >= 0.35 tile following gap from car ahead (same cell or next cell)
      let allowedT = slot.t + slot.speed * dt;
      for (let j = 0; j < this.slots.length; j++) {
        if (i === j) continue;
        const ahead = this.slots[j];
        if (!ahead.active) continue;
        if (
          ahead.cellX === slot.cellX &&
          ahead.cellY === slot.cellY &&
          ahead.dirX === slot.dirX &&
          ahead.dirZ === slot.dirZ &&
          ahead.t > slot.t
        ) {
          const maxFollowT = ahead.t - MIN_CAR_SPACING_TILES;
          if (allowedT > maxFollowT) {
            allowedT = Math.max(slot.t, maxFollowT);
          }
        } else if (
          ahead.cellX === slot.nextCellX &&
          ahead.cellY === slot.nextCellY &&
          ahead.dirX === slot.nextDirX &&
          ahead.dirZ === slot.nextDirZ
        ) {
          const maxFollowT = 1 + ahead.t - MIN_CAR_SPACING_TILES;
          if (allowedT > maxFollowT) {
            allowedT = Math.max(slot.t, maxFollowT);
          }
        }
      }

      slot.t = allowedT;
      while (slot.t >= 1) {
        slot.t -= 1;
        const nx = slot.nextCellX;
        const ny = slot.nextCellY;
        if (
          Math.abs(nx + 0.5 - centerX) > despawnHalf ||
          Math.abs(ny + 0.5 - centerZ) > despawnHalf ||
          !grid.isRoad(nx, ny)
        ) {
          slot.active = false;
          break;
        }
        const ok = this.setupNextSegment(grid, slot, nx, ny, slot.nextDirX, slot.nextDirZ);
        if (!ok) {
          slot.active = false;
          break;
        }
      }

      if (slot.active) {
        this.evaluateSlotTransform(slot);
        activeCount++;
      }
    }

    // 2. Spec 10 §3: target = min(150, visibleTrafficSum / 100)
    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0) {
      this.spawnCooldown = 0.25;
      this.refreshSpawnCandidates(grid, centerX, centerZ, viewHalfSpan);
      const targetActive = Math.min(
        this.slots.length,
        maxActiveCars,
        Math.floor(this.visibleTrafficSum / 100),
      );

      // Trim excess cars cleanly back to pool if target drops
      if (activeCount > targetActive) {
        for (let i = this.slots.length - 1; i >= 0 && activeCount > targetActive; i--) {
          if (this.slots[i].active) {
            this.slots[i].active = false;
            activeCount--;
          }
        }
      }

      for (let attempts = 0; attempts < 14 && activeCount < targetActive; attempts++) {
        if (this.trySpawnCar(grid)) activeCount++;
        else break;
      }
    }

    return activeCount;
  }
}
