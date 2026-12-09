import { useState, useEffect, useRef } from "react";
import { jsPDF } from "jspdf";
import { loadImage, detectQuad, warp, FULL } from "../docscan.js";
import { FILTERS, applyFilter, rotate90, canvasToBlob, thumbDataUrl } from "./imageTools.js";
import { getMeta, createVault, unlock, watchFolders, saveFolders, watchDocs, saveDoc, updateDoc, deleteDocument, deletePages, loadPage } from "./store.js";
import { importKey, exportKey, decryptJSON } from "./crypto.js";

// ─── Look ─────────────────────────────────────────────────────────────────────
const C = {
  bg: "#0A0C0E", card: "#15181C", card2: "#1C2025", border: "rgba(255,255,255,0.08)",
  t1: "#F4F6F8", t2: "#B8C0C8", t3: "#7C8690", t4: "#4E5760",
  teal: "#2DD4BF", gold: "#F5B942", red: "#F87171",
};
const FOLDER_COLORS = ["#2DD4BF", "#F5B942", "#60A5FA", "#F87171", "#A78BFA", "#FB923C", "#34D399", "#F472B6"];
const btn = (bg = C.card2, col = C.t1) => ({ background: bg, color: col, border: "none", borderRadius: 14, padding: "13px 16px", fontWeight: 700, fontSize: 14, cursor: "pointer" });
const fmtDate = t => new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const defaultTitle = () => "Scan " + new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");
const KEY_LS = "bpiscan-key";

function Logo({ size = 30 }) {
  return <img src="/scan-mark.png" alt="" style={{ height: size, width: "auto", display: "block" }} />;
}

// ─── Lock screen ──────────────────────────────────────────────────────────────
function Lock({ meta, onUnlocked }) {
  const creating = !meta;
  const [p1, setP1] = useState(""), [p2, setP2] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  async function go() {
    setErr("");
    if (creating) {
      if (p1.length < 6) return setErr("Use at least 6 characters.");
      if (p1 !== p2) return setErr("The two passcodes don't match.");
    }
    setBusy(true);
    try {
      const key = creating ? await createVault(p1) : await unlock(p1, meta);
      if (!key) { setErr("Wrong passcode."); setBusy(false); return; }
      if (remember) localStorage.setItem(KEY_LS, await exportKey(key)); else localStorage.removeItem(KEY_LS);
      onUnlocked(key);
    } catch (e) { setErr(e.message); setBusy(false); }
  }
  const inp = { width: "100%", boxSizing: "border-box", background: C.card2, border: `1px solid ${C.border}`, borderRadius: 14, padding: "15px 16px", color: C.t1, fontSize: 17, outline: "none", marginBottom: 10 };
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 28px", maxWidth: 420, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "center", marginBottom: 18 }}><Logo size={64} /></div>
      <div style={{ textAlign: "center", fontSize: 26, fontWeight: 800, color: C.t1, letterSpacing: "-0.03em" }}>BPI Scan</div>
      <div style={{ textAlign: "center", fontSize: 14, color: C.t3, margin: "6px 0 28px" }}>{creating ? "Choose a passcode to lock your documents" : "Enter your passcode"}</div>
      <input type="password" autoFocus placeholder="Passcode" value={p1} onChange={e => setP1(e.target.value)} onKeyDown={e => e.key === "Enter" && !creating && go()} style={inp} />
      {creating && <input type="password" placeholder="Confirm passcode" value={p2} onChange={e => setP2(e.target.value)} onKeyDown={e => e.key === "Enter" && go()} style={inp} />}
      <button onClick={() => setRemember(!remember)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "none", border: "none", color: C.t2, fontSize: 14, padding: "8px 2px 16px" }}>
        <span>Keep unlocked on this phone</span>
        <span style={{ width: 44, height: 26, borderRadius: 13, background: remember ? C.teal : "rgba(255,255,255,0.15)", position: "relative" }}>
          <span style={{ position: "absolute", top: 3, left: remember ? 21 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left .2s" }} />
        </span>
      </button>
      <button onClick={go} disabled={busy} style={{ ...btn(C.teal, "#00201C"), padding: 16, fontSize: 16 }}>{busy ? "…" : creating ? "Create & open" : "Unlock"}</button>
      {err && <div style={{ color: C.red, fontSize: 13, textAlign: "center", marginTop: 12 }}>{err}</div>}
      {creating && <div style={{ color: C.t4, fontSize: 12, textAlign: "center", marginTop: 18, lineHeight: 1.5 }}>Documents are encrypted on your phone with this passcode. If you forget it, they cannot be recovered.</div>}
    </div>
  );
}

