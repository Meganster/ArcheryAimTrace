import test from "node:test";
import assert from "node:assert/strict";
import { createTimedAimCapture, timedAimReadiness } from "../app/telemetry/timed-aim-capture.js";
import { projectAim } from "../app/telemetry/aim-projection.js";
const options = { distanceMeters:18,faceDiameterCm:40,horizontalSign:-1,verticalSign:1 };
function state(at=0, overrides={}) {
  return { connected:true,statusMode:'live',sample:{sequence:at,dtUs:20000},lastSampleReceivedAt:at,
    roll:0,pitch:0,yaw:0,aimAxesVerified:true,targetDistanceM:18,aimReverseHorizontal:true,
    cantOffset:12,pitchOffset:3,yawOffset:4,...overrides };
}
function draw(clock, overrides={}) {
  assert.equal(clock.start(state(0,overrides),options,0).phase,'draw');
  for(let t=20;t<5000;t+=20) assert.equal(clock.update(state(t,{...overrides,yaw:90,pitch:40}),t).phase,'draw');
  assert.equal(clock.update(state(5000,overrides),5000).phase,'hold');
}
test('timed center uses only the full 3-second hold, handles yaw wrap and keeps a level horizon under cant',()=>{
  const clock=createTimedAimCapture(); draw(clock);
  let result;
  for(let t=5020;t<=8000;t+=20) result=clock.update(state(t,{yaw:(t/20)%2?179:-179,roll:60}),t);
  assert.equal(result.phase,'done');assert.equal(result.count,150);
  const ref=result.reference;
  assert.ok(ref.forward[0]<-0.999999);assert.ok(Math.abs(ref.forward[1])<1e-10);
  assert.deepEqual(ref.up,[0,0,1]);assert.equal(ref.horizontalSign,-1);
  assert.deepEqual(ref.capture,{method:'timed-hold',drawMs:5000,holdMs:3000,sampleCount:150});
  const projected=projectAim({roll:60,pitch:0,yaw:180},ref);
  assert.ok(Math.abs(projected.xMeters)<1e-10 && Math.abs(projected.yMeters)<1e-10);
});
test('repeated store updates do not count as samples; delayed timers cannot fabricate a hold',()=>{
  const clock=createTimedAimCapture();draw(clock);
  const held=state(5020);
  for(let t=5020;t<=5500;t+=20) assert.equal(clock.update(held,t).count,1);
  assert.equal(clock.update(held,5540).phase,'cancelled');
  draw(clock);assert.equal(clock.update(state(8000),8000).phase,'cancelled');
  // Slowly delivered samples are rejected even if timers continue normally.
  draw(clock);let latest=state(5000), result;
  for(let t=5020;t<=8000;t+=20){if(t%400===0)latest=state(t);result=clock.update(latest,t);}
  assert.equal(result.phase,'cancelled');assert.match(result.reason,/Not enough/);
});
test('disconnect, review, axis changes, calibration and concurrent training cancel without replacing an existing center',()=>{
  const original={id:'keep-this-center'};
  for(const change of [{connected:false},{reviewMode:true},{aimAxesVerified:false},{targetDistanceM:30},
    {aimReverseVertical:true},{gyroCalibration:{status:1}},{deviceCalibrationBusy:true},
    {trainingActive:true},{manualRecordingActive:true},{aimReference:{id:'another'}},{cantOffset:20}]) {
    const clock=createTimedAimCapture();draw(clock,{aimReference:original});
    const result=clock.update(state(5020,{aimReference:original,...change}),5020);
    assert.equal(result.phase,'cancelled',JSON.stringify(change));assert.equal(original.id,'keep-this-center');
  }
  assert.equal(timedAimReadiness(state(0,{trainingActive:true}),0).ready,false);
  const clock=createTimedAimCapture();draw(clock);assert.equal(clock.cancel().phase,'cancelled');
  assert.equal(clock.update(state(8000),8000).phase,'cancelled');
});
test('a late draw cue starts a full hold at the actual cue time, and new captures reset the accumulator',()=>{
  const clock=createTimedAimCapture();clock.start(state(),options,0);
  for(let t=100;t<=4900;t+=100)clock.update(state(t),t);
  assert.equal(clock.update(state(5100),5100).phase,'hold');
  let result;
  for(let t=5120;t<=8080;t+=20)result=clock.update(state(t),t);
  assert.equal(result.phase,'hold');assert.equal(clock.update(state(8100),8100).phase,'done');
  assert.equal(clock.start(state(9000),options,9000).count,0);
});
