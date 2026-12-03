// End-to-end check: node tests/e2e/e2e.js <baseUrl> [out.json]
// needs: npm i playwright (WebKit) and a Chrome/Chromium (CHROME=/usr/bin/google-chrome)
// Environments: WebKit iPhone 15 Pro, Chromium desktop, Chromium Pixel 7 (Android emulation)
// Scenarios: "normal" network, and "stall" = Open-Meteo + the Preview prefetch never answer (the "Reading the sky" worst case)
const { webkit, chromium, devices } = require('playwright');
const base = process.argv[2] || 'http://localhost:8767/index.html', outF = process.argv[3];
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const ENVS = [
  ['WebKit iPhone 15 Pro', () => webkit.launch(), devices['iPhone 15 Pro']],
  ['Chromium desktop', () => chromium.launch({ executablePath: CHROME }), { viewport: { width: 1280, height: 800 } }],
  ['Chromium Pixel 7 (Android)', () => chromium.launch({ executablePath: CHROME }), devices['Pixel 7']],
];
const IGNORE = /calib\.json|buoys\.json|marine-history|feedback-history|favicon|apple-touch|manifest|\b404\b|Failed to load resource|rum|carbonads|429|Too many|prefetch unavailable|snapshot|NOAA|ERR_FAILED|net::|Load request cancelled|CORS|blocked|aborted/i;
const T0 = Date.now(), step = m => process.stderr.write(((Date.now() - T0) / 1000).toFixed(1) + 's ' + m + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function run(envName, launch, dev, scenario) {
  const res = { env: envName, scenario, checks: {}, errors: [] }, ck = (k, v, note) => { res.checks[k] = v ? 'PASS' : 'FAIL' + (note ? ' (' + note + ')' : ''); };
  const b = await launch(); const ctx = await b.newContext({ ...dev, serviceWorkers: 'block' }); const p = await ctx.newPage();
  p.on('pageerror', e => res.errors.push('pageerror: ' + String(e.message || e).split('\n')[0]));
  p.on('console', m => { if (m.type() === 'error' && !IGNORE.test(m.text())) res.errors.push('console: ' + m.text().slice(0, 160)); });
  if (scenario === 'stall') {
    await ctx.route(/open-meteo\.com/, () => { });                              // never answers
    await ctx.route(/afterglowpremium\.github\.io\/afterglow-preview\/data\/snap/, () => { });   // prefetch never answers
  }
  step('const t0 = Date.now();');
  const t0 = Date.now();
  await p.goto(base + (base.includes('?') ? '&' : '?') + 'mode=sunset', { waitUntil: 'load', timeout: 60000 });
  let F; for (let i = 0; i < 60 && !(F = p.frames().find(f => /app\.html/.test(f.url()))); i++) await sleep(250);
  if (!F) { ck('app frame loads', false); await b.close(); return res; }
  const ev0 = F.evaluate.bind(F); let stalls = 0;   // a locked main thread must show up as a FAIL, not hang the run
  F.evaluate = (fn, a) => new Promise((ok, no) => { const t = setTimeout(() => { stalls++; res.mainThreadStalls = stalls; no(new Error('main thread unresponsive (evaluate >8 s)')); }, 8000); ev0(fn, a).then(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); no(e); }); });
  const st = () => F.evaluate(() => { const l = document.getElementById('loading'); return { done: !l || l.classList.contains('done'), msg: l ? (l.innerText || '').slice(0, 60) : '', mk: document.querySelectorAll('.leaflet-marker-icon').length }; }).catch(() => ({ done: false, mk: 0 }));
  let s; for (let i = 0; i < 90; i++) { s = await st(); if (s.done && s.mk > 50) break; await sleep(500); }
  step('res.readyMs = Date.now() - t0;');
  res.readyMs = Date.now() - t0;
  ck('"Reading the sky" cleared', s.done, s.msg); ck('map renders 92 spot pins', s.mk >= 90, 'markers=' + s.mk);
  ck('ready within 25 s', res.readyMs < 25000, res.readyMs + 'ms');
  res.updated = await F.evaluate(() => (document.getElementById('updated') || {}).innerText || '').catch(() => '');
  step('// map: pan, zoom, tap');
  // map: pan, zoom, tap
  const mapOk = await F.evaluate(() => !!window.__agMap); ck('map object', mapOk);
  const box = await F.evaluate(() => { const r = document.getElementById('map').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  const fr = await (await p.$('iframe#app')).boundingBox(); const ox = fr.x + box.x, oy = fr.y + box.y;
  const c0 = await F.evaluate(() => { const c = __agMap.getCenter(); return [c.lat, c.lng, __agMap.getZoom()]; });
  const mobile = !!dev.hasTouch;
  const cx = ox + box.w / 2, cy = oy + Math.min(box.h * 0.45, 300);
  if (mobile) {
    const lat0 = c0[0], lng0 = c0[1];
    const moved = async () => { const c1 = await F.evaluate(() => { const c = __agMap.getCenter(); return [c.lat, c.lng]; }); return Math.abs(c1[0] - lat0) + Math.abs(c1[1] - lng0) > 0.01; };
    if (envName.startsWith('Chromium')) {   // real CDP multi-touch
      const cdp = await ctx.newCDPSession(p), tm = ms => new Promise(r => setTimeout(r, ms));
      const T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
      await T('touchStart', [{ x: cx, y: cy }]); for (let i = 1; i <= 10; i++) { await T('touchMove', [{ x: cx - 15 * i, y: cy + 4 * i }]); await tm(16); } await T('touchEnd', []); await tm(600);
      ck('touch pan moves map', await moved());
      const z0 = await F.evaluate(() => __agMap.getZoom());
      await T('touchStart', [{ x: cx - 30, y: cy, id: 1 }, { x: cx + 30, y: cy, id: 2 }]); for (let i = 1; i <= 12; i++) { await T('touchMove', [{ x: cx - 30 - 8 * i, y: cy, id: 1 }, { x: cx + 30 + 8 * i, y: cy, id: 2 }]); await tm(16); } await T('touchEnd', []); await tm(900);
      const z1 = await F.evaluate(() => __agMap.getZoom()); ck('pinch zoom-in works', z1 > z0, z0 + '->' + z1);
      await T('touchStart', [{ x: cx - 110, y: cy, id: 1 }, { x: cx + 110, y: cy, id: 2 }]); for (let i = 1; i <= 12; i++) { await T('touchMove', [{ x: cx - 110 + 8 * i, y: cy, id: 1 }, { x: cx + 110 - 8 * i, y: cy, id: 2 }]); await tm(16); } await T('touchEnd', []); await tm(900);
      const z2 = await F.evaluate(() => __agMap.getZoom()); ck('pinch zoom-out works', z2 < z1, z1 + '->' + z2);
    } else {   // WebKit (Playwright cannot synthesize multi-touch there): mouse-drag pan through Leaflet's drag handler, programmatic zoom, real touchscreen tap below
      await p.mouse.move(cx, cy); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(cx - 15 * i, cy + 5 * i); await p.mouse.up(); await sleep(500);
      ck('drag pan moves map', await moved());
      const z0 = await F.evaluate(() => __agMap.getZoom()); await F.evaluate(() => __agMap.setZoom(__agMap.getZoom() + 1, { animate: false })); await sleep(300);
      ck('zoom changes (API; real pinch needs a device)', (await F.evaluate(() => __agMap.getZoom())) > z0);
      res.touchAction = await F.evaluate(() => getComputedStyle(document.getElementById('map')).touchAction); ck('map touch-action allows Leaflet pinch (none)', res.touchAction === 'none', res.touchAction);
    }
  } else {
    await p.mouse.move(cx, cy); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(cx - 20 * i, cy + 6 * i); await p.mouse.up(); await sleep(500);
    const c1 = await F.evaluate(() => { const c = __agMap.getCenter(); return [c.lat, c.lng]; }); ck('drag pan moves map', Math.abs(c1[0] - c0[0]) + Math.abs(c1[1] - c0[1]) > 0.01);
    const z0 = await F.evaluate(() => __agMap.getZoom()); await p.mouse.wheel(0, -400); await sleep(700); ck('wheel zoom works', (await F.evaluate(() => __agMap.getZoom())) !== z0);
  }
  step('// tap a spot pin');
  // tap a spot pin (spot select) -> detail opens with the sky canvas drawn
  await F.evaluate(() => __agMap.setView([36.99, -76.30], 9, { animate: false })); await sleep(800);
  const pin = await F.evaluate(() => { const els = [...document.querySelectorAll('.leaflet-marker-icon')].map(e => ({ r: e.getBoundingClientRect(), t: e.innerText, el: e })); const e = els.find(x => { if (!(x.r.width > 0 && x.r.x > 20 && x.r.y > 60 && x.r.x < innerWidth - 20 && x.r.y < innerHeight - 120)) return false; const q = document.elementFromPoint(x.r.x + x.r.width / 2, x.r.y + x.r.height / 2); return q && x.el.contains(q); }); return e ? { x: e.r.x + e.r.width / 2, y: e.r.y + e.r.height / 2 } : null; });
  ck('a pin is on screen', !!pin);
  if (pin) {
    const t1 = Date.now(); if (mobile) await p.touchscreen.tap(fr.x + pin.x, fr.y + pin.y); else await p.mouse.click(fr.x + pin.x, fr.y + pin.y);
    let opened = false; for (let i = 0; i < 40; i++) { opened = await F.evaluate(() => document.body.classList.contains('detail-open')); if (opened) break; await sleep(250); }
    ck('tap on pin selects spot (detail opens)', opened); res.tapMs = Date.now() - t1;
  }
  step('// sky + waves');
  // sky + waves: the detail canvas must have drawn pixels with real variation
  await sleep(2500);
  const px = await F.evaluate(() => { const cv = document.querySelector('#pv') || document.querySelector('.stage canvas'); if (!cv) return null; try { const g = document.createElement('canvas'); g.width = 32; g.height = 20; const x = g.getContext('2d'); x.drawImage(cv, 0, 0, 32, 20); const d = x.getImageData(0, 0, 32, 20).data; let mn = 255, mx = 0, sum = 0; for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; mn = Math.min(mn, l); mx = Math.max(mx, l); sum += l; } return { w: cv.width, h: cv.height, mn, mx, avg: sum / (d.length / 4), dead: !!(window.Photoreal && Photoreal.dead), surf: !!(window.PhotoStage && PhotoStage.last && PhotoStage.last.surf) }; } catch (e) { return { err: String(e) }; } });
  res.sky = px; ck('sky canvas drawn (not blank/white)', px && !px.err && px.mx - px.mn > 20 && px.avg < 240 && px.avg > 3, JSON.stringify(px));
  const water = await F.evaluate(() => { const cv = document.querySelector('#pv'); if (!cv) return null; const g = document.createElement('canvas'); g.width = 32; g.height = 40; const x = g.getContext('2d'); x.drawImage(cv, 0, 0, 32, 40); const d = x.getImageData(0, 24, 32, 16).data; let mn = 255, mx = 0; for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; mn = Math.min(mn, l); mx = Math.max(mx, l); } return mx - mn; });
  ck('water/foreground rendered (texture in lower band)', water > 8, 'range=' + water);
  // d28zzl: the sky must not go black — sample the sky canvas over ~6 s of animation, then after a touch on the map/page
  const lum = () => F.evaluate(() => { const cv = document.querySelector('#pv'); if (!cv) return -1; const g = document.createElement('canvas'); g.width = 24; g.height = 12; const x = g.getContext('2d'); x.drawImage(cv, 0, 0, 24, 12); const d = x.getImageData(0, 0, 24, 6).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; }).catch(() => -2);
  const samples = []; for (let i = 0; i < 6; i++) { samples.push(await lum()); await sleep(1000); }
  await F.evaluate(() => { const b = document.querySelector('#pv-play') || document.querySelector('.play'); if (b) b.click(); }).catch(() => { }); await sleep(2500); samples.push(await lum());
  const cvb = await F.evaluate(() => { const c = document.querySelector('#pv'); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height * .3, 80) }; }).catch(() => null);
  if (cvb) { if (mobile) await p.touchscreen.tap(fr.x + cvb.x, fr.y + cvb.y).catch(() => { }); else await p.mouse.click(fr.x + cvb.x, fr.y + cvb.y).catch(() => { }); }   // touch ON the sky canvas
  await sleep(1200); samples.push(await lum()); await sleep(1500); samples.push(await lum());
  res.skySamples = samples.map(v => Math.round(v)); ck('sky not black during animation / after touch (mean luma > 12 on every sample, canvas present)', samples.length >= 8 && samples.every(v => v > 12), JSON.stringify(res.skySamples));
  const fsOk = await F.evaluate(() => !!(window.Photoreal || window.Preview)); ck('renderer loaded', fsOk);
  ck('main thread never locked (every evaluate answered <8 s)', !res.mainThreadStalls, res.mainThreadStalls);
  ck('no console/page errors', res.errors.length === 0, res.errors.slice(0, 3).join(' | '));
  await p.screenshot({ path: `/workspace/freeze-fix/e2e-${envName.replace(/\W+/g, '_')}-${scenario}.png` });
  await b.close(); return res;
}
(async () => {
  const all = []; const only = process.env.ONLY;
  for (const sc of ['normal', 'stall']) for (const [n, l, d] of ENVS) { if (only && !n.includes(only)) continue; try { const r = await Promise.race([run(n, l, d, sc), new Promise((_, no) => setTimeout(() => no(new Error('scenario exceeded 200 s')), 200000)).catch(e => { throw e; })]); all.push(r); console.log(JSON.stringify(r)); } catch (e) { const r = { env: n, scenario: sc, fatal: String(e).slice(0, 300) }; all.push(r); console.log(JSON.stringify(r)); } }
  if (outF) require('fs').writeFileSync(outF, JSON.stringify(all, null, 1));
  const fails = all.filter(r => r.fatal || Object.values(r.checks || {}).some(v => v.startsWith('FAIL')));
  console.log('\nSUMMARY', all.length - fails.length + '/' + all.length, 'env-scenarios fully passing'); process.exit(fails.length ? 1 : 0);
})();
