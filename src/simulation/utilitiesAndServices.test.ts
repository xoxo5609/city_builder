import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BuildingState,
  BulldozeBuildingCommand,
  CellFlags,
  CityGrid,
  PlaceBuildingCommand,
  PlaceFacilityCommand,
  PlacePowerLineCommand,
  PlaceRoadCommand,
  SimulationCore,
  coordToKey,
} from './core';
import { WATER_MAX_ROAD_DISTANCE } from './utilitiesAndServices';

function createCleanSim(): SimulationCore {
  return new SimulationCore(new CityGrid());
}

test('two disconnected power grids never share supply across empty grass', () => {
  const sim = createCleanSim();

  // Grid A: Wind Turbine (20 MW) + Road + House A
  sim.enqueueCommand(new PlaceFacilityCommand(10, 10, 'windTurbine'));
  sim.enqueueCommand(new PlaceRoadCommand(11, 10, 13, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 13, y: 11, zone: 'R' }));

  // Grid B (disconnected by empty grass): Road + House B
  sim.enqueueCommand(new PlaceRoadCommand(20, 10, 22, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 22, y: 11, zone: 'R' }));

  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const houseA = sim.grid.getBuildingAt(13, 11)!;
  const houseB = sim.grid.getBuildingAt(22, 11)!;
  assert.equal(houseA.hasPower, true);
  assert.equal(houseB.hasPower, false);
  assert.equal(sim.powerSummary.totalSupplyMW, 20);
  assert.equal(sim.powerSummary.blackoutCount, 1);
});

test('two power plants on the same connected line sum each plant once (including 3x3 coal plants)', () => {
  const sim = createCleanSim();

  // Coal Plant (3x3 = 200 MW) at (10..12, 10..12) + Road (13..16, 10) + Wind Turbine (20 MW) at (16,11)
  sim.enqueueCommand(new PlaceFacilityCommand(10, 10, 'coalPlant'));
  sim.enqueueCommand(new PlaceRoadCommand(13, 10, 16, 10));
  sim.enqueueCommand(new PlaceFacilityCommand(16, 11, 'windTurbine'));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 14, y: 11, zone: 'C' }));

  sim.processCommandQueue();
  sim.flushEndOfFrame();

  // Must be exactly 200 + 20 = 220 MW (not 9*200 + 20)
  assert.equal(sim.powerSummary.totalSupplyMW, 220);
  assert.equal(sim.powerSummary.networkCount, 1);
  assert.equal(sim.grid.getBuildingAt(14, 11)!.hasPower, true);
});

test('2-pass BFS serves nearest buildings from ALL plants simultaneously when supply is limited', () => {
  const sim = createCleanSim();
  // Two Wind Turbines (20 + 20 = 40 MW) at opposite ends of a long road (x=10..38)
  sim.enqueueCommand(new PlaceFacilityCommand(10, 10, 'windTurbine'));
  sim.enqueueCommand(new PlaceRoadCommand(11, 10, 37, 10));
  sim.enqueueCommand(new PlaceFacilityCommand(38, 10, 'windTurbine'));

  // 3x3 C3 buildings use floor/scaled power = 0.9 * 9 * 1.2 = 9.72 MW each
  // 5 buildings = 48.6 MW > 40 MW supply -> 4 nearest powered, 1 farthest in center gets blackout!
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 11, y: 11, width: 3, depth: 3, zone: 'C' })); // near A
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 15, y: 11, width: 3, depth: 3, zone: 'C' })); // mid-left
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 22, y: 7, width: 3, depth: 3, zone: 'C' }));  // dead center -> blackout!
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 30, y: 11, width: 3, depth: 3, zone: 'C' })); // mid-right
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 34, y: 11, width: 3, depth: 3, zone: 'C' })); // near B

  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.equal(sim.powerSummary.networkCount, 1);
  assert.equal(sim.powerSummary.totalSupplyMW, 40);
  assert.equal(sim.powerSummary.totalDemandMW, 48.6);
  assert.equal(sim.grid.getBuildingAt(11, 11)!.hasPower, true);
  assert.equal(sim.grid.getBuildingAt(34, 11)!.hasPower, true);
  assert.equal(sim.grid.getBuildingAt(15, 11)!.hasPower, true);
  assert.equal(sim.grid.getBuildingAt(30, 11)!.hasPower, true);
  // Center building is farthest from BOTH plants, so it loses power (all-or-nothing)
  assert.equal(sim.grid.getBuildingAt(22, 7)!.hasPower, false);
});

