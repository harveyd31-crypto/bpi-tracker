import { useState, useEffect, useRef } from "react";
import Session from "./Session.jsx";
import Icon from "./icons.jsx";
import { C, btn, SAFE_T, SAFE_B } from "./ui.js";
import { loadImage, forReading } from "./scanner.js";
import { draftLoad, draftClear } from "./draft.js";
import { getMeta, unlock, createDeviceVault, checkKey, resetVault, hasAnyDocs, setKeyRing, removeLockedDocs, watchFolders, saveFolders, watchDocs, updateDoc, deleteDocument, deletePages, loadPage } from "./store.js";
import { importKey, exportKey } from "./crypto.js";

const pdfLib = () => import("jspdf").then(m => m.jsPDF);

const FOLDER_COLORS = ["#2DD4BF", "#F5B942", "#60A5FA", "#F87171", "#A78BFA", "#FB923C", "#34D399", "#F472B6"];
const fmtDate = t => new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const KEY_LS = "bpiscan-key";
const OLDKEYS_LS = "bpiscan-oldkeys"; // older keys kept so their documents stay readable
const API_KEY = import.meta.env.VITE_ANTHROPIC_API_KEY;

// ─── Reading: Claude names the document, picks its folder and can copy out its text ───
async function askClaude(b64, text, max) {
  if (!API_KEY || !navigator.onLine) throw new Error("No connection");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: max, messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } }, { type: "text", text }] }] }),
  });
  const d = await r.json(); if (d.error) throw new Error(d.error.message);
  return (d.content || []).map(c => c.text || "").join("").trim();
}
async function describe(b64, folders) {
  const t = await askClaude(b64, `Give this scanned document a short file title (3 to 7 words) in the document's own language. Say what it is, who issued it or who it concerns, and the key date or number if visible, e.g. "Facture TotalEnergies 03-12-2026", "Passeport David Harvey", "Bon de livraison Cadetaf N°12". Also choose the folder it belongs in from this list: ${folders.map(f => `"${f.name}"`).join(", ")}. Reply only with JSON: {"title":"...","folder":"..."}`, 120);
  const j = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)), title = String(j.title || "").replace(/\s+/g, " ").trim();
  return { title: title && title.length <= 80 ? title : null, folder: folders.find(f => f.name === j.folder)?.id || null };
}
const urlToB64 = async (url, max) => forReading(await (await fetch(url)).blob(), max);
const readText = async url => askClaude(await urlToB64(url, 1568), "Copy out all the text on this page exactly as written, in its original language and reading order. Put table rows on one line with | between cells. Reply with the text only. If there is no text, reply with nothing.", 4000);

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
      <div style={{ textAlign: "center", fontSize: 14, color: C.t3, margin: "6px 0 24px", lineHeight: 1.5 }}>{legacy ? "Enter your passcode once on this phone" : "Documents were saved with a key from another copy of BPI Scan. Enter that copy's backup code (Settings, Show backup code), or start fresh."}</div>
      <input type={legacy ? "password" : "text"} autoFocus value={code} onChange={e => setCode(e.target.value)} placeholder={legacy ? "Passcode" : "Backup code"} style={{ width: "100%", boxSizing: "border-box", background: C.card2, border: `1px solid ${C.border}`, borderRadius: 14, padding: "15px 16px", color: C.t1, fontSize: 16, outline: "none", marginBottom: 12 }} />
      <button onClick={go} disabled={busy} style={{ ...btn(C.teal, "#00201C"), padding: 16 }}>{busy ? "Opening" : "Open"}</button>
      {err && <div style={{ color: C.red, fontSize: 13, textAlign: "center", marginTop: 12 }}>{err}</div>}
      {onSkip
        ? <button onClick={onSkip} style={{ ...btn(), marginTop: 14, color: C.t2 }}>Later</button>
        : <button onClick={fresh} style={{ ...btn(), marginTop: 14, color: C.t2 }}>Start fresh</button>}
    </div>
  );
}

