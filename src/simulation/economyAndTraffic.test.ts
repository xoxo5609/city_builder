import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BuildingState,
  CityGrid,
  PlaceBuildingCommand,
  PlaceFacilityCommand,
  PlaceRoadCommand,
  SimulationCore,
  coordToKey,
} from './core';
import {
  computeTaxPenalty,
  rebuildCityStatsFromGrid,
} from './economyAndTraffic';

test('empty city has R demand > 0 thanks to baseline attraction', () => {
  const sim = new SimulationCore(new CityGrid());
  assert.equal(sim.stats.totalPopulation, 0);
  assert.equal(sim.stats.totalJobs, 0);
  assert.ok(sim.demand.R > 0, `Expected empty city R demand > 0, got ${sim.demand.R}`);
});

test('tax rate 20% causes R/C/I demand to drop sharply', () => {
  const sim = new SimulationCore(); // 500-building city
  const baselineR = sim.demand.R;
  const baselineC = sim.demand.C;
  const baselineI = sim.demand.I;

  assert.equal(computeTaxPenalty(9), 0);
  assert.equal(computeTaxPenalty(20), 15 + (20 - 12) * 30);

  sim.setTaxRate('R', 20);
  sim.setTaxRate('C', 20);
  sim.setTaxRate('I', 20);

  // Advance several economy ticks so demand lerp converges
  sim.autoGrowthEnabled = false;
  for (let i = 0; i < 15; i++) {
    sim.tick(2);
  }

  assert.ok(sim.demand.R < baselineR - 40, `Expected R demand drop: ${baselineR} -> ${sim.demand.R}`);
  assert.ok(sim.demand.C < baselineC - 40, `Expected C demand drop: ${baselineC} -> ${sim.demand.C}`);
  assert.ok(sim.demand.I < baselineI - 40, `Expected I demand drop: ${baselineI} -> ${sim.demand.I}`);
  assert.ok(sim.demand.R < -30);
});

test('1-hour accelerated simulation (3600s) remains finite with no NaN or wild oscillation', () => {
  const sim = new SimulationCore();
  sim.fireCheckIntervalSec = 60;

  let prevR = sim.demand.R;
  let maxSingleStepJump = 0;

  // Simulate 1800 steps x 2s = 3600s (1 hour)
  for (let step = 0; step < 1800; step++) {
    sim.tick(2);
    sim.flushEndOfFrame();

    assert.equal(Number.isFinite(sim.demand.R), true);
    assert.equal(Number.isFinite(sim.demand.C), true);
    assert.equal(Number.isFinite(sim.demand.I), true);
    assert.equal(Number.isFinite(sim.stats.happiness), true);
    assert.equal(Number.isFinite(sim.funds), true);
    assert.equal(Number.isFinite(sim.stats.totalPopulation), true);

    assert.ok(sim.demand.R >= -100 && sim.demand.R <= 100);
    assert.ok(sim.demand.C >= -100 && sim.demand.C <= 100);
    assert.ok(sim.demand.I >= -100 && sim.demand.I <= 100);
    assert.ok(sim.stats.happiness >= 0 && sim.stats.happiness <= 1);

    if (step > 30) {
      const jump = Math.abs(sim.demand.R - prevR);
      if (jump > maxSingleStepJump) maxSingleStepJump = jump;
    }
    prevR = sim.demand.R;
  }

  assert.ok(maxSingleStepJump < 25, `Expected smooth demand without wild oscillation, max jump=${maxSingleStepJump}`);
});

test('incremental stats match full grid rebuild after building/road changes', () => {
  const sim = new SimulationCore();
  const rebuiltInitial = rebuildCityStatsFromGrid(sim.grid, sim.techLevel);
  assert.equal(sim.stats.totalPopulation, rebuiltInitial.totalPopulation);
  assert.equal(sim.stats.totalJobs, rebuiltInitial.totalJobs);
  assert.equal(sim.stats.roadTileCount, rebuiltInitial.roadTileCount);

  sim.enqueueCommand(new PlaceRoadCommand(10, 88, 12, 88));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 11, y: 87, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  const rebuiltAfter = rebuildCityStatsFromGrid(sim.grid, sim.techLevel);
  assert.equal(sim.stats.totalPopulation, rebuiltAfter.totalPopulation);
  assert.equal(sim.stats.totalJobs, rebuiltAfter.totalJobs);
  assert.equal(sim.stats.roadTileCount, rebuiltAfter.roadTileCount);
});

