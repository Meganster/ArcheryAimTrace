import test from "node:test";
import assert from "node:assert/strict";
import { createCalibrationBackup, readCalibrationBackup } from "../app/ui/calibration-backup.js";
const state = {
  cantOffset: 12.3, pitchOffset: -4.5, yawOffset: 0, levelRange: 12, levelTolerance: 2, viewRoll: 0, targetDistanceM: 18,
  modelInvertRoll: true, modelInvertPitch: false, modelSwapRollPitch: false, modelIgnoreYaw: false, aimReverseHorizontal: true, aimReverseVertical: false,
  mountRotation: [0, 1.57, 0], mountPositionOffset: [0, 0, 0], modelAlignmentRotation: [0, 0, 3.14],
  mountOrientation: "custom", mountBaseOrientation: "firmware-x-90", mountAxes: { x: "IMU Z", y: "IMU X", z: "IMU Y" }, modelAttitudeVersion: 3,
};
test("calibration backup round-trips only calibration fields, never center, credentials or device bias", () => {
  const exported = createCalibrationBackup({ ...state, aimReference: { id: 'do-not-reuse' }, aimAxesVerified: true,
    gyroCalibration: { bias: [1,2,3] }, user: 'private', password: 'private' });
  assert.deepEqual(readCalibrationBackup(JSON.parse(JSON.stringify(exported))), state);
  assert.ok(!JSON.stringify(exported).includes('private'));
  const untrusted = { ...exported, settings: { ...exported.settings, aimReference: {}, password: 'secret', aimAxesVerified: true } };
  assert.deepEqual(readCalibrationBackup(untrusted), state);
});
test("invalid calibration files are rejected before replacing browser settings", () => {
  const backup = createCalibrationBackup(state);
  for (const patch of [{ pitchOffset: '3' }, { cantOffset: Infinity }, { mountAxes: { x:'IMU X',y:'IMU X',z:'IMU Z' } },
    { mountRotation: [0,0] }, { targetDistanceM: 0 }, { modelInvertPitch: 1 }, { modelAttitudeVersion: 99 }, { mountOrientation: 'unknown' }]) {
    assert.throws(() => readCalibrationBackup({ ...backup, settings: { ...state, ...patch } }));
  }
  assert.throws(() => readCalibrationBackup({ format: 'openfloat-shot-export', settings: state }));
  assert.throws(() => readCalibrationBackup({ ...backup, version: 2 }));
});
