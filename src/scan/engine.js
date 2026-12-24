// BPI Scan image engine: finds the page, straightens it and cleans it up.
// Plain arithmetic on pixel arrays ({data, width, height}, RGBA), so it gives the same result on
// every phone (Safari has no canvas blur) and runs in a background worker.

export const FULL = [[0, 0], [1, 0], [1, 1], [0, 1]]; // corners as fractions: TL, TR, BR, BL
export const OUT = 0.1; // a corner may lie this far outside the photo
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

// ─── Helpers ──────────────────────────────────────────────────────────────────
export function shrink(img, max) { // area-averaged reduction
  const { data: s, width: W, height: H } = img, k = Math.max(W, H) / max;
  if (k <= 1) return img;
  const w = Math.max(1, Math.round(W / k)), h = Math.max(1, Math.round(H / k)), out = new Uint8ClampedArray(w * h * 4);
  const st = Math.max(1, Math.floor(k / 3));
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * H / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * H / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * W / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * W / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy += st) for (let xx = x0, i = (yy * W + x0) * 4; xx < x1; xx += st, i += 4 * st) { r += s[i]; g += s[i + 1]; b += s[i + 2]; n++; }
      const o = (y * w + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

// Separable box blur of a one-channel array, radius r
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const o = y * w; let s = 0;
    for (let x = -r; x <= r; x++) s += src[o + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) { tmp[o + x] = s / n; s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; }
  }
  const col = new Float32Array(w);
  for (let y = -r; y <= r; y++) { const o = clamp(y, 0, h - 1) * w; for (let x = 0; x < w; x++) col[x] += tmp[o + x]; }
  for (let y = 0; y < h; y++) {
    const o = y * w, a = Math.min(h - 1, y + r + 1) * w, b = Math.max(0, y - r) * w;
    for (let x = 0; x < w; x++) { out[o + x] = col[x] / n; col[x] += tmp[a + x] - tmp[b + x]; }
  }
  return out;
}

function planes(img, passes) { // smoothed R, G, B
  const { data: d, width: w, height: h } = img, ch = [0, 1, 2].map(k => { const a = new Float32Array(w * h); for (let p = 0, i = k; p < w * h; p++, i += 4) a[p] = d[i]; return a; });
  return ch.map(a => { for (let k = 0; k < passes; k++) a = boxBlur(a, w, h, 1); return a; });
}

export function polyArea(c) {
  let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = c[i], [x2, y2] = c[(i + 1) % 4]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

// Order any 4 points as TL, TR, BR, BL (clockwise on screen)
function orderQuad(q) {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  const s = [...q].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0, best = Infinity;
  for (let i = 0; i < 4; i++) { const v = s[i][0] + s[i][1]; if (v < best) { best = v; k = i; } }
  return [0, 1, 2, 3].map(i => s[(k + i) % 4]);
}

function goodShape(q, w, h, minArea) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const ux = a[0] - b[0], uy = a[1] - b[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy); if (lu < 0.12 * Math.min(w, h) || lv < 0.12 * Math.min(w, h)) return false;
    const cos = (ux * vx + uy * vy) / (lu * lv); if (Math.abs(cos) > 0.62) return false; // corners between 52° and 128°
    const cr = Math.sign(ux * vy - uy * vx); if (sign && cr !== sign) return false; sign = cr;
  }
  for (let i = 0; i < 2; i++) { const a = hyp(q[i], q[i + 1]), b = hyp(q[i + 2], q[(i + 3) % 4]); if (Math.max(a, b) / Math.min(a, b) > 2.2) return false; }
  return polyArea(q) >= minArea * w * h;
}

