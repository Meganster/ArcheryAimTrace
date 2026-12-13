import { aimCaptureReadiness } from "./aim-capture.js?v=aim-pipeline-170";
import { aimDirection, createAimReferenceFromDirection } from "./aim-projection.js?v=aim-pipeline-170";

export const AIM_DRAW_MS = 5000;
export const AIM_HOLD_MS = 3000;
// A long receipt/callback gap cannot be treated as a measured hold.
const MAX_GAP_MS = 500;
const config = s => JSON.stringify([s.targetDistanceM, !!s.aimReverseHorizontal,
  !!s.aimReverseVertical, s.cantOffset, s.pitchOffset, s.yawOffset]);
export function timedAimReadiness(state, now = performance.now()) {
  const readiness = aimCaptureReadiness(state, now);
  if (!readiness.ready) return readiness;
  if (state.trainingActive || state.manualRecordingActive)
    return { ready: false, reason: "Finish the current training or recording before timed capture." };
  return readiness;
}

// Average forward vectors, not Euler angles (yaw can wrap at ±180°).
// The target's up direction remains gravity-aligned through the shared projector.
export function createTimedAimCapture() {
  let phase = "idle", deadline = 0, holdStart = 0, lastNow = 0;
  let configuration, initialReference, options, lastSample, firstAt, lastAt;
  let count = 0, totalWeight = 0, sum = [0, 0, 0], reason = "", reference = null;
  const snapshot = now => ({ phase, remainingMs: Math.max(0, deadline - now), count, reason, reference });
  function cancel(message = "Timed capture cancelled. Previous center kept.") {
    phase = "cancelled"; reason = message; return snapshot(lastNow);
  }
  function start(state, captureOptions, now) {
    const ready = timedAimReadiness(state, now);
    if (!ready.ready) return cancel(ready.reason);
    phase = "draw"; deadline = now + AIM_DRAW_MS; lastNow = now;
    configuration = config(state); initialReference = state.aimReference;
    options = { ...captureOptions }; lastSample = state.sample;
    firstAt = lastAt = null; count = totalWeight = 0; sum = [0, 0, 0]; reason = ""; reference = null;
    return snapshot(now);
  }
  function update(state, now) {
    if (phase !== "draw" && phase !== "hold") return snapshot(now);
    const ready = timedAimReadiness(state, now);
    if (!ready.ready) return cancel(ready.reason);
    if (configuration !== config(state) || initialReference !== state.aimReference)
      return cancel("Capture settings changed. Start timed capture again.");
    if (now < lastNow || now - lastNow > MAX_GAP_MS || now - state.lastSampleReceivedAt > MAX_GAP_MS)
      return cancel("Capture interrupted or sensor data stopped. Start again.");
    lastNow = now;
    if (phase === "draw") {
      lastSample = state.sample;
      if (now < deadline) return snapshot(now);
      // The hold starts at the actual cue, never in a missed timer interval.
      phase = "hold"; holdStart = now; deadline = now + AIM_HOLD_MS;
      return snapshot(now);
    }
    if (state.sample !== lastSample) {
      lastSample = state.sample;
      const at = state.lastSampleReceivedAt;
      if (at >= holdStart && at <= deadline) {
        const direction = aimDirection(state);
        if (!direction) return cancel("Invalid sensor orientation. Start again.");
        const dt = state.sample?.dtUs;
        const weight = Number.isFinite(dt) && dt > 0 && dt <= 500000 ? dt : 1;
        direction.forEach((v, i) => { sum[i] += v * weight; });
        totalWeight += weight; count++; firstAt ??= at; lastAt = at;
      }
    }
    if (now >= deadline) {
      if (count < 10 || lastAt - firstAt < AIM_HOLD_MS - 300)
        return cancel("Not enough continuous hold data. Keep aiming and try again.");
      reference = createAimReferenceFromDirection(sum.map(v => v / totalWeight), options);
      if (!reference) return cancel("Could not determine the aiming center. Aim toward the target and try again.");
      reference.capture = { method: "timed-hold", drawMs: AIM_DRAW_MS, holdMs: AIM_HOLD_MS, sampleCount: count };
      phase = "done";
    }
    return snapshot(now);
  }
  return { start, update, cancel };
}
