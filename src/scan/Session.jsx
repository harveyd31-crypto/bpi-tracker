import { useEffect, useRef, useState } from "react";
import { queue, makePage, previews, pixels, toBlob, free, cardSheet, fitBudget, forReading } from "./scanner.js";
import { draftPut, draftDelete, draftClear } from "./draft.js";
import { saveDoc } from "./store.js";
import Camera from "./Camera.jsx";
import Crop from "./Crop.jsx";
import Icon from "./icons.jsx";
import { C, btn, round, SAFE_T, SAFE_B } from "./ui.js";

const BUDGET = 2 * 1024 * 1024 * 0.97; // max ~2 MB per document
const LABEL = { auto: "Auto", photo: "Colour", gray: "Grey", bw: "B&W", original: "Original" };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const defaultTitle = () => "Scan " + new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");

// One scanning session: camera → review → saved PDF. Pages are cleaned up in the background while you keep shooting.
export default function Session({ files, restored, appendTo, folder, keyRef, onClose, onSaved }) {
  const [pages, setPagesS] = useState([]), [sel, setSel] = useState(0), [crop, setCrop] = useState(null), [prev, setPrev] = useState({}), [saving, setSaving] = useState(false), [note, setNote] = useState("");
  const [view, setView] = useState(files?.length || restored?.length ? "review" : "camera"), [mode, setModeS] = useState(() => restored?.[0]?.mode || (files?.length || appendTo ? "multi" : localStorage.getItem("bpiscan-mode3") || "single"));
  const [noCam, setNoCam] = useState(!navigator.mediaDevices?.getUserMedia);
  const setMode = m => { setModeS(m); if (m !== "card") localStorage.setItem("bpiscan-mode3", m); };
  const ref = useRef([]), stream = useRef(null), retake = useRef(null), alive = useRef(true), imp = useRef(null), cam = useRef(null), started = useRef(false);
  const setPages = fn => { ref.current = fn(ref.current); if (alive.current) setPagesS(ref.current); };
  const patch = (id, p) => setPages(l => l.map(x => x.id === id ? { ...x, ...p } : x));
  const get = id => ref.current.find(p => p.id === id);
  const store = id => { const i = ref.current.findIndex(p => p.id === id); if (i >= 0) draftPut(ref.current[i], i, { mode, appendTo: appendTo?.id || null }); };
  const say = t => { setNote(t); setTimeout(() => setNote(n => n === t ? "" : n), 3500); };
  const filterNow = () => mode === "card" ? "photo" : localStorage.getItem("bpiscan-filter3") || "auto";

  useEffect(() => {
    alive.current = true;
    if (!started.current) { started.current = true; if (restored?.length) restored.forEach(p => add({ ...p })); else if (files?.length) addFiles(files); }
    const st = stream; return () => { alive.current = false; st.current?.getTracks().forEach(t => t.stop()); st.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // (Re)build a page in the background; the newest request wins
  function build(id, first) {
    const ver = (get(id)?.ver || 0) + 1; patch(id, { ver, work: true, err: null });
    return queue(async () => {
      const p = get(id); if (!p || p.ver !== ver) return;
      try {
        const r = await makePage(p, first?.()); const now = get(id); if (!now || now.ver !== ver) { URL.revokeObjectURL(r.url); if (now && !now.corners) patch(id, { corners: r.corners }); return; }
        if (now.url) setTimeout(() => URL.revokeObjectURL(now.url), 1500);
        patch(id, { ...r, work: false }); store(id);
      } catch (e) { patch(id, { work: false, err: e.message }); }
    });
  }
  function add(p, first) {
    const page = { id: newId(), rot: 0, kind: filterNow(), corners: null, ...p }, re = retake.current; retake.current = null;
    const at = re ? ref.current.findIndex(x => x.id === re) : -1;
    if (at >= 0) { draftDelete(re); setPages(l => l.map(x => x.id === re ? page : x)); setSel(at); } else { setPages(l => [...l, page]); setSel(ref.current.length - 1); }
    build(page.id, first); return page.id;
  }
  async function shot(canvas, hint) {
    const again = !!retake.current, busyNow = ref.current.filter(p => p.work).length > 1; let img = busyNow ? null : pixels(canvas); const k = 90 / Math.max(canvas.width, canvas.height), t = document.createElement("canvas"); t.width = canvas.width * k; t.height = canvas.height * k; t.getContext("2d").drawImage(canvas, 0, 0, t.width, t.height);
    const quick = t.toDataURL("image/jpeg", 0.6), raw = await toBlob(canvas, 0.92); free(canvas); free(t);
    const id = add({ raw, hint, quick }, () => { const i = busyNow ? null : img; img = null; return i; }); store(id);
    if (again || mode === "single" || (mode === "card" && ref.current.length === 2)) setView("review");
  }
  async function addFiles(list) {
    setView("review");
    for (const f of list) {
      const id = add({ raw: f }); store(id); await queue(() => {}); // one photo in memory at a time
      const p = get(id); if (p?.err && !p.url) { draftDelete(id); setPages(l => l.filter(x => x.id !== id)); say(`${f.name || "One picture"} can't be opened`); }
    }
    if (!ref.current.length) setTimeout(() => alive.current && !ref.current.length && onClose(), 1800);
  }

  const i = Math.min(sel, pages.length - 1), cur = pages[i], working = pages.filter(p => p.work).length, stamp = cur && !cur.work ? cur.id + JSON.stringify(cur.corners) + cur.rot : null;
  useEffect(() => { // small samples of each filter for the page on screen
    if (!stamp || view !== "review" || prev[cur.id]?.stamp === stamp) return; let on = true;
    const t = setTimeout(() => queue(async () => { const p = get(cur.id); if (!on || !p || p.work) return; try { const list = await previews(p); if (list) setPrev(v => ({ ...v, [p.id]: { stamp, list } })); } catch { /* labels are enough */ } }), 60);
    return () => { on = false; clearTimeout(t); };
  }, [stamp, view]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (id, p) => { patch(id, p); build(id); };
  function pick(kind) { if (mode !== "card") localStorage.setItem("bpiscan-filter3", kind); if (kind !== cur.kind) change(cur.id, { kind }); }
  const all = () => { ref.current.forEach(p => p.kind !== cur.kind && change(p.id, { kind: cur.kind })); say(`${LABEL[cur.kind]} on every page`); };
  const reorder = d => { const j = i + d; if (j < 0 || j >= pages.length) return; setPages(l => { const o = [...l]; [o[i], o[j]] = [o[j], o[i]]; return o; }); setSel(j); ref.current.forEach(p => store(p.id)); };
  function remove() { const p = cur; if (p.url) URL.revokeObjectURL(p.url); draftDelete(p.id); setPages(l => l.filter(x => x.id !== p.id)); setSel(Math.max(0, i - 1)); if (!ref.current.length) { if (noCam) onClose(); else setView("camera"); } }
  async function close() { if (ref.current.length > 1 && !confirm(`Discard these ${ref.current.length} pages?`)) return; await draftClear(); onClose(); }
  const more = () => noCam ? cam.current?.click() : setView("camera");

  async function save() {
    setSaving(true);
    try {
      await queue(() => {}); // let the last pages finish
      const list = ref.current; if (list.some(p => p.err || !p.blob)) throw new Error("a page could not be processed. Retake or delete it");
      let blobs = list.map(p => p.blob), thumb = list[0].thumb;
      const read = await forReading(blobs[0]);
      if (mode === "card" && !appendTo && blobs.length <= 2) { const s = await cardSheet(blobs); blobs = [s.blob]; thumb = s.thumb; }
      const had = appendTo?.pages?.length || 0; blobs = await fitBudget(blobs, BUDGET * blobs.length / (blobs.length + had));
      const info = appendTo ? { ...appendTo } : { id: newId(), title: defaultTitle(), folder, createdAt: Date.now(), thumb, pages: [] };
      const saved = await saveDoc(keyRef.current, info, blobs); await draftClear();
      onSaved(saved, blobs.map(b => URL.createObjectURL(b)), appendTo ? null : read); list.forEach(p => p.url && URL.revokeObjectURL(p.url));
    } catch (e) { say("Not saved: " + e.message); setSaving(false); }
  }

  const inputs = <>
    <input ref={imp} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) addFiles(f); }} />
    <input ref={cam} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) addFiles(f); }} />
  </>;
  if (view === "camera") return <>{inputs}
    {noCam
      ? <div style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 55, display: "flex", flexDirection: "column", justifyContent: "flex-end", padding: `0 16px ${SAFE_B}`, gap: 10 }}>
          <div style={{ color: C.t2, fontSize: 15, lineHeight: 1.5, textAlign: "center", marginBottom: 14 }}>The live camera isn't available. Allow the camera for this app in your phone's settings, or use the phone's own camera.</div>
          <button style={{ ...btn(C.teal, C.ink), padding: 17, fontSize: 16 }} onClick={() => cam.current?.click()}><Icon name="camera" />Phone camera</button>
          <button style={{ ...btn(), padding: 16 }} onClick={() => imp.current?.click()}><Icon name="image" />Photos</button>
          <button style={{ ...btn("transparent", C.t3) }} onClick={() => pages.length ? setView("review") : close()}>Cancel</button>
        </div>
      : <Camera streamRef={stream} mode={mode} setMode={setMode} lockMode={pages.length > 0 || !!appendTo} count={pages.length} thumb={pages.at(-1)?.thumb || pages.at(-1)?.quick}
          onShot={shot} onDone={() => { retake.current = null; setView("review"); }} onCancel={() => { retake.current = null; if (pages.length) setView("review"); else close(); }} onFallback={() => setNoCam(true)} onImport={() => imp.current?.click()} />}
  </>;

  const tool = (icon, label, fn, off, col = C.t2) => <button key={label} disabled={off} onClick={fn} style={{ flex: 1, background: "none", border: "none", color: col, opacity: off ? 0.3 : 1, display: "grid", justifyItems: "center", gap: 5, fontSize: 12, fontWeight: 600, padding: "8px 0" }}><Icon name={icon} size={22} />{label}</button>;
  return (
    <div style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 50, display: "flex", flexDirection: "column", userSelect: "none", WebkitUserSelect: "none" }}>{inputs}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: `${SAFE_T} 16px 8px` }}>
        <button onClick={close} disabled={saving} aria-label="Close" style={round}><Icon name="close" /></button>
        <div style={{ color: C.t1, fontWeight: 700, fontSize: 16 }}>{pages.length > 1 ? `Page ${i + 1} of ${pages.length}` : "Your scan"}</div>
        {pages.length > 1 ? <button onClick={remove} disabled={saving} aria-label="Delete page" style={{ ...round, color: C.red }}><Icon name="trash" /></button> : <div style={{ width: 44 }} />}
      </div>
      <div style={{ flex: 1, minHeight: 0, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", padding: "4px 16px" }}>
        {cur?.url || cur?.quick ? <img src={cur.url || cur.quick} alt="Scanned page" style={{ maxWidth: "100%", maxHeight: "100%", minHeight: cur.url ? 0 : "70%", borderRadius: 6, boxShadow: "0 8px 30px rgba(0,0,0,.5)", filter: cur.url ? "none" : "blur(3px)", opacity: cur.work && cur.url ? 0.6 : 1 }} /> : null}
        {cur?.work && <div className="spin" style={{ position: "absolute", width: 34, height: 34, borderRadius: "50%", border: "3px solid rgba(45,212,191,.25)", borderTopColor: C.teal }} />}
        {cur?.err && <div style={{ position: "absolute", color: C.red, fontSize: 14, background: C.card, padding: "10px 14px", borderRadius: 12 }}>{cur.err}</div>}
        {cur && !cur.work && cur.found === false && <button onClick={() => setCrop(cur)} style={{ ...btn(C.gold, "#000"), position: "absolute", bottom: 14, padding: "10px 15px", fontSize: 13.5 }}><Icon name="crop" size={17} />Borders not found. Adjust</button>}
        {note && <div role="status" style={{ position: "absolute", top: 10, background: C.card2, color: C.t1, fontSize: 13.5, borderRadius: 14, padding: "10px 15px", boxShadow: "0 6px 24px rgba(0,0,0,.5)" }}>{note}</div>}
      </div>
      {pages.length > 1 && <div style={{ display: "flex", gap: 8, padding: "10px 16px 2px", alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex", gap: 8, overflowX: "auto" }}>
        {pages.map((p, k) => <button key={p.id} onClick={() => setSel(k)} aria-label={`Page ${k + 1}`} style={{ flexShrink: 0, padding: 0, border: `2px solid ${k === i ? C.teal : "transparent"}`, borderRadius: 8, background: C.card2, width: 42, height: 54, overflow: "hidden" }}><img src={p.thumb || p.quick} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "top", display: "block" }} /></button>)}
        </div>
        <button onClick={() => reorder(-1)} disabled={!i} aria-label="Move earlier" style={{ ...round, flexShrink: 0, opacity: i ? 1 : 0.3 }}><Icon name="left" /></button>
        <button onClick={() => reorder(1)} disabled={i === pages.length - 1} aria-label="Move later" style={{ ...round, flexShrink: 0, opacity: i < pages.length - 1 ? 1 : 0.3 }}><Icon name="right" /></button>
      </div>}
      <div style={{ display: "flex", gap: 8, overflowX: "auto", padding: "10px 16px 4px" }}>
        {Object.keys(LABEL).map(k => <button key={k} onClick={() => cur && pick(k)} disabled={!cur || saving} style={{ flex: "1 0 58px", maxWidth: 86, background: "none", border: "none", padding: 0, color: cur?.kind === k ? C.teal : C.t3, fontSize: 12, fontWeight: 700 }}>
          <div style={{ height: 62, borderRadius: 9, overflow: "hidden", border: `2px solid ${cur?.kind === k ? C.teal : C.card2}`, background: C.card2, marginBottom: 4 }}>{prev[cur?.id] && <img src={prev[cur.id].list[k]} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "top", display: "block" }} />}</div>{LABEL[k]}</button>)}
      </div>
      <div style={{ display: "flex", padding: "2px 10px" }}>
        {tool("crop", "Borders", () => setCrop(cur), !cur?.raw || cur.work || saving)}
        {tool("rotate", "Rotate", () => change(cur.id, { rot: (cur.rot + 1) % 4 }), !cur || saving)}
        {!noCam && tool("redo", "Retake", () => { retake.current = cur.id; setView("camera"); }, !cur || saving)}
        {pages.length > 1 && tool("check", "Apply to all", all, !cur || saving)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.8fr", gap: 10, padding: `8px 16px ${SAFE_B}` }}>
        <button disabled={saving} onClick={more} style={{ ...btn(), padding: 17 }}><Icon name="plus" size={18} />Page</button>
        <button disabled={saving || !pages.length} onClick={save} style={{ ...btn(C.teal, C.ink), padding: 17, fontSize: 17 }}>{saving ? (working ? "Finishing pages" : "Saving") : <><Icon name="check" size={20} width={2.5} />Save{pages.length > 1 && mode !== "card" ? ` ${pages.length} pages` : ""}</>}</button>
      </div>
      {crop && <Crop page={crop} onCancel={() => setCrop(null)} onDone={corners => { const id = crop.id; setCrop(null); change(id, { corners, found: true }); }} />}
    </div>
  );
}
