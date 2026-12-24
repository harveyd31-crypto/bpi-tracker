import { useState, useEffect, useRef, useMemo } from "react";
import { C, Card, Spinner, uploadPhoto, API_KEY, OCR_MODEL, _fs } from "./App.jsx";

// ─── Storage ──────────────────────────────────────────────────────────────────
// One Firestore document per lab sample: bpi/price-<id>  { _priceTs, rec }
// rec = { id, date:"YYYY-MM-DD", supplier, location, tonnes, ref, sg, price, status, photo, createdAt, updatedAt }
const priceRef = id => _fs.doc(_fs._db, "bpi", "price-" + id);
const putRec = r => _fs.setDoc(priceRef(r.id), { _priceTs: Date.parse(r.date) + (r.order || 0), rec: r });
const patchRec = (id, o) => _fs.setDoc(priceRef(id), { rec: { ...o, updatedAt: new Date().toISOString() } }, { merge: true });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const STATUSES = [
  { id: "pending", label: "Pending approval", short: "Pending", color: "#FF9F0A" },
  { id: "outside", label: "Sold outside", short: "Outside", color: "#FF453A" },
  { id: "bpi", label: "Sold BPI", short: "BPI", color: "#30D158" },
];
const stOf = id => STATUSES.find(s => s.id === id) || STATUSES[0];

// S.G. colour bands
const sgColor = sg => sg >= 4.2 ? C.green : sg >= 4.1 ? "#64D2FF" : sg >= 3.9 ? C.accent : C.red;
const sgBand = sg => sg >= 4.2 ? "4.20+" : sg >= 4.1 ? "4.10–4.19" : sg >= 3.9 ? "3.90–4.09" : "< 3.90";

const fmtDate = d => { const [y, m, day] = String(d).split("-"); return day ? `${day}/${m}/${y}` : d; };
const toISO = s => {
  const m = String(s || "").match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
  if (!m) return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : new Date().toISOString().slice(0, 10);
  const y = m[3].length === 2 ? "20" + m[3] : m[3];
  return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
};
const num = v => { const n = parseFloat(String(v ?? "").replace(",", ".").replace(/[^\d.\-]/g, "")); return isFinite(n) ? n : null; };
const fmtN = (n, d = 0) => n == null ? "—" : n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

// ─── Lab results already received (loaded once into the shared database) ─────
const SEED = [
  ["2026-12-14", [["ADDI HASSOU 3", "TAOUS", 400, "A14", 3.99], ["ADDI HASSOU 5", "TAOUS", 60, "A15", 3.97], ["ADDI HASSOU 6", "TAOUS", 60, "A16", 3.84]]],
  ["2026-12-15", [["ADDI HASSOU 1", "TAOUS", 100, "A1", 3.92], ["ALI OUHAMOU 1", "AKOURBIB", 100, "A2", 3.96], ["RACHID", "IZILF", 200, "A3", 3.42],
    ["YOUSSEF", "CHIBRASE", 150, "A4", 4.11], ["ADDI HASSOU 7", "TAOUS", 300, "A5", 3.86], ["ADDI HASSOU 4", "TAOUS", 50, "A6", 4.12],
    ["IDRI YOUSSEF 2", "CHIBRASS", 60, "A7", 4.29], ["EL BOURKI 2", "TAOUS", 50, "A8", 3.86], ["ADDI HASSOU 2", "TAOUS", 100, "A9", 3.89],
    ["BARAHA 2", "CHIBRASS", 150, "A11", 3.91], ["BARAHA", "CHIBRASE", 200, "A12", 4.24], ["EL BOURK 1", "TAOUS", 50, "A13", 3.77],
    ["BOUYAKBAN 2", "OUM LAMDAGE", 50, "A14", 3.92]]],
  ["2026-12-17", [["AKOURBIB", "DJEEG", 60, "A2", 4.00], ["AKOURBIB", "DJEEG", 80, "A3", 4.08], ["BOUYAKBAN 3", "CHIBRASE", 150, "A11", 3.92]]],
  ["2026-12-19", [["OUTALHOUT 3", "TAOUS", 100, "A1", 3.73], ["LAMROURI 2", "TAOUS", 50, "A2", 3.75], ["ADDI HASSOU", "TAOUS", 100, "A3", 4.23],
    ["OUTALHOUT 2", "TAOUS", 200, "A4", 3.57], ["TAJAANITE CHIBRASE", "", 100, "A5", 3.89], ["LAMROURI 2", "TAOUS", 120, "A6", 3.66],
    ["OUTALHOUT 1", "TAOUS", 60, "A7", 3.99], ["BARAHA CHIB RAS", "", 100, "A8", 4.19]]],
];
async function seedOnce() {
  try {
    const flag = _fs.doc(_fs._db, "bpi", "price-seeded-v1");
    if ((await _fs.getDoc(flag)).exists()) return;
    const b = _fs.writeBatch(_fs._db);
    SEED.forEach(([date, rows]) => rows.forEach(([supplier, location, tonnes, ref, sg], i) => {
      const id = `seed-${date}-${ref}-${i}`;
      b.set(priceRef(id), { _priceTs: Date.parse(date) + i, rec: { id, date, order: i, supplier, location, tonnes, ref, sg, price: null, status: "pending", createdAt: new Date().toISOString() } });
    }));
    b.set(flag, { at: Date.now() });
    await b.commit();
  } catch (e) { console.warn("pricing seed:", e.message); }
}