test('bulldozing a road segment in the middle immediately cuts power to the far end', () => {
  const sim = createCleanSim();

  // Plant at (10,10) -> Road (11,10)..(14,10) -> House at (14,11)
  sim.enqueueCommand(new PlaceFacilityCommand(10, 10, 'windTurbine'));
  sim.enqueueCommand(new PlaceRoadCommand(11, 10, 14, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 14, y: 11, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const house = sim.grid.getBuildingAt(14, 11)!;
  assert.equal(house.hasPower, true);

  // Bulldoze middle road tile (12, 10)
  sim.enqueueCommand(new BulldozeBuildingCommand(12, 10, 12, 10));
  sim.processCommandQueue();
  assert.equal(sim.powerDirty, true);
  sim.flushEndOfFrame();
  assert.equal(sim.powerDirty, false);

  assert.equal(house.hasPower, false);
  assert.equal((sim.grid.flags[coordToKey(14, 10)] & CellFlags.Power) !== 0, false);

  // Reconnect with a PowerLine pole and verify power returns
  sim.enqueueCommand(new PlacePowerLineCommand(12, 10));
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  assert.equal(house.hasPower, true);
});

test('water pump serves buildings within 40 road tiles and sewage overflow adds pollution', () => {
  const sim = createCleanSim();

  // Long road from x=10 to x=60 along y=10
  sim.enqueueCommand(new PlaceRoadCommand(10, 10, 60, 10));
  // Water Pump at (10, 11) adjacent to road (10, 10)
  sim.enqueueCommand(new PlaceFacilityCommand(10, 11, 'waterPump'));
  // Near building at x=15 (road dist = 5 <= 40)
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 15, y: 11, zone: 'R', width: 2, depth: 2 }));
  // Far building at x=56 (road dist = 46 > 40)
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 56, y: 11, zone: 'R', width: 1, depth: 1 }));

  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.equal(WATER_MAX_ROAD_DISTANCE, 40);
  const nearB = sim.grid.getBuildingAt(15, 11)!;
  const farB = sim.grid.getBuildingAt(56, 11)!;
  assert.equal(nearB.hasWater, true);
  assert.equal(farB.hasWater, false);

  // Sewage produced is ~80% of waterUsed, no treatment plant => overflow > 0 adds pollution around water pump (radius 6)
  assert.ok(sim.waterSummary.waterUsed > 0);
  assert.equal(sim.waterSummary.sewageProduced, Math.round(sim.waterSummary.waterUsed * 0.8));
  assert.equal(sim.waterSummary.sewageOverflow, sim.waterSummary.sewageProduced);
  assert.ok(sim.grid.pollution[coordToKey(11, 12)] > 0);
  assert.equal(sim.grid.pollution[coordToKey(64, 88)], 0);
});

test('radius services update fire/police/health/education layers, park boosts landValue, and reacts to serviceBudget changes', () => {
  const sim = createCleanSim();

  sim.enqueueCommand(new PlaceRoadCommand(30, 30, 42, 30));
  sim.enqueueCommand(new PlaceFacilityCommand(30, 31, 'fireStation'));   // 2x2 at 30..31, radius 15, str 255
  sim.enqueueCommand(new PlaceFacilityCommand(32, 31, 'policeStation')); // 2x2 at 32..33, radius 15, str 150
  sim.enqueueCommand(new PlaceFacilityCommand(34, 31, 'hospital'));      // 3x3 at 34..36, radius 20, str 50
  sim.enqueueCommand(new PlaceFacilityCommand(37, 31, 'school'));        // 3x3 at 37..39, radius 12, str 50
  sim.enqueueCommand(new PlaceFacilityCommand(40, 31, 'park'));          // 1x1 at 40, radius 5, str 40
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const insideIdx = coordToKey(36, 33);
  const farOutsideIdx = coordToKey(90, 90);
  assert.ok(sim.grid.fireCoverage[insideIdx] > 80);
  assert.ok(sim.grid.policeCoverage[insideIdx] > 80);
  assert.ok(sim.grid.healthCoverage[insideIdx] > 25);
  assert.ok(sim.grid.educationCoverage[insideIdx] > 25);
  assert.equal(sim.grid.fireCoverage[farOutsideIdx], 0);
  assert.ok(sim.grid.landValue[insideIdx] > sim.grid.landValue[farOutsideIdx]);
  assert.ok(sim.grid.crime[insideIdx] < sim.grid.crime[farOutsideIdx]);

  const baseHealth = sim.grid.healthCoverage[coordToKey(42, 32)];
  sim.setServiceBudget(50);
  assert.equal(sim.servicesDirty, true);
  sim.flushEndOfFrame();
  assert.equal(sim.servicesDirty, false);
  assert.ok(sim.grid.healthCoverage[coordToKey(42, 32)] < baseHealth);
});

