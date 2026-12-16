import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BALANCE,
  REQUIRED_PLACE_IDS,
  getPlaceBalance,
  getScaledBuildingStats,
  validateBalance,
} from './balance';
import {
  BulldozeBuildingCommand,
  CellFlags,
  CityGrid,
  GRID_SIZE,
  PaintZoneCommand,
  PlaceBuildingCommand,
  PlaceFacilityCommand,
  PlacePowerLineCommand,
  PlaceRoadCommand,
  SimulationCore,
  TOTAL_CHUNKS,
  Terrain,
  TogglePowerCommand,
  Zone,
  coordToKey,
  createInitialCityGrid,
  getChunkIndex,
} from './core';

test('initial city grid spawns 500 buildings across 64 chunks with compact 128x128 arrays', () => {
  const grid = createInitialCityGrid(500);
  assert.equal(grid.buildingsById.size, 500);
  assert.equal(grid.chunkBuildings.length, TOTAL_CHUNKS);
  assert.equal(TOTAL_CHUNKS, 64);
  assert.equal(grid.terrains.length, GRID_SIZE * GRID_SIZE);
  assert.equal(grid.buildingIds.length, GRID_SIZE * GRID_SIZE);

  const summedFromChunks = grid.chunkBuildings.reduce((acc, list) => acc + list.length, 0);
  assert.equal(summedFromChunks, 500);

  const sim = new SimulationCore(grid);
  assert.equal(sim.powerSummary.blackoutCount, 0);
  assert.ok(sim.powerSummary.totalSupplyMW >= sim.powerSummary.totalDemandMW);
});

test('PaintZoneCommand skips roads/water/buildings and supports full Undo', () => {
  const grid = new CityGrid();
  grid.setTerrain(2, 2, 'road');
  grid.setTerrain(3, 2, 'water');
  grid.addBuilding({ x: 4, y: 2, zone: 'C', variant: 0, height: 2, tintHex: 0x38bdf8, seed: 1, hasPower: true, overlayState: 0 });

  const sim = new SimulationCore(grid);
  const startFunds = sim.funds;

  sim.enqueueCommand(new PaintZoneCommand(2, 2, 4, 3, 'R'));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  // Only (2,3), (3,3), (4,3) are valid grass empty cells (3 tiles * $2 = $6)
  assert.equal(grid.getZoneEnum(2, 2), Zone.None); // Road skipped
  assert.equal(grid.getZoneEnum(3, 2), Zone.None); // Water skipped
  assert.equal(grid.getZoneEnum(4, 2), Zone.Commercial); // Building skipped
  assert.equal(grid.getZoneEnum(2, 3), Zone.Residential);
  assert.equal(grid.getZoneEnum(3, 3), Zone.Residential);
  assert.equal(grid.getZoneEnum(4, 3), Zone.Residential);
  assert.equal(sim.funds, startFunds - 6);

  // Only (2,3) touches road (2,2) so it enters candidate list
  assert.equal(grid.candidates.R.has(coordToKey(2, 3)), true);
  assert.equal(grid.candidates.R.has(coordToKey(4, 3)), false);

  // Undo reverts painted zones & funds
  assert.equal(sim.tryUndo(), true);
  sim.flushEndOfFrame();
  assert.equal(grid.getZoneEnum(2, 3), Zone.None);
  assert.equal(grid.candidates.R.size, 0);
  assert.equal(sim.funds, startFunds);
});

test('road placement on map boundary & bulldozing road stops building upgrade', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);

  // Place road at boundary (0,0) -> (0,2) with connected WindTurbine (1,0) & WaterPump (1,2)
  sim.enqueueCommand(new PlaceRoadCommand(0, 0, 0, 2));
  sim.enqueueCommand(new PlaceFacilityCommand(1, 0, 'windTurbine'));
  sim.enqueueCommand(new PlaceFacilityCommand(1, 2, 'waterPump'));
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  assert.equal(grid.isRoad(0, 0), true);
  assert.equal((grid.flags[coordToKey(0, 0)] & CellFlags.Power) !== 0, true);
  assert.equal((grid.flags[coordToKey(0, 0)] & CellFlags.Water) !== 0, true);

  // Place building at (1,1) adjacent to road (0,1)
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 1, y: 1, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const b = grid.getBuildingAt(1, 1)!;
  assert.equal(b.hasRoadAccess, true);
  assert.equal(sim.tryUpgradeBuilding(1, 1), true);
  assert.equal(b.level, 2);

  // Bulldoze the road next to (1,1) -> building loses road access and cannot upgrade further
  sim.enqueueCommand(new BulldozeBuildingCommand(0, 1, 0, 1));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.equal(b.hasRoadAccess, false);
  assert.equal(sim.tryUpgradeBuilding(1, 1), false);
  assert.equal(b.level, 2);
});

