export const C = {
  bg: "#0A0C0E", card: "#15181C", card2: "#1C2025", border: "rgba(255,255,255,0.08)",
  t1: "#F4F6F8", t2: "#B8C0C8", t3: "#7C8690", t4: "#4E5760",
  teal: "#2DD4BF", gold: "#F5B942", red: "#F87171", ink: "#00201C",
};
export const btn = (bg = C.card2, col = C.t1) => ({ background: bg, color: col, border: "none", borderRadius: 14, padding: "13px 16px", fontWeight: 700, fontSize: 14, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 7 });
export const round = { width: 44, height: 44, borderRadius: 22, border: "none", background: "rgba(255,255,255,0.12)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 };
export const SAFE_T = "max(12px, env(safe-area-inset-top))", SAFE_B = "max(18px, env(safe-area-inset-bottom))";
