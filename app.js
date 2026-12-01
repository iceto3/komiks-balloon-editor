/* Редактор за балончета, История 3, Сцена 1 */
const W = 1280, H = 720;
const FS = 50, LH = 54, PADX = 30, PADY = 20, TW = 21, TLEN = 58;
const MAX_TAIL = 70;
const STORAGE_KEY = "komiks-balloon-editor-ist3-sc1-v1";
const DEFAULTS = window.EDITOR_DEFAULTS;
const PANEL_IDS = Object.keys(DEFAULTS.panels);

const $ = (id) => document.getElementById(id);
const panelImg = $("panelImg");
const canvas = $("overlay");
const ctx = canvas.getContext("2d");
const handlesEl = $("handles");
const stageEl = $("stage");
const thumbsEl = $("thumbs");
const inspector = $("inspector");
const textInput = $("textInput");
const speakerInput = $("speakerInput");
const kindSelect = $("kindSelect");

let state = loadState();
let current = 0; // 0..11
let selectedId = null;
let drag = null;
let lastTap = { t: 0, id: null };
let images = {};
let fontReady = false;

function deepClone(x) { return JSON.parse(JSON.stringify(x)); }

function defaultPanel(key) {
  return deepClone(DEFAULTS.panels[key]).map((b) => ({
    ...b,
    box: b.box.slice(),
    tail: b.tail ? b.tail.slice() : null,
    toward: b.toward ? b.toward.slice() : null,
  }));
}

function loadState() {
  const blank = {};
  for (const k of PANEL_IDS) blank[k] = defaultPanel(k);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return blank;
    const saved = JSON.parse(raw);
    if (!saved || !saved.panels) return blank;
    for (const k of PANEL_IDS) {
      if (Array.isArray(saved.panels[k]) && saved.panels[k].length) {
        blank[k] = saved.panels[k];
      }
    }
    return blank;
  } catch (e) {
    return blank;
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, panels: state }));
  } catch (e) { /* quota / private mode */ }
}

function panelKey(i) { return PANEL_IDS[i]; }
function balloons() { return state[panelKey(current)]; }

function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2200);
}

function confirmReset() {
  return new Promise((resolve) => {
    const modal = $("modal");
    $("modalText").textContent =
      "Да върна ли балончетата на този кадър към началото? Промените по него ще се изгубят.";
    modal.classList.add("open");
    const done = (v) => {
      modal.classList.remove("open");
      $("modalOk").onclick = null;
      $("modalCancel").onclick = null;
      resolve(v);
    };
    $("modalOk").onclick = () => done(true);
    $("modalCancel").onclick = () => done(false);
  });
}

/* ---------- geometry ---------- */
function boxCenter(box) {
  return [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
}
function boxRadii(box) {
  return [Math.max((box[2] - box[0]) / 2, 1), Math.max((box[3] - box[1]) / 2, 1)];
}

function squirclePts(cx, cy, rx, ry, p, seed, amp, n) {
  p = p || 4;
  seed = seed == null ? 2 : seed;
  amp = amp == null ? 0.05 : amp;
  n = n || 72;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const ca = Math.cos(a), sa = Math.sin(a);
    const ax = Math.pow(Math.abs(ca), 2 / p) * (ca >= 0 ? 1 : -1);
    const ay = Math.pow(Math.abs(sa), 2 / p) * (sa >= 0 ? 1 : -1);
    const w = 1 + amp * Math.sin(3 * a + seed) + amp * 0.4 * Math.sin(5 * a + seed * 1.5);
    pts.push([cx + ax * rx * w, cy + ay * ry * w]);
  }
  return pts;
}

function electricPts(cx, cy, rx, ry, seed) {
  const n = 56, zig = 5, p = 4.4;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const ca = Math.cos(a), sa = Math.sin(a);
    const ax = Math.pow(Math.abs(ca), 2 / p) * (ca >= 0 ? 1 : -1);
    const ay = Math.pow(Math.abs(sa), 2 / p) * (sa >= 0 ? 1 : -1);
    const bump = i % 2 ? zig : 0;
    const w = 1 + 0.02 * Math.sin(3 * a + seed);
    pts.push([cx + ax * (rx + bump) * w, cy + ay * (ry + bump) * w]);
  }
  return pts;
}

