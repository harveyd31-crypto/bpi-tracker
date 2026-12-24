import { useState, useEffect, useRef } from "react";
import { jsPDF } from "jspdf";
import { C, Card, Field, Spinner, Pill, Divider, uploadPhoto, API_KEY, OCR_MODEL, _fs } from "./App.jsx";
import { Icon, IL } from "./Icons.jsx";
import { loadImage, detectQuad, warp, enhance, canvasToJpeg, FULL } from "./docscan.js";

// ─── Config ───────────────────────────────────────────────────────────────────
// One Firestore document per invoice ("inv-<id>" in the "bpi" collection, {_invTs, rec}).
// The old single-document list (bpi-invoices-v1) is migrated once and kept as a backup.
const OLD_INVOICE_KEY = "bpi-invoices-v1";
const invRef = id => _fs.doc(_fs._db, "bpi", "inv-" + id);
const putInvoice = r => _fs.setDoc(invRef(r.id), { _invTs: Date.parse(r.createdAt) || Date.now(), rec: r });
async function migrateOldInvoices() {
  try {
    const flag = await _fs.getDoc(_fs.doc(_fs._db, "bpi", "bpi-invoices-migrated-v2"));
    if (flag.exists()) return;
    const old = await _fs.getDoc(_fs.doc(_fs._db, "bpi", OLD_INVOICE_KEY));
    const arr = old.exists() ? JSON.parse(old.data().value || "[]") : [];
    for (const r of arr) await putInvoice(r);
    await _fs.setDoc(_fs.doc(_fs._db, "bpi", "bpi-invoices-migrated-v2"), { value: String(arr.length), updatedAt: Date.now() });
  } catch (e) { console.warn("invoice migration:", e.message); }
}
// BPI's ICE as printed on the DGI notification (Direction Générale des Impôts)
const BPI_ICES = ["003487680000046"];
const TOL = 1; // MAD tolerance for arithmetic checks
const ALLOCS = [
  { id: "jig", label: "Jig plant", long: "Jig plant processing", color: "#0A84FF" },
  { id: "agadir", label: "Agadir export", long: "Agadir export sales", color: "#30D158" },
];
const allocOf = id => ALLOCS.find(a => a.id === id);
const CATS = [
  { id: "barite", label: "Barite", long: "Barite supply", color: "#BF5AF2" },
  { id: "fuel", label: "Fuel", long: "Fuel", color: "#FF9F0A" },
  { id: "hotel", label: "Hotel", long: "Hotel", color: "#64D2FF" },
  { id: "vehicle", label: "Vehicle", long: "Vehicle (wash, repair, tyres)", color: "#FF453A" },
  { id: "food", label: "Food", long: "Restaurant / food", color: "#FFD60A" },
  { id: "other", label: "Other", long: "Other expense", color: "#8E8E93" },
];
const catOf = r => CATS.find(c => c.id === (r?.category || "barite")) || CATS[0];
const isBarite = r => catOf(r).id === "barite";
const isQuote = r => r?.docType === "quote"; // a devis: kept on file, never counted as spending
const docName = r => isQuote(r) ? "quote" : r.docType === "bon" ? "bon" : "invoice";

// Worked examples given to the model with every scan (public/invoice-example*.jpg)
const EXAMPLE_JSON = {
  docType: "invoice",
  category: "barite",
  expenseLabel: "",
  supplierName: "IDIR TALHOUT",
  supplierDetails: "Artisan Cadetaf Errachidia",
  supplierAddress: "Ksar Taouz Taouz Rissani",
  supplierTaxStatus: "Non assujetti à la TVA",
  supplierICE: "",
  supplierCNSS: "1466730",
  supplierPhone: "0666470212",
  invoiceNo: "12/2026",
  invoiceDate: "04/12/2026",
  place: "Rissani",
  clientName: "STE BARITE PROCESSING INTERNATIONAL",
  clientICE: "00348780000046",
  currency: "MAD",
  lines: [{ designation: "Livraison de barytine en roche", quantity: 500, unit: "T", unitPrice: 375, priceBasis: "HT", lineTotal: 187500 }],
  totalHT: 187500,
  tva: 0,
  totalTTC: 187500,
  amountInWords: "Cent quatre vingt sept mille cinq cent dirhams 00 cts",
  doubts: [],
};
const EXAMPLE_FUEL_JSON = {
  docType: "invoice",
  category: "fuel",
  expenseLabel: "Gasoil",
  supplierName: "Ste Amine Station",
  supplierDetails: "TotalEnergies",
  supplierAddress: "Arfoud/52200",
  supplierTaxStatus: "",
  supplierICE: "001436867000032",
  supplierCNSS: "8056120",
  supplierPhone: "",
  invoiceNo: "4635917116",
  invoiceDate: "03/12/2026",
  place: "Arfoud",
  clientName: "BARITE PROCESSING INTERNATIONAL",
  clientICE: "003487680000046",
  currency: "MAD",
  lines: [{ designation: "Gasoil", quantity: 531.601, unit: "L", unitPrice: 16.93, priceBasis: "TTC", lineTotal: 9000 }],
  totalHT: 8181.82,
  tva: 818.18,
  totalTTC: 9000,
  amountInWords: "Neuf mille dirhams TTC",
  doubts: [],
};
// Handwritten "Bon pour" slip from a fuel distributor: only a date, a word and an amount
const EXAMPLE_BON_JSON = {
  docType: "bon",
  category: "fuel",
  expenseLabel: "Gasoil",
  supplierName: "Dunes Service",
  supplierDetails: "Distributeur de carburant",
  supplierAddress: "Merzouga Taous Rissani",
  supplierTaxStatus: "",
  supplierICE: "",
  supplierCNSS: "",
  supplierPhone: "0662564557",
  invoiceNo: "",
  invoiceDate: "28/11/2026",
  place: "Rissani",
  clientName: "",
  clientICE: "",
  currency: "MAD",
  lines: [{ designation: "Gasoil", quantity: null, unit: "", unitPrice: null, priceBasis: "TTC", lineTotal: 200 }],
  totalHT: null,
  tva: 0,
  totalTTC: 200,
  amountInWords: "",
  doubts: [],
};
// Handwritten shop facture: quantities and a total, no unit prices
const EXAMPLE_HAND_JSON = {
  docType: "invoice",
  category: "other",
  expenseLabel: "Perfume",
  supplierName: "Mohammed Sassioui",
  supplierDetails: "",
  supplierAddress: "Zankat Mauritania N°7, Erfoud",
  supplierTaxStatus: "",
  supplierICE: "",
  supplierCNSS: "",
  supplierPhone: "0604507305",
  invoiceNo: "50",
  invoiceDate: "04/12/2026",
  place: "Erfoud",
  clientName: "",
  clientICE: "",
  currency: "MAD",
  lines: [
    { designation: "Parfum original", quantity: 3, unit: "", unitPrice: null, priceBasis: "TTC", lineTotal: null },
    { designation: "Le Nuit Solir", quantity: 1, unit: "", unitPrice: null, priceBasis: "TTC", lineTotal: null },
  ],
  totalHT: null,
  tva: 0,
  totalTTC: 3000,
  amountInWords: "",
  doubts: ["line 2 designation"],
};

const INVOICE_PROMPT = `You read Moroccan invoices (factures) written in French for BPI (Barite Processing International).
They are either barite supply (barytine bought from miners) or business expenses of any kind (garages, fuel stations, hotels, shops, spare parts, services, transport, telecom, administration...). Work out what each document is even if it looks nothing like the examples.

Many are not printed invoices but small handwritten "Bon pour" slips or carnet factures (French, sometimes with Arabic), with phonetic spelling, a stamp and a handwritten amount in dirhams (DH, Dhs, MAD).

Image 1, printed barite supply invoice. Correct reading:
${JSON.stringify(EXAMPLE_JSON)}

Image 2, printed fuel station invoice. Correct reading:
${JSON.stringify(EXAMPLE_FUEL_JSON)}

Image 3, handwritten "Bon pour" slip ("GAtoil * 200,00 DA" = Gasoil 200,00 DH; supplier and phone from the stamp). Correct reading:
${JSON.stringify(EXAMPLE_BON_JSON)}

Image 4, handwritten carnet facture ("PARFEM ORIJINAL" = Parfum original; "TOTAL 3000,00 DH"). Correct reading:
${JSON.stringify(EXAMPLE_HAND_JSON)}

Image 5 is the NEW document. Read it the same way and return ONLY a JSON object with exactly the same keys, plus "notes". Write "lines" as the LAST key.
Rules:
- The amount is the most important field. Find the total in dirhams carefully: it may be written "50,00 DH", "* 200,00 DH *", "3000,00 Dhs", or be the only number on the slip. Do not confuse it with the date or a phone number. If there is only one amount, it is totalTTC and the lineTotal of the single line.
- docType: "bon" for a "Bon pour" / ورقة لأجل slip or a simple receipt without invoice details, "quote" for a DEVIS, facture proforma, offre de prix or estimate (nothing is owed yet; its number goes in invoiceNo), otherwise "invoice".
- The total to pay is the final one: "Total TTC", "Net à payer", "Montant TTC". Ignore subtotals (Sous-total pièces, Total MO, Total intervention, Total OR) and never add them up. The amount in words confirms it.
- category: "barite" for barite/barytine supply, "fuel" for gasoil/essence/carburant/fuel station, "hotel" for hotel/hébergement/nuitée/chambre, "vehicle" for anything about a car, pickup or truck: lavage, garage, car dealer, révision, vidange, mécanique, pneus, pièces auto, filters, engine oil, "food" for restaurant/café/repas/snack, otherwise "other". Judge by what was bought and by the supplier's trade.
- expenseLabel: for expenses, 1 to 5 plain English words saying what it is as a whole, not a list of the lines, e.g. "Car wash", "Gasoil", "Hotel night", "Pickup service 15,000 km", "Tyre repair", "Office supplies", "Phone bill". Always fill it for an expense: if it is not stated, make your best guess from the lines and the supplier. Empty for barite.
- supplierName is who issued the document (logo, letterhead, footer), never BPI, which is the client.
- notes: one short line of useful facts that have no other field, e.g. "Great Wall pickup 42385 Y 6, 15 863 km" or "Valid until 22/01/2027". Otherwise "".
- Interpret phonetic or misspelled handwriting into the intended French word for designations ("lavag voitur" = "Lavage voiture").
- supplierName: from the stamp or letterhead if there is one (often the stamp says the business name, activity, town and phone).
- doubts: list in plain words the fields you could not read with confidence (e.g. "total", "date", "supplier"). Empty list if everything is clear.
- If no quantity or unit price is written, use null for them; do not invent them.
- priceBasis: "TTC" when the printed unit price includes TVA (e.g. "P.U. TTC"), otherwise "HT". lineTotal must be on the SAME basis as unitPrice (if the unit price is TTC, use the TTC line amount).
- Numbers use French format: the comma is the decimal separator and spaces or dots group thousands ("500,000" = 500, "187 500,00" = 187500). Return quantity, unitPrice, lineTotal, totalHT, tva, totalTTC as plain JSON numbers.
- One entry in "lines" per invoice line, keeping designations short. With more than 25 lines, give the 25 largest and add one line "Other items" with the remaining amount. If the unit is not printed and the goods are barite/barytine, use "T" (tonnes).
- If there is no TVA line, tva = 0 and totalTTC = totalHT.
- Copy invoiceNo, dates, ICE, CNSS and phone digits exactly as printed. Dates as DD/MM/YYYY.
- If a field is absent or unreadable use "" (or null for numbers). Never invent numbers; read what is written.
Return only the JSON.`;