test('lot merging checks 3x3 before 2x2, respects landValue, and never cuts buildings in half', () => {
  const grid = new CityGrid();
  // Road along x=9
  for (let y = 8; y <= 14; y++) {
    grid.setTerrain(9, y, 'road');
  }
  // High land value 3x3 zoned R at (10..12, 10..12)
  for (let y = 10; y <= 12; y++) {
    for (let x = 10; x <= 12; x++) {
      grid.zones[coordToKey(x, y)] = Zone.Residential;
      grid.landValue[coordToKey(x, y)] = 190;
    }
  }

  // Should find 3x3 merge lot first!
  const merge3x3 = grid.tryFindMergeLot(10, 10, 'R');
  assert.ok(merge3x3);
  assert.equal(merge3x3.width, 3);
  assert.equal(merge3x3.depth, 3);

  // Place a 2x2 building at (11,10) overlapping the 3x3 box's edge? No, (11..12, 10..11) is inside (10..12,10..12).
  // Place a 2x2 building at (12,10) -> (12..13, 10..11) which sticks OUTSIDE x=12!
  grid.zones[coordToKey(13, 10)] = Zone.Residential;
  grid.zones[coordToKey(13, 11)] = Zone.Residential;
  grid.addBuilding({ x: 12, y: 10, width: 2, depth: 2, zone: 'R', variant: 0, height: 3, tintHex: 0xd97757, seed: 2, hasPower: true, overlayState: 0 });

  // Anchoring at (10,10): 3x3 (10..12) would cut the 2x2 building at (12..13) in half, so 3x3 must be rejected;
  // it falls back to 2x2 at (10..11, 10..11)!
  const fallback2x2 = grid.tryFindMergeLot(10, 10, 'R');
  assert.ok(fallback2x2);
  assert.equal(fallback2x2.width, 2);
  assert.equal(fallback2x2.depth, 2);
  assert.equal(fallback2x2.x, 10);
  assert.equal(fallback2x2.y, 10);
});

