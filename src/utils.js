export const $ = (id) => document.getElementById(id);

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Free-tier copy: scaled down, optionally with a tiled watermark.
 * @param {HTMLCanvasElement} src
 * @param {number} scale      0..1
 * @param {string} [watermark]
 */
export function degrade(src, scale, watermark) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(src.width * scale));
  c.height = Math.max(1, Math.round(src.height * scale));
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, c.width, c.height);
  if (watermark) {
    const size = Math.max(12, c.width / 22);
    ctx.save();
    ctx.font = `600 ${size}px Prompt, sans-serif`;
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.strokeStyle = "rgba(0,0,0,.25)";
    ctx.lineWidth = Math.max(1, size / 18);
    ctx.textAlign = "center";
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(-Math.PI / 7);
    const stepX = ctx.measureText(watermark).width + size * 2, stepY = size * 3.2;
    const R = Math.hypot(c.width, c.height);
    for (let y = -R; y < R; y += stepY) {
      for (let x = -R + ((y / stepY) % 2) * stepX / 2; x < R; x += stepX) {
        ctx.strokeText(watermark, x, y);
        ctx.fillText(watermark, x, y);
      }
    }
    ctx.restore();
  }
  return c;
}

export function downloadCanvas(canvas, filename) {
  canvas.toBlob((blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, "image/png");
}
