import { $ } from "./utils.js";

const DPI = 300;
const SHEET_W = 6 * DPI, SHEET_H = 4 * DPI;   // 4x6 inch, landscape
const HEAD_TOP = 0.10, HEAD_H = 0.55;        // crown at 10% from top, head = 55% of height

/** Find the head from the cut-out's alpha: the top rows of the subject. */
export function analyzeSubject(img) {
  const k = Math.min(1, 400 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k));
  const h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const a = ctx.getImageData(0, 0, w, h).data;

  const rows = [];
  for (let y = 0; y < h; y++) {
    let min = -1, max = -1;
    for (let x = 0; x < w; x++) {
      if (a[(y * w + x) * 4 + 3] > 128) { if (min < 0) min = x; max = x; }
    }
    rows.push(min < 0 ? null : [min, max]);
  }
  const top = rows.findIndex(Boolean);
  if (top < 0) return { cx: img.naturalWidth / 2, top: 0, headW: img.naturalWidth / 2 };
  let bottom = h - 1;
  while (!rows[bottom]) bottom--;

  // Head region: first ~25% of the subject height (head-and-shoulders photo)
  const end = top + Math.max(3, Math.round((bottom - top) * 0.25));
  let headW = 0, sumMid = 0, n = 0;
  for (let y = top; y <= end; y++) {
    const r = rows[y];
    if (!r) continue;
    headW = Math.max(headW, r[1] - r[0]);
    sumMid += (r[0] + r[1]) / 2;
    n++;
  }
  return { cx: sumMid / n / k, top: top / k, headW: Math.max(headW, 4) / k };
}

/**
 * Wire up the ID photo panel.
 * @param {{ getImage: () => HTMLImageElement|null, getSubject: () => object|null,
 *           getBg: () => string, getBaseName: () => string,
 *           download: (kind: "id"|"sheet", canvas: HTMLCanvasElement, name: string) => void }} app
 */