// ─── Lab sheet reading (Claude) ───────────────────────────────────────────────
async function shrink(file, max = 2000, q = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement("canvas"); cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, "image/jpeg", q));
    return { blob, b64: cv.toDataURL("image/jpeg", q).split(",")[1] };
  } finally { URL.revokeObjectURL(url); }
}

const LAB_PROMPT = `This is a photo or screenshot of a barite lab results table (Morocco, BPI). Each row is one sample.
Columns, left to right, are usually: DATE (dd/mm/yyyy) | SUPPLIER name (may wrap on two lines, e.g. "ADDI HASSOU 3") | LOCATION / zone (e.g. TAOUS, CHIBRASE, AKOURBIB, IZILF; may be empty) | QUANTITY in tonnes | SAMPLE CODE (A1, A2…) | S.G. (specific gravity, a decimal around 3.4–4.4).
Rules:
- Join a supplier name that wraps onto two lines into one name ("OUTALHOUT" + "3" → "OUTALHOUT 3").
- If the date column is cut off at the left edge, rebuild the full date from the visible part and the other rows; if no date is visible at all return "".
- Keep names exactly as written, in capitals. Empty location → "".
- S.G. "4" means 4.00. Never invent rows; read every row that is visible.
Reply with JSON only, no comments:
{"rows":[{"date":"dd/mm/yyyy","supplier":"","location":"","tonnes":0,"ref":"A1","sg":0.00}]}`;

async function readLabSheet(b64) {
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify({ model: OCR_MODEL, max_tokens: 3000, messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } },
      { type: "text", text: LAB_PROMPT },
    ] }] }),
  });
  const data = await resp.json();
  if (data.error) throw new Error(data.error.message);
  const txt = data.content.map(c => c.text || "").join("").replace(/```json|```/g, "").trim();
  const j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
  return (j.rows || []).map(r => ({
    date: r.date ? toISO(r.date) : "", supplier: String(r.supplier || "").trim().toUpperCase(), location: String(r.location || "").trim().toUpperCase(),
    tonnes: num(r.tonnes), ref: String(r.ref || "").trim().toUpperCase(), sg: num(r.sg),
  })).filter(r => r.supplier || r.sg);
}


