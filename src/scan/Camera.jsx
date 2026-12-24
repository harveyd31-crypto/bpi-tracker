import { useEffect, useRef, useState } from "react";
import { job, pixels, free } from "./scanner.js";
import { sharpness } from "./engine.js";
import Icon from "./icons.jsx";
import { C, round, SAFE_T, SAFE_B } from "./ui.js";

// Live view: outlines the page while you aim and takes the picture by itself once it holds still.
const STEADY_MS = 750, TOL = 0.03;
const far = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
const MODES = [["single", "Single"], ["multi", "Multi"], ["card", "ID card"]];

export async function openStream() {
  const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 4096 }, height: { ideal: 4096 } } });
  const tr = s.getVideoTracks()[0], caps = tr.getCapabilities?.() || {};
  if (caps.focusMode?.includes?.("continuous")) tr.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
  return s;
}

export default function Camera({ streamRef, mode, setMode, lockMode, count, thumb, onShot, onDone, onCancel, onFallback, onImport }) {
  const video = useRef(null), box = useRef(null);
  const [quad, setQuad] = useState(null), [prog, setProg] = useState(0), [dims, setDims] = useState({ vw: 1, vh: 1, cw: 1, ch: 1 });
  const [auto, setAuto] = useState(() => localStorage.getItem("bpiscan-auto") !== "0");
  const [flash, setFlash] = useState(false), [busy, setBusy] = useState(false), [torch, setTorch] = useState(null);
  const s = useRef({ q: null, since: 0, lost: 0, armed: true, busy: false, last: 0 }), live = useRef({}); live.current = { auto, onShot };

  useEffect(() => {
    let dead = false;
    async function connect() {
      try {
        let st = streamRef.current; const t = st?.getVideoTracks()[0];
        if (!t || t.readyState === "ended") { st = await openStream(); if (dead) { st.getTracks().forEach(x => x.stop()); return; } streamRef.current = st; }
        const tr = st.getVideoTracks()[0]; tr.enabled = true;
        if (tr.getCapabilities?.().torch) setTorch(v => v ?? false);
        const v = video.current; if (!v) return; if (v.srcObject !== st) v.srcObject = st; await v.play().catch(() => {});
      } catch { if (!dead) onFallback(); }
    }
    connect();
    const back = () => { if (document.visibilityState === "visible") { s.current.q = null; s.current.since = 0; connect(); } }; // after a call or switching app
    document.addEventListener("visibilitychange", back);
    return () => { dead = true; document.removeEventListener("visibilitychange", back); const tr = streamRef.current?.getVideoTracks()[0]; if (tr) { tr.applyConstraints?.({ advanced: [{ torch: false }] }).catch(() => {}); tr.enabled = false; } };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // detection loop: next look starts only when the last one is finished
    let on = true;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    (async () => {
      while (on) {
        const v = video.current, m = s.current, t0 = performance.now();
        if (!v || v.readyState < 2 || m.busy || document.hidden) { await wait(80); continue; }
        try {
          const img = pixels(v, 320), d = await job("detect", { img }, [img.data.buffer]); if (!on || m.busy) continue;
          const r = box.current?.getBoundingClientRect(); if (r) setDims(o => o.vw === v.videoWidth && o.vh === v.videoHeight && o.cw === r.width && o.ch === r.height ? o : { vw: v.videoWidth, vh: v.videoHeight, cw: r.width, ch: r.height });
          const now = performance.now();
          if (d.found) {
            const moved = m.q ? far(m.q, d.corners) : 1; m.lost = 0;
            m.q = !m.q || moved > 0.12 ? d.corners : m.q.map((p, i) => [p[0] * 0.45 + d.corners[i][0] * 0.55, p[1] * 0.45 + d.corners[i][1] * 0.55]);
            if (moved > TOL) m.since = now;
            if (!m.armed && moved > 0.09) m.armed = true; // a different page is in view
            setQuad(m.q);
            const p = m.armed && live.current.auto && !d.partial && d.score > 0.3 && now - m.last > 1100 ? Math.min(1, (now - m.since) / STEADY_MS) : 0; setProg(p);
            if (p >= 1) await shoot();
          } else if (++m.lost > 3) { m.q = null; m.since = now; m.armed = true; setQuad(null); setProg(0); }
          else setProg(0);
        } catch { await wait(200); }
        await wait(Math.max(16, 95 - (performance.now() - t0)));
      }
    })();
    return () => { on = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sharpest picture the phone can give: its photo mode if the browser has it, else the crispest of 3 full frames
  async function grab() {
    const v = video.current, tr = streamRef.current?.getVideoTracks()[0];
    if (window.ImageCapture && tr) {
      try {
        const blob = await Promise.race([new window.ImageCapture(tr).takePhoto(), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 3000))]);
        const bmp = await createImageBitmap(blob), k = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
        if (bmp.width * bmp.height >= v.videoWidth * v.videoHeight * 0.9) { const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.(); return c; }
      } catch { /* use the video */ }
    }
    const W = v.videoWidth, H = v.videoHeight, k = Math.min(1, 4096 / Math.max(W, H)), c = document.createElement("canvas"); c.width = Math.round(W * k); c.height = Math.round(H * k);
    const x = c.getContext("2d"), z = document.createElement("canvas"), n = Math.min(420, W, H); z.width = z.height = n; const zx = z.getContext("2d", { willReadFrequently: true }); let best = -1;
    for (let i = 0; i < 3; i++) {
      zx.drawImage(v, (W - n) / 2, (H - n) / 2, n, n, 0, 0, n, n); const q = sharpness(zx.getImageData(0, 0, n, n));
      if (q > best * 1.04) { best = q; x.drawImage(v, 0, 0, c.width, c.height); }
      if (i < 2) await new Promise(r => setTimeout(r, 55));
    }
    free(z); return c;
  }
  async function shoot() {
    const m = s.current; if (m.busy || !video.current?.videoWidth) return;
    m.busy = true; m.armed = false; setBusy(true); setProg(0); setFlash(true); setTimeout(() => setFlash(false), 130); navigator.vibrate?.(25);
    try { const hint = m.q; await live.current.onShot(await grab(), hint); } catch (e) { console.warn("shot:", e.message); }
    m.busy = false; m.last = m.since = performance.now(); setBusy(false);
  }
  async function toggleTorch() { try { await streamRef.current.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: !torch }] }); setTorch(!torch); } catch { /* no lamp */ } }

  const { vw, vh, cw, ch } = dims, k = Math.max(cw / vw, ch / vh), ox = (cw - vw * k) / 2, oy = (ch - vh * k) / 2;
  const P = quad?.map(([x, y]) => [ox + x * vw * k, oy + y * vh * k]);
  const hint = mode === "card" ? (count % 2 ? "Now the back" : "Front of the card") : count ? "Next page" : quad ? "" : "Point at the document";
  return (
    <div style={{ position: "fixed", inset: 0, background: "#000", zIndex: 55, display: "flex", flexDirection: "column", userSelect: "none", WebkitUserSelect: "none" }}>
      <div style={{ display: "flex", justifyContent: "space-between", padding: `${SAFE_T} 16px 10px` }}>
        <button onClick={onCancel} aria-label="Close" style={round}><Icon name="close" /></button>
        <div style={{ display: "flex", gap: 10 }}>
          {torch !== null && <button onClick={toggleTorch} aria-label="Light" style={{ ...round, color: torch ? "#FFD60A" : "#fff" }}><Icon name="flash" /></button>}
          <button onClick={() => { setAuto(!auto); s.current.since = performance.now(); localStorage.setItem("bpiscan-auto", auto ? "0" : "1"); }} style={{ ...round, width: "auto", padding: "0 15px", fontSize: 13.5, fontWeight: 700, color: auto ? C.teal : "#bbb" }}>{auto ? "Auto" : "Manual"}</button>
        </div>
      </div>
      <div ref={box} style={{ position: "relative", flex: 1, overflow: "hidden" }}>
        <video ref={video} playsInline muted autoPlay style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        {P && <svg style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
          <polygon points={P.map(p => p.join(",")).join(" ")} fill={`rgba(45,212,191,${0.14 + prog * 0.2})`} stroke={C.teal} strokeWidth="3" strokeLinejoin="round" />
          {P.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="6" fill="#fff" stroke={C.teal} strokeWidth="3" />)}
        </svg>}
        {flash && <div style={{ position: "absolute", inset: 0, background: "#fff", opacity: 0.7 }} />}
        {(hint || busy) && <div style={{ position: "absolute", top: 14, left: 0, right: 0, display: "flex", justifyContent: "center" }}><div style={{ background: "rgba(0,0,0,0.6)", color: "#fff", fontSize: 14, fontWeight: 600, borderRadius: 18, padding: "8px 15px" }}>{busy ? "Hold still" : hint}</div></div>}
        {!lockMode && <div style={{ position: "absolute", bottom: 14, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
          <div style={{ display: "flex", background: "rgba(0,0,0,0.6)", borderRadius: 22, padding: 3 }}>
            {MODES.map(([id, l]) => <button key={id} onClick={() => setMode(id)} style={{ border: "none", borderRadius: 19, padding: "9px 17px", fontSize: 13.5, fontWeight: 700, background: mode === id ? "#fff" : "transparent", color: mode === id ? "#000" : "#ddd" }}>{l}</button>)}
          </div>
        </div>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", padding: `16px 26px calc(${SAFE_B} + 8px)` }}>
        <button onClick={onImport} aria-label="Import photos" style={{ ...round, width: 52, height: 52, borderRadius: 26 }}><Icon name="image" size={24} /></button>
        <button onClick={shoot} disabled={busy} aria-label="Take photo" style={{ position: "relative", width: 78, height: 78, borderRadius: "50%", border: "none", background: "transparent", padding: 0 }}>
          <svg width="78" height="78" style={{ position: "absolute", inset: 0 }}><circle cx="39" cy="39" r="36" fill="none" stroke="rgba(255,255,255,.35)" strokeWidth="4" /><circle cx="39" cy="39" r="36" fill="none" stroke={C.teal} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${prog * 226} 226`} transform="rotate(-90 39 39)" /></svg>
          <div style={{ position: "absolute", inset: 9, borderRadius: "50%", background: busy ? "#999" : "#fff" }} />
        </button>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          {count > 0 && <button onClick={onDone} aria-label={`Done, ${count} pages`} style={{ position: "relative", border: "none", background: "transparent", padding: 0, display: "grid", justifyItems: "center", gap: 4 }}>
            {thumb ? <img src={thumb} alt="" style={{ width: 44, height: 54, objectFit: "cover", borderRadius: 7, border: "2px solid #fff" }} /> : <div style={{ width: 44, height: 54, borderRadius: 7, border: "2px solid #fff", background: C.card2 }} />}
            <span style={{ position: "absolute", top: -8, right: -8, background: C.teal, color: C.ink, borderRadius: 11, minWidth: 22, height: 22, fontSize: 12.5, fontWeight: 800, lineHeight: "22px" }}>{count}</span>
            <span style={{ color: C.teal, fontSize: 13, fontWeight: 800 }}>Done</span>
          </button>}
        </div>
      </div>
    </div>
  );
}