function edgeAndTip(cx, cy, rx, ry, tx, ty, length, p) {
  p = p || 4;
  length = length == null ? TLEN : length;
  const dx = tx - cx, dy = ty - cy;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = dx / dist, ny = dy / dist;
  let t = 1 / Math.pow(Math.pow(Math.abs(dx) / Math.max(rx, 1), p) + Math.pow(Math.abs(dy) / Math.max(ry, 1), p), 1 / p);
  if (p !== 2) t *= 0.95;
  const ex = cx + dx * t, ey = cy + dy * t;
  const rem = Math.max(dist - Math.hypot(ex - cx, ey - cy), 1);
  const used = Math.min(Math.max(length, 12), rem * 0.5, MAX_TAIL);
  return { ex, ey, tipx: ex + nx * used, tipy: ey + ny * used, nx, ny, used };
}

function tipFromToward(box, toward, kind) {
  const [cx, cy] = boxCenter(box);
  const [rx, ry] = boxRadii(box);
  const p = kind === "radio" ? 4.4 : 4;
  return edgeAndTip(cx, cy, rx, ry, toward[0], toward[1], TLEN, p);
}

function edgeToward(cx, cy, rx, ry, tx, ty, p) {
  p = p || 4;
  const dx = tx - cx, dy = ty - cy;
  const dist = Math.hypot(dx, dy) || 1;
  let t = 1 / Math.pow(Math.pow(Math.abs(dx) / Math.max(rx, 1), p) + Math.pow(Math.abs(dy) / Math.max(ry, 1), p), 1 / p);
  if (p !== 2) t *= 0.95;
  return { ex: cx + dx * t, ey: cy + dy * t, nx: dx / dist, ny: dy / dist };
}

function lightningPoly(ex, ey, tipx, tipy, baseW) {
  const dx = tipx - ex, dy = tipy - ey;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = dx / dist, ny = dy / dist;
  const px = -ny, py = nx;
  const n = 5, amp = 11;
  const left = [], right = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const zig = i === 0 || i === n ? 0 : (i % 2 ? amp : -amp);
    const x = ex + nx * dist * t + px * zig;
    const y = ey + ny * dist * t + py * zig;
    const ww = baseW * (1 - 0.72 * t);
    left.push([x + px * ww, y + py * ww]);
    right.push([x - px * ww, y - py * ww]);
  }
  return left.concat(right.reverse());
}

function pointInPoly(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    const inter = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (inter) inside = !inside;
  }
  return inside;
}

function balloonPts(b) {
  const [cx, cy] = boxCenter(b.box);
  const [rx, ry] = boxRadii(b.box);
  if (b.kind === "radio") return electricPts(cx, cy, rx, ry, b.seed || 1.6);
  return squirclePts(cx, cy, rx, ry, 4, b.seed || 2, 0.05, 72);
}

/* ---------- text ---------- */
function fontSpec(b, size) {
  const italic = b.kind === "radio" ? "italic " : "";
  return italic + "700 " + size + "px \"Roboto Condensed\"";
}

function lineHeightFor(b, lines) {
  const boxH = b.box[3] - b.box[1];
  const n = Math.max(lines.length, 1);
  const available = Math.max(boxH - 6, FS);
  const fit = available / n;
  return Math.min(LH, Math.max(FS, fit));
}

function wrapText(text, maxWidth, b, size, c) {
  c = c || ctx;
  c.font = fontSpec(b, size);
  const paras = String(text || "").split("\n");
  const lines = [];
  for (const p of paras) {
    const words = p.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(""); continue; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const trial = line + " " + words[i];
      if (c.measureText(trial).width <= maxWidth) line = trial;
      else { lines.push(line); line = words[i]; }
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
}

function drawLines(c, cx, cy, lines, b, fs, lh) {
  c.font = fontSpec(b, fs);
  c.fillStyle = "#000";
  c.textAlign = "center";
  c.textBaseline = "top";
  const tot = lh * lines.length;
  let y = cy - tot / 2 + (lh - fs) / 2 - 1;
  for (const L of lines) {
    c.fillText(L, cx, y);
    y += lh;
  }
}

/* ---------- draw ---------- */
function pathPts(c, pts) {
  c.beginPath();
  pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]));
  c.closePath();
}

