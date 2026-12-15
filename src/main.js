import "./style.css";
import { $, loadImage, downloadCanvas, degrade } from "./utils.js";
import { cutout } from "./remover.js";
import { analyzeSubject, createIdPhoto } from "./idphoto.js";
import { createPaywall } from "./paywall.js";

// Paywall switch. OFF = everything free at full quality, no API server needed.
// To turn it on: put VITE_PAYWALL=on in .env, then restart `npm run dev` / rebuild.
const PAYWALL_ENABLED = import.meta.env.VITE_PAYWALL === "on";

// Free tier (only used when the paywall is on)
const FREE_MAX_SIDE = 600;          // px, background-removal download
const FREE_ID_SCALE = 1 / 3;        // 300 DPI -> 100 DPI
const WATERMARK = "ตัวอย่าง · ไม่ใช่ไฟล์ HD";

const drop = $("drop"), fileInput = $("file");
const statusEl = $("status"), resultEl = $("result"), errorEl = $("error");
const swatches = $("swatches");

// Starting settings for this landing page (written into the HTML by vite-seo-pages.js)
const preset = JSON.parse(document.getElementById("preset")?.textContent || "{}");

const state = {
  originalUrl: null,
  cutoutUrl: null,
  cutoutImg: null,
  subject: null,
  bgColor: "",
  baseName: "image",
  imageId: "",
  mode: location.hash === "#idphoto" ? "id" : preset.mode || "cut",
};

if (preset.size) {
  const opt = document.querySelector(`#idSize option[data-key="${preset.size}"]`);
  if (opt) opt.selected = true;
}

const idPhoto = createIdPhoto({
  getImage: () => state.cutoutImg,
  getSubject: () => state.subject,
  getBg: () => state.bgColor,
  getBaseName: () => state.baseName,
  download: (kind, canvas, name) => paidDownload(kind, canvas, name),
});

const paywall = PAYWALL_ENABLED ? createPaywall() : null;
if (paywall) {
  paywall.onChange(updatePlanUI);
  paywall.init();
}

/** Ask free/HD (or skip if already unlocked), then download. */
async function paidDownload(kind, canvas, name) {
  if (!paywall) return downloadCanvas(canvas, `${name}.png`);   // free mode: full quality
  const choice = await paywall.choose(state.imageId);
  if (!choice) return;
  if (choice === "hd") return downloadCanvas(canvas, `${name}-HD.png`);
  let out;
  if (kind === "cut") out = degrade(canvas, Math.min(1, FREE_MAX_SIDE / Math.max(canvas.width, canvas.height)));
  else out = degrade(canvas, FREE_ID_SCALE, kind === "sheet" ? WATERMARK : "");
  downloadCanvas(out, `${name}-free.png`);
}

function updatePlanUI() {
  if (!paywall) return;
  const exp = paywall.passExpiry();
  const hd = paywall.isHD(state.imageId);
  $("planBadge").textContent = exp
    ? `⭐ บัตรผ่าน HD ใช้ได้ถึง ${new Date(exp).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" })}`
    : hd ? "⭐ รูปนี้ปลดล็อก HD แล้ว" : "";
  $("downloadBtn").textContent = hd ? "⬇ ดาวน์โหลด HD" : "⬇ ดาวน์โหลด PNG";
  $("idDownload").textContent = hd ? "⬇ รูปเดี่ยว HD" : "⬇ รูปเดี่ยว";
  $("sheetDownload").textContent = hd ? "🖨 แผ่น 4×6 HD" : "🖨 ดาวน์โหลดแผ่น 4×6";
}

// ---------- input ----------
$("pickBtn").onclick = (e) => { e.stopPropagation(); fileInput.click(); };
drop.onclick = () => fileInput.click();
drop.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") fileInput.click(); };
fileInput.onchange = () => fileInput.files[0] && handle(fileInput.files[0]);

for (const ev of ["dragenter", "dragover"]) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
}
for (const ev of ["dragleave", "drop"]) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); });
}
drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) handle(f); });

window.addEventListener("paste", (e) => {
  const item = [...e.clipboardData.items].find((i) => i.type.startsWith("image/"));
  if (item) handle(item.getAsFile());
});

// ---------- views ----------
function show(view) {
  drop.style.display = view === "drop" ? "" : "none";
  statusEl.style.display = view === "status" ? "block" : "none";
  resultEl.style.display = view === "result" ? "block" : "none";
}

function setProgress(text, pct) {
  $("statusText").textContent = text;
  if (pct != null) $("barFill").style.width = pct + "%";
}

