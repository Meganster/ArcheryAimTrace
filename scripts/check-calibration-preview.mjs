import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
  ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}),
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' });
  // Serve the checkout in memory so CI needs neither a CDN nor a local web server.
  const origin = process.env.BASE_URL || 'http://127.0.0.1:4180';
  const three = JSON.parse(await readFile(new URL('../node_modules/three/package.json', import.meta.url)));
  const cdn = `https://esm.sh/three@${three.version}`;
  const threeModule = '/node_modules/three/build/three.module.js';
  const imports = { three: threeModule, [cdn]: threeModule, [cdn + '/']: '/node_modules/three/' };
  const types = { js: 'text/javascript', css: 'text/css', html: 'text/html', glb: 'model/gltf-binary',
    json: 'application/json', png: 'image/png', ico: 'image/x-icon' };
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(origin).origin) return route.abort();
    const file = url.pathname === '/' ? '/index.html' : url.pathname;
    if (process.env.BASE_URL && !file.startsWith('/node_modules/') && file !== '/index.html') {
      return route.continue();
    }
    if (!/^\/(app\/|node_modules\/three\/|Blender\/|[\w.-]+$)/.test(file)) return route.abort();
    const contentType = types[file.split('.').at(-1)];
    if (!contentType) return route.abort();
    const data = await readFile(new URL('..' + file, import.meta.url));
    const body = file === '/index.html'
      ? data.toString().replace('<head>', `<head><script type="importmap">${JSON.stringify({imports})}</script>`)
      : data;
    await route.fulfill({ contentType, body });
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Expose only this isolated browser's store so live and recorded attitudes can
  // deliberately disagree; no test hooks are added to the production app.
  const source = await readFile(new URL('../app/core/store.js', import.meta.url), 'utf8');
  const needle = 'return {\n    get: () => state,';
  assert.ok(source.includes(needle));
  await page.route('**/app/core/store.js*', route => route.fulfill({
    contentType: 'application/javascript', body: source.replace(needle, 'return globalThis.__calibrationTestStore = {\n    get: () => state,'),
  }));
  // Observe the real scene and camera after rendering, without production test hooks.
  const model = await readFile(new URL('../app/ui/bow-3d.js', import.meta.url), 'utf8');
  const render = 'renderer.render(scene, camera);';
  assert.ok(model.includes(render));
  await page.route('**/app/ui/bow-3d.js*', route => route.fulfill({
    contentType: 'application/javascript', body: model.replaceAll(render, `${render}
      (window.__modelViews ||= {})[canvas.id] = () => {
        const upper = bow.getObjectByName('Top_Cam');
        const lower = bow.getObjectByName('Bottom_Cam');
        if (!upper || !lower) throw new Error('Cannot verify the vertical axis of the loaded GLB');
        const top = upper.getWorldPosition(new THREE.Vector3());
        const bottom = lower.getWorldPosition(new THREE.Vector3());
        const axis = top.clone().sub(bottom).normalize();
        const screen = top.project(camera);
        return { x: screen.x, depth: screen.z, top: axis.toArray(), source: bow.userData.modelSource };
      };`),
  }));
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.locator('#navSettingsBtn').click();
  await page.locator('#navCalibrationBtn').click();
  await page.waitForFunction(() => {
    const c = document.getElementById('calibrationOrientationCanvas');
    return c.width > 300 && c.height > 200 && c.getContext('webgl2');
  });
  await page.evaluate(() => globalThis.__calibrationTestStore.set({
    roll: 20, pitch: 10, yaw: -40, cantOffset: 5, pitchOffset: 2, yawOffset: 10,
    levelRange: 30, levelTolerance: 2, reviewMode: true, replayProgress: 1,
    reviewTrace: [{ roll: -70, pitch: -30, yaw: 95 }],
  }));
  const read = id => page.locator(`#${id}`).textContent();
  assert.equal(await read('calibrationOrientationRollValue'), '15.0');
  assert.equal(await read('calibrationOrientationPitchValue'), '8.0');
  assert.equal(await read('calibrationOrientationYawValue'), '-50.0');
  assert.equal(await read('calibrationCantValue'), '15.0');
  assert.equal(await read('calibrationLevelAlertText'), 'right cant');
  assert.equal(await read('orientationRollValue'), '-75.0', 'Dashboard still reviews the recorded pose');
  const bubbleRight = await page.locator('#calibrationLevelBubble').evaluate(e => parseFloat(e.style.left));
  assert.equal(bubbleRight, 71);
  await page.evaluate(() => globalThis.__calibrationTestStore.set({ cantOffset: 20, pitchOffset: 10, yawOffset: -40 }));
  for (const id of ['calibrationOrientationRollValue', 'calibrationOrientationPitchValue', 'calibrationOrientationYawValue', 'calibrationCantValue']) {
    assert.equal(await read(id), '0.0', 'zero immediately updates both calibration displays');
  }
  assert.equal(await read('calibrationLevelAlertText'), 'Level');
  await page.evaluate(() => globalThis.__calibrationTestStore.set({ reviewMode: false, reviewTrace: null }));
  // Exercise the same import and reload path as a real browser backup.
  const backup = await page.evaluate(async () => {
    const { createCalibrationBackup } = await import('/app/ui/calibration-backup.js?v=' + document.body.dataset.appBuild);
    return createCalibrationBackup(globalThis.__calibrationTestStore.get());
  });
  const restored = { cantOffset: 12, pitchOffset: -6, yawOffset: 35, modelInvertRoll: false,
    modelInvertPitch: false, modelSwapRollPitch: false, modelIgnoreYaw: false, viewRoll: 0 };
  Object.assign(backup.settings, restored);
  page.once('dialog', dialog => dialog.accept());
  const reload = page.waitForEvent('framenavigated', frame => frame === page.mainFrame());
  await page.locator('#importCalibrationInput').setInputFiles({
    name: 'test-display.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  });
  await reload;
  await page.waitForFunction(() => !!document.body?.dataset.appBuild);
  await page.locator('#navSettingsBtn').click();
  await page.locator('#navCalibrationBtn').click();
  const pose = async (canvas, roll, pitch, yaw = 0) => {
    await page.waitForFunction(id => !!window.__modelViews?.[id], canvas);
    return page.evaluate(async ({canvas, roll, pitch, yaw}) => {
      globalThis.__calibrationTestStore.set({ roll: 12 + roll, pitch: -6 + pitch, yaw: 35 + yaw });
      for (let i = 0; i < 28; i++) await new Promise(requestAnimationFrame);
      return window.__modelViews[canvas]();
    }, {canvas, roll, pitch, yaw});
  };
  const checkDirections = async canvas => {
    const zero = await pose(canvas, 0, 0);
    assert.equal(zero.source, 'Blender/BowModel.glb');
    const right = await pose(canvas, 20, 0);
    assert.ok(right.x > zero.x + 0.02, canvas + ' positive cant must lean right on screen');
    const left = await pose(canvas, -20, 0);
    assert.ok(left.x < zero.x - 0.02, canvas + ' negative cant must lean left on screen');
    const away = await pose(canvas, 0, 20);
    assert.ok(away.depth > zero.depth + 0.0002, canvas + ' forward tilt must recede from camera');
    const toward = await pose(canvas, 0, -20);
    assert.ok(toward.depth < zero.depth - 0.0002, canvas + ' reverse tilt must approach camera');
    const turned = await pose(canvas, 20, 0, 90);
    assert.ok(turned.top[0] < -0.25, canvas + ' local roll axis follows heading');
    const opposite = await pose(canvas, 20, 0, -90);
    assert.ok(opposite.top[0] > 0.25, canvas + ' local roll must follow the opposite heading');
  };
  // Confirm the import actually populated the expected offsets and display flags.
  const actual = await page.evaluate(keys => Object.fromEntries(keys.map(key =>
    [key, globalThis.__calibrationTestStore.get()[key]])), Object.keys(restored));
  assert.deepEqual(actual, restored);
  await checkDirections('calibrationOrientationCanvas');
  await checkDirections('mountOrientationCanvas');
  await page.locator('#modelInvertRollToggle').check();
  await page.locator('#modelInvertPitchToggle').check();
  assert.ok((await pose('calibrationOrientationCanvas', 20, 0)).x < -0.02);
  assert.ok((await pose('calibrationOrientationCanvas', 0, 20)).top[0] > 0.25);
  assert.equal(await read('calibrationOrientationPitchValue'), '20.0');
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('#navSettingsBtn').click();
  await page.locator('#navCalibrationBtn').click();
  assert.ok((await pose('calibrationOrientationCanvas', 20, 0)).x < -0.02);
  assert.ok((await pose('calibrationOrientationCanvas', 0, 20)).top[0] > 0.25);
  assert.ok(await page.locator('#modelInvertRollToggle').isChecked());
  assert.ok(await page.locator('#modelInvertPitchToggle').isChecked());
  await page.locator('#modelInvertRollToggle').uncheck();
  await page.locator('#modelInvertPitchToggle').uncheck();
  await page.locator('#navDashboardBtn').click();
  await checkDirections('orientationCanvas');
  await page.locator('#navSettingsBtn').click();
  await page.locator('#navSettingsGeneralBtn').click();
  await page.locator('#demoBtn').click();
  await page.locator('#navCalibrationBtn').click();
  const before = await read('calibrationOrientationPitchValue');
  await page.waitForFunction(before => document.getElementById('calibrationOrientationPitchValue').textContent !== before, before);
  assert.ok(await page.evaluate(() => Math.abs(Number(document.getElementById('cantValue').textContent) - Number(document.getElementById('calibrationCantValue').textContent)) <= 0.1), 'live cant agrees with Dashboard');
  assert.ok(await page.evaluate(() => document.getElementById('calibrationOrientationPitchValue').textContent === document.getElementById('orientationPitchValue').textContent));
  // Demo deliberately disables device-zero commands; offset response was checked above.
  assert.ok(await page.locator('#zeroBtn').isDisabled());
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(tmpdir(), 'archeryaimtrace-calibration-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'mobile preview fits');
  assert.ok(await page.locator('#calibrationOrientationCanvas').isVisible());
  await page.screenshot({ path: join(tmpdir(), 'archeryaimtrace-calibration-mobile.png') });
  await page.locator('#navDashboardBtn').click();
  assert.ok(await page.locator('#orientationCanvas').isVisible());
  await page.locator('#navSettingsBtn').click();
  assert.ok(await page.locator('#calibrationOrientationCanvas').isVisible());
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ projectedDirectionsAfterImport: true, livePreview: true, reviewIsolation: true, zeroOffsets: true, cantMatchesDashboard: true, mobile: true, errors }));
} finally { await browser.close(); }