function strokeFill(c, lineW) {
  c.fillStyle = "#fff";
  c.strokeStyle = "#000";
  c.lineWidth = lineW || 3;
  c.lineJoin = "round";
  c.lineCap = "round";
  c.fill();
  c.stroke();
}

function hideJoin(c, cx, cy, ex, ey, tipx, tipy, px, py, tw) {
  const inn = 0.82;
  const iex = cx + (ex - cx) * inn, iey = cy + (ey - cy) * inn;
  const mid = [ex * 0.35 + tipx * 0.65, ey * 0.35 + tipy * 0.65];
  const tw2 = Math.max(tw - 3, 6);
  c.beginPath();
  c.moveTo(iex + px * tw2, iey + py * tw2);
  c.lineTo(iex - px * tw2, iey - py * tw2);
  c.lineTo(mid[0], mid[1]);
  c.closePath();
  c.fillStyle = "#fff";
  c.fill();
}

function showTail(b) {
  return b.hasTail !== false && b.kind !== "none" && b.tail && b.tail.length === 2;
}

function drawTail(c, b, lineW) {
  if (!showTail(b)) return;
  const [cx, cy] = boxCenter(b.box);
  const [rx, ry] = boxRadii(b.box);
  const p = b.kind === "radio" ? 4.4 : 4;
  const { ex, ey, nx, ny } = edgeToward(cx, cy, rx, ry, b.tail[0], b.tail[1], p);
  const tipx = b.tail[0], tipy = b.tail[1];
  const px = -ny, py = nx;
  if (b.kind === "radio") {
    const poly = lightningPoly(ex, ey, tipx, tipy, 18);
    pathPts(c, poly);
    strokeFill(c, lineW);
    hideJoin(c, cx, cy, ex, ey, tipx, tipy, px, py, 18);
  } else {
    c.beginPath();
    c.moveTo(ex + px * TW, ey + py * TW);
    c.lineTo(ex - px * TW, ey - py * TW);
    c.lineTo(tipx, tipy);
    c.closePath();
    strokeFill(c, lineW);
    hideJoin(c, cx, cy, ex, ey, tipx, tipy, px, py, TW);
  }
}

function drawBody(c, b, lineW) {
  pathPts(c, balloonPts(b));
  strokeFill(c, lineW);
}

function drawConnector(c, a, b, lineW) {
  const [ax, ay] = boxCenter(a.box), [arx, ary] = boxRadii(a.box);
  const [bx, by] = boxCenter(b.box), [brx, bry] = boxRadii(b.box);
  const ea = edgeToward(ax, ay, arx, ary, bx, by, 4);
  const eb = edgeToward(bx, by, brx, bry, ax, ay, 4);
  const dx = eb.ex - ea.ex, dy = eb.ey - ea.ey;
  const dist = Math.hypot(dx, dy) || 1;
  const px = -dy / dist, py = dx / dist;
  const w = 8;
  c.beginPath();
  c.moveTo(ea.ex + px * w, ea.ey + py * w);
  c.lineTo(ea.ex - px * w, ea.ey - py * w);
  c.lineTo(eb.ex - px * w, eb.ey - py * w);
  c.lineTo(eb.ex + px * w, eb.ey + py * w);
  c.closePath();
  strokeFill(c, lineW);
}