test('180-second abandonment grace, pop >= 100 demand rule, 60-second recovery, and 10-second construction upgrade', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.autoGrowthEnabled = false;
  sim.fireCheckIntervalSec = 99999;

  // Road + Power + Water + Hospital + School + Park + Police so landValue >= 90 and services cover (21,21)
  sim.enqueueCommand(new PlaceRoadCommand(15, 20, 40, 20));
  sim.enqueueCommand(new PlaceFacilityCommand(15, 21, 'windTurbine'));    // 1x1 at 15
  sim.enqueueCommand(new PlaceFacilityCommand(16, 21, 'waterPump'));      // 2x2 at 16..17
  sim.enqueueCommand(new PlaceFacilityCommand(18, 21, 'policeStation'));  // 2x2 at 18..19
  sim.enqueueCommand(new PlaceFacilityCommand(20, 21, 'park'));           // 1x1 at 20
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 21, y: 21, zone: 'R' })); // 1x1 at 21
  sim.enqueueCommand(new PlaceFacilityCommand(22, 21, 'hospital'));       // 3x3 at 22..24
  sim.enqueueCommand(new PlaceFacilityCommand(25, 21, 'school'));         // 3x3 at 25..27
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 28, y: 21, width: 2, depth: 1, zone: 'C' })); // 2x1 at 28..29
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 30, y: 21, width: 2, depth: 1, zone: 'I' })); // 2x1 at 30..31
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  const b = grid.getBuildingAt(21, 21)!;
  assert.equal(b.level, 1);
  assert.equal(b.hasPower, true);
  assert.equal(b.hasWater, true);
  assert.ok(grid.landValue[coordToKey(21, 21)] >= 90);

  // Trigger round-robin ticks until building enters Constructing state
  for (let i = 0; i < 20 && b.state === BuildingState.Active; i++) {
    sim.tick(2);
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Constructing);

  // Advance 10s construction duration -> upgrades to Level 2 Active (14 residents)
  for (let i = 0; i < 6; i++) {
    sim.tick(2);
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Active);
  assert.equal(b.level, 2);

  // With pop = 14 (< 100), extreme tax causing R demand < -30 must NOT abandon early-game homes (Spec 06 §3)
  sim.setTaxRate('R', 20);
  for (let i = 0; i < 100; i++) {
    sim.tick(2); // 200s elapsed
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Active);

  // Add a 3x3 R3 building (324 residents -> total >= 100) so demand < -30 triggers 180s grace timer
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 33, y: 21, width: 3, depth: 3, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);
  assert.ok(sim.stats.totalPopulation >= 100);

  // Advance 120s (< 180s): must NOT abandon yet
  for (let i = 0; i < 60; i++) {
    sim.tick(2);
    sim.flushEndOfFrame();
  }
  assert.notEqual(b.state, BuildingState.Abandoned);
  assert.ok((b.badTimer ?? 0) > 0);

  // Advance another 90s (total > 180s continuous bad conditions): must become Abandoned
  for (let i = 0; i < 45; i++) {
    sim.tick(2);
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Abandoned);

  // Restore good tax -> demand improves, but recovery takes 60s continuous good conditions
  sim.setTaxRate('R', 9);
  for (let i = 0; i < 15; i++) {
    sim.tick(2); // 30s
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Abandoned);

  // Advance past 60s continuous good conditions -> recovers to Active
  for (let i = 0; i < 35; i++) {
    sim.tick(2); // +70s
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Active);
});

test('multi-source traffic BFS computes road load and respects 5s throttle', () => {
  const sim = new SimulationCore(new CityGrid());
  sim.autoGrowthEnabled = false;

  sim.enqueueCommand(new PlaceRoadCommand(10, 10, 20, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 10, y: 11, zone: 'R' }));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 20, y: 11, zone: 'C' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(); // initial traffic cooldown = 0 -> runs immediately

  assert.ok(sim.grid.traffic[coordToKey(15, 10)] > 0, 'Mid-corridor road should carry commuter traffic');
  assert.ok(sim.trafficCooldownSec > 0);
});

test('Spec 09: empty city + painted R zone adjacent to road spawns a house within 2 ticks', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.fireCheckIntervalSec = 99999;

  for (let x = 20; x <= 26; x++) {
    grid.setTerrain(x, 20, 'road');
    grid.zones[coordToKey(x, 21)] = 1; // Residential
    grid.refreshCandidateCell(x, 21);
  }

  sim.tick(2);
  sim.tick(2);
  assert.ok(grid.buildingsById.size >= 1, `Expected at least 1 house spawned within 2 ticks, got ${grid.buildingsById.size}`);
});

