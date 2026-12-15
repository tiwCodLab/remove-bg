import { removeBackground } from "@imgly/background-removal";

// isnet_quint8 ≈ 44MB vs the default isnet_fp16 ≈ 88MB: half the first-visit
// download and memory, slightly softer edges. Use "isnet_fp16" for best quality.
const MODEL = "isnet_quint8";

// No progress for this long = treat as stuck (slow/blocked network)
const STALL_MS = 60_000;

/**
 * Remove the background of an image file in the browser.
 * @param {Blob} file
 * @param {(text: string, percent: number) => void} onProgress
 * @returns {Promise<Blob>} PNG with transparent background
 */
export function cutout(file, onProgress) {
  let timer, fail;
  const stalled = new Promise((_, reject) => { fail = reject; });
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => fail(new Error(
      "โหลดโมเดล AI ไม่ขยับเลยนานเกิน 1 นาที อินเทอร์เน็ตอาจช้าหรือถูกบล็อก (เช่น ตัวบล็อกโฆษณา / ไฟร์วอลล์ที่ทำงาน) ลองรีเฟรชแล้วทำใหม่"
    )), STALL_MS);
  };
  arm();

  const work = removeBackground(file, {
    model: MODEL,
    progress: (key, current, total) => {
      // only the download can stall; computing is local and may be slow on old PCs
      if (key.startsWith("compute")) clearTimeout(timer); else arm();
      if (key.startsWith("fetch")) {
        const pct = total ? Math.round((current / total) * 100) : 0;
        onProgress(`กำลังโหลดโมเดล AI (ครั้งแรกประมาณ 55MB)... ${pct}%`, Math.min(pct * 0.8, 80));
      } else if (key.startsWith("compute")) {
        onProgress("กำลังลบพื้นหลัง...", 90);
      }
    },
    output: { format: "image/png" },
  });

  return Promise.race([work, stalled]).finally(() => clearTimeout(timer));
}