// ─── Excel export (shared through WhatsApp / email on phones) ────────────────
async function exportExcel(rows, label) {
  const XLSX = await import("xlsx");
  const sorted = [...rows].sort((a, b) => b.date.localeCompare(a.date) || (a.order ?? 0) - (b.order ?? 0));
  const head = ["Date", "Supplier", "Location", "Tonnes", "Sample code", "S.G.", "Price (MAD/t)", "Value (MAD)", "Status"];
  const data = sorted.map(r => [
    fmtDate(r.date), r.supplier || "", r.location || "", r.tonnes ?? "", r.ref || "", r.sg ?? "",
    r.price ?? "", r.price != null && r.tonnes != null ? r.price * r.tonnes : "", stOf(r.status).label,
  ]);
  const ws = XLSX.utils.aoa_to_sheet([head, ...data]);
  ws["!cols"] = [11, 24, 16, 9, 12, 7, 13, 14, 18].map(w => ({ wch: w }));
  ws["!autofilter"] = { ref: `A1:I${data.length + 1}` };
  for (let i = 2; i <= data.length + 1; i++) {
    if (ws["F" + i]) ws["F" + i].z = "0.00";
    ["D", "G", "H"].forEach(c => { if (ws[c + i] && ws[c + i].t === "n") ws[c + i].z = "#,##0"; });
  }
  // summary by status
  const t = rs => rs.reduce((a, r) => a + (r.tonnes || 0), 0);
  const avg = (rs, k) => { const w = rs.filter(r => r[k] != null && r.tonnes); const tt = t(w); return tt ? Math.round(w.reduce((a, r) => a + r[k] * r.tonnes, 0) / tt * 100) / 100 : ""; };
  const sum = [["Status", "Samples", "Tonnes", "Avg S.G. (by tonnes)", "Avg price MAD/t (by tonnes)", "Value MAD"]];
  [...STATUSES.map(s => [s.label, rows.filter(r => (r.status || "pending") === s.id)]), ["Total", rows]].forEach(([l, rs]) =>
    sum.push([l, rs.length, t(rs), avg(rs, "sg"), avg(rs, "price"), rs.reduce((a, r) => a + (r.price != null && r.tonnes ? r.price * r.tonnes : 0), 0)]));
  const ws2 = XLSX.utils.aoa_to_sheet(sum);
  ws2["!cols"] = [18, 9, 10, 20, 26, 14].map(w => ({ wch: w }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Samples");
  XLSX.utils.book_append_sheet(wb, ws2, "Summary");
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const name = `BPI barite pricing${label ? " - " + label : ""} ${new Date().toISOString().slice(0, 10)}.xlsx`;
  const blob = new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const file = new File([blob], name, { type: blob.type });
  const text = `BPI barite pricing: ${rows.length} samples, ${fmtN(t(rows))} t.`;
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name.replace(".xlsx", ""), text }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ─── Small UI bits ────────────────────────────────────────────────────────────
const inputS = { background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.10)", borderRadius: 10, padding: "9px 10px", color: "#ffffff", fontSize: 14, fontFamily: "inherit", width: "100%", outline: "none" };

function StatusToggle({ value, onChange }) {
  return (
    <div style={{ display: "flex", gap: 3, background: "rgba(255,255,255,0.04)", border: `0.5px solid ${C.border}`, borderRadius: 11, padding: 3 }}>
      {STATUSES.map(s => {
        const on = value === s.id;
        return (
          <button key={s.id} className="tapSm" onClick={() => onChange(s.id)} style={{
            flex: 1, border: "none", borderRadius: 8, padding: "8px 4px", fontSize: 12, fontWeight: on ? 700 : 500, fontFamily: "inherit",
            background: on ? s.color : "transparent", color: on ? "#000" : C.t3, transition: "all .18s", whiteSpace: "nowrap",
          }}>{s.label}</button>
        );
      })}
    </div>
  );
}

function PriceInput({ value, onSave }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => { setV(value ?? ""); }, [value]);
  const commit = () => { const n = num(v); if (n !== (value ?? null)) onSave(n); };
  return (
    <div style={{ position: "relative", width: 128, flexShrink: 0 }}>
      <input className="field-input" inputMode="decimal" value={v} placeholder="Price" onChange={e => setV(e.target.value)} onBlur={commit}
        onKeyDown={e => e.key === "Enter" && e.target.blur()}
        style={{ ...inputS, paddingRight: 46, fontSize: 16, fontWeight: 700, textAlign: "right", border: `0.5px solid ${value != null ? C.border : C.accent + "55"}` }} />
      <span style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", fontSize: 10, color: C.t4, fontWeight: 700, pointerEvents: "none" }}>MAD/t</span>
    </div>
  );
}

function SampleRow({ r, onPatch, onEdit }) {
  const col = sgColor(r.sg);
  return (
    <div style={{ padding: "12px 14px", borderTop: `0.5px solid ${C.border}`, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ width: 58, flexShrink: 0, textAlign: "center", background: `${col}14`, border: `0.5px solid ${col}40`, borderRadius: 12, padding: "6px 0" }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: col, letterSpacing: "-0.02em" }}>{r.sg != null ? r.sg.toFixed(2) : "—"}</div>
          <div style={{ fontSize: 8, fontWeight: 700, color: C.t4, letterSpacing: "0.1em" }}>S.G.</div>
        </div>
        <div style={{ flex: 1, minWidth: 0 }} onClick={onEdit}>
          <div style={{ fontSize: 15, fontWeight: 700, color: C.t1, letterSpacing: "-0.01em" }}>{r.supplier || "—"}</div>
          <div style={{ fontSize: 12, color: C.t3, marginTop: 2 }}>{[r.location, r.tonnes != null ? fmtN(r.tonnes) + " t" : null, r.ref].filter(Boolean).join(" · ")}</div>
        </div>
        <PriceInput value={r.price} onSave={price => onPatch({ price })} />
      </div>
      <StatusToggle value={r.status || "pending"} onChange={status => onPatch({ status })} />
    </div>
  );
}