test('Spec 09: adding 1 factory increases R demand', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.autoGrowthEnabled = false;
  sim.enqueueCommand(new PlaceRoadCommand(10, 10, 16, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 10, y: 11, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);
  for (let i = 0; i < 10; i++) sim.tick(2);
  const rDemandBefore = sim.demand.R;

  sim.enqueueCommand(new PlaceBuildingCommand({ x: 14, y: 11, zone: 'I' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);
  sim.tick(2);
  assert.ok(sim.demand.R > rDemandBefore, `Expected R demand to rise after adding factory (${rDemandBefore} -> ${sim.demand.R})`);
});

test('Spec 09: 60-month simulation with identical seed produces identical results', () => {
  const run60Months = (seed: number) => {
    const grid = new CityGrid();
    const sim = new SimulationCore(grid);
    sim.rngSeed = seed;
    sim.enqueueCommand(new PlaceRoadCommand(10, 20, 40, 20));
    sim.enqueueCommand(new PlaceFacilityCommand(10, 21, 'windTurbine'));
    sim.enqueueCommand(new PlaceFacilityCommand(11, 21, 'waterPump'));
    sim.processCommandQueue();
    for (let x = 14; x <= 26; x++) {
      grid.zones[coordToKey(x, 21)] = 1;
      grid.refreshCandidateCell(x, 21);
    }
    for (let x = 28; x <= 34; x++) {
      grid.zones[coordToKey(x, 21)] = 2;
      grid.refreshCandidateCell(x, 21);
    }
    for (let x = 35; x <= 40; x++) {
      grid.zones[coordToKey(x, 21)] = 3;
      grid.refreshCandidateCell(x, 21);
    }

    // 60 months * 60s = 3600s = 1800 ticks of 2s
    for (let t = 0; t < 1800; t++) {
      sim.tick(2);
    }
    return {
      funds: sim.funds,
      pop: sim.stats.totalPopulation,
      jobs: sim.stats.totalJobs,
      buildings: sim.grid.buildingList.length,
      happiness: sim.stats.happiness,
      seedAfter: sim.rngSeed,
    };
  };

  const a = run60Months(77777);
  const b = run60Months(77777);
  assert.deepEqual(a, b);
});

test('Spec 09: 50-house sample city with shops and factories has revenue > expense', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.autoGrowthEnabled = false;
  sim.fireCheckIntervalSec = 99999;

  // Compact road avenues along y=20 and y=26 (x=10..42 => 66 road tiles = $66/mo)
  sim.enqueueCommand(new PlaceRoadCommand(10, 20, 42, 20));
  sim.enqueueCommand(new PlaceRoadCommand(10, 26, 42, 26));
  sim.enqueueCommand(new PlaceRoadCommand(10, 20, 10, 26));
  sim.enqueueCommand(new PlaceFacilityCommand(11, 18, 'windTurbine')); // 20 MW, $60/mo
  sim.enqueueCommand(new PlaceFacilityCommand(12, 18, 'waterPump'));   // 500 kL, $50/mo
  sim.enqueueCommand(new PlaceFacilityCommand(14, 18, 'fireStation')); // $100/mo

  // 50 Houses (R1: value 100 -> $9/mo each => $450/mo)
  let housesPlaced = 0;
  for (let x = 11; x <= 40 && housesPlaced < 50; x++) {
    sim.enqueueCommand(new PlaceBuildingCommand({ x, y: 21, zone: 'R' }));
    housesPlaced++;
  }
  for (let x = 11; x <= 40 && housesPlaced < 50; x++) {
    sim.enqueueCommand(new PlaceBuildingCommand({ x, y: 25, zone: 'R' }));
    housesPlaced++;
  }

  // 12 Shops (C1: value 140) and 10 Factories (I1: value 160)
  for (let i = 0; i < 12; i++) {
    sim.enqueueCommand(new PlaceBuildingCommand({ x: 11 + i, y: 27, zone: 'C' }));
  }
  for (let i = 0; i < 10; i++) {
    sim.enqueueCommand(new PlaceBuildingCommand({ x: 25 + i, y: 27, zone: 'I' }));
  }

  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  assert.ok(
    sim.stats.taxIncome > sim.stats.upkeepCost,
    `Expected taxIncome (${sim.stats.taxIncome}) > upkeepCost (${sim.stats.upkeepCost})`,
  );
  assert.ok(sim.stats.netIncome > 0);
});

test('Spec 09: loan allows max 1 active, deducts $900/mo x 12, negative funds blocks building, >3 neg months drops service strength to 50%', () => {
  const sim = new SimulationCore(new CityGrid());
  sim.autoGrowthEnabled = false;
  sim.fireCheckIntervalSec = 99999;

  // Take 1 loan: +$10,000, 12 months remaining; second loan rejected
  const fundsBefore = sim.funds;
  assert.equal(sim.takeLoan(), true);
  assert.equal(sim.funds, fundsBefore + 10000);
  assert.equal(sim.loanRemainingMonths, 12);
  assert.equal(sim.takeLoan(), false);

  // Negative funds blocks new construction and >3 months drops service strength to 50%
  sim.funds = 5000;
  sim.enqueueCommand(new PlaceRoadCommand(10, 10, 12, 10));
  sim.enqueueCommand(new PlaceFacilityCommand(10, 11, 'policeStation')); // costs $1200
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  const fullCov = sim.grid.policeCoverage[coordToKey(12, 11)];
  assert.ok(fullCov > 80);

  // Force funds negative
  sim.funds = -200;
  const blockedRoad = new PlaceRoadCommand(20, 20, 21, 20);
  assert.equal(blockedRoad.canExecute(sim), false);

  // Advance 4 months (4 * 60s) with negative funds -> loan deducts $900/mo and service penalty triggers (50%)
  for (let m = 0; m < 4; m++) {
    for (let t = 0; t < 30; t++) sim.tick(2);
  }
  sim.flushEndOfFrame();
  assert.equal(sim.loanRemainingMonths, 8);
  assert.ok(sim.negativeFundsMonths > 3);
  assert.equal(sim.isServicePenaltyActive(), true);
  assert.equal(sim.getEffectiveServiceBudgetPct(), 50);
  assert.ok(sim.grid.policeCoverage[coordToKey(12, 11)] < fullCov * 0.65);
});

test('Spec 10: single road with R houses on left and I factory on right accumulates flow toward factory', () => {
  const sim = new SimulationCore(new CityGrid());
  sim.autoGrowthEnabled = false;
  sim.fireCheckIntervalSec = 99999;

  // Single road from x=10 to x=25 at y=20
  sim.enqueueCommand(new PlaceRoadCommand(10, 20, 25, 20));
  // 4 R houses on the left (x=10, 12, 14, 16)
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 10, y: 21, zone: 'R' }));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 12, y: 21, zone: 'R' }));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 14, y: 21, zone: 'R' }));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 16, y: 21, zone: 'R' }));
  // 1 I factory on the right (x=25)
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 25, y: 21, zone: 'I' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  const tLeft = sim.grid.traffic[coordToKey(10, 20)];
  const tMid = sim.grid.traffic[coordToKey(14, 20)];
  const tApproach = sim.grid.traffic[coordToKey(20, 20)];
  const tAtFactory = sim.grid.traffic[coordToKey(25, 20)];
  assert.ok(tMid > tLeft, `Expected traffic to accumulate (${tLeft} -> ${tMid})`);
  assert.ok(tApproach >= tMid, `Expected traffic near factory >= mid (${tMid} -> ${tApproach})`);
  assert.ok(tAtFactory >= tApproach, `Expected traffic at factory >= approach (${tApproach} -> ${tAtFactory})`);
});

