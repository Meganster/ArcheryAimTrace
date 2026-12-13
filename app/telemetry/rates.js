// Nominal output of the bundled firmware: 1666 Hz IMU / 2 samples per output.
// These defaults describe the build, not a measurement of connected hardware.
export const NOMINAL_OUTPUT_HZ = 1666 / 2;
export const STREAM_DIVIDERS = [20, 10, 5, 2, 1];
export const BROWSER_TRACE_RATES = [0, 208, 416, 832];

export function traceSettingIndex(value) {
  const index = Number(value);
  return value != null && Number.isInteger(index) && index >= 0 && index < BROWSER_TRACE_RATES.length ? index : 1;
}

export function streamTargetLabel(value) {
  const index = Number(value);
  const divider = STREAM_DIVIDERS[index] || 1;
  return `≈${(NOMINAL_OUTPUT_HZ / divider).toFixed(1)} Hz${divider === 1 ? " (Max)" : ""}`;
}

export function rateReadouts(state, now) {
  const live = state.connected && state.statusMode === "live";
  const fresh = live && Number.isFinite(state.lastSampleReceivedAt) &&
    now - state.lastSampleReceivedAt >= 0 && now - state.lastSampleReceivedAt < 3000;
  const dt = state.sample?.dtUs;
  const stream = fresh && Number.isFinite(dt) && dt > 0
    ? `${(1e6 / dt).toFixed(1)} Hz · device-reported interval`
    : state.statusMode === "demo" ? "Demo · no device measurement" : live ? "Waiting for live samples" : "Not connected";
  const received = fresh && Number.isFinite(state.hz)
    ? `≈${Math.max(0, state.hz)} samples/s received by browser` : "";
  const traceHz = state.deviceTraceRateHz;
  const trace = live && Number.isFinite(traceHz) && traceHz > 0
    ? `${traceHz.toFixed(2)} Hz · last downloaded trace`
    : "Not reported · download a trace to read its rate";
  return { stream, received, trace };
}