// ─── Page detection ───────────────────────────────────────────────────────────
// Straight edges are collected with a Hough transform, every plausible four-sided shape is built
// from them, and each one is scored by how well its sides separate two different surfaces.
// Returns { corners (fractions), found, partial, score }.
export function detect(input) {
  const img = shrink(input, 300), { width: w, height: h } = img, N = w * h;
  const none = { corners: FULL.map(c => [...c]), found: false, partial: false, score: 0 };
  if (w < 40 || h < 40) return none;
  const [R, G, B] = planes(img, 2);
  const mag = new Float32Array(N), gx = new Float32Array(N), gy = new Float32Array(N);
  const hist = new Uint32Array(256);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = y * w + x; let bm = 0, bx = 0, by = 0;
    for (const c of [R, G, B]) {
      const X = (c[p + 1] - c[p - 1]) * 2 + c[p - w + 1] - c[p - w - 1] + c[p + w + 1] - c[p + w - 1];
      const Y = (c[p + w] - c[p - w]) * 2 + c[p + w - 1] - c[p - w - 1] + c[p + w + 1] - c[p - w + 1];
      const m = X * X + Y * Y; if (m > bm) { bm = m; bx = X; by = Y; }
    }
    bm = Math.sqrt(bm) / 4; mag[p] = bm; gx[p] = bx; gy[p] = by; hist[Math.min(255, bm * 4) | 0]++;
  }
  let acc = 0, T = 3; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > N * 0.8) { T = v / 4; break; } }
  T = clamp(T, 1.6, 9);

  // edge points (local maxima across the edge) vote for lines
  const AN = 180, diag = Math.hypot(w, h), RN = Math.ceil(diag) + 3, acc2 = new Float32Array(AN * RN), cx = w / 2, cy = h / 2;
  const cosT = new Float32Array(AN), sinT = new Float32Array(AN); for (let a = 0; a < AN; a++) { cosT[a] = Math.cos(a * Math.PI / AN); sinT[a] = Math.sin(a * Math.PI / AN); }
  const edge = new Uint8Array(N);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const p = y * w + x, m = mag[p]; if (m < T) continue;
    const ax = Math.abs(gx[p]), ay = Math.abs(gy[p]);
    const off = ay > ax * 2.4 ? w : ax > ay * 2.4 ? 1 : gx[p] * gy[p] > 0 ? w + 1 : w - 1;
    if (m < mag[p - off] || m <= mag[p + off]) continue;
    edge[p] = 1;
    let th = Math.atan2(gy[p], gx[p]); if (th < 0) th += Math.PI;
    const a0 = Math.round(th / Math.PI * AN), v = Math.min(m, T * 3);
    for (let da = -3; da <= 3; da++) {
      const a = (a0 + da + AN) % AN, r = Math.round((x - cx) * cosT[a] + (y - cy) * sinT[a] + diag / 2) + 1;
      acc2[a * RN + r] += v;
    }
  }
  const sm = new Float32Array(AN * RN);
  for (let a = 0; a < AN; a++) for (let r = 1; r < RN - 1; r++) sm[a * RN + r] = acc2[a * RN + r] + 0.6 * (acc2[a * RN + r - 1] + acc2[a * RN + r + 1]);
  const lines = [], minVote = T * 0.1 * Math.min(w, h);
  while (lines.length < 22) {
    let bi = 0, bv = 0; for (let i = 0; i < sm.length; i++) if (sm[i] > bv) { bv = sm[i]; bi = i; }
    if (bv < minVote) break;
    const a = (bi / RN) | 0, r = bi % RN;
    lines.push({ a, r: r - 1 - diag / 2, v: bv });
    for (let da = -7; da <= 7; da++) { // clear the neighbourhood of this line
      let aa = a + da, rr = r; if (aa < 0 || aa >= AN) { aa = (aa + AN) % AN; rr = Math.round(diag - (r - 1)) + 1; }
      for (let dr = -7; dr <= 7; dr++) { const q = rr + dr; if (q >= 0 && q < RN) sm[aa * RN + q] = 0; }
    }
  }
  // the photo's own borders stand in for sides that are out of the frame
  const NL = lines.length;
  lines.push({ a: 0, r: -cx + 1, v: 0, b: 1 }, { a: 0, r: cx - 2, v: 0, b: 1 }, { a: 90, r: -cy + 1, v: 0, b: 1 }, { a: 90, r: cy - 2, v: 0, b: 1 });

  const at = (x, y) => clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1);
  function sideScore(p, q, inx, iny) { // p→q, (inx,iny) unit normal pointing inside the page
    const n = 26, dx = q[0] - p[0], dy = q[1] - p[1]; let hit = 0, sr = 0, sg = 0, sb = 0, sa = 0, lum = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      const t = 0.04 + 0.92 * i / (n - 1), x = p[0] + dx * t, y = p[1] + dy * t;
      if (x < -1 || y < -1 || x > w || y > h) { cnt += 0.5; continue; }
      cnt++;
      let ok = 0; for (let o = -2; o <= 2 && !ok; o++) { const k = at(x + inx * o, y + iny * o); if (mag[k] >= T && Math.abs(gx[k] * inx + gy[k] * iny) > 0.86 * Math.hypot(gx[k], gy[k])) ok = 1; }
      hit += ok;
      const a = at(x + inx * 4, y + iny * 4), b = at(x - inx * 4, y - iny * 4);
      const r = R[a] - R[b], g = G[a] - G[b], bl = B[a] - B[b]; sr += r; sg += g; sb += bl; sa += Math.hypot(r, g, bl); lum += r + g + bl;
    }
    const mean = Math.hypot(sr, sg, sb), step = Math.min(1, mean / cnt / 22) * (mean / (sa + 1e-6));
    return { s: (hit / cnt) * (0.4 + 0.6 * step), hit: hit / cnt, bright: lum > 0, d: [sr / cnt, sg / cnt, sb / cnt], dm: mean / cnt };
  }
  // A sheet's side stops at its corners. If the same edge carries on past one, that corner is
  // really a line printed on the page (a table) or an edge of the desk.
  function runsOn(c, dx, dy, nx, ny, d, dm) {
    let hit = 0, n = 0;
    for (let k = 0; k < 9; k++) {
      const o = 7 + k * 2.6, x = c[0] + dx * o, y = c[1] + dy * o; if (x < 5 || y < 5 || x > w - 6 || y > h - 6) break; n++;
      let ok = 0; for (let e = -2; e <= 2 && !ok; e++) { const i = at(x + nx * e, y + ny * e); if (mag[i] >= T * 0.8 && Math.abs(gx[i] * nx + gy[i] * ny) > 0.86 * Math.hypot(gx[i], gy[i])) ok = 1; }
      const a = at(x + nx * 4, y + ny * 4), b = at(x - nx * 4, y - ny * 4), dot = ((R[a] - R[b]) * d[0] + (G[a] - G[b]) * d[1] + (B[a] - B[b]) * d[2]) / (dm + 1e-6);
      if (ok && dot > dm * 0.35) hit++;
    }
    return n >= 5 && hit / n > 0.65 ? 1 : 0;
  }
  function score(q, virt) {
    let sum = 0, min = 1, bright = 0, real = 0, on = 0;
    for (let i = 0; i < 4; i++) {
      if (virt?.[i]) { sum += 0.2; min = Math.min(min, 0.25); continue; }
      const p = q[i], r = q[(i + 1) % 4], l = hyp(p, r); let nx = -(r[1] - p[1]) / l, ny = (r[0] - p[0]) / l;
      const c0 = (q[0][0] + q[2][0]) / 2, c1 = (q[0][1] + q[2][1]) / 2;
      if ((c0 - p[0]) * nx + (c1 - p[1]) * ny < 0) { nx = -nx; ny = -ny; }
      const s = sideScore(p, r, nx, ny); sum += s.s; min = Math.min(min, s.s); if (s.bright) bright++; real++;
      if (s.hit < (virt ? 0.7 : 0.5)) return 0;
      const ux = (r[0] - p[0]) / l, uy = (r[1] - p[1]) / l; on += runsOn(p, -ux, -uy, nx, ny, s.d, s.dm) + runsOn(r, ux, uy, nx, ny, s.d, s.dm);
    }
    return (0.55 * sum / 4 + 0.45 * min) * Math.pow(polyArea(q) / N, 0.3) * (0.86 + 0.14 * bright / real) * Math.pow(0.8, on);
  }
  const cross = (l, m) => {
    const c1 = cosT[l.a], s1 = sinT[l.a], c2 = cosT[m.a], s2 = sinT[m.a], det = c1 * s2 - c2 * s1;
    if (Math.abs(det) < 0.3) return null; return [(l.r * s2 - m.r * s1) / det + cx, (c1 * m.r - c2 * l.r) / det + cy];
  };
  const pairs = [], gap = 0.2 * Math.min(w, h);
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const l = lines[i], m = lines[j]; if (l.b && m.b) continue;
    let d = Math.abs(l.a - m.a), r2 = m.r; if (d > 90) { d = 180 - d; r2 = -r2; } if (d > 32 || Math.abs(l.r - r2) < gap) continue;
    pairs.push([l, m]);
  }
  let best = null, bs = 0;
  const consider = (q, virt) => { const s = score(q, virt); if (s > bs) { bs = s; best = { q, virt: !!virt?.some(Boolean) }; } };
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    const [a, b] = pairs[i], [c, d] = pairs[j]; if (a === c || a === d || b === c || b === d) continue;
    const nb = (a.b ? 1 : 0) + (b.b ? 1 : 0) + (c.b ? 1 : 0) + (d.b ? 1 : 0); if (nb > 1) continue;
    const p = cross(a, c), q = cross(c, b), r = cross(b, d), s = cross(d, a); if (!p || !q || !r || !s) continue;
    const Q = [p, q, r, s], tol = 0.11 * Math.max(w, h);
    if (Q.some(z => z[0] < -tol || z[1] < -tol || z[0] > w + tol || z[1] > h + tol) || !goodShape(Q, w, h, 0.09)) continue;
    consider(Q, nb ? [c.b, b.b, d.b, a.b] : null); // side i runs from corner i to i+1, on lines c, b, d, a
  }
  for (const q of blobQuads(img)) if (goodShape(q, w, h, 0.09)) consider(q, null);
  if (!best || bs < (best.virt ? 0.36 : 0.2) || NL < 2) return none;
  const corners = orderQuad(best.q).map(([x, y]) => [clamp(x / (w - 1), -OUT, 1 + OUT), clamp(y / (h - 1), -OUT, 1 + OUT)]);
  if (corners.every((c, i) => hyp(c, FULL[i]) < 0.03)) return none;
  return { corners, found: true, partial: best.virt, score: bs };
}