test('Spec 12: getBuildingUpgradeBlockers explains missing utilities, landValue, pollution, and level 3 cap', async () => {
  const { getBuildingUpgradeBlockers } = await import('./economyAndTraffic');
  const grid = new CityGrid();
  grid.setTerrain(20, 20, 'road');
  const b = grid.addBuilding({
    x: 20,
    y: 21,
    zone: 'R',
    variant: 0,
    height: 1.5,
    tintHex: 0xffffff,
    seed: 1,
    hasPower: false,
    hasWater: false,
    overlayState: 0,
  });
  grid.landValue[coordToKey(20, 21)] = 50;
  grid.pollution[coordToKey(20, 21)] = 120;

  const blockers = getBuildingUpgradeBlockers(grid, b, { R: 20, C: 10, I: 10 });
  assert.ok(blockers.includes('ขาดไฟฟ้า'));
  assert.ok(blockers.includes('ขาดน้ำประปา'));
  assert.ok(blockers.some((s) => s.includes('มูลค่าที่ดินต่ำ')));
  assert.ok(blockers.some((s) => s.includes('มลพิษสูง')));

  b.level = 3;
  b.hasPower = true;
  b.hasWater = true;
  const maxBlockers = getBuildingUpgradeBlockers(grid, b, { R: 20, C: 10, I: 10 });
  assert.deepEqual(maxBlockers, ['สูงสุดแล้ว (ระดับ 3)']);
});



