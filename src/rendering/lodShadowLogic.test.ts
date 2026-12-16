import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNightWindowLit,
  computeNormalizedZoom,
  computeScreenHeightRatio,
  getChunkBounds,
  selectLodLevel,
  updateShadowMode,
} from './lodShadowLogic';

test('shadow hysteresis follows 0.30/0.40 off and 0.35 on thresholds', () => {
  // Close zoom -> real 1024^2 shadow
  const sClose = updateShadowMode(0.20, true);
  assert.equal(sClose.mode, 'real');
  assert.equal(sClose.realShadowActive, true);
  assert.equal(sClose.blobBlend, 0);

  // Crossfade zone (0.30..0.40] while shadow pass is still active
  const sFade = updateShadowMode(0.35, true);
  assert.equal(sFade.mode, 'crossfade');
  assert.equal(sFade.realShadowActive, true);
  assert.ok(sFade.blobBlend > 0.4 && sFade.blobBlend < 0.6);

  // Exceeding 0.40 disables real shadow pass
  const sOff = updateShadowMode(0.41, true);
  assert.equal(sOff.mode, 'blob');
  assert.equal(sOff.realShadowActive, false);
  assert.equal(sOff.blobBlend, 1);

  // Hysteresis band: zooming back in to 0.38 keeps real shadows OFF until <= 0.35
  const sHysteresisHold = updateShadowMode(0.38, false);
  assert.equal(sHysteresisHold.mode, 'blob');
  assert.equal(sHysteresisHold.realShadowActive, false);

  // Crossing <= 0.35 turns real shadows back ON
  const sReEnable = updateShadowMode(0.35, false);
  assert.equal(sReEnable.realShadowActive, true);
  assert.equal(sReEnable.mode, 'crossfade');
});

test('LOD selection matches screen height thresholds (>25%, 8-25%, <8%)', () => {
  assert.equal(selectLodLevel(0.30), 0);
  assert.equal(selectLodLevel(0.251), 0);
  assert.equal(selectLodLevel(0.25), 1);
  assert.equal(selectLodLevel(0.08), 1);
  assert.equal(selectLodLevel(0.079), 2);

  const closeRatio = computeScreenHeightRatio(4, 14, Math.PI / 4);
  const farRatio = computeScreenHeightRatio(4, 90, Math.PI / 4);
  assert.equal(selectLodLevel(closeRatio), 0);
  assert.equal(selectLodLevel(farRatio), 2);
});

test('zoom normalization clamps cleanly to [0..1]', () => {
  assert.equal(computeNormalizedZoom(10, 12, 105), 0);
  assert.equal(computeNormalizedZoom(12, 12, 105), 0);
  assert.equal(computeNormalizedZoom(105, 12, 105), 1);
  assert.equal(computeNormalizedZoom(150, 12, 105), 1);
});

test('chunk bounds cover 16x16 grids across all 64 chunks', () => {
  const first = getChunkBounds(0);
  assert.deepEqual(
    { minX: first.minX, minZ: first.minZ, maxX: first.maxX, maxZ: first.maxZ },
    { minX: 0, minZ: 0, maxX: 16, maxZ: 16 },
  );

  const last = getChunkBounds(63);
  assert.deepEqual(
    { cx: last.cx, cy: last.cy, minX: last.minX, minZ: last.minZ, maxX: last.maxX, maxZ: last.maxZ },
    { cx: 7, cy: 7, minX: 112, minZ: 112, maxX: 128, maxZ: 128 },
  );
});

test('night window hash respects power and night amount', () => {
  assert.equal(computeNightWindowLit(0.2, 0.4, 12.3, 0, true), 0);
  assert.equal(computeNightWindowLit(0.2, 0.4, 12.3, 1, false), 0);

  let litCount = 0;
  for (let i = 0; i < 128; i++) {
    const u = (i % 8) / 8 + 0.05;
    const v = Math.floor(i / 8) / 16 + 0.02;
    litCount += computeNightWindowLit(u, v, 42.5, 1.0, true);
  }
  assert.ok(litCount > 40 && litCount < 115, `Expected ~70% windows lit, got ${litCount}/128`);
});

import {
  ATLAS_GRID,
  ATLAS_PADDING_PX,
  ATLAS_SIZE,
  getAtlasCatalog,
  getAtlasUvRect,
} from './proceduralTextures';
import {
  ALL_1X1_TYPE_IDS,
  ALL_MERGED_TYPE_IDS,
  createFullBuildingGeometryBank,
  createRuinsGeometry,
  createTreeVariantGeometries,
  generateBuildingGeometry,
  getAssetTriangleReport,
  getFootprintForTypeId,
} from './buildingGeometries';
import { createFacilityGeometryBank } from './facilityMeshes';

