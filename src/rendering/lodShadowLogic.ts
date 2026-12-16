import { CHUNK_SIZE, CHUNKS_PER_AXIS } from '../simulation/core';

export const SHADOW_FADE_START = 0.30;
export const SHADOW_OFF_THRESHOLD = 0.40;
export const SHADOW_ON_THRESHOLD = 0.35;

export const LOD0_SCREEN_RATIO = 0.25;
export const LOD1_SCREEN_RATIO = 0.08;

export type ShadowMode = 'real' | 'crossfade' | 'blob';

export interface ShadowHysteresisState {
  realShadowActive: boolean;
  mode: ShadowMode;
  /** 0 = full real shadow, 1 = full blob shadow */
  blobBlend: number;
}

export function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

/**
 * Normalizes camera distance into z in [0..1] where 0 = closest, 1 = farthest.
 */
export function computeNormalizedZoom(
  cameraDistance: number,
  minDistance: number,
  maxDistance: number,
): number {
  if (maxDistance <= minDistance) return 0;
  return clamp01((cameraDistance - minDistance) / (maxDistance - minDistance));
}

/**
 * Implements shadow zoom policy from spec 01 §3:
 * - z in [0, 0.30]: Real directional shadow 1024^2
 * - z in (0.30, 0.40]: Crossfade real -> blob
 * - z > 0.40: Shadow pass OFF
 * - Hysteresis: turns OFF when z > 0.40, turns back ON only when z <= 0.35
 */
export function updateShadowMode(
  z: number,
  prevRealShadowActive: boolean,
): ShadowHysteresisState {
  const clampedZ = clamp01(z);

  let realShadowActive = prevRealShadowActive;
  if (prevRealShadowActive && clampedZ > SHADOW_OFF_THRESHOLD) {
    realShadowActive = false;
  } else if (!prevRealShadowActive && clampedZ <= SHADOW_ON_THRESHOLD) {
    realShadowActive = true;
  }

  let blobBlend = 0;
  if (!realShadowActive) {
    blobBlend = 1;
  } else if (clampedZ > SHADOW_FADE_START) {
    blobBlend = clamp01(
      (clampedZ - SHADOW_FADE_START) / (SHADOW_OFF_THRESHOLD - SHADOW_FADE_START),
    );
  }

  let mode: ShadowMode = 'real';
  if (!realShadowActive) {
    mode = 'blob';
  } else if (blobBlend > 0) {
    mode = 'crossfade';
  }

  return {
    realShadowActive,
    mode,
    blobBlend,
  };
}

/**
 * Computes approximate projected screen-height ratio for an object of height `worldHeight`
 * at distance `distance` from perspective camera with vertical `fovRad`.
 */
export function computeScreenHeightRatio(
  worldHeight: number,
  distance: number,
  fovRad: number,
): number {
  if (distance <= 0.001 || fovRad <= 0.001) return 1;
  const viewHeight = 2 * distance * Math.tan(fovRad * 0.5);
  return worldHeight / viewHeight;
}

/**
 * Selects LOD tier per spec 01 §4:
 * - LOD 0: screenHeightRatio > 0.25 (detailed: AC, railings, signage)
 * - LOD 1: 0.08 .. 0.25 (main silhouette + roof)
 * - LOD 2: < 0.08 (10-12 tri box + atlas roof)
 */
export function selectLodLevel(screenHeightRatio: number): 0 | 1 | 2 {
  if (screenHeightRatio > LOD0_SCREEN_RATIO) return 0;
  if (screenHeightRatio >= LOD1_SCREEN_RATIO) return 1;
  return 2;
}

export interface ChunkBounds2D {
  chunkIndex: number;
  cx: number;
  cy: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
}

export function getChunkBounds(chunkIndex: number): ChunkBounds2D {
  const cx = chunkIndex % CHUNKS_PER_AXIS;
  const cy = Math.floor(chunkIndex / CHUNKS_PER_AXIS);
  const minX = cx * CHUNK_SIZE;
  const minZ = cy * CHUNK_SIZE;
  const maxX = minX + CHUNK_SIZE;
  const maxZ = minZ + CHUNK_SIZE;
  return {
    chunkIndex,
    cx,
    cy,
    minX,
    minZ,
    maxX,
    maxZ,
    centerX: (minX + maxX) * 0.5,
    centerZ: (minZ + maxZ) * 0.5,
  };
}

/**
 * Exact JS mirror of the GLSL night window hash in spec 01 §5:
 * float cell = floor(uv.x * 8) + floor(uv.y * 16) * 8;
 * float r = frac(sin(cell * 12.9898 + seed * 78.233) * 43758.5453);
 * float lit = step(r, _NightAmount * 0.7);
 */
export function computeNightWindowLit(
  u: number,
  v: number,
  seed: number,
  nightAmount: number,
  hasPower: boolean,
): number {
  if (!hasPower) return 0;
  const cell = Math.floor(u * 8) + Math.floor(v * 16) * 8;
  const raw = Math.sin(cell * 12.9898 + seed * 78.233) * 43758.5453;
  const r = raw - Math.floor(raw);
  return r <= nightAmount * 0.7 ? 1 : 0;
}