function showError(msg) {
  errorEl.textContent = msg;
  errorEl.style.display = "block";
}

// ---------- process ----------
async function handle(file) {
  if (!file.type.startsWith("image/")) return showError("กรุณาเลือกไฟล์รูปภาพ");
  errorEl.style.display = "none";
  state.baseName = (file.name || "image").replace(/\.[^.]+$/, "");
  if (state.originalUrl) URL.revokeObjectURL(state.originalUrl);
  if (state.cutoutUrl) URL.revokeObjectURL(state.cutoutUrl);
  state.originalUrl = URL.createObjectURL(file);
  state.imageId = crypto.randomUUID();
  updatePlanUI();

  show("status");
  setProgress("กำลังโหลดโมเดล AI...", 2);

  try {
    const blob = await cutout(file, setProgress);
    setProgress("เสร็จแล้ว!", 100);
    state.cutoutUrl = URL.createObjectURL(blob);
    state.cutoutImg = await loadImage(state.cutoutUrl);
    state.subject = analyzeSubject(state.cutoutImg);
    $("beforeImg").src = state.originalUrl;
    $("afterImg").src = state.cutoutUrl;
    setSplit(50);
    show("result");
    if (!state.bgColor && preset.bg) setBgColor(preset.bg);
    setMode(state.mode);
  } catch (err) {
    console.error(err);
    show("drop");
    showError(`ลบพื้นหลังไม่สำเร็จ: ${err?.message || err} — ลองใช้ Chrome/Edge รุ่นล่าสุด หรือรูปที่เล็กลง`);
  }
}

// ---------- before/after slider ----------
const compare = $("compare");
function setSplit(pct) {
  pct = Math.max(0, Math.min(100, pct));
  $("beforeWrap").style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
  $("handle").style.left = pct + "%";
}
let dragging = false;
const moveSplit = (x) => {
  const r = compare.getBoundingClientRect();
  setSplit(((x - r.left) / r.width) * 100);
};
compare.addEventListener("pointerdown", (e) => {
  dragging = true;
  compare.setPointerCapture(e.pointerId);
  moveSplit(e.clientX);
});
compare.addEventListener("pointermove", (e) => dragging && moveSplit(e.clientX));
compare.addEventListener("pointerup", () => { dragging = false; });

// ---------- background color ----------
function setBg(color, el) {
  state.bgColor = color;
  swatches.querySelectorAll(".sw").forEach((s) => s.classList.remove("active"));
  el.classList.add("active");
  $("afterBg").style.background = color || "transparent";
  if (state.mode === "id" && state.cutoutImg) idPhoto.render();
}
/** Set the background by colour value, selecting its swatch (or the custom picker). */
function setBgColor(color) {
  const sw = [...swatches.querySelectorAll("button.sw")].find((b) => b.dataset.color === color);
  if (sw) return setBg(color, sw);
  custom.value = color;
  setBg(color, custom.parentElement);
}
swatches.querySelectorAll("button.sw").forEach((b) => { b.onclick = () => setBg(b.dataset.color, b); });
const custom = $("customColor");
custom.oninput = () => setBg(custom.value, custom.parentElement);
custom.onclick = () => setBg(custom.value, custom.parentElement);

// ---------- mode tabs ----------
function setMode(m) {
  state.mode = m;
  const isId = m === "id";
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.mode === m));
  $("idPanel").hidden = !isId;
  $("cutPanel").hidden = isId;
  $("downloadBtn").hidden = isId;
  $("idDownload").hidden = !isId;
  $("sheetDownload").hidden = !isId;
  swatches.querySelector('.sw[data-color=""]').hidden = isId;   // no transparent ID photos
  history.replaceState(null, "", isId ? "#idphoto" : location.pathname);
  if (isId && state.cutoutImg) {
    if (!state.bgColor) setBgColor(preset.mode === "id" && preset.bg ? preset.bg : "#3b82f6");
    idPhoto.reset();
  }
}
document.querySelectorAll(".tab").forEach((t) => { t.onclick = () => setMode(t.dataset.mode); });

// ---------- download / reset ----------
$("downloadBtn").onclick = () => {
  const img = state.cutoutImg;
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d");
  if (state.bgColor) {
    ctx.fillStyle = state.bgColor;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.drawImage(img, 0, 0);
  paidDownload("cut", c, `${state.baseName}-no-bg`);
};

$("againBtn").onclick = () => {
  fileInput.value = "";
  if (state.mode !== "id") setBgColor(preset.mode === "cut" && preset.bg ? preset.bg : "");
  show("drop");
};
