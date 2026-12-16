import * as THREE from 'three';

export interface ProceduralTexturePack {
  buildingAlbedo: THREE.CanvasTexture;
  /** R=Metallic, G=AO, B=EmissionWindowMask, A=Smoothness */
  buildingMask: THREE.CanvasTexture;
  terrainMap: THREE.CanvasTexture;
  roadAtlas: THREE.CanvasTexture;
  zoneAtlas: THREE.CanvasTexture;
  waterNormalA: THREE.DataTexture;
  waterNormalB: THREE.DataTexture;
  blobShadowMap: THREE.CanvasTexture;
  lampGlowMap: THREE.CanvasTexture;
  skyCubemap: THREE.CubeTexture;
  dispose: () => void;
}

export type AtlasCategory =
  | 'wall'
  | 'window'
  | 'roof'
  | 'shopfront'
  | 'industrial'
  | 'road'
  | 'other';

export interface AtlasSlotInfo {
  id: string;
  col: number;
  row: number;
  category: AtlasCategory;
  label: string;
}

/**
 * Spec 11 §4: 2048x2048 Atlas divided into 8x8 grid of 256x256 cells with 8px padding.
 * 64 slots: wall(8), window(8), roof(8), shopfront(8), industrial(8), road(8), other(16).
 */
export const ATLAS_SIZE = 2048;
export const ATLAS_GRID = 8;
export const ATLAS_CELL_PX = 256;
export const ATLAS_PADDING_PX = 8;

export const ATLAS_CELLS = {
  // Row 0: ผนัง 8 (Walls)
  WALL_STUCCO_CREAM: [0, 0],
  WALL_WARM_BRICK: [1, 0],
  WALL_THAI_PLASTER: [2, 0],
  WALL_TERRACOTTA: [3, 0],
  WALL_CONCRETE: [4, 0],
  WALL_SLATE_PANEL: [5, 0],
  WALL_SHOPHOUSE_RIB: [6, 0],
  WALL_TEAK_WOOD: [7, 0],

  // Row 1: หน้าต่าง 8 (Windows)
  RES_WALL: [0, 1],
  RES_WARM_WALL: [1, 1],
  COM_GLASS: [2, 1],
  COM_FIN_GLASS: [3, 1],
  WIN_THAI_SHUTTER: [4, 1],
  WIN_GOLD_TOWER: [5, 1],
  WIN_BALCONY_APARTMENT: [6, 1],
  WIN_IND_CLERESTORY: [7, 1],

  // Row 2: หลังคา 8 (Roofs)
  ROOF_THAI_GABLE_RED: [0, 2],
  RES_ROOF: [1, 2],
  COM_ROOF: [2, 2],
  ROOF_SLATE_SKYLIGHT: [3, 2],
  IND_ROOF: [4, 2],
  ROOF_TERRACOTTA_TILE: [5, 2],
  ROOF_SOLAR_ARRAY: [6, 2],
  ROOF_WEATHERED_SLAB: [7, 2],

  // Row 3: ร้านค้า 8 (Shopfronts)
  SHOP_BLUE_SHUTTER: [0, 3],
  SHOP_RED_MARKET: [1, 3],
  SHOP_GREEN_CAFE: [2, 3],
  SHOP_YELLOW_MART: [3, 3],
  SHOP_ORANGE_BAKERY: [4, 3],
  SHOP_CYAN_CLINIC: [5, 3],
  SHOP_MALL_ARCADE: [6, 3],
  SHOP_BOUTIQUE_NIGHT: [7, 3],

  // Row 4: โลหะ/โรงงาน 8 (Metal / Industrial)
  IND_WALL: [0, 4],
  IND_RUST_CLADDING: [1, 4],
  IND_VENT: [2, 4],
  IND_WAREHOUSE_SILVER: [3, 4],
  IND_SILO_ALUMINUM: [4, 4],
  IND_DOCK_SHUTTER: [5, 4],
  IND_STEEL_LATTICE: [6, 4],
  IND_COPPER_PIPES: [7, 4],

  // Row 5: ถนน 8 (Roads)
  ROAD_ISOLATED: [0, 5],
  ROAD_DEADEND: [1, 5],
  ROAD_STRAIGHT: [2, 5],
  ROAD_CORNER: [3, 5],
  ROAD_TEE: [4, 5],
  ROAD_CROSS: [5, 5],
  ROAD_CROSSWALK_WIDE: [6, 5],
  ROAD_SIDEWALK_CURB: [7, 5],

  // Row 6: อื่น 1-8 (Thai Signs & Architecture Trims)
  SIGN_CHOKCHAI: [0, 6],
  SIGN_BAANNA: [1, 6],
  SIGN_SUKJAI: [2, 6],
  SIGN_SOMCHAI: [3, 6],
  SIGN_DARAMART: [4, 6],
  SIGN_MAENAM: [5, 6],
  TRIM_CORNICE: [6, 6],
  TRIM_DETAIL: [7, 6],

  // Row 7: อื่น 9-16 (Rooftop Props, Awnings & Ruins)
  ROOF_TANK_BLUE: [0, 7],
  ROOF_AC_UNIT: [1, 7],
  ROOF_EQUIP: [2, 7],
  AWNING_STRIPE: [3, 7],
  SCAFFOLD_NET: [4, 7],
  RUBBLE_RUINS: [5, 7],
  WOOD_CRATE: [6, 7],
  SOLAR_GLASS_FIN: [7, 7],
} as const;

export function getAtlasCatalog(): AtlasSlotInfo[] {
  const categoryByRow: AtlasCategory[] = [
    'wall',
    'window',
    'roof',
    'shopfront',
    'industrial',
    'road',
    'other',
    'other',
  ];
  return (Object.entries(ATLAS_CELLS) as Array<[string, readonly [number, number]]>).map(
    ([id, [col, row]]) => ({
      id,
      col,
      row,
      category: categoryByRow[row] ?? 'other',
      label: id,
    }),
  );
}