// ─── Helpers ──────────────────────────────────────────────────────────────────
const digits = s => String(s || "").replace(/\D/g, "");
const num = v => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  let s = String(v).replace(/[^\d.,-]/g, "");
  if (!s) return null;
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc > -1 && ld > -1) { // both present: the last one is the decimal mark
    s = lc > ld ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lc > -1) {
    s = (s.match(/,/g).length > 1) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, "");
  }
  const n = parseFloat(s);
  return isFinite(n) ? n : null;
};
const fmtMAD = n => n === null || n === undefined ? "—" : n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " MAD";
const fmtQty = n => n === null || n === undefined ? "—" : n.toLocaleString("fr-FR", { maximumFractionDigits: 3 });

function parseDate(s) { // DD/MM/YYYY → Date or null
  const m = String(s || "").match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  const d = new Date(y, +m[2] - 1, +m[1]);
  return isNaN(d) ? null : d;
}

const recDate = r => parseDate(r.invoiceDate) || new Date(r.createdAt);
const byDateDesc = (a, b) => (recDate(b) - recDate(a)) || (new Date(b.createdAt) - new Date(a.createdAt));

export function totalsOf(rec) {
  const lines = rec.lines || [];
  const qty = lines.reduce((a, l) => a + (num(l.quantity) || 0), 0);
  const sumLines = lines.reduce((a, l) => a + (num(l.lineTotal) ?? ((num(l.quantity) || 0) * (num(l.unitPrice) || 0))), 0);
  const basis = lines.length && lines.every(l => l.priceBasis === "TTC") ? "TTC" : "HT";
  const ttc = num(rec.totalTTC) ?? num(rec.totalHT) ?? sumLines;
  const ht = num(rec.totalHT) ?? (basis === "HT" ? sumLines : ttc - (num(rec.tva) || 0));
  const units = [...new Set(lines.map(l => (l.unit || "").trim()).filter(Boolean))];
  // average unit price on the basis printed on the invoice (HT for barite, often TTC at fuel stations)
  const priced = lines.filter(l => num(l.quantity) && num(l.unitPrice) !== null);
  const sumQP = priced.reduce((a, l) => a + num(l.quantity) * num(l.unitPrice), 0);
  const avgPrice = !qty ? null
    : priced.length && priced.length === lines.filter(l => num(l.quantity)).length ? sumQP / qty
    : lines.length === 1 ? (basis === "TTC" ? ttc : ht) / qty : null;
  return { qty, unit: units.length === 1 ? units[0] : (units.length ? "mixed" : ""), ht, ttc, tva: num(rec.tva) || 0, sumLines, basis, avgPrice };
}

export function checkInvoice(rec, others = []) {
  const issues = [];
  (rec.lines || []).forEach((l, i) => {
    const q = num(l.quantity), p = num(l.unitPrice), t = num(l.lineTotal);
    if (q !== null && p !== null && t !== null && Math.abs(q * p - t) > Math.max(TOL, Math.abs(t) * 0.002))
      issues.push(`Line ${i + 1}: ${fmtQty(q)} × ${fmtQty(p)} = ${fmtMAD(q * p)}, but the invoice says ${fmtMAD(t)}`);
  });
  const { sumLines, basis } = totalsOf(rec);
  const ht = num(rec.totalHT), tva = num(rec.tva) || 0, ttc = num(rec.totalTTC);
  const target = basis === "TTC" ? ttc : ht;
  const allTotals = (rec.lines || []).every(l => num(l.lineTotal) !== null || (num(l.quantity) !== null && num(l.unitPrice) !== null));
  if ((rec.lines || []).length && allTotals && target !== null && Math.abs(sumLines - target) > TOL)
    issues.push(`Lines add up to ${fmtMAD(sumLines)}, but total ${basis} is ${fmtMAD(target)}`);
  if (ht !== null && ttc !== null && Math.abs(ht + tva - ttc) > TOL)
    issues.push(`HT ${fmtMAD(ht)} + TVA ${fmtMAD(tva)} ≠ TTC ${fmtMAD(ttc)}`);
  (rec.doubts || []).forEach(d => issues.push(`Hard to read: ${d}, please check`));
  if (!num(rec.totalTTC) && !num(rec.totalHT)) issues.push("No amount read");
  if (!rec.invoiceDate) issues.push("No date read");
  if (rec.docType !== "bon") {
    if (!rec.invoiceNo) issues.push("No invoice number read");
    if (rec.clientName && !/barite|bpi/i.test(rec.clientName)) issues.push(`Invoice is addressed to "${rec.clientName}", not BPI`);
  }
  const dup = others.find(o => o.id !== rec.id && digits(o.invoiceNo) && digits(o.invoiceNo) === digits(rec.invoiceNo)
    && (o.supplierName || "").trim().toLowerCase() === (rec.supplierName || "").trim().toLowerCase());
  if (dup) issues.push(`Possible duplicate: invoice ${dup.invoiceNo} from ${dup.supplierName} already recorded`);
  return issues;
}

export function summaryText(rec) {
  const t = totalsOf(rec);
  if (!isBarite(rec)) {
    const what = rec.expenseLabel || (rec.lines || []).map(l => l.designation).filter(Boolean).join(", ") || catOf(rec).long;
    const q = t.qty && t.unit && rec.lines.length === 1 ? `, ${fmtQty(t.qty)} ${t.unit}${t.avgPrice !== null ? ` at ${fmtMAD(t.avgPrice)}/${t.unit}` : ""}` : "";
    const ref = [rec.docType === "bon" ? "bon" : rec.invoiceNo && `${isQuote(rec) ? "devis" : "facture"} ${rec.invoiceNo}`, rec.invoiceDate].filter(Boolean).join(", ");
    return `${rec.supplierName || "Supplier"}: ${isQuote(rec) ? "quote for " : ""}${what}, ${fmtMAD(t.ttc)}${t.tva ? ` incl. ${fmtMAD(t.tva)} TVA` : ""}${q}${ref ? ` (${ref})` : ""}.`;
  }
  const goods = (rec.lines || []).map(l => l.designation).filter(Boolean).join(", ") || "goods";
  const qty = t.qty ? `${fmtQty(t.qty)} ${t.unit || ""} of ${goods.toLowerCase()}` : goods.toLowerCase();
  const price = t.avgPrice !== null && t.qty ? ` at ${fmtMAD(t.avgPrice)}/${t.unit || "unit"}${t.basis === "TTC" ? " TTC" : ""}` : "";
  const ref = [rec.invoiceNo && `facture ${rec.invoiceNo}`, rec.invoiceDate].filter(Boolean).join(", ");
  const vat = t.tva ? ` incl. ${fmtMAD(t.tva)} TVA` : "";
  return `${rec.supplierName || "Supplier"} invoiced BPI ${fmtMAD(t.ttc)}${vat} for ${qty}${price}${ref ? ` (${ref})` : ""}.`;
}

// Resize a photo to max 2000px JPEG so the scan stays under the API image limit
async function shrinkImage(file, max = 2000, q = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement("canvas");
    cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, "image/jpeg", q));
    const dataUrl = cv.toDataURL("image/jpeg", q);
    return { blob, dataUrl, b64: dataUrl.split(",")[1] };
  } finally { URL.revokeObjectURL(url); }
}

async function urlToDataUrl(url) {
  const r = await fetch(url, { mode: "cors" });
  if (!r.ok) throw new Error("image " + r.status);
  const b = await r.blob();
  return await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); });
}
const imgSize = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = rej; i.src = src; });