// ─── Corner editor ────────────────────────────────────────────────────────────
function CornerEditor({ src, corners, setCorners }) {
  const box = useRef(null), drag = useRef(null);
  const move = e => {
    if (drag.current === null || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    setCorners(corners.map((c, i) => i === drag.current ? [x, y] : c));
  };
  const pts = corners.map(([x, y]) => `${x * 100},${y * 100}`).join(" ");
  return (
    <div style={{ display: "flex", justifyContent: "center", touchAction: "none", userSelect: "none" }}>
      <div ref={box} style={{ position: "relative", lineHeight: 0 }} onPointerMove={move} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}>
        <img src={src} alt="" draggable={false} style={{ maxWidth: "100%", maxHeight: "62vh", display: "block", borderRadius: 10 }} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
          <defs><mask id="m"><rect width="100" height="100" fill="white" /><polygon points={pts} fill="black" /></mask></defs>
          <rect width="100" height="100" fill="rgba(0,0,0,0.55)" mask="url(#m)" />
          <polygon points={pts} fill="rgba(45,212,191,0.08)" stroke={C.teal} vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2.5 }} />
        </svg>
        {corners.map(([x, y], i) => (
          <div key={i} onPointerDown={e => { e.preventDefault(); drag.current = i; e.currentTarget.parentElement.setPointerCapture(e.pointerId); }}
            style={{ position: "absolute", left: `${x * 100}%`, top: `${y * 100}%`, width: 46, height: 46, marginLeft: -23, marginTop: -23, display: "flex", alignItems: "center", justifyContent: "center", touchAction: "none" }}>
            <div style={{ width: 22, height: 22, borderRadius: "50%", background: "rgba(45,212,191,0.25)", border: `2.5px solid ${C.teal}`, boxShadow: "0 0 0 2px rgba(0,0,0,.5)" }} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Capture flow: crop → filter → more pages → save ─────────────────────────
function Capture({ initialFiles, folders, defaultFolder, appendTo, onCancel, onSaved, keyRef }) {
  const [queue, setQueue] = useState(initialFiles);      // files waiting to be cropped
  const [crop, setCrop] = useState(null);                // {img, src, corners, auto}
  const [page, setPage] = useState(null);                // {warped, filter, url}
  const [pages, setPages] = useState([]);                // finished: {canvas, url}
  const [step, setStep] = useState("load");              // load | crop | filter | save
  const [filter, setFilter] = useState("scan");
  const [title, setTitle] = useState(defaultTitle());
  const [folder, setFolder] = useState(defaultFolder || folders[0]?.id || "personal");
  const [busy, setBusy] = useState(false);
  const cam = useRef(null), imp = useRef(null);

  useEffect(() => {
    if (step !== "load") return;
    if (!queue.length) { setStep(pages.length ? "save" : "cancel"); return; }
    let dead = false;
    (async () => {
      const src = URL.createObjectURL(queue[0]);
      try {
        const img = await loadImage(src);
        const { corners } = detectQuad(img);
        if (dead) return;
        setCrop({ img, src, corners, auto: corners.map(c => [...c]) }); setStep("crop");
      } catch { if (!dead) alert("Could not open this image."); }
      if (!dead) setQueue(q => q.slice(1)); // take it off the queue only once it's open
    })();
    return () => { dead = true; };
  }, [step, queue]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (step === "cancel") onCancel(); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  function render(warped, f) { const c = applyFilter(warped, f); return { canvas: c, url: c.toDataURL("image/jpeg", 0.85) }; }
  async function doCrop() {
    setBusy(true); await new Promise(r => setTimeout(r, 20));
    const warped = warp(crop.img, crop.corners, 2000);
    URL.revokeObjectURL(crop.src); setCrop(null);
    setPage({ warped, ...render(warped, filter) }); setStep("filter"); setBusy(false);
  }
  function pickFilter(f) { setFilter(f); setPage(p => ({ ...p, ...render(p.warped, f) })); }
  function rotate() { setPage(p => { const w = rotate90(p.warped); return { warped: w, ...render(w, filter) }; }); }
  function keepPage(next) {
    setPages(ps => [...ps, { canvas: page.canvas, url: page.url }]); setPage(null);
    if (next === "camera") { setStep("save"); cam.current?.click(); }
    else if (next === "import") { setStep("save"); imp.current?.click(); }
    else setStep("load");
  }
  const addFiles = fl => { const arr = [...fl]; if (arr.length) { setQueue(q => [...q, ...arr]); setStep("load"); } else setStep("load"); };

  async function save() {
    setBusy(true);
    try {
      const blobs = await Promise.all(pages.map(p => canvasToBlob(p.canvas)));
      const info = appendTo
        ? { ...appendTo }
        : { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: title.trim() || defaultTitle(), folder, createdAt: Date.now(), thumb: thumbDataUrl(pages[0].canvas), pages: [] };
      const saved = await saveDoc(keyRef.current, info, blobs);
      onSaved(saved, pages.map(p => p.url));
    } catch (e) { alert("Could not save: " + e.message); setBusy(false); }
  }

  const header = (label, right) => (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px" }}>
      <button onClick={onCancel} style={{ ...btn(), padding: "8px 13px", fontSize: 13, color: C.t2 }}>Cancel</button>
      <div style={{ color: C.t1, fontWeight: 700 }}>{label}</div>
      <div style={{ minWidth: 70, textAlign: "right" }}>{right}</div>
    </div>
  );
  const strip = pages.length > 0 && (
    <div style={{ display: "flex", gap: 8, overflowX: "auto", padding: "4px 16px 10px" }}>
      {pages.map((p, i) => (
        <div key={i} style={{ position: "relative", flexShrink: 0 }}>
          <img src={p.url} alt="" style={{ height: 64, borderRadius: 6, border: `1px solid ${C.border}` }} />
          <button onClick={() => setPages(ps => ps.filter((_, j) => j !== i))} style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: 10, border: "none", background: C.red, color: "#fff", fontSize: 12, lineHeight: "20px", padding: 0 }}>×</button>
        </div>
      ))}
    </div>
  );
  const pageNo = pages.length + 1;

  return (
    <div style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 50, overflowY: "auto" }}>
      <input ref={cam} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={e => { addFiles(e.target.files); e.target.value = ""; }} />
      <input ref={imp} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={e => { addFiles(e.target.files); e.target.value = ""; }} />

      {(step === "load" || busy && step !== "save") && <div style={{ color: C.t3, textAlign: "center", paddingTop: "40vh" }}>Preparing page…</div>}

      {step === "crop" && crop && !busy && (<>
        {header(`Page ${pageNo} · corners`)}
        {strip}
        <div style={{ padding: "0 12px" }}><CornerEditor src={crop.src} corners={crop.corners} setCorners={c => setCrop(p => ({ ...p, corners: c }))} /></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, padding: "14px 16px 0" }}>
          <button style={btn()} onClick={() => setCrop(p => ({ ...p, corners: p.auto.map(c => [...c]) }))}>✨ Auto</button>
          <button style={btn()} onClick={() => setCrop(p => ({ ...p, corners: FULL.map(c => [...c]) }))}>⤢ Full photo</button>
        </div>
        <div style={{ padding: "10px 16px 30px" }}><button style={{ ...btn(C.teal, "#00201C"), width: "100%", padding: 16, fontSize: 16 }} onClick={doCrop}>Crop ›</button></div>
      </>)}

      {step === "filter" && page && !busy && (<>
        {header(`Page ${pageNo}`, <button onClick={rotate} style={{ ...btn(), padding: "8px 12px", fontSize: 13 }}>↻</button>)}
        {strip}
        <div style={{ display: "flex", justifyContent: "center", padding: "0 16px" }}>
          <img src={page.url} alt="" style={{ maxWidth: "100%", maxHeight: "56vh", borderRadius: 8, boxShadow: "0 10px 40px rgba(0,0,0,.5)" }} />
        </div>
        <div style={{ display: "flex", gap: 6, padding: "14px 16px 4px", overflowX: "auto" }}>
          {FILTERS.map(f => <button key={f.id} onClick={() => pickFilter(f.id)} style={{ flexShrink: 0, background: filter === f.id ? C.teal : C.card2, color: filter === f.id ? "#00201C" : C.t2, border: "none", borderRadius: 20, padding: "9px 15px", fontWeight: 700, fontSize: 13 }}>{f.label}</button>)}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, padding: "12px 16px 0" }}>
          <button style={btn()} onClick={() => keepPage("camera")}>📷 Add page</button>
          <button style={btn()} onClick={() => keepPage("import")}>🖼 Add from photos</button>
        </div>
        <div style={{ padding: "10px 16px 30px" }}><button style={{ ...btn(C.teal, "#00201C"), width: "100%", padding: 16, fontSize: 16 }} onClick={() => keepPage()}>Done ›</button></div>
      </>)}

      {step === "save" && (<>
        {header(appendTo ? "Add pages" : "Save document")}
        {strip}
        <div style={{ padding: "6px 16px" }}>
          {!appendTo && <>
            <div style={{ fontSize: 11, color: C.t3, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", margin: "8px 2px 6px" }}>Name</div>
            <input value={title} onChange={e => setTitle(e.target.value)} style={{ width: "100%", boxSizing: "border-box", background: C.card2, border: `1px solid ${C.border}`, borderRadius: 14, padding: "14px 16px", color: C.t1, fontSize: 16, outline: "none" }} />
            <div style={{ fontSize: 11, color: C.t3, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", margin: "18px 2px 8px" }}>Folder</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {folders.map(f => <button key={f.id} onClick={() => setFolder(f.id)} style={{ background: folder === f.id ? f.color : C.card2, color: folder === f.id ? "#000" : C.t2, border: "none", borderRadius: 20, padding: "9px 14px", fontWeight: 700, fontSize: 13 }}>{f.name}</button>)}
            </div>
          </>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 22 }}>
            <button style={btn()} onClick={() => cam.current?.click()}>📷 Add page</button>
            <button style={btn()} onClick={() => imp.current?.click()}>🖼 From photos</button>
          </div>
          <button disabled={busy || !pages.length} onClick={save} style={{ ...btn(C.teal, "#00201C"), width: "100%", padding: 16, fontSize: 16, marginTop: 10 }}>{busy ? "Saving…" : `Save ${pages.length} page${pages.length > 1 ? "s" : ""}`}</button>
        </div>
      </>)}
    </div>
  );
}

// ─── PDF ──────────────────────────────────────────────────────────────────────
async function makePdf(urls) {
  let doc = null;
  for (const u of urls) {
    const img = await loadImage(u);
    const land = img.naturalWidth > img.naturalHeight * 1.1;
    const W = land ? 297 : 210, H = land ? 210 : 297;
    if (!doc) doc = new jsPDF({ unit: "mm", format: "a4", orientation: land ? "landscape" : "portrait" });
    else doc.addPage("a4", land ? "landscape" : "portrait");
    const m = 4, s = Math.min((W - 2 * m) / img.naturalWidth, (H - 2 * m) / img.naturalHeight);
    doc.addImage(u, "JPEG", (W - img.naturalWidth * s) / 2, (H - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
  }
  return doc;
}
const safeName = t => (t || "Scan").replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "_") + ".pdf";
async function sharePdf(title, urls) {
  const doc = await makePdf(urls), name = safeName(title);
  const file = new File([doc.output("blob")], name, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  doc.save(name);
}

// ─── Viewer ───────────────────────────────────────────────────────────────────
function Viewer({ docInfo, folders, keyRef, onBack, onAddPages, preloaded }) {
  const [urls, setUrls] = useState(preloaded || []);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const d = docInfo;
  useEffect(() => {
    let alive = true;
    (async () => {
      try { const u = await Promise.all(d.pages.map(p => loadPage(keyRef.current, p))); if (alive) setUrls(u); }
      catch (e) { if (alive && !preloaded) setErr(e.message); }
    })();
    return () => { alive = false; };
  }, [d.pages.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const folder = folders.find(f => f.id === d.folder);
  const rename = () => { const t = prompt("Rename document", d.title); if (t && t.trim()) updateDoc(keyRef.current, { ...d, title: t.trim() }); };
  const move = id => updateDoc(keyRef.current, { ...d, folder: id });
  async function share() { setBusy(true); try { await sharePdf(d.title, urls); } catch (e) { alert(e.message); } setBusy(false); }
  async function removePage(i) {
    if (d.pages.length === 1) return;
    if (!confirm("Delete this page?")) return;
    const p = d.pages[i]; await deletePages([p]);
    setUrls(u => u.filter((_, j) => j !== i));
    updateDoc(keyRef.current, { ...d, pages: d.pages.filter((_, j) => j !== i) });
  }
  return (
    <div style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 40, overflowY: "auto", paddingBottom: 110 }}>
      <div style={{ position: "sticky", top: 0, background: "rgba(10,12,14,0.92)", backdropFilter: "blur(12px)", padding: "14px 16px", display: "flex", alignItems: "center", gap: 10, zIndex: 2, borderBottom: `0.5px solid ${C.border}` }}>
        <button onClick={onBack} style={{ ...btn(), padding: "8px 13px", fontSize: 13, color: C.t2 }}>‹</button>
        <div onClick={rename} style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: C.t1, fontWeight: 700, fontSize: 16, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.title} <span style={{ color: C.t4, fontSize: 13 }}>✎</span></div>
          <div style={{ color: C.t3, fontSize: 12 }}>{fmtDate(d.createdAt)} · {d.pages.length} page{d.pages.length > 1 ? "s" : ""}{folder ? ` · ${folder.name}` : ""}</div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", padding: "12px 16px 4px" }}>
        {folders.map(f => <button key={f.id} onClick={() => move(f.id)} style={{ flexShrink: 0, background: d.folder === f.id ? f.color : C.card2, color: d.folder === f.id ? "#000" : C.t3, border: "none", borderRadius: 20, padding: "7px 12px", fontWeight: 700, fontSize: 12 }}>{f.name}</button>)}
      </div>
      {err && <div style={{ color: C.red, padding: 16, fontSize: 13 }}>{err}</div>}
      <div style={{ padding: "8px 16px", display: "flex", flexDirection: "column", gap: 14, alignItems: "center" }}>
        {d.pages.map((p, i) => (
          <div key={p.pid} style={{ position: "relative", width: "100%", textAlign: "center" }}>
            {urls[i] ? <img src={urls[i]} alt="" style={{ maxWidth: "100%", borderRadius: 6, boxShadow: "0 8px 30px rgba(0,0,0,.45)" }} />
              : <div style={{ height: 300, borderRadius: 8, background: C.card, display: "flex", alignItems: "center", justifyContent: "center", color: C.t4, fontSize: 13 }}>Decrypting…</div>}
            <div style={{ position: "absolute", top: 8, left: 8, background: "rgba(0,0,0,.6)", color: "#fff", fontSize: 11, borderRadius: 8, padding: "3px 8px" }}>{i + 1}</div>
            {d.pages.length > 1 && <button onClick={() => removePage(i)} style={{ position: "absolute", top: 6, right: 6, background: "rgba(0,0,0,.6)", color: C.red, border: "none", borderRadius: 8, padding: "4px 9px", fontSize: 12, fontWeight: 700 }}>Delete page</button>}
          </div>
        ))}
      </div>
      <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, padding: "12px 16px 26px", background: "linear-gradient(transparent, rgba(10,12,14,0.97) 30%)", display: "grid", gridTemplateColumns: "1.4fr 1fr 0.9fr", gap: 8 }}>
        <button disabled={busy || urls.length < d.pages.length} onClick={share} style={{ ...btn(C.teal, "#00201C"), padding: 15 }}>{busy ? "…" : "Share PDF"}</button>
        <button onClick={() => onAddPages(d)} style={{ ...btn(), padding: 15 }}>+ Pages</button>
        {confirmDel
          ? <button onClick={async () => { await deleteDocument(d); onBack(); }} style={{ ...btn(C.red, "#fff"), padding: 15 }}>Confirm</button>
          : <button onClick={() => setConfirmDel(true)} style={{ ...btn("rgba(248,113,113,0.12)", C.red), padding: 15 }}>Delete</button>}
      </div>
    </div>
  );
}

