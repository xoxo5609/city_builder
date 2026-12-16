import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BulldozeBuildingCommand,
  CityGrid,
  PlaceRoadCommand,
  SimulationCore,
  coordToKey,
} from '../simulation/core';
import {
  BASE_CAR_SPEED,
  CONGESTED_CAR_SPEED,
  FIRE_TRUCK_POOL_SIZE,
  MIN_CAR_SPACING_TILES,
  THAI_LANE_OFFSET,
  TRAFFIC_POOL_SIZE,
  VisualTrafficPool,
  getThaiLeftLaneOffset,
} from './trafficSystem';

test('VisualTrafficPool pre-allocates 150 slots, fire pool = 3, and uses Thai 0.2 left-hand lane offset across all 4 directions', () => {
  const pool = new VisualTrafficPool();
  assert.equal(pool.slots.length, TRAFFIC_POOL_SIZE);
  assert.equal(TRAFFIC_POOL_SIZE, 150);
  assert.equal(FIRE_TRUCK_POOL_SIZE, 3);
  assert.equal(THAI_LANE_OFFSET, 0.2);

  // Moving East (+X = +1, Z = 0): Thai left-hand side is North (-Z)
  const eastLeft = getThaiLeftLaneOffset(1, 0);
  assert.equal(eastLeft.ox, 0);
  assert.equal(eastLeft.oz, -0.2);

  // Moving West (-X = -1, Z = 0): Thai left-hand side is South (+Z)
  const westLeft = getThaiLeftLaneOffset(-1, 0);
  assert.equal(westLeft.ox, 0);
  assert.equal(westLeft.oz, 0.2);

  // Moving North (X = 0, -Z = -1): Thai left-hand side is West (-X)
  const northLeft = getThaiLeftLaneOffset(0, -1);
  assert.equal(northLeft.ox, -0.2);
  assert.equal(northLeft.oz, 0);

  // Moving South (X = 0, +Z = +1): Thai left-hand side is East (+X)
  const southLeft = getThaiLeftLaneOffset(0, 1);
  assert.equal(southLeft.ox, 0.2);
  assert.equal(southLeft.oz, 0);
});

test('Spec 10: cars use exact Bezier lane intersection on turns, follow spacing >= 0.35, and slow to 0.6 when traffic > 180', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.enqueueCommand(new PlaceRoadCommand(20, 20, 22, 20));
  sim.enqueueCommand(new PlaceRoadCommand(21, 18, 21, 20));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  const pool = new VisualTrafficPool(10);
  const slot = pool.slots[0];
  // Turn East (+1, 0) -> North (0, -1) inside cell (21, 20)
  const ok = pool.setupNextSegment(grid, slot, 21, 20, 1, 0, [0, -1]);
  assert.equal(ok, true);
  assert.ok(Math.abs(slot.p0x - 21.0) < 1e-6);
  assert.ok(Math.abs(slot.p0z - 20.3) < 1e-6); // 20.5 - 0.2 (North left lane for Eastbound)
  assert.ok(Math.abs(slot.p2x - 21.3) < 1e-6); // 21.5 - 0.2 (West left lane for Northbound)
  assert.ok(Math.abs(slot.p2z - 20.0) < 1e-6);
  // Exact line intersection of z=20.3 and x=21.3
  assert.ok(Math.abs(slot.p1x - 21.3) < 1e-6);
  assert.ok(Math.abs(slot.p1z - 20.3) < 1e-6);
  assert.equal(slot.speed, BASE_CAR_SPEED);

  // Congested cell > 180 slows speed to 0.6
  grid.traffic[coordToKey(21, 20)] = 200;
  pool.setupNextSegment(grid, slot, 21, 20, 1, 0, [0, -1]);
  assert.equal(slot.speed, CONGESTED_CAR_SPEED);

  // Following car stays >= 0.35 behind lead car (including across cell boundary)
  slot.active = true;
  slot.t = 0.7;
  const follower = pool.slots[1];
  pool.setupNextSegment(grid, follower, 21, 20, 1, 0, [0, -1]);
  follower.active = true;
  follower.t = 0.45;
  pool.step(grid, 0.5, 21, 20, 10);
  const gap =
    slot.cellX === follower.cellX && slot.cellY === follower.cellY
      ? slot.t - follower.t
      : (1 - follower.t) + slot.t;
  assert.ok(gap >= MIN_CAR_SPACING_TILES - 1e-5, `Expected spacing >= 0.35, got ${gap}`);
});

test('Spec 10: bulldozing road under moving cars returns them cleanly to pool with zero errors', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.enqueueCommand(new PlaceRoadCommand(10, 20, 40, 20));
  sim.enqueueCommand(new PlaceRoadCommand(25, 10, 25, 35));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  for (let x = 15; x <= 35; x++) {
    grid.traffic[coordToKey(x, 20)] = 220;
  }

  const pool = new VisualTrafficPool(150);
  const active1 = pool.step(grid, 0.05, 25, 20, 14);
  assert.ok(active1 > 0, 'Expected active cars to spawn on visible road network');

  // Bulldoze the entire road while cars are moving
  sim.enqueueCommand(new BulldozeBuildingCommand(10, 20, 40, 20));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  // Next step must not throw and must evict cars on deleted road tiles immediately
  pool.step(grid, 0.1, 25, 20, 14);
  const stuckOnDeleted = pool.slots.filter((s) => s.active && !grid.isRoad(s.cellX, s.cellY));
  assert.equal(stuckOnDeleted.length, 0);

  // Move camera far away -> remaining cars despawn cleanly back to pool
  const emptyGrid = new CityGrid();
  for (let s = 0; s < 10; s++) {
    pool.step(emptyGrid, 0.25, 110, 110, 8);
  }
  const remainingActive = pool.slots.filter((s) => s.active).length;
  assert.equal(remainingActive, 0);
});
