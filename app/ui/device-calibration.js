import { createDeviceCalibrationClient } from "../device/calibration.js?v=aim-pipeline-170";
import { createDeviceCalibrationBackup, readDeviceCalibrationBackup } from "../protocol/calibration.js?v=aim-pipeline-170";
import { gyroCalibrationBusy } from "../telemetry/gyro-calibration.js?v=aim-pipeline-170";

export function mountDeviceCalibration({ store, bus, el, sendControl }) {
  const client = createDeviceCalibrationClient({ store, bus, sendControl });
  let busy = false, generation = 0;
  const live = () => store.get().connected && store.get().statusMode === "live";
  const status = (text, error = false) => {
    el.deviceCalibrationStatus.textContent = text;
    el.deviceCalibrationStatus.style.color = error ? "var(--red)" : "var(--muted)";
  };
  const unavailable = () => !live() || busy || store.get().aimCaptureActive || gyroCalibrationBusy(store.get()) || !!store.get().reviewMode;
  store.subscribe(() => {
    el.exportDeviceCalibrationBtn.disabled = unavailable();
    el.importDeviceCalibrationBtn.disabled = unavailable();
  });
  bus.on("status", () => {
    generation++;
    status("Connect the sensor to export its stored level zero and gyroscope bias. Updated firmware is required.");
  });
  async function run(action) {
    if (unavailable()) return;
    busy = true; store.set({ deviceCalibrationBusy: true });
    try { await action(); } catch (error) { status(error.message, true); }
    finally { busy = false; store.set({ deviceCalibrationBusy: false }); }
  }
  el.exportDeviceCalibrationBtn.addEventListener("click", () => run(async () => {
    status("Reading stored calibration from the sensor…");
    const data = createDeviceCalibrationBackup(await client.read());
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url;
    a.download = `archeryaimtrace-device-calibration-${data.createdAt.slice(0, 19).replace(/[:T]/g, "-")}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    const { flags, values } = data.calibration;
    status(`Device backup exported. Level zero: ${flags & 1 ? values.slice(0, 2).map(n => (n / 1000).toFixed(3) + "°").join(" / ") : "not calibrated"}. Gyroscope bias: ${flags & 2 ? values.slice(2).map(n => (n / 1000).toFixed(3)).join(" / ") + " °/s" : "not calibrated"}.`);
  }));
  el.importDeviceCalibrationBtn.addEventListener("click", () => { if (!unavailable()) el.importDeviceCalibrationInput.click(); });
  el.importDeviceCalibrationInput.addEventListener("change", () => run(async () => {
    const file = el.importDeviceCalibrationInput.files?.[0]; el.importDeviceCalibrationInput.value = "";
    if (!file) return;
    const connection = generation;
    if (file.size > 64000) throw new Error("Calibration file is too large.");
    const record = readDeviceCalibrationBackup(JSON.parse(await file.text()));
    if (connection !== generation || !live()) throw new Error("Connection changed. Select the file again.");
    status("Checking the sensor axis profile…");
    const current = await client.read();
    if (current.profile !== record.profile) throw new Error("Firmware axis profile does not match the backup.");
    if (!window.confirm("Restore level zero and gyroscope bias to the connected sensor? Use only a backup from this same physical sensor with the same mounting. Keep the bow stationary. Browser settings are unchanged; capture Pin at center again afterwards.")) {
      status("Restore cancelled. Device calibration is unchanged."); return;
    }
    if (connection !== generation || !live()) throw new Error("Connection changed. Select the file again.");
    // A lost confirmation can still mean the sensor committed the change.
    store.set({ aimReference: null, aim: null, aimAxesVerified: false });
    status("Saving calibration to the sensor… Keep it connected.");
    await client.restore(record);
    status("Device confirmed calibration saved and verified. Capture Pin at center again. Browser calibration settings were not changed.");
  }));
}