// ─── Folder manager ───────────────────────────────────────────────────────────
function FolderManager({ folders, docs, keyRef, onClose }) {
  const [list, setList] = useState(folders);
  const save = l => { setList(l); saveFolders(keyRef.current, l); };
  const add = () => { const n = prompt("New folder name"); if (n && n.trim()) save([...list, { id: Date.now().toString(36), name: n.trim(), color: FOLDER_COLORS[list.length % FOLDER_COLORS.length] }]); };
  const rename = f => { const n = prompt("Rename folder", f.name); if (n && n.trim()) save(list.map(x => x.id === f.id ? { ...x, name: n.trim() } : x)); };
  const remove = f => {
    if (list.length === 1) return alert("Keep at least one folder.");
    const inside = docs.filter(d => d.folder === f.id);
    const target = list.find(x => x.id !== f.id);
    if (!confirm(inside.length ? `Delete "${f.name}"? Its ${inside.length} document(s) will move to "${target.name}".` : `Delete "${f.name}"?`)) return;
    inside.forEach(d => updateDoc(keyRef.current, { ...d, folder: target.id }));
    save(list.filter(x => x.id !== f.id));
  };
  const recolor = f => save(list.map(x => x.id === f.id ? { ...x, color: FOLDER_COLORS[(FOLDER_COLORS.indexOf(x.color) + 1) % FOLDER_COLORS.length] } : x));
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 60, display: "flex", alignItems: "flex-end" }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: C.card, width: "100%", borderRadius: "22px 22px 0 0", padding: "18px 16px 30px", maxHeight: "80vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div style={{ color: C.t1, fontWeight: 800, fontSize: 18 }}>Folders</div>
          <button onClick={onClose} style={{ ...btn(), padding: "8px 13px", fontSize: 13 }}>Done</button>
        </div>
        {list.map(f => (
          <div key={f.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "11px 0", borderTop: `0.5px solid ${C.border}` }}>
            <button onClick={() => recolor(f)} style={{ width: 22, height: 22, borderRadius: 7, background: f.color, border: "none" }} />
            <div style={{ flex: 1, color: C.t1, fontWeight: 600 }}>{f.name} <span style={{ color: C.t4, fontWeight: 400 }}>· {docs.filter(d => d.folder === f.id).length}</span></div>
            <button onClick={() => rename(f)} style={{ ...btn(), padding: "7px 11px", fontSize: 12 }}>Rename</button>
            <button onClick={() => remove(f)} style={{ ...btn("rgba(248,113,113,0.12)", C.red), padding: "7px 11px", fontSize: 12 }}>Delete</button>
          </div>
        ))}
        <button onClick={add} style={{ ...btn(C.card2, C.teal), width: "100%", marginTop: 12 }}>+ New folder</button>
      </div>
    </div>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────