// ─── PDF ──────────────────────────────────────────────────────────────────────
async function makePdf(urls) {
  const jsPDF = await pdfLib(); let doc = null;
  for (const u of urls) {
    const img = await loadImage(u), land = img.naturalWidth > img.naturalHeight, W = land ? 297 : 210, H = land ? 210 : 297;
    const bytes = new Uint8Array(await (await fetch(u)).arrayBuffer());
    if (!doc) doc = new jsPDF({ unit: "mm", format: "a4", orientation: land ? "landscape" : "portrait" });
    else doc.addPage("a4", land ? "landscape" : "portrait");
    const a4 = Math.abs(img.naturalWidth / img.naturalHeight / (W / H) - 1) < 0.03; // a real A4 page fills the sheet
    const m = a4 ? 0 : 6, k = Math.min((W - 2 * m) / img.naturalWidth, (H - 2 * m) / img.naturalHeight);
    const w = a4 ? W : img.naturalWidth * k, h = a4 ? H : img.naturalHeight * k;
    doc.addImage(bytes, "JPEG", (W - w) / 2, (H - h) / 2, w, h, undefined, "NONE");
  }
  return doc.output("blob");
}
const safeName = t => (t || "Scan").replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "_");
async function shareFiles(files, title) {
  if (navigator.canShare?.({ files })) { try { await navigator.share({ files, title }); return; } catch (e) { if (e.name === "AbortError") return; } }
  for (const f of files) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }
}
const pdfFile = async (title, urls) => new File([await makePdf(urls)], safeName(title) + ".pdf", { type: "application/pdf" });