function drawBalloonSet(c, list, opts) {
  opts = opts || {};
  const lineW = opts.lineW || 3;
  const drawnJoins = new Set();
  for (const b of list) {
    if (b.join && !drawnJoins.has(b.id + ":" + b.join) && !drawnJoins.has(b.join + ":" + b.id)) {
      const other = list.find((x) => x.id === b.join);
      if (other) {
        drawConnector(c, b, other, lineW);
        drawnJoins.add(b.id + ":" + b.join);
      }
    }
  }
  for (const b of list) {
    drawTail(c, b, lineW);
    drawBody(c, b, lineW);
    hideJoinAfter(c, b);
    const [cx, cy] = boxCenter(b.box);
    const maxW = Math.max(b.box[2] - b.box[0] - 20, 40);
    const lines = wrapText(b.text, maxW, b, FS, c);
    const lh = lineHeightFor(b, lines);
    drawLines(c, cx, cy, lines, b, FS, lh);
  }
}

function hideJoinAfter(c, b) {
  if (!showTail(b)) return;
  const [cx, cy] = boxCenter(b.box);
  const [rx, ry] = boxRadii(b.box);
  const p = b.kind === "radio" ? 4.4 : 4;
  const { ex, ey, nx, ny } = edgeToward(cx, cy, rx, ry, b.tail[0], b.tail[1], p);
  hideJoin(c, cx, cy, ex, ey, b.tail[0], b.tail[1], -ny, nx, b.kind === "radio" ? 18 : TW);
}

function renderOverlay() {
  ctx.clearRect(0, 0, W, H);
  drawBalloonSet(ctx, balloons());
  const sel = balloons().find((b) => b.id === selectedId);
  if (sel) {
    ctx.save();
    ctx.strokeStyle = "#6cb6ff";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    const pad = 2;
    ctx.strokeRect(sel.box[0] - pad, sel.box[1] - pad, sel.box[2] - sel.box[0] + pad * 2, sel.box[3] - sel.box[1] + pad * 2);
    ctx.restore();
  }
  placeHandles();
}

/* ---------- view mapping ---------- */
function viewMap() {
  const r = stageEl.getBoundingClientRect();
  return { left: r.left, top: r.top, scaleX: r.width / W, scaleY: r.height / H, width: r.width, height: r.height };
}
function clientToPanel(cx, cy) {
  const m = viewMap();
  return { x: (cx - m.left) / m.scaleX, y: (cy - m.top) / m.scaleY, scaleX: m.scaleX, scaleY: m.scaleY };
}

function placeHandles() {
  handlesEl.innerHTML = "";
  const sel = balloons().find((b) => b.id === selectedId);
  if (!sel) return;
  const corners = [
    ["nw", sel.box[0], sel.box[1]],
    ["ne", sel.box[2], sel.box[1]],
    ["sw", sel.box[0], sel.box[3]],
    ["se", sel.box[2], sel.box[3]],
  ];
  for (const [name, x, y] of corners) {
    const el = document.createElement("div");
    el.className = "handle";
    el.dataset.role = "resize";
    el.dataset.corner = name;
    el.style.left = (x / W * 100) + "%";
    el.style.top = (y / H * 100) + "%";
    handlesEl.appendChild(el);
  }
  if (showTail(sel) || sel.kind === "normal" || sel.kind === "radio") {
    // show tail handle even if currently none? only if has tail
  }
  if (showTail(sel)) {
    const el = document.createElement("div");
    el.className = "handle tail";
    el.dataset.role = "tail";
    el.style.left = (sel.tail[0] / W * 100) + "%";
    el.style.top = (sel.tail[1] / H * 100) + "%";
    handlesEl.appendChild(el);
  }
}

/* ---------- panel nav ---------- */
function preload(i) {
  const key = panelKey(i);
  if (images[key]) return images[key];
  const img = new Image();
  img.src = "panels/" + key + ".webp";
  images[key] = new Promise((res) => {
    if (img.complete && img.naturalWidth) res(img);
    else img.onload = () => res(img);
    img.onerror = () => res(img);
  });
  images[key].img = img;
  return images[key];
}

