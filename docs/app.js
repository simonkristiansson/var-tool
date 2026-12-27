// VAR tool in the browser: calibrate the pitch, click players, get offside lines.
import * as g from './geometry.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const view = $('view');
const vctx = view.getContext('2d');
const loupeEl = $('loupe');
const lctx = loupeEl.getContext('2d');

const COL = { attacker: '#e62828', defender: '#1e8ce6', calib: '#ffdc00', onside: '#2fbf5b' };
const HIT_RADIUS = 14; // screen px
const JPEG_QUALITY = 0.9; // saved images: ~10x smaller than PNG, no visible loss

// ---- state -------------------------------------------------------------

const st = {
  mode: 'vp', // 'vp' (two lines parallel to the goal line) | 'rect' (box corners)
  box: 'penalty',
  calib: [],
  players: [], // {pt: [x, y], role: 'attacker' | 'defender'}
  nextRole: 'attacker',
  showCalib: true,
  loupe: true,
};

let frame = null; // canvas holding the current image
let W = 0;
let H = 0;
const vt = { s: 1, x: 0, y: 0, fitted: true }; // screen = image * s + (x, y), CSS px
let cursor = null; // image coords
let cursorScr = null;
let hover = null;
let drag = null;
let spaceDown = false;
const touches = new Map();
let pinch = null;

const calibrated = () => st.calib.length >= 4;
const other = (role) => (role === 'attacker' ? 'defender' : 'attacker');

function homography() {
  if (st.mode !== 'rect' || !calibrated()) return null;
  try {
    const [w, d] = g.RECTANGLES[st.box];
    return g.rectangleHomography(st.calib.slice(0, 4), w, d);
  } catch {
    return null;
  }
}

/** Function player point -> image line, or null when not (validly) calibrated. */
function lineFn() {
  if (!calibrated()) return null;
  try {
    if (st.mode === 'vp') {
      const vp = g.vanishingPoint(st.calib.slice(0, 2), st.calib.slice(2, 4));
      return (p) => g.offsideLineVP(vp, p);
    }
    const Hm = homography();
    return Hm ? (p) => g.offsideLineH(Hm, p) : null;
  } catch {
    return null;
  }
}

function measurement() {
  const Hm = homography();
  if (!Hm) return null;
  const xs = (role) => st.players.filter((p) => p.role === role).map((p) => g.toPitch(Hm, p.pt)[0]);
  const a = xs('attacker');
  const d = xs('defender');
  if (!a.length || !d.length) return null;
  const gap = Math.min(...d) - Math.min(...a); // both measured from the goal line
  if (!Number.isFinite(gap)) return null;
  return { gap, offside: gap > 0, cm: Math.abs(gap) * 100 };
}

function verdictText(m) {
  return `${m.offside ? 'OFFSIDE' : 'ONSIDE'}: attacker ${Math.round(m.cm)} cm ${m.offside ? 'beyond' : 'behind'} defender`;
}

function addPoint(pt) {
  if (!calibrated()) {
    st.calib.push(pt);
    return { kind: 'calib', idx: st.calib.length - 1 };
  }
  st.players.push({ pt, role: st.nextRole });
  st.nextRole = other(st.nextRole);
  return { kind: 'player', idx: st.players.length - 1 };
}

function movePoint(hit, pt) {
  if (hit.kind === 'calib') st.calib[hit.idx] = pt;
  else st.players[hit.idx].pt = pt;
}

function undo() {
  if (st.players.length) st.nextRole = st.players.pop().role;
  else st.calib.pop();
  redraw();
}

function resetPoints() {
  st.calib = [];
  st.players = [];
  st.nextRole = 'attacker';
  redraw();
}

function setMode(mode) {
  if (mode === st.mode) return;
  st.mode = mode;
  st.calib = [];
  redraw();
}

// ---- prompt ------------------------------------------------------------