export function createIdPhoto(app) {
  const canvas = $("idCanvas"), sheetCanvas = $("sheetCanvas");
  const t = { W: 0, H: 0, s: 1, baseS: 1, x: 0, y: 0 };   // transform, output px
  let renderTimer = 0;

  function sizeCm() {
    const v = $("idSize").value;
    if (v === "custom") {
      const clamp = (n, d) => Math.min(Math.max(parseFloat(n) || d, 1), 10);
      return [clamp($("customW").value, 3), clamp($("customH").value, 4)];
    }
    return v.split("x").map(Number);
  }

  function autoFit() {
    const subject = app.getSubject();
    if (!subject) return;
    const [wcm, hcm] = sizeCm();
    t.W = Math.round((wcm / 2.54) * DPI);
    t.H = Math.round((hcm / 2.54) * DPI);
    canvas.width = t.W; canvas.height = t.H;
    const headHsrc = subject.headW * 1.3;      // head height ≈ 1.3 × head width
    t.baseS = t.s = (HEAD_H * t.H) / headHsrc;
    t.x = t.W / 2 - subject.cx * t.s;
    t.y = HEAD_TOP * t.H - subject.top * t.s;
    $("idZoom").value = 100;
  }

  function drawPhoto(ctx) {
    const img = app.getImage();
    ctx.fillStyle = app.getBg() || "#ffffff";
    ctx.fillRect(0, 0, t.W, t.H);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, t.x, t.y, img.naturalWidth * t.s, img.naturalHeight * t.s);
  }

  function drawGuide(ctx) {
    const { W, H } = t;
    const top = HEAD_TOP * H, hh = HEAD_H * H, hw = hh / 1.3;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.lineWidth = Math.max(1.5, W / 200);
    ctx.setLineDash([W / 40, W / 60]);
    ctx.beginPath();
    ctx.ellipse(W / 2, top + hh / 2, hw / 2, hh / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(91,91,240,.9)";
    for (const y of [top, top + hh]) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
    ctx.restore();
  }

  function photoCanvas() {
    const c = document.createElement("canvas");
    c.width = t.W; c.height = t.H;
    drawPhoto(c.getContext("2d"));
    return c;
  }

  function sheetLayout() {
    // Prefer roomy spacing; fall back to tighter spacing if it fits more photos.
    let best = null;
    for (const [gap, margin] of [[24, 30], [10, 10], [0, 0]]) {
      const cols = Math.max(1, Math.floor((SHEET_W - 2 * margin + gap) / (t.W + gap)));
      const rows = Math.max(1, Math.floor((SHEET_H - 2 * margin + gap) / (t.H + gap)));
      if (!best || cols * rows > best.cols * best.rows) {
        const gw = cols * t.W + (cols - 1) * gap, gh = rows * t.H + (rows - 1) * gap;
        best = { cols, rows, gap, ox: (SHEET_W - gw) / 2, oy: (SHEET_H - gh) / 2 };
      }
    }
    return best;
  }

  function drawSheet(c) {
    c.width = SHEET_W; c.height = SHEET_H;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, SHEET_W, SHEET_H);
    const photo = photoCanvas();
    const L = sheetLayout();
    ctx.strokeStyle = "#c8c8c8";
    ctx.lineWidth = 2;
    for (let r = 0; r < L.rows; r++) {
      for (let col = 0; col < L.cols; col++) {
        const x = L.ox + col * (t.W + L.gap), y = L.oy + r * (t.H + L.gap);
        ctx.drawImage(photo, x, y);
        ctx.strokeRect(x - 1, y - 1, t.W + 2, t.H + 2);   // cut line
      }
    }
    return L.cols * L.rows;
  }

  function render() {
    if (!app.getImage() || !t.W) return;
    const ctx = canvas.getContext("2d");
    drawPhoto(ctx);
    if ($("idGuide").checked) drawGuide(ctx);
    clearTimeout(renderTimer);   // sheet preview is heavier: debounce
    renderTimer = setTimeout(() => { $("sheetCount").textContent = drawSheet(sheetCanvas); }, 60);
  }

  // ---------- controls ----------
  $("idSize").onchange = () => {
    $("customSize").style.display = $("idSize").value === "custom" ? "flex" : "none";
    autoFit(); render();
  };
  for (const i of ["customW", "customH"]) $(i).oninput = () => { autoFit(); render(); };
  $("idAuto").onclick = () => { autoFit(); render(); };
  $("idGuide").onchange = render;

  $("idZoom").oninput = () => {
    const ns = (t.baseS * $("idZoom").value) / 100;
    // zoom around the face centre
    const px = (t.W / 2 - t.x) / t.s, py = (t.H * 0.4 - t.y) / t.s;
    t.s = ns;
    t.x = t.W / 2 - px * ns;
    t.y = t.H * 0.4 - py * ns;
    render();
  };

  let pan = null;
  canvas.addEventListener("pointerdown", (e) => {
    pan = { x: e.clientX, y: e.clientY, ox: t.x, oy: t.y, r: canvas.width / canvas.clientWidth };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pan) return;
    t.x = pan.ox + (e.clientX - pan.x) * pan.r;
    t.y = pan.oy + (e.clientY - pan.y) * pan.r;
    render();
  });
  canvas.addEventListener("pointerup", () => { pan = null; });

  const sizeLabel = () => sizeCm().join("x") + "cm";
  $("idDownload").onclick = () =>
    app.download("id", photoCanvas(), `${app.getBaseName()}-id-${sizeLabel()}`);
  $("sheetDownload").onclick = () => {
    const c = document.createElement("canvas");
    drawSheet(c);
    app.download("sheet", c, `${app.getBaseName()}-id-${sizeLabel()}-4x6`);
  };

  return {
    /** Call when a new image arrives or the panel is opened. */
    reset() { autoFit(); render(); },
    render,
  };
}