function EditSheet({ r, onClose, onSave, onDelete }) {
  const [f, setF] = useState({ ...r });
  const [ask, setAsk] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const field = (k, label, props = {}) => (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: props.flex || 1, minWidth: 0 }}>
      <span style={{ fontSize: 10, fontWeight: 700, color: C.t4, letterSpacing: "0.07em", textTransform: "uppercase" }}>{label}</span>
      <input className="field-input" value={f[k] ?? ""} onChange={e => set(k, e.target.value)} style={inputS} {...props.input} />
    </label>
  );
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 500, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 640, background: C.bg3, borderRadius: "22px 22px 0 0", padding: "18px 16px calc(env(safe-area-inset-bottom) + 18px)", display: "flex", flexDirection: "column", gap: 12, animation: "fadeUp .25s ease" }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Edit sample</div>
        {field("supplier", "Supplier")}
        <div style={{ display: "flex", gap: 8 }}>{field("location", "Location")}{field("ref", "Sample code", { flex: 0.6 })}</div>
        <div style={{ display: "flex", gap: 8 }}>
          {field("date", "Date", { input: { type: "date" } })}
          {field("tonnes", "Tonnes", { flex: 0.7, input: { inputMode: "decimal" } })}
          {field("sg", "S.G.", { flex: 0.7, input: { inputMode: "decimal" } })}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
          <button className="tap" onClick={() => (ask ? onDelete() : setAsk(true))} style={{ flex: 1, padding: 13, borderRadius: 12, border: `0.5px solid ${ask ? C.red : C.border}`, background: "transparent", color: ask ? C.red : C.t3, fontWeight: 600, fontSize: 14 }}>{ask ? "Tap again to delete" : "Delete"}</button>
          <button className="tap" onClick={() => onSave({ ...f, supplier: String(f.supplier || "").toUpperCase(), location: String(f.location || "").toUpperCase(), ref: String(f.ref || "").toUpperCase(), tonnes: num(f.tonnes), sg: num(f.sg) })}
            style={{ flex: 2, padding: 13, borderRadius: 12, border: "none", background: C.accent, color: "#000", fontWeight: 700, fontSize: 14 }}>Save</button>
        </div>
      </div>
    </div>
  );
}

