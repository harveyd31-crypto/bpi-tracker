import { useState, useEffect, useRef } from "react";
import { jsPDF } from "jspdf";
import { loadImage, detectQuad, warp, FULL } from "../../docscan.js";
import { FILTERS, applyFilter, rotate90, canvasToBudgetBlob, thumbDataUrl } from "./imageTools.js";
import CameraView from "./CameraView.jsx";
const PDF_BUDGET = 2 * 1024 * 1024 * 0.97; // max ~2 MB per document
import { getMeta, unlock, createDeviceVault, checkKey, resetVault, hasAnyDocs, setKeyRing, removeLockedDocs, watchFolders, saveFolders, watchDocs, saveDoc, updateDoc, deleteDocument, deletePages, loadPage } from "../store.js";
import { importKey, exportKey } from "../crypto.js";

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
const OLDKEYS_LS = "bpiscan-oldkeys"; // older keys kept so their documents stay readable
const API_KEY = import.meta.env.VITE_ANTHROPIC_API_KEY;

// ─── Smart title: Claude reads the first page and names the document ─────────
function pageForAI(canvas, max = 1100) {
  const s = Math.min(1, max / Math.max(canvas.width, canvas.height));
  const c = document.createElement("canvas"); c.width = Math.round(canvas.width * s); c.height = Math.round(canvas.height * s);
  c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.7).split(",")[1];
}
async function urlToB64(url) {
  const img = await loadImage(url); const c = document.createElement("canvas");
  c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d").drawImage(img, 0, 0);
  return pageForAI(c);
}
async function suggestTitle(b64) {
  if (!API_KEY || !navigator.onLine) return null;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify({
      model: "claude-haiku-5-5", max_tokens: 60,
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } },
        { type: "text", text: "Give this scanned document a short file title (3 to 7 words) in the document's own language. Say what it is, who issued it or who it concerns, and the key date or number if visible, e.g. \"Facture TotalEnergies 03-12-2026\", \"Passeport David Harvey\", \"Assurance auto AXA 2027\", \"Bon de livraison Cadetaf N°12\". Reply with the title only, no quotes." },
      ] }],
    }),
  });
  const d = await r.json();
  const t = (d.content || []).map(c => c.text || "").join("").replace(/["\n]/g, " ").replace(/\s+/g, " ").trim();
  return t && t.length <= 80 ? t : null;
}

function Logo({ size = 30 }) {
  return <img src="/scan-mark.png" alt="" style={{ height: size, width: "auto", display: "block" }} />;
}

// ─── Restore screen (only when this phone has no key for an existing vault) ────
function Restore({ meta, onKey, onSkip }) {
  const legacy = !!meta.salt; // older passcode-based vault
  const [code, setCode] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  async function go() {
    setBusy(true); setErr("");
    try {
      const key = legacy ? await unlock(code, meta) : await importKey(code.replace(/\s+/g, ""));
      if (key && await checkKey(key, meta)) {
        const prev = localStorage.getItem(KEY_LS);
        if (prev) { const olds = JSON.parse(localStorage.getItem(OLDKEYS_LS) || "[]"); if (!olds.includes(prev)) localStorage.setItem(OLDKEYS_LS, JSON.stringify([...olds, prev])); }
        localStorage.setItem(KEY_LS, await exportKey(key)); onKey(key); return;
      }
      setErr(legacy ? "Wrong passcode." : "This code doesn't match.");
    } catch { setErr("This code doesn't match."); }
    setBusy(false);
  }
  async function fresh() {
    if (!confirm("Start fresh on this phone? Documents saved with the old key will stay unreadable.")) return;
    await resetVault(); location.reload();
  }
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 28px", maxWidth: 420, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "center", marginBottom: 18 }}><Logo size={60} /></div>
      <div style={{ textAlign: "center", fontSize: 24, fontWeight: 800, color: C.t1 }}>BPI Scan</div>
      <div style={{ textAlign: "center", fontSize: 14, color: C.t3, margin: "6px 0 24px", lineHeight: 1.5 }}>{legacy ? "Enter your passcode once on this phone" : "Documents were saved with a key from another copy of BPI Scan. Enter that copy's backup code (⚙ Settings → Show backup code), or start fresh."}</div>
      <input type={legacy ? "password" : "text"} autoFocus value={code} onChange={e => setCode(e.target.value)} placeholder={legacy ? "Passcode" : "Backup code"} style={{ width: "100%", boxSizing: "border-box", background: C.card2, border: `1px solid ${C.border}`, borderRadius: 14, padding: "15px 16px", color: C.t1, fontSize: 16, outline: "none", marginBottom: 12 }} />
      <button onClick={go} disabled={busy} style={{ ...btn(C.teal, "#00201C"), padding: 16 }}>{busy ? "…" : "Open"}</button>
      {err && <div style={{ color: C.red, fontSize: 13, textAlign: "center", marginTop: 12 }}>{err}</div>}
      {onSkip
        ? <button onClick={onSkip} style={{ ...btn(), marginTop: 14, color: C.t2 }}>Later</button>
        : <button onClick={fresh} style={{ ...btn(), marginTop: 14, color: C.t2 }}>Start fresh</button>}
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

// ─── Quick capture: photo → (adjust corners) → Save ──────────────────────────
function Capture({ initialFiles, folder, appendTo, onCancel, onSaved, keyRef }) {
  const [queue, setQueue] = useState(initialFiles);
  const [crop, setCrop] = useState(null);       // {img, src, corners, auto}
  const [pages, setPages] = useState([]);       // {canvas, url}
  const [filter, setFilter] = useState(() => localStorage.getItem("bpiscan-filter2") || "doc");
  const [rot, setRot] = useState(0);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const cam = useRef(null);

  // open the next photo in the queue
  useEffect(() => {
    if (crop || !queue.length) return;
    let dead = false;
    (async () => {
      const item = queue[0];
      let src;
      try {
        let img, corners;
        if (item.canvas) { // from the live camera: full-resolution frame + corners found while aiming
          img = item.canvas;
          src = URL.createObjectURL(await new Promise(r => item.canvas.toBlob(r, "image/jpeg", 0.85)));
          corners = item.corners || detectQuad(img).corners;
        } else {
          src = URL.createObjectURL(item);
          img = await loadImage(src); corners = detectQuad(img).corners;
        }
        if (!dead) { setCrop({ img, src, corners, auto: corners.map(c => [...c]) }); setRot(0); }
      } catch { if (!dead) alert("Could not open this image."); }
      if (!dead) setQueue(q => q.slice(1));
    })();
    return () => { dead = true; };
  }, [queue, crop]);
  useEffect(() => { if (!crop && !queue.length && !pages.length && !waiting) onCancel(); }, [crop, queue, pages, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  function finish() { // straighten + filter the current photo, return the page
    let c = warp(crop.img, crop.corners, 2600);
    for (let k = 0; k < rot % 4; k++) c = rotate90(c);
    c = applyFilter(c, filter);
    URL.revokeObjectURL(crop.src);
    return { canvas: c, url: c.toDataURL("image/jpeg", 0.85) };
  }
  async function addPage() {
    setBusy(true); await new Promise(r => setTimeout(r, 20));
    const pg = finish(); setPages(ps => [...ps, pg]); setCrop(null); setBusy(false);
    setWaiting(true); cam.current?.click();
  }
  async function save() {
    setBusy(true); await new Promise(r => setTimeout(r, 20));
    await saveList(crop ? [...pages, finish()] : pages);
  }
  async function saveList(all) {
    try {
      const blobs = [];
      const total = all.length + (appendTo?.pages?.length || 0);
      for (const p of all) blobs.push(await canvasToBudgetBlob(p.canvas, PDF_BUDGET / total));
      const info = appendTo ? { ...appendTo }
        : { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: defaultTitle(), folder, createdAt: Date.now(), thumb: thumbDataUrl(all[0].canvas), pages: [] };
      const saved = await saveDoc(keyRef.current, info, blobs);
      onSaved(saved, blobs.map(b => URL.createObjectURL(b)), appendTo ? null : pageForAI(all[0].canvas));
    } catch (e) { alert("Could not save: " + e.message); setBusy(false); }
  }
  const pickFilter = f => { setFilter(f); localStorage.setItem("bpiscan-filter2", f); };
  // Lot: process every remaining page with its detected borders, then save
  async function saveAll() {
    setBusy(true); await new Promise(r => setTimeout(r, 20));
    const extra = [];
    for (const item of queue) {
      try {
        const img = item.canvas || await loadImage(URL.createObjectURL(item));
        let c = warp(img, item.corners || detectQuad(img).corners, 2600);
        extra.push({ canvas: applyFilter(c, filter) });
      } catch { /* skip unreadable */ }
    }
    const cur = crop ? [finish()] : [];
    setCrop(null); setQueue([]);
    await saveList([...pages, ...cur, ...extra]);
  }
  const more = queue.length > 0;

  return (
    <div style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 50, display: "flex", flexDirection: "column" }}>
      <input ref={cam} type="file" accept="image/*" capture="environment" style={{ display: "none" }}
        onChange={e => { const f = [...e.target.files]; e.target.value = ""; setWaiting(false); if (f.length) setQueue(q => [...q, ...f]); }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px 8px" }}>
        <button onClick={onCancel} style={{ ...btn(), padding: "8px 13px", fontSize: 13, color: C.t2 }}>Cancel</button>
        <div style={{ display: "flex", gap: 6 }}>
          {pages.map((p, i) => <img key={i} src={p.url} alt="" style={{ height: 34, borderRadius: 4, border: `1px solid ${C.border}` }} />)}
        </div>
        <button disabled={!crop} onClick={() => setRot(r => r + 1)} style={{ ...btn(), padding: "8px 12px", fontSize: 14, opacity: crop ? 1 : 0.3 }}>↻{rot % 4 ? ` ${(rot % 4) * 90}°` : ""}</button>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 12px" }}>
        {busy ? <div style={{ color: C.t3 }}>Saving…</div>
          : crop ? <CornerEditor src={crop.src} corners={crop.corners} setCorners={c => setCrop(p => ({ ...p, corners: c }))} />
          : pages.length ? <img src={pages[pages.length - 1].url} alt="" style={{ maxWidth: "100%", maxHeight: "60vh", borderRadius: 8 }} />
          : <div style={{ color: C.t3 }}>Opening…</div>}
      </div>
      <div style={{ padding: "10px 16px 26px" }}>
        {crop && <div style={{ display: "flex", gap: 6, justifyContent: "center", marginBottom: 10, flexWrap: "wrap" }}>
          {FILTERS.map(f => <button key={f.id} onClick={() => pickFilter(f.id)} style={{ background: filter === f.id ? C.teal : C.card2, color: filter === f.id ? "#00201C" : C.t3, border: "none", borderRadius: 16, padding: "6px 11px", fontWeight: 700, fontSize: 12 }}>{f.label}</button>)}
        </div>}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 10 }}>
          <button disabled={busy} onClick={() => crop ? addPage() : (setWaiting(true), cam.current?.click())} style={{ ...btn(), padding: 17 }}>+ Page</button>
          {more
            ? <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <button disabled={busy} onClick={() => { setPages(ps => [...ps, finish()]); setCrop(null); }} style={{ ...btn(), padding: 17 }}>Next ›</button>
                <button disabled={busy} onClick={saveAll} style={{ ...btn(C.teal, "#00201C"), padding: 17 }}>✓ Save all {pages.length + (crop ? 1 : 0) + queue.length}</button>
              </div>
            : <button disabled={busy || (!crop && !pages.length)} onClick={save} style={{ ...btn(C.teal, "#00201C"), padding: 17, fontSize: 17 }}>✓ Save{pages.length + (crop ? 1 : 0) > 1 ? ` ${pages.length + (crop ? 1 : 0)} pages` : ""}</button>}
        </div>
      </div>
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
    const bytes = new Uint8Array(await (await fetch(u)).arrayBuffer());
    if (!doc) doc = new jsPDF({ unit: "mm", format: "a4", orientation: land ? "landscape" : "portrait" });
    else doc.addPage("a4", land ? "landscape" : "portrait");
    const m = 4, s = Math.min((W - 2 * m) / img.naturalWidth, (H - 2 * m) / img.naturalHeight);
    doc.addImage(bytes, "JPEG", (W - img.naturalWidth * s) / 2, (H - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s, undefined, "NONE");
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
  const [naming, setNaming] = useState(false);
  async function smartName() {
    if (!urls[0]) return;
    setNaming(true);
    try { const t = await suggestTitle(await urlToB64(urls[0])); if (t) updateDoc(keyRef.current, { ...d, title: t }); else alert("Couldn't read a title (no connection?)"); }
    catch (e) { alert(e.message); }
    setNaming(false);
  }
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
        <button onClick={smartName} disabled={naming || !urls[0]} title="Name from content" style={{ ...btn(), padding: "8px 11px", fontSize: 13, color: C.gold }}>{naming ? "…" : "✨"}</button>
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
          <div style={{ color: C.t1, fontWeight: 800, fontSize: 18 }}>Settings</div>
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
        <BackupCode keyRef={keyRef} />
      </div>
    </div>
  );
}

function BackupCode({ keyRef }) {
  const [code, setCode] = useState("");
  const show = async () => setCode((await exportKey(keyRef.current)).match(/.{1,4}/g).join(" "));
  return (
    <div style={{ marginTop: 22, paddingTop: 16, borderTop: `0.5px solid ${C.border}` }}>
      <div style={{ color: C.t1, fontWeight: 700, marginBottom: 4 }}>Backup code</div>
      <div style={{ color: C.t3, fontSize: 12.5, lineHeight: 1.5, marginBottom: 10 }}>Your documents are encrypted with a key kept on this phone. Save this code somewhere safe (e.g. your password manager). You need it to open your documents on a new phone.</div>
      {code ? <>
        <div style={{ fontFamily: "ui-monospace,Menlo,monospace", fontSize: 14, color: C.gold, background: C.card2, borderRadius: 12, padding: 12, wordBreak: "break-all", lineHeight: 1.6 }}>{code}</div>
        <button onClick={() => navigator.clipboard?.writeText(code.replace(/ /g, ""))} style={{ ...btn(), width: "100%", marginTop: 8 }}>Copy code</button>
      </> : <button onClick={show} style={{ ...btn(), width: "100%" }}>Show backup code</button>}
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
  const [toast, setToast] = useState(null);
  const [locked, setLocked] = useState([]);
  async function removeLocked() {
    if (!confirm(`Delete the ${locked.length} locked document${locked.length > 1 ? "s" : ""} for good? Without the lost backup code they can never be opened.`)) return;
    try { await removeLockedDocs(keyRef.current, locked); setLocked([]); }
    catch (e) { alert("Couldn't remove them (connection?): " + e.message); }
  }
  const [camera, setCamera] = useState(null);    // {appendTo?} while the live camera is open
  const [camErr, setCamErr] = useState(false);
  const [scanMode, setScanModeS] = useState(() => localStorage.getItem("bpiscan-mode") || "simple");
  const setScanMode = m => { setScanModeS(m); localStorage.setItem("bpiscan-mode", m); };
  const openCamera = (appendTo) => {
    if (navigator.mediaDevices?.getUserMedia) setCamera({ appendTo });
    else cam.current?.click();
  };
  const docsRef = useRef([]); docsRef.current = docs;
  async function autoName(saved, b64) {
    try {
      const t = await suggestTitle(b64); if (!t) return;
      const cur = docsRef.current.find(d => d.id === saved.id) || saved;
      if (cur.title !== saved.title) return; // renamed by hand meanwhile
      await updateDoc(keyRef.current, { ...cur, title: t });
      setToast(x => x && x.id === saved.id ? { ...x, title: t } : x);
    } catch (e) { console.warn("auto-name:", e.message); }
  }
  const cam = useRef(null), imp = useRef(null);

  useEffect(() => {
    (async () => {
      const olds = await Promise.all(JSON.parse(localStorage.getItem(OLDKEYS_LS) || "[]").map(k => importKey(k).catch(() => null)));
      setKeyRing(olds);
      const saved = localStorage.getItem(KEY_LS);
      if (saved) {
        let k = null; try { k = await importKey(saved); } catch { localStorage.removeItem(KEY_LS); }
        if (k) {
          // check it's the vault's key (online); offline, open straight away
          let m = null; try { m = await Promise.race([getMeta(), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 4000))]); } catch { /* offline */ }
          if (!m || await checkKey(k, m)) { keyRef.current = k; setPhase("app"); return; }
          keyRef.current = k; setMeta(m); setPhase("lock"); return; // this copy has an old key
        }
      }
      let m = null;
      try { m = await getMeta(); } catch { setPhase("offline"); return; } // first open needs a connection
      if (!m) { // first time ever: create the key silently
        try { const k = await createDeviceVault(); localStorage.setItem(KEY_LS, await exportKey(k)); keyRef.current = k; setPhase("app"); return; }
        catch { m = await getMeta(); }
      }
      // A key exists elsewhere but nothing was ever saved with it: just start fresh here, no code needed
      try {
        if (!(await hasAnyDocs())) {
          await resetVault();
          const k = await createDeviceVault(); localStorage.setItem(KEY_LS, await exportKey(k)); keyRef.current = k; setPhase("app"); return;
        }
      } catch { /* offline: fall through to the code screen */ }
      setMeta(m); setPhase("lock");
    })();
  }, []);

  useEffect(() => {
    if (phase !== "app") return;
    const u1 = watchFolders(keyRef.current, setFolders);
    const u2 = watchDocs(keyRef.current, (d, ids) => { setDocs(d); setLocked(ids || []); });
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
  if (phase === "lock") return <Restore meta={meta}
    onKey={async k => { const olds = await Promise.all(JSON.parse(localStorage.getItem(OLDKEYS_LS) || "[]").map(x => importKey(x).catch(() => null))); setKeyRing(olds); keyRef.current = k; setPhase("app"); }}
    onSkip={keyRef.current ? () => setPhase("app") : null} />;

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
          <button onClick={() => setManage(true)} title="Settings" style={{ ...btn(), padding: "8px 11px", fontSize: 15 }}>⚙</button>
        </div>
        <input placeholder="Search documents" value={search} onChange={e => setSearch(e.target.value)} style={{ width: "100%", boxSizing: "border-box", marginTop: 12, background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: "11px 14px", color: C.t1, fontSize: 15, outline: "none" }} />
        <div style={{ display: "flex", gap: 6, overflowX: "auto", marginTop: 10, paddingBottom: 2 }}>
          {[{ id: "all", name: "All", color: C.t1 }, ...folders].map(f => {
            const on = sel === f.id, n = f.id === "all" ? docs.length : docs.filter(d => d.folder === f.id).length;
            return <button key={f.id} onClick={() => setSel(f.id)} style={{ flexShrink: 0, background: on ? f.color : C.card, color: on ? "#000" : C.t2, border: on ? "none" : `0.5px solid ${C.border}`, borderRadius: 20, padding: "8px 13px", fontWeight: 700, fontSize: 13 }}>{f.name} <span style={{ opacity: 0.6, fontWeight: 600 }}>{n}</span></button>;
          })}
          <button onClick={() => setManage(true)} style={{ flexShrink: 0, background: "transparent", color: C.teal, border: `0.5px dashed ${C.teal}`, borderRadius: 20, padding: "8px 13px", fontWeight: 700, fontSize: 13 }}>+ Folder</button>
        </div>
      </div>

      {locked.length > 0 && (
        <div style={{ margin: "8px 16px 0", background: "rgba(245,185,66,0.1)", border: "0.5px solid rgba(245,185,66,0.35)", borderRadius: 14, padding: "12px 14px" }}>
          <div style={{ color: C.gold, fontSize: 13, lineHeight: 1.45 }}>{locked.length} document{locked.length > 1 ? "s were" : " was"} saved with another key.</div>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button onClick={async () => { try { setMeta(await getMeta()); setPhase("lock"); } catch { alert("Connect to the internet first."); } }} style={{ ...btn(C.gold, "#000"), padding: "9px 12px", fontSize: 13, flex: 1 }}>Enter code</button>
            <button onClick={removeLocked} style={{ ...btn("rgba(248,113,113,0.12)", C.red), padding: "9px 12px", fontSize: 13, flex: 1 }}>Remove them</button>
          </div>
        </div>
      )}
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
        <button onClick={() => openCamera()} style={{ ...btn(C.teal, "#00201C"), flex: 1, maxWidth: 260, padding: "17px 20px", borderRadius: 18, fontSize: 16, boxShadow: "0 8px 30px rgba(45,212,191,0.35)" }}>📷 Scan</button>
      </div>

      {viewDoc && !capture && <Viewer docInfo={viewDoc} folders={folders} keyRef={keyRef} preloaded={viewing.preloaded} onBack={() => setViewing(null)} onAddPages={d => setCapture({ files: [], appendTo: d, ask: true })} />}
      {capture && !capture.ask && <Capture keyRef={keyRef} folder={sel !== "all" ? sel : (folders[0]?.id || "personal")} appendTo={capture.appendTo}
        initialFiles={capture.files} onCancel={() => setCapture(null)}
        onSaved={(saved, urls, b64) => {
          if (b64) autoName(saved, b64);
          const wasAppend = !!capture.appendTo; setCapture(null);
          if (wasAppend) { setViewing({ id: saved.id }); return; }
          setToast({ title: saved.title, urls, id: saved.id }); setTimeout(() => setToast(t => t && t.id === saved.id ? null : t), 7000);
        }} />}
      {toast && !capture && !viewDoc && (
        <div style={{ position: "fixed", left: 16, right: 16, bottom: 104, zIndex: 30, background: C.card2, border: `0.5px solid ${C.border}`, borderRadius: 16, padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, boxShadow: "0 10px 40px rgba(0,0,0,.5)" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ color: C.teal, fontWeight: 800, fontSize: 13 }}>✓ Saved as PDF</div>
            <div style={{ color: C.t3, fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{toast.title}</div>
          </div>
          <button onClick={() => sharePdf(toast.title, toast.urls)} style={{ ...btn(C.teal, "#00201C"), padding: "9px 13px", fontSize: 13 }}>Share</button>
          <button onClick={() => { setViewing({ id: toast.id, preloaded: toast.urls }); setToast(null); }} style={{ ...btn(), padding: "9px 13px", fontSize: 13 }}>Open</button>
        </div>
      )}
      {capture?.ask && <AskSource onPick={files => setCapture(c => ({ ...c, files, ask: false }))} onCamera={() => { const a = capture.appendTo; setCapture(null); openCamera(a); }} onCancel={() => setCapture(null)} />}
      {camera && <CameraView mode={scanMode} setMode={setScanMode}
        onCancel={() => setCamera(null)}
        onImport={() => { const a = camera.appendTo; setCamera(null); if (a) setCapture({ files: [], appendTo: a, ask: true }); else imp.current?.click(); }}
        onFallback={() => { setCamera(null); setCamErr(true); }}
        onDone={items => { const a = camera.appendTo; setCamera(null); setCapture({ files: items, appendTo: a }); }} />}
      {camErr && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 70, display: "flex", alignItems: "flex-end" }} onClick={() => setCamErr(false)}>
          <div onClick={e => e.stopPropagation()} style={{ background: C.card, width: "100%", borderRadius: "22px 22px 0 0", padding: "18px 16px 30px", display: "grid", gap: 8 }}>
            <div style={{ color: C.t2, fontSize: 14, lineHeight: 1.5, marginBottom: 4 }}>The live camera isn't available here (permission refused?). Use the phone camera instead.</div>
            <button style={{ ...btn(C.teal, "#00201C"), padding: 16 }} onClick={() => { setCamErr(false); cam.current?.click(); }}>📷 Open camera</button>
            <button style={{ ...btn("transparent", C.t3), padding: 12 }} onClick={() => setCamErr(false)}>Cancel</button>
          </div>
        </div>
      )}
      {manage && <FolderManager folders={folders} docs={docs} keyRef={keyRef} onClose={() => setManage(false)} />}
    </div>
  );
}

// When adding pages to an existing document: camera or photos
function AskSource({ onPick, onCamera, onCancel }) {
  const cam = useRef(null), imp = useRef(null);
  const take = e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) onPick(f); };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 70, display: "flex", alignItems: "flex-end" }} onClick={onCancel}>
      <input ref={cam} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={take} />
      <input ref={imp} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={take} />
      <div onClick={e => e.stopPropagation()} style={{ background: C.card, width: "100%", borderRadius: "22px 22px 0 0", padding: "18px 16px 30px", display: "grid", gap: 8 }}>
        <button style={{ ...btn(C.teal, "#00201C"), padding: 16 }} onClick={() => navigator.mediaDevices?.getUserMedia ? onCamera() : cam.current?.click()}>📷 Scan pages</button>
        <button style={{ ...btn(), padding: 16 }} onClick={() => imp.current?.click()}>🖼 From photos</button>
        <button style={{ ...btn("transparent", C.t3), padding: 12 }} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
