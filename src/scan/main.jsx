import React from "react";
import ReactDOM from "react-dom/client";

// The previous scanner stays one tap away. If the new one is cut off twice while on screen (a browser
// crash), the next start offers it.
const RUN = "bpiscan-running", BAD = "bpiscan-cut", OLD = "bpiscan-previous", ls = localStorage;
if (ls.getItem(RUN)) ls.setItem(BAD, String(+(ls.getItem(BAD) || 0) + 1));
const mark = () => document.visibilityState === "visible" ? ls.setItem(RUN, "1") : ls.removeItem(RUN);
mark(); document.addEventListener("visibilitychange", mark); window.addEventListener("pagehide", () => ls.removeItem(RUN));
setTimeout(() => +(ls.getItem(BAD) || 0) < 2 && ls.removeItem(BAD), 120000);
const usePrevious = on => { on ? ls.setItem(OLD, "1") : ls.removeItem(OLD); ls.removeItem(BAD); ls.removeItem(RUN); location.reload(); };
window.__bpiPrevious = usePrevious;

const b = { border: "none", borderRadius: 14, padding: 16, fontSize: 16, fontWeight: 700, width: "100%", marginTop: 10 };
function Ask({ text, onNew }) {
  return <div style={{ minHeight: "90vh", display: "flex", flexDirection: "column", justifyContent: "center", maxWidth: 340, margin: "0 auto", padding: "0 24px", textAlign: "center" }}>
    <div style={{ fontSize: 17, lineHeight: 1.5, marginBottom: 14 }}>{text}</div>
    <button style={{ ...b, background: "#2DD4BF", color: "#00201C" }} onClick={onNew}>Try again</button>
    <button style={{ ...b, background: "#1C2025", color: "#F4F6F8" }} onClick={() => usePrevious(true)}>Use the previous scanner</button>
  </div>;
}
class Guard extends React.Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  render() { return this.state.err ? <Ask text="This screen stopped working. Your documents are safe." onNew={() => location.reload()} /> : this.props.children; }
}
const root = ReactDOM.createRoot(document.getElementById("root"));
if (ls.getItem(OLD)) import("./legacy/ScanApp.jsx").then(m => root.render(<Guard><m.default /><button onClick={() => usePrevious(false)} style={{ position: "fixed", right: 12, bottom: 96, zIndex: 9, border: "none", borderRadius: 16, padding: "9px 13px", background: "#1C2025", color: "#2DD4BF", fontWeight: 700 }}>New scanner</button></Guard>));
else if (+(ls.getItem(BAD) || 0) >= 2) root.render(<Ask text="The scanner was closed unexpectedly twice. Your documents are safe." onNew={() => { ls.removeItem(BAD); location.reload(); }} />);
else import("./ScanApp.jsx").then(m => root.render(<Guard><m.default /></Guard>));
