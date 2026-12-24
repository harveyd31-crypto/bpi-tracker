// Talks to the background worker and turns photos into finished pages.
import { FILTERS } from "./engine.js";

let w = null, n = 0, local = null; const waiting = new Map();
function giveUpOnWorker() { // very old phone, or the worker died: carry on in the page itself
  w = null; local = import("./jobs.js"); const left = [...waiting.values()]; waiting.clear(); left.forEach(p => p.no(new Error("worker stopped")));
}
function start() {
  if (w || local) return;
  try {
    w = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    w.onmessage = e => { const p = waiting.get(e.data.n); waiting.delete(e.data.n); if (p) e.data.err ? p.no(new Error(e.data.err)) : p.ok(e.data.r); };
    w.onerror = giveUpOnWorker;
  } catch { giveUpOnWorker(); }
}
export async function job(op, args, transfer = []) {
  start();
  if (local) return (await local).handle(op, args);
  return new Promise((ok, no) => { waiting.set(++n, { ok, no }); w.postMessage({ n, op, args }, transfer); });
}

export function loadImage(src) { return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("This picture can't be opened")); i.src = src; }); }
const MAX_IN = 4096; // enough for A4 at 300 dpi; also the largest canvas iPhones handle comfortably
export function pixels(src, max = MAX_IN) {
  const W = src.videoWidth || src.naturalWidth || src.width, H = src.videoHeight || src.naturalHeight || src.height, k = Math.min(1, max / Math.max(W, H));
  const c = document.createElement("canvas"); c.width = Math.round(W * k); c.height = Math.round(H * k);
  const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(src, 0, 0, c.width, c.height);
  const i = x.getImageData(0, 0, c.width, c.height); free(c); return { data: i.data, width: i.width, height: i.height };
}
export const free = c => { c.width = c.height = 0; }; // hand canvas memory back at once (iPhones need this)
export function toCanvas(img) { const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; c.getContext("2d").putImageData(new ImageData(img.data, img.width, img.height), 0, 0); return c; }
export const toBlob = (c, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error("Not enough memory for this page")), "image/jpeg", q));
function scaled(c, max) { const k = Math.min(1, max / Math.max(c.width, c.height)), t = document.createElement("canvas"); t.width = Math.max(1, Math.round(c.width * k)); t.height = Math.max(1, Math.round(c.height * k)); const x = t.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(c, 0, 0, t.width, t.height); return t; }
async function blobPixels(blob) { const u = URL.createObjectURL(blob); try { return pixels(await loadImage(u)); } finally { URL.revokeObjectURL(u); } }

// One page at a time, in order, so memory stays low however many pages are waiting
let chain = Promise.resolve();
export const queue = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

// photo + corners + filter → finished page
export async function makePage(page, firstPixels) {
  const a = { id: page.id, corners: page.corners, rot: page.rot, kind: page.kind, hint: page.hint };
  let r = firstPixels ? { miss: true } : await job("page", a);
  if (r.miss) { const img = firstPixels || await blobPixels(page.raw); r = await job("page", { ...a, img }, [img.data.buffer]); }
  const c = toCanvas(r.out), blob = await toBlob(c, 0.87), t = scaled(c, 260), thumb = t.toDataURL("image/jpeg", 0.62), res = { blob, url: URL.createObjectURL(blob), thumb, w: c.width, h: c.height, corners: r.corners, found: r.found };
  free(c); free(t); return res;
}
export async function previews(page) {
  const a = { id: page.id, corners: page.corners, rot: page.rot };
  let r = await job("previews", a);
  if (r.miss) { const img = await blobPixels(page.raw); await job("page", { ...a, kind: "original", img }, [img.data.buffer]); r = await job("previews", a); }
  if (r.miss) return null;
  return Object.fromEntries(r.list.map((i, k) => { const c = toCanvas(i), u = c.toDataURL("image/jpeg", 0.7); free(c); return [FILTERS[k], u]; }));
}
export async function findCorners(raw) { const u = URL.createObjectURL(raw); try { const img = pixels(await loadImage(u), 1100); return await job("find", { img }, [img.data.buffer]); } finally { URL.revokeObjectURL(u); } }

// Both sides of a card, life size, on one A4 sheet
export async function cardSheet(blobs) {
  const c = document.createElement("canvas"); c.width = 2480; c.height = 3508; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high";
  const mm = 2480 / 210, slot = c.height / (blobs.length + 1);
  for (let i = 0; i < blobs.length; i++) {
    const u = URL.createObjectURL(blobs[i]), im = await loadImage(u), r = im.naturalWidth / im.naturalHeight, long = Math.max(r, 1 / r) > 1.5 ? 85.6 : 125; // bank/ID card, else passport page
    const w1 = (r >= 1 ? long : long / Math.max(r, 1 / r)) * mm, w0 = Math.min(w1, slot * 0.92 * r), h0 = w0 / r, cy = blobs.length === 1 ? c.height * 0.3 : slot * (i + 1);
    x.drawImage(im, (c.width - w0) / 2, cy - h0 / 2, w0, h0); URL.revokeObjectURL(u);
  }
  const b = await toBlob(c, 0.9), t = scaled(c, 260), thumb = t.toDataURL("image/jpeg", 0.62); free(c); free(t); return { blob: b, thumb };
}

// Keep the whole document within its size limit, taking quality before resolution
export async function fitBudget(blobs, budget) {
  const total = blobs.reduce((s, b) => s + b.size, 0); if (total <= budget) return blobs;
  const out = [];
  for (const b of blobs) {
    const goal = Math.max(140e3, b.size * budget / total); if (b.size <= goal) { out.push(b); continue; }
    const u = URL.createObjectURL(b), im = await loadImage(u); let best = null;
    for (const max of [3200, 2600, 2100, 1700]) {
      const c = scaled(im, max); let lo = 0.45, hi = 0.86;
      for (let k = 0; k < 4 && hi - lo > 0.04; k++) { const q = k ? (lo + hi) / 2 : 0.7, z = await toBlob(c, q); if (z.size <= goal) { best = z; lo = q; } else hi = q; }
      free(c); if (best) break;
    }
    URL.revokeObjectURL(u); out.push(best || b);
  }
  return out;
}
export async function forReading(blob, max = 1300) { const u = URL.createObjectURL(blob); try { const c = scaled(await loadImage(u), max), s = c.toDataURL("image/jpeg", 0.75).split(",")[1]; free(c); return s; } finally { URL.revokeObjectURL(u); } }
