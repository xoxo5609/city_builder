import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRoadMask, getRoadUpdateCoords, resolveRoadTile } from './roadAutotile';

test('road autotiling resolves all 16 neighbor masks accurately', () => {
  assert.deepEqual(
    { piece: resolveRoadTile(0).piece, rot: resolveRoadTile(0).rotationSteps },
    { piece: 'isolated', rot: 0 },
  );

  // Deadends (N=1, E=2, S=4, W=8)
  assert.equal(resolveRoadTile(1).piece, 'deadend');
  assert.equal(resolveRoadTile(1).rotationSteps, 0);
  assert.equal(resolveRoadTile(2).rotationSteps, 1);
  assert.equal(resolveRoadTile(4).rotationSteps, 2);
  assert.equal(resolveRoadTile(8).rotationSteps, 3);

  // Straight (N+S=5, E+W=10)
  assert.equal(resolveRoadTile(5).piece, 'straight');
  assert.equal(resolveRoadTile(5).rotationSteps, 0);
  assert.equal(resolveRoadTile(10).piece, 'straight');
  assert.equal(resolveRoadTile(10).rotationSteps, 1);

  // Corners (3, 6, 12, 9)
  assert.equal(resolveRoadTile(3).piece, 'corner');
  assert.equal(resolveRoadTile(3).rotationSteps, 0);
  assert.equal(resolveRoadTile(6).rotationSteps, 1);
  assert.equal(resolveRoadTile(12).rotationSteps, 2);
  assert.equal(resolveRoadTile(9).rotationSteps, 3);

  // Tees (7, 14, 13, 11)
  assert.equal(resolveRoadTile(7).piece, 'tee');
  assert.equal(resolveRoadTile(7).rotationSteps, 0);
  assert.equal(resolveRoadTile(14).rotationSteps, 1);
  assert.equal(resolveRoadTile(13).rotationSteps, 2);
  assert.equal(resolveRoadTile(11).rotationSteps, 3);

  // Cross (15)
  assert.equal(resolveRoadTile(15).piece, 'cross');
  assert.equal(resolveRoadTile(15).rotationSteps, 0);
});

test('road mask and update coords clamp safely at map boundaries (0,0 and 127,127)', () => {
  const roads = new Set<string>(['0,0', '1,0', '0,1', '127,127', '126,127']);
  const isRoad = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= 128 || y >= 128) {
      throw new Error(`Out-of-bounds road check at (${x},${y})`);
    }
    return roads.has(`${x},${y}`);
  };

  // (0,0) has E=2 (1,0) and N=1 (0,1) => mask 3 (corner)
  assert.equal(computeRoadMask(0, 0, 128, 128, isRoad), 3);
  assert.equal(getRoadUpdateCoords(0, 0, 128, 128).length, 3);

  // (127,127) has W=8 (126,127) => mask 8 (deadend)
  assert.equal(computeRoadMask(127, 127, 128, 128, isRoad), 8);
  assert.equal(getRoadUpdateCoords(127, 127, 128, 128).length, 3);
});
