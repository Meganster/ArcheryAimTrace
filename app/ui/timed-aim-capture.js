import { createTimedAimCapture, timedAimReadiness } from "../telemetry/timed-aim-capture.js?v=aim-pipeline-170";
import { getTargetFacePreset } from "./target-face.js?v=aim-pipeline-170";

export function mountTimedAimCapture({ store, bus, el, onCapture }) {
  let active = false, starting = false, run = 0, timer = null, audio = null, lastPhase = null;
  const clock = createTimedAimCapture(), tones = new Set();
  function message(text, error = false) {
    el.timedAimStatus.textContent = text;
    el.timedAimStatus.style.color = error ? "var(--red)" : "var(--muted)";
  }
  function tone(frequency, seconds) {
    const oscillator = audio.createOscillator(), gain = audio.createGain();
    oscillator.connect(gain); gain.connect(audio.destination);
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.08, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + seconds);
    tones.add(oscillator);
    oscillator.onended = () => { tones.delete(oscillator); oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(); oscillator.stop(audio.currentTime + seconds);
  }
  function stop(messageText, error = false, completed = false) {
    active = starting = false; run++; clearInterval(timer); timer = null;
    if (!completed) for (const oscillator of tones) { try { oscillator.stop(); } catch {} }
    clock.cancel(); lastPhase = null;
    el.cancelTimedAimBtn.hidden = true;
    el.timedAimCountdown.textContent = "";
    message(messageText, error);
    store.set({ aimCaptureActive: false });
  }
  function cancel(text = "Timed capture cancelled. Previous center kept.", error = false) {
    if (active) stop(text, error);
  }
  function renderControls(state) {
    const readiness = timedAimReadiness(state);
    el.timedCaptureAimBtn.disabled = active || !readiness.ready;
    el.timedCaptureAimBtn.title = readiness.reason;
  }
  function tick() {
    if (!active || starting) return;
    if (document.hidden || audio.state !== "running") {
      cancel("Capture interrupted. Keep the page visible and sound enabled, then try again.", true); return;
    }
    const result = clock.update(store.get(), performance.now());
    if (result.phase === "cancelled") { stop(result.reason, true); return; }
    if (result.phase !== lastPhase) {
      lastPhase = result.phase;
      if (result.phase === "hold") { tone(880, 0.2); message("Hold the pin at the center — measuring aiming direction."); }
    }
    if (result.phase === "done") {
      tone(660, 0.4);
      stop("Center captured from the 3-second hold. You can relax the bow.", false, true);
      onCapture(result.reference);
      return;
    }
    el.timedAimCountdown.textContent = `${result.phase === "draw" ? "Full draw" : "Hold"} · ${Math.ceil(result.remainingMs / 1000)} s`;
  }
  el.timedCaptureAimBtn.addEventListener("click", async () => {
    if (active || !timedAimReadiness(store.get()).ready || document.hidden) return;
    active = starting = true; const token = ++run;
    el.cancelTimedAimBtn.hidden = false;
    message("Starting sound…"); store.set({ aimCaptureActive: true });
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      await audio.resume();
      if (!active || token !== run) return;
      if (audio.state !== "running") throw new Error("Sound is unavailable. Allow audio and try again.");
      const state = store.get(), face = getTargetFacePreset(state.targetDistanceM);
      const result = clock.start(state, { distanceMeters: face.distanceMeters, faceDiameterCm: face.faceDiameterCm,
        horizontalSign: state.aimReverseHorizontal ? -1 : 1, verticalSign: state.aimReverseVertical ? -1 : 1 }, performance.now());
      if (result.phase === "cancelled") { stop(result.reason, true); return; }
      starting = false; lastPhase = "draw";
      tone(440, 0.2); message("Draw to full draw and aim at the center. Hold starts at the next signal.");
      tick(); if (active) timer = setInterval(tick, 50);
    } catch (error) { if (active && token === run) stop(`Capture could not start: ${error.message}`, true); }
  });
  el.cancelTimedAimBtn.addEventListener("click", () => cancel());
  store.subscribe(state => {
    renderControls(state);
    if (active && !timedAimReadiness(state).ready) cancel(timedAimReadiness(state).reason, true);
    else tick();
  });
  bus.on("status", () => cancel("Connection changed. Start timed capture again after connecting.", true));
  bus.on("shot", shot => { if (!shot.stored) cancel("Shot detected. Capture stopped; start again while holding the pin at the center.", true); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancel("Page hidden. Timed capture cancelled; start again.", true); });
}
