// Page filters for BPI Scan, applied to a straightened page canvas.
import { enhance } from "../docscan.js";

export const FILTERS = [
  { id: "scan", label: "Scan" },
  { id: "color", label: "Colour" },
  { id: "gray", label: "Grey" },
  { id: "bw", label: "B&W" },
  { id: "original", label: "Original" },
];

export function copyCanvas(src) {
  const c = document.createElement("canvas"); c.width = src.width; c.height = src.height;
  c.getContext("2d").drawImage(src, 0, 0); return c;
}

export function rotate90(src) {
  const c = document.createElement("canvas"); c.width = src.height; c.height = src.width;
  const ctx = c.getContext("2d"); ctx.translate(c.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(src, 0, 0);
  return c;
}

// Stretch levels per channel (1st–99th percentile) for cleaner colour photos
function autoLevels(c) {
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
  const lo = [], hi = [];
  for (let k = 0; k < 3; k++) {
    const h = new Uint32Array(256); for (let i = k; i < d.length; i += 16) h[d[i]]++;
    const tot = h.reduce((a, b) => a + b, 0); let acc = 0, l = 0, u = 255;
    for (let v = 0; v < 256; v++) { acc += h[v]; if (acc > tot * 0.01) { l = v; break; } }
    acc = 0; for (let v = 255; v >= 0; v--) { acc += h[v]; if (acc > tot * 0.01) { u = v; break; } }
    lo.push(l); hi.push(Math.max(l + 20, u));
  }
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, (d[i + k] - lo[k]) * 255 / (hi[k] - lo[k])));
  ctx.putImageData(img, 0, 0); return c;
}

function toGray(c, curve) {
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (curve) v = curve(v);
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0); return c;
}

export function applyFilter(warped, filter) {
  const c = copyCanvas(warped);
  if (filter === "original") return c;
  if (filter === "color") return autoLevels(c);
  enhance(c);
  if (filter === "gray") return toGray(c);
  if (filter === "bw") return toGray(c, v => 255 / (1 + Math.exp(-(v - 165) / 14)));
  return c;
}

export function canvasToBlob(c, max = 1700, q = 0.8) {
  let src = c;
  const s = Math.min(1, max / Math.max(c.width, c.height));
  if (s < 1) { src = document.createElement("canvas"); src.width = Math.round(c.width * s); src.height = Math.round(c.height * s); src.getContext("2d").drawImage(c, 0, 0, src.width, src.height); }
  return new Promise(r => src.toBlob(r, "image/jpeg", q));
}

export function thumbDataUrl(c, w = 260) {
  const s = w / c.width, t = document.createElement("canvas");
  t.width = w; t.height = Math.round(c.height * s);
  t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL("image/jpeg", 0.6);
}
