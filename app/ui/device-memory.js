// No local-history counts or optimistic deletion: all memory values come from BLE.
export function mountDeviceMemory({ store, bus, el, sendControl, confirmClear = message => window.confirm(message) }) {
  let report = null, receivedAt = 0, pendingToken = null, timer = null;
  let outcome = "", generation = 0;
  const live = () => store.get().connected && store.get().statusMode === "live";
  const fresh = () => report && performance.now() - receivedAt < 25000;
  function render() {
    const available = live() && fresh();
    el.deviceMemoryCount.textContent = available ? `${report.count} / ${report.capacity}` : "—";
    el.deviceMemoryLatest.textContent = available && report.latestId != null ? `#${report.latestId}` : "—";
    el.deviceMemoryPending.textContent = available ? String(report.pending) : "—";
    el.refreshDeviceMemoryBtn.disabled = !live() || pendingToken != null;
    el.clearDeviceMemoryBtn.disabled = !available || !!store.get().deviceCalibrationBusy || pendingToken != null || report?.status === 1;
    el.deviceMemoryStatus.textContent = !live() ? "Connect the sensor to read its memory." :
      pendingToken != null ? "Clearing device records… Keep the sensor connected." :
      outcome || (!available ? "Memory report unavailable. Refresh; older firmware needs an update." :
        report.status === 1 ? "Device is clearing records…" :
        `Read from device. Trace capture ${report.capturing ? "on" : "off"}; persistent storage ${report.persistent ? "on" : "off"}.`);
  }
  bus.on("status", () => {
    generation++;
    report = null; outcome = pendingToken == null ? "" : "Connection changed; deletion was not confirmed. Refresh memory after reconnecting.";
    pendingToken = null;
    clearTimeout(timer);
    render();
  });
  bus.on("device-memory", memory => {
    if (!live()) return;
    report = memory; receivedAt = performance.now();
    if (pendingToken != null && memory.token === pendingToken && (memory.status === 2 || memory.status === 3)) {
      clearTimeout(timer);
      pendingToken = null;
      outcome = memory.status === 2 && memory.count === 0 && memory.pending === 0
        ? "Device records deleted. Browser history and lifetime shot counter were kept."
        : "Device reported an incomplete deletion. Refresh and retry; some records may remain.";
    }
    render();
  });
  async function refresh() {
    if (!live() || pendingToken != null) return;
    const current = generation;
    outcome = "";
    const ok = await sendControl("memstat");
    if (current !== generation) return;
    if (!ok) outcome = "Could not request device memory. Check the connection.";
    render();
  }
  el.refreshDeviceMemoryBtn.addEventListener("click", refresh);
  el.clearDeviceMemoryBtn.addEventListener("click", async () => {
    if (!live() || !fresh() || store.get().deviceCalibrationBusy || pendingToken != null || report.status === 1) return;
    if (!confirmClear(`Delete all recorded shots and traces from the sensor, including records not yet imported? This cannot be undone. Browser Saved Shots, calibration and the lifetime shot counter will remain. Keep the bow stationary and connected.`)) return;
    // Different from the device's last completed operation; retries of the same
    // BLE command are idempotent and cannot delete newly captured shots.
    const random = crypto.getRandomValues(new Uint16Array(1))[0];
    pendingToken = ((report.token + 1 + random) % 65535) + 1;
    if (pendingToken === report.token) pendingToken = pendingToken % 65535 + 1;
    const token = pendingToken, current = generation;
    render();
    timer = setTimeout(() => {
      if (pendingToken !== token || generation !== current) return;
      pendingToken = null;
      outcome = "Deletion not confirmed. Refresh memory to check the result before retrying.";
      render();
    }, 15000);
    const ok = await sendControl(`memclear:${token}`);
    if (!ok && generation === current && pendingToken === token) {
      clearTimeout(timer); pendingToken = null;
      outcome = "Could not confirm the command. Refresh memory to check the result.";
      render();
    }
  });
  store.subscribe(render);
  setInterval(() => { render(); if (live() && pendingToken == null) refresh(); }, 10000);
}