// Second opinion: the biggest bright, unsaturated region (good for torn or curved paper)
function blobQuads(img) {
  const { data: d, width: w, height: h } = img, N = w * h, sc = new Uint8Array(N), hist = new Float64Array(256);
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    const v = Math.max(0, 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] - 0.5 * (mx - mn)) | 0; sc[p] = v; hist[v]++;
  }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = N - wB; if (!wF) break; sB += t * hist[t]; const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2; if (v > best) { best = v; thr = t; } }
  const seen = new Uint8Array(N), stack = new Int32Array(N); let top = null, topN = N * 0.1;
  for (let p = 0; p < N; p++) {
    if (seen[p] || sc[p] <= thr) continue;
    let sp = 0, size = 0; stack[sp++] = p; seen[p] = 1;
    const e = [[Infinity], [-Infinity], [-Infinity], [Infinity]]; // extremes along the two diagonals
    while (sp) {
      const q = stack[--sp]; size++; const x = q % w, y = (q / w) | 0, a = x + y, b = x - y;
      if (a < e[0][0]) e[0] = [a, x, y]; if (b > e[1][0]) e[1] = [b, x, y]; if (a > e[2][0]) e[2] = [a, x, y]; if (b < e[3][0]) e[3] = [b, x, y];
      if (x > 0 && !seen[q - 1] && sc[q - 1] > thr) { seen[q - 1] = 1; stack[sp++] = q - 1; }
      if (x < w - 1 && !seen[q + 1] && sc[q + 1] > thr) { seen[q + 1] = 1; stack[sp++] = q + 1; }
      if (y > 0 && !seen[q - w] && sc[q - w] > thr) { seen[q - w] = 1; stack[sp++] = q - w; }
      if (y < h - 1 && !seen[q + w] && sc[q + w] > thr) { seen[q + w] = 1; stack[sp++] = q + w; }
    }
    if (size > topN) { topN = size; top = e; }
  }
  return top ? [top.map(v => [v[1], v[2]])] : [];
}

