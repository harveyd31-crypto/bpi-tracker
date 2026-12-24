// Page filters for BPI Scan, applied to a straightened page canvas.
import { enhance } from "../../docscan.js";

export const FILTERS = [
  { id: "doc", label: "Document" },
  { id: "scan", label: "Bright" },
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

// "Document" colour filter: removes shadows and colour cast, keeps photos and colours natural
// (illumination is corrected with one smooth gain per area applied equally to R, G and B,
// so hues are preserved; then white balance, levels, light saturation and sharpening).
export function docColor(c) {
  const w = c.width, h = c.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h), d = img.data;

  // 1) illumination map: paper brightness, very smooth (text and photos don't count)
  const sw = Math.max(8, Math.round(w / 32)), sh = Math.max(8, Math.round(h / 32));
  const sm = document.createElement("canvas"); sm.width = sw; sm.height = sh;
  const sctx = sm.getContext("2d", { willReadFrequently: true });
  sctx.drawImage(c, 0, 0, sw, sh);
  const sd = sctx.getImageData(0, 0, sw, sh);
  let L = new Float32Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) L[i] = 0.299 * sd.data[i * 4] + 0.587 * sd.data[i * 4 + 1] + 0.114 * sd.data[i * 4 + 2];
  for (let pass = 0; pass < 3; pass++) { // dilate: keep the brightest (paper) around each cell
    const o = new Float32Array(L.length);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      let m = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(sh - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(sw - 1, x + 1); xx++) m = Math.max(m, L[yy * sw + xx]);
      o[y * sw + x] = m;
    }
    L = o;
  }
  const sorted = Float32Array.from(L).sort();
  const paper = sorted[Math.floor(sorted.length * 0.9)] || 230;      // typical paper brightness
  for (let i = 0; i < L.length; i++) { L[i] = Math.max(L[i], paper * 0.62); sd.data[i * 4] = sd.data[i * 4 + 1] = sd.data[i * 4 + 2] = Math.min(255, L[i]); sd.data[i * 4 + 3] = 255; }
  sctx.putImageData(sd, 0, 0);
  const big = document.createElement("canvas"); big.width = w; big.height = h;
  const bctx = big.getContext("2d", { willReadFrequently: true });
  bctx.imageSmoothingQuality = "high"; bctx.filter = `blur(${Math.round(Math.max(w, h) / 60)}px)`;
  bctx.drawImage(sm, 0, 0, w, h);
  const ill = bctx.getImageData(0, 0, w, h).data;

  // 2) apply gain (same for R,G,B) and collect stats for white balance + levels
  const target = 242;
  const hist = new Uint32Array(256);
  let wr = 0, wg = 0, wb = 0, wn = 0;
  for (let i = 0; i < d.length; i += 4) {
    const g = Math.min(1.7, Math.max(0.95, target / Math.max(1, ill[i])));
    const r = d[i] * g, gg = d[i + 1] * g, b = d[i + 2] * g;
    d[i] = r > 255 ? 255 : r; d[i + 1] = gg > 255 ? 255 : gg; d[i + 2] = b > 255 ? 255 : b;
    const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0; hist[l]++;
    if (l > 200 && Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) < 40) { wr += d[i]; wg += d[i + 1]; wb += d[i + 2]; wn++; }
  }
  // white balance from near-neutral bright pixels (the paper)
  let fr = 1, fg = 1, fb = 1;
  if (wn > 500) { const m = (wr + wg + wb) / (3 * wn); fr = Math.min(1.25, Math.max(0.8, m / (wr / wn))); fg = Math.min(1.25, Math.max(0.8, m / (wg / wn))); fb = Math.min(1.25, Math.max(0.8, m / (wb / wn))); }
  // levels: 0.5% darkest → black, 1% brightest → white
  const tot = (d.length / 4); let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > tot * 0.005) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > tot * 0.06) { hi = v; break; } } // paper → white
  lo = Math.min(lo, 60); hi = Math.max(hi, lo + 80);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) { const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo))); lut[v] = 255 * Math.pow(t, 1.08); }
  const SAT = 1.12;
  for (let i = 0; i < d.length; i += 4) {
    let r = lut[Math.min(255, d[i] * fr) | 0], g = lut[Math.min(255, d[i + 1] * fg) | 0], b = lut[Math.min(255, d[i + 2] * fb) | 0];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    d[i] = l + (r - l) * SAT; d[i + 1] = l + (g - l) * SAT; d[i + 2] = l + (b - l) * SAT;
  }
  ctx.putImageData(img, 0, 0);
  return sharpen(c, 0.55);
}

// Unsharp mask for crisp text
export function sharpen(c, amount = 0.5) {
  const w = c.width, h = c.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const bl = document.createElement("canvas"); bl.width = w; bl.height = h;
  const blc = bl.getContext("2d", { willReadFrequently: true });
  blc.filter = `blur(${Math.max(0.8, Math.max(w, h) / 2500)}px)`; blc.drawImage(c, 0, 0);
  const o = ctx.getImageData(0, 0, w, h), b = blc.getImageData(0, 0, w, h).data, d = o.data;
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) d[i + k] = d[i + k] + amount * (d[i + k] - b[i + k]);
  ctx.putImageData(o, 0, 0); return c;
}

export function applyFilter(warped, filter) {
  const c = copyCanvas(warped);
  if (filter === "original") return c;
  if (filter === "doc") return docColor(c);
  if (filter === "color") return autoLevels(c);
  enhance(c);
  if (filter === "gray") return toGray(c);
  if (filter === "bw") return toGray(c, v => 255 / (1 + Math.exp(-(v - 165) / 14)));
  return c;
}

// Export a page as JPEG within a size budget (bytes). Starts at A4 300 dpi and best quality,
// lowers quality first, then resolution, until it fits.
export async function canvasToBudgetBlob(c, budget = 2 * 1024 * 1024) {
  let max = 2480;
  for (let tries = 0; tries < 6; tries++) {
    let lo = 0.5, hi = 0.93, best = null;
    const first = await canvasToBlob(c, max, hi);
    if (first.size <= budget) return first;
    for (let k = 0; k < 6; k++) { // binary search the highest quality that fits
      const q = (lo + hi) / 2, b = await canvasToBlob(c, max, q);
      if (b.size <= budget) { best = b; lo = q; } else hi = q;
    }
    if (best) return best;
    max = Math.round(max * 0.8);
  }
  return canvasToBlob(c, 1200, 0.6);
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
