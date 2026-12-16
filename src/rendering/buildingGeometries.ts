import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ATLAS_CELLS, getAtlasUvRect } from './proceduralTextures';
import { ZoneType } from '../simulation/core';
import { SeededRng } from '../simulation/rng';
import type { FacilityType } from '../simulation/utilitiesAndServices';

export type BuildingModelTypeId =
  | 'R_L1'
  | 'R_L2'
  | 'R_L3'
  | 'C_L1'
  | 'C_L2'
  | 'C_L3'
  | 'I_L1'
  | 'I_L2'
  | 'I_L3'
  | 'R_2x2'
  | 'R_3x3'
  | 'C_2x2'
  | 'C_3x3'
  | 'I_2x2'
  | 'I_3x3';

export type BuildingLodLevel = 0 | 1 | 2;

export const ALL_1X1_TYPE_IDS: BuildingModelTypeId[] = [
  'R_L1',
  'R_L2',
  'R_L3',
  'C_L1',
  'C_L2',
  'C_L3',
  'I_L1',
  'I_L2',
  'I_L3',
];

export const ALL_MERGED_TYPE_IDS: BuildingModelTypeId[] = [
  'R_2x2',
  'R_3x3',
  'C_2x2',
  'C_3x3',
  'I_2x2',
  'I_3x3',
];

interface BoxPartSpec {
  kind?: 'box' | 'gable';
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
  wallTile: readonly [number, number];
  roofTile: readonly [number, number];
  windowUvScale: number;
  aoBottom: number;
  aoTop: number;
  cullBottom?: boolean;
  /** Optional gable ridge axis for kind === 'gable' */
  ridgeAxis?: 'x' | 'z';
}