function promptHTML() {
  if (!frame) return 'Open, drop or paste an image to start.';
  const n = st.calib.length;
  if (n < 4) {
    let steps;
    if (st.mode === 'vp') {
      steps = [
        '<b>Click a point on the goal line</b> (or any line parallel to it)',
        '<b>Click a second point far along the same line</b>',
        '<b>Click a point on another line parallel to the goal line</b> (18-yard or 6-yard line)',
        '<b>Click a second point on that line</b>',
      ];
    } else {
      const name = st.box === 'penalty' ? 'penalty area' : 'goal area';
      steps = [
        `<b>Click a ${name} corner on the goal line</b>`,
        `<b>Click the other ${name} corner on the goal line</b>`,
        `<b>Click the front corner in front of corner 2</b>`,
        `<b>Click the front corner in front of corner 1</b>`,
      ];
    }
    return `<span class="step">Calibrate ${n + 1}/4</span>${steps[n]}`;
  }
  if (!lineFn()) {
    return '<span class="warn">Those calibration points don\'t work together. Drag the yellow points or press R to start over.</span>';
  }
  const role = st.nextRole;
  const label = role === 'attacker' ? 'attacker' : 'second-last defender';
  return `<span class="step">Players</span><b>Click the grass under the ${label}'s furthest body part</b>
    · next:<span class="dot" style="background:${COL[role]}"></span>${role === 'attacker' ? 'Attacker' : 'Defender'}
    · drag points to adjust`;
}

// ---- drawing -----------------------------------------------------------

function seg(ctx, a, b) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
}

function dot(ctx, p, r, color, k) {
  ctx.beginPath();
  ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1.2 * k;
  ctx.strokeStyle = '#000b';
  ctx.stroke();
}

function label(ctx, text, x, y, size, color) {
  ctx.font = `600 ${size}px -apple-system, Segoe UI, Roboto, sans-serif`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = size / 4;
  ctx.strokeStyle = '#000';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function fullLine(ctx, line) {
  const s = g.clipLine(line, W, H);
  if (s) seg(ctx, s[0], s[1]);
}

/** Draw marks and lines in image coordinates. k = image px per screen px. */
function drawOverlay(ctx, k, forExport) {
  ctx.save();
  ctx.lineCap = 'round';
  const c = st.calib;

  if (st.showCalib && !forExport) {
    ctx.strokeStyle = COL.calib;
    ctx.lineWidth = 1.5 * k;
    if (st.mode === 'vp') {
      for (const [a, b] of [[0, 1], [2, 3]]) if (c.length > b) fullLine(ctx, g.lineThrough(c[a], c[b]));
    } else if (c.length > 1) {
      ctx.beginPath();
      ctx.moveTo(...c[0]);
      for (let i = 1; i < c.length; i++) ctx.lineTo(...c[i]);
      if (c.length === 4) ctx.closePath();
      ctx.stroke();
    }
  }

  const fn = lineFn();

  // Dashed preview of what the next click will do.
  if (!forExport && cursor && !drag && !hover && inside(cursor)) {
    ctx.save();
    ctx.setLineDash([7 * k, 6 * k]);
    ctx.lineWidth = 1.5 * k;
    ctx.globalAlpha = 0.85;
    const n = c.length;
    if (!calibrated()) {
      ctx.strokeStyle = COL.calib;
      if (st.mode === 'vp' && n % 2 === 1) fullLine(ctx, g.lineThrough(c[n - 1], cursor));
      if (st.mode === 'rect' && n > 0) {
        seg(ctx, c[n - 1], cursor);
        if (n === 3) seg(ctx, cursor, c[0]);
      }
    } else if (fn) {
      ctx.strokeStyle = COL[st.nextRole];
      ctx.lineWidth = 2 * k;
      fullLine(ctx, fn(cursor));
    }
    ctx.restore();
  }

  if (fn) {
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 3 * k;
    for (const p of st.players) {
      ctx.strokeStyle = COL[p.role];
      fullLine(ctx, fn(p.pt));
    }
    ctx.globalAlpha = 1;
    for (const p of st.players) dot(ctx, p.pt, 4.5 * k, COL[p.role], k);
  }

  if (st.showCalib && !forExport) {
    c.forEach((p, i) => {
      dot(ctx, p, 4 * k, COL.calib, k);
      label(ctx, String(i + 1), p[0] + 7 * k, p[1] - 7 * k, 13 * k, COL.calib);
    });
  }

  if (forExport && fn) {
    const m = measurement();
    if (m) {
      const size = Math.round(22 * k);
      ctx.font = `700 ${size}px -apple-system, Segoe UI, Roboto, sans-serif`;
      const txt = verdictText(m);
      const tw = ctx.measureText(txt).width;
      const pad = 10 * k;
      ctx.fillStyle = '#000b';
      ctx.fillRect(16 * k, H - 16 * k - size - 2 * pad, tw + 2 * pad, size + 2 * pad);
      ctx.fillStyle = m.offside ? COL.attacker : COL.onside;
      ctx.fillText(txt, 16 * k + pad, H - 16 * k - pad - size * 0.2);
    }
  }
  ctx.restore();
}

let raf = 0;
function redraw() {
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); });
}

