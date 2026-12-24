// The work done on a page. Shared by the background worker and the in-page fallback.
import { detect, refine, warp, rotate, filter, shrink, FILTERS } from "./engine.js";

let cache = { key: null, img: null, small: null }; // the last straightened page: changing filter is instant

export function handle(op, a) {
  if (op === "detect") return detect(a.img);
  if (op === "find") { const d = detect(a.img); return { ...d, corners: d.found ? refine(a.img, d.corners) : d.corners }; }
  if (op === "page") {
    let { corners } = a, found = true, key = a.id + JSON.stringify(corners);
    if (cache.key !== key || !corners) {
      if (!a.img) return { miss: true };
      if (!corners) { // new photo: find the page, or trust what the live view saw
        const d = detect(a.img); found = d.found || !!a.hint; corners = d.found ? d.corners : a.hint || d.corners;
        if (found) corners = refine(a.img, corners);
        corners = corners.map(c => c.map(v => Math.round(v * 1e4) / 1e4)); key = a.id + JSON.stringify(corners);
      }
      cache = { key: null, img: null, small: null };
      cache.img = warp(a.img, corners, a.max || 3200); cache.key = key;
    }
    return { out: rotate(filter(cache.img, a.kind), a.rot), corners, found };
  }
  if (op === "previews") {
    if (cache.key !== a.id + JSON.stringify(a.corners)) return { miss: true };
    cache.small ||= shrink(cache.img, 260);
    return { list: FILTERS.map(k => rotate(filter(cache.small, k), a.rot)) };
  }
  throw new Error("unknown job " + op);
}
export const buffersOf = r => [r?.out, ...(r?.list || [])].filter(Boolean).map(i => i.data.buffer);