test('bulldozing one cell of a 3x3 building clears all 9 cells and Undo restores all 9', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);

  sim.enqueueCommand(new PlaceBuildingCommand({ x: 20, y: 20, width: 3, depth: 3, zone: 'C' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const bId = grid.buildingIds[coordToKey(20, 20)];
  assert.ok(bId > 0);
  for (let dy = 0; dy < 3; dy++) {
    for (let dx = 0; dx < 3; dx++) {
      assert.equal(grid.buildingIds[coordToKey(20 + dx, 20 + dy)], bId);
    }
  }

  // Bulldoze only the center tile (21, 21)
  sim.enqueueCommand(new BulldozeBuildingCommand(21, 21, 21, 21));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.equal(grid.buildingsById.size, 0);
  for (let dy = 0; dy < 3; dy++) {
    for (let dx = 0; dx < 3; dx++) {
      assert.equal(grid.buildingIds[coordToKey(20 + dx, 20 + dy)], 0);
    }
  }

  // Undo restores all 9 cells
  assert.equal(sim.tryUndo(), true);
  sim.flushEndOfFrame();
  assert.equal(grid.buildingsById.size, 1);
  for (let dy = 0; dy < 3; dy++) {
    for (let dx = 0; dx < 3; dx++) {
      assert.notEqual(grid.buildingIds[coordToKey(20 + dx, 20 + dy)], 0);
    }
  }
});

test('growth tick spawns min(5, ceil(demand/20)) including 0 < demand < 20 and marks chunk dirty', () => {
  const grid = new CityGrid();
  for (let y = 10; y <= 20; y++) grid.setTerrain(10, y, 'road');
  for (let y = 10; y <= 20; y++) {
    grid.zones[coordToKey(11, y)] = Zone.Residential;
    grid.refreshCandidateCell(11, y);
  }
  const sim = new SimulationCore(grid);
  // Spec 06 §1: demand = 10 (< 20) must still spawn ceil(10/20) = 1 building
  sim.demand = { R: 10, C: 0, I: 0 };
  const spawnedLow = sim.runGrowthTick();
  sim.flushEndOfFrame();
  assert.equal(spawnedLow, 1);
  assert.equal(grid.buildingsById.size, 1);

  // demand = 60 -> ceil(60/20) = 3 buildings
  sim.demand = { R: 60, C: 0, I: 0 };

  const dirtyChunks: number[] = [];
  sim.events.onChunkDirty(({ chunkIndices }) => dirtyChunks.push(...chunkIndices));

  const spawned = sim.runGrowthTick();
  sim.flushEndOfFrame();

  assert.equal(spawned, 3);
  assert.equal(grid.buildingsById.size, 4);
  assert.ok(dirtyChunks.includes(getChunkIndex(11, 10)));
});

test('multi-tile footprint has road access when any cardinal edge touches road, not diagonal-only', () => {
  const grid = new CityGrid();
  // Diagonal-only road at (19, 19) relative to 2x2 at (20, 20)
  grid.setTerrain(19, 19, 'road');
  assert.equal(grid.hasFootprintRoadAccess(20, 20, 2, 2), false);

  // Road touching one edge tile (21, 22) of 2x2 (20..21, 20..21)
  grid.setTerrain(21, 22, 'road');
  assert.equal(grid.hasFootprintRoadAccess(20, 20, 2, 2), true);
});

test('TogglePowerCommand works cleanly on multi-tile building', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.enqueueCommand(new PlaceFacilityCommand(4, 5, 'windTurbine'));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 5, y: 5, width: 2, depth: 2, zone: 'I' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const b = grid.getBuildingAt(6, 6)!;
  assert.equal(b.hasPower, true);

  sim.enqueueCommand(new TogglePowerCommand(6, 6));
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  assert.equal(b.hasPower, false);
  assert.equal(grid.terrains[coordToKey(5, 5)], Terrain.Grass);
});

test('Spec 07: balance.json drives grid/loop/command constants and costs', () => {
  assert.equal(BALANCE.grid.size, 128);
  assert.deepEqual(BALANCE.loop.speeds, [0, 1, 3]);
  assert.equal(BALANCE.loop.fixedStepSec, 2.0);
  assert.equal(BALANCE.loop.maxStepsPerFrame, 3);
  assert.equal(BALANCE.commands.maxUndoHistory, 20);
  assert.equal(BALANCE.commands.undoExpireSec, 10);
  assert.equal(getPlaceBalance('powerline').cost, 5);
});

test('Spec 07: ICityCommand returns false with Thai message when funds are insufficient and emits CommandRejected', () => {
  const sim = new SimulationCore(new CityGrid());
  sim.funds = 10;

  const roadCmd = new PlaceRoadCommand(5, 5, 6, 5); // 2 tiles * $10 = $20
  assert.equal(roadCmd.cost(sim), 20);

  const out = { reason: '' };
  assert.equal(roadCmd.canExecute(sim, out), false);
  assert.ok(out.reason.includes('เงินไม่พอ'), `Expected Thai insufficient funds message, got: ${out.reason}`);

  let rejectedReason = '';
  sim.events.onCommandRejected((r) => {
    rejectedReason = r;
  });
  sim.enqueueCommand(roadCmd);
  sim.processCommandQueue();
  assert.ok(rejectedReason.includes('เงินไม่พอ'));
  assert.equal(sim.grid.isRoad(5, 5), false);
});