function render() {
  const dpr = window.devicePixelRatio || 1;
  const cw = stage.clientWidth;
  const ch = stage.clientHeight;
  if (view.width !== Math.round(cw * dpr) || view.height !== Math.round(ch * dpr)) {
    view.width = Math.round(cw * dpr);
    view.height = Math.round(ch * dpr);
  }
  vctx.setTransform(1, 0, 0, 1, 0, 0);
  vctx.clearRect(0, 0, view.width, view.height);
  if (frame) {
    vctx.setTransform(dpr * vt.s, 0, 0, dpr * vt.s, dpr * vt.x, dpr * vt.y);
    vctx.imageSmoothingEnabled = vt.s < 3;
    vctx.drawImage(frame, 0, 0);
    drawOverlay(vctx, 1 / vt.s, false);
  }
  renderLoupe(dpr);
  updateUI();
}

function renderLoupe(dpr) {
  const show = frame && st.loupe && cursor && inside(cursor);
  loupeEl.hidden = !show;
  if (!show) return;
  const size = loupeEl.clientWidth;
  if (loupeEl.width !== Math.round(size * dpr)) {
    loupeEl.width = loupeEl.height = Math.round(size * dpr);
  }
  // Keep the loupe out from under the cursor.
  const r = stage.getBoundingClientRect();
  const nearRight = cursorScr && cursorScr[0] > r.width - size - 40 && cursorScr[1] > r.height - size - 40;
  loupeEl.classList.toggle('left', !!nearRight);

  const z = Math.max(4, vt.s * 3);
  lctx.setTransform(1, 0, 0, 1, 0, 0);
  lctx.fillStyle = '#000';
  lctx.fillRect(0, 0, loupeEl.width, loupeEl.height);
  const half = size / 2;
  lctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (half - cursor[0] * z), dpr * (half - cursor[1] * z));
  lctx.imageSmoothingEnabled = false;
  lctx.drawImage(frame, 0, 0);
  drawOverlay(lctx, 1 / z, false);
  lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  lctx.strokeStyle = '#fff';
  lctx.lineWidth = 1;
  const gap = 6;
  lctx.beginPath();
  lctx.moveTo(half, 0); lctx.lineTo(half, half - gap);
  lctx.moveTo(half, half + gap); lctx.lineTo(half, size);
  lctx.moveTo(0, half); lctx.lineTo(half - gap, half);
  lctx.moveTo(half + gap, half); lctx.lineTo(size, half);
  lctx.stroke();
}