// Snap the corners onto the real paper edge using a larger copy of the photo
export function refine(input, corners) {
  const img = shrink(input, 1100), { width: w, height: h } = img, P = planes(img, 1);
  const q = corners.map(([x, y]) => [x * (w - 1), y * (h - 1)]), Rr = Math.max(5, Math.round(Math.max(w, h) / 90));
  const c0 = (q[0][0] + q[2][0]) / 2, c1 = (q[0][1] + q[2][1]) / 2;
  const L = q.map((p, i) => {
    const r = q[(i + 1) % 4], len = hyp(p, r), ux = (r[0] - p[0]) / len, uy = (r[1] - p[1]) / len; let nx = -uy, ny = ux;
    if ((c0 - p[0]) * nx + (c1 - p[1]) * ny < 0) { nx = -nx; ny = -ny; }
    const border = [p, r].every(z => z[0] < 3 || z[0] > w - 4) || [p, r].every(z => z[1] < 3 || z[1] > h - 4);
    const base = { x: p[0], y: p[1], ux, uy }; if (border) return base;
    const S = 60, sam = [];
    for (let k = 0; k < S; k++) {
      const t = len * (0.03 + 0.94 * k / (S - 1)), X = p[0] + ux * t, Y = p[1] + uy * t; let bo = 0, bv = 0;
      for (let o = -Rr; o <= Rr; o++) {
        let v = 0;
        for (const c of P) {
          let d = 0; for (let s = 1; s <= 3; s++) {
            const xa = Math.round(X + nx * (o + s)), ya = Math.round(Y + ny * (o + s)), xb = Math.round(X + nx * (o - s)), yb = Math.round(Y + ny * (o - s));
            if (xa < 0 || ya < 0 || xb < 0 || yb < 0 || xa >= w || xb >= w || ya >= h || yb >= h) { d = 0; break; }
            d += c[ya * w + xa] - c[yb * w + xb];
          }
          v += Math.abs(d);
        }
        v *= 1 - 0.45 * Math.abs(o) / Rr; if (v > bv) { bv = v; bo = o; }
      }
      if (bv > 12) sam.push([t, bo, Math.min(bv, 120)]);
    }
    if (sam.length < S * 0.4) return base;
    let a = 0, b = 0, ok = 0; // offset = a + b·t, robust fit
    const med = sam.map(s => s[1]).sort((m, n) => m - n)[sam.length >> 1]; a = med;
    for (let it = 0; it < 8; it++) {
      const tol = it < 3 ? Rr / 2 : 1.6; let sw = 0, st = 0, so = 0, stt = 0, sto = 0; ok = 0;
      for (const [t, o, m] of sam) { const e = Math.abs(o - a - b * t), wt = m / (1 + (e / tol) ** 4); if (e < tol * 1.5) ok++; sw += wt; st += wt * t; so += wt * o; stt += wt * t * t; sto += wt * t * o; }
      const D = sw * stt - st * st; if (Math.abs(D) < 1e-6) break; b = (sw * sto - st * so) / D; a = (so - b * st) / sw;
    }
    if (ok < sam.length * 0.45) return base;
    const x0 = p[0] + nx * a, y0 = p[1] + ny * a, x1 = r[0] + nx * (a + b * len), y1 = r[1] + ny * (a + b * len), l2 = Math.hypot(x1 - x0, y1 - y0);
    return { x: x0, y: y0, ux: (x1 - x0) / l2, uy: (y1 - y0) / l2 };
  });
  const out = L.map((m, i) => { // corner i = side i-1 ∩ side i
    const l = L[(i + 3) % 4], det = l.ux * m.uy - l.uy * m.ux; if (Math.abs(det) < 0.2) return corners[i];
    const t = ((m.x - l.x) * m.uy - (m.y - l.y) * m.ux) / det;
    return [clamp((l.x + l.ux * t) / (w - 1), -OUT, 1 + OUT), clamp((l.y + l.uy * t) / (h - 1), -OUT, 1 + OUT)];
  });
  return out.every((c, i) => hyp(c, corners[i]) < 0.05) ? out : corners;
}