// The reply as an object, even if it was cut short: everything complete before the cut is kept
export function readReply(raw) {
  const t = raw.replace(/```json|```/g, ""), a = t.indexOf("{"); if (a < 0) throw new Error("nothing readable on this photo");
  const s = t.slice(a), end = s.lastIndexOf("}");
  try { return JSON.parse(s.slice(0, end + 1)); } catch { /* repair below */ }
  const cuts = []; let str = false;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (str) { if (c === "\\") i++; else if (c === '"') str = false; } else if (c === '"') str = true; else if (c === "," || c === "}" || c === "]") cuts.push(c === "," ? i : i + 1); }
  for (const cut of cuts.reverse()) {
    const part = s.slice(0, cut), close = []; let q = false;
    for (let i = 0; i < part.length; i++) { const c = part[i]; if (q) { if (c === "\\") i++; else if (c === '"') q = false; } else if (c === '"') q = true; else if (c === "{") close.push("}"); else if (c === "[") close.push("]"); else if (c === "}" || c === "]") close.pop(); }
    try { return { ...JSON.parse(part + close.reverse().join("")), cut: true }; } catch { /* cut earlier */ }
  }
  throw new Error("the reading was incomplete");
}

async function askReader(content) {
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify({ model: OCR_MODEL, max_tokens: 8000, messages: [{ role: "user", content }] })
  });
  const data = await resp.json();
  if (data.error) throw new Error(data.error.message);
  return readReply((data.content || []).map(c => c.text || "").join(""));
}
const photo = data => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });

// Fill in what the arithmetic already tells us
export function complete(j) {
  j.lines = (Array.isArray(j.lines) ? j.lines : []).filter(l => l && typeof l === "object");
  j.doubts = Array.isArray(j.doubts) ? j.doubts.filter(Boolean).map(String) : [];
  if (!["invoice", "bon", "quote"].includes(j.docType)) j.docType = "invoice";
  if (!CATS.some(c => c.id === j.category)) j.category = "other";
  const ht = num(j.totalHT), tva = num(j.tva), ttc = num(j.totalTTC);
  if (ttc === null && ht !== null) j.totalTTC = Math.round((ht + (tva || 0)) * 100) / 100;
  else if (ttc === null && !j.cut) { // no total printed: add the lines up
    const sum = j.lines.reduce((a, l) => a + (num(l.lineTotal) ?? (num(l.quantity) || 0) * (num(l.unitPrice) || 0)), 0);
    if (sum) { j.totalTTC = Math.round((sum + (j.lines.every(l => l.priceBasis === "TTC") ? 0 : tva || 0)) * 100) / 100; j.doubts.push("total (worked out from the lines)"); }
  }
  if (j.cut) { j.doubts.push("the last lines"); delete j.cut; }
  return j;
}

async function scanInvoice(b64) {
  const examples = (await Promise.all(["/invoice-example.jpg", "/invoice-example-fuel.jpg", "/invoice-example-bon.jpg", "/invoice-example-handwritten.jpg"].map(urlToDataUrl))).map(u => u.split(",")[1]);
  let j = null, err = null;
  try { j = await askReader([...examples.map(photo), photo(b64), { type: "text", text: INVOICE_PROMPT }]); } catch (e) { err = e; }
  if (!j || (num(j.totalTTC) === null && num(j.totalHT) === null)) { // second look, essentials only
    try {
      const k = await askReader([photo(b64), { type: "text", text: `This is an expense document received by BPI (Barite Processing International, Morocco). Return ONLY JSON: {"docType":"invoice|bon|quote","category":"${CATS.map(c => c.id).join("|")}","expenseLabel":"1 to 5 English words saying what it is","supplierName":"","invoiceNo":"","invoiceDate":"DD/MM/YYYY","totalHT":0,"tva":0,"totalTTC":0,"doubts":[]}. docType is "quote" for a DEVIS or proforma. totalTTC is the final amount to pay. Numbers are plain JSON numbers; the document uses a comma for decimals. Use null for what is not written; never invent an amount.` }]);
      j = j ? { ...j, ...Object.fromEntries(Object.entries(k).filter(([, v]) => v !== null && v !== "" && !Array.isArray(v))) } : k;
    } catch (e) { if (!j) throw err || e; }
  }
  return complete(j);
}

// ─── PDF ──────────────────────────────────────────────────────────────────────
const latin = s => String(s ?? "").replace(/[\u202f\u00a0]/g, " ").replace(/[×]/g, "x").replace(/[≠]/g, "<>").replace(/[^\x20-\xFF]/g, "");
const pdfMAD = n => n === null || n === undefined ? "-" : latin(n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ | /g, " "));
const pdfQty = n => n === null || n === undefined ? "-" : latin(n.toLocaleString("fr-FR", { maximumFractionDigits: 3 }).replace(/ | /g, " "));

export function pdfName(rec) {
  const s = x => String(x || "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${isQuote(rec) ? "Devis" : "Facture"}_${s(rec.invoiceNo) || "sans-numero"}_${s(rec.supplierName) || "fournisseur"}.pdf`;
}

export async function buildInvoicePdf(rec, imageDataUrl) {
  // PDF = the scanned invoice only. The summary page is used only if the photo is missing.
  let src = imageDataUrl;
  if (!src && rec.photoUrl) {
    try { src = await urlToDataUrl(rec.photoUrl.replace("/upload/", "/upload/w_1800,q_80,f_jpg/")); } catch { src = null; }
  }
  if (src) {
    const { w, h } = await imgSize(src);
    const landscape = w > h * 1.15;
    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: landscape ? "landscape" : "portrait" });
    const PW = landscape ? 297 : 210, PH = landscape ? 210 : 297, m = 8;
    const sc = Math.min((PW - 2 * m) / w, (PH - 2 * m) / h);
    doc.addImage(src, "JPEG", (PW - w * sc) / 2, (PH - h * sc) / 2, w * sc, h * sc);
    return doc;
  }
  return buildSummaryPdf(rec);
}

async function buildSummaryPdf(rec) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 16;
  let y = M;
  try {
    const logo = await urlToDataUrl("/bpi-logo-light.jpg");
    doc.addImage(logo, "JPEG", M, y, 46, 46 * 207 / 600);
  } catch { /* logo optional */ }
  doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.setTextColor(20);
  doc.text("Supplier invoice", W - M, y + 6, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(110);
  doc.text(latin(`Recorded ${new Date(rec.createdAt).toLocaleString("en-GB")} - BPI Tracker`), W - M, y + 11, { align: "right" });
  y += 24;
  doc.setDrawColor(220); doc.line(M, y, W - M, y); y += 7;

  const t = totalsOf(rec);
  // Summary band
  doc.setFillColor(242, 242, 245);
  doc.roundedRect(M, y, W - 2 * M, 22, 2, 2, "F");
  doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(10);
  doc.text("Summary", M + 4, y + 6);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5);
  doc.text(doc.splitTextToSize(latin(summaryText(rec)), W - 2 * M - 8), M + 4, y + 11.5);
  y += 28;

  // Two columns: supplier / invoice
  const col = (x, title, rows) => {
    let yy = y;
    doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(130); doc.text(title.toUpperCase(), x, yy); yy += 5;
    rows.filter(r => r[1]).forEach(([k, v]) => {
      doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(120); doc.text(latin(k), x, yy);
      doc.setTextColor(20); const lines = doc.splitTextToSize(latin(v), 52); doc.text(lines, x + 26, yy); yy += 4.6 * lines.length;
    });
    return yy;
  };
  const y1 = col(M, "Supplier", [["Type", catOf(rec).long + (rec.expenseLabel ? ` - ${rec.expenseLabel}` : "")], ["Document", isQuote(rec) ? "Quote (devis)" : rec.docType === "bon" ? "Bon / receipt" : "Invoice"], ["Name", rec.supplierName], ["Activity", rec.supplierDetails], ["Address", rec.supplierAddress], ["Tax status", rec.supplierTaxStatus], ["ICE", rec.supplierICE], ["CNSS", rec.supplierCNSS], ["Phone", rec.supplierPhone]]);
  const y2 = col(W / 2 + 4, "Invoice", [["Facture N°", rec.invoiceNo], ["Date", rec.invoiceDate], ["Place", rec.place], ["Client", rec.clientName], ["Client ICE", rec.clientICE], ["Allocation", allocOf(rec.allocation)?.long || "Not assigned"]]);
  y = Math.max(y1, y2) + 5;

  // Lines table
  const cols = [M, M + 82, M + 104, M + 120, W - M];
  doc.setFillColor(28, 28, 30); doc.rect(M, y, W - 2 * M, 7, "F");
  doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(8.5);
  doc.text("Désignation", cols[0] + 2, y + 4.8);
  doc.text("Qté", cols[2] - 2, y + 4.8, { align: "right" });
  doc.text("Unité", cols[2] + 2, y + 4.8);
  const ttcB = totalsOf(rec).basis === "TTC";
  doc.text(ttcB ? "P.U. TTC" : "P.U. (MAD)", cols[3] + 26, y + 4.8, { align: "right" });
  doc.text(ttcB ? "Total TTC" : "Total (MAD)", cols[4] - 2, y + 4.8, { align: "right" });
  y += 7; doc.setTextColor(20); doc.setFont("helvetica", "normal");
  (rec.lines || []).forEach((l, i) => {
    const d = doc.splitTextToSize(latin(l.designation || "-"), 78);
    const h = Math.max(7, 4.6 * d.length + 2.6);
    if (i % 2) { doc.setFillColor(247); doc.rect(M, y, W - 2 * M, h, "F"); }
    doc.text(d, cols[0] + 2, y + 4.8);
    doc.text(pdfQty(num(l.quantity)), cols[2] - 2, y + 4.8, { align: "right" });
    doc.text(latin(l.unit || ""), cols[2] + 2, y + 4.8);
    doc.text(pdfMAD(num(l.unitPrice)), cols[3] + 26, y + 4.8, { align: "right" });
    doc.text(pdfMAD(num(l.lineTotal)), cols[4] - 2, y + 4.8, { align: "right" });
    y += h;
  });
  doc.setDrawColor(200); doc.line(M, y, W - M, y); y += 6;
  const tot = (k, v, bold) => {
    doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(bold ? 10.5 : 9);
    doc.text(k, W - M - 50, y); doc.text(v, W - M - 2, y, { align: "right" }); y += bold ? 6.5 : 5;
  };
  tot("Total HT", pdfMAD(t.ht));
  tot("TVA", pdfMAD(num(rec.tva) || 0));
  tot("Total TTC", pdfMAD(t.ttc) + " MAD", true);
  if (rec.amountInWords) {
    doc.setFont("helvetica", "italic"); doc.setFontSize(8.5); doc.setTextColor(90);
    const w = doc.splitTextToSize(latin("Arrêtée à la somme de : " + rec.amountInWords), W - 2 * M); doc.text(w, M, y + 2); y += 4.5 * w.length + 4;
  }
  if (rec.notes) { y += 3; doc.setTextColor(60); doc.setFontSize(8.8); const w = doc.splitTextToSize(latin("Notes: " + rec.notes), W - 2 * M); doc.text(w, M, y); }
  doc.setFontSize(7.5); doc.setTextColor(150);
  doc.text(latin(`Record ${rec.id}`), M, 287);

  return doc;
}