let lastPrompt = '';
function updateUI() {
  const p = promptHTML();
  if (p !== lastPrompt) $('prompt').innerHTML = lastPrompt = p;

  for (const b of $('segMethod').children) b.classList.toggle('on', b.dataset.v === st.mode);
  for (const b of $('segBox').children) b.classList.toggle('on', b.dataset.v === st.box);
  for (const b of $('segRole').children) b.classList.toggle('on', b.dataset.v === st.nextRole);
  $('segBox').hidden = st.mode !== 'rect';
  $('btnUndo').disabled = !st.calib.length && !st.players.length;
  $('btnReset').disabled = $('btnUndo').disabled;
  $('btnMarks').textContent = st.showCalib ? 'Hide marks' : 'Show marks';
  $('btnSave').disabled = $('btnCopy').disabled = !frame;
  $('empty').hidden = !!frame;
  $('zoomCtl').hidden = !frame;

  const v = $('verdict');
  const m = lineFn() && measurement();
  v.hidden = !m;
  if (m) {
    v.className = m.offside ? 'off' : 'on';
    v.innerHTML = verdictText(m) + (m.cm < 10 ? '<small>too close to call</small>' : '');
  }

  view.className = drag?.pan ? 'grabbing' : spaceDown ? 'grab' : drag || hover ? 'move' : '';
}

// ---- view transform ----------------------------------------------------

const toImg = (sx, sy) => [(sx - vt.x) / vt.s, (sy - vt.y) / vt.s];
const inside = (p) => p[0] >= 0 && p[1] >= 0 && p[0] <= W && p[1] <= H;

function fit() {
  if (!frame) return;
  const cw = stage.clientWidth;
  const ch = stage.clientHeight;
  vt.s = Math.min(cw / W, ch / H) * 0.98;
  vt.x = (cw - W * vt.s) / 2;
  vt.y = (ch - H * vt.s) / 2;
  vt.fitted = true;
  redraw();
}

function zoomAt(sx, sy, f) {
  if (!frame) return;
  const min = Math.min(stage.clientWidth / W, stage.clientHeight / H) * 0.5;
  const ns = Math.min(40, Math.max(min, vt.s * f));
  vt.x = sx - (sx - vt.x) * (ns / vt.s);
  vt.y = sy - (sy - vt.y) * (ns / vt.s);
  vt.s = ns;
  vt.fitted = false;
  if (cursorScr) cursor = toImg(...cursorScr);
  redraw();
}

const zoomCenter = (f) => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, f);

function hitTest(sx, sy) {
  let best = null;
  let bd = HIT_RADIUS ** 2;
  const pts = st.players.map((p, i) => ({ kind: 'player', idx: i, p: p.pt }));
  if (st.showCalib) pts.push(...st.calib.map((p, i) => ({ kind: 'calib', idx: i, p })));
  for (const { kind, idx, p } of pts) {
    const d = (p[0] * vt.s + vt.x - sx) ** 2 + (p[1] * vt.s + vt.y - sy) ** 2;
    if (d <= bd) { best = { kind, idx }; bd = d; }
  }
  return best;
}

// ---- pointer input -----------------------------------------------------

function localXY(e) {
  const r = view.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

view.addEventListener('pointerdown', (e) => {
  if (!frame) return;
  const [sx, sy] = localXY(e);
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, [sx, sy]);
    if (touches.size === 2) {
      // Second finger: switch to pinch, drop the point the first finger started.
      if (drag && !drag.pan && drag.created) undo();
      drag = null;
      pinch = pinchState();
      return;
    }
  }
  view.setPointerCapture(e.pointerId);
  cursorScr = [sx, sy];
  cursor = toImg(sx, sy);
  if (e.button === 1 || e.button === 2 || spaceDown) {
    drag = { pan: true, sx, sy, x0: vt.x, y0: vt.y };
  } else if (e.button === 0) {
    const hit = hitTest(sx, sy);
    if (hit) drag = hit;
    else if (inside(cursor)) drag = { ...addPoint(cursor), created: true };
  }
  redraw();
});