test('Spec 07: CommandStack keeps latest 20 commands, refunds fully within 10s, and expires entries after 10s', () => {
  const sim = new SimulationCore(new CityGrid());
  const startFunds = sim.funds;
  const baseMs = 1_000_000;
  const poleCost = getPlaceBalance('powerline').cost;

  // Execute 25 PlacePowerLineCommand actions ($5 each)
  for (let i = 0; i < 25; i++) {
    sim.enqueueCommand(new PlacePowerLineCommand(i, 10));
    sim.processCommandQueue(baseMs + i * 100);
  }
  assert.equal(sim.undoAvailableCount, 20);
  assert.equal(sim.funds, startFunds - 25 * poleCost);

  // Undo latest 1 within 10s -> full refund of $5
  assert.equal(sim.tryUndo(baseMs + 5_000), true);
  assert.equal(sim.funds, startFunds - 24 * poleCost);
  assert.equal(sim.undoAvailableCount, 19);

  // Advance past 10s expiration window -> remaining entries are pruned and tryUndo returns false
  assert.equal(sim.tryUndo(baseMs + 15_000), false);
  assert.equal(sim.undoAvailableCount, 0);
});

test('Spec 07: EventBus emits NetworkDirty, BuildingChanged, and shallow-copied StatsUpdated', () => {
  const sim = new SimulationCore(new CityGrid());
  const networks: string[] = [];
  const buildingEvents: Array<{ id: number; action: string }> = [];
  let copiedStatsPop = -1;

  sim.events.onNetworkDirty((e) => networks.push(e.network));
  sim.events.onBuildingChanged((e) => buildingEvents.push(e));
  sim.events.onStatsUpdated((statsCopy) => {
    copiedStatsPop = statsCopy.totalPopulation;
    statsCopy.totalPopulation = 999999; // Mutating copy must NOT affect sim.stats
  });

  sim.enqueueCommand(new PlaceRoadCommand(10, 10, 12, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 10, y: 11, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.ok(networks.includes('road'));
  assert.ok(networks.includes('power'));
  assert.ok(networks.includes('water'));
  assert.ok(buildingEvents.some((e) => e.action === 'added'));
  assert.equal(copiedStatsPop, sim.stats.totalPopulation);
  assert.notEqual(sim.stats.totalPopulation, 999999);

  sim.enqueueCommand(new BulldozeBuildingCommand(10, 11, 10, 11));
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  assert.ok(buildingEvents.some((e) => e.action === 'removed'));
});

test('Spec 07: stepFrame fixed-step loop respects speeds 0/1/3 and drops excess accumulator > 3 steps', () => {
  const sim = new SimulationCore(new CityGrid());
  sim.autoGrowthEnabled = false;
  sim.fireCheckIntervalSec = 99999;

  // Speed 0 (paused): no steps advance
  sim.setSimSpeed(0);
  assert.equal(sim.stepFrame(5.0), 0);
  assert.equal(sim.getSimTimeSec(), 0);

  // Speed 1: accumulates until >= 2.0s
  sim.setSimSpeed(1);
  assert.equal(sim.stepFrame(1.0), 0);
  assert.equal(sim.getSimTimeSec(), 0);
  assert.equal(sim.stepFrame(1.0), 1);
  assert.equal(sim.getSimTimeSec(), 2.0);

  // Speed 3: 2.0s delta * 3 = 6.0s -> 3 fixed steps of 2.0s
  sim.setSimSpeed(3);
  assert.equal(sim.stepFrame(2.0), 3);
  assert.equal(sim.getSimTimeSec(), 8.0);

  // Huge delta spike (e.g. app resume after 12s pause) at speed 1 -> max 3 steps (6s) and discard remainder
  sim.setSimSpeed(1);
  assert.equal(sim.stepFrame(12.0), 3);
  assert.equal(sim.getSimTimeSec(), 14.0);
  assert.equal(sim.getSimAccumulatorSec(), 0);
  assert.equal(sim.stepFrame(0.5), 0);
  assert.equal(sim.getSimTimeSec(), 14.0);
});

test('Spec 07: single seedable RNG produces identical simulation growth for identical seed and commands', () => {
  const runScenario = (seed: number) => {
    const grid = new CityGrid();
    for (let y = 10; y <= 30; y++) {
      grid.setTerrain(10, y, 'road');
      grid.zones[coordToKey(11, y)] = Zone.Residential;
      grid.refreshCandidateCell(11, y);
    }
    const sim = new SimulationCore(grid);
    sim.rngSeed = seed;
    sim.demand = { R: 80, C: 0, I: 0 };
    for (let i = 0; i < 4; i++) {
      sim.runGrowthTick();
    }
    return sim.grid.buildingList.map((b) => `${b.x},${b.y},${b.seed},${b.tintHex}`);
  };

  const runA = runScenario(1337);
  const runB = runScenario(1337);
  const runC = runScenario(4242);

  assert.deepEqual(runA, runB);
  assert.notDeepEqual(runA, runC);
});

test('Spec 08: balance.json has exact start/time/12 places/9 buildings and validateBalance reports missing id or negative field', () => {
  assert.equal(BALANCE.start.money, 50000);
  assert.equal(BALANCE.start.tax, 9);
  assert.equal(BALANCE.start.happiness, 0.6);
  assert.equal(BALANCE.time.tickSec, 2);
  assert.equal(BALANCE.time.monthSec, 60);
  assert.equal(BALANCE.time.evalCycleSec, 30);

  for (const id of REQUIRED_PLACE_IDS) {
    assert.ok(getPlaceBalance(id), `Expected place id ${id}`);
  }
  assert.equal(getPlaceBalance('coal').w, 3);
  assert.equal(getPlaceBalance('coal').h, 3);
  assert.equal(getPlaceBalance('coal').cost, 5000);
  assert.equal(getPlaceBalance('coal').upkeep, 400);
  assert.equal(getPlaceBalance('pump').w, 2);
  assert.equal(getPlaceBalance('pump').waterCap, 500);
  assert.equal(getPlaceBalance('park').cost, 100);
  assert.equal(getPlaceBalance('park').upkeep, 3);

  // Merged lot scaling: floor(val_1x1 * tileCount * 1.2)
  const r2Merged = getScaledBuildingStats('R', 2, 2, 2);
  assert.equal(r2Merged.residents, Math.floor(14 * 4 * 1.2)); // 67
  assert.equal(r2Merged.water, Math.floor(3 * 4 * 1.2)); // 14
  assert.equal(r2Merged.value, Math.floor(280 * 4 * 1.2)); // 1344
  assert.equal(r2Merged.power, 1.2); // 0.25 * 4 * 1.2

  const i3Merged = getScaledBuildingStats('I', 3, 3, 3);
  assert.equal(i3Merged.jobs, Math.floor(36 * 9 * 1.2)); // 388
  assert.equal(i3Merged.goodsProduced, Math.floor(55 * 9 * 1.2)); // 594
  assert.equal(i3Merged.value, Math.floor(950 * 9 * 1.2)); // 10260

  // Missing place id -> throws with field name
  const cloneMissing = structuredClone(BALANCE);
  cloneMissing.places = cloneMissing.places.filter((p) => p.id !== 'park');
  assert.throws(() => validateBalance(cloneMissing), /places\[park\]/);

  // Negative value -> throws with exact field name
  const cloneNegative = structuredClone(BALANCE);
  cloneNegative.places.find((p) => p.id === 'wind')!.cost = -50;
  assert.throws(() => validateBalance(cloneNegative), /places\[wind\]\.cost/);

  const cloneNegativeB = structuredClone(BALANCE);
  cloneNegativeB.buildings.find((b) => b.zone === 'C' && b.level === 2)!.goodsUsed = -3;
  assert.throws(() => validateBalance(cloneNegativeB), /buildings\[C2\]\.goodsUsed/);
});

test('Spec 08: 60s game-month budget cycle charges road (1), powerline (0.2), and facility upkeeps', () => {
  const sim = new SimulationCore(new CityGrid());
  sim.autoGrowthEnabled = false;
  sim.fireCheckIntervalSec = 99999;

  // 10 road tiles ($10/mo), 5 powerlines ($1/mo), 1 park ($3/mo) => total upkeep $14/mo
  sim.enqueueCommand(new PlaceRoadCommand(10, 10, 19, 10));
  for (let i = 0; i < 5; i++) {
    sim.enqueueCommand(new PlacePowerLineCommand(10 + i, 11));
  }
  sim.enqueueCommand(new PlaceFacilityCommand(15, 11, 'park'));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const fundsAfterBuild = sim.funds;
  assert.equal(sim.stats.upkeepCost, 14);

  // Advance 58s (< 60s monthSec): funds should NOT change yet
  sim.tick(58);
  assert.equal(sim.funds, fundsAfterBuild);

  // Advance +2s (reaches 60s game month): deducts $14 net upkeep
  sim.tick(2);
  assert.equal(sim.funds, fundsAfterBuild - 14);
});


