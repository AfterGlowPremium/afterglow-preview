const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('hero loop stays on the 2D renderer and can halt', () => {
  const app = read('app.js');
  assert.match(app, /HM\.twoD = true/);
  assert.match(app, /opt\.expo = HM\.expo/);
  assert.match(app, /HM\.halted/);
  assert.match(app, /stopHero/);
  assert.doesNotMatch(app, /FREEZE TEST/);
  assert.match(app, /heroMovie\(b\)/);
});

test('meter cache key rounds elevation to 0.5 degrees', () => {
  assert.match(read('photoreal.js'), /Math\.round\(\(P\.elev \|\| 0\) \* 2\) \/ 2/);
  assert.equal(Math.round((1.24 || 0) * 2) / 2, 1);
});

test('PhotoStage forwards expo and never binds WebGL to the visible canvas', () => {
  const ps = read('photostage.js');
  assert.match(ps, /\["w","h","fast","lq","scale","dprCap","expo"\]\.forEach/);
  assert.match(ps, /canvas\._glOff/);
  assert.match(ps, /function as2D/);
  assert.match(ps, /webglcontextlost|CONTEXT_LOST|falling back to 2D|using 2D sky/);
});

test('Photoreal handles context loss and does not cache a lost context', () => {
  const pr = read('photoreal.js');
  assert.match(pr, /webglcontextlost/);
  assert.match(pr, /webglcontextrestored/);
  assert.match(pr, /isContextLost\(\)/);
  assert.match(pr, /Photoreal\.dead/);
});

test('Preview.draw does not throw if the 2D context is missing', () => {
  assert.match(read('preview.js'), /if \(!ctx\)/);
});

test('Leaflet tap simulator off and drag reset present', () => {
  const app = read('app.js');
  assert.match(app, /tap: false/);
  assert.match(app, /resetDrag/);
});

test('localStorage eviction includes ag_frz snapshots', () => {
  assert.match(read('app.js'), /ag_frz:/);
  assert.match(read('model.js'), /setTimeout\(\(\) => \{ try \{ localStorage\.setItem\(key, js\)/);
});

test('build id is d28zzl', () => {
  assert.match(read('version.json'), /d28zzl/);
  assert.match(read('index.html'), /AG_BUILD = "d28zzl"/);
});

test('hero movie cannot swallow taps and the map uses pan touch-action', () => {
  const css = read('styles.css');
  assert.match(css, /\.hero-movie[\s,].*pointer-events:\s*none/);
  assert.match(css, /#map\{[^}]*touch-action:\s*pan-x pan-y/);
});

test('Photoreal caps DPR and canvas size on iOS', () => {
  const pr = read('photoreal.js');
  assert.match(pr, /isiOS/);
  assert.match(pr, /maxW = isiOS \? 960/);
  assert.match(pr, /dprCap = Math\.min\(P\.dprCap \|\| 2, isiOS \? 1\.25 : 2\)/);
});

test('d28zzl: exposure guard, black-frame net and offscreen-GL release are present (Preview)', () => {
  assert.match(read('photoreal.js'), /if \(!\(ex > 0\) \|\| !isFinite\(ex\)\) ex = /);
  assert.match(read('photoreal.js'), /if \(canvas\._relGL\) \{ canvas\._relGL = 0; return; \}/);
  assert.match(read('photostage.js'), /3D sky came out black/);
  assert.match(read('app.js'), /c\._glOff = null/);
});
