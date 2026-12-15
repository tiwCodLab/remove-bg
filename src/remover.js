import { removeBackground } from "@imgly/background-removal";

/**
 * Remove the background of an image file in the browser.
 * @param {Blob} file
 * @param {(text: string, percent: number) => void} onProgress
 * @returns {Promise<Blob>} PNG with transparent background
 */
export function cutout(file, onProgress) {
  return removeBackground(file, {
    progress: (key, current, total) => {
      if (key.startsWith("fetch")) {
        const pct = total ? Math.round((current / total) * 100) : 0;
        onProgress(`กำลังโหลดโมเดล AI... ${pct}%`, Math.min(pct * 0.8, 80));
      } else if (key.startsWith("compute")) {
        onProgress("กำลังลบพื้นหลัง...", 90);
      }
    },
    output: { format: "image/png" },
  });
}