function buildTexturedBoxPart(spec: BoxPartSpec): THREE.BufferGeometry {
  if (spec.kind === 'gable') {
    return buildGableRoofPart(spec);
  }

  const hw = spec.w * 0.5;
  const hd = spec.d * 0.5;
  const y0 = spec.y;
  const y1 = spec.y + spec.h;

  const wallRect = getAtlasUvRect(spec.wallTile[0], spec.wallTile[1]);
  const roofRect = getAtlasUvRect(spec.roofTile[0], spec.roofTile[1]);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const uv1s: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const pushFace = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    normal: [number, number, number],
    rect: { u0: number; v0: number; u1: number; v1: number },
    isWall: boolean,
    ao0: number,
    ao1: number,
  ) => {
    const baseIdx = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    normals.push(...normal, ...normal, ...normal, ...normal);
    uvs.push(rect.u0, rect.v0, rect.u1, rect.v0, rect.u1, rect.v1, rect.u0, rect.v1);
    const ws = isWall ? spec.windowUvScale : 0;
    uv1s.push(0, 0, ws, 0, ws, ws, 0, ws);
    colors.push(ao0, ao0, ao0, ao0, ao0, ao0, ao1, ao1, ao1, ao1, ao1, ao1);
    indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3);
  };

  // +Z front
  pushFace(
    [spec.x - hw, y0, spec.z + hd],
    [spec.x + hw, y0, spec.z + hd],
    [spec.x + hw, y1, spec.z + hd],
    [spec.x - hw, y1, spec.z + hd],
    [0, 0, 1],
    wallRect,
    true,
    spec.aoBottom,
    spec.aoTop,
  );
  // -Z back
  pushFace(
    [spec.x + hw, y0, spec.z - hd],
    [spec.x - hw, y0, spec.z - hd],
    [spec.x - hw, y1, spec.z - hd],
    [spec.x + hw, y1, spec.z - hd],
    [0, 0, -1],
    wallRect,
    true,
    spec.aoBottom,
    spec.aoTop,
  );
  // +X right
  pushFace(
    [spec.x + hw, y0, spec.z + hd],
    [spec.x + hw, y0, spec.z - hd],
    [spec.x + hw, y1, spec.z - hd],
    [spec.x + hw, y1, spec.z + hd],
    [1, 0, 0],
    wallRect,
    true,
    spec.aoBottom,
    spec.aoTop,
  );
  // -X left
  pushFace(
    [spec.x - hw, y0, spec.z - hd],
    [spec.x - hw, y0, spec.z + hd],
    [spec.x - hw, y1, spec.z + hd],
    [spec.x - hw, y1, spec.z - hd],
    [-1, 0, 0],
    wallRect,
    true,
    spec.aoBottom,
    spec.aoTop,
  );
  // +Y roof
  pushFace(
    [spec.x - hw, y1, spec.z + hd],
    [spec.x + hw, y1, spec.z + hd],
    [spec.x + hw, y1, spec.z - hd],
    [spec.x - hw, y1, spec.z - hd],
    [0, 1, 0],
    roofRect,
    false,
    spec.aoTop,
    spec.aoTop,
  );

  if (!spec.cullBottom) {
    pushFace(
      [spec.x - hw, y0, spec.z - hd],
      [spec.x + hw, y0, spec.z - hd],
      [spec.x + hw, y0, spec.z + hd],
      [spec.x - hw, y0, spec.z + hd],
      [0, -1, 0],
      roofRect,
      false,
      spec.aoBottom,
      spec.aoBottom,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1s, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Thai pitched gable roof prism (6 triangles, zero bottom triangles), UV0 mapped to atlas roof tiles.
 */
function buildGableRoofPart(spec: BoxPartSpec): THREE.BufferGeometry {
  const hw = spec.w * 0.5;
  const hd = spec.d * 0.5;
  const y0 = spec.y;
  const y1 = spec.y + spec.h;
  const wallRect = getAtlasUvRect(spec.wallTile[0], spec.wallTile[1]);
  const roofRect = getAtlasUvRect(spec.roofTile[0], spec.roofTile[1]);
  const axis = spec.ridgeAxis ?? 'x';

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const uv1s: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    rect: { u0: number; v0: number; u1: number; v1: number },
    aoA: number,
    aoB: number,
    aoC: number,
  ) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    const base = positions.length / 3;
    positions.push(...a, ...b, ...c);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(rect.u0, rect.v0, rect.u1, rect.v0, (rect.u0 + rect.u1) * 0.5, rect.v1);
    uv1s.push(0, 0, 0, 0, 0, 0);
    colors.push(aoA, aoA, aoA, aoB, aoB, aoB, aoC, aoC, aoC);
    indices.push(base, base + 1, base + 2);
  };

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    rect: { u0: number; v0: number; u1: number; v1: number },
    ao0: number,
    ao1: number,
  ) => {
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0];
    const vy = p2[1] - p0[1];
    const vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(rect.u0, rect.v0, rect.u1, rect.v0, rect.u1, rect.v1, rect.u0, rect.v1);
    uv1s.push(0, 0, 0, 0, 0, 0, 0, 0);
    colors.push(ao0, ao0, ao0, ao0, ao0, ao0, ao1, ao1, ao1, ao1, ao1, ao1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  if (axis === 'x') {
    // Ridge runs along X: ends at -X and +X
    const rL: [number, number, number] = [spec.x - hw, y1, spec.z];
    const rR: [number, number, number] = [spec.x + hw, y1, spec.z];
    const fl: [number, number, number] = [spec.x - hw, y0, spec.z + hd];
    const fr: [number, number, number] = [spec.x + hw, y0, spec.z + hd];
    const br: [number, number, number] = [spec.x + hw, y0, spec.z - hd];
    const bl: [number, number, number] = [spec.x - hw, y0, spec.z - hd];

    pushQuad(fl, fr, rR, rL, roofRect, spec.aoBottom, spec.aoTop);
    pushQuad(br, bl, rL, rR, roofRect, spec.aoBottom, spec.aoTop);
    pushTri(bl, fl, rL, wallRect, spec.aoBottom, spec.aoBottom, spec.aoTop);
    pushTri(fr, br, rR, wallRect, spec.aoBottom, spec.aoBottom, spec.aoTop);
  } else {
    // Ridge runs along Z: ends at +Z and -Z
    const rF: [number, number, number] = [spec.x, y1, spec.z + hd];
    const rB: [number, number, number] = [spec.x, y1, spec.z - hd];
    const fl: [number, number, number] = [spec.x - hw, y0, spec.z + hd];
    const fr: [number, number, number] = [spec.x + hw, y0, spec.z + hd];
    const br: [number, number, number] = [spec.x + hw, y0, spec.z - hd];
    const bl: [number, number, number] = [spec.x - hw, y0, spec.z - hd];

    pushQuad(bl, fl, rF, rB, roofRect, spec.aoBottom, spec.aoTop);
    pushQuad(fr, br, rB, rF, roofRect, spec.aoBottom, spec.aoTop);
    pushTri(fl, fr, rF, wallRect, spec.aoBottom, spec.aoBottom, spec.aoTop);
    pushTri(br, bl, rB, wallRect, spec.aoBottom, spec.aoBottom, spec.aoTop);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1s, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

function clampPartToMargin(part: BoxPartSpec, footprintW: number, footprintD: number): BoxPartSpec {
  const maxHalfX = footprintW * 0.5 - 0.05;
  const maxHalfZ = footprintD * 0.5 - 0.05;
  const xMin = Math.max(-maxHalfX, part.x - part.w * 0.5);
  const xMax = Math.min(maxHalfX, part.x + part.w * 0.5);
  const zMin = Math.max(-maxHalfZ, part.z - part.d * 0.5);
  const zMax = Math.min(maxHalfZ, part.z + part.d * 0.5);
  return {
    ...part,
    x: (xMin + xMax) * 0.5,
    z: (zMin + zMax) * 0.5,
    w: Math.max(0.02, xMax - xMin),
    d: Math.max(0.02, zMax - zMin),
    y: Math.max(0, part.y),
  };
}

function mergeBuildingParts(
  parts: BoxPartSpec[],
  footprintW = 1,
  footprintD = 1,
): THREE.BufferGeometry {
  const clamped = parts.map((p) => clampPartToMargin(p, footprintW, footprintD));
  const geos = clamped.map(buildTexturedBoxPart);
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export function resolveBuildingModelKey(
  zone: ZoneType,
  level: number,
  width: number,
  depth: number,
  variant: number,
): string {
  if (width >= 3 && depth >= 3) {
    return `${zone}_3x3_V${Math.abs(variant) % 2}`;
  }
  if (width >= 2 && depth >= 2) {
    return `${zone}_2x2_V${Math.abs(variant) % 2}`;
  }
  const lvl = Math.max(1, Math.min(3, Math.round(level)));
  return `${zone}_L${lvl}_V${Math.abs(variant) % 4}`;
}

export function getFootprintForTypeId(typeId: BuildingModelTypeId): { w: number; d: number } {
  if (typeId.endsWith('_3x3')) return { w: 3, d: 3 };
  if (typeId.endsWith('_2x2')) return { w: 2, d: 2 };
  return { w: 1, d: 1 };
}

const THAI_SIGN_TILES = [
  ATLAS_CELLS.SIGN_CHOKCHAI,
  ATLAS_CELLS.SIGN_BAANNA,
  ATLAS_CELLS.SIGN_SUKJAI,
  ATLAS_CELLS.SIGN_SOMCHAI,
  ATLAS_CELLS.SIGN_DARAMART,
  ATLAS_CELLS.SIGN_MAENAM,
] as const;

const SHOP_TILES = [
  ATLAS_CELLS.SHOP_BLUE_SHUTTER,
  ATLAS_CELLS.SHOP_RED_MARKET,
  ATLAS_CELLS.SHOP_GREEN_CAFE,
  ATLAS_CELLS.SHOP_YELLOW_MART,
  ATLAS_CELLS.SHOP_ORANGE_BAKERY,
  ATLAS_CELLS.SHOP_CYAN_CLINIC,
  ATLAS_CELLS.SHOP_MALL_ARCADE,
  ATLAS_CELLS.SHOP_BOUTIQUE_NIGHT,
] as const;

/**
 * Spec 11 §2: Deterministic procedural building generator.
 * Same (typeId, variant, seed, lod) always yields an identical geometry.
 */
export function generateBuildingGeometry(
  typeId: BuildingModelTypeId,
  variant: number,
  seed: number,
  lod: BuildingLodLevel,
): THREE.BufferGeometry {
  const typeHash =
    typeId.charCodeAt(0) * 131 +
    typeId.charCodeAt(typeId.length - 1) * 37 +
    typeId.length * 17;
  const rng = new SeededRng((seed ^ (variant * 2654435761) ^ typeHash) >>> 0);
  const { w: fpW, d: fpD } = getFootprintForTypeId(typeId);
  const v = Math.abs(variant);

  const wallResChoices = [
    ATLAS_CELLS.RES_WALL,
    ATLAS_CELLS.RES_WARM_WALL,
    ATLAS_CELLS.WIN_THAI_SHUTTER,
    ATLAS_CELLS.WIN_BALCONY_APARTMENT,
  ];
  const wallComChoices = [
    ATLAS_CELLS.COM_GLASS,
    ATLAS_CELLS.COM_FIN_GLASS,
    ATLAS_CELLS.WIN_GOLD_TOWER,
    ATLAS_CELLS.SHOP_MALL_ARCADE,
  ];
  const wallIndChoices = [
    ATLAS_CELLS.IND_WALL,
    ATLAS_CELLS.IND_RUST_CLADDING,
    ATLAS_CELLS.IND_WAREHOUSE_SILVER,
    ATLAS_CELLS.WIN_IND_CLERESTORY,
  ];

  const signTile = THAI_SIGN_TILES[(v + rng.nextInt(6)) % THAI_SIGN_TILES.length];
  const shopTile = SHOP_TILES[(v + rng.nextInt(8)) % SHOP_TILES.length];
  const signOffset = rng.next() * 0.16 - 0.08;
  const tankSide = v % 2 === 0 ? -1 : 1;

  // === LOD 2: 5-face box (10 triangles) ===
  if (lod === 2) {
    const bw = fpW - 0.14;
    const bd = fpD - 0.14;
    const wallTile = typeId.startsWith('R')
      ? wallResChoices[v % wallResChoices.length]
      : typeId.startsWith('C')
        ? wallComChoices[v % wallComChoices.length]
        : wallIndChoices[v % wallIndChoices.length];
    const roofTile = typeId.startsWith('R')
      ? typeId === 'R_L1'
        ? ATLAS_CELLS.ROOF_THAI_GABLE_RED
        : ATLAS_CELLS.RES_ROOF
      : typeId.startsWith('C')
        ? ATLAS_CELLS.COM_ROOF
        : ATLAS_CELLS.IND_ROOF;
    return mergeBuildingParts(
      [
        {
          w: bw,
          h: 1.0,
          d: bd,
          x: 0,
          y: 0,
          z: 0,
          wallTile,
          roofTile,
          windowUvScale: 1,
          aoBottom: 0.55,
          aoTop: 1.0,
          cullBottom: true,
        },
      ],
      fpW,
      fpD,
    );
  }

  // === 1x1 BUILDINGS (36 models: R/C/I x L1..3 x V0..3) ===
  if (fpW === 1 && fpD === 1) {
    if (typeId === 'R_L1') {
      const wallTile = wallResChoices[v % 4];
      const roofTile = v % 2 === 0 ? ATLAS_CELLS.ROOF_THAI_GABLE_RED : ATLAS_CELLS.ROOF_TERRACOTTA_TILE;
      if (lod === 1) {
        return mergeBuildingParts(
          [
            { w: 0.78, h: 0.62, d: 0.74, x: 0, y: 0, z: 0, wallTile, roofTile, windowUvScale: 0.8, aoBottom: 0.56, aoTop: 0.94, cullBottom: true },
            { kind: 'gable', w: 0.84, h: 0.38, d: 0.80, x: 0, y: 0.62, z: 0, wallTile: ATLAS_CELLS.WALL_STUCCO_CREAM, roofTile, windowUvScale: 0, aoBottom: 0.86, aoTop: 1.0, ridgeAxis: v % 2 === 0 ? 'x' : 'z' },
          ],
          1,
          1,
        );
      }
      const parts: BoxPartSpec[] = [
        // Thai raised concrete plinth
        { w: 0.84, h: 0.08, d: 0.82, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.WALL_CONCRETE, windowUvScale: 0, aoBottom: 0.50, aoTop: 0.78, cullBottom: true },
        // House / shophouse main body
        { w: 0.74, h: 0.54, d: 0.70, x: 0, y: 0.08, z: 0, wallTile, roofTile, windowUvScale: 0.85, aoBottom: 0.70, aoTop: 0.96, cullBottom: true },
        // Veranda awning on street side
        { w: 0.64, h: 0.06, d: 0.14, x: 0, y: 0.42, z: 0.38, wallTile: ATLAS_CELLS.AWNING_STRIPE, roofTile: ATLAS_CELLS.AWNING_STRIPE, windowUvScale: 0, aoBottom: 0.74, aoTop: 0.96, cullBottom: true },
        // Pitched Thai red-brown gable roof
        { kind: 'gable', w: 0.84, h: 0.38, d: 0.80, x: 0, y: 0.62, z: 0, wallTile: ATLAS_CELLS.WALL_TEAK_WOOD, roofTile, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, ridgeAxis: v % 2 === 0 ? 'x' : 'z' },
        // Outdoor AC condenser
        { w: 0.14, h: 0.11, d: 0.08, x: tankSide * 0.24, y: 0.30, z: 0.37, wallTile: ATLAS_CELLS.ROOF_AC_UNIT, roofTile: ATLAS_CELLS.ROOF_AC_UNIT, windowUvScale: 0, aoBottom: 0.75, aoTop: 0.95, cullBottom: true },
      ];
      if (v >= 2) {
        // Side terrace + Thai blue water tank
        parts.push({ w: 0.22, h: 0.18, d: 0.22, x: -tankSide * 0.26, y: 0.08, z: -0.24, wallTile: ATLAS_CELLS.ROOF_TANK_BLUE, roofTile: ATLAS_CELLS.ROOF_TANK_BLUE, windowUvScale: 0, aoBottom: 0.75, aoTop: 0.98, cullBottom: true });
      }
      return mergeBuildingParts(parts, 1, 1);
    }

    if (typeId === 'R_L2') {
      // 3-5 story Thai shophouse / low-rise apartment
      const wallTile = wallResChoices[v % 4];
      const roofTile = v % 3 === 0 ? ATLAS_CELLS.ROOF_THAI_GABLE_RED : ATLAS_CELLS.RES_ROOF;
      if (lod === 1) {
        return mergeBuildingParts(
          [
            { w: 0.78, h: 0.84, d: 0.76, x: 0, y: 0, z: 0, wallTile, roofTile, windowUvScale: 1, aoBottom: 0.55, aoTop: 0.96, cullBottom: true },
            { w: 0.46, h: 0.16, d: 0.44, x: 0, y: 0.84, z: 0, wallTile: ATLAS_CELLS.WALL_STUCCO_CREAM, roofTile, windowUvScale: 0, aoBottom: 0.82, aoTop: 1.0, cullBottom: true },
          ],
          1,
          1,
        );
      }
      const parts: BoxPartSpec[] = [
        { w: 0.82, h: 0.20, d: 0.80, x: 0, y: 0, z: 0, wallTile: v % 2 === 0 ? shopTile : ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.WALL_CONCRETE, windowUvScale: 0.4, aoBottom: 0.50, aoTop: 0.82, cullBottom: true },
        { w: 0.74, h: 0.62, d: 0.72, x: 0, y: 0.20, z: 0, wallTile, roofTile, windowUvScale: 1, aoBottom: 0.70, aoTop: 0.98, cullBottom: true },
        { w: 0.78, h: 0.04, d: 0.76, x: 0, y: 0.50, z: 0, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.68, aoTop: 0.92, cullBottom: true },
        // Awning + shop sign for ground Thai shophouse vibe
        { w: 0.68, h: 0.05, d: 0.12, x: 0, y: 0.21, z: 0.39, wallTile: ATLAS_CELLS.AWNING_STRIPE, roofTile: ATLAS_CELLS.AWNING_STRIPE, windowUvScale: 0, aoBottom: 0.72, aoTop: 0.95, cullBottom: true },
        // Blue rooftop water tank + stair penthouse + AC unit
        { w: 0.34, h: 0.14, d: 0.32, x: -tankSide * 0.14, y: 0.82, z: -0.10, wallTile: ATLAS_CELLS.WALL_STUCCO_CREAM, roofTile, windowUvScale: 0, aoBottom: 0.80, aoTop: 1.0, cullBottom: true },
        { w: 0.14, h: 0.16, d: 0.14, x: tankSide * 0.22, y: 0.82, z: 0.18, wallTile: ATLAS_CELLS.ROOF_TANK_BLUE, roofTile: ATLAS_CELLS.ROOF_TANK_BLUE, windowUvScale: 0, aoBottom: 0.78, aoTop: 1.0, cullBottom: true },
        { w: 0.14, h: 0.09, d: 0.12, x: tankSide * 0.20, y: 0.82, z: -0.18, wallTile: ATLAS_CELLS.ROOF_AC_UNIT, roofTile: ATLAS_CELLS.ROOF_AC_UNIT, windowUvScale: 0, aoBottom: 0.76, aoTop: 0.98, cullBottom: true },
      ];
      if (v % 2 === 1) {
        parts.push({ w: 0.42, h: 0.10, d: 0.06, x: signOffset, y: 0.28, z: 0.40, wallTile: signTile, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, cullBottom: true });
      }
      return mergeBuildingParts(parts, 1, 1);
    }

    if (typeId === 'R_L3') {
      // High-rise residential tower
      const wallTile = wallResChoices[v % 4];
      const roofTile = v === 3 ? ATLAS_CELLS.ROOF_SOLAR_ARRAY : ATLAS_CELLS.RES_ROOF;
      if (lod === 1) {
        return mergeBuildingParts(
          [
            { w: 0.78, h: 0.84, d: 0.78, x: 0, y: 0, z: 0, wallTile, roofTile, windowUvScale: 1, aoBottom: 0.55, aoTop: 0.98, cullBottom: true },
            { w: 0.44, h: 0.16, d: 0.44, x: 0, y: 0.84, z: 0, wallTile: ATLAS_CELLS.WIN_BALCONY_APARTMENT, roofTile, windowUvScale: 0.5, aoBottom: 0.80, aoTop: 1.0, cullBottom: true },
          ],
          1,
          1,
        );
      }
      return mergeBuildingParts(
        [
          { w: 0.82, h: 0.14, d: 0.82, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 0, aoBottom: 0.50, aoTop: 0.80, cullBottom: true },
          { w: 0.72, h: 0.70, d: 0.72, x: v === 2 ? 0.03 : 0, y: 0.14, z: 0, wallTile, roofTile, windowUvScale: 1, aoBottom: 0.72, aoTop: 0.98, cullBottom: true },
          { w: 0.76, h: 0.04, d: 0.76, x: 0, y: 0.46, z: 0, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.68, aoTop: 0.92, cullBottom: true },
          { w: 0.76, h: 0.05, d: 0.76, x: 0, y: 0.84, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile, windowUvScale: 0, aoBottom: 0.78, aoTop: 1.0, cullBottom: true },
          { w: 0.42, h: 0.11, d: 0.42, x: 0, y: 0.89, z: 0, wallTile: ATLAS_CELLS.WIN_BALCONY_APARTMENT, roofTile, windowUvScale: 0.5, aoBottom: 0.78, aoTop: 1.0, cullBottom: true },
          { w: 0.13, h: 0.09, d: 0.13, x: -0.22, y: 0.89, z: 0.20, wallTile: ATLAS_CELLS.ROOF_TANK_BLUE, roofTile: ATLAS_CELLS.ROOF_TANK_BLUE, windowUvScale: 0, aoBottom: 0.76, aoTop: 1.0, cullBottom: true },
          { w: 0.14, h: 0.07, d: 0.14, x: 0.22, y: 0.89, z: -0.20, wallTile: ATLAS_CELLS.ROOF_EQUIP, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.76, aoTop: 1.0, cullBottom: true },
        ],
        1,
        1,
      );
    }

    if (typeId === 'C_L1') {
      // Thai shophouse & small retail store with awning & fictional signboard
      const wallTile = v % 2 === 0 ? ATLAS_CELLS.WALL_SHOPHOUSE_RIB : ATLAS_CELLS.WIN_THAI_SHUTTER;
      const roofTile = v % 2 === 0 ? ATLAS_CELLS.ROOF_THAI_GABLE_RED : ATLAS_CELLS.RES_ROOF;
      if (lod === 1) {
        return mergeBuildingParts(
          [
            { w: 0.82, h: 0.78, d: 0.78, x: 0, y: 0, z: 0, wallTile: shopTile, roofTile, windowUvScale: 0.9, aoBottom: 0.55, aoTop: 0.96, cullBottom: true },
            { w: 0.46, h: 0.22, d: 0.42, x: 0, y: 0.78, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile, windowUvScale: 0, aoBottom: 0.82, aoTop: 1.0, cullBottom: true },
          ],
          1,
          1,
        );
      }
      return mergeBuildingParts(
        [
          { w: 0.82, h: 0.42, d: 0.78, x: 0, y: 0, z: 0, wallTile: shopTile, roofTile: ATLAS_CELLS.WALL_CONCRETE, windowUvScale: 0.6, aoBottom: 0.50, aoTop: 0.85, cullBottom: true },
          { w: 0.78, h: 0.36, d: 0.74, x: 0, y: 0.42, z: 0, wallTile, roofTile, windowUvScale: 0.9, aoBottom: 0.72, aoTop: 0.96, cullBottom: true },
          // Street awning + Thai fictional shop sign
          { w: 0.72, h: 0.07, d: 0.14, x: 0, y: 0.34, z: 0.38, wallTile: ATLAS_CELLS.AWNING_STRIPE, roofTile: ATLAS_CELLS.AWNING_STRIPE, windowUvScale: 0, aoBottom: 0.75, aoTop: 0.98, cullBottom: true },
          { w: 0.56, h: 0.14, d: 0.06, x: signOffset * 0.5, y: 0.44, z: 0.40, wallTile: signTile, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.88, aoTop: 1.0, cullBottom: true },
          // Rooftop gable or flat terrace + blue water tank + AC
          v % 2 === 0
            ? { kind: 'gable', w: 0.80, h: 0.22, d: 0.76, x: 0, y: 0.78, z: 0, wallTile: ATLAS_CELLS.WALL_STUCCO_CREAM, roofTile, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, ridgeAxis: 'x' }
            : { w: 0.36, h: 0.14, d: 0.36, x: -0.14, y: 0.78, z: -0.10, wallTile: ATLAS_CELLS.ROOF_AC_UNIT, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 0, aoBottom: 0.82, aoTop: 1.0, cullBottom: true },
          { w: 0.14, h: 0.15, d: 0.14, x: 0.22, y: 0.78, z: 0.18, wallTile: ATLAS_CELLS.ROOF_TANK_BLUE, roofTile: ATLAS_CELLS.ROOF_TANK_BLUE, windowUvScale: 0, aoBottom: 0.78, aoTop: 1.0, cullBottom: true },
        ],
        1,
        1,
      );
    }

    if (typeId === 'C_L2') {
      // Mid-rise office & retail podium
      const wallTile = wallComChoices[v % 4];
      const roofTile = v % 2 === 0 ? ATLAS_CELLS.ROOF_SLATE_SKYLIGHT : ATLAS_CELLS.COM_ROOF;
      if (lod === 1) {
        return mergeBuildingParts(
          [
            { w: 0.80, h: 0.72, d: 0.80, x: 0, y: 0, z: 0, wallTile, roofTile, windowUvScale: 1, aoBottom: 0.55, aoTop: 0.96, cullBottom: true },
            { w: 0.56, h: 0.28, d: 0.56, x: 0, y: 0.72, z: 0, wallTile: ATLAS_CELLS.COM_FIN_GLASS, roofTile, windowUvScale: 1, aoBottom: 0.82, aoTop: 1.0, cullBottom: true },
          ],
          1,
          1,
        );
      }
      return mergeBuildingParts(
        [
          { w: 0.84, h: 0.22, d: 0.84, x: 0, y: 0, z: 0, wallTile: shopTile, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 0.5, aoBottom: 0.50, aoTop: 0.84, cullBottom: true },
          { w: 0.74, h: 0.56, d: 0.74, x: 0, y: 0.22, z: 0, wallTile, roofTile, windowUvScale: 1, aoBottom: 0.74, aoTop: 0.98, cullBottom: true },
          { w: 0.58, h: 0.10, d: 0.06, x: 0, y: 0.26, z: 0.40, wallTile: signTile, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, cullBottom: true },
          { w: 0.52, h: 0.16, d: 0.52, x: 0, y: 0.78, z: 0, wallTile: ATLAS_CELLS.COM_FIN_GLASS, roofTile, windowUvScale: 0.8, aoBottom: 0.82, aoTop: 1.0, cullBottom: true },
          { w: 0.16, h: 0.06, d: 0.16, x: 0.18, y: 0.94, z: -0.16, wallTile: ATLAS_CELLS.ROOF_EQUIP, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.80, aoTop: 1.0, cullBottom: true },
        ],
        1,
        1,
      );
    }

    if (typeId === 'C_L3') {
      // Skyscraper office tower
      const wallTile = wallComChoices[v % 4];
      const upperTile = wallComChoices[(v + 1) % 4];
      if (lod === 1) {
        return mergeBuildingParts(
          [
            { w: 0.78, h: 0.66, d: 0.78, x: 0, y: 0, z: 0, wallTile, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.55, aoTop: 0.96, cullBottom: true },
            { w: 0.58, h: 0.34, d: 0.58, x: 0, y: 0.66, z: 0, wallTile: upperTile, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.80, aoTop: 1.0, cullBottom: true },
          ],
          1,
          1,
        );
      }
      return mergeBuildingParts(
        [
          { w: 0.84, h: 0.14, d: 0.84, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 0.4, aoBottom: 0.50, aoTop: 0.82, cullBottom: true },
          { w: 0.72, h: 0.48, d: 0.72, x: 0, y: 0.14, z: 0, wallTile, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.75, aoTop: 0.98, cullBottom: true },
          { w: 0.76, h: 0.04, d: 0.76, x: 0, y: 0.62, z: 0, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 0, aoBottom: 0.70, aoTop: 0.95, cullBottom: true },
          { w: 0.58, h: 0.26, d: 0.58, x: 0, y: 0.66, z: 0, wallTile: upperTile, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.82, aoTop: 1.0, cullBottom: true },
          { w: 0.30, h: 0.05, d: 0.30, x: 0.08, y: 0.92, z: -0.06, wallTile: ATLAS_CELLS.ROOF_EQUIP, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.80, aoTop: 1.0, cullBottom: true },
          { w: 0.05, h: 0.14, d: 0.05, x: -0.12, y: 0.92, z: 0.12, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, cullBottom: true },
        ],
        1,
        1,
      );
    }

    if (typeId === 'I_L1') {
      // SME Workshop / Auto garage
      const wallTile = wallIndChoices[v % 4];
      if (lod === 1) {
        return mergeBuildingParts(
          [
            { w: 0.84, h: 0.72, d: 0.82, x: 0, y: 0, z: 0, wallTile, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.6, aoBottom: 0.54, aoTop: 0.95, cullBottom: true },
            { kind: 'gable', w: 0.86, h: 0.28, d: 0.84, x: 0, y: 0.72, z: 0, wallTile: ATLAS_CELLS.IND_WALL, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, ridgeAxis: 'x' },
          ],
          1,
          1,
        );
      }
      return mergeBuildingParts(
        [
          { w: 0.84, h: 0.68, d: 0.80, x: 0, y: 0, z: 0, wallTile, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.7, aoBottom: 0.50, aoTop: 0.92, cullBottom: true },
          { w: 0.52, h: 0.12, d: 0.06, x: 0, y: 0.50, z: 0.41, wallTile: ATLAS_CELLS.SIGN_SOMCHAI, roofTile: ATLAS_CELLS.IND_WALL, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, cullBottom: true },
          { kind: 'gable', w: 0.86, h: 0.28, d: 0.82, x: 0, y: 0.68, z: 0, wallTile: ATLAS_CELLS.IND_WALL, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.84, aoTop: 1.0, ridgeAxis: 'x' },
          { w: 0.10, h: 0.28, d: 0.10, x: 0.26, y: 0.72, z: -0.24, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.75, aoTop: 1.0, cullBottom: true },
        ],
        1,
        1,
      );
    }

    if (typeId === 'I_L2') {
      // Mid factory / logistics warehouse
      const wallTile = wallIndChoices[v % 4];
      if (lod === 1) {
        return mergeBuildingParts(
          [
            { w: 0.86, h: 0.70, d: 0.84, x: 0, y: 0, z: 0, wallTile, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.8, aoBottom: 0.54, aoTop: 0.96, cullBottom: true },
            { w: 0.14, h: 0.30, d: 0.14, x: 0.24, y: 0.70, z: -0.22, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.76, aoTop: 1.0, cullBottom: true },
          ],
          1,
          1,
        );
      }
      return mergeBuildingParts(
        [
          { w: 0.86, h: 0.60, d: 0.82, x: 0, y: 0, z: 0, wallTile, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.8, aoBottom: 0.50, aoTop: 0.95, cullBottom: true },
          { w: 0.52, h: 0.32, d: 0.10, x: 0, y: 0, z: 0.40, wallTile: ATLAS_CELLS.IND_DOCK_SHUTTER, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.55, aoTop: 0.85, cullBottom: true },
          { w: 0.72, h: 0.14, d: 0.26, x: 0, y: 0.60, z: -0.14, wallTile: ATLAS_CELLS.IND_VENT, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.76, aoTop: 0.98, cullBottom: true },
          { w: 0.72, h: 0.14, d: 0.26, x: 0, y: 0.60, z: 0.18, wallTile: ATLAS_CELLS.IND_VENT, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.76, aoTop: 0.98, cullBottom: true },
          { w: 0.11, h: 0.38, d: 0.11, x: 0.26, y: 0.60, z: -0.24, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.72, aoTop: 1.0, cullBottom: true },
        ],
        1,
        1,
      );
    }

    // I_L3: Heavy industrial plant
    const wallTile = wallIndChoices[v % 4];
    if (lod === 1) {
      return mergeBuildingParts(
        [
          { w: 0.88, h: 0.66, d: 0.84, x: 0, y: 0, z: 0, wallTile, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.8, aoBottom: 0.54, aoTop: 0.96, cullBottom: true },
          { w: 0.14, h: 0.34, d: 0.14, x: 0.26, y: 0.66, z: -0.22, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.76, aoTop: 1.0, cullBottom: true },
        ],
        1,
        1,
      );
    }
    return mergeBuildingParts(
      [
        { w: 0.88, h: 0.58, d: 0.84, x: 0, y: 0, z: 0, wallTile, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.8, aoBottom: 0.50, aoTop: 0.95, cullBottom: true },
        { w: 0.72, h: 0.16, d: 0.28, x: 0, y: 0.58, z: -0.14, wallTile: ATLAS_CELLS.IND_VENT, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.74, aoTop: 0.98, cullBottom: true },
        { w: 0.72, h: 0.16, d: 0.28, x: 0, y: 0.58, z: 0.18, wallTile: ATLAS_CELLS.IND_VENT, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.74, aoTop: 0.98, cullBottom: true },
        { w: 0.18, h: 0.32, d: 0.18, x: -0.24, y: 0.58, z: 0.16, wallTile: ATLAS_CELLS.IND_SILO_ALUMINUM, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.74, aoTop: 0.98, cullBottom: true },
        { w: 0.12, h: 0.42, d: 0.12, x: 0.26, y: 0.58, z: -0.24, wallTile: ATLAS_CELLS.IND_STEEL_LATTICE, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.72, aoTop: 1.0, cullBottom: true },
        { w: 0.10, h: 0.34, d: 0.10, x: 0.10, y: 0.58, z: -0.24, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.72, aoTop: 1.0, cullBottom: true },
      ],
      1,
      1,
    );
  }

  // === MERGED LOTS (12 models: 2x2 & 3x3 x R/C/I x 2 variants) ===
  const zone = typeId[0] as ZoneType;
  const span = fpW;
  const maxSpan = span - 0.14;
  if (lod === 1) {
    const wallTile =
      zone === 'R'
        ? wallResChoices[v % 4]
        : zone === 'C'
          ? wallComChoices[v % 4]
          : wallIndChoices[v % 4];
    const roofTile =
      zone === 'R' ? ATLAS_CELLS.RES_ROOF : zone === 'C' ? ATLAS_CELLS.COM_ROOF : ATLAS_CELLS.IND_ROOF;
    return mergeBuildingParts(
      [
        { w: maxSpan, h: 0.32, d: maxSpan, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile, windowUvScale: 0.4, aoBottom: 0.52, aoTop: 0.88, cullBottom: true },
        { w: maxSpan * 0.44, h: 0.68, d: maxSpan * 0.62, x: -maxSpan * 0.22, y: 0.32, z: 0, wallTile, roofTile, windowUvScale: 1, aoBottom: 0.76, aoTop: 1.0, cullBottom: true },
        { w: maxSpan * 0.40, h: 0.54, d: maxSpan * 0.58, x: maxSpan * 0.24, y: 0.32, z: 0, wallTile, roofTile, windowUvScale: 1, aoBottom: 0.76, aoTop: 1.0, cullBottom: true },
      ],
      fpW,
      fpD,
    );
  }

  if (zone === 'R') {
    // Twin/Triple Condo Estate around courtyard podium
    const wallTile = wallResChoices[v % 2 === 0 ? 0 : 3];
    const parts: BoxPartSpec[] = [
      { w: maxSpan, h: 0.16, d: maxSpan, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 0, aoBottom: 0.50, aoTop: 0.82, cullBottom: true },
      { w: maxSpan * 0.38, h: 0.76, d: maxSpan * 0.68, x: -maxSpan * 0.26, y: 0.16, z: 0, wallTile, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 1, aoBottom: 0.74, aoTop: 0.98, cullBottom: true },
      { w: maxSpan * 0.38, h: 0.66, d: maxSpan * 0.68, x: maxSpan * 0.26, y: 0.16, z: v % 2 === 0 ? 0 : 0.08, wallTile: wallResChoices[1], roofTile: ATLAS_CELLS.ROOF_SOLAR_ARRAY, windowUvScale: 1, aoBottom: 0.74, aoTop: 0.98, cullBottom: true },
      // Skybridge & rooftop water tanks
      { w: maxSpan * 0.30, h: 0.08, d: maxSpan * 0.24, x: 0, y: 0.52, z: 0, wallTile: ATLAS_CELLS.COM_GLASS, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0.6, aoBottom: 0.80, aoTop: 0.98, cullBottom: true },
      { w: 0.20, h: 0.10, d: 0.20, x: -maxSpan * 0.26, y: 0.92, z: 0, wallTile: ATLAS_CELLS.ROOF_TANK_BLUE, roofTile: ATLAS_CELLS.ROOF_TANK_BLUE, windowUvScale: 0, aoBottom: 0.82, aoTop: 1.0, cullBottom: true },
    ];
    if (fpW >= 3) {
      parts.push({ w: maxSpan * 0.34, h: 0.84, d: maxSpan * 0.34, x: 0, y: 0.16, z: -maxSpan * 0.24, wallTile, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 1, aoBottom: 0.78, aoTop: 1.0, cullBottom: true });
    }
    return mergeBuildingParts(parts, fpW, fpD);
  }

  if (zone === 'C') {
    // Shopping Mall + Office Landmark Towers
    const wallTile = wallComChoices[v % 2 === 0 ? 0 : 2];
    const parts: BoxPartSpec[] = [
      { w: maxSpan, h: 0.24, d: maxSpan, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.SHOP_MALL_ARCADE, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 0.5, aoBottom: 0.50, aoTop: 0.84, cullBottom: true },
      { w: maxSpan * 0.52, h: 0.10, d: 0.08, x: 0, y: 0.20, z: maxSpan * 0.48, wallTile: signTile, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, cullBottom: true },
      { w: maxSpan * 0.46, h: 0.64, d: maxSpan * 0.46, x: -maxSpan * 0.20, y: 0.24, z: -maxSpan * 0.10, wallTile, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.76, aoTop: 0.98, cullBottom: true },
      { w: maxSpan * 0.36, h: 0.46, d: maxSpan * 0.42, x: maxSpan * 0.24, y: 0.24, z: maxSpan * 0.14, wallTile: ATLAS_CELLS.COM_FIN_GLASS, roofTile: ATLAS_CELLS.ROOF_SLATE_SKYLIGHT, windowUvScale: 1, aoBottom: 0.76, aoTop: 0.98, cullBottom: true },
      { w: 0.08, h: 0.16, d: 0.08, x: -maxSpan * 0.20, y: 0.88, z: -maxSpan * 0.10, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.86, aoTop: 1.0, cullBottom: true },
    ];
    if (fpW >= 3) {
      parts.push({ w: maxSpan * 0.38, h: 0.74, d: maxSpan * 0.38, x: maxSpan * 0.18, y: 0.24, z: -maxSpan * 0.20, wallTile: ATLAS_CELLS.WIN_GOLD_TOWER, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.80, aoTop: 1.0, cullBottom: true });
    }
    return mergeBuildingParts(parts, fpW, fpD);
  }

  // Industrial 2x2 / 3x3 Complex
  const indWall = wallIndChoices[v % 2 === 0 ? 0 : 2];
  const indParts: BoxPartSpec[] = [
    { w: maxSpan, h: 0.10, d: maxSpan, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.WALL_CONCRETE, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.50, aoTop: 0.80, cullBottom: true },
    { w: maxSpan * 0.56, h: 0.46, d: maxSpan * 0.86, x: -maxSpan * 0.18, y: 0.10, z: 0, wallTile: indWall, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.8, aoBottom: 0.65, aoTop: 0.95, cullBottom: true },
    { w: maxSpan * 0.30, h: 0.58, d: maxSpan * 0.34, x: maxSpan * 0.28, y: 0.10, z: -maxSpan * 0.22, wallTile: ATLAS_CELLS.IND_SILO_ALUMINUM, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.72, aoTop: 0.98, cullBottom: true },
    { w: maxSpan * 0.30, h: 0.50, d: maxSpan * 0.34, x: maxSpan * 0.28, y: 0.10, z: maxSpan * 0.22, wallTile: ATLAS_CELLS.IND_COPPER_PIPES, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.72, aoTop: 0.98, cullBottom: true },
    { w: 0.16, h: 0.44, d: 0.16, x: -maxSpan * 0.32, y: 0.56, z: -maxSpan * 0.28, wallTile: ATLAS_CELLS.IND_STEEL_LATTICE, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.74, aoTop: 1.0, cullBottom: true },
    { w: 0.14, h: 0.36, d: 0.14, x: -maxSpan * 0.12, y: 0.56, z: -maxSpan * 0.28, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.74, aoTop: 1.0, cullBottom: true },
  ];
  return mergeBuildingParts(indParts, fpW, fpD);
}

export type FullBuildingGeometryMap = Map<string, [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry]>;

/**
 * Generates and caches all 36 1x1 zone variants + 12 merged-lot models across 3 LODs.
 */
export function createFullBuildingGeometryBank(): FullBuildingGeometryMap {
  const bank: FullBuildingGeometryMap = new Map();

  for (const typeId of ALL_1X1_TYPE_IDS) {
    for (let v = 0; v < 4; v++) {
      const key = `${typeId}_V${v}`;
      const seed = (typeId.charCodeAt(0) * 1009 + typeId.charCodeAt(3) * 97 + v * 313) >>> 0;
      bank.set(key, [
        generateBuildingGeometry(typeId, v, seed, 0),
        generateBuildingGeometry(typeId, v, seed, 1),
        generateBuildingGeometry(typeId, v, seed, 2),
      ]);
    }
  }

  for (const typeId of ALL_MERGED_TYPE_IDS) {
    for (let v = 0; v < 2; v++) {
      const key = `${typeId}_V${v}`;
      const seed = (typeId.charCodeAt(0) * 2029 + typeId.charCodeAt(2) * 149 + v * 521) >>> 0;
      bank.set(key, [
        generateBuildingGeometry(typeId, v, seed, 0),
        generateBuildingGeometry(typeId, v, seed, 1),
        generateBuildingGeometry(typeId, v, seed, 2),
      ]);
    }
  }

  return bank;
}

export type BuildingGeometryBank = Record<ZoneType, [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry]>;

export function createBuildingGeometryBank(): BuildingGeometryBank {
  return {
    R: [
      generateBuildingGeometry('R_L2', 0, 101, 0),
      generateBuildingGeometry('R_L2', 0, 101, 1),
      generateBuildingGeometry('R_L2', 0, 101, 2),
    ],
    C: [
      generateBuildingGeometry('C_L3', 0, 202, 0),
      generateBuildingGeometry('C_L3', 0, 202, 1),
      generateBuildingGeometry('C_L3', 0, 202, 2),
    ],
    I: [
      generateBuildingGeometry('I_L3', 0, 303, 0),
      generateBuildingGeometry('I_L3', 0, 303, 1),
      generateBuildingGeometry('I_L3', 0, 303, 2),
    ],
  };
}

/**
 * Ruins geometry for burned-down / collapsed buildings (3 LODs).
 */
export function createRuinsGeometry(lod: BuildingLodLevel = 0): THREE.BufferGeometry {
  if (lod === 2) {
    return mergeBuildingParts([
      {
        w: 0.84,
        h: 0.45,
        d: 0.84,
        x: 0,
        y: 0,
        z: 0,
        wallTile: ATLAS_CELLS.RUBBLE_RUINS,
        roofTile: ATLAS_CELLS.RUBBLE_RUINS,
        windowUvScale: 0,
        aoBottom: 0.45,
        aoTop: 0.78,
        cullBottom: true,
      },
    ]);
  }
  if (lod === 1) {
    return mergeBuildingParts([
      { w: 0.84, h: 0.30, d: 0.84, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.RUBBLE_RUINS, roofTile: ATLAS_CELLS.RUBBLE_RUINS, windowUvScale: 0, aoBottom: 0.42, aoTop: 0.75, cullBottom: true },
      { w: 0.34, h: 0.42, d: 0.16, x: -0.22, y: 0.30, z: -0.24, wallTile: ATLAS_CELLS.WALL_CONCRETE, roofTile: ATLAS_CELLS.RUBBLE_RUINS, windowUvScale: 0, aoBottom: 0.60, aoTop: 0.85, cullBottom: true },
    ]);
  }
  return mergeBuildingParts([
    { w: 0.86, h: 0.22, d: 0.86, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.RUBBLE_RUINS, roofTile: ATLAS_CELLS.RUBBLE_RUINS, windowUvScale: 0, aoBottom: 0.40, aoTop: 0.72, cullBottom: true },
    { w: 0.46, h: 0.24, d: 0.38, x: 0.10, y: 0.22, z: 0.08, wallTile: ATLAS_CELLS.RUBBLE_RUINS, roofTile: ATLAS_CELLS.ROOF_WEATHERED_SLAB, windowUvScale: 0, aoBottom: 0.54, aoTop: 0.82, cullBottom: true },
    { w: 0.32, h: 0.54, d: 0.14, x: -0.22, y: 0.22, z: -0.26, wallTile: ATLAS_CELLS.WALL_CONCRETE, roofTile: ATLAS_CELLS.RUBBLE_RUINS, windowUvScale: 0, aoBottom: 0.62, aoTop: 0.88, cullBottom: true },
    { w: 0.14, h: 0.46, d: 0.28, x: 0.26, y: 0.22, z: -0.20, wallTile: ATLAS_CELLS.WALL_CONCRETE, roofTile: ATLAS_CELLS.RUBBLE_RUINS, windowUvScale: 0, aoBottom: 0.62, aoTop: 0.88, cullBottom: true },
  ]);
}

/**
 * Spec 11 §1: 4 distinct procedural tree variants with bottom-center pivots and baked AO/tint vertex colors.
 * 0 = Tropical Rain Tree, 1 = Coconut Palm, 2 = Round Shade Tree, 3 = Pine / Cypress.
 */
export function createTreeVariantGeometries(): [
  THREE.BufferGeometry,
  THREE.BufferGeometry,
  THREE.BufferGeometry,
  THREE.BufferGeometry,
] {
  // Variant 0: Rain Tree (wide dual canopy)
  const v0Parts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.055, 0.085, 0.36, 6).toNonIndexed();
  t0.translate(0, 0.18, 0);
  addVertexColor(t0, 0.42, 0.28, 0.18);
  v0Parts.push(t0);
  const c0a = new THREE.DodecahedronGeometry(0.28, 0);
  c0a.scale(1.15, 0.68, 1.15);
  c0a.translate(0, 0.48, 0);
  addVertexColor(c0a, 0.85, 0.94, 0.85);
  v0Parts.push(c0a);
  const c0b = new THREE.DodecahedronGeometry(0.21, 0);
  c0b.scale(1.1, 0.72, 1.1);
  c0b.translate(0.05, 0.65, -0.04);
  addVertexColor(c0b, 1.0, 1.0, 1.0);
  v0Parts.push(c0b);
  const tree0 = mergeGeometries(v0Parts, false);
  v0Parts.forEach((p) => p.dispose());
  tree0.computeBoundingSphere();

  // Variant 1: Coconut / Palm Tree (tall slender trunk + angled frond cluster)
  const v1Parts: THREE.BufferGeometry[] = [];
  const t1a = new THREE.CylinderGeometry(0.036, 0.055, 0.44, 6).toNonIndexed();
  t1a.translate(0, 0.22, 0);
  addVertexColor(t1a, 0.50, 0.38, 0.25);
  v1Parts.push(t1a);
  const t1b = new THREE.CylinderGeometry(0.026, 0.036, 0.38, 6).toNonIndexed();
  t1b.rotateZ(-0.12);
  t1b.translate(0.02, 0.60, 0);
  addVertexColor(t1b, 0.54, 0.42, 0.28);
  v1Parts.push(t1b);
  for (let f = 0; f < 5; f++) {
    const frond = new THREE.ConeGeometry(0.09, 0.34, 4).toNonIndexed();
    frond.rotateZ(Math.PI * 0.62);
    frond.rotateY((f * Math.PI * 2) / 5);
    frond.translate(
      0.04 + Math.cos((f * Math.PI * 2) / 5) * 0.14,
      0.77,
      Math.sin((f * Math.PI * 2) / 5) * 0.14,
    );
    addVertexColor(frond, 0.82, 0.98, 0.72);
    v1Parts.push(frond);
  }
  const tree1 = mergeGeometries(v1Parts, false);
  v1Parts.forEach((p) => p.dispose());
  tree1.computeBoundingSphere();

  // Variant 2: Round Urban Street Tree
  const v2Parts: THREE.BufferGeometry[] = [];
  const t2 = new THREE.CylinderGeometry(0.045, 0.068, 0.38, 6).toNonIndexed();
  t2.translate(0, 0.19, 0);
  addVertexColor(t2, 0.40, 0.27, 0.17);
  v2Parts.push(t2);
  const c2 = new THREE.IcosahedronGeometry(0.24, 0);
  c2.translate(0, 0.52, 0);
  addVertexColor(c2, 0.92, 0.98, 0.90);
  v2Parts.push(c2);
  const tree2 = mergeGeometries(v2Parts, false);
  v2Parts.forEach((p) => p.dispose());
  tree2.computeBoundingSphere();

  // Variant 3: Conical Pine / Cypress (2-tier cones)
  const v3Parts: THREE.BufferGeometry[] = [];
  const t3 = new THREE.CylinderGeometry(0.04, 0.065, 0.28, 6).toNonIndexed();
  t3.translate(0, 0.14, 0);
  addVertexColor(t3, 0.38, 0.25, 0.16);
  v3Parts.push(t3);
  const p3a = new THREE.ConeGeometry(0.24, 0.44, 7).toNonIndexed();
  p3a.translate(0, 0.46, 0);
  addVertexColor(p3a, 0.76, 0.90, 0.78);
  v3Parts.push(p3a);
  const p3b = new THREE.ConeGeometry(0.17, 0.36, 7).toNonIndexed();
  p3b.translate(0, 0.72, 0);
  addVertexColor(p3b, 0.90, 0.98, 0.90);
  v3Parts.push(p3b);
  const tree3 = mergeGeometries(v3Parts, false);
  v3Parts.forEach((p) => p.dispose());
  tree3.computeBoundingSphere();

  return [tree0, tree1, tree2, tree3];
}

export function createTreeGeometry(): THREE.BufferGeometry {
  return createTreeVariantGeometries()[0];
}

/**
 * Multi-part vehicle geometry (chassis + cabin + wheels silhouette) for road traffic.
 */
export function createVehicleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const body = new THREE.BoxGeometry(0.22, 0.09, 0.42);
  body.translate(0, 0.075, 0);
  addVertexColor(body, 0.92, 0.92, 0.95);
  parts.push(body);

  const cabin = new THREE.BoxGeometry(0.18, 0.08, 0.22);
  cabin.translate(0, 0.155, -0.02);
  addVertexColor(cabin, 0.25, 0.35, 0.48);
  parts.push(cabin);

  const wheelF = new THREE.BoxGeometry(0.24, 0.06, 0.09);
  wheelF.translate(0, 0.03, 0.12);
  addVertexColor(wheelF, 0.12, 0.14, 0.18);
  parts.push(wheelF);

  const wheelR = new THREE.BoxGeometry(0.24, 0.06, 0.09);
  wheelR.translate(0, 0.03, -0.12);
  addVertexColor(wheelR, 0.12, 0.14, 0.18);
  parts.push(wheelR);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Streetlight pole + arm geometry.
 */
export function createStreetLightPoleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pole = new THREE.CylinderGeometry(0.02, 0.028, 0.68, 5);
  pole.translate(0, 0.34, 0);
  parts.push(pole);

  const arm = new THREE.BoxGeometry(0.18, 0.022, 0.028);
  arm.translate(0.08, 0.67, 0);
  parts.push(arm);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function addVertexColor(geo: THREE.BufferGeometry, r: number, g: number, b: number): void {
  const count = geo.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = r;
    cols[i * 3 + 1] = g;
    cols[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
}

export function countGeometryTriangles(geo: THREE.BufferGeometry): number {
  const idx = geo.getIndex();
  if (idx) return Math.floor(idx.count / 3);
  const pos = geo.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

export interface AssetTriangleReportEntry {
  category: 'building_1x1' | 'building_merged' | 'facility' | 'road' | 'prop' | 'vehicle' | 'ruins';
  id: string;
  label: string;
  lod0Triangles: number;
  lod1Triangles: number;
  lod2Triangles: number;
}

/**
 * Spec 11 Acceptance: Generates complete per-asset per-LOD triangle count report
 * for all 36 1x1 buildings, 12 merged lots, facilities, 6 roads, 4 trees, streetlight, vehicles, crane, ruins.
 */
export function getAssetTriangleReport(
  facilityGeos?: Partial<Record<FacilityType | 'fireTruck' | 'constructionRig', THREE.BufferGeometry>>,
): AssetTriangleReportEntry[] {
  const report: AssetTriangleReportEntry[] = [];
  const bank = createFullBuildingGeometryBank();

  for (const typeId of ALL_1X1_TYPE_IDS) {
    for (let v = 0; v < 4; v++) {
      const id = `${typeId}_V${v}`;
      const lods = bank.get(id)!;
      report.push({
        category: 'building_1x1',
        id,
        label: `Zone Building ${typeId} Variant ${v + 1}`,
        lod0Triangles: countGeometryTriangles(lods[0]),
        lod1Triangles: countGeometryTriangles(lods[1]),
        lod2Triangles: countGeometryTriangles(lods[2]),
      });
    }
  }

  for (const typeId of ALL_MERGED_TYPE_IDS) {
    for (let v = 0; v < 2; v++) {
      const id = `${typeId}_V${v}`;
      const lods = bank.get(id)!;
      report.push({
        category: 'building_merged',
        id,
        label: `Merged Lot ${typeId} Variant ${v + 1}`,
        lod0Triangles: countGeometryTriangles(lods[0]),
        lod1Triangles: countGeometryTriangles(lods[1]),
        lod2Triangles: countGeometryTriangles(lods[2]),
      });
    }
  }

  for (const lods of bank.values()) {
    lods.forEach((g) => g.dispose());
  }

  if (facilityGeos) {
    const facilityIds: FacilityType[] = [
      'coalPlant',
      'windTurbine',
      'waterPump',
      'sewagePlant',
      'fireStation',
      'policeStation',
      'hospital',
      'school',
      'park',
    ];
    for (const fid of facilityIds) {
      const fg = facilityGeos[fid];
      if (!fg) continue;
      const tris = countGeometryTriangles(fg);
      report.push({
        category: 'facility',
        id: fid,
        label: `Facility ${fid}`,
        lod0Triangles: tris,
        lod1Triangles: tris,
        lod2Triangles: tris,
      });
    }
  }

  const roadPieces = ['isolated', 'deadend', 'straight', 'corner', 'tee', 'cross'];
  for (const rp of roadPieces) {
    report.push({
      category: 'road',
      id: `road_${rp}`,
      label: `Road ${rp}`,
      lod0Triangles: 2,
      lod1Triangles: 2,
      lod2Triangles: 2,
    });
  }

  const trees = createTreeVariantGeometries();
  trees.forEach((tg, idx) => {
    const tris = countGeometryTriangles(tg);
    report.push({
      category: 'prop',
      id: `tree_v${idx}`,
      label: `Tree Variant ${idx + 1}`,
      lod0Triangles: tris,
      lod1Triangles: tris,
      lod2Triangles: tris,
    });
    tg.dispose();
  });

  const pole = createStreetLightPoleGeometry();
  const poleTris = countGeometryTriangles(pole) + 12; // pole + lamp head box
  pole.dispose();
  report.push({
    category: 'prop',
    id: 'streetlight',
    label: 'Streetlight Pole + Lamp',
    lod0Triangles: poleTris,
    lod1Triangles: poleTris,
    lod2Triangles: poleTris,
  });

  const car = createVehicleGeometry();
  const carTris = countGeometryTriangles(car);
  car.dispose();
  for (let c = 0; c < 4; c++) {
    report.push({
      category: 'vehicle',
      id: `car_color_${c}`,
      label: `Traffic Car Color ${c + 1}`,
      lod0Triangles: carTris,
      lod1Triangles: carTris,
      lod2Triangles: carTris,
    });
  }

  if (facilityGeos?.fireTruck) {
    const ftTris = countGeometryTriangles(facilityGeos.fireTruck);
    report.push({
      category: 'vehicle',
      id: 'fire_truck',
      label: 'Emergency Fire Truck',
      lod0Triangles: ftTris,
      lod1Triangles: ftTris,
      lod2Triangles: ftTris,
    });
  }

  if (facilityGeos?.constructionRig) {
    const crTris = countGeometryTriangles(facilityGeos.constructionRig);
    report.push({
      category: 'prop',
      id: 'construction_crane_scaffold',
      label: 'Construction Crane + Scaffolding',
      lod0Triangles: crTris,
      lod1Triangles: crTris,
      lod2Triangles: crTris,
    });
  }

  const r0 = createRuinsGeometry(0);
  const r1 = createRuinsGeometry(1);
  const r2 = createRuinsGeometry(2);
  report.push({
    category: 'ruins',
    id: 'ruins',
    label: 'Building Ruins',
    lod0Triangles: countGeometryTriangles(r0),
    lod1Triangles: countGeometryTriangles(r1),
    lod2Triangles: countGeometryTriangles(r2),
  });
  r0.dispose();
  r1.dispose();
  r2.dispose();

  return report;
}
