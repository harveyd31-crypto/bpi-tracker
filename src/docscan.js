// Lightweight document scanner: find the page, straighten it, clean the lighting.
// No dependencies. Works on an HTMLImageElement or canvas.

const FULL = [[0, 0], [1, 0], [1, 1], [0, 1]]; // TL, TR, BR, BL as fractions

export function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

function grayAt(d, i) { return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }

function otsu(hist, total) {
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; thr = t; }
  }
  return thr;
}

// Returns 4 corners as fractions of the image [[x,y]...] TL,TR,BR,BL, plus whether a page was found.
export function detectQuad(img) {
  const W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
  const s = Math.min(1, 360 / Math.max(W0, H0));
  const w = Math.max(8, Math.round(W0 * s)), h = Math.max(8, Math.round(H0 * s));
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.filter = "blur(1.5px)"; ctx.drawImage(img, 0, 0, w, h); ctx.filter = "none";
  const d = ctx.getImageData(0, 0, w, h).data;

  // Paper = bright and fairly unsaturated. Score each pixel, then Otsu-threshold the score.
  const score = new Uint8Array(w * h), hist = new Array(256).fill(0);
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    const v = Math.max(0, Math.min(255, Math.round(grayAt(d, i) - 0.5 * (mx - mn))));
    score[p] = v; hist[v]++;
  }
  const thr = otsu(hist, w * h);
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) mask[p] = score[p] > thr ? 1 : 0;

  // Largest connected bright region
  const label = new Int32Array(w * h).fill(-1);
  let bestId = -1, bestSize = 0, id = 0;
  const stack = new Int32Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (!mask[p] || label[p] !== -1) continue;
    let sp = 0, size = 0; stack[sp++] = p; label[p] = id;
    while (sp) {
      const q = stack[--sp]; size++;
      const x = q % w, y = (q / w) | 0;
      if (x > 0 && mask[q - 1] && label[q - 1] === -1) { label[q - 1] = id; stack[sp++] = q - 1; }
      if (x < w - 1 && mask[q + 1] && label[q + 1] === -1) { label[q + 1] = id; stack[sp++] = q + 1; }
      if (y > 0 && mask[q - w] && label[q - w] === -1) { label[q - w] = id; stack[sp++] = q - w; }
      if (y < h - 1 && mask[q + w] && label[q + w] === -1) { label[q + w] = id; stack[sp++] = q + w; }
    }
    if (size > bestSize) { bestSize = size; bestId = id; }
    id++;
  }
  const frac = bestSize / (w * h);
  if (bestId < 0 || frac < 0.12) return { corners: FULL.map(c => [...c]), found: false };

  // Extreme points along the diagonals give the 4 corners
  let tl = [0, 0, Infinity], br = [0, 0, -Infinity], tr = [0, 0, -Infinity], bl = [0, 0, Infinity];
  for (let p = 0; p < w * h; p++) {
    if (label[p] !== bestId) continue;
    const x = p % w, y = (p / w) | 0, a = x + y, b = x - y;
    if (a < tl[2]) tl = [x, y, a]; if (a > br[2]) br = [x, y, a];
    if (b > tr[2]) tr = [x, y, b]; if (b < bl[2]) bl = [x, y, b];
  }
  const corners = [tl, tr, br, bl].map(([x, y]) => [x / (w - 1), y / (h - 1)]);
  const area = polyArea(corners);
  // Page touching all four edges, or a degenerate shape: keep full photo
  const nearFull = corners.every((c, i) => Math.hypot(c[0] - FULL[i][0], c[1] - FULL[i][1]) < 0.04);
  if (area < 0.12 || nearFull) return { corners: FULL.map(c => [...c]), found: false };
  return { corners, found: true };
}

function polyArea(c) {
  let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = c[i], [x2, y2] = c[(i + 1) % 4]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

// Homography mapping unit square (0,0),(1,0),(1,1),(0,1) → quad (pixels)
function squareToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let a, b, c, d, e, f, g, h;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) {
    a = x1 - x0; b = x2 - x1; c = x0; d = y1 - y0; e = y2 - y1; f = y0; g = 0; h = 0;
  } else {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den; h = (dx1 * dy3 - dx3 * dy1) / den;
    a = x1 - x0 + g * x1; b = x3 - x0 + h * x3; c = x0;
    d = y1 - y0 + g * y1; e = y3 - y0 + h * y3; f = y0;
  }
  return (u, v) => { const z = g * u + h * v + 1; return [(a * u + b * v + c) / z, (d * u + e * v + f) / z]; };
}

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

