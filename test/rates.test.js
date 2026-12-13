import test from "node:test";
import assert from "node:assert/strict";
import { traceSettingIndex, streamTargetLabel, rateReadouts } from "../app/telemetry/rates.js";

test("rate settings retain capture limits and reject invalid cached selections", () => {
  assert.deepEqual([undefined, null, -1, 4, "bad", 1.5].map(traceSettingIndex), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(["0", "1", "2", "3"].map(traceSettingIndex), [0, 1, 2, 3]);
  assert.equal(streamTargetLabel(4), "≈833.0 Hz (Max)");
  assert.equal(streamTargetLabel(0), "≈41.6 Hz");
});

test("rate readouts distinguish device interval, delivery rate and historical trace rate", () => {
  const state = { connected: true, statusMode: "live", lastSampleReceivedAt: 100,
    sample: { dtUs: 1200 }, hz: 701, deviceTraceRateHz: 52.0625 };
  assert.deepEqual(rateReadouts(state, 200), {
    stream: "833.3 Hz · device-reported interval",
    received: "≈701 samples/s received by browser",
    trace: "52.06 Hz · last downloaded trace",
  });
  assert.equal(rateReadouts({ ...state, sample: { dtUs: 2400 } }, 200).stream, "416.7 Hz · device-reported interval");
  for (const patch of [{ connected: false }, { statusMode: "demo" }, { lastSampleReceivedAt: null }, { lastSampleReceivedAt: -4000 }]) {
    const values = rateReadouts({ ...state, ...patch }, 200);
    assert.ok(!values.stream.includes("833"));
    assert.equal(values.received, "");
  }
  assert.ok(!rateReadouts({ ...state, connected: false }, 200).trace.includes("52.06"));
  assert.ok(rateReadouts({ ...state, deviceTraceRateHz: null }, 200).trace.startsWith("Not reported"));
});