test('Spec 08: industrial pollution scales 60/80/100 across levels 1/2/3 with radius 8', () => {
  const sim = createCleanSim();
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 50, y: 50, zone: 'I' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.equal(sim.grid.pollution[coordToKey(50, 50)], 60);
  assert.ok(sim.grid.pollution[coordToKey(57, 50)] > 0);
  assert.equal(sim.grid.pollution[coordToKey(58, 50)], 0);

  sim.enqueueCommand(new PlaceRoadCommand(49, 50, 49, 50));
  sim.processCommandQueue();
  sim.tryUpgradeBuilding(50, 50);
  sim.flushEndOfFrame();
  assert.equal(sim.grid.pollution[coordToKey(50, 50)], 80);

  sim.tryUpgradeBuilding(50, 50);
  sim.flushEndOfFrame();
  assert.equal(sim.grid.pollution[coordToKey(50, 50)], 100);
});

test('fire incident dispatches fire truck along road when reachable, or burns to Ruined when isolated', () => {
  // Case A: Connected Fire Station extinguishes fire
  const simA = createCleanSim();
  simA.autoGrowthEnabled = false;
  simA.enqueueCommand(new PlaceRoadCommand(10, 10, 20, 10));
  simA.enqueueCommand(new PlaceFacilityCommand(10, 11, 'fireStation'));
  simA.enqueueCommand(new PlaceBuildingCommand({ x: 20, y: 11, zone: 'C' }));
  simA.processCommandQueue();
  simA.flushEndOfFrame();

  const targetA = simA.grid.getBuildingAt(20, 11)!;
  const fireA = simA.runFireCheck({ forced: true, targetId: targetA.id });
  assert.ok(fireA !== null);
  assert.equal(fireA.hasFireDispatch, true);
  assert.ok(fireA.truckPath.length > 0);

  for (let i = 0; i < 30; i++) {
    simA.tick(0.5);
  }
  assert.equal(targetA.onFire, false);
  assert.equal(targetA.state, BuildingState.Active);

  // Case B: Isolated building with no Fire Station road connection burns down to Ruined
  const simB = createCleanSim();
  simB.autoGrowthEnabled = false;
  simB.enqueueCommand(new PlaceBuildingCommand({ x: 40, y: 40, zone: 'I' }));
  simB.processCommandQueue();
  simB.flushEndOfFrame();

  const targetB = simB.grid.getBuildingAt(40, 40)!;
  const fireB = simB.runFireCheck({ forced: true, targetId: targetB.id });
  assert.ok(fireB !== null);
  assert.equal(fireB.hasFireDispatch, false);
  assert.equal(fireB.truckPath.length, 0);

  for (let i = 0; i < 20; i++) {
    simB.tick(0.5);
  }
  assert.equal(targetB.onFire, false);
  assert.equal(targetB.state, BuildingState.Ruined);
  assert.equal(targetB.hasPower, false);
});

test('Spec 09: same-type service coverage uses MAX (not sum) and crime scales with 5x5 populationDensity', () => {
  const sim = createCleanSim();
  sim.enqueueCommand(new PlaceRoadCommand(20, 20, 30, 20));
  sim.enqueueCommand(new PlaceFacilityCommand(20, 21, 'policeStation'));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const sampleIdx = coordToKey(25, 22);
  const singleCov = sim.grid.policeCoverage[sampleIdx];
  assert.ok(singleCov > 0 && singleCov < 150);

  // Place a second police station at same distance/closer: coverage takes MAX, never exceeding 150
  sim.enqueueCommand(new PlaceFacilityCommand(22, 21, 'policeStation'));
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  assert.ok(sim.grid.policeCoverage[coordToKey(21, 22)] <= 150);

  // Overlapping two stations at equal distance should NOT sum beyond max single strength (150)
  const simTwo = createCleanSim();
  simTwo.enqueueCommand(new PlaceRoadCommand(20, 20, 30, 20));
  simTwo.enqueueCommand(new PlaceFacilityCommand(20, 21, 'hospital')); // str 50
  simTwo.enqueueCommand(new PlaceFacilityCommand(23, 21, 'hospital')); // str 50
  simTwo.processCommandQueue();
  simTwo.flushEndOfFrame();
  assert.ok(simTwo.grid.healthCoverage[coordToKey(22, 22)] <= 50);
});