// ─── Straightening ────────────────────────────────────────────────────────────
// Width ÷ height of the real sheet, worked out from the perspective
export function trueRatio(q, W, H) {
  const m = q.map(([x, y]) => [x * W - W / 2, y * H - H / 2, 1]), [m1, m2, m4, m3] = m; // TL TR BR BL
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k2 = dt(cr(m1, m4), m3) / dt(cr(m2, m4), m3), k3 = dt(cr(m1, m4), m2) / dt(cr(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]), n3 = m3.map((v, i) => k3 * v - m1[i]);
  const L = Math.max(W, H), f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  const f = f2 > 0 && Math.sqrt(f2) > 0.6 * L && Math.sqrt(f2) < 1.3 * L ? Math.sqrt(f2) : 0.8 * L;
  const len = n => Math.sqrt((n[0] * n[0] + n[1] * n[1]) / (f * f) + n[2] * n[2]);
  const px = q.map(([x, y]) => [x * W, y * H]), side = (hyp(px[0], px[1]) + hyp(px[3], px[2])) / (hyp(px[0], px[3]) + hyp(px[1], px[2]));
  let r = len(n2) / len(n3); if (!isFinite(r)) r = side; r = clamp(r, side * 0.72, side * 1.4);
  for (const s of [Math.SQRT2, 1.586, 11 / 8.5]) for (const z of [s, 1 / s]) if (Math.abs(r / z - 1) < 0.03) return z; // A4, card, letter
  return r;
}