// Message sent with the PDF (copied to the clipboard too, as WhatsApp often drops shared text)
const plain = n => n === null || n === undefined ? "—" : String(Math.round(n * 100) / 100).replace(".", ",");
export function approvalMessage(rec) {
  const t = totalsOf(rec);
  const unit = u => (u || "").trim().toUpperCase() === "T" ? "MT" : (u || "").trim();
  const lines = (rec.lines || []).filter(l => num(l.quantity) || num(l.lineTotal));
  const lineTxt = lines.length
    ? lines.map(l => {
        const q = num(l.quantity), p = num(l.unitPrice), tot = num(l.lineTotal) ?? (q && p ? q * p : null);
        return q && p ? `${plain(q)} ${unit(l.unit)} x ${plain(p)} MAD. ${plain(tot)} MAD.` : `${l.designation || "Total"}: ${plain(tot ?? t.ttc)} MAD.`;
      }).join("\n")
    : `${plain(t.ttc)} MAD.`;
  const total = lines.length > 1 ? `\nTotal: ${plain(t.ttc)} MAD.` : "";
  const from = `${rec.supplierName || "supplier"}${rec.invoiceNo ? ` (${isQuote(rec) ? "devis" : "facture"} ${rec.invoiceNo}${rec.invoiceDate ? `, ${rec.invoiceDate}` : ""})` : rec.invoiceDate ? ` (${rec.invoiceDate})` : ""}`;
  if (isBarite(rec)) {
    return `Dear Arun,\n\nPlease find attached new invoice from ${from}.\n\nDensity: \n\n${lineTxt}${total}\n\nAttached the result it comes from.\n\nCan you please run approvals.`;
  }
  return `Dear Arun,\n\nPlease find attached new ${docName(rec)} from ${from}${rec.expenseLabel ? ` - ${rec.expenseLabel}` : ""}.\n\n${lineTxt}${total}\n\nCan you please run approvals.`;
}

async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); return true; }
  catch {
    try { const ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok; }
    catch { return false; }
  }
}

async function sharePdf(rec, imageDataUrl) {
  const msg = approvalMessage(rec);
  const copied = copyText(msg); // start while the tap is still "fresh" for the browser
  const doc = await buildInvoicePdf(rec, imageDataUrl);
  const name = pdfName(rec);
  const blob = doc.output("blob");
  const file = new File([blob], name, { type: "application/pdf" });
  await copied;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name, text: msg }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  doc.save(name);
}

// ─── UI pieces ────────────────────────────────────────────────────────────────
const FIELDS_TOP = [["supplierName", "Fournisseur"], ["invoiceNo", "Facture N°"], ["invoiceDate", "Date"], ["place", "Lieu"]];
const FIELDS_MORE = [["supplierDetails", "Activité"], ["supplierAddress", "Adresse"], ["supplierTaxStatus", "TVA"], ["supplierICE", "ICE fournisseur"], ["supplierCNSS", "CNSS"], ["supplierPhone", "Téléphone"], ["clientName", "Client"], ["clientICE", "ICE client"]];

function Stat({ label, value, color }) {
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", borderRadius: 12, padding: "10px 12px", border: `0.5px solid ${C.border}` }}>
      <div style={{ fontSize: 9, color: C.t4, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 15, fontWeight: 700, color: color || C.t1, letterSpacing: "-0.02em" }}>{value}</div>
    </div>
  );
}

function SummaryCard({ rec }) {
  const t = totalsOf(rec);
  const issues = rec.issues || [];
  return (
    <div>
      <div style={{ fontSize: 13.5, color: C.t1, lineHeight: 1.55, marginBottom: 12 }}>{summaryText(rec)}</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 12 }}>
        {isBarite(rec) || (t.qty > 0 && t.unit && (rec.lines || []).length === 1) ? <>
          <Stat label="Quantity" value={t.qty ? `${fmtQty(t.qty)} ${t.unit}` : "—"} />
          <Stat label={`Price / ${t.unit || "unit"}${t.basis === "TTC" ? " TTC" : ""}`} value={t.avgPrice !== null && t.qty ? fmtQty(Math.round(t.avgPrice * 100) / 100) : "—"} />
        </> : <>
          <Stat label="Total HT" value={t.ht ? fmtQty(t.ht) : "—"} />
          <Stat label="TVA" value={t.tva ? fmtQty(t.tva) : "—"} />
        </>}
        <Stat label="Total TTC" value={t.ttc ? fmtQty(t.ttc) : "—"} color={C.green} />
      </div>
      {issues.length === 0
        ? <div style={{ fontSize: 12, color: C.green, padding: "9px 12px", background: `${C.green}10`, borderRadius: 10, border: `0.5px solid ${C.green}30` }}><IL i="check" size={14} width={2.6}>{`Quantities × prices and totals${t.tva ? " incl. TVA" : ""} check out`}</IL></div>
        : <div style={{ fontSize: 12, color: C.accent, padding: "9px 12px", background: `${C.accent}10`, borderRadius: 10, border: `0.5px solid ${C.accent}30`, lineHeight: 1.6 }}>
            <div style={{ fontWeight: 700, marginBottom: 2 }}><IL i="alert" size={14} gap={6}>{`${issues.length} point${issues.length > 1 ? "s" : ""} to review`}</IL></div>
            {issues.map((s, i) => <div key={i}>• {s}</div>)}
          </div>}
    </div>
  );
}

