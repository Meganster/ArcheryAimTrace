import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{})});
try {
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const base=process.env.BASE_URL||'http://127.0.0.1:4180';
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');
  await page.route(`${base}/`,route=>route.fulfill({contentType:'text/html',body:html}));
  await page.goto(base);
  await page.evaluate(async()=>{
    document.querySelectorAll('.tab-view').forEach(e=>e.classList.add('hidden-view'));
    document.getElementById('tabSettings').classList.remove('hidden-view');
    document.getElementById('tabCalibration').classList.remove('hidden-view');
    const {createStore,EventBus}=await import('/app/core/store.js');
    const {mountTimedAimCapture}=await import('/app/ui/timed-aim-capture.js?v=aim-pipeline-170');
    let now=0,id=0;const timers=new Map(),cues=[],captured=[];
    Object.defineProperty(performance,'now',{value:()=>now});
    window.setInterval=(fn,ms)=>{const key=++id;timers.set(key,{fn,ms,next:now+ms});return key;};
    window.clearInterval=key=>timers.delete(key);
    window.AudioContext=class {
      constructor(){this.state='suspended';}get currentTime(){return now/1000;}
      async resume(){this.state='running';}
      createGain(){return {connect(){},disconnect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
      createOscillator(){return {frequency:{value:0},connect(){},disconnect(){},start(){cues.push({at:now,frequency:this.frequency.value});},stop(){this.onended?.();}};}
    };
    const original={id:'old-center'},store=createStore({connected:true,statusMode:'live',sample:{dtUs:20000},
      lastSampleReceivedAt:0,aimAxesVerified:true,roll:0,pitch:0,yaw:0,targetDistanceM:18,aimReference:original,
      cantOffset:10,pitchOffset:5,yawOffset:3}),bus=new EventBus();
    const el=Object.fromEntries([...document.querySelectorAll('[id]')].map(e=>[e.id,e]));
    mountTimedAimCapture({store,bus,el,onCapture:ref=>{captured.push(ref);store.set({aimReference:{...ref,id:'timed-center'}});}});
    window.fixture={store,bus,cues,captured,timers,
      advance(ms,send=true){const end=now+ms;while(now<end){now=Math.min(end,now+20);
        if(send)store.set({sample:{dtUs:20000},lastSampleReceivedAt:now,yaw:now<5000?60:0});
        for(const [key,t] of [...timers])if(timers.has(key)&&now>=t.next){t.next+=t.ms;t.fn();}
      }},
      reconnect(){store.set({connected:true,lastSampleReceivedAt:now,sample:{dtUs:20000},aimAxesVerified:true});}
    };
  });
  await page.locator('#timedCaptureAimBtn').click();
  await page.waitForFunction(()=>fixture.cues.length===1);
  assert.equal(await page.locator('#timedAimCountdown').textContent(),'Full draw · 5 s');
  await page.evaluate(()=>fixture.advance(5000));
  assert.equal(await page.locator('#timedAimCountdown').textContent(),'Hold · 3 s');
  assert.equal(await page.evaluate(()=>fixture.captured.length),0);
  await page.evaluate(()=>fixture.advance(3000));
  assert.match(await page.locator('#timedAimStatus').textContent(),/Center captured/);
  assert.deepEqual(await page.evaluate(()=>fixture.cues),[{at:0,frequency:440},{at:5000,frequency:880},{at:8000,frequency:660}]);
  assert.equal(await page.evaluate(()=>fixture.captured.length),1);
  assert.deepEqual(await page.evaluate(()=>fixture.captured[0].forward),[1,0,0]);
  assert.deepEqual(await page.evaluate(()=>[fixture.store.get().cantOffset,fixture.store.get().pitchOffset,fixture.store.get().yawOffset]),[10,5,3]);
  await page.locator('#timedCaptureAimBtn').click();await page.evaluate(()=>fixture.advance(6000));
  await page.locator('#cancelTimedAimBtn').click();await page.evaluate(()=>fixture.advance(3000));
  assert.equal(await page.evaluate(()=>fixture.captured.length),1);
  assert.equal(await page.evaluate(()=>fixture.store.get().aimReference.id),'timed-center');
  assert.equal(await page.evaluate(()=>fixture.timers.size),0);
  await page.locator('#timedCaptureAimBtn').click();await page.evaluate(()=>fixture.store.set({connected:false}));
  assert.equal(await page.evaluate(()=>fixture.store.get().aimCaptureActive),false);
  assert.equal(await page.locator('#timedCaptureAimBtn').isDisabled(),true);
  await page.evaluate(()=>fixture.reconnect());await page.locator('#timedCaptureAimBtn').click();
  await page.evaluate(()=>fixture.advance(600,false));
  assert.equal(await page.evaluate(()=>fixture.captured.length),1);
  assert.match(await page.locator('#timedAimStatus').textContent(),/data stopped/);
  await page.evaluate(()=>fixture.reconnect());await page.locator('#timedCaptureAimBtn').click();
  await page.evaluate(()=>fixture.bus.emit('shot',{stored:false}));
  assert.equal(await page.evaluate(()=>fixture.store.get().aimCaptureActive),false);
  await page.evaluate(()=>fixture.store.set({trainingActive:true}));
  assert.equal(await page.locator('#timedCaptureAimBtn').isDisabled(),true);
  assert.deepEqual(errors,[]);
  await page.close();
  // Exercise the actual app wiring with its ordinary Demo stream and real timers.
  const app=await browser.newPage({viewport:{width:390,height:844}});
  app.on('pageerror',e=>errors.push(e.message));await app.goto(base,{waitUntil:'networkidle'});
  await app.waitForFunction(()=>document.body.dataset.appBuild==='aim-pipeline-170');
  await app.locator('#navSettingsBtn').click();await app.locator('#navSettingsGeneralBtn').click();await app.locator('#demoBtn').click();
  await app.locator('#navCalibrationBtn').click();await app.locator('#aimAxesVerified').check();
  await app.locator('#timedCaptureAimBtn').click();
  assert.equal(await app.locator('#captureAimBtn').isDisabled(),true);
  assert.equal(await app.locator('#aimAxesVerified').isDisabled(),true);
  await app.waitForFunction(()=>document.getElementById('timedAimCountdown').textContent==='Hold · 3 s');
  const panel=app.locator('#timedCaptureAimBtn').locator('../..');
  const bounds=await panel.boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=391);
  await panel.screenshot({path:join(tmpdir(),'aimtrace-timed-center-mobile.png')});
  await app.waitForFunction(()=>document.getElementById('timedAimStatus').textContent.startsWith('Center captured'),null,{timeout:12000});
  assert.equal(await app.locator('#captureAimBtn').isDisabled(),false);
  assert.equal(await app.locator('#clearAimBtn').isDisabled(),false);
  await app.waitForFunction(()=>document.getElementById('aimStatus').textContent.startsWith('Relative aim active'));
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({timing:true,audioCues:true,averaging:true,offsetsKept:true,cancel:true,disconnect:true,missingData:true,shotAbort:true,fullApp:true,mobile:true,errors}));
} finally {await browser.close();}
