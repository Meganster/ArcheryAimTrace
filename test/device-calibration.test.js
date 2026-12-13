import test from "node:test";
import assert from "node:assert/strict";
import { validateDeviceCalibration, encodeDeviceCalibration, parseDeviceCalibrationFrame,
  createDeviceCalibrationBackup, readDeviceCalibrationBackup } from "../app/protocol/calibration.js";
import { decodeBinaryFrame } from "../app/protocol/frame.js";
import { createDeviceCalibrationClient } from "../app/device/calibration.js";
import { createStore, EventBus } from "../app/core/store.js";
import { BleAdapter } from "../app/device/adapters.js";
const record = { profile: 2, flags: 3, values: [143900, -4500, -1234, 567, -8] };
function frame(token = 321, status = 0, data = record) {
  const b = new Uint8Array(29), v = new DataView(b.buffer);
  b.set([79,70,1,10]); v.setUint16(4,token,true); b[6]=status; b[7]=data.profile; b[8]=data.flags;
  data.values.forEach((n,i) => v.setInt32(9+4*i,n,true)); return b;
}
test("device calibration preserves exact signed units, bounds, flags and frame offsets", () => {
  const packet = encodeDeviceCalibration(record,321);
  assert.equal(Buffer.from(packet).toString('hex'), '43410102030041011c3202006ceeffff2efbffff37020000f8ffffff');
  const batch = new Uint8Array(58); batch.set(frame(),29);
  assert.deepEqual(parseDeviceCalibrationFrame(batch,29), { token:321,status:0,...record });
  assert.equal(decodeBinaryFrame(batch,29).kind,'device-calibration');
  const exported = createDeviceCalibrationBackup({...record, private:'secret', aimReference:{}});
  assert.deepEqual(readDeviceCalibrationBackup(JSON.parse(JSON.stringify(exported))),record);
  assert.ok(!JSON.stringify(exported).includes('secret'));
  for (const patch of [{profile:3},{flags:4},{flags:0},{values:[0,0,5001,0,0]}, {values:[NaN,0,0,0,0]}, {values:[0,0,0,0]}]) {
    assert.throws(() => validateDeviceCalibration({...record,...patch}));
  }
  assert.throws(() => readDeviceCalibrationBackup({...exported,units:'degrees'}));
  assert.throws(() => readDeviceCalibrationBackup({...exported,format:'archeryaimtrace-calibration'}));
  assert.equal(parseDeviceCalibrationFrame(frame(0)),null);
  assert.equal(parseDeviceCalibrationFrame(frame(1,6)),null);
  assert.equal(parseDeviceCalibrationFrame(frame().slice(1)),null);
  assert.deepEqual(validateDeviceCalibration({profile:2,flags:0,values:[0,0,0,0,0]}).flags,0);
});
test("BLE adapter sends binary calibration unchanged and emits dedicated reports", async () => {
  const bus=new EventBus(), adapter=new BleAdapter(bus), writes=[], reports=[];
  adapter.control={ writeValue:async bytes => writes.push(bytes) };
  bus.on('device-calibration',r=>reports.push(r));
  const packet=encodeDeviceCalibration(record,321);
  assert.equal(await adapter.sendControl(packet),true);
  assert.deepEqual(writes,[packet]);
  adapter._onValue({target:{value:new DataView(frame().buffer)}});
  assert.deepEqual(reports,[{token:321,status:0,...record}]);
});
function fixture(timeoutMs=100) {
  const store=createStore({connected:true,statusMode:'live'}),bus=new EventBus(),commands=[];
  const client=createDeviceCalibrationClient({store,bus,timeoutMs,sendControl:async c=>{commands.push(c);return true;}});
  const reply=(status=0,data=record,token)=>bus.emit('device-calibration',{
    token:token??(typeof commands.at(-1)==='string'?Number(commands.at(-1).split(':')[1]):new DataView(commands.at(-1).buffer).getUint16(6,true)),status,...data });
  return {store,bus,commands,client,reply};
}
test("read requires matching report; restore requires committed and identical values", async () => {
  const f=fixture(); let resolved=false;
  const read=f.client.read().then(r=>{resolved=true;return r;}); await Promise.resolve();
  f.reply(0,record,0); await Promise.resolve(); assert.equal(resolved,false);
  await assert.rejects(f.client.read(),/already/);
  f.reply(); assert.deepEqual(await read,record);
  const restore=f.client.restore(record); await Promise.resolve(); f.reply(1); assert.deepEqual(await restore,record);
  assert.ok(f.commands.at(-1) instanceof Uint8Array);
  const mismatch=f.client.restore(record);await Promise.resolve();f.reply(1,{...record,values:[0,0,0,0,0]});
  await assert.rejects(mismatch,/did not match/);
  const failed=f.client.restore(record);await Promise.resolve();f.reply(2);await assert.rejects(failed,/could not save/);
  const wrongProfile=f.client.restore(record);await Promise.resolve();f.reply(3);await assert.rejects(wrongProfile,/profile/);
  const busy=f.client.read();await Promise.resolve();f.reply(5);await assert.rejects(busy,/busy/);
});
test("missing support, disconnect and late old reports cannot confirm calibration", async () => {
  const f=fixture(15);
  await assert.rejects(f.client.read(),/No calibration confirmation/);
  const pending=f.client.restore(record);await Promise.resolve();const previous=f.commands.at(-1);
  f.store.set({connected:false});await assert.rejects(pending,/Connection changed/);
  f.store.set({connected:true});const next=f.client.read();await Promise.resolve();
  const oldToken=new DataView(previous.buffer).getUint16(6,true);
  f.reply(1,record,oldToken);f.reply();assert.deepEqual(await next,record);
  f.store.set({statusMode:'demo'});await assert.rejects(f.client.read(),/real sensor/);
  assert.equal(f.bus.handlers.get('device-calibration').size,0);
  assert.equal(f.bus.handlers.get('status').size,0);
});
