import { useEffect, useRef, useState } from "react";
import { detectQuad } from "../../docscan.js";

// Live camera with real-time page detection (like CamScanner):
// the page is highlighted while you aim; when it holds still it is captured automatically.
// Simple = one page per document, Lot = several pages in one PDF.
const TEAL = "#2DD4BF";
const DETECT_MS = 110;            // ~9 detections per second
const STABLE_FRAMES = 9;          // ≈1 s steady before auto-capture
const MOVE_TOL = 0.014;           // corner movement still counted as "steady"

const dist = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
const area = q => { let s = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4]; s += x1 * y2 - x2 * y1; } return Math.abs(s) / 2; };

export default function CameraView({ mode, setMode, onDone, onCancel, onFallback, onImport }) {
  const video = useRef(null), stream = useRef(null), small = useRef(null), box = useRef(null);
  const [quad, setQuad] = useState(null);         // smoothed corners (fractions of the video frame)
  const [progress, setProgress] = useState(0);    // 0..1 steadiness before auto-capture
  const [auto, setAuto] = useState(() => localStorage.getItem("bpiscan-auto") !== "0");
  const [items, setItems] = useState([]);         // captured pages (Lot)
  const [flash, setFlash] = useState(false);
  const [torch, setTorch] = useState(null);       // null = not supported
  const [dims, setDims] = useState({ vw: 1, vh: 1, cw: 1, ch: 1 });
  const st = useRef({ q: null, stable: 0, lost: 0, armed: true, busy: false, last: 0 });
  const modeRef = useRef(mode); modeRef.current = mode;
  const autoRef = useRef(auto); autoRef.current = auto;

  // start camera at the highest resolution the phone offers
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 4096 }, height: { ideal: 4096 } } });
        if (dead) { s.getTracks().forEach(t => t.stop()); return; }
        stream.current = s; video.current.srcObject = s; await video.current.play().catch(() => {});
        const tr = s.getVideoTracks()[0], caps = tr.getCapabilities?.() || {};
        if (caps.torch) setTorch(false);
        if (caps.focusMode?.includes?.("continuous")) tr.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
      } catch { if (!dead) onFallback(); }
    })();
    return () => { dead = true; stream.current?.getTracks().forEach(t => t.stop()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // detection loop
  useEffect(() => {
    let raf;
    const loop = t => {
      raf = requestAnimationFrame(loop);
      const v = video.current, s = st.current;
      if (!v || v.readyState < 2 || s.busy || t - s.last < DETECT_MS) return;
      s.last = t;
      const vw = v.videoWidth, vh = v.videoHeight, r = box.current?.getBoundingClientRect();
      if (r && (vw !== dims.vw || vh !== dims.vh || r.width !== dims.cw || r.height !== dims.ch)) setDims({ vw, vh, cw: r.width, ch: r.height });
      const k = 320 / Math.max(vw, vh), c = small.current || (small.current = document.createElement("canvas"));
      c.width = Math.round(vw * k); c.height = Math.round(vh * k);
      c.getContext("2d", { willReadFrequently: true }).drawImage(v, 0, 0, c.width, c.height);
      const { corners, found } = detectQuad(c);
      if (found && area(corners) > 0.1) {
        s.lost = 0;
        const prev = s.q;
        const moved = prev ? dist(prev, corners) : 1;
        s.q = prev ? prev.map((p, i) => [p[0] * 0.55 + corners[i][0] * 0.45, p[1] * 0.55 + corners[i][1] * 0.45]) : corners;
        s.stable = moved < MOVE_TOL * 2.5 ? s.stable + 1 : 0;
        if (!s.armed && moved > 0.08) s.armed = true;   // a new page came in
        setQuad(s.q);
        const prog = s.armed && autoRef.current ? Math.min(1, s.stable / STABLE_FRAMES) : 0;
        setProgress(prog);
        if (prog >= 1) capture();
      } else {
        s.stable = 0; s.lost++;
        if (s.lost > 3) { s.q = null; setQuad(null); s.armed = true; }
        setProgress(0);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }); // re-bind each render so capture() sees fresh state

  async function grabFrame() {
    const v = video.current, tr = stream.current?.getVideoTracks()[0];
    // Best quality: the camera's still-photo API where the browser has it, otherwise the full video frame
    if (window.ImageCapture && tr) {
      try {
        const blob = await new window.ImageCapture(tr).takePhoto();
        const bmp = await createImageBitmap(blob);
        const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height; c.getContext("2d").drawImage(bmp, 0, 0); return c;
      } catch { /* fall back */ }
    }
    const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0); return c;
  }

  async function capture() {
    const s = st.current; if (s.busy) return;
    s.busy = true; s.armed = false; s.stable = 0; setProgress(0);
    setFlash(true); setTimeout(() => setFlash(false), 140);
    navigator.vibrate?.(30);
    try {
      const canvas = await grabFrame();
      const fine = detectQuad(canvas);                       // refine on the full-resolution frame
      const corners = fine.found ? fine.corners : (s.q || null);
      const t = document.createElement("canvas"); const k = 120 / Math.max(canvas.width, canvas.height);
      t.width = Math.round(canvas.width * k); t.height = Math.round(canvas.height * k); t.getContext("2d").drawImage(canvas, 0, 0, t.width, t.height);
      const item = { canvas, corners, thumb: t.toDataURL("image/jpeg", 0.6) };
      if (modeRef.current === "simple") { onDone([item]); return; }
      setItems(it => [...it, item]);
    } finally { s.busy = false; }
  }

  async function toggleTorch() {
    const tr = stream.current?.getVideoTracks()[0]; if (!tr) return;
    try { await tr.applyConstraints({ advanced: [{ torch: !torch }] }); setTorch(!torch); } catch { /* unsupported */ }
  }

  // map quad (video fractions) to screen with object-fit: cover
  const { vw, vh, cw, ch } = dims, sc = Math.max(cw / vw, ch / vh), ox = (cw - vw * sc) / 2, oy = (ch - vh * sc) / 2;
  const pts = quad?.map(([x, y]) => `${ox + x * vw * sc},${oy + y * vh * sc}`).join(" ");
  const last = items[items.length - 1];

  return (
    <div style={{ position: "fixed", inset: 0, background: "#000", zIndex: 55, display: "flex", flexDirection: "column", userSelect: "none" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", color: "#fff" }}>
        <button onClick={onCancel} style={iconBtn}>✕</button>
        <div style={{ display: "flex", gap: 8 }}>
          {torch !== null && <button onClick={toggleTorch} style={{ ...iconBtn, color: torch ? "#FFD60A" : "#fff" }}>⚡</button>}
          <button onClick={() => { setAuto(!auto); localStorage.setItem("bpiscan-auto", auto ? "0" : "1"); }} style={{ ...iconBtn, width: "auto", padding: "0 12px", fontSize: 13, fontWeight: 700, color: auto ? TEAL : "#aaa" }}>AUTO {auto ? "ON" : "OFF"}</button>
        </div>
      </div>

      <div ref={box} style={{ position: "relative", flex: 1, overflow: "hidden" }}>
        <video ref={video} playsInline muted autoPlay style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        <svg style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
          {pts && <polygon points={pts} fill="rgba(45,212,191,0.28)" stroke={TEAL} strokeWidth="2.5" strokeLinejoin="round" style={{ transition: "all 90ms linear" }} />}
        </svg>
        {flash && <div style={{ position: "absolute", inset: 0, background: "#fff", opacity: 0.75 }} />}
        <div style={{ position: "absolute", bottom: 14, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
          <div style={{ display: "flex", background: "rgba(0,0,0,0.55)", borderRadius: 20, padding: 3 }}>
            {[["simple", "Simple"], ["lot", "Lot"]].map(([id, l]) => (
              <button key={id} onClick={() => setMode(id)} style={{ border: "none", borderRadius: 17, padding: "7px 16px", fontSize: 13, fontWeight: 700, background: mode === id ? "#fff" : "transparent", color: mode === id ? "#000" : "#ddd" }}>{l}</button>
            ))}
          </div>
        </div>
        {!quad && <div style={{ position: "absolute", top: 16, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 13, textShadow: "0 1px 4px #000" }}>Point at the document</div>}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 26px 30px" }}>
        <button onClick={onImport} style={{ ...iconBtn, width: 52, height: 52, fontSize: 22 }}>🖼</button>
        <button onClick={capture} aria-label="Capture" style={{ position: "relative", width: 78, height: 78, borderRadius: "50%", border: `4px solid ${TEAL}`, background: "transparent", padding: 0 }}>
          <svg width="78" height="78" style={{ position: "absolute", inset: -4 }} viewBox="0 0 78 78">
            <circle cx="39" cy="39" r="37" fill="none" stroke="#fff" strokeWidth="4" strokeDasharray={`${progress * 232} 232`} transform="rotate(-90 39 39)" />
          </svg>
          <div style={{ position: "absolute", inset: 6, borderRadius: "50%", background: "#fff" }} />
        </button>
        {mode === "lot" && items.length
          ? <button onClick={() => onDone(items)} style={{ position: "relative", width: 64, height: 64, border: "none", background: "transparent", padding: 0 }}>
              <img src={last.thumb} alt="" style={{ width: 46, height: 58, objectFit: "cover", borderRadius: 6, border: "2px solid #fff" }} />
              <span style={{ position: "absolute", top: -4, right: 0, background: TEAL, color: "#00201C", borderRadius: 10, minWidth: 20, height: 20, fontSize: 12, fontWeight: 800, lineHeight: "20px" }}>{items.length}</span>
              <span style={{ display: "block", color: TEAL, fontSize: 11, fontWeight: 800, marginTop: 2 }}>Done</span>
            </button>
          : <div style={{ width: 64 }} />}
      </div>
    </div>
  );
}

const iconBtn = { width: 40, height: 40, borderRadius: 20, border: "none", background: "rgba(255,255,255,0.12)", color: "#fff", fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center" };