export function getAtlasUvRect(col: number, row: number): {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
} {
  // 2048px canvas, 8x8 cells (256px each), 8px padding inside every cell to prevent mipmap bleeding
  const cell = 1 / ATLAS_GRID;
  const pad = ATLAS_PADDING_PX / ATLAS_SIZE;
  const u0 = col * cell + pad;
  const u1 = (col + 1) * cell - pad;
  // Canvas Y=0 is top, WebGL UV v=1 is top
  const v1 = 1 - row * cell - pad;
  const v0 = 1 - (row + 1) * cell + pad;
  return { u0, v0, u1, v1 };
}

function drawPaddedTile(
  albedoCtx: CanvasRenderingContext2D,
  maskCtx: CanvasRenderingContext2D,
  col: number,
  row: number,
  drawer: (
    aCtx: CanvasRenderingContext2D,
    mCtx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => void,
): void {
  const x = col * ATLAS_CELL_PX;
  const y = row * ATLAS_CELL_PX;
  drawer(albedoCtx, maskCtx, x, y, ATLAS_CELL_PX, ATLAS_CELL_PX);
}

function drawWindowMatrix(
  ac: CanvasRenderingContext2D,
  mc: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  options: {
    baseColor: string;
    trimColor: string;
    glassColorA: string;
    glassColorB: string;
    maskWallRgb: string;
    maskGlassRgb: string;
    cols?: number;
    rows?: number;
  },
): void {
  ac.fillStyle = options.baseColor;
  ac.fillRect(x, y, w, h);
  mc.fillStyle = options.maskWallRgb;
  mc.fillRect(x, y, w, h);

  const cols = options.cols ?? 8;
  const rows = options.rows ?? 16;
  const cw = (w - 28) / cols;
  const ch = (h - 28) / rows;
  for (let r = 0; r < rows; r++) {
    ac.fillStyle = options.trimColor;
    ac.fillRect(x + 8, y + 14 + r * ch - 1.5, w - 16, 3);
    for (let c = 0; c < cols; c++) {
      const wx = x + 14 + c * cw + 4;
      const wy = y + 14 + r * ch + 3;
      const ww = Math.max(4, cw - 8);
      const wh = Math.max(4, ch - 6);
      ac.fillStyle = (c + r) % 3 === 0 ? options.glassColorB : options.glassColorA;
      ac.fillRect(wx, wy, ww, wh);
      mc.fillStyle = options.maskGlassRgb;
      mc.fillRect(wx, wy, ww, wh);
    }
  }
}

function drawThaiShopSign(
  ac: CanvasRenderingContext2D,
  mc: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bgHex: string,
  borderHex: string,
  textHex: string,
  title: string,
  sub: string,
): void {
  ac.fillStyle = '#1e293b';
  ac.fillRect(x, y, w, h);
  ac.fillStyle = bgHex;
  ac.fillRect(x + 14, y + 36, w - 28, h - 72);
  ac.strokeStyle = borderHex;
  ac.lineWidth = 10;
  ac.strokeRect(x + 18, y + 40, w - 36, h - 80);

  ac.save();
  ac.textAlign = 'center';
  ac.textBaseline = 'middle';
  ac.fillStyle = textHex;
  ac.font = 'bold 34px "Sarabun", sans-serif';
  ac.fillText(title, x + w * 0.5, y + h * 0.44, w - 54);
  ac.font = 'bold 20px "Sarabun", sans-serif';
  ac.fillText(sub, x + w * 0.5, y + h * 0.63, w - 54);
  ac.restore();

  mc.fillStyle = 'rgb(40, 235, 160)';
  mc.fillRect(x + 14, y + 36, w - 28, h - 72);
}

/**
 * Generates unified 2048x2048 Atlas_Building (Albedo + Mask RGBA) with 8px padding across 64 cells,
 * terrain texture, dual water normal maps, blob shadow, lamp decal, and 128x128 cubemap.
 */
export function createProceduralTexturePack(maxAnisotropy: number): ProceduralTexturePack {
  const size = ATLAS_SIZE;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = size;
  maskCanvas.height = size;
  const mCtx = maskCanvas.getContext('2d')!;

  aCtx.fillStyle = '#64748b';
  aCtx.fillRect(0, 0, size, size);
  mCtx.fillStyle = 'rgba(0, 255, 0, 0.35)';
  mCtx.fillRect(0, 0, size, size);

  // === ROW 0: 8 WALLS ===
  const wallDefs: Array<[string, string, number]> = [
    ['#e5ded1', '#d2c9b8', 12], // 0 stucco cream
    ['#b86b52', '#9c523b', 16], // 1 warm brick
    ['#d7e5dc', '#bfd4c8', 14], // 2 thai pastel plaster
    ['#d49b79', '#be8360', 14], // 3 terracotta plaster
    ['#9ca3af', '#858d99', 24], // 4 concrete panel
    ['#475569', '#384659', 20], // 5 slate modern
    ['#dfd3c3', '#c8b8a4', 10], // 6 shophouse rib
    ['#8b5e3c', '#714a2d', 12], // 7 thai teak wood-concrete
  ];
  wallDefs.forEach(([base, accent, step], col) => {
    drawPaddedTile(aCtx, mCtx, col, 0, (ac, mc, x, y, w, h) => {
      ac.fillStyle = base;
      ac.fillRect(x, y, w, h);
      ac.fillStyle = accent;
      for (let yy = y + 12; yy < y + h - 12; yy += step) {
        ac.fillRect(x + 10, yy, w - 20, 3);
      }
      mc.fillStyle = col === 5 ? 'rgb(50, 235, 0)' : 'rgb(12, 240, 0)';
      mc.fillRect(x, y, w, h);
    });
  });

  // === ROW 1: 8 WINDOWS ===
  drawPaddedTile(aCtx, mCtx, 0, 1, (ac, mc, x, y, w, h) =>
    drawWindowMatrix(ac, mc, x, y, w, h, {
      baseColor: '#d6cfc2',
      trimColor: '#b9b0a1',
      glassColorA: '#1e2c3b',
      glassColorB: '#283d52',
      maskWallRgb: 'rgb(10, 245, 0)',
      maskGlassRgb: 'rgb(80, 255, 255)',
    }),
  );
  drawPaddedTile(aCtx, mCtx, 1, 1, (ac, mc, x, y, w, h) =>
    drawWindowMatrix(ac, mc, x, y, w, h, {
      baseColor: '#b86b52',
      trimColor: '#9b523b',
      glassColorA: '#1f2937',
      glassColorB: '#2d3b4e',
      maskWallRgb: 'rgb(15, 240, 0)',
      maskGlassRgb: 'rgb(85, 255, 255)',
    }),
  );
  drawPaddedTile(aCtx, mCtx, 2, 1, (ac, mc, x, y, w, h) =>
    drawWindowMatrix(ac, mc, x, y, w, h, {
      baseColor: '#1b3147',
      trimColor: '#4f6275',
      glassColorA: '#224560',
      glassColorB: '#2e6184',
      maskWallRgb: 'rgb(150, 240, 0)',
      maskGlassRgb: 'rgb(220, 255, 255)',
    }),
  );
  drawPaddedTile(aCtx, mCtx, 3, 1, (ac, mc, x, y, w, h) =>
    drawWindowMatrix(ac, mc, x, y, w, h, {
      baseColor: '#16293d',
      trimColor: '#3f5166',
      glassColorA: '#1e3e5e',
      glassColorB: '#2b5880',
      maskWallRgb: 'rgb(200, 245, 0)',
      maskGlassRgb: 'rgb(235, 255, 255)',
    }),
  );
  // (4,1): Thai wooden/louvered shophouse windows
  drawPaddedTile(aCtx, mCtx, 4, 1, (ac, mc, x, y, w, h) =>
    drawWindowMatrix(ac, mc, x, y, w, h, {
      baseColor: '#e7decb',
      trimColor: '#9a7b56',
      glassColorA: '#4a3525',
      glassColorB: '#243442',
      maskWallRgb: 'rgb(12, 240, 0)',
      maskGlassRgb: 'rgb(75, 255, 255)',
    }),
  );
  // (5,1): Gold-amber office curtain wall
  drawPaddedTile(aCtx, mCtx, 5, 1, (ac, mc, x, y, w, h) =>
    drawWindowMatrix(ac, mc, x, y, w, h, {
      baseColor: '#2c353f',
      trimColor: '#7c6f55',
      glassColorA: '#495a69',
      glassColorB: '#66756a',
      maskWallRgb: 'rgb(170, 240, 0)',
      maskGlassRgb: 'rgb(215, 255, 255)',
    }),
  );
  // (6,1): Residential balcony apartment grid
  drawPaddedTile(aCtx, mCtx, 6, 1, (ac, mc, x, y, w, h) =>
    drawWindowMatrix(ac, mc, x, y, w, h, {
      baseColor: '#d4dce3',
      trimColor: '#e2e8f0',
      glassColorA: '#243547',
      glassColorB: '#314961',
      maskWallRgb: 'rgb(25, 240, 0)',
      maskGlassRgb: 'rgb(95, 255, 255)',
    }),
  );
  // (7,1): Industrial clerestory metal wall + windows
  drawPaddedTile(aCtx, mCtx, 7, 1, (ac, mc, x, y, w, h) =>
    drawWindowMatrix(ac, mc, x, y, w, h, {
      baseColor: '#6d7782',
      trimColor: '#525b65',
      glassColorA: '#22313f',
      glassColorB: '#2e4559',
      maskWallRgb: 'rgb(130, 235, 0)',
      maskGlassRgb: 'rgb(120, 255, 255)',
    }),
  );

  // === ROW 2: 8 ROOFS ===
  // (0,2): Thai red-brown gable clay roof tiles
  drawPaddedTile(aCtx, mCtx, 0, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#8e3b28';
    ac.fillRect(x, y, w, h);
    for (let yy = y + 10; yy < y + h - 10; yy += 16) {
      ac.fillStyle = '#742c1c';
      ac.fillRect(x + 8, yy, w - 16, 4);
      ac.fillStyle = '#a64b35';
      ac.fillRect(x + 8, yy + 4, w - 16, 3);
    }
    for (let xx = x + 16; xx < x + w - 12; xx += 20) {
      ac.fillStyle = 'rgba(0,0,0,0.16)';
      ac.fillRect(xx, y + 8, 3, h - 16);
    }
    mc.fillStyle = 'rgb(20, 230, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (1,2): RES_ROOF concrete parapet + warm gravel
  drawPaddedTile(aCtx, mCtx, 1, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#b4533c';
    ac.fillRect(x, y, w, h);
    ac.strokeStyle = '#923f2c';
    ac.lineWidth = 4;
    for (let yy = y + 16; yy < y + h - 12; yy += 18) {
      ac.beginPath();
      ac.moveTo(x + 8, yy);
      ac.lineTo(x + w - 8, yy);
      ac.stroke();
    }
    ac.strokeStyle = '#d6cfc4';
    ac.lineWidth = 18;
    ac.strokeRect(x + 16, y + 16, w - 32, h - 32);
    mc.fillStyle = 'rgb(15, 230, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (2,2): COM_ROOF helipad + concrete
  drawPaddedTile(aCtx, mCtx, 2, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#475569';
    ac.fillRect(x, y, w, h);
    ac.strokeStyle = '#94a3b8';
    ac.lineWidth = 14;
    ac.strokeRect(x + 18, y + 18, w - 36, h - 36);
    ac.strokeStyle = '#e2e8f0';
    ac.lineWidth = 8;
    ac.beginPath();
    ac.arc(x + w / 2, y + h / 2, 62, 0, Math.PI * 2);
    ac.stroke();
    ac.fillStyle = '#e2e8f0';
    ac.fillRect(x + w / 2 - 22, y + h / 2 - 28, 10, 56);
    ac.fillRect(x + w / 2 + 12, y + h / 2 - 28, 10, 56);
    ac.fillRect(x + w / 2 - 14, y + h / 2 - 5, 28, 10);
    mc.fillStyle = 'rgb(90, 225, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (3,2): ROOF_SLATE_SKYLIGHT
  drawPaddedTile(aCtx, mCtx, 3, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#334155';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#64748b';
    ac.strokeRect(x + 16, y + 16, w - 32, h - 32);
    ac.fillStyle = '#7dd3fc';
    ac.fillRect(x + 48, y + 52, w - 96, 56);
    ac.fillRect(x + 48, y + 144, w - 96, 56);
    mc.fillStyle = 'rgb(165, 235, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (4,2): IND_ROOF metal + skylights
  drawPaddedTile(aCtx, mCtx, 4, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#64707d';
    ac.fillRect(x, y, w, h);
    for (let xx = x + 16; xx < x + w - 16; xx += 16) {
      ac.fillStyle = '#535e69';
      ac.fillRect(xx, y + 14, 6, h - 28);
    }
    ac.fillStyle = '#93c5fd';
    ac.fillRect(x + 42, y + 54, w - 84, 34);
    ac.fillRect(x + 42, y + 150, w - 84, 34);
    mc.fillStyle = 'rgb(150, 230, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (5,2): ROOF_TERRACOTTA_TILE
  drawPaddedTile(aCtx, mCtx, 5, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#9a4f34';
    ac.fillRect(x, y, w, h);
    for (let yy = y + 12; yy < y + h - 12; yy += 20) {
      ac.fillStyle = '#7c3c24';
      ac.fillRect(x + 10, yy, w - 20, 5);
    }
    mc.fillStyle = 'rgb(15, 225, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (6,2): ROOF_SOLAR_ARRAY
  drawPaddedTile(aCtx, mCtx, 6, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#475569';
    ac.fillRect(x, y, w, h);
    for (let ry = y + 28; ry < y + h - 36; ry += 68) {
      for (let rx = x + 28; rx < x + w - 36; rx += 68) {
        ac.fillStyle = '#1e3a8a';
        ac.fillRect(rx, ry, 54, 54);
        ac.strokeStyle = '#93c5fd';
        ac.lineWidth = 2;
        ac.strokeRect(rx, ry, 54, 54);
      }
    }
    mc.fillStyle = 'rgb(200, 240, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (7,2): ROOF_WEATHERED_SLAB
  drawPaddedTile(aCtx, mCtx, 7, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#6b7280';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#52525b';
    ac.fillRect(x + 24, y + 24, w - 48, h - 48);
    mc.fillStyle = 'rgb(20, 210, 0)';
    mc.fillRect(x, y, w, h);
  });

  // === ROW 3: 8 SHOPFRONTS ===
  const shopColors: Array<[string, string, string]> = [
    ['#1d4ed8', '#93c5fd', '#dbeafe'], // 0 blue Thai shophouse
    ['#b91c1c', '#fca5a5', '#fef3c7'], // 1 red/gold market
    ['#047857', '#6ee7b7', '#ecfdf5'], // 2 green cafe
    ['#ca8a04', '#fde047', '#fef9c3'], // 3 yellow mart
    ['#c2410c', '#fdba74', '#ffedd5'], // 4 orange bakery
    ['#0e7490', '#67e8f9', '#ecfeff'], // 5 cyan clinic
    ['#334155', '#94a3b8', '#e0f2fe'], // 6 mall arcade
    ['#312e81', '#a5b4fc', '#eef2ff'], // 7 night boutique
  ];
  shopColors.forEach(([frame, accent, glass], col) => {
    drawPaddedTile(aCtx, mCtx, col, 3, (ac, mc, x, y, w, h) => {
      ac.fillStyle = '#e2e8f0';
      ac.fillRect(x, y, w, h);
      // Shop banner fascia
      ac.fillStyle = frame;
      ac.fillRect(x + 10, y + 14, w - 20, 56);
      ac.fillStyle = accent;
      ac.fillRect(x + 18, y + 26, w - 36, 12);
      // Roll-up shutter + glass display
      ac.fillStyle = glass;
      ac.fillRect(x + 16, y + 84, w - 32, h - 102);
      ac.fillStyle = '#334155';
      for (let xx = x + 56; xx < x + w - 24; xx += 48) {
        ac.fillRect(xx, y + 84, 6, h - 102);
      }
      mc.fillStyle = 'rgb(60, 240, 0)';
      mc.fillRect(x, y, w, h);
      mc.fillStyle = 'rgb(160, 255, 255)';
      mc.fillRect(x + 16, y + 84, w - 32, h - 102);
    });
  });

  // === ROW 4: 8 INDUSTRIAL / METAL ===
  drawPaddedTile(aCtx, mCtx, 0, 4, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#7c858e';
    ac.fillRect(x, y, w, h);
    mc.fillStyle = 'rgb(140, 235, 0)';
    mc.fillRect(x, y, w, h);
    for (let xx = x + 12; xx < x + w - 12; xx += 10) {
      ac.fillStyle = (xx / 10) % 2 === 0 ? '#68717a' : '#8b949e';
      ac.fillRect(xx, y + 12, 5, h - 24);
    }
    const cols = 8;
    const cw = (w - 32) / cols;
    for (let c = 0; c < cols; c++) {
      const wx = x + 16 + c * cw + 3;
      ac.fillStyle = '#25323d';
      ac.fillRect(wx, y + 48, cw - 6, 36);
      mc.fillStyle = 'rgb(120, 255, 255)';
      mc.fillRect(wx, y + 48, cw - 6, 36);
    }
  });
  drawPaddedTile(aCtx, mCtx, 1, 4, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#785646';
    ac.fillRect(x, y, w, h);
    for (let xx = x + 14; xx < x + w - 14; xx += 12) {
      ac.fillStyle = '#5c4033';
      ac.fillRect(xx, y + 12, 4, h - 24);
    }
    mc.fillStyle = 'rgb(110, 220, 0)';
    mc.fillRect(x, y, w, h);
  });
  drawPaddedTile(aCtx, mCtx, 2, 4, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#52525b';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#d97706';
    ac.fillRect(x + 20, y + 20, w - 40, 28);
    ac.fillStyle = '#18181b';
    for (let xx = x + 28; xx < x + w - 28; xx += 26) {
      ac.fillRect(xx, y + 20, 12, 28);
    }
    mc.fillStyle = 'rgb(130, 220, 0)';
    mc.fillRect(x, y, w, h);
  });
  drawPaddedTile(aCtx, mCtx, 3, 4, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#cbd5e1';
    ac.fillRect(x, y, w, h);
    ac.strokeStyle = '#94a3b8';
    ac.lineWidth = 4;
    for (let yy = y + 32; yy < y + h - 20; yy += 44) {
      ac.strokeRect(x + 16, yy, w - 32, 34);
    }
    mc.fillStyle = 'rgb(185, 235, 0)';
    mc.fillRect(x, y, w, h);
  });
  drawPaddedTile(aCtx, mCtx, 4, 4, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#b6c2cf';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#64748b';
    ac.fillRect(x + 16, y + 96, w - 32, 16);
    ac.fillRect(x + 16, y + 176, w - 32, 16);
    mc.fillStyle = 'rgb(210, 240, 0)';
    mc.fillRect(x, y, w, h);
  });
  drawPaddedTile(aCtx, mCtx, 5, 4, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#57534e';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#3f3f46';
    ac.fillRect(x + 28, y + 54, w - 56, h - 68);
    ac.fillStyle = '#71717a';
    for (let yy = y + 66; yy < y + h - 20; yy += 16) {
      ac.fillRect(x + 32, yy, w - 64, 5);
    }
    mc.fillStyle = 'rgb(150, 225, 0)';
    mc.fillRect(x, y, w, h);
  });
  drawPaddedTile(aCtx, mCtx, 6, 4, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#334155';
    ac.fillRect(x, y, w, h);
    ac.strokeStyle = '#94a3b8';
    ac.lineWidth = 6;
    for (let k = 0; k < 4; k++) {
      ac.strokeRect(x + 20, y + 20 + k * 54, w - 40, 48);
    }
    mc.fillStyle = 'rgb(190, 230, 0)';
    mc.fillRect(x, y, w, h);
  });
  drawPaddedTile(aCtx, mCtx, 7, 4, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#7c5338';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#b47449';
    for (let xx = x + 24; xx < x + w - 24; xx += 42) {
      ac.fillRect(xx, y + 16, 18, h - 32);
    }
    mc.fillStyle = 'rgb(200, 235, 0)';
    mc.fillRect(x, y, w, h);
  });

  // === ROW 5: 8 ROAD TILES IN UNIFIED ATLAS ===
  const roadPatterns: Array<{ n: boolean; e: boolean; s: boolean; w: boolean; cross?: boolean }> = [
    { n: false, e: false, s: false, w: false },
    { n: true, e: false, s: false, w: false },
    { n: true, e: false, s: true, w: false },
    { n: true, e: true, s: false, w: false },
    { n: true, e: true, s: true, w: false },
    { n: true, e: true, s: true, w: true, cross: true },
    { n: true, e: false, s: true, w: false, cross: true },
    { n: false, e: false, s: false, w: false },
  ];
  roadPatterns.forEach((p, col) => {
    drawPaddedTile(aCtx, mCtx, col, 5, (ac, mc, x, y, w, h) => {
      ac.fillStyle = col === 7 ? '#94a3b8' : '#6b7280';
      ac.fillRect(x, y, w, h);
      if (col < 7) {
        const curb = 32;
        const rw = w - curb * 2;
        ac.fillStyle = '#27303f';
        ac.fillRect(x + curb, y + curb, rw, rw);
        if (p.n) ac.fillRect(x + curb, y + h / 2, rw, h / 2);
        if (p.s) ac.fillRect(x + curb, y, rw, h / 2);
        if (p.e) ac.fillRect(x + w / 2, y + curb, w / 2, rw);
        if (p.w) ac.fillRect(x, y + curb, w / 2, rw);
        ac.strokeStyle = '#fbbf24';
        ac.lineWidth = 5;
        ac.setLineDash([14, 10]);
        ac.beginPath();
        if (p.n) {
          ac.moveTo(x + w / 2, y + h / 2);
          ac.lineTo(x + w / 2, y + h);
        }
        if (p.s) {
          ac.moveTo(x + w / 2, y + h / 2);
          ac.lineTo(x + w / 2, y);
        }
        if (p.e) {
          ac.moveTo(x + w / 2, y + h / 2);
          ac.lineTo(x + w, y + h / 2);
        }
        if (p.w) {
          ac.moveTo(x + w / 2, y + h / 2);
          ac.lineTo(x, y + h / 2);
        }
        ac.stroke();
        ac.setLineDash([]);
        if (p.cross) {
          ac.fillStyle = '#e2e8f0';
          for (let sx = x + curb + 12; sx < x + w - curb - 12; sx += 22) {
            ac.fillRect(sx, y + 16, 10, 18);
            ac.fillRect(sx, y + h - 34, 10, 18);
          }
        }
      }
      mc.fillStyle = 'rgb(10, 225, 0)';
      mc.fillRect(x, y, w, h);
    });
  });

  // === ROW 6: OTHER (1-8): 6 THAI SHOP SIGNS (FICTIONAL) + 2 ARCH TRIMS ===
  drawPaddedTile(aCtx, mCtx, 0, 6, (ac, mc, x, y, w, h) =>
    drawThaiShopSign(ac, mc, x, y, w, h, '#0f3d68', '#fbbf24', '#fef08a', 'โชคชัยค้าส่ง', 'เปิด 24 ชม.'),
  );
  drawPaddedTile(aCtx, mCtx, 1, 6, (ac, mc, x, y, w, h) =>
    drawThaiShopSign(ac, mc, x, y, w, h, '#4a2c1d', '#d97706', '#fef3c7', 'กาแฟบ้านนา', 'สดใหม่ทุกวัน'),
  );
  drawPaddedTile(aCtx, mCtx, 2, 6, (ac, mc, x, y, w, h) =>
    drawThaiShopSign(ac, mc, x, y, w, h, '#065f46', '#6ee7b7', '#ffffff', 'ร้านสุขใจ', 'ของใช้ครบครัน'),
  );
  drawPaddedTile(aCtx, mCtx, 3, 6, (ac, mc, x, y, w, h) =>
    drawThaiShopSign(ac, mc, x, y, w, h, '#1e293b', '#f97316', '#fed7aa', 'อู่ช่างสมชาย', 'ซ่อมรถ-ปะยาง'),
  );
  drawPaddedTile(aCtx, mCtx, 4, 6, (ac, mc, x, y, w, h) =>
    drawThaiShopSign(ac, mc, x, y, w, h, '#991b1b', '#f8fafc', '#fef9c3', 'ดารามาร์ท', 'มินิมาร์ท'),
  );
  drawPaddedTile(aCtx, mCtx, 5, 6, (ac, mc, x, y, w, h) =>
    drawThaiShopSign(ac, mc, x, y, w, h, '#7c2d12', '#fb923c', '#ffedd5', 'ครัวแม่น้ำ', 'อาหารตามสั่ง'),
  );
  // (6,6): TRIM_CORNICE
  drawPaddedTile(aCtx, mCtx, 6, 6, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#9ca3af';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#d1d5db';
    ac.fillRect(x + 8, y + 20, w - 16, 48);
    ac.fillStyle = '#4b5563';
    for (let xx = x + 16; xx < x + w - 16; xx += 12) {
      ac.fillRect(xx, y + 90, 6, 60);
    }
    ac.fillStyle = '#78716c';
    ac.fillRect(x + 8, y + 170, w - 16, 64);
    mc.fillStyle = 'rgb(60, 220, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (7,6): TRIM_DETAIL
  drawPaddedTile(aCtx, mCtx, 7, 6, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#cbd5e1';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#334155';
    for (let yy = y + 24; yy < y + h - 24; yy += 20) {
      ac.fillRect(x + 24, yy, w - 48, 8);
    }
    mc.fillStyle = 'rgb(120, 210, 0)';
    mc.fillRect(x, y, w, h);
  });

  // === ROW 7: OTHER (9-16): ROOFTOP TANK, AC, EQUIP, AWNING, SCAFFOLD, RUINS, CRATE, FIN ===
  // (0,7): ROOF_TANK_BLUE (Thai blue plastic water tank)
  drawPaddedTile(aCtx, mCtx, 0, 7, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#1d4ed8';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#2563eb';
    for (let yy = y + 24; yy < y + h - 24; yy += 38) {
      ac.fillRect(x + 12, yy, w - 24, 10);
    }
    ac.fillStyle = '#1e3a8a';
    ac.beginPath();
    ac.arc(x + w / 2, y + h / 2, 46, 0, Math.PI * 2);
    ac.fill();
    mc.fillStyle = 'rgb(95, 240, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (1,7): ROOF_AC_UNIT
  drawPaddedTile(aCtx, mCtx, 1, 7, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#e2e8f0';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#334155';
    ac.beginPath();
    ac.arc(x + w * 0.42, y + h * 0.5, 58, 0, Math.PI * 2);
    ac.fill();
    ac.fillStyle = '#64748b';
    for (let yy = y + 36; yy < y + h - 36; yy += 18) {
      ac.fillRect(x + w * 0.7, yy, 46, 8);
    }
    mc.fillStyle = 'rgb(160, 225, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (2,7): ROOF_EQUIP
  drawPaddedTile(aCtx, mCtx, 2, 7, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#cbd5e1';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#475569';
    ac.beginPath();
    ac.arc(x + w / 2, y + h / 2, 58, 0, Math.PI * 2);
    ac.fill();
    mc.fillStyle = 'rgb(180, 220, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (3,7): AWNING_STRIPE
  drawPaddedTile(aCtx, mCtx, 3, 7, (ac, mc, x, y, w, h) => {
    for (let xx = x; xx < x + w; xx += 32) {
      ac.fillStyle = ((xx - x) / 32) % 2 === 0 ? '#dc2626' : '#f8fafc';
      ac.fillRect(xx, y, 32, h);
    }
    mc.fillStyle = 'rgb(10, 235, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (4,7): SCAFFOLD_NET
  drawPaddedTile(aCtx, mCtx, 4, 7, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#d97706';
    ac.fillRect(x, y, w, h);
    ac.strokeStyle = '#92400e';
    ac.lineWidth = 6;
    for (let k = 16; k < w - 12; k += 28) {
      ac.strokeRect(x + 12, y + k, w - 24, 18);
    }
    mc.fillStyle = 'rgb(40, 210, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (5,7): RUBBLE_RUINS
  drawPaddedTile(aCtx, mCtx, 5, 7, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#292524';
    ac.fillRect(x, y, w, h);
    for (let i = 0; i < 64; i++) {
      const rx = x + 16 + ((i * 53) % (w - 44));
      const ry = y + 16 + ((i * 89) % (h - 44));
      ac.fillStyle = i % 3 === 0 ? '#57534e' : i % 3 === 1 ? '#44403c' : '#78350f';
      ac.fillRect(rx, ry, 22, 16);
    }
    mc.fillStyle = 'rgb(5, 195, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (6,7): WOOD_CRATE
  drawPaddedTile(aCtx, mCtx, 6, 7, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#a16207';
    ac.fillRect(x, y, w, h);
    ac.strokeStyle = '#713f12';
    ac.lineWidth = 10;
    ac.strokeRect(x + 16, y + 16, w - 32, h - 32);
    mc.fillStyle = 'rgb(5, 225, 0)';
    mc.fillRect(x, y, w, h);
  });
  // (7,7): SOLAR_GLASS_FIN
  drawPaddedTile(aCtx, mCtx, 7, 7, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#0f172a';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#0284c7';
    ac.fillRect(x + 20, y + 20, w - 40, h - 40);
    mc.fillStyle = 'rgb(220, 245, 0)';
    mc.fillRect(x, y, w, h);
  });

  const buildingAlbedo = new THREE.CanvasTexture(albedoCanvas);
  buildingAlbedo.colorSpace = THREE.SRGBColorSpace;
  buildingAlbedo.anisotropy = maxAnisotropy;
  buildingAlbedo.wrapS = THREE.ClampToEdgeWrapping;
  buildingAlbedo.wrapT = THREE.ClampToEdgeWrapping;
  buildingAlbedo.needsUpdate = true;

  const buildingMask = new THREE.CanvasTexture(maskCanvas);
  buildingMask.colorSpace = THREE.NoColorSpace;
  buildingMask.anisotropy = maxAnisotropy;
  buildingMask.wrapS = THREE.ClampToEdgeWrapping;
  buildingMask.wrapT = THREE.ClampToEdgeWrapping;
  buildingMask.needsUpdate = true;

  // 2. Terrain micro-variation texture (tileable grass/earth)
  const terrainCanvas = document.createElement('canvas');
  terrainCanvas.width = 256;
  terrainCanvas.height = 256;
  const tCtx = terrainCanvas.getContext('2d')!;
  tCtx.fillStyle = '#4e7a48';
  tCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1800; i++) {
    const px = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const py = (Math.sin(i * 78.233) * 19341.123) % 1;
    const gx = Math.abs(px) * 256;
    const gy = Math.abs(py) * 256;
    tCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
    tCtx.fillRect(gx, gy, 3, 3);
  }
  const terrainMap = new THREE.CanvasTexture(terrainCanvas);
  terrainMap.colorSpace = THREE.SRGBColorSpace;
  terrainMap.wrapS = THREE.RepeatWrapping;
  terrainMap.wrapT = THREE.RepeatWrapping;
  terrainMap.repeat.set(32, 32);
  terrainMap.anisotropy = maxAnisotropy;

  // 3. Dual-layer tileable water normal maps (128x128)
  const waterNormalA = createWaterNormalTexture(128, 1.0, 2.0);
  const waterNormalB = createWaterNormalTexture(128, 2.0, -1.0);

  // 4. Soft radial Blob Shadow texture (64x64)
  const blobCanvas = document.createElement('canvas');
  blobCanvas.width = 64;
  blobCanvas.height = 64;
  const bCtx = blobCanvas.getContext('2d')!;
  const grad = bCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(10, 15, 28, 0.72)');
  grad.addColorStop(0.55, 'rgba(10, 15, 28, 0.36)');
  grad.addColorStop(1, 'rgba(10, 15, 28, 0)');
  bCtx.fillStyle = grad;
  bCtx.fillRect(0, 0, 64, 64);
  const blobShadowMap = new THREE.CanvasTexture(blobCanvas);
  blobShadowMap.colorSpace = THREE.SRGBColorSpace;

  // 5. Warm Streetlight ground glow decal (64x64)
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = 64;
  glowCanvas.height = 64;
  const gCtx = glowCanvas.getContext('2d')!;
  const gGrad = gCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  gGrad.addColorStop(0, 'rgba(255, 214, 130, 0.85)');
  gGrad.addColorStop(0.45, 'rgba(255, 190, 90, 0.35)');
  gGrad.addColorStop(1, 'rgba(255, 175, 70, 0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 64, 64);
  const lampGlowMap = new THREE.CanvasTexture(glowCanvas);
  lampGlowMap.colorSpace = THREE.SRGBColorSpace;

  // 6. Single 128x128 Procedural Sky/City Cubemap for fake glass reflection
  const skyCubemap = createProceduralSkyCubemap(128);

  // 7. Road Autotile Atlas (3x2 grid of 128px tiles = 384x256)
  const roadAtlas = createRoadAutotileAtlas(maxAnisotropy);

  // 8. Colorblind-friendly Zone Overlay Atlas
  const zoneAtlas = createZonePatternAtlas(maxAnisotropy);

  return {
    buildingAlbedo,
    buildingMask,
    terrainMap,
    roadAtlas,
    zoneAtlas,
    waterNormalA,
    waterNormalB,
    blobShadowMap,
    lampGlowMap,
    skyCubemap,
    dispose: () => {
      buildingAlbedo.dispose();
      buildingMask.dispose();
      terrainMap.dispose();
      roadAtlas.dispose();
      zoneAtlas.dispose();
      waterNormalA.dispose();
      waterNormalB.dispose();
      blobShadowMap.dispose();
      lampGlowMap.dispose();
      skyCubemap.dispose();
    },
  };
}

function createRoadAutotileAtlas(maxAnisotropy: number): THREE.CanvasTexture {
  const cell = 128;
  const c = document.createElement('canvas');
  c.width = cell * 3;
  c.height = cell * 2;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#64748b';
  ctx.fillRect(0, 0, c.width, c.height);

  const pieces: Array<{ col: number; row: number; n: boolean; e: boolean; s: boolean; w: boolean; cross?: boolean }> = [
    { col: 0, row: 0, n: false, e: false, s: false, w: false },
    { col: 1, row: 0, n: true, e: false, s: false, w: false },
    { col: 2, row: 0, n: true, e: false, s: true, w: false },
    { col: 0, row: 1, n: true, e: true, s: false, w: false },
    { col: 1, row: 1, n: true, e: true, s: true, w: false },
    { col: 2, row: 1, n: true, e: true, s: true, w: true, cross: true },
  ];

  const curb = 16;
  const roadW = cell - curb * 2;

  for (const p of pieces) {
    const ox = p.col * cell;
    const oy = p.row * cell;
    ctx.fillStyle = '#6b7280';
    ctx.fillRect(ox, oy, cell, cell);

    ctx.fillStyle = '#27303f';
    ctx.fillRect(ox + curb, oy + curb, roadW, roadW);
    if (p.n) ctx.fillRect(ox + curb, oy + cell / 2, roadW, cell / 2);
    if (p.s) ctx.fillRect(ox + curb, oy, roadW, cell / 2);
    if (p.e) ctx.fillRect(ox + cell / 2, oy + curb, cell / 2, roadW);
    if (p.w) ctx.fillRect(x0(ox), oy + curb, cell / 2, roadW);

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 1, oy + 1, cell - 2, cell - 2);

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    const cx = ox + cell / 2;
    const cy = oy + cell / 2;

    if (p.n) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, oy + cell);
      ctx.stroke();
    }
    if (p.s) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, oy);
      ctx.stroke();
    }
    if (p.e) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ox + cell, cy);
      ctx.stroke();
    }
    if (p.w) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ox, cy);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    if (p.cross || (p.n && p.e && p.s)) {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
      for (let s = ox + curb + 8; s < ox + cell - curb - 6; s += 12) {
        if (p.n) ctx.fillRect(s, oy + cell - 14, 6, 10);
        if (p.s) ctx.fillRect(s, oy + 4, 6, 10);
      }
      for (let s = oy + curb + 8; s < oy + cell - curb - 6; s += 12) {
        if (p.e) ctx.fillRect(ox + cell - 14, s, 10, 6);
        if (p.w) ctx.fillRect(ox + 4, s, 10, 6);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function x0(ox: number): number {
  return ox;
}

function createZonePatternAtlas(maxAnisotropy: number): THREE.CanvasTexture {
  const cell = 128;
  const c = document.createElement('canvas');
  c.width = cell * 3;
  c.height = cell;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = 'rgba(34, 197, 94, 0.42)';
  ctx.fillRect(0, 0, cell, cell);
  ctx.strokeStyle = 'rgba(134, 239, 172, 0.65)';
  ctx.lineWidth = 4;
  for (let i = -cell; i < cell * 2; i += 18) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + cell, cell);
    ctx.stroke();
  }
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, cell - 6, cell - 6);
  drawZoneLetter(ctx, 'R', cell * 0.5, cell * 0.5, '#dcfce7');

  const ox1 = cell;
  ctx.fillStyle = 'rgba(56, 189, 248, 0.44)';
  ctx.fillRect(ox1, 0, cell, cell);
  ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
  for (let y = 16; y < cell; y += 22) {
    for (let x = 16; x < cell; x += 22) {
      ctx.beginPath();
      ctx.arc(ox1 + x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 6;
  ctx.strokeRect(ox1 + 3, 3, cell - 6, cell - 6);
  drawZoneLetter(ctx, 'C', ox1 + cell * 0.5, cell * 0.5, '#e0f2fe');

  const ox2 = cell * 2;
  ctx.fillStyle = 'rgba(234, 179, 8, 0.44)';
  ctx.fillRect(ox2, 0, cell, cell);
  ctx.strokeStyle = 'rgba(254, 240, 138, 0.65)';
  ctx.lineWidth = 3;
  for (let x = 18; x < cell; x += 22) {
    ctx.beginPath();
    ctx.moveTo(ox2 + x, 6);
    ctx.lineTo(ox2 + x, cell - 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ox2 + 6, x);
    ctx.lineTo(ox2 + cell - 6, x);
    ctx.stroke();
  }
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 6;
  ctx.strokeRect(ox2 + 3, 3, cell - 6, cell - 6);
  drawZoneLetter(ctx, 'I', ox2 + cell * 0.5, cell * 0.5, '#fef9c3');

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function drawZoneLetter(
  ctx: CanvasRenderingContext2D,
  letter: string,
  cx: number,
  cy: number,
  color: string,
): void {
  ctx.save();
  ctx.font = 'bold 52px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.fillText(letter, cx + 2, cy + 2);
  ctx.fillStyle = color;
  ctx.fillText(letter, cx, cy);
  ctx.restore();
}

function createWaterNormalTexture(
  size: number,
  freqX: number,
  freqY: number,
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const dx =
        Math.cos(u * tau * 3 * freqX + v * tau * 2) * 0.35 +
        Math.cos(u * tau * 5 - v * tau * 4 * freqY) * 0.25;
      const dy =
        Math.sin(v * tau * 4 * freqY + u * tau * 2) * 0.35 +
        Math.sin(v * tau * 6 + u * tau * 3 * freqX) * 0.25;
      const nx = dx * 0.45;
      const ny = dy * 0.45;
      const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny));
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createProceduralSkyCubemap(faceSize: number): THREE.CubeTexture {
  const faces: HTMLCanvasElement[] = [];
  for (let i = 0; i < 6; i++) {
    const c = document.createElement('canvas');
    c.width = faceSize;
    c.height = faceSize;
    const ctx = c.getContext('2d')!;
    if (i === 2) {
      const g = ctx.createLinearGradient(0, 0, faceSize, faceSize);
      g.addColorStop(0, '#7dd3fc');
      g.addColorStop(1, '#bae6fd');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, faceSize, faceSize);
    } else if (i === 3) {
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, 0, faceSize, faceSize);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, faceSize);
      g.addColorStop(0, '#93c5fd');
      g.addColorStop(0.55, '#e0f2fe');
      g.addColorStop(0.58, '#475569');
      g.addColorStop(1, '#1e293b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, faceSize, faceSize);
      ctx.fillStyle = '#334155';
      for (let bx = 4; bx < faceSize; bx += 14) {
        const bh = 12 + ((bx * 37 + i * 19) % 24);
        ctx.fillRect(bx, faceSize * 0.56 - bh, 10, bh);
      }
    }
    faces.push(c);
  }
  const cube = new THREE.CubeTexture(faces);
  cube.colorSpace = THREE.SRGBColorSpace;
  cube.needsUpdate = true;
  return cube;
}