// Straighten the page. corners are fractions; returns a canvas.
export function warp(img, corners, maxSide = 2000) {
  const W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
  const q = corners.map(([x, y]) => [x * (W0 - 1), y * (H0 - 1)]);
  let ow = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), oh = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  const s = Math.min(1, maxSide / Math.max(ow, oh));
  ow = Math.max(1, Math.round(ow * s)); oh = Math.max(1, Math.round(oh * s));

  const src = document.createElement("canvas"); src.width = W0; src.height = H0;
  const sctx = src.getContext("2d", { willReadFrequently: true }); sctx.drawImage(img, 0, 0);
  const sd = sctx.getImageData(0, 0, W0, H0).data;
  const out = document.createElement("canvas"); out.width = ow; out.height = oh;
  const octx = out.getContext("2d"); const od = octx.createImageData(ow, oh);
  const H = squareToQuad(q);
  for (let y = 0; y < oh; y++) {
    const v = oh > 1 ? y / (oh - 1) : 0;
    for (let x = 0; x < ow; x++) {
      const [sx, sy] = H(ow > 1 ? x / (ow - 1) : 0, v);
      const x0 = Math.max(0, Math.min(W0 - 2, Math.floor(sx))), y0 = Math.max(0, Math.min(H0 - 2, Math.floor(sy)));
      const fx = Math.max(0, Math.min(1, sx - x0)), fy = Math.max(0, Math.min(1, sy - y0));
      const i00 = (y0 * W0 + x0) * 4, i10 = i00 + 4, i01 = i00 + W0 * 4, i11 = i01 + 4;
      const o = (y * ow + x) * 4;
      for (let k = 0; k < 3; k++) {
        od.data[o + k] = (sd[i00 + k] * (1 - fx) + sd[i10 + k] * fx) * (1 - fy) + (sd[i01 + k] * (1 - fx) + sd[i11 + k] * fx) * fy;
      }
      od.data[o + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}

// "Scan" look: flatten shadows/uneven light so the paper is white and the ink stays dark.
export function enhance(canvas) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  // Background estimate: heavy blur of a small copy (ink disappears, light gradient remains)
  const bw = Math.max(8, Math.round(w / 16)), bh = Math.max(8, Math.round(h / 16));
  const small = document.createElement("canvas"); small.width = bw; small.height = bh;
  const sctx = small.getContext("2d", { willReadFrequently: true });
  sctx.filter = "blur(2px)"; sctx.drawImage(canvas, 0, 0, bw, bh); sctx.filter = "none";
  // take a local max (dilate) so dark text doesn't pull the background down
  const sd = sctx.getImageData(0, 0, bw, bh), sdd = sd.data, tmp = new Uint8ClampedArray(sdd);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) for (let k = 0; k < 3; k++) {
    let m = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(bh - 1, y + 1); yy++)
      for (let xx = Math.max(0, x - 1); xx <= Math.min(bw - 1, x + 1); xx++) m = Math.max(m, tmp[(yy * bw + xx) * 4 + k]);
    sdd[(y * bw + x) * 4 + k] = m;
  }
  sctx.putImageData(sd, 0, 0);
  const big = document.createElement("canvas"); big.width = w; big.height = h;
  const bctx = big.getContext("2d", { willReadFrequently: true });
  bctx.imageSmoothingQuality = "high"; bctx.filter = "blur(8px)"; bctx.drawImage(small, 0, 0, w, h);
  const bg = bctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < d.length; i += 4) {
    // normalise each channel by the background, then desaturate the paper tint
    let r = Math.min(255, d[i] / Math.max(1, bg[i]) * 255);
    let g = Math.min(255, d[i + 1] / Math.max(1, bg[i + 1]) * 255);
    let b = Math.min(255, d[i + 2] / Math.max(1, bg[i + 2]) * 255);
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    const keep = sat > 60 ? 0.85 : 0.25; // keep coloured ink/stamps, grey out the rest
    r = l + (r - l) * keep; g = l + (g - l) * keep; b = l + (b - l) * keep;
    // contrast curve: push near-white to white, darken ink
    const curve = v => { const t = Math.max(0, Math.min(1, (v - 40) / (225 - 40))); return 255 * Math.pow(t, 1.35); };
    d[i] = curve(r); d[i + 1] = curve(g); d[i + 2] = curve(b);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function canvasToJpeg(canvas, q = 0.85) {
  const dataUrl = canvas.toDataURL("image/jpeg", q);
  return new Promise(res => canvas.toBlob(blob => res({ blob, dataUrl, b64: dataUrl.split(",")[1] }), "image/jpeg", q));
}

export { FULL };