export default function ScanApp() {
  const [phase, setPhase] = useState("loading"); // loading | lock | app
  const [meta, setMeta] = useState(null);
  const keyRef = useRef(null);
  const [folders, setFolders] = useState([]);
  const [docs, setDocs] = useState([]);
  const [sel, setSel] = useState("all");
  const [search, setSearch] = useState("");
  const [capture, setCapture] = useState(null);   // {files, appendTo}
  const [viewing, setViewing] = useState(null);   // {id, preloaded}
  const [manage, setManage] = useState(false);
  const cam = useRef(null), imp = useRef(null);

  useEffect(() => {
    (async () => {
      let m = null;
      try { m = await getMeta(); }
      catch {
        // Offline and never opened on this phone: don't create a new vault (it would replace the real one)
        if (!localStorage.getItem(KEY_LS)) { setPhase("offline"); return; }
      }
      setMeta(m);
      const saved = localStorage.getItem(KEY_LS);
      if (m && saved) {
        try { const k = await importKey(saved); if ((await decryptJSON(k, m.check)) === "BPI-SCAN-OK") { keyRef.current = k; setPhase("app"); return; } }
        catch { localStorage.removeItem(KEY_LS); }
      }
      setPhase("lock");
    })();
  }, []);

  useEffect(() => {
    if (phase !== "app") return;
    const u1 = watchFolders(keyRef.current, setFolders);
    const u2 = watchDocs(keyRef.current, setDocs);
    return () => { u1(); u2(); };
  }, [phase]);

  if (phase === "loading") return <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}><Logo size={56} /></div>;
  if (phase === "offline") return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 30, textAlign: "center" }}>
      <Logo size={56} />
      <div style={{ color: C.t1, fontWeight: 700, fontSize: 18, marginTop: 18 }}>Connect to the internet</div>
      <div style={{ color: C.t3, fontSize: 14, marginTop: 8 }}>BPI Scan needs a connection the first time it opens on this phone.</div>
      <button onClick={() => location.reload()} style={{ ...btn(C.teal, "#00201C"), marginTop: 20 }}>Try again</button>
    </div>
  );
  if (phase === "lock") return <Lock meta={meta} onUnlocked={async k => { keyRef.current = k; try { setMeta(await getMeta()); } catch { /* keep */ } setPhase("app"); }} />;

  const q = search.trim().toLowerCase();
  const shown = docs.filter(d => (sel === "all" || d.folder === sel) && (!q || (d.title || "").toLowerCase().includes(q)));
  const viewDoc = viewing && docs.find(d => d.id === viewing.id);
  const folderOf = id => folders.find(f => f.id === id);

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", paddingBottom: 120 }}>
      <input ref={cam} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) setCapture({ files: f }); }} />
      <input ref={imp} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) setCapture({ files: f }); }} />

      <div style={{ position: "sticky", top: 0, zIndex: 5, background: "rgba(10,12,14,0.92)", backdropFilter: "blur(14px)", padding: "16px 16px 10px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Logo size={30} />
          <div style={{ flex: 1, fontSize: 21, fontWeight: 800, color: C.t1, letterSpacing: "-0.03em" }}>BPI <span style={{ color: C.teal }}>Scan</span></div>
          <button onClick={() => { localStorage.removeItem(KEY_LS); keyRef.current = null; setPhase("lock"); }} title="Lock" style={{ ...btn(), padding: "8px 11px", fontSize: 14 }}>🔒</button>
        </div>
        <input placeholder="Search documents" value={search} onChange={e => setSearch(e.target.value)} style={{ width: "100%", boxSizing: "border-box", marginTop: 12, background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: "11px 14px", color: C.t1, fontSize: 15, outline: "none" }} />
        <div style={{ display: "flex", gap: 6, overflowX: "auto", marginTop: 10, paddingBottom: 2 }}>
          {[{ id: "all", name: "All", color: C.t1 }, ...folders].map(f => {
            const on = sel === f.id, n = f.id === "all" ? docs.length : docs.filter(d => d.folder === f.id).length;
            return <button key={f.id} onClick={() => setSel(f.id)} style={{ flexShrink: 0, background: on ? f.color : C.card, color: on ? "#000" : C.t2, border: on ? "none" : `0.5px solid ${C.border}`, borderRadius: 20, padding: "8px 13px", fontWeight: 700, fontSize: 13 }}>{f.name} <span style={{ opacity: 0.6, fontWeight: 600 }}>{n}</span></button>;
          })}
          <button onClick={() => setManage(true)} style={{ flexShrink: 0, background: "transparent", color: C.teal, border: `0.5px dashed ${C.teal}`, borderRadius: 20, padding: "8px 13px", fontWeight: 700, fontSize: 13 }}>⚙ Folders</button>
        </div>
      </div>

      {shown.length === 0 ? (
        <div style={{ textAlign: "center", color: C.t4, padding: "90px 30px", fontSize: 14, lineHeight: 1.6 }}>
          <div style={{ display: "flex", justifyContent: "center", opacity: 0.5, marginBottom: 14 }}><Logo size={44} /></div>
          {docs.length ? "Nothing here" : "No documents yet"}
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12, padding: "8px 16px" }}>
          {shown.map(d => {
            const f = folderOf(d.folder);
            return (
              <div key={d.id} onClick={() => setViewing({ id: d.id })} style={{ background: C.card, borderRadius: 16, overflow: "hidden", border: `0.5px solid ${C.border}`, cursor: "pointer" }}>
                <div style={{ height: 170, background: "#fff", display: "flex", alignItems: "flex-start", justifyContent: "center", overflow: "hidden", position: "relative" }}>
                  {d.thumb && <img src={d.thumb} alt="" style={{ width: "100%", objectFit: "cover", objectPosition: "top" }} />}
                  {d.pages?.length > 1 && <div style={{ position: "absolute", bottom: 6, right: 6, background: "rgba(0,0,0,.65)", color: "#fff", fontSize: 11, borderRadius: 8, padding: "2px 7px", fontWeight: 700 }}>{d.pages.length} p</div>}
                  {d._pending && <div style={{ position: "absolute", top: 6, right: 6, background: C.gold, color: "#000", fontSize: 10, borderRadius: 8, padding: "2px 7px", fontWeight: 800 }}>SYNC</div>}
                </div>
                <div style={{ padding: "10px 11px 12px" }}>
                  <div style={{ color: C.t1, fontWeight: 700, fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.title}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, color: C.t3, fontSize: 11.5 }}>
                    {f && <span style={{ width: 7, height: 7, borderRadius: 4, background: f.color, flexShrink: 0 }} />}
                    <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{fmtDate(d.createdAt)}{f ? ` · ${f.name}` : ""}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, padding: "14px 20px 28px", background: "linear-gradient(transparent, rgba(10,12,14,0.96) 35%)", display: "flex", gap: 10, justifyContent: "center", zIndex: 6 }}>
        <button onClick={() => imp.current?.click()} style={{ ...btn(C.card2, C.t1), padding: "17px 20px", borderRadius: 18, border: `0.5px solid ${C.border}` }}>🖼 Import</button>
        <button onClick={() => cam.current?.click()} style={{ ...btn(C.teal, "#00201C"), flex: 1, maxWidth: 260, padding: "17px 20px", borderRadius: 18, fontSize: 16, boxShadow: "0 8px 30px rgba(45,212,191,0.35)" }}>📷 Scan</button>
      </div>

      {viewDoc && !capture && <Viewer docInfo={viewDoc} folders={folders} keyRef={keyRef} preloaded={viewing.preloaded} onBack={() => setViewing(null)} onAddPages={d => setCapture({ files: [], appendTo: d, ask: true })} />}
      {capture && !capture.ask && <Capture keyRef={keyRef} folders={folders} defaultFolder={sel !== "all" ? sel : undefined} appendTo={capture.appendTo}
        initialFiles={capture.files} onCancel={() => setCapture(null)}
        onSaved={(saved, urls) => { setCapture(null); setViewing({ id: saved.id, preloaded: capture.appendTo ? undefined : urls }); }} />}
      {capture?.ask && <AskSource onPick={files => setCapture(c => ({ ...c, files, ask: false }))} onCancel={() => setCapture(null)} />}
      {manage && <FolderManager folders={folders} docs={docs} keyRef={keyRef} onClose={() => setManage(false)} />}
    </div>
  );
}

// When adding pages to an existing document: camera or photos
function AskSource({ onPick, onCancel }) {
  const cam = useRef(null), imp = useRef(null);
  const take = e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) onPick(f); };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 70, display: "flex", alignItems: "flex-end" }} onClick={onCancel}>
      <input ref={cam} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={take} />
      <input ref={imp} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={take} />
      <div onClick={e => e.stopPropagation()} style={{ background: C.card, width: "100%", borderRadius: "22px 22px 0 0", padding: "18px 16px 30px", display: "grid", gap: 8 }}>
        <button style={{ ...btn(C.teal, "#00201C"), padding: 16 }} onClick={() => cam.current?.click()}>📷 Scan pages</button>
        <button style={{ ...btn(), padding: 16 }} onClick={() => imp.current?.click()}>🖼 From photos</button>
        <button style={{ ...btn("transparent", C.t3), padding: 12 }} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