export function warp(img, corners, maxSide = 3000) {
  const { data: s, width: W, height: H } = img, q = corners.map(([x, y]) => [x * (W - 1), y * (H - 1)]);
  let ow = Math.max(hyp(q[0], q[1]), hyp(q[3], q[2])), oh = Math.max(hyp(q[0], q[3]), hyp(q[1], q[2]));
  const full = corners.every((c, i) => hyp(c, FULL[i]) < 0.001), r = full ? W / H : trueRatio(corners, W, H);
  if (ow / oh > r) oh = ow / r; else ow = oh * r;
  const k = Math.min(1, maxSide / Math.max(ow, oh)); ow = Math.max(1, Math.round(ow * k)); oh = Math.max(1, Math.round(oh * k));
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3, den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den, hh = (dx1 * dy3 - dx3 * dy1) / den;
  const a = x1 - x0 + g * x1, b = x3 - x0 + hh * x3, d = y1 - y0 + g * y1, e = y3 - y0 + hh * y3;
  const out = new Uint8ClampedArray(ow * oh * 4), W4 = W * 4;
  for (let y = 0, o = 0; y < oh; y++) {
    const v = (y + 0.5) / oh; let X = b * v + x0, Y = e * v + y0, Z = hh * v + 1; const du = 1 / ow, sx = a * du, sy = d * du, sz = g * du;
    X += sx / 2; Y += sy / 2; Z += sz / 2;
    for (let x = 0; x < ow; x++, o += 4) {
      let fx = X / Z, fy = Y / Z; X += sx; Y += sy; Z += sz;
      fx = fx < 0 ? 0 : fx > W - 1.001 ? W - 1.001 : fx; fy = fy < 0 ? 0 : fy > H - 1.001 ? H - 1.001 : fy;
      const ix = fx | 0, iy = fy | 0, i = iy * W4 + ix * 4; fx -= ix; fy -= iy;
      const w11 = fx * fy, w10 = fx - w11, w01 = fy - w11, w00 = 1 - fx - w01;
      out[o] = s[i] * w00 + s[i + 4] * w10 + s[i + W4] * w01 + s[i + W4 + 4] * w11;
      out[o + 1] = s[i + 1] * w00 + s[i + 5] * w10 + s[i + W4 + 1] * w01 + s[i + W4 + 5] * w11;
      out[o + 2] = s[i + 2] * w00 + s[i + 6] * w10 + s[i + W4 + 2] * w01 + s[i + W4 + 6] * w11;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: ow, height: oh };
}

export function rotate(img, turns) {
  turns = ((turns % 4) + 4) % 4; if (!turns) return img;
  const { width: w, height: h } = img, s = new Uint32Array(img.data.buffer, img.data.byteOffset, w * h), out = new Uint32Array(w * h), nw = turns % 2 ? h : w;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[turns === 1 ? x * nw + (h - 1 - y) : turns === 2 ? (h - 1 - y) * nw + (w - 1 - x) : (w - 1 - x) * nw + y] = s[y * w + x];
  return { data: new Uint8ClampedArray(out.buffer), width: nw, height: turns % 2 ? w : h };
}

// ─── Filters ──────────────────────────────────────────────────────────────────
// Paper colour everywhere on the page (shadows included), as a coarse grid
function paperMap(img) {
  const { data: d, width: w, height: h } = img, cell = Math.max(4, Math.max(w, h) / 90), gw = Math.max(2, Math.ceil(w / cell)), gh = Math.max(2, Math.ceil(h / cell)), n = gw * gh;
  const c = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], L = new Float32Array(n), st = Math.max(1, Math.floor(cell / 9)), hist = new Uint16Array(64);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { // brightest quarter of each cell = the paper between the letters
    const xa = Math.floor(x * w / gw), xb = Math.floor((x + 1) * w / gw), ya = Math.floor(y * h / gh), yb = Math.floor((y + 1) * h / gh); hist.fill(0); let t = 0;
    for (let yy = ya; yy < yb; yy += st) for (let xx = xa, i = (yy * w + xa) * 4; xx < xb; xx += st, i += 4 * st) { hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 10]++; t++; }
    let a = 0, v = 63; for (; v > 0; v--) { a += hist[v]; if (a >= t * 0.3) break; }
    let r = 0, g = 0, b = 0, k = 0;
    for (let yy = ya; yy < yb; yy += st) for (let xx = xa, i = (yy * w + xa) * 4; xx < xb; xx += st, i += 4 * st) if ((d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 10 >= v) { r += d[i]; g += d[i + 1]; b += d[i + 2]; k++; }
    const p = y * gw + x; k = k || 1; c[0][p] = r / k; c[1][p] = g / k; c[2][p] = b / k; L[p] = 0.3 * r / k + 0.59 * g / k + 0.11 * b / k;
  }
  // close small dark gaps (big letters, lines): take the brightest neighbour, then shrink back
  const idx = new Int32Array(n).map((_, i) => i), pass = (src, up) => { const o = new Int32Array(n); for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { let m = src[y * gw + x]; for (let yy = Math.max(0, y - 1); yy <= Math.min(gh - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(gw - 1, x + 1); xx++) { const q = src[yy * gw + xx]; if (up ? L[q] > L[m] : L[q] < L[m]) m = q; } o[y * gw + x] = m; } return o; };
  const cl = pass(pass(pass(pass(idx, 1), 1), 0), 0), g = c.map(a => Float32Array.from(cl, i => a[i])), GL = Float32Array.from(cl, i => L[i]);
  const so = Float32Array.from(GL).sort(), P = so[Math.floor(n * 0.85)] || 1, med = [0, 1, 2].map(k => { const r = []; for (let i = 0; i < n; i++) if (GL[i] > P * 0.75) r.push(g[k][i] / GL[i]); r.sort((x, y) => x - y); return r[r.length >> 1] || 1; });
  // coloured or very dark areas (stamps, logos, photos) are not paper: fill them from around
  const known = new Uint8Array(n); let kn = 0;
  for (let i = 0; i < n; i++) { const dev = Math.max(...[0, 1, 2].map(k => Math.abs(g[k][i] / (GL[i] + 1) - med[k]))); if (GL[i] > P * 0.33 && dev < 0.13) { known[i] = 1; kn++; } }
  if (kn < n * 0.08) { g.forEach((a, k) => a.fill(P * med[k])); known.fill(1); }
  for (let guard = 0, left = true; left && guard < gw + gh; guard++) {
    left = false; const add = [];
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const p = y * gw + x; if (known[p]) continue; let s0 = 0, s1 = 0, s2 = 0, m = 0; for (let yy = Math.max(0, y - 1); yy <= Math.min(gh - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(gw - 1, x + 1); xx++) { const q = yy * gw + xx; if (known[q]) { s0 += g[0][q]; s1 += g[1][q]; s2 += g[2][q]; m++; } } if (m) add.push([p, s0 / m, s1 / m, s2 / m]); else left = true; }
    for (const [p, a, b, e] of add) { g[0][p] = a; g[1][p] = b; g[2][p] = e; known[p] = 1; } if (!add.length) break;
  }
  return { gw, gh, g: g.map(a => boxBlur(boxBlur(a, gw, gh, 1), gw, gh, 1)) };
}

// Divide by the paper colour: even light, white paper, true ink colours. Works in place.
function flatten(img) {
  const { data: d, width: w, height: h } = img, { gw, gh, g } = paperMap(img), X0 = new Int32Array(w), XF = new Float32Array(w);
  for (let x = 0; x < w; x++) { const f = clamp((x + 0.5) * gw / w - 0.5, 0, gw - 1.001); X0[x] = f | 0; XF[x] = f - (f | 0); }
  const row = [new Float32Array(gw), new Float32Array(gw), new Float32Array(gw)];
  for (let y = 0, i = 0; y < h; y++) {
    const f = clamp((y + 0.5) * gh / h - 0.5, 0, gh - 1.001), y0 = f | 0, fy = f - y0;
    for (let k = 0; k < 3; k++) for (let x = 0; x < gw; x++) row[k][x] = 250 / Math.max(28, g[k][y0 * gw + x] * (1 - fy) + g[k][(y0 + 1) * gw + x] * fy);
    const [a, b, c] = row;
    for (let x = 0; x < w; x++, i += 4) { const q = X0[x], t = XF[x]; d[i] *= a[q] + (a[q + 1] - a[q]) * t; d[i + 1] *= b[q] + (b[q + 1] - b[q]) * t; d[i + 2] *= c[q] + (c[q + 1] - c[q]) * t; }
  }
  return img;
}

function luma(img) { const { data: d } = img, n = d.length / 4, L = new Uint8ClampedArray(n); for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; return L; }

// Crisper text: adds back the detail between the page and a soft copy; ignores faint noise
function sharpen(img, amount) {
  const { data: d, width: w, height: h } = img, L = luma(img), S = boxBlur(L, w, h, Math.max(w, h) > 2300 ? 2 : 1);
  for (let p = 0, i = 0; p < L.length; p++, i += 4) { let e = L[p] - S[p]; e = e > 3 ? e - 3 : e < -3 ? e + 3 : 0; if (e) { e *= amount; d[i] += e; d[i + 1] += e; d[i + 2] += e; } }
  return img;
}

// Black point from the page itself so faint ink gets darker without crushing photos
function inkLevel(img) { const L = luma(img), hist = new Uint32Array(256); for (let p = 0; p < L.length; p += 3) hist[L[p]]++; let a = 0; const t = L.length / 3 * 0.004; for (let v = 0; v < 256; v++) { a += hist[v]; if (a > t) return clamp(v, 0, 95); } return 0; }

export const FILTERS = ["auto", "photo", "gray", "bw", "original"];
export function filter(src, kind) {
  const img = { data: new Uint8ClampedArray(src.data), width: src.width, height: src.height }, d = img.data;
  if (kind === "original") return img;
  if (kind === "photo") { // cards, photos: natural colours, better contrast
    const lo = [], hi = [];
    for (let k = 0; k < 3; k++) { const H = new Uint32Array(256); let n = 0; for (let i = k; i < d.length; i += 12) { H[d[i]]++; n++; } let a = 0, l = 0, u = 255; for (let v = 0; v < 256; v++) { a += H[v]; if (a > n * 0.006) { l = v; break; } } a = 0; for (let v = 255; v; v--) { a += H[v]; if (a > n * 0.01) { u = v; break; } } lo.push(l); hi.push(u); }
    const mL = Math.min(...lo), MH = Math.max(...hi), lut = lo.map((l, k) => { const A = 0.5 * l + 0.5 * mL, Z = 0.6 * hi[k] + 0.4 * MH, T = new Uint8ClampedArray(256); for (let v = 0; v < 256; v++) T[v] = clamp((v - A) / Math.max(60, Z - A), 0, 1) * 253; return T; });
    for (let i = 0; i < d.length; i += 4) { d[i] = lut[0][d[i]]; d[i + 1] = lut[1][d[i + 1]]; d[i + 2] = lut[2][d[i + 2]]; }
    return sharpen(img, 0.5);
  }
  flatten(img); sharpen(img, kind === "bw" ? 0.4 : 0.8);
  if (kind === "bw") { // each letter is judged against its own surroundings
    const { width: w, height: h } = img, L = luma(img), r = Math.max(6, Math.round(Math.max(w, h) / 90)), M = boxBlur(L, w, h, r), sq = new Float32Array(L.length); for (let p = 0; p < L.length; p++) sq[p] = L[p] * L[p]; const M2 = boxBlur(sq, w, h, r);
    for (let p = 0, i = 0; p < L.length; p++, i += 4) { const s = Math.sqrt(Math.max(0, M2[p] - M[p] * M[p])), t = Math.max(M[p] * (1 + 0.22 * (s / 128 - 1)), 120); d[i] = d[i + 1] = d[i + 2] = (L[p] - t + 14) * 9.1; }
    return img;
  }
  const lo = inkLevel(img), T = new Uint8ClampedArray(256); for (let v = 0; v < 256; v++) { const t = clamp((v - lo * 0.9) / (236 - lo * 0.9), 0, 1); T[v] = 255 * Math.pow(t, 1.25); }
  if (kind === "gray") { const L = luma(img); for (let p = 0, i = 0; p < L.length; p++, i += 4) d[i] = d[i + 1] = d[i + 2] = T[L[p]]; return img; }
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8, m = T[l], cr = d[i] - l, cg = d[i + 1] - l, cb = d[i + 2] - l, sat = Math.max(Math.abs(cr), Math.abs(cg), Math.abs(cb));
    const k = sat < 7 ? 0 : sat < 20 ? (sat - 7) / 13 * 1.1 : 1.1; // grey stays grey, stamps and ink keep their colour
    d[i] = m + cr * k; d[i + 1] = m + cg * k; d[i + 2] = m + cb * k;
  }
  return img;
}

// How crisp a frame is (used to keep the sharpest of a short burst)
export function sharpness(img) {
  const L = luma(img), { width: w, height: h } = img; let s = 0, n = 0;
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x++) { const p = y * w + x, v = 4 * L[p] - L[p - 1] - L[p + 1] - L[p - w] - L[p + w]; s += v * v; n++; }
  return s / n;
}
