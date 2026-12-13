import test from "node:test";
import assert from "node:assert/strict";
import { decodeBinaryFrame } from "../app/protocol/frame.js";
import { mountDeviceMemory } from "../app/ui/device-memory.js";
import { EventBus, createStore } from "../app/core/store.js";

function memoryFrame() {
  const bytes = new Uint8Array(29), v = new DataView(bytes.buffer);
  bytes.set([79, 70, 1, 9, 1, 0]);
  v.setUint16(6, 12, true); v.setUint16(8, 64, true);
  v.setUint16(10, 3, true); v.setUint32(12, 70001, true);
  v.setUint16(16, 321, true); bytes[18] = bytes[19] = 1;
  return bytes;
}
test("memory report keeps committed traces, backlog and full-width last ID distinct", () => {
  const bytes = memoryFrame();
  assert.deepEqual(decodeBinaryFrame(bytes).memory, {
    status: 0, count: 12, capacity: 64, pending: 3, latestId: 70001, token: 321,
    persistent: true, capturing: true,
  });
  for (const [at, value] of [[2, 2], [4, 99], [5, 4], [6, 65], [8, 0], [18, 2]]) {
    const bad = bytes.slice(); bad[at] = value;
    assert.equal(decodeBinaryFrame(bad), null);
  }
  assert.equal(decodeBinaryFrame(bytes.slice(0, 28)), null);
});

test("device deletion requires confirmation and matching device acknowledgement; disconnect is not success", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  t.mock.method(globalThis, "setTimeout", () => 0);
  const store = createStore({ connected: true, statusMode: "live" }), bus = new EventBus();
  const el = Object.fromEntries(["deviceMemoryCount", "deviceMemoryLatest", "deviceMemoryPending", "deviceMemoryStatus", "refreshDeviceMemoryBtn", "clearDeviceMemoryBtn"].map(id => [id, {
    textContent: "", disabled: false, addEventListener(_type, fn) { this.click = fn; },
  }]));
  let consent = false; const commands = [];
  mountDeviceMemory({ store, bus, el, sendControl: async c => { commands.push(c); return true; }, confirmClear: () => consent });
  assert.equal(el.clearDeviceMemoryBtn.disabled, true);
  await el.clearDeviceMemoryBtn.click(); assert.deepEqual(commands, []);
  const report = decodeBinaryFrame(memoryFrame()).memory;
  bus.emit("device-memory", report);
  assert.equal(el.deviceMemoryCount.textContent, "12 / 64");
  assert.equal(el.deviceMemoryLatest.textContent, "#70001");
  await el.clearDeviceMemoryBtn.click(); assert.deepEqual(commands, []);
  consent = true;
  await el.clearDeviceMemoryBtn.click();
  const token = Number(commands[0].split(":")[1]);
  assert.ok(token > 0 && token !== report.token);
  assert.equal(el.clearDeviceMemoryBtn.disabled, true);
  bus.emit("device-memory", { ...report, status: 2 });
  assert.match(el.deviceMemoryStatus.textContent, /Clearing/);
  bus.emit("device-memory", { ...report, status: 3, token });
  assert.match(el.deviceMemoryStatus.textContent, /incomplete/);
  await el.clearDeviceMemoryBtn.click();
  const nextToken = Number(commands[1].split(":")[1]);
  bus.emit("device-memory", { ...report, status: 2, token: nextToken, count: 0, latestId: null, pending: 0 });
  assert.match(el.deviceMemoryStatus.textContent, /Device records deleted/);
  assert.equal(el.deviceMemoryCount.textContent, "0 / 64");
  await el.clearDeviceMemoryBtn.click();
  store.set({ connected: false }); bus.emit("status", { mode: "" });
  assert.equal(el.deviceMemoryCount.textContent, "—");
  assert.equal(el.clearDeviceMemoryBtn.disabled, true);
  assert.ok(!el.deviceMemoryStatus.textContent.includes("deleted"));
});