function showPanel(i, opts) {
  current = (i + 12) % 12;
  selectedId = null;
  $("panelLabel").textContent = "Кадър " + (current + 1) + " от 12";
  $("btnPrev").disabled = false;
  $("btnNext").disabled = false;
  thumbsEl.querySelectorAll(".thumb").forEach((el, idx) => {
    el.classList.toggle("active", idx === current);
  });
  const key = panelKey(current);
  panelImg.alt = "Кадър " + (current + 1);
  preload(current).then((img) => {
    if (panelKey(current) === key) panelImg.src = img.src;
  });
  preload((current + 1) % 12);
  preload((current + 11) % 12);
  closeInspector(true);
  renderOverlay();
  updateChrome();
  if (!opts || !opts.skipScroll) {
    const t = thumbsEl.querySelector(".thumb.active");
    if (t) t.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }
}

function updateChrome() {
  const has = !!selectedId;
  $("btnDelete").disabled = !has;
  $("btnText").disabled = !has;
  kindSelect.disabled = !has;
  const b = balloons().find((x) => x.id === selectedId);
  if (b) {
    kindSelect.value = b.kind === "radio" ? "radio" : (b.hasTail === false || b.kind === "none" ? "none" : "normal");
  }
}

function openInspector(b) {
  inspector.classList.add("open");
  textInput.value = b.text;
  speakerInput.value = b.speaker || "";
  updateChrome();
}

function closeInspector(keepSel) {
  inspector.classList.remove("open");
  if (!keepSel) {
    selectedId = null;
    renderOverlay();
    updateChrome();
  }
}

/* ---------- interaction ---------- */
function hitBalloon(x, y) {
  const list = balloons();
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    if (showTail(b)) {
      const dx = x - b.tail[0], dy = y - b.tail[1];
      if (dx * dx + dy * dy < 22 * 22) return { b, role: "tail" };
    }
    if (pointInPoly(balloonPts(b), x, y)) return { b, role: "move" };
    // generous box hit too
    if (x >= b.box[0] - 4 && x <= b.box[2] + 4 && y >= b.box[1] - 4 && y <= b.box[3] + 4)
      return { b, role: "move" };
  }
  return null;
}

function selectBalloon(b, openText) {
  selectedId = b ? b.id : null;
  if (b && openText) openInspector(b);
  else if (!b) closeInspector();
  else {
    // keep inspector in sync if already open
    if (inspector.classList.contains("open")) openInspector(b);
    textInput.value = b.text;
    speakerInput.value = b.speaker || "";
  }
  renderOverlay();
  updateChrome();
  if (openText && b) {
    textInput.focus();
    textInput.select();
  }
}

function onPointerDown(e) {
  if (e.button != null && e.button !== 0) return;
  const isHandle = e.target.classList && e.target.classList.contains("handle");
  const p = clientToPanel(e.clientX, e.clientY);
  const list = balloons();

  if (isHandle && selectedId) {
    const b = list.find((x) => x.id === selectedId);
    if (!b) return;
    e.preventDefault();
    e.target.setPointerCapture?.(e.pointerId);
    const role = e.target.dataset.role;
    if (role === "tail") {
      drag = { type: "tail", id: b.id, pointer: e.pointerId, sx: p.x, sy: p.y, moved: false };
    } else {
      drag = {
        type: "resize",
        id: b.id,
        pointer: e.pointerId,
        corner: e.target.dataset.corner,
        start: b.box.slice(),
        sx: p.x, sy: p.y, moved: false,
      };
    }
    return;
  }

  const hit = hitBalloon(p.x, p.y);
  if (!hit) {
    selectedId = null;
    closeInspector();
    renderOverlay();
    updateChrome();
    return;
  }
  e.preventDefault();
  stageEl.setPointerCapture?.(e.pointerId);
  const now = Date.now();
  const wasDouble = lastTap.id === hit.b.id && now - lastTap.t < 350;
  lastTap = { t: now, id: hit.b.id };
  selectBalloon(hit.b, false);
  if (hit.role === "tail") {
    drag = { type: "tail", id: hit.b.id, pointer: e.pointerId, sx: p.x, sy: p.y, moved: false, wasDouble };
  } else {
    drag = {
      type: "move",
      id: hit.b.id,
      pointer: e.pointerId,
      dx: p.x - hit.b.box[0],
      dy: p.y - hit.b.box[1],
      tw: hit.b.box[2] - hit.b.box[0],
      th: hit.b.box[3] - hit.b.box[1],
      sx: p.x, sy: p.y, moved: false, wasDouble,
    };
  }
}

