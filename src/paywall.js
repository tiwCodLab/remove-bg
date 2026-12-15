// Freemium: free downloads are low resolution; HD is unlocked per image
// (single) or for 30 days (pass) by paying with a PromptPay QR.
import { $ } from "./utils.js";

const PASS_KEY = "rbg_pass";
const SINGLE_KEY = "rbg_single";
const POLL_MS = 3000, POLL_MAX_MS = 15 * 60_000;

export function createPaywall() {
  const modal = $("payModal");
  let config = { mode: "offline", prices: { single: 29, pass: 149 } };
  let pass = load(localStorage, PASS_KEY);                  // { token, exp } | null
  let singles = load(sessionStorage, SINGLE_KEY) || {};      // imageId -> { token, exp }
  let pending = null;                                        // { resolve, imageId, pollTimer }
  const listeners = [];

  function load(store, key) {
    try { return JSON.parse(store.getItem(key)); } catch { return null; }
  }
  function save() {
    if (pass) localStorage.setItem(PASS_KEY, JSON.stringify(pass)); else localStorage.removeItem(PASS_KEY);
    sessionStorage.setItem(SINGLE_KEY, JSON.stringify(singles));
    listeners.forEach((fn) => fn());
  }

  const passValid = () => !!pass && pass.exp > Date.now();
  const isHD = (imageId) => passValid() || (singles[imageId]?.exp > Date.now());

  async function init() {
    try {
      config = await (await fetch("/api/config")).json();
    } catch {
      console.warn("payment API unreachable: paid downloads disabled");
    }
    // Re-check a stored pass with the server (signature + expiry).
    if (pass && config.mode !== "offline") {
      try {
        const r = await (await fetch("/api/verify", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: pass.token }),
        })).json();
        if (!r.valid || r.plan !== "pass") pass = null;
      } catch { /* offline: keep local expiry */ }
    }
    if (pass && !passValid()) pass = null;
    $("priceSingle").textContent = `${config.prices.single}฿`;
    $("pricePass").textContent = `${config.prices.pass}฿`;
    save();
  }

  // ---------- modal ----------
  function step(name) {
    modal.querySelector(".pay-choose").hidden = name !== "choose";
    modal.querySelector(".pay-qr").hidden = name !== "qr";
  }

  /**
   * Ask how to download.
   * @returns {Promise<"free"|"hd"|null>} null = cancelled
   */
  function choose(imageId) {
    if (isHD(imageId)) return Promise.resolve("hd");
    return new Promise((resolve) => {
      pending = { resolve, imageId, pollTimer: 0 };
      const paid = config.mode !== "offline";
      modal.querySelectorAll('.plan:not([data-plan="free"])').forEach((b) => { b.disabled = !paid; });
      $("payOffline").hidden = paid;
      step("choose");
      modal.showModal();
    });
  }

  function finish(result) {
    if (!pending) return;
    clearTimeout(pending.pollTimer);
    const { resolve } = pending;
    pending = null;
    if (modal.open) modal.close();
    resolve(result);
  }

  modal.addEventListener("cancel", () => finish(null));   // Esc
  $("payClose").onclick = () => finish(null);
  $("payBack").onclick = () => { clearTimeout(pending?.pollTimer); step("choose"); };

  modal.querySelectorAll(".plan").forEach((btn) => {
    btn.onclick = () => (btn.dataset.plan === "free" ? finish("free") : startCheckout(btn.dataset.plan));
  });

  async function startCheckout(plan) {
    const imageId = pending.imageId;
    step("qr");
    $("payQr").removeAttribute("src");
    $("payState").textContent = "กำลังสร้าง QR...";
    $("payState").className = "";
    $("payDev").hidden = true;
    try {
      const res = await fetch("/api/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, imageId }),
      });
      const c = await res.json();
      if (!res.ok) throw new Error(c.error || res.status);
      $("payQr").src = c.qr;
      $("payAmount").textContent = `${c.amount} บาท · ${plan === "pass" ? "บัตรผ่าน HD 30 วัน" : "ปลดล็อก HD รูปนี้"}`;
      $("payState").textContent = "รอการชำระเงิน... (หน้านี้จะอัปเดตเองเมื่อจ่ายแล้ว)";
      if (config.mode !== "live") {
        $("payDev").hidden = false;
        $("payDev").onclick = () => fetch(`/api/dev/pay/${c.id}`, { method: "POST" });
      }
      poll(c.id, plan, Date.now());
    } catch (err) {
      console.error(err);
      $("payState").textContent = "สร้างรายการชำระเงินไม่สำเร็จ ลองใหม่อีกครั้ง";
      $("payState").className = "err";
    }
  }

  function poll(id, plan, started) {
    if (!pending) return;
    pending.pollTimer = setTimeout(async () => {
      if (!pending) return;
      try {
        const r = await (await fetch(`/api/checkout/${id}`)).json();
        if (r.status === "successful") {
          if (plan === "pass") pass = { token: r.token, exp: r.exp };
          else singles[r.imageId] = { token: r.token, exp: r.exp };
          save();
          $("payState").textContent = "✅ ชำระเงินสำเร็จ กำลังดาวน์โหลด...";
          $("payState").className = "ok";
          setTimeout(() => finish("hd"), 900);
          return;
        }
        if (r.status === "failed" || r.status === "expired" || r.status === "reversed") {
          $("payState").textContent = "รายการหมดอายุหรือไม่สำเร็จ กดย้อนกลับเพื่อลองใหม่";
          $("payState").className = "err";
          return;
        }
      } catch { /* network blip: keep polling */ }
      if (Date.now() - started < POLL_MAX_MS) poll(id, plan, started);
      else $("payState").textContent = "หมดเวลา กดย้อนกลับเพื่อสร้าง QR ใหม่";
    }, POLL_MS);
  }

  return {
    init,
    choose,
    isHD,
    passExpiry: () => (passValid() ? pass.exp : 0),
    onChange: (fn) => listeners.push(fn),
  };
}
