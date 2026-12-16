import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CityCameraController,
  MAX_CAMERA_DIST,
  MIN_CAMERA_DIST,
  clampPivotCoord,
  computeCameraDist,
  computePinchAndTwist,
  computePitchDeg,
  dampVelocity,
} from './cameraController';

test('camera zoom uses z*z distance curve and 25..60 deg pitch curve', () => {
  assert.equal(computeCameraDist(0), MIN_CAMERA_DIST);
  assert.equal(computeCameraDist(1), MAX_CAMERA_DIST);
  const mid = computeCameraDist(0.5);
  assert.ok(Math.abs(mid - (MIN_CAMERA_DIST + (MAX_CAMERA_DIST - MIN_CAMERA_DIST) * 0.25)) < 1e-6);

  assert.equal(computePitchDeg(0), 25);
  assert.equal(computePitchDeg(1), 60);
});

test('camera inertia damping is frame-rate independent', () => {
  const v0 = 40;
  const damping = 8.5;
  const singleStep = dampVelocity(v0, damping, 0.032);
  const twoSteps = dampVelocity(dampVelocity(v0, damping, 0.016), damping, 0.016);
  assert.ok(Math.abs(singleStep - twoSteps) < 1e-9);
});

test('2-finger twist enforces 8-degree deadzone before rotating yaw', () => {
  const ctrl = new CityCameraController();
  const initialYaw = ctrl.yawRad;

  // Small 5-degree twist -> must NOT rotate yet
  const fiveDegRad = (5 * Math.PI) / 180;
  ctrl.applyTwoFingerGesture(1.0, fiveDegRad);
  assert.equal(ctrl.yawRad, initialYaw);
  assert.equal(ctrl.twistUnlocked, false);

  // Additional 5 degrees (total 10 deg > 8 deg) -> unlocks twist and rotates
  ctrl.applyTwoFingerGesture(1.0, fiveDegRad);
  assert.equal(ctrl.twistUnlocked, true);
  assert.notEqual(ctrl.yawRad, initialYaw);
});

test('pinch ratio & pivot clamping behave within map boundaries', () => {
  const g = computePinchAndTwist(
    { x: 100, y: 200 },
    { x: 200, y: 200 },
    { x: 50, y: 200 },
    { x: 250, y: 200 },
  );
  assert.equal(g.pinchRatio, 2);
  assert.equal(g.midCur.x, 150);

  assert.equal(clampPivotCoord(-50), 4);
  assert.equal(clampPivotCoord(500), 124);
});