function onPointerMove(e) {
  if (!drag) return;
  const p0 = clientToPanel(e.clientX, e.clientY);
  if (!drag.moved) {
    const dist = Math.hypot(p0.x - drag.sx, p0.y - drag.sy);
    if (dist < 4) return;
    drag.moved = true;
  }
  const b = balloons().find((x) => x.id === drag.id);
  if (!b) return;
  const p = clientToPanel(e.clientX, e.clientY);
  if (drag.type === "move") {
    let x0 = p.x - drag.dx, y0 = p.y - drag.dy;
    // keep some part on canvas
    x0 = Math.min(Math.max(x0, -drag.tw + 60), W - 60);
    y0 = Math.min(Math.max(y0, -drag.th + 40), H - 40);
    const dx = x0 - b.box[0], dy = y0 - b.box[1];
    b.box = [x0, y0, x0 + drag.tw, y0 + drag.th];
    if (b.tail) b.tail = [b.tail[0] + dx, b.tail[1] + dy];
  } else if (drag.type === "tail") {
    if (!b.hasTail || b.kind === "none") return;
    b.tail = [
      Math.min(Math.max(p.x, -20), W + 20),
      Math.min(Math.max(p.y, -20), H + 20),
    ];
  } else if (drag.type === "resize") {
    const s = drag.start.slice();
    let [x0, y0, x1, y1] = s;
    const c = drag.corner;
    if (c.indexOf("n") >= 0) y0 = p.y;
    if (c.indexOf("s") >= 0) y1 = p.y;
    if (c.indexOf("w") >= 0) x0 = p.x;
    if (c.indexOf("e") >= 0) x1 = p.x;
    const minW = 120, minH = 70;
    if (x1 - x0 < minW) {
      if (c.indexOf("w") >= 0) x0 = x1 - minW;
      else x1 = x0 + minW;
    }
    if (y1 - y0 < minH) {
      if (c.indexOf("n") >= 0) y0 = y1 - minH;
      else y1 = y0 + minH;
    }
    b.box = [x0, y0, x1, y1];
  }
  renderOverlay();
}

function onPointerUp(e) {
  if (!drag) return;
  const b = balloons().find((x) => x.id === drag.id);
  const openText = !drag.moved && drag.wasDouble && b;
  drag = null;
  saveState();
  renderOverlay();
  if (openText) selectBalloon(b, true);
}

function onDblClick(e) {
  const p = clientToPanel(e.clientX, e.clientY);
  const hit = hitBalloon(p.x, p.y);
  if (hit) selectBalloon(hit.b, true);
}

/* ---------- mutations ---------- */
function addBalloon() {
  const list = balloons();
  const id = "n" + Date.now().toString(36);
  const box = [400, 20, 880, 170];
  const b = {
    id,
    speaker: "",
    text: "Нов текст",
    box,
    kind: "normal",
    hasTail: true,
    seed: 1.7,
    tail: [640, 230],
    toward: [640, 230],
  };
  const et = tipFromToward(box, [640, 280], "normal");
  b.tail = [et.tipx, et.tipy];
  list.push(b);
  selectBalloon(b, true);
  saveState();
}

function deleteSelected() {
  if (!selectedId) return;
  const list = balloons();
  const i = list.findIndex((b) => b.id === selectedId);
  if (i < 0) return;
  const gone = list[i].id;
  list.splice(i, 1);
  for (const b of list) if (b.join === gone) delete b.join;
  selectedId = null;
  closeInspector();
  renderOverlay();
  updateChrome();
  saveState();
}

function applyKind(kind) {
  const b = balloons().find((x) => x.id === selectedId);
  if (!b) return;
  if (kind === "radio") {
    b.kind = "radio";
    b.hasTail = true;
    if (!b.tail) {
      const [cx, cy] = boxCenter(b.box);
      const et = tipFromToward(b.box, [cx, b.box[3] + 80], "radio");
      b.tail = [et.tipx, et.tipy];
    }
  } else if (kind === "none") {
    b.kind = "normal";
    b.hasTail = false;
  } else {
    b.kind = "normal";
    b.hasTail = true;
    if (!b.tail) {
      const [cx, cy] = boxCenter(b.box);
      const et = tipFromToward(b.box, [cx, b.box[3] + 80], "normal");
      b.tail = [et.tipx, et.tipy];
    }
  }
  renderOverlay();
  saveState();
}