// ─── Viewer ───────────────────────────────────────────────────────────────────
function Viewer({ docInfo, folders, keyRef, onBack, onAddPages, preloaded, say }) {
  const [urls, setUrls] = useState(preloaded || []), [err, setErr] = useState(""), [busy, setBusy] = useState(""), [confirmDel, setConfirmDel] = useState(false), [text, setText] = useState(null);
  const d = docInfo, ready = useRef(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try { const u = await Promise.all(d.pages.map(p => loadPage(keyRef.current, p))); if (alive) setUrls(u); }
      catch (e) { if (alive && !preloaded) setErr(e.message); }
    })();
    return () => { alive = false; };
  }, [d.pages.map(p => p.pid).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // the PDF is prepared ahead, so Share opens at once
    ready.current = null; if (!urls.length || urls.length < d.pages.length) return; let on = true;
    const t = setTimeout(() => makePdf(urls).then(b => { if (on) ready.current = b; }).catch(() => {}), 250);
    return () => { on = false; clearTimeout(t); };
  }, [urls]); // eslint-disable-line react-hooks/exhaustive-deps
  const folder = folders.find(f => f.id === d.folder);
  const rename = () => { const t = prompt("Rename document", d.title); if (t && t.trim()) updateDoc(keyRef.current, { ...d, title: t.trim() }); };
  const work = (name, fn) => async () => { setBusy(name); try { await fn(); } catch (e) { say(e.message); } setBusy(""); };
  const smartName = work("name", async () => { const t = await describe(await urlToB64(urls[0]), folders); if (!t.title) throw new Error("No title could be read"); await updateDoc(keyRef.current, { ...d, title: t.title }); });
  const move = id => updateDoc(keyRef.current, { ...d, folder: id });
  const share = work("pdf", async () => shareFiles([ready.current ? new File([ready.current], safeName(d.title) + ".pdf", { type: "application/pdf" }) : await pdfFile(d.title, urls)], d.title));
  const sharePics = work("pics", async () => { const f = []; for (let i = 0; i < urls.length; i++) f.push(new File([await (await fetch(urls[i])).blob()], safeName(d.title) + (urls.length > 1 ? `_${i + 1}` : "") + ".jpg", { type: "image/jpeg" })); await shareFiles(f, d.title); });
  const showText = work("text", async () => {
    if (d.text) return setText(d.text); const out = []; for (const u of urls) out.push(await readText(u));
    const t = out.join("\n\n").trim(); if (!t) throw new Error("No text found"); setText(t); await updateDoc(keyRef.current, { ...d, text: t.slice(0, 200000) });
  });
  async function removePage(i) {
    if (d.pages.length === 1) return;
    if (!confirm("Delete this page?")) return;
    const p = d.pages[i]; await deletePages([p]);
    setUrls(u => u.filter((_, j) => j !== i));
    updateDoc(keyRef.current, { ...d, text: "", pages: d.pages.filter((_, j) => j !== i) });
  }
  return (
    <div style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 40, overflowY: "auto", paddingBottom: 110 }}>
      <div style={{ position: "sticky", top: 0, background: "rgba(10,12,14,0.92)", backdropFilter: "blur(12px)", padding: `${SAFE_T} 16px 12px`, display: "flex", alignItems: "center", gap: 10, zIndex: 2, borderBottom: `0.5px solid ${C.border}` }}>
        <button onClick={onBack} aria-label="Back" style={{ ...btn(), padding: 11, color: C.t2 }}><Icon name="back" /></button>
        <div onClick={rename} style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: C.t1, fontWeight: 700, fontSize: 16, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.title}</div>
          <div style={{ color: C.t3, fontSize: 12 }}>{fmtDate(d.createdAt)} · {d.pages.length} page{d.pages.length > 1 ? "s" : ""}{folder ? ` · ${folder.name}` : ""}</div>
        </div>
        <button onClick={rename} aria-label="Rename" style={{ ...btn(), padding: 11, color: C.t2 }}><Icon name="edit" /></button>
      </div>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", padding: "12px 16px 4px" }}>
        {folders.map(f => <button key={f.id} onClick={() => move(f.id)} style={{ flexShrink: 0, background: d.folder === f.id ? f.color : C.card2, color: d.folder === f.id ? "#000" : C.t3, border: "none", borderRadius: 20, padding: "7px 12px", fontWeight: 700, fontSize: 12 }}>{f.name}</button>)}
      </div>
      {err && <div style={{ color: C.red, padding: 16, fontSize: 13 }}>{err}</div>}
      <div style={{ padding: "8px 16px", display: "flex", flexDirection: "column", gap: 14, alignItems: "center" }}>
        {d.pages.map((p, i) => (
          <div key={p.pid} style={{ position: "relative", width: "100%", textAlign: "center" }}>
            {urls[i] ? <img src={urls[i]} alt="" style={{ maxWidth: "100%", borderRadius: 6, boxShadow: "0 8px 30px rgba(0,0,0,.45)" }} />
              : <div style={{ height: 300, borderRadius: 8, background: C.card, display: "flex", alignItems: "center", justifyContent: "center", color: C.t4, fontSize: 13 }}>Opening</div>}
            <div style={{ position: "absolute", top: 8, left: 8, background: "rgba(0,0,0,.6)", color: "#fff", fontSize: 11, borderRadius: 8, padding: "3px 8px" }}>{i + 1}</div>
            {d.pages.length > 1 && <button onClick={() => removePage(i)} style={{ position: "absolute", top: 8, right: 8, background: "rgba(0,0,0,.65)", color: "#fff", border: "none", borderRadius: 20, width: 40, height: 40, display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }} aria-label="Delete this page"><Icon name="trash" size={19} /></button>}
          </div>
        ))}
      </div>
      <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, padding: `10px 12px ${SAFE_B}`, background: "rgba(10,12,14,0.97)", borderTop: `0.5px solid ${C.border}` }}>
        <div style={{ display: "flex", marginBottom: 8 }}>
          {[["plus", "Add page", () => onAddPages(d)], ["text", "Text", showText, "text"], ["name", "Auto name", smartName, "name"], ["image", "Images", sharePics, "pics"], ["trash", "Delete", () => setConfirmDel(true)]].map(([ic, l, fn, id]) =>
            <button key={l} onClick={fn} disabled={!!busy || (id && urls.length < d.pages.length)} style={{ flex: 1, background: "none", border: "none", color: l === "Delete" ? C.red : C.t2, opacity: busy && busy !== id ? 0.4 : 1, display: "grid", justifyItems: "center", gap: 5, fontSize: 12, fontWeight: 600, padding: "8px 0" }}><Icon name={ic} size={22} />{busy === id && id ? "Working" : l}</button>)}
        </div>
        {confirmDel
          ? <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}><button onClick={() => setConfirmDel(false)} style={{ ...btn(), padding: 16 }}>Keep</button><button onClick={async () => { await deleteDocument(d); onBack(); }} style={{ ...btn(C.red, "#fff"), padding: 16 }}>Delete for good</button></div>
          : <button disabled={!!busy || urls.length < d.pages.length} onClick={share} style={{ ...btn(C.teal, C.ink), width: "100%", padding: 16, fontSize: 16 }}><Icon name="share" />{busy === "pdf" ? "Preparing" : "Share PDF"}</button>}
      </div>
      {text !== null && <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", zIndex: 60, display: "flex", alignItems: "flex-end" }} onClick={() => setText(null)}>
        <div onClick={e => e.stopPropagation()} style={{ background: C.card, width: "100%", borderRadius: "22px 22px 0 0", padding: `18px 16px ${SAFE_B}`, maxHeight: "82vh", display: "flex", flexDirection: "column" }}>
          <div style={{ whiteSpace: "pre-wrap", overflowY: "auto", color: C.t1, fontSize: 15, lineHeight: 1.55, userSelect: "text", WebkitUserSelect: "text", wordBreak: "break-word" }}>{text}</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1.6fr", gap: 8, marginTop: 14 }}><button onClick={() => setText(null)} style={{ ...btn(), padding: 15 }}>Close</button><button onClick={async () => { try { await navigator.clipboard.writeText(text); say("Text copied"); setText(null); } catch { say("Hold the text to copy it"); } }} style={{ ...btn(C.teal, C.ink), padding: 15 }}><Icon name="copy" size={18} />Copy</button></div>
        </div>
      </div>}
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
      <div onClick={e => e.stopPropagation()} style={{ background: C.card, width: "100%", borderRadius: "22px 22px 0 0", padding: `18px 16px ${SAFE_B}`, maxHeight: "80vh", overflowY: "auto" }}>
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
        <button onClick={add} style={{ ...btn(C.card2, C.teal), width: "100%", marginTop: 12 }}><Icon name="plus" size={17} />New folder</button>
        <BackupCode keyRef={keyRef} />
        <button onClick={() => window.__bpiPrevious?.(true)} style={{ ...btn("transparent", C.t3), width: "100%", marginTop: 14 }}>Use the previous scanner</button>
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
  const [note, setNote] = useState("");
  const say = t => { setNote(t); setTimeout(() => setNote(n => n === t ? "" : n), 3500); };
  const [draft, setDraft] = useState(null); // pages left over from a scan that was never saved
  const openCamera = appendTo => setCapture({ files: [], appendTo });
  const docsRef = useRef([]); docsRef.current = docs;
  async function autoName(saved, b64, mayMove) {
    try {
      const t = await describe(b64, folders), cur = docsRef.current.find(d => d.id === saved.id) || saved, up = { ...cur };
      if (t.title && cur.title === saved.title) up.title = t.title; // not renamed by hand meanwhile
      if (t.folder && mayMove && cur.folder === saved.folder) up.folder = t.folder;
      if (up.title === cur.title && up.folder === cur.folder) return;
      await updateDoc(keyRef.current, up); setToast(x => x && x.id === saved.id ? { ...x, title: up.title, folder: up.folder } : x);
    } catch (e) { console.warn("auto-name:", e.message); }
  }
  useEffect(() => { if (phase !== "app") return; draftLoad().then(l => l.length && setDraft(l)); const t = setTimeout(() => pdfLib().catch(() => {}), 2500); return () => clearTimeout(t); }, [phase]);
  const imp = useRef(null);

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
  const shown = docs.filter(d => (sel === "all" || d.folder === sel) && (!q || ((d.title || "") + " " + (d.text || "")).toLowerCase().includes(q)));
  const viewDoc = viewing && docs.find(d => d.id === viewing.id);
  const folderOf = id => folders.find(f => f.id === id);

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", paddingBottom: 120 }}>
      <input ref={imp} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) setCapture({ files: f }); }} />

      <div style={{ position: "sticky", top: 0, zIndex: 5, background: "rgba(10,12,14,0.92)", backdropFilter: "blur(14px)", padding: `${SAFE_T} 16px 10px` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Logo size={30} />
          <div style={{ flex: 1, fontSize: 21, fontWeight: 800, color: C.t1, letterSpacing: "-0.03em" }}>BPI <span style={{ color: C.teal }}>Scan</span></div>
          <button onClick={() => setManage(true)} aria-label="Settings" style={{ ...btn(), padding: 11, color: C.t2 }}><Icon name="settings" /></button>
        </div>
        <input placeholder="Search documents" value={search} onChange={e => setSearch(e.target.value)} style={{ width: "100%", boxSizing: "border-box", marginTop: 12, background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: "11px 14px", color: C.t1, fontSize: 15, outline: "none" }} />
        <div style={{ display: "flex", gap: 6, overflowX: "auto", marginTop: 10, paddingBottom: 2 }}>
          {[{ id: "all", name: "All", color: C.t1 }, ...folders].map(f => {
            const on = sel === f.id, n = f.id === "all" ? docs.length : docs.filter(d => d.folder === f.id).length;
            return <button key={f.id} onClick={() => setSel(f.id)} style={{ flexShrink: 0, background: on ? f.color : C.card, color: on ? "#000" : C.t2, border: on ? "none" : `0.5px solid ${C.border}`, borderRadius: 20, padding: "8px 13px", fontWeight: 700, fontSize: 13 }}>{f.name} <span style={{ opacity: 0.6, fontWeight: 600 }}>{n}</span></button>;
          })}
          <button onClick={() => setManage(true)} style={{ flexShrink: 0, background: "transparent", color: C.teal, border: `0.5px dashed ${C.teal}`, borderRadius: 20, padding: "8px 13px", fontWeight: 700, fontSize: 13, display: "flex", alignItems: "center", gap: 5 }}><Icon name="plus" size={14} width={2.4} />Folder</button>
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
      {draft && !capture && <div style={{ margin: "8px 16px 0", background: C.card, border: `1px solid ${C.teal}`, borderRadius: 14, padding: "12px 14px", display: "flex", alignItems: "center", gap: 10 }}>
        <img src={draft.view ||= URL.createObjectURL(draft[0].raw)} alt="" style={{ width: 38, height: 48, objectFit: "cover", borderRadius: 6 }} />
        <div style={{ flex: 1, color: C.t1, fontWeight: 700, fontSize: 14 }}>Unsaved scan, {draft.length} page{draft.length > 1 ? "s" : ""}</div>
        <button onClick={async () => { if (confirm("Discard this scan?")) { await draftClear(); setDraft(null); } }} style={{ ...btn(), padding: "11px 12px", fontSize: 13 }}>Discard</button>
        <button onClick={() => { const a = docs.find(d => d.id === draft[0].appendTo); setCapture({ restored: draft, appendTo: a }); setDraft(null); }} style={{ ...btn(C.teal, C.ink), padding: "11px 12px", fontSize: 13 }}>Continue</button>
      </div>}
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

      <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, padding: `14px 20px ${SAFE_B}`, background: "linear-gradient(transparent, rgba(10,12,14,0.96) 35%)", display: "flex", gap: 10, justifyContent: "center", zIndex: 6 }}>
        <button onClick={() => imp.current?.click()} style={{ ...btn(C.card2, C.t1), padding: "17px 20px", borderRadius: 18, border: `0.5px solid ${C.border}` }}><Icon name="image" />Import</button>
        <button onClick={() => openCamera()} style={{ ...btn(C.teal, "#00201C"), flex: 1, maxWidth: 260, padding: "17px 20px", borderRadius: 18, fontSize: 16, boxShadow: "0 8px 30px rgba(45,212,191,0.35)" }}><Icon name="camera" size={22} />Scan</button>
      </div>

      {viewDoc && !capture && <Viewer docInfo={viewDoc} folders={folders} keyRef={keyRef} preloaded={viewing.preloaded} say={say} onBack={() => setViewing(null)} onAddPages={d => openCamera(d)} />}
      {capture && <Session keyRef={keyRef} files={capture.files} restored={capture.restored} appendTo={capture.appendTo} folder={sel !== "all" ? sel : (folders[0]?.id || "personal")} onClose={() => setCapture(null)}
        onSaved={(saved, urls, b64) => {
          const add = !!capture.appendTo; setCapture(null);
          if (add) { if (saved.text) updateDoc(keyRef.current, { ...saved, text: "" }); setViewing({ id: saved.id }); return; }
          setToast({ title: saved.title, urls, id: saved.id, folder: saved.folder }); setTimeout(() => setToast(t => t && t.id === saved.id ? null : t), 9000);
          if (b64) autoName(saved, b64, sel === "all");
        }} />}
      {toast && !capture && !viewDoc && (
        <div style={{ position: "fixed", left: 16, right: 16, bottom: 112, zIndex: 30, background: C.card2, border: `0.5px solid ${C.border}`, borderRadius: 16, padding: "12px 14px", display: "flex", alignItems: "center", gap: 8, boxShadow: "0 10px 40px rgba(0,0,0,.5)" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ color: C.teal, fontWeight: 800, fontSize: 13 }}>Saved{folderOf(toast.folder) ? ` in ${folderOf(toast.folder).name}` : ""}</div>
            <div style={{ color: C.t2, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{toast.title}</div>
          </div>
          <button onClick={() => pdfFile(toast.title, toast.urls).then(f => shareFiles([f], toast.title)).catch(e => say(e.message))} style={{ ...btn(C.teal, C.ink), padding: "11px 13px", fontSize: 13 }}>Share</button>
          <button onClick={() => { setViewing({ id: toast.id, preloaded: toast.urls }); setToast(null); }} style={{ ...btn(), padding: "11px 13px", fontSize: 13 }}>Open</button>
        </div>
      )}
      {note && <div role="status" style={{ position: "fixed", top: `calc(${SAFE_T} + 60px)`, left: 0, right: 0, zIndex: 90, display: "flex", justifyContent: "center", pointerEvents: "none" }}><div style={{ background: C.card2, color: C.t1, fontSize: 14, borderRadius: 14, padding: "11px 16px", maxWidth: "80%", boxShadow: "0 6px 24px rgba(0,0,0,.5)" }}>{note}</div></div>}
      {manage && <FolderManager folders={folders} docs={docs} keyRef={keyRef} onClose={() => setManage(false)} />}
    </div>
  );
}