// ─── Review of a freshly read lab sheet ───────────────────────────────────────
function Review({ rows, setRows, date, setDate, preview, existing, onCancel, onConfirm, busy }) {
  const dup = r => existing.some(e => e.date === (r.date || date) && e.ref === r.ref && e.supplier === r.supplier);
  const upd = (i, k, v) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const keep = rows.filter(r => !r.skip);
  const cell = { ...inputS, padding: "7px 6px", fontSize: 13, borderRadius: 8 };
  return (
    <Card accent={C.accent} style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {preview && <img src={preview} alt="" style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 10, border: `0.5px solid ${C.border}` }} />}
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>{rows.length} samples read</div>
          <div style={{ fontSize: 12, color: C.t3 }}>{rows.filter(dup).length ? `${rows.filter(dup).length} already in the list (unticked). ` : ""}Check the names and S.G., then add them</div>
        </div>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: C.t4, letterSpacing: "0.07em" }}>LAB DATE</span>
        <input type="date" value={date} onChange={e => setDate(e.target.value)} className="field-input" style={{ ...inputS, width: "auto" }} />
      </label>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "grid", gridTemplateColumns: "22px 1fr 0.8fr 52px 46px 56px", gap: 5, fontSize: 9, fontWeight: 700, color: C.t4, letterSpacing: "0.06em", padding: "0 2px" }}>
          <span /><span>SUPPLIER</span><span>LOCATION</span><span>TONNES</span><span>CODE</span><span>S.G.</span>
        </div>
        {rows.map((r, i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: "22px 1fr 0.8fr 52px 46px 56px", gap: 5, alignItems: "center", opacity: r.skip ? 0.35 : 1 }}>
            <input type="checkbox" checked={!r.skip} onChange={e => upd(i, "skip", !e.target.checked)} style={{ width: 18, height: 18, accentColor: C.accent, WebkitAppearance: "checkbox" }} />
            <input value={r.supplier} onChange={e => upd(i, "supplier", e.target.value.toUpperCase())} style={cell} />
            <input value={r.location} onChange={e => upd(i, "location", e.target.value.toUpperCase())} style={cell} />
            <input value={r.tonnes ?? ""} inputMode="decimal" onChange={e => upd(i, "tonnes", e.target.value)} style={{ ...cell, textAlign: "right" }} />
            <input value={r.ref} onChange={e => upd(i, "ref", e.target.value.toUpperCase())} style={cell} />
            <input value={r.sg ?? ""} inputMode="decimal" onChange={e => upd(i, "sg", e.target.value)} style={{ ...cell, textAlign: "right", fontWeight: 700, color: sgColor(num(r.sg)) }} />
            {dup(r) && <div style={{ gridColumn: "2 / -1", fontSize: 11, color: C.accent, marginTop: -2 }}>{r.skip ? "Already in the list" : "Already in the list, untick to skip"}</div>}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="tap" onClick={onCancel} style={{ flex: 1, padding: 13, borderRadius: 12, border: `0.5px solid ${C.border}`, background: "transparent", color: C.t2, fontWeight: 600, fontSize: 14 }}>Cancel</button>
        <button className="tap" disabled={!keep.length || busy} onClick={onConfirm} style={{ flex: 2, padding: 13, borderRadius: 12, border: "none", background: C.accent, color: "#000", fontWeight: 700, fontSize: 14, opacity: keep.length ? 1 : 0.4 }}>
          {busy ? "Adding…" : `Add ${keep.length} sample${keep.length === 1 ? "" : "s"}`}
        </button>
      </div>
    </Card>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
export default function PricingModule({ notify }) {
  const [list, setList] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState(null);
  const [scan, setScan] = useState(null); // {state:'reading'|'review', rows, date, preview, file}
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const upRef = useRef(null), camRef = useRef(null);

  useEffect(() => {
    let unsub = () => {}, alive = true;
    seedOnce().finally(() => {
      if (!alive) return;
      const qy = _fs.query(_fs.collection(_fs._db, "bpi"), _fs.orderBy("_priceTs", "desc"));
      unsub = _fs.onSnapshot(qy, snap => { setList(snap.docs.map(d => d.data().rec).filter(r => r && r.id)); setLoaded(true); }, () => setLoaded(true));
    });
    return () => { alive = false; unsub(); };
  }, []);

  const patch = (id, o) => { setList(l => l.map(r => (r.id === id ? { ...r, ...o } : r))); patchRec(id, o).catch(() => notify && notify("Saved offline, will sync")); };

  async function onFile(file) {
    if (!file) return;
    const preview = URL.createObjectURL(file);
    setScan({ state: "reading", preview });
    try {
      const { blob, b64 } = await shrink(file);
      const rows = await readLabSheet(b64);
      if (!rows.length) throw new Error("No samples found on this picture");
      const date = rows.find(r => r.date)?.date || new Date().toISOString().slice(0, 10);
      setScan({ state: "review", rows: rows.map(r => ({ ...r, skip: list.some(e => e.date === (r.date || date) && e.ref === r.ref && e.supplier === r.supplier) })), date, preview, blob });
    } catch (e) {
      setScan(null); notify && notify("Could not read the lab sheet: " + e.message);
    }
  }

  async function confirm() {
    setBusy(true);
    const keep = scan.rows.filter(r => !r.skip);
    let photo = null;
    try { photo = await uploadPhoto(scan.blob, "lab-results"); } catch {}
    const now = new Date().toISOString();
    const recs = keep.map((r, i) => ({ id: uid(), date: r.date || scan.date, order: i, supplier: r.supplier, location: r.location, tonnes: num(r.tonnes), ref: r.ref, sg: num(r.sg), price: null, status: "pending", photo, createdAt: now }));
    setList(l => [...recs, ...l]);
    await Promise.all(recs.map(r => putRec(r).catch(() => {})));
    setBusy(false); setScan(null); setFilter("pending");
    notify && notify(`${recs.length} samples added`);
  }

  // filters + summary
  const shown = useMemo(() => {
    const s = q.trim().toUpperCase();
    return list.filter(r => (filter === "all" || (r.status || "pending") === filter) && (!s || `${r.supplier} ${r.location} ${r.ref}`.toUpperCase().includes(s)));
  }, [list, filter, q]);
  const groups = useMemo(() => {
    const m = new Map();
    shown.forEach(r => { if (!m.has(r.date)) m.set(r.date, []); m.get(r.date).push(r); });
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([d, rs]) => [d, rs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))]);
  }, [shown]);
  const stats = useMemo(() => {
    const by = id => list.filter(r => (r.status || "pending") === id);
    const t = rs => rs.reduce((a, r) => a + (r.tonnes || 0), 0);
    const wsg = rs => { const w = rs.filter(r => r.sg && r.tonnes); const tt = t(w); return tt ? w.reduce((a, r) => a + r.sg * r.tonnes, 0) / tt : null; };
    const wpr = rs => { const w = rs.filter(r => r.price && r.tonnes); const tt = t(w); return tt ? w.reduce((a, r) => a + r.price * r.tonnes, 0) / tt : null; };
    return STATUSES.map(s => { const rs = by(s.id); return { ...s, n: rs.length, t: t(rs), sg: wsg(rs), price: wpr(rs) }; });
  }, [list]);
  const unpriced = list.filter(r => r.price == null && (r.status || "pending") === "pending").length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, animation: "fadeUp .35s ease" }}>
      <input ref={upRef} type="file" accept="image/*" hidden onChange={e => { onFile(e.target.files[0]); e.target.value = ""; }} />
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={e => { onFile(e.target.files[0]); e.target.value = ""; }} />

      {/* upload */}
      {!scan && (
        <div style={{ display: "flex", gap: 8 }}>
          <button className="tap" onClick={() => upRef.current.click()} style={{ flex: 2, padding: "15px 12px", borderRadius: 16, border: "none", background: C.accent, color: "#000", fontWeight: 700, fontSize: 15, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
            <span style={{ fontSize: 17 }}>🧪</span> Upload lab results
          </button>
          <button className="tap" onClick={() => camRef.current.click()} style={{ flex: 1, padding: "15px 12px", borderRadius: 16, border: `0.5px solid ${C.border}`, background: "rgba(255,255,255,0.05)", color: C.t1, fontWeight: 600, fontSize: 14 }}>📷 Photo</button>
        </div>
      )}
      {scan?.state === "reading" && (
        <Card style={{ padding: 16, display: "flex", alignItems: "center", gap: 14 }}>
          <img src={scan.preview} alt="" style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 10 }} />
          <div style={{ flex: 1 }}><div style={{ fontSize: 15, fontWeight: 700 }}>Reading the lab sheet…</div><div style={{ fontSize: 12, color: C.t3 }}>Suppliers, tonnes and S.G.</div></div>
          <Spinner />
        </Card>
      )}
      {scan?.state === "review" && (
        <Review rows={scan.rows} setRows={fn => setScan(s => ({ ...s, rows: typeof fn === "function" ? fn(s.rows) : fn }))} date={scan.date} setDate={d => setScan(s => ({ ...s, date: d }))}
          preview={scan.preview} existing={list} busy={busy} onCancel={() => setScan(null)} onConfirm={confirm} />
      )}

      {/* summary */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
        {stats.map(s => (
          <button key={s.id} className="tapSm" onClick={() => setFilter(filter === s.id ? "all" : s.id)} style={{
            textAlign: "left", padding: "11px 11px 10px", borderRadius: 16, fontFamily: "inherit", color: C.t1,
            background: filter === s.id ? `${s.color}22` : "rgba(255,255,255,0.04)", border: `0.5px solid ${filter === s.id ? s.color + "88" : C.border}`,
          }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: s.color, letterSpacing: "0.05em", textTransform: "uppercase" }}>{s.short}</div>
            <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: "-0.03em", marginTop: 2 }}>{s.n}</div>
            <div style={{ fontSize: 11, color: C.t3, lineHeight: 1.45 }}>{fmtN(s.t)} t{s.sg ? ` · ${s.sg.toFixed(2)}` : ""}</div>
            <div style={{ fontSize: 11, color: C.t4 }}>{s.price ? `${fmtN(s.price)} MAD/t` : "no price"}</div>
          </button>
        ))}
      </div>

      {/* filter + search */}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search supplier, location, code" className="field-input" style={{ ...inputS, flex: 1, borderRadius: 12 }} />
        <button className="tapSm" disabled={!shown.length || exporting} onClick={async () => { setExporting(true); try { await exportExcel(shown, filter === "all" ? (q.trim() ? q.trim().toUpperCase() : "") : stOf(filter).label); } catch (e) { notify && notify("Excel export failed: " + e.message); } setExporting(false); }}
          style={{ border: "none", background: "#30D158", color: "#000", borderRadius: 12, padding: "9px 12px", fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", opacity: shown.length ? 1 : 0.4, fontFamily: "inherit" }}>
          {exporting ? "…" : `⬇ Excel${shown.length !== list.length ? ` (${shown.length})` : ""}`}
        </button>
        {filter !== "all" && <button className="tapSm" onClick={() => setFilter("all")} style={{ border: `0.5px solid ${C.border}`, background: "transparent", color: C.t2, borderRadius: 12, padding: "9px 12px", fontSize: 13, fontWeight: 600, whiteSpace: "nowrap" }}>Show all ✕</button>}
      </div>
      {unpriced > 0 && filter === "all" && <div style={{ fontSize: 12, color: C.accent, padding: "0 4px" }}>{unpriced} pending sample{unpriced === 1 ? "" : "s"} still without a price</div>}

      {/* list */}
      {!loaded && <div style={{ display: "flex", justifyContent: "center", padding: 40 }}><Spinner /></div>}
      {loaded && !groups.length && <div style={{ textAlign: "center", color: C.t4, fontSize: 14, padding: 40 }}>{list.length ? "No sample matches" : "Upload a lab result to start"}</div>}
      {groups.map(([date, rs]) => {
        const t = rs.reduce((a, r) => a + (r.tonnes || 0), 0);
        return (
          <Card key={date} style={{ padding: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "12px 14px 10px" }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: C.t1 }}>Lab · {fmtDate(date)}</span>
              <span style={{ fontSize: 12, color: C.t3 }}>{rs.length} samples · {fmtN(t)} t
                {rs[0]?.photo && <a href={rs[0].photo} target="_blank" rel="noreferrer" style={{ color: C.blue, marginLeft: 8, textDecoration: "none" }}>sheet ↗</a>}</span>
            </div>
            {rs.map(r => <SampleRow key={r.id} r={r} onPatch={o => patch(r.id, o)} onEdit={() => setEdit(r)} />)}
          </Card>
        );
      })}

      {loaded && list.length > 0 && (
        <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap", fontSize: 11, color: C.t4, padding: "4px 0 10px" }}>
          {[4.25, 4.15, 4.0, 3.8].map(v => <span key={v} style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: sgColor(v) }} />{sgBand(v)}</span>)}
        </div>
      )}

      {edit && <EditSheet r={edit} onClose={() => setEdit(null)}
        onSave={f => { const { id, ...rest } = f; patch(id, rest); if (rest.date !== edit.date) _fs.setDoc(priceRef(id), { _priceTs: Date.parse(rest.date) + (rest.order || 0) }, { merge: true }); setEdit(null); }}
        onDelete={() => { setList(l => l.filter(x => x.id !== edit.id)); _fs.deleteDoc(priceRef(edit.id)).catch(() => {}); setEdit(null); }} />}
    </div>
  );
}