async function resetCurrent() {
  const ok = await confirmReset();
  if (!ok) return;
  const key = panelKey(current);
  state[key] = defaultPanel(key);
  selectedId = null;
  closeInspector();
  renderOverlay();
  updateChrome();
  saveState();
  toast("Върнах началното на кадър " + (current + 1) + ".");
}

/* ---------- export ---------- */
async function waitFonts() {
  try { await document.fonts.ready; } catch (e) {}
  // force-load both cuts
  try {
    await document.fonts.load('700 50px "Roboto Condensed"');
    await document.fonts.load('italic 700 50px "Roboto Condensed"');
  } catch (e) {}
}

function loadPanelImage(i) {
  return preload(i);
}

async function renderExport(i) {
  await waitFonts();
  const img = await loadPanelImage(i);
  const off = document.createElement("canvas");
  off.width = W;
  off.height = H;
  const c = off.getContext("2d");
  c.fillStyle = "#000";
  c.fillRect(0, 0, W, H);
  c.drawImage(img, 0, 0, W, H);
  drawBalloonSet(c, state[panelKey(i)]);
  const blob = await new Promise((res) => off.toBlob(res, "image/png"));
  return blob;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function exportCurrent() {
  toast("Приготвям PNG…");
  const blob = await renderExport(current);
  const name = "ist3_sc1_k" + String(current + 1).padStart(2, "0") + ".png";
  downloadBlob(blob, name);
  toast("Свален е " + name);
}

/* Minimal ZIP (store method — PNGs are already compressed) */
function crc32(buf) {
  if (!crc32.t) {
    crc32.t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crc32.t[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crc32.t[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function u16(n) { return new Uint8Array([n & 255, (n >>> 8) & 255]); }
function u32(n) { return new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]); }
function concat(parts) {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = f.data;
    const crc = crc32(data);
    const loc = concat([
      u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0),
      name, data,
    ]);
    const cen = concat([
      u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0),
      u16(0), u16(0), u16(0), u32(0), u32(offset), name,
    ]);
    locals.push(loc);
    centrals.push(cen);
    offset += loc.length;
  }
  const central = concat(centrals);
  const end = concat([
    u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
    u32(central.length), u32(offset), u16(0),
  ]);
  return new Blob([concat([...locals, central, end])], { type: "application/zip" });
}

async function exportAll() {
  toast("Приготвям 12-те кадъра…");
  const files = [];
  for (let i = 0; i < 12; i++) {
    const blob = await renderExport(i);
    const buf = new Uint8Array(await blob.arrayBuffer());
    const name = "ist3_sc1_k" + String(i + 1).padStart(2, "0") + ".png";
    files.push({ name, data: buf });
    toast("Кадър " + (i + 1) + " от 12…");
  }
  const zip = await makeZip(files);
  downloadBlob(zip, "ist3_sc1_baloncheta.zip");
  toast("Свалени са всичките 12 кадъра.");
}

function exportJson() {
  const out = {
    scene: "ist3_sc1",
    size: [W, H],
    panels: {},
  };
  for (const k of PANEL_IDS) {
    out.panels[k] = state[k].map((b) => ({
      id: b.id,
      speaker: b.speaker || "",
      text: b.text,
      box: b.box.map((n) => Math.round(n * 10) / 10),
      tail: b.tail ? b.tail.map((n) => Math.round(n * 10) / 10) : null,
      kind: b.kind === "radio" ? "radio" : "normal",
      hasTail: b.hasTail !== false && b.kind !== "none",
      join: b.join || undefined,
    }));
  }
  const text = JSON.stringify(out, null, 2);
  const done = () => toast("Копирах позициите.");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}

