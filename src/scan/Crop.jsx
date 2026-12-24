import { useEffect, useRef, useState } from "react";
import { findCorners, loadImage } from "./scanner.js";
import { FULL, OUT } from "./engine.js";
import Icon from "./icons.jsx";
import { C, btn, round, SAFE_T, SAFE_B } from "./ui.js";

// Drag a corner or a whole side; a magnifier shows exactly where it lands.
const lim = v => Math.max(-OUT, Math.min(1 + OUT, v));
export default function Crop({ page, onCancel, onDone }) {
  const [src, setSrc] = useState(null), [size, setSize] = useState(null), [q, setQ] = useState(page.corners || FULL), [hold, setHold] = useState(null), [busy, setBusy] = useState(false);
  const area = useRef(null), drag = useRef(null);
  useEffect(() => {
    const u = URL.createObjectURL(page.raw); let on = true;
    loadImage(u).then(im => { if (!on) return; const r = area.current.getBoundingClientRect(), k = Math.min((r.width - 44) / im.naturalWidth, (r.height - 44) / im.naturalHeight); setSize([im.naturalWidth * k, im.naturalHeight * k]); setSrc(u); }).catch(() => onCancel());
    return () => { on = false; URL.revokeObjectURL(u); };
  }, [page.raw]); // eslint-disable-line react-hooks/exhaustive-deps
  const down = (i, side) => e => { e.preventDefault(); e.stopPropagation(); area.current.setPointerCapture(e.pointerId); drag.current = { i, side, x: e.clientX, y: e.clientY, q }; setHold({ i, side, left: e.clientX > innerWidth / 2 }); };
  const move = e => {
    const d = drag.current; if (!d || !size) return; const dx = (e.clientX - d.x) / size[0], dy = (e.clientY - d.y) / size[1], on = d.side ? [d.i, (d.i + 1) % 4] : [d.i];
    setQ(d.q.map((c, i) => on.includes(i) ? [lim(c[0] + dx), lim(c[1] + dy)] : c)); setHold(h => h && ({ ...h, left: e.clientX > innerWidth / 2 }));
  };
  const up = () => { drag.current = null; setHold(null); };
  const auto = async () => { setBusy(true); try { const d = await findCorners(page.raw); setQ(d.corners); } catch { /* keep */ } setBusy(false); };
  const px = size && q.map(([x, y]) => [x * size[0], y * size[1]]);
  const mids = px && px.map((p, i) => { const r = px[(i + 1) % 4]; return [(p[0] + r[0]) / 2, (p[1] + r[1]) / 2, Math.atan2(r[1] - p[1], r[0] - p[0]) * 180 / Math.PI]; });
  const f = hold && px && (hold.side ? mids[hold.i] : px[hold.i]), Z = 2.6, D = 128;
  return (
    <div style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 58, display: "flex", flexDirection: "column", userSelect: "none", WebkitUserSelect: "none" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: `${SAFE_T} 16px 8px` }}>
        <button onClick={onCancel} aria-label="Cancel" style={round}><Icon name="close" /></button><div style={{ color: C.t1, fontWeight: 700, fontSize: 16 }}>Adjust borders</div><div style={{ width: 44 }} />
      </div>
      <div ref={area} onPointerMove={move} onPointerUp={up} onPointerCancel={up} style={{ flex: 1, minHeight: 0, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", touchAction: "none" }}>
        {src && size && <div style={{ position: "relative", width: size[0], height: size[1] }}>
          <img src={src} alt="" draggable={false} style={{ width: "100%", height: "100%", display: "block" }} />
          <svg style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible", pointerEvents: "none" }}>
            <path d={`M0 0H${size[0]}V${size[1]}H0Z M${px.map(p => p.join(" ")).join("L")}Z`} fillRule="evenodd" fill="rgba(0,0,0,0.5)" /><polygon points={px.map(p => p.join(",")).join(" ")} fill="none" stroke={C.teal} strokeWidth="2.5" strokeLinejoin="round" />
          </svg>
          {mids.map((m, i) => <div key={"s" + i} data-side={i} onPointerDown={down(i, true)} style={{ position: "absolute", left: m[0] - 24, top: m[1] - 24, width: 48, height: 48, display: "flex", alignItems: "center", justifyContent: "center", touchAction: "none" }}><div style={{ width: 30, height: 9, borderRadius: 5, background: "#fff", border: `2px solid ${C.teal}`, transform: `rotate(${m[2]}deg)` }} /></div>)}
          {px.map((p, i) => <div key={i} data-corner={i} onPointerDown={down(i, false)} style={{ position: "absolute", left: p[0] - 27, top: p[1] - 27, width: 54, height: 54, display: "flex", alignItems: "center", justifyContent: "center", touchAction: "none" }}><div style={{ width: 24, height: 24, borderRadius: "50%", background: "rgba(45,212,191,.3)", border: `3px solid ${hold && !hold.side && hold.i === i ? "#fff" : C.teal}` }} /></div>)}
        </div>}
        {f && <div data-loupe style={{ position: "absolute", top: 8, [hold.left ? "left" : "right"]: 14, width: D, height: D, borderRadius: "50%", border: "3px solid #fff", overflow: "hidden", background: "#000", boxShadow: "0 6px 24px rgba(0,0,0,.6)", pointerEvents: "none" }}>
          <img src={src} alt="" style={{ position: "absolute", maxWidth: "none", width: size[0] * Z, height: size[1] * Z, left: D / 2 - 3 - f[0] * Z, top: D / 2 - 3 - f[1] * Z }} />
          <svg width={D} height={D} style={{ position: "absolute", left: -3, top: -3 }}><polygon points={px.map(p => `${D / 2 + (p[0] - f[0]) * Z},${D / 2 + (p[1] - f[1]) * Z}`).join(" ")} fill="none" stroke={C.teal} strokeWidth="2.5" /><path d={`M${D / 2 - 9} ${D / 2}h18M${D / 2} ${D / 2 - 9}v18`} stroke="#fff" strokeWidth="1.5" /></svg>
        </div>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.5fr", gap: 10, padding: `12px 16px ${SAFE_B}` }}>
        <button disabled={busy} onClick={auto} style={{ ...btn(), padding: "16px 8px" }}><Icon name="auto" size={18} />Auto</button>
        <button onClick={() => setQ(FULL.map(c => [...c]))} style={{ ...btn(), padding: "16px 8px" }}><Icon name="full" size={18} />Full</button>
        <button onClick={() => onDone(q.map(c => c.map(v => Math.round(v * 1e4) / 1e4)))} style={{ ...btn(C.teal, C.ink), padding: 16, fontSize: 16 }}><Icon name="check" size={19} width={2.4} />Done</button>
      </div>
    </div>
  );
}