function LinesEditor({ lines, onChange }) {
  const set = (i, k, v) => onChange(lines.map((l, j) => j === i ? { ...l, [k]: v } : l));
  return (
    <div>
      {lines.map((l, i) => {
        const q = num(l.quantity), p = num(l.unitPrice), t = num(l.lineTotal);
        const bad = q !== null && p !== null && t !== null && Math.abs(q * p - t) > Math.max(TOL, Math.abs(t) * 0.002);
        const ttcBasis = l.priceBasis === "TTC";
        return (
          <div key={i} style={{ padding: "12px", marginBottom: 8, borderRadius: 14, background: "rgba(255,255,255,0.03)", border: `0.5px solid ${bad ? C.red + "60" : C.border}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 10, color: C.t4, fontWeight: 700, letterSpacing: "0.07em" }}>LINE {i + 1}</span>
                <button onClick={() => set(i, "priceBasis", ttcBasis ? "HT" : "TTC")} style={{ background: "rgba(255,255,255,0.06)", border: `0.5px solid ${C.border}`, borderRadius: 7, padding: "2px 8px", fontSize: 10, fontWeight: 700, color: C.t2 }}>Prices {ttcBasis ? "TTC" : "HT"}</button>
              </span>
              {lines.length > 1 && <button onClick={() => onChange(lines.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: C.red, fontSize: 12, fontWeight: 600 }}>Remove</button>}
            </div>
            <Field label="Désignation" value={l.designation} onChange={e => set(i, "designation", e.target.value)} highlight />
            <div style={{ display: "grid", gridTemplateColumns: "1.1fr 0.6fr 1fr 1.2fr", gap: 8, marginTop: 10 }}>
              <Field label="Qté" value={l.quantity ?? ""} onChange={e => set(i, "quantity", e.target.value)} highlight big />
              <Field label="Unité" value={l.unit} onChange={e => set(i, "unit", e.target.value)} />
              <Field label={ttcBasis ? "P.U. TTC" : "P.U."} value={l.unitPrice ?? ""} onChange={e => set(i, "unitPrice", e.target.value)} highlight big />
              <Field label={ttcBasis ? "Total TTC" : "Total"} value={l.lineTotal ?? ""} onChange={e => set(i, "lineTotal", e.target.value)} highlight big />
            </div>
            {bad && <div style={{ fontSize: 11, color: C.red, marginTop: 7 }}>{fmtQty(q)} × {fmtQty(p)} = {fmtQty(q * p)}, not {fmtQty(t)}</div>}
          </div>
        );
      })}
      <button className="tapSm" onClick={() => onChange([...lines, { designation: "", quantity: "", unit: lines[0]?.unit || "T", unitPrice: "", priceBasis: lines[0]?.priceBasis || "HT", lineTotal: "" }])}
        style={{ width: "100%", background: "rgba(255,255,255,0.03)", border: `0.5px dashed ${C.borderStrong}`, borderRadius: 12, padding: "10px", color: C.t3, fontSize: 12, fontWeight: 600 }}>+ Add line</button>
    </div>
  );
}

// Normalise edited strings to numbers before saving
function normalise(rec) {
  return {
    ...rec,
    lines: (rec.lines || []).map(l => ({ ...l, quantity: num(l.quantity), unitPrice: num(l.unitPrice), lineTotal: num(l.lineTotal) ?? ((num(l.quantity) ?? 0) * (num(l.unitPrice) ?? 0)) })),
    totalHT: num(rec.totalHT), tva: num(rec.tva) ?? 0, totalTTC: num(rec.totalTTC) ?? num(rec.totalHT),
  };
}

// ─── Allocation picker ────────────────────────────────────────────────────────
function AllocPicker({ value, onChange }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
      {ALLOCS.map(a => {
        const on = value === a.id;
        return (
          <button key={a.id} className="tapSm" onClick={e => { e.stopPropagation(); onChange(on ? "" : a.id); }} style={{
            background: on ? a.color : "rgba(255,255,255,0.04)", border: on ? "none" : `0.5px solid ${C.border}`,
            borderRadius: 11, padding: "11px 6px", color: on ? "#000" : C.t2, fontWeight: 700, fontSize: 12.5, transition: "all 0.2s",
          }}>{a.label}</button>
        );
      })}
    </div>
  );
}

function CategoryPicker({ value, onChange }) {
  const cur = value || "barite";
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 6 }}>
      {CATS.map(c => {
        const on = cur === c.id;
        return <button key={c.id} className="tapSm" onClick={e => { e.stopPropagation(); onChange(c.id); }} style={{ background: on ? c.color : "rgba(255,255,255,0.04)", border: on ? "none" : `0.5px solid ${C.border}`, borderRadius: 10, padding: "10px 4px", color: on ? "#000" : C.t2, fontWeight: 700, fontSize: 12 }}>{c.label}</button>;
      })}
    </div>
  );
}

// ─── Dashboard ────────────────────────────────────────────────────────────────
const PERIODS = [["month", "This month"], ["3m", "3 months"], ["year", "This year"], ["all", "All"]];
function Chips({ items, value, onChange, colorOf }) {
  return (
    <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
      {items.map(([id, label]) => {
        const on = value === id, col = colorOf?.(id) || C.purple;
        return <button key={id} onClick={() => onChange(id)} style={{ flexShrink: 0, background: on ? col : "rgba(255,255,255,0.05)", border: on ? "none" : `0.5px solid ${C.border}`, borderRadius: 20, padding: "7px 13px", color: on ? "#000" : C.t3, fontWeight: 700, fontSize: 12 }}>{label}</button>;
      })}
    </div>
  );
}
const H = ({ children }) => <div style={{ fontSize: 10, color: C.t4, letterSpacing: "0.1em", textTransform: "uppercase", fontWeight: 700, margin: "18px 2px 8px" }}>{children}</div>;
const r2 = n => Math.round(n * 100) / 100;

function aggregate(recs) {
  const a = { n: 0, qty: 0, ht: 0, ttc: 0, tva: 0, min: null, max: null, last: null, review: 0, units: new Set() };
  recs.forEach(r => {
    const t = totalsOf(r);
    a.n++; a.qty += t.qty; a.ht += t.ht || 0; a.ttc += t.ttc || 0; a.tva += t.tva || 0; if (t.unit) a.units.add(t.unit);
    if ((r.issues || []).length) a.review++;
    (r.lines || []).forEach(l => { const p = num(l.unitPrice); if (p) { a.min = a.min === null ? p : Math.min(a.min, p); a.max = a.max === null ? p : Math.max(a.max, p); } });
    const d = recDate(r); if (!a.last || d > a.last) a.last = d;
  });
  a.avg = a.qty ? a.ht / a.qty : null;
  a.unit = a.units.size === 1 ? [...a.units][0] : "";
  return a;
}

function InvoiceDashboard({ list: all, onBack }) {
  const [kind, setKind] = useState("barite");
  const isExp = kind === "expenses";
  const list = all.filter(r => !isQuote(r)).filter(r => isExp ? !isBarite(r) : isBarite(r));
  const [period, setPeriod] = useState("month");
  const [alloc, setAlloc] = useState("all");
  const now = new Date();
  const start = period === "month" ? new Date(now.getFullYear(), now.getMonth(), 1)
    : period === "3m" ? new Date(now.getFullYear(), now.getMonth() - 2, 1)
    : period === "year" ? new Date(now.getFullYear(), 0, 1) : null;
  const inPeriod = list.filter(r => !start || recDate(r) >= start);
  const recs = inPeriod.filter(r => alloc === "all" || (alloc === "none" ? !allocOf(r.allocation) : r.allocation === alloc));
  const tot = aggregate(recs);

  const group = keyFn => {
    const m = {};
    recs.forEach(r => { const k = keyFn(r); (m[k] = m[k] || []).push(r); });
    return Object.entries(m).map(([k, rs]) => [k, aggregate(rs)]);
  };
  const suppliers = group(r => (r.supplierName || "—").trim().toUpperCase()).sort((a, b) => b[1].ttc - a[1].ttc);
  const catRows = CATS.filter(c => c.id !== "barite").map(c => [c, aggregate(recs.filter(r => catOf(r).id === c.id))]).filter(([, a]) => a.n);
  const allocRows = [...ALLOCS.map(a => [a.id, a.long, a.color]), ["none", "Not assigned", C.t3]]
    .map(([id, label, color]) => [label, color, aggregate(inPeriod.filter(r => id === "none" ? !allocOf(r.allocation) : r.allocation === id))])
    .filter(([, , a]) => a.n);
  const months = group(r => { const d = recDate(r); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; }).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12);
  const maxSupHt = Math.max(1, ...suppliers.map(([, a]) => a.ttc)), maxMonth = Math.max(1, ...months.map(([, a]) => a.ttc));
  const unassigned = inPeriod.filter(r => !allocOf(r.allocation)).length;

  return (
    <div style={{ animation: "fadeUp 0.3s ease" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <button onClick={onBack} style={{ background: "rgba(255,255,255,0.05)", border: `0.5px solid ${C.border}`, borderRadius: 10, padding: "8px 13px", color: C.t2, fontWeight: 600, fontSize: 13 }}>‹ Invoices</button>
        <div style={{ display: "flex", background: "rgba(255,255,255,0.05)", borderRadius: 11, padding: 3, border: `0.5px solid ${C.border}` }}>
          {[["barite", "Barite"], ["expenses", "Expenses"]].map(([id, label]) => (
            <button key={id} onClick={() => setKind(id)} style={{ background: kind === id ? (id === "barite" ? C.purple : C.accent) : "transparent", border: "none", borderRadius: 9, padding: "7px 14px", color: kind === id ? "#000" : C.t3, fontWeight: 700, fontSize: 13 }}>{label}</button>
          ))}
        </div>
      </div>
      <Chips items={PERIODS} value={period} onChange={setPeriod} />
      <div style={{ height: 8 }} />
      <Chips items={[["all", "All"], ...ALLOCS.map(a => [a.id, a.label]), ["none", "Not assigned"]]} value={alloc} onChange={setAlloc} colorOf={id => allocOf(id)?.color || (id === "none" ? C.accent : C.t1)} />

      {isExp ? (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 14 }}>
          <Stat label="Total TTC (MAD)" value={fmtQty(Math.round(tot.ttc))} color={C.accent} />
          <Stat label="TVA (MAD)" value={fmtQty(r2(tot.tva))} />
          <Stat label="Total HT (MAD)" value={fmtQty(Math.round(tot.ht))} />
          <Stat label="Invoices" value={tot.n} />
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 14 }}>
          <Stat label="Quantity (T)" value={fmtQty(r2(tot.qty))} />
          <Stat label="Avg price HT / T" value={tot.avg !== null ? fmtQty(r2(tot.avg)) : "—"} />
          <Stat label="Total TTC (MAD)" value={fmtQty(Math.round(tot.ttc))} color={C.green} />
          <Stat label="Invoices" value={tot.n} />
        </div>
      )}
      {(tot.review > 0 || unassigned > 0) && (
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          {tot.review > 0 && <Pill label={`${tot.review} to review`} color={C.accent} />}
          {unassigned > 0 && <Pill label={`${unassigned} not assigned`} color={C.t3} />}
        </div>
      )}

      {recs.length === 0 ? <div style={{ textAlign: "center", color: C.t4, fontSize: 13, padding: "40px 0" }}>No invoices for this selection</div> : (<>
        {isExp && catRows.length > 0 && <><H>By type</H>
          <Card style={{ padding: "4px 14px" }}>
            {catRows.map(([c, a], i) => (
              <div key={c.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0", borderTop: i ? `0.5px solid ${C.border}` : "none" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, color: C.t1 }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: c.color }} />{c.long} <span style={{ color: C.t4, fontWeight: 400 }}>· {a.n}</span></span>
                <span style={{ fontSize: 12, color: C.t3, textAlign: "right" }}>{a.unit ? <>{fmtQty(r2(a.qty))} {a.unit} · </> : ""}<b style={{ color: C.accent }}>{fmtQty(Math.round(a.ttc))} MAD</b></span>
              </div>
            ))}
          </Card></>}
        <H>By supplier</H>
        <Card style={{ padding: "4px 14px" }}>
          {suppliers.map(([name, a], i) => (
            <div key={name} style={{ padding: "12px 0", borderTop: i ? `0.5px solid ${C.border}` : "none" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: C.t1 }}>{name}</span>
                <span style={{ fontSize: 14, fontWeight: 700, color: isExp ? C.accent : C.green }}>{fmtQty(Math.round(a.ttc))}</span>
              </div>
              <div style={{ height: 5, borderRadius: 3, background: "rgba(255,255,255,0.06)", margin: "7px 0" }}>
                <div style={{ width: `${(a.ttc / maxSupHt) * 100}%`, height: "100%", borderRadius: 3, background: isExp ? C.accent : C.purple }} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", fontSize: 11.5, color: C.t3, gap: 6 }}>
                <span>{a.unit ? <><b style={{ color: C.t1 }}>{fmtQty(r2(a.qty))}</b> {a.unit}</> : ""}</span>
                <span>{isExp ? (a.tva ? <>TVA <b style={{ color: C.t1 }}>{fmtQty(r2(a.tva))}</b></> : "") : <>avg <b style={{ color: C.t1 }}>{a.avg !== null ? fmtQty(r2(a.avg)) : "—"}</b></>}</span>
                <span style={{ textAlign: "right" }}>{a.n} inv.</span>
              </div>
              <div style={{ fontSize: 11, color: C.t4, marginTop: 3 }}>
                {!isExp && a.min !== null && (a.min === a.max ? `${fmtQty(a.min)} MAD/T` : `${fmtQty(a.min)}–${fmtQty(a.max)} MAD/T`)}
                {a.last && `${!isExp && a.min !== null ? " · " : ""}last ${a.last.toLocaleDateString("en-GB")}`}
              </div>
            </div>
          ))}
        </Card>

        {allocRows.length > 0 && <><H>By allocation</H>
          <Card style={{ padding: "4px 14px" }}>
            {allocRows.map(([label, color, a], i) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0", borderTop: i ? `0.5px solid ${C.border}` : "none" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, color: C.t1 }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: color }} />{label}</span>
                <span style={{ fontSize: 12, color: C.t3, textAlign: "right" }}>{isExp ? <b style={{ color: C.t1 }}>{fmtQty(Math.round(a.ttc))} MAD</b> : <><b style={{ color: C.t1 }}>{fmtQty(r2(a.qty))} T</b> · avg {a.avg !== null ? fmtQty(r2(a.avg)) : "—"}<br />{fmtQty(Math.round(a.ttc))} MAD</>}</span>
              </div>
            ))}
          </Card></>}

        <H>By month</H>
        <Card style={{ padding: "4px 14px" }}>
          {months.map(([m, a], i) => (
            <div key={m} style={{ padding: "10px 0", borderTop: i ? `0.5px solid ${C.border}` : "none" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
                <span style={{ color: C.t1, fontWeight: 600 }}>{new Date(m + "-01").toLocaleString("en-GB", { month: "short", year: "numeric" })}</span>
                <span style={{ color: C.t3 }}>{isExp ? `${a.n} inv. · ` : `${fmtQty(r2(a.qty))} T · avg ${a.avg !== null ? fmtQty(r2(a.avg)) : "—"} · `}<b style={{ color: isExp ? C.accent : C.green }}>{fmtQty(Math.round(a.ttc))}</b></span>
              </div>
              <div style={{ height: 5, borderRadius: 3, background: "rgba(255,255,255,0.06)", marginTop: 6 }}>
                <div style={{ width: `${(a.ttc / maxMonth) * 100}%`, height: "100%", borderRadius: 3, background: isExp ? C.accent : C.green }} />
              </div>
            </div>
          ))}
        </Card>
      </>)}
    </div>
  );
}

// ─── Crop editor (CamScanner-style) ───────────────────────────────────────────
function CropEditor({ src, corners, found, onChange, onAuto, onCancel, onConfirm, clean, setClean }) {
  const box = useRef(null);
  const drag = useRef(null);
  const move = e => {
    if (drag.current === null || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    onChange(corners.map((c, i) => i === drag.current ? [x, y] : c));
  };
  const pts = corners.map(([x, y]) => `${x * 100},${y * 100}`).join(" ");
  const btn = { background: "rgba(255,255,255,0.06)", border: `0.5px solid ${C.border}`, borderRadius: 11, padding: "10px 6px", color: C.t2, fontWeight: 600, fontSize: 12 };
  return (
    <Card accent={C.purple} style={{ marginBottom: 18, padding: "14px", animation: "scaleIn 0.22s ease" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
        <div style={{ fontSize: 11, color: C.purple, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" }}>Adjust the corners</div>
        <button onClick={onCancel} style={{ background: "rgba(255,255,255,0.05)", border: `0.5px solid ${C.border}`, borderRadius: 9, padding: "6px 11px", fontSize: 11, color: C.t2, fontWeight: 600 }}>Cancel</button>
      </div>
      <div style={{ display: "flex", justifyContent: "center", touchAction: "none", userSelect: "none" }}>
        <div ref={box} style={{ position: "relative", display: "inline-block", lineHeight: 0 }}
          onPointerMove={move} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}>
          <img src={src} alt="photo" draggable={false} style={{ maxWidth: "100%", maxHeight: "58vh", display: "block", borderRadius: 10 }} />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
            <defs><mask id="cropmask"><rect width="100" height="100" fill="white" /><polygon points={pts} fill="black" /></mask></defs>
            <rect width="100" height="100" fill="rgba(0,0,0,0.55)" mask="url(#cropmask)" />
            <polygon points={pts} fill="none" stroke={C.purple} strokeWidth="0.8" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2.5 }} />
          </svg>
          {corners.map(([x, y], i) => (
            <div key={i}
              onPointerDown={e => { e.preventDefault(); drag.current = i; e.currentTarget.parentElement.setPointerCapture(e.pointerId); }}
              style={{ position: "absolute", left: `${x * 100}%`, top: `${y * 100}%`, width: 44, height: 44, marginLeft: -22, marginTop: -22, display: "flex", alignItems: "center", justifyContent: "center", cursor: "grab", touchAction: "none" }}>
              <div style={{ width: 22, height: 22, borderRadius: "50%", background: "rgba(191,90,242,0.25)", border: `2.5px solid ${C.purple}`, boxShadow: "0 0 0 2px rgba(0,0,0,0.5)" }} />
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 12 }}>
        <button className="tapSm" style={btn} onClick={onAuto}><IL i="frame" size={15} gap={6}>Auto</IL></button>
        <button className="tapSm" style={btn} onClick={() => onChange(FULL.map(c => [...c]))}><IL i="expand" size={15} gap={6}>Full photo</IL></button>
        <button className="tapSm" style={btn} onClick={() => onChange([corners[3], corners[0], corners[1], corners[2]])}><IL i="refresh" size={15} gap={6}>Rotate</IL></button>
      </div>
      <button onClick={() => setClean(!clean)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", marginTop: 12, background: "none", border: "none", padding: "4px 2px", fontSize: 13, color: C.t2 }}>
        <span>Clean up shadows (scan look)</span>
        <span style={{ width: 44, height: 26, borderRadius: 13, background: clean ? C.purple : "rgba(255,255,255,0.15)", position: "relative", transition: "background 0.2s", flexShrink: 0 }}>
          <span style={{ position: "absolute", top: 3, left: clean ? 21 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left 0.2s" }} />
        </span>
      </button>
      <button className="tap" onClick={onConfirm} style={{ width: "100%", marginTop: 12, background: `linear-gradient(145deg,${C.purple},#9a3fd0)`, border: "none", borderRadius: 14, padding: "15px", color: "#000", fontWeight: 700, fontSize: 15, boxShadow: `0 6px 20px ${C.purple}40` }}><IL i="check" size={18} width={2.6}>Crop and read</IL></button>
    </Card>
  );
}

// ─── Main module ──────────────────────────────────────────────────────────────
export default function InvoiceModule({ notify }) {
  const [list, setList] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [state, setState] = useState("idle"); // idle | scanning | review | error
  const [msg, setMsg] = useState("");
  const [img, setImg] = useState(null); // {dataUrl, photoP}
  const [rec, setRec] = useState(null);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState({});
  const [busy, setBusy] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const [crop, setCrop] = useState(null); // {img, src, corners, auto, found}
  const [clean, setClean] = useState(true);
  const [view, setView] = useState("list"); // list | dashboard
  const [copied, setCopied] = useState(null);
  const camRef = useRef(null), upRef = useRef(null);
  const photoP = useRef(null);

  useEffect(() => {
    migrateOldInvoices(); // background
    {
      const q = _fs.query(_fs.collection(_fs._db, "bpi"), _fs.orderBy("_invTs", "desc"));
      const unsub = _fs.onSnapshot(q, snap => {
        const recs = snap.docs.map(d => d.data().rec).filter(Boolean);
        setList(recs.map(r => ({ ...r, issues: checkInvoice({ ...r, doubts: [] }, recs) })));
        setLoaded(true);
      }, () => setLoaded(true));
      return unsub;
    }
  }, []);




  function reset() {
    setState("idle"); setImg(null); setRec(null); setMore(false); setMsg(""); photoP.current = null;
    setCrop(c => { if (c?.src) URL.revokeObjectURL(c.src); return null; });
  }

  // Step 1: photo taken → find the page and show the corner editor
  async function handle(file) {
    if (!file) return;
    reset(); setState("scanning"); setMsg("Finding the page…");
    try {
      const src = URL.createObjectURL(file);
      const im = await loadImage(src);
      const { corners, found } = detectQuad(im);
      setCrop({ img: im, src, corners, auto: corners.map(c => [...c]), found });
      setState("crop");
    } catch {
      // detection failed: continue with the plain photo
      readImage(await shrinkImage(file));
    }
  }

  // Step 2: corners confirmed → straighten, clean up, then read
  async function confirmCrop() {
    setState("scanning"); setMsg("Straightening the page…");
    await new Promise(r => setTimeout(r, 30)); // let the spinner paint
    try {
      const canvas = warp(crop.img, crop.corners, 2000);
      if (clean) enhance(canvas);
      const out = await canvasToJpeg(canvas, 0.85);
      URL.revokeObjectURL(crop.src); setCrop(null);
      readImage(out);
    } catch (e) {
      setState("crop"); alert("Couldn't crop: " + e.message);
    }
  }

  async function readImage(small, again) {
    try {
      setImg(small);
      if (!again || !photoP.current) photoP.current = uploadPhoto(small.blob, "supplier-invoices").catch(() => null);
      setMsg("Reading the document…");
      if (!API_KEY) throw new Error("API key not configured");
      const j = await scanInvoice(small.b64);
      const r = { ...EMPTY(), ...j, lines: j.lines.length ? j.lines : EMPTY().lines };
      setRec(r); setState("review"); setMsg("");
    } catch (e) {
      setRec(EMPTY()); setState("error"); setMsg(navigator.onLine === false ? "No connection, so it could not be read. Try again when you have signal, or fill in the fields." : "Couldn't read it automatically: " + e.message + ". Try again, or fill in the fields.");
    }
  }

  const draft = rec ? normalise(rec) : null;
  const draftIssues = draft ? checkInvoice(draft, list) : [];

  async function save() {
    if (!draft.supplierName && !draft.invoiceNo) { alert("Add at least the supplier or the invoice number."); return; }
    setSaving(true);
    try {
      const photoUrl = photoP.current ? await photoP.current : null;
      // doubts were shown during review; once saved, the person has checked those fields
      const r = { ...draft, doubts: [], id: `INV-${Date.now()}`, createdAt: new Date().toISOString(), photoUrl: photoUrl || null };
      r.issues = checkInvoice(r, list);
      // re-read latest list before writing so two phones don't overwrite each other
      setList(l => [r, ...l]);
      putInvoice(r).catch(e => alert("Invoice not saved: " + e.message)); // queued offline, sent when signal returns
      const t = totalsOf(r);
      notify(`${isQuote(r) ? "QUOTE (DEVIS) RECORDED" : "INVOICE RECORDED"}
--------------------
Fournisseur: ${r.supplierName || "—"}
${isQuote(r) ? "Devis:  " : "Facture:"}     ${r.invoiceNo || "—"} · ${r.invoiceDate || "—"}
Quantité:    ${t.qty && (isBarite(r) || r.lines.length === 1) ? fmtQty(t.qty) + " " + t.unit : "—"}
Prix unit.:  ${t.avgPrice !== null && t.qty && (isBarite(r) || r.lines.length === 1) ? fmtMAD(t.avgPrice) : "—"}
Total TTC:   ${fmtMAD(t.ttc)}
Type:        ${catOf(r).long}${r.expenseLabel ? " - " + r.expenseLabel : ""}
Affectation: ${allocOf(r.allocation)?.long || "—"}
--------------------
${r.issues.length ? r.issues.length + " point(s) to review" : "Checks OK"}`);
      if (!photoUrl) alert("Saved, but the photo upload failed. Delete and rescan to attach it.");
      reset();
    } catch (e) { alert("Error saving: " + e.message); }
    finally { setSaving(false); }
  }

  async function pdf(r) { setBusy(r.id); try { await sharePdf(r); setCopied(r.id); setTimeout(() => setCopied(null), 4000); } catch (e) { alert("PDF failed: " + e.message); } finally { setBusy(null); } }
  async function del(id) { setList(l => l.filter(x => x.id !== id)); setConfirmDel(null); _fs.deleteDoc(invRef(id)).catch(() => {}); }
  async function setField(id, key, value) {
    setList(l => l.map(r => r.id === id ? { ...r, [key]: value } : r));
    _fs.setDoc(invRef(id), { rec: { [key]: value } }, { merge: true }).catch(() => {});
  }
  async function setAllocation(id, value) {
    setList(l => l.map(r => r.id === id ? { ...r, allocation: value } : r));
    _fs.setDoc(invRef(id), { rec: { allocation: value } }, { merge: true }).catch(() => {});
  }
  const sorted = [...list].sort(byDateDesc);

  // Month summary
  const now = new Date();
  const monthRecs = list.filter(r => !isQuote(r)).filter(r => { const d = parseDate(r.invoiceDate) || new Date(r.createdAt); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
  const bySupplier = {};
  monthRecs.filter(isBarite).forEach(r => { const k = r.supplierName || "—"; const t = totalsOf(r); bySupplier[k] = bySupplier[k] || { n: 0, qty: 0, ttc: 0, unit: t.unit }; bySupplier[k].n++; bySupplier[k].qty += t.qty; bySupplier[k].ttc += t.ttc || 0; });
  const mBar = monthRecs.filter(isBarite), mExp = monthRecs.filter(r => !isBarite(r));
  const mQty = mBar.reduce((a, r) => a + totalsOf(r).qty, 0), mTtc = mBar.reduce((a, r) => a + (totalsOf(r).ttc || 0), 0);
  const mExpTtc = mExp.reduce((a, r) => a + (totalsOf(r).ttc || 0), 0);

  const set = (k, v) => setRec(p => ({ ...p, [k]: v }));

  if (view === "dashboard") return <InvoiceDashboard list={list} onBack={() => setView("list")} />;

  return (
    <div style={{ animation: "fadeUp 0.3s ease" }}>
      <input ref={camRef} type="file" accept="image/*" capture="environment" onChange={e => { const f = e.target.files[0]; e.target.value = ""; handle(f); }} style={{ display: "none" }} />
      <input ref={upRef} type="file" accept="image/*" onChange={e => { const f = e.target.files[0]; e.target.value = ""; handle(f); }} style={{ display: "none" }} />

      {state === "idle" && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 18 }}>
            <button className="tap" onClick={() => camRef.current?.click()} style={{ background: `linear-gradient(145deg,${C.purple},#9a3fd0)`, border: "none", borderRadius: 16, padding: "17px 14px", color: "#000", fontWeight: 700, fontSize: 15, boxShadow: `0 6px 20px ${C.purple}45` }}><IL i="camera" size={19} gap={8}>Scan invoice</IL></button>
            <button className="tap" onClick={() => upRef.current?.click()} style={{ background: "rgba(255,255,255,0.06)", border: `0.5px solid ${C.borderStrong}`, borderRadius: 16, padding: "17px 14px", color: C.t1, fontWeight: 600, fontSize: 15 }}><IL i="image" size={19} gap={8}>Upload</IL></button>
          </div>
          <button onClick={() => { setRec(EMPTY()); setState("error"); setMsg("Manual entry"); }} style={{ width: "100%", background: "rgba(255,255,255,0.03)", border: `0.5px solid ${C.border}`, borderRadius: 14, padding: "12px", color: C.t3, fontSize: 13, marginBottom: 18 }}><IL i="edit" size={15} gap={8}>Enter manually instead</IL></button>
        </>
      )}

      {state === "crop" && crop && (
        <CropEditor src={crop.src} corners={crop.corners} found={crop.found} clean={clean} setClean={setClean}
          onChange={c => setCrop(p => ({ ...p, corners: c }))}
          onAuto={() => setCrop(p => ({ ...p, corners: p.auto.map(c => [...c]) }))}
          onCancel={reset} onConfirm={confirmCrop} />
      )}

      {state === "scanning" && (
        <Card style={{ padding: "16px 18px", marginBottom: 14, display: "flex", alignItems: "center", gap: 12 }}>
          <Spinner color={C.purple} />
          <div style={{ fontSize: 13, color: C.t1, fontWeight: 600 }}>{msg}</div>
        </Card>
      )}

      {(state === "review" || state === "error") && rec && (
        <Card accent={state === "review" ? C.purple : undefined} style={{ overflow: "visible", marginBottom: 18, animation: "scaleIn 0.22s ease" }}>
          {img && (
            <div style={{ position: "relative" }}>
              <img src={img.dataUrl} alt="invoice" onClick={() => window.open(img.dataUrl, "_blank")} style={{ width: "100%", maxHeight: 300, objectFit: "contain", background: "#fff", display: "block", borderRadius: "22px 22px 0 0" }} />
            </div>
          )}
          <div style={{ padding: "14px 18px 4px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ fontSize: 11, color: state === "review" ? C.purple : C.t3, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" }}>{state === "review" ? <IL i="check" size={13} gap={5} width={2.6}>{`${isQuote(rec) ? "Quote" : rec.docType === "bon" ? "Bon" : "Invoice"} read: check the figures`}</IL> : "Manual entry"}</div>
            <button onClick={reset} style={{ background: "rgba(255,255,255,0.05)", border: `0.5px solid ${C.border}`, borderRadius: 9, padding: "6px 11px", fontSize: 11, color: C.t2, fontWeight: 600 }}>Cancel</button>
          </div>
          {state === "error" && msg !== "Manual entry" && <div style={{ padding: "4px 18px", fontSize: 13, lineHeight: 1.5, color: C.accent }}>{msg}
            {img && <button className="tapSm" onClick={() => { setState("scanning"); readImage(img, true); }} style={{ display: "block", width: "100%", marginTop: 10, background: C.purple, border: "none", borderRadius: 12, padding: "13px", color: "#000", fontWeight: 700, fontSize: 14 }}>Read again</button>}</div>}

          <div style={{ padding: "10px 18px 0" }}><CategoryPicker value={rec.category} onChange={v => set("category", v)} /></div>
          <div style={{ padding: "10px 18px 0", display: "grid", gap: 10 }}>
            {!isBarite(rec) && <Field label="What is it" value={rec.expenseLabel} onChange={e => set("expenseLabel", e.target.value)} highlight={!!rec.expenseLabel} />}
            <div style={{ display: "flex", background: "rgba(255,255,255,0.05)", borderRadius: 11, padding: 3, border: `0.5px solid ${C.border}` }}>
              {[["invoice", "Facture"], ["bon", "Bon"], ["quote", "Devis"]].map(([id, label]) => {
                const on = (rec.docType || "invoice") === id;
                return <button key={id} onClick={() => set("docType", id)} style={{ flex: 1, background: on ? "rgba(255,255,255,0.16)" : "transparent", border: "none", borderRadius: 9, padding: "9px 6px", color: on ? C.t1 : C.t3, fontWeight: 700, fontSize: 12.5 }}>{label}</button>;
              })}
            </div>
          </div>
          <div style={{ padding: "12px 18px" }}><SummaryCard rec={{ ...draft, issues: draftIssues }} /></div>
          <Divider />
          <div style={{ padding: "14px 18px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            {FIELDS_TOP.map(([k, l]) => <Field key={k} label={l} value={rec[k]} onChange={e => set(k, e.target.value)} highlight={!!rec[k]} />)}
          </div>
          <div style={{ padding: "0 18px 12px" }}>
            <button onClick={() => setMore(m => !m)} style={{ background: "none", border: "none", color: C.t3, fontSize: 12, fontWeight: 600, padding: 0 }}><IL i={more ? "up" : "down"} size={13} gap={5}>{`${more ? "Hide" : "Show"} supplier and client details`}</IL></button>
            {more && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
              {FIELDS_MORE.map(([k, l]) => <Field key={k} label={l} value={rec[k]} onChange={e => set(k, e.target.value)} />)}
            </div>}
          </div>
          <Divider />
          <div style={{ padding: "14px 18px" }}>
            <div style={{ fontSize: 10, color: C.purple, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", marginBottom: 10 }}>Lines</div>
            <LinesEditor lines={rec.lines} onChange={l => set("lines", l)} />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 12 }}>
              <Field label="Total HT" value={rec.totalHT ?? ""} onChange={e => set("totalHT", e.target.value)} highlight />
              <Field label="TVA" value={rec.tva ?? ""} onChange={e => set("tva", e.target.value)} />
              <Field label="Total TTC" value={rec.totalTTC ?? ""} onChange={e => set("totalTTC", e.target.value)} highlight />
            </div>
            <div style={{ fontSize: 10, fontWeight: 700, color: C.t4, letterSpacing: "0.07em", textTransform: "uppercase", margin: "14px 0 6px 2px" }}>Allocation</div>
            <AllocPicker value={rec.allocation} onChange={v => set("allocation", v)} />
            <div style={{ marginTop: 12 }}><Field label="Notes" value={rec.notes} onChange={e => set("notes", e.target.value)} placeholder="Optional" /></div>
          </div>
          <div style={{ padding: "4px 18px 18px" }}>
            <button className="tap" onClick={save} disabled={saving} style={{ width: "100%", background: saving ? "rgba(255,255,255,0.05)" : `linear-gradient(145deg,${C.green},#25a145)`, border: "none", borderRadius: 14, padding: "16px", color: saving ? C.t3 : "#000", fontWeight: 700, fontSize: 15, display: "flex", alignItems: "center", justifyContent: "center", gap: 10, boxShadow: saving ? "none" : `0 6px 20px ${C.green}38` }}>
              {saving ? <><Spinner size={16} color={C.t3} /> Saving…</> : <><Icon name="check" size={18} width={2.6} />Save</>}
            </button>
          </div>
        </Card>
      )}

      {/* Month summary */}
      {loaded && list.length > 0 && state === "idle" && (
        <Card tap onClick={() => setView("dashboard")} style={{ padding: "14px 18px", marginBottom: 14, cursor: "pointer" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <div style={{ fontSize: 10, color: C.t4, letterSpacing: "0.1em", textTransform: "uppercase", fontWeight: 600 }}>{now.toLocaleString("en-GB", { month: "long", year: "numeric" })}</div>
            <div style={{ fontSize: 12, color: C.purple, fontWeight: 700 }}>Dashboard ›</div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: Object.keys(bySupplier).length ? 12 : 0 }}>
            <Stat label="Barite (T)" value={fmtQty(Math.round(mQty * 1000) / 1000)} />
            <Stat label="Barite MAD" value={fmtQty(Math.round(mTtc))} color={C.green} />
            <Stat label="Expenses MAD" value={fmtQty(Math.round(mExpTtc))} color={C.accent} />
          </div>
          {Object.entries(bySupplier).sort((a, b) => b[1].ttc - a[1].ttc).map(([k, v]) => (
            <div key={k} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: C.t2, padding: "6px 0", borderTop: `0.5px solid ${C.border}` }}>
              <span style={{ fontWeight: 600 }}>{k} <span style={{ color: C.t4, fontWeight: 400 }}>· {v.n}</span></span>
              <span>{fmtQty(v.qty)} {v.unit} · {fmtQty(Math.round(v.ttc))} MAD</span>
            </div>
          ))}
        </Card>
      )}

      {/* Records */}
      {state === "idle" && sorted.map(r => {
        const t = totalsOf(r), isOpen = open[r.id], n = (r.issues || []).length;
        return (
          <Card key={r.id} style={{ marginBottom: 10 }}>
            <div onClick={() => setOpen(o => ({ ...o, [r.id]: !o[r.id] }))} style={{ padding: "14px 16px", cursor: "pointer" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <Pill label={isBarite(r) ? (isQuote(r) ? "Barite" : "INVOICE") : catOf(r).label} color={catOf(r).color} small />
                  {r.docType === "bon" && <Pill label="BON" color={C.t3} small />}
                  {isQuote(r) && <Pill label="DEVIS" color={C.blue || "#64D2FF"} small />}
                  {n ? <Pill label={`${n} to review`} color={C.accent} small /> : <Pill label="checked" color={C.green} small />}
                  {allocOf(r.allocation) && <Pill label={allocOf(r.allocation).label} color={allocOf(r.allocation).color} small />}
                </div>
                <span style={{ fontSize: 11, color: C.t4 }}>{r.invoiceDate || new Date(r.createdAt).toLocaleDateString("en-GB")}</span>
              </div>
              <div style={{ fontSize: 14, color: C.t1, fontWeight: 600 }}>{r.supplierName || "—"}{isBarite(r) ? ` · N° ${r.invoiceNo || "—"}` : r.expenseLabel ? ` · ${r.expenseLabel}` : ""}</div>
              <div style={{ fontSize: 12, color: C.t3, marginTop: 2 }}>{t.qty && (isBarite(r) || r.lines?.length === 1) ? `${fmtQty(t.qty)} ${t.unit} · ` : ""}{t.avgPrice !== null && t.qty && (isBarite(r) || (t.unit && r.lines?.length === 1)) ? `${fmtQty(Math.round(t.avgPrice * 100) / 100)}/${t.unit} · ` : ""}<span style={{ color: C.green, fontWeight: 600 }}>{fmtMAD(t.ttc)}</span></div>
            </div>
            {isOpen && (
              <div style={{ padding: "0 16px 14px", animation: "fadeUp 0.2s ease" }}>
                <Divider style={{ marginBottom: 12 }} />
                <SummaryCard rec={r} />
                {isQuote(r) && <button className="tapSm" onClick={() => setField(r.id, "docType", "invoice")} style={{ width: "100%", marginTop: 12, background: "rgba(255,255,255,0.04)", border: `0.5px solid ${C.border}`, borderRadius: 11, padding: "12px", color: C.t1, fontWeight: 700, fontSize: 12.5 }}>Count as invoice</button>}
                <div style={{ fontSize: 10, fontWeight: 700, color: C.t4, letterSpacing: "0.07em", textTransform: "uppercase", margin: "14px 0 6px 2px" }}>Type</div>
                <CategoryPicker value={r.category} onChange={v => setField(r.id, "category", v)} />
                <div style={{ fontSize: 10, fontWeight: 700, color: C.t4, letterSpacing: "0.07em", textTransform: "uppercase", margin: "14px 0 6px 2px" }}>Allocation</div>
                <AllocPicker value={r.allocation} onChange={v => setAllocation(r.id, v)} />
                <div style={{ display: "grid", gridTemplateColumns: r.photoUrl ? "1fr 1fr 0.8fr" : "1fr 0.8fr", gap: 8, marginTop: 12 }}>
                  <button className="tapSm" onClick={() => pdf(r)} disabled={busy === r.id} style={{ background: `${C.purple}18`, border: `0.5px solid ${C.purple}40`, borderRadius: 11, padding: "11px", color: C.purple, fontWeight: 700, fontSize: 12 }}>{busy === r.id ? "Building…" : <IL i="file" size={14} gap={6}>PDF</IL>}</button>
                  {r.photoUrl && <button className="tapSm" onClick={() => window.open(r.photoUrl, "_blank")} style={{ background: "rgba(255,255,255,0.04)", border: `0.5px solid ${C.border}`, borderRadius: 11, padding: "11px", color: C.t2, fontWeight: 600, fontSize: 12 }}><IL i="image" size={14} gap={6}>Photo</IL></button>}
                  {confirmDel === r.id
                    ? <button className="tapSm" onClick={() => del(r.id)} style={{ background: C.red, border: "none", borderRadius: 11, padding: "11px", color: "#fff", fontWeight: 700, fontSize: 12 }}>Confirm?</button>
                    : <button className="tapSm" onClick={() => setConfirmDel(r.id)} style={{ background: "rgba(255,69,58,0.08)", border: "0.5px solid rgba(255,69,58,0.25)", borderRadius: 11, padding: "11px", color: C.red, fontWeight: 600, fontSize: 12 }}>Delete</button>}
                </div>
                {copied === r.id && <div style={{ fontSize: 12, color: C.green, marginTop: 8, textAlign: "center" }}><IL i="check" size={14} width={2.6}>Message for Arun copied, paste it with the PDF</IL></div>}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

function EMPTY() {
  return {
    supplierName: "", supplierDetails: "", supplierAddress: "", supplierTaxStatus: "", supplierICE: "", supplierCNSS: "", supplierPhone: "",
    invoiceNo: "", invoiceDate: "", place: "", clientName: "", clientICE: "", currency: "MAD",
    category: "barite", docType: "invoice", expenseLabel: "", doubts: [],
    lines: [{ designation: "", quantity: "", unit: "T", unitPrice: "", priceBasis: "HT", lineTotal: "" }],
    totalHT: "", tva: "", totalTTC: "", amountInWords: "", notes: "", allocation: "",
  };
}
