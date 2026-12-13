import { MOUNT_ORIENTATIONS } from "./bow-3d.js?v=aim-pipeline-170";

const FORMAT = "archeryaimtrace-calibration";
const NUMBER_FIELDS = ["cantOffset", "pitchOffset", "yawOffset", "levelRange", "levelTolerance", "viewRoll", "targetDistanceM"];
const BOOL_FIELDS = ["modelInvertRoll", "modelInvertPitch", "modelSwapRollPitch", "modelIgnoreYaw", "aimReverseHorizontal", "aimReverseVertical"];
const VECTOR_FIELDS = ["mountRotation", "mountPositionOffset", "modelAlignmentRotation"];

function validateSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Missing calibration settings.");
  const settings = {};
  for (const key of NUMBER_FIELDS) {
    if (!Number.isFinite(input[key]) || Math.abs(input[key]) > 1e6) throw new Error(`Invalid ${key}.`);
    settings[key] = input[key];
  }
  if (settings.levelRange <= 0 || settings.levelTolerance <= 0 || settings.targetDistanceM <= 0) throw new Error("Distances and level ranges must be positive.");
  for (const key of BOOL_FIELDS) {
    if (typeof input[key] !== "boolean") throw new Error(`Invalid ${key}.`);
    settings[key] = input[key];
  }
  for (const key of VECTOR_FIELDS) {
    const value = input[key];
    if (!Array.isArray(value) || value.length !== 3 || !value.every(n => Number.isFinite(n) && Math.abs(n) <= 1e6)) throw new Error(`Invalid ${key}.`);
    settings[key] = [...value];
  }
  const presets = MOUNT_ORIENTATIONS.map(p => p.id);
  if (![...presets, "custom"].includes(input.mountOrientation) || !presets.includes(input.mountBaseOrientation)) throw new Error("Unknown mounting preset.");
  settings.mountOrientation = input.mountOrientation;
  settings.mountBaseOrientation = input.mountBaseOrientation;
  const axes = ["x", "y", "z"].map(key => input.mountAxes?.[key]);
  if (!axes.every(axis => typeof axis === "string" && /^-?IMU [XYZ]$/.test(axis)) || new Set(axes.map(axis => axis.at(-1))).size !== 3) throw new Error("Invalid axis mapping.");
  settings.mountAxes = Object.fromEntries(["x", "y", "z"].map((key, i) => [key, axes[i]]));
  if (input.modelAttitudeVersion !== 3) throw new Error("Unsupported model alignment version.");
  settings.modelAttitudeVersion = 3;
  return settings;
}

export function createCalibrationBackup(state) {
  return { format: FORMAT, version: 1, createdAt: new Date().toISOString(),
    scope: "Browser axes, model alignment and displayed zero offsets. Device gyro bias and Pin at center are excluded.",
    settings: validateSettings(state) };
}

export function readCalibrationBackup(payload) {
  if (payload?.format !== FORMAT || payload.version !== 1) throw new Error("Choose an ArcheryAimTrace calibration backup (version 1).");
  return validateSettings(payload.settings);
}

export function initCalibrationBackup({ store, el }) {
  const status = (message, error = false) => {
    el.calibrationBackupStatus.textContent = message;
    el.calibrationBackupStatus.style.color = error ? "var(--red)" : "var(--muted)";
  };
  store.subscribe(state => {
    el.importCalibrationBtn.disabled = !!state.connected;
    el.importCalibrationBtn.title = state.connected ? "Disconnect the sensor or stop Demo before restoring settings." : "Restore browser calibration and reload the page.";
  });
  el.exportCalibrationBtn.addEventListener("click", () => {
    try {
      const data = createCalibrationBackup(store.get());
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `archeryaimtrace-calibration-${data.createdAt.slice(0, 19).replace(/[:T]/g, "-")}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status("Calibration exported. Pin at center and device gyro bias are not included.");
    } catch (error) { status(`Export failed: ${error.message}`, true); }
  });
  el.importCalibrationBtn.addEventListener("click", () => {
    if (!store.get().connected) el.importCalibrationInput.click();
  });
  el.importCalibrationInput.addEventListener("change", async () => {
    const file = el.importCalibrationInput.files?.[0];
    el.importCalibrationInput.value = "";
    if (!file) return;
    try {
      if (file.size > 64000) throw new Error("Calibration file is too large.");
      const settings = readCalibrationBackup(JSON.parse(await file.text()));
      if (store.get().connected) throw new Error("Disconnect the sensor or stop Demo first.");
      if (!window.confirm("Restore browser axes, model alignment and zero offsets from this file? The page will reload. Saved Shots and device calibration are unchanged. Capture Pin at center again after connecting.")) return;
      const current = JSON.parse(localStorage.getItem("openfloat_settings") || "{}");
      localStorage.setItem("openfloat_settings", JSON.stringify({ ...current, ...settings }));
      window.location.reload();
    } catch (error) { status(`Import failed: ${error.message}`, true); }
  });
}