function fallbackCopy(text, done) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); done(); }
  catch (e) { toast("Не успях да копирам. Текстът е в конзолата."); console.log(text); }
  ta.remove();
}

/* ---------- thumbs & events ---------- */
function buildThumbs() {
  thumbsEl.innerHTML = "";
  for (let i = 0; i < 12; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "thumb" + (i === current ? " active" : "");
    btn.setAttribute("aria-label", "Кадър " + (i + 1));
    const img = document.createElement("img");
    img.src = "thumbs/" + panelKey(i) + ".jpg";
    img.alt = "";
    const sp = document.createElement("span");
    sp.textContent = String(i + 1);
    btn.append(img, sp);
    btn.addEventListener("click", () => showPanel(i));
    thumbsEl.appendChild(btn);
  }
}

function bind() {
  $("btnPrev").addEventListener("click", () => showPanel(current - 1));
  $("btnNext").addEventListener("click", () => showPanel(current + 1));
  $("btnAdd").addEventListener("click", addBalloon);
  $("btnDelete").addEventListener("click", deleteSelected);
  $("btnText").addEventListener("click", () => {
    const b = balloons().find((x) => x.id === selectedId);
    if (b) { openInspector(b); textInput.focus(); }
  });
  $("btnMore").addEventListener("click", () => {
    $("moreActions").classList.toggle("open");
  });
  $("btnPng").addEventListener("click", () => exportCurrent().catch((e) => toast("Не успях да сваля PNG.")));
  $("btnAll").addEventListener("click", () => exportAll().catch((e) => toast("Не успях да сваля архива.")));
  $("btnJson").addEventListener("click", exportJson);
  $("btnReset").addEventListener("click", () => resetCurrent());
  $("btnCloseEdit").addEventListener("click", () => closeInspector(true));
  kindSelect.addEventListener("change", () => applyKind(kindSelect.value));
  textInput.addEventListener("input", () => {
    const b = balloons().find((x) => x.id === selectedId);
    if (!b) return;
    b.text = textInput.value;
    renderOverlay();
    saveState();
  });
  speakerInput.addEventListener("input", () => {
    const b = balloons().find((x) => x.id === selectedId);
    if (!b) return;
    b.speaker = speakerInput.value;
    saveState();
  });

  stageEl.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  stageEl.addEventListener("dblclick", onDblClick);
  handlesEl.addEventListener("pointerdown", onPointerDown);

  window.addEventListener("keydown", (e) => {
    if (e.target === textInput || e.target === speakerInput) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); showPanel(current - 1); }
    if (e.key === "ArrowRight") { e.preventDefault(); showPanel(current + 1); }
    if ((e.key === "Backspace" || e.key === "Delete") && selectedId) {
      e.preventDefault();
      deleteSelected();
    }
    if (selectedId && ["ArrowUp", "ArrowDown", /* already used for nav when not selected */].includes(e.key) && e.shiftKey) {
      /* skip */
    }
    const step = e.shiftKey ? 10 : 1;
    const b = balloons().find((x) => x.id === selectedId);
    if (!b) return;
    let dx = 0, dy = 0;
    if (e.key === "ArrowUp") dy = -step;
    if (e.key === "ArrowDown") dy = step;
    if (dx || dy) {
      // left/right reserved for panel nav unless alt
    }
    if (e.altKey && b) {
      if (e.key === "ArrowLeft") dx = -step;
      if (e.key === "ArrowRight") dx = step;
      if (dx || dy) {
        e.preventDefault();
        b.box = [b.box[0] + dx, b.box[1] + dy, b.box[2] + dx, b.box[3] + dy];
        if (b.tail) b.tail = [b.tail[0] + dx, b.tail[1] + dy];
        renderOverlay();
        saveState();
      }
    }
  });

  window.addEventListener("resize", () => placeHandles());
}

async function init() {
  buildThumbs();
  bind();
  showPanel(0, { skipScroll: true });
  await waitFonts();
  fontReady = true;
  renderOverlay();
}

init();

window.__editor = { getState: () => state, getCurrent: () => current, getSelected: () => selectedId, balloons };