view.addEventListener('pointermove', (e) => {
  const [sx, sy] = localXY(e);
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touches.set(e.pointerId, [sx, sy]);
    if (pinch && touches.size === 2) {
      const now = pinchState();
      zoomAt(pinch.mx, pinch.my, now.d / pinch.d);
      vt.x += now.mx - pinch.mx;
      vt.y += now.my - pinch.my;
      pinch = now;
      return;
    }
  }
  cursorScr = [sx, sy];
  cursor = toImg(sx, sy);
  if (drag?.pan) {
    vt.x = drag.x0 + sx - drag.sx;
    vt.y = drag.y0 + sy - drag.sy;
    vt.fitted = false;
    cursor = toImg(sx, sy);
  } else if (drag) {
    movePoint(drag, cursor);
  } else {
    hover = frame ? hitTest(sx, sy) : null;
  }
  redraw();
});

function endPointer(e) {
  touches.delete(e.pointerId);
  if (touches.size < 2) pinch = null;
  drag = null;
  if (e.pointerType === 'touch') { cursor = null; hover = null; }
  redraw();
}
view.addEventListener('pointerup', endPointer);
view.addEventListener('pointercancel', endPointer);
view.addEventListener('pointerleave', () => {
  if (!drag) { cursor = null; cursorScr = null; hover = null; redraw(); }
});
view.addEventListener('contextmenu', (e) => e.preventDefault());

function pinchState() {
  const [a, b] = [...touches.values()];
  return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
}

view.addEventListener('wheel', (e) => {
  if (!frame) return;
  e.preventDefault();
  const [sx, sy] = localXY(e);
  const unit = e.deltaMode === 1 ? 16 : 1;
  zoomAt(sx, sy, Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.002)));
}, { passive: false });

new ResizeObserver(() => (vt.fitted ? fit() : redraw())).observe(stage);

// ---- loading frames ----------------------------------------------------

function setImage(source, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(source, 0, 0, w, h);
  frame = c;
  W = w;
  H = h;
  resetPoints();
  fit();
  if (looksBlackedOut()) {
    toast('A large part of this frame is black. The video is probably DRM-protected, '
      + 'so screenshots of it come out black. Try another image of the moment.', true);
  }
}

function looksBlackedOut() {
  const w = 160;
  const h = Math.max(1, Math.round((w * H) / W));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(frame, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  let black = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 12) black++;
  return black / (w * h) > 0.35;
}

function loadFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const im = new Image();
  im.onload = () => {
    setImage(im, im.naturalWidth, im.naturalHeight);
    URL.revokeObjectURL(url);
  };
  im.onerror = () => {
    URL.revokeObjectURL(url);
    toast(`Couldn't open "${file.name || 'this file'}". Use a PNG or JPEG image.`, true);
  };
  im.src = url;
}

async function loadSample() {
  try {
    const r = await fetch('sample-frame.png');
    loadFile(new File([await r.blob()], 'sample-frame.png', { type: 'image/png' }));
  } catch {
    toast("Couldn't load the sample.", true);
  }
}

async function pasteFromClipboard() {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (type) {
        loadFile(new File([await item.getType(type)], 'clipboard', { type }));
        return;
      }
    }
    toast('No image on the clipboard. Take a screenshot to the clipboard first (⌘⌃⇧4 on a Mac).');
  } catch {
    toast('Press ⌘V (Ctrl+V) to paste.');
  }
}

document.addEventListener('paste', (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (file) {
    e.preventDefault();
    loadFile(file);
  } else if (e.clipboardData) {
    toast('No image on the clipboard.');
  }
});

let dragDepth = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; stage.classList.add('dragover'); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; stage.classList.remove('dragover'); } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  stage.classList.remove('dragover');
  loadFile(e.dataTransfer?.files?.[0]);
});

$('file').addEventListener('change', (e) => {
  loadFile(e.target.files[0]);
  e.target.value = '';
});
const openPicker = () => $('file').click();

// ---- output ------------------------------------------------------------