test('Spec 11 atlas catalog has 64 cells on 2048x2048 (8x8) with 8px padding', () => {
  const catalog = getAtlasCatalog();
  assert.equal(catalog.length, 64);
  assert.equal(ATLAS_SIZE, 2048);
  assert.equal(ATLAS_GRID, 8);
  assert.equal(ATLAS_PADDING_PX, 8);

  const byCat = new Map<string, number>();
  for (const s of catalog) {
    byCat.set(s.category, (byCat.get(s.category) ?? 0) + 1);
  }
  assert.equal(byCat.get('wall'), 8);
  assert.equal(byCat.get('window'), 8);
  assert.equal(byCat.get('roof'), 8);
  assert.equal(byCat.get('shopfront'), 8);
  assert.equal(byCat.get('industrial'), 8);
  assert.equal(byCat.get('road'), 8);
  assert.equal(byCat.get('other'), 16);

  const rect = getAtlasUvRect(3, 5);
  assert.ok(rect.u0 > 3 / 8 && rect.u1 < 4 / 8);
  assert.ok(rect.v0 > 1 - 6 / 8 && rect.v1 < 1 - 5 / 8);
});

test('Spec 11 BuildingGenerator is deterministic, grounded, and enforces 0.05 tile margins', () => {
  const g1 = generateBuildingGeometry('C_L1', 2, 1337, 0);
  const g2 = generateBuildingGeometry('C_L1', 2, 1337, 0);
  const pos1 = Array.from(g1.getAttribute('position').array);
  const pos2 = Array.from(g2.getAttribute('position').array);
  assert.deepEqual(pos1, pos2);
  assert.ok(g1.getAttribute('uv'));
  assert.ok(g1.getAttribute('uv1'));
  assert.ok(g1.getAttribute('color'));
  g1.dispose();
  g2.dispose();

  const bank = createFullBuildingGeometryBank();
  assert.equal(bank.size, 36 + 12);

  const allTypes = [...ALL_1X1_TYPE_IDS, ...ALL_MERGED_TYPE_IDS];
  for (const t of allTypes) {
    const fp = getFootprintForTypeId(t);
    const maxHalfX = fp.w * 0.5 - 0.05 + 1e-5;
    const maxHalfZ = fp.d * 0.5 - 0.05 + 1e-5;
    const variants = fp.w === 1 ? 4 : 2;
    for (let v = 0; v < variants; v++) {
      const lods = bank.get(`${t}_V${v}`)!;
      assert.equal(lods.length, 3);
      for (const geo of lods) {
        geo.computeBoundingBox();
        const bb = geo.boundingBox!;
        assert.ok(bb.min.y >= -1e-5, `${t}_V${v} min.y=${bb.min.y}`);
        assert.ok(Math.abs(bb.min.x) <= maxHalfX && Math.abs(bb.max.x) <= maxHalfX, `${t}_V${v} X bounds exceed 0.05 margin`);
        assert.ok(Math.abs(bb.min.z) <= maxHalfZ && Math.abs(bb.max.z) <= maxHalfZ, `${t}_V${v} Z bounds exceed 0.05 margin`);
      }
      // Verify LOD 2 keeps ultra-low triangle budget (<= 12 tris)
      const lod2Tris = Math.floor((lods[2].getIndex()?.count ?? 0) / 3);
      assert.ok(lod2Tris <= 12, `${t}_V${v} LOD2 has ${lod2Tris} tris`);
    }
  }
  for (const lods of bank.values()) lods.forEach((g) => g.dispose());
});

test('Spec 11 asset triangle report covers all 36 1x1, 12 merged, 9 facilities, 6 roads, 4 trees, ruins & vehicles', () => {
  const fBank = createFacilityGeometryBank();
  const report = getAssetTriangleReport({
    ...fBank.facilities,
    fireTruck: fBank.fireTruck,
    constructionRig: fBank.constructionRig,
  });
  fBank.dispose();

  const trees = createTreeVariantGeometries();
  assert.equal(trees.length, 4);
  trees.forEach((t) => t.dispose());
  const ruins = createRuinsGeometry(0);
  assert.ok((ruins.getIndex()?.count ?? 0) > 0);
  ruins.dispose();

  assert.equal(report.filter((r) => r.category === 'building_1x1').length, 36);
  assert.equal(report.filter((r) => r.category === 'building_merged').length, 12);
  assert.equal(report.filter((r) => r.category === 'facility').length, 9);
  assert.equal(report.filter((r) => r.category === 'road').length, 6);
  assert.equal(report.filter((r) => r.category === 'vehicle').length, 5);
  assert.equal(report.filter((r) => r.category === 'ruins').length, 1);
  assert.ok(report.every((r) => r.lod0Triangles > 0 && r.lod2Triangles > 0));
});

