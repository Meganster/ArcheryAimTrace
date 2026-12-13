import { encodeDeviceCalibration, validateDeviceCalibration } from "../protocol/calibration.js?v=aim-pipeline-170";

const ERRORS = { 2: "Device could not save calibration. Previous stored calibration was kept.",
  3: "Firmware axis profile does not match the backup.", 4: "Device rejected the calibration request. Read it again before retrying.",
  5: "Device is busy recording or calibrating. Keep it stationary and retry." };
// Each operation requires a fresh, matching device response; a BLE write alone
// never confirms persistence. Responses from an old connection are discarded.
export function createDeviceCalibrationClient({ store, bus, sendControl, timeoutMs = 10000 }) {
  let nextToken = crypto.getRandomValues(new Uint16Array(1))[0], active = false;
  const live = () => store.get().connected && store.get().statusMode === "live";
  function request(record = null) {
    if (!live()) return Promise.reject(new Error("Connect the real sensor first."));
    if (active) return Promise.reject(new Error("A calibration request is already in progress."));
    active = true;
    nextToken = nextToken % 65535 + 1;
    const token = nextToken;
    return new Promise((resolve, reject) => {
      let done = false, timer, offReport = () => {}, offStatus = () => {}, offStore = () => {};
      const finish = (error, result) => {
        if (done) return;
        done = true; active = false; clearTimeout(timer); offReport(); offStatus(); offStore();
        if (error) reject(error); else resolve(result);
      };
      offReport = bus.on("device-calibration", report => {
        if (report.token !== token || !live()) return;
        if (report.status !== (record ? 1 : 0)) return finish(new Error(ERRORS[report.status] || "Unexpected calibration response."));
        try {
          const saved = validateDeviceCalibration(report);
          if (record && JSON.stringify(saved) !== JSON.stringify(validateDeviceCalibration(record)))
            throw new Error("Device verification did not match the backup. Export again to check the stored values.");
          finish(null, saved);
        } catch (error) { finish(error); }
      });
      const disconnected = () => finish(new Error("Connection changed. Result unconfirmed; reconnect and export calibration to check it."));
      offStatus = bus.on("status", disconnected);
      offStore = store.subscribe(() => { if (!live()) disconnected(); });
      timer = setTimeout(() => finish(new Error("No calibration confirmation from the device. Update firmware if unsupported; export again to check the result.")), timeoutMs);
      Promise.resolve().then(() => {
        if (done) return;
        return sendControl(record ? encodeDeviceCalibration(record, token) : `calget:${token}`);
      }).then(ok => { if (ok === false) finish(new Error("Could not confirm the command. Check the connection and export calibration again.")); }, error => finish(error));
    });
  }
  return { read: () => request(), restore: record => request(validateDeviceCalibration(record)) };
}