function exportCanvas() {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  x.drawImage(frame, 0, 0);
  drawOverlay(x, Math.max(1.5, W / 1000), true);
  return c;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `var-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`;
}

function save() {
  if (!frame) return;
  exportCanvas().toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = stamp();
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`Saved ${a.download} (${(blob.size / 1e6).toFixed(1)} MB)`);
  }, 'image/jpeg', JPEG_QUALITY);
}

async function copyResult() {
  if (!frame) return;
  try {
    const blob = new Promise((r) => exportCanvas().toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Copied to the clipboard.');
  } catch {
    toast("Couldn't copy in this browser. Use Save instead.", true);
  }
}

let toastTimer = 0;
function toast(msg, warn = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = warn ? 'warn' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, warn ? 9000 : 3000);
}

// ---- buttons and keys --------------------------------------------------

const help = (show) => { $('help').hidden = !show; };

$('btnOpen').onclick = openPicker;
$('eOpen').onclick = openPicker;
$('eSample').onclick = loadSample;
$('btnPaste').onclick = pasteFromClipboard;
$('btnUndo').onclick = undo;
$('btnReset').onclick = resetPoints;
$('btnMarks').onclick = () => { st.showCalib = !st.showCalib; redraw(); };
$('btnHelp').onclick = () => help(true);
$('btnSave').onclick = save;
$('btnCopy').onclick = copyResult;
$('zIn').onclick = () => zoomCenter(1.25);
$('zOut').onclick = () => zoomCenter(0.8);
$('zFit').onclick = fit;
$('segMethod').onclick = (e) => e.target.dataset.v && setMode(e.target.dataset.v);
$('segBox').onclick = (e) => { if (e.target.dataset.v) { st.box = e.target.dataset.v; redraw(); } };
$('segRole').onclick = (e) => { if (e.target.dataset.v) { st.nextRole = e.target.dataset.v; redraw(); } };

for (const m of document.querySelectorAll('.modal')) {
  m.addEventListener('click', (e) => {
    if (e.target === m || e.target.closest('[data-close]')) help(false);
  });
}

// Keep Space and letters for the canvas, not the last clicked button.
document.addEventListener('click', (e) => {
  if (e.target.closest('header, #zoomCtl, #empty')) e.target.closest('button')?.blur();
});

addEventListener('keydown', (e) => {
  if (e.target.closest?.('input[type=text], textarea')) return;
  const k = e.key.toLowerCase();

  if (!$('help').hidden) {
    if (k === 'escape' || k === 'h' || k === '?') help(false);
    return;
  }
  if (e.metaKey || e.ctrlKey) {
    const act = { z: undo, s: save, o: openPicker }[k];
    if (act) { e.preventDefault(); act(); }
    return;
  }
  if (e.altKey) return;
  if (k === ' ') {
    spaceDown = true;
    e.preventDefault();
    redraw();
    return;
  }
  const act = {
    m: () => setMode(st.mode === 'vp' ? 'rect' : 'vp'),
    b: () => { st.box = st.box === 'penalty' ? 'goal' : 'penalty'; },
    a: () => { st.nextRole = 'attacker'; },
    d: () => { st.nextRole = 'defender'; },
    z: undo,
    r: resetPoints,
    x: () => { st.showCalib = !st.showCalib; },
    l: () => { st.loupe = !st.loupe; },
    h: () => help(true),
    '?': () => help(true),
    s: save,
    o: openPicker,
    v: pasteFromClipboard,
    f: fit,
    0: fit,
    '+': () => zoomCenter(1.25),
    '=': () => zoomCenter(1.25),
    '-': () => zoomCenter(0.8),
    escape: () => { if (drag) drag = null; },
  }[k];
  if (act) {
    e.preventDefault();
    act();
    redraw();
  }
});
addEventListener('keyup', (e) => {
  if (e.key === ' ') { spaceDown = false; redraw(); }
});

redraw();
