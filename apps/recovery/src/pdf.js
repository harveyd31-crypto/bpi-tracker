// One-page A4 PDF of a mine's FOB cost calculation, and sharing it.
import { jsPDF } from 'jspdf';
import { compute } from './model.js';

const NAVY = [11, 22, 40], INK = [20, 24, 30], MUTE = [110, 118, 128], LINE = [222, 226, 232], GREEN = [22, 150, 100], RED = [200, 60, 60], AMBER = [190, 130, 20];
const n0 = (v) => Math.round(v).toLocaleString('en-US');
const n1 = (v) => (Math.round(v * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const sg = (v, f) => (v > 0.0001 ? '+' : v < -0.0001 ? '-' : '') + f(Math.abs(v));
const pc = (x) => (Math.round(x * 1000) / 10) + '%';

async function logoData() {
  try {
    const b = await (await fetch('/icon-192.png?v=4')).blob();
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
  } catch { return null; }
}

export async function buildPdf(mine) {
  const p = { sg: 4.1, ...mine.p }, r = compute(p), fx = p.fx, port = p.port_name || 'Agadir';
  const L = Object.fromEntries(r.lines.map((l) => [l.k, l.v]));
  const exw = L.ore + L.log1 + L.jig - r.credit;
  const Tq = Math.max(0, 1 - p.rec - p.loss);
  const mFeed = r.margin * p.rec;               // margin per tonne of barite bought
  const mCol = mFeed >= 0 ? GREEN : RED;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 16;
  let y = 0;

  // header
  doc.setFillColor(...NAVY); doc.rect(0, 0, W, 30, 'F');
  const logo = await logoData();
  if (logo) doc.addImage(logo, 'PNG', M, 7, 16, 16);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(17);
  doc.text(mine.name || 'Mine', M + 22, 15);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(170, 190, 215);
  doc.text(`FOB cost estimate · Nkob jig plant · FOB ${port}`, M + 22, 21);
  const date = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  doc.text('Barite Processing International', W - M, 15, { align: 'right' });
  doc.text(date, W - M, 21, { align: 'right' });
  y = 38;

  const box = (x, w, h, label, big, sub, color, fill) => {
    doc.setDrawColor(...LINE); doc.setFillColor(...(fill || [247, 249, 251])); doc.roundedRect(x, y, w, h, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...MUTE); doc.text(label, x + 5, y + 7);
    doc.setFontSize(h > 26 ? 24 : 17); doc.setTextColor(...(color || INK)); doc.text(big, x + 5, y + (h > 26 ? 19 : 15.5));
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTE); doc.text(sub, x + 5, y + h - 4.5);
  };
  const half = (W - 2 * M - 5) / 2;
  // the two key inputs
  box(M, half, 30, 'FEED COST · BARITE EX-MINE', `${n0(p.ore)} MAD/t`, `${n1(p.ore / fx)} USD/t · truck to Nkob ${n0(p.log1)} MAD/t`, INK, [236, 243, 252]);
  box(M + half + 5, half, 30, 'DENSITY OF THE BARITE', `S.G. ${(+p.sg).toFixed(2)}`, `Recovery ${pc(p.rec)} at the Nkob jig`, INK, [236, 243, 252]);
  y += 35;
  // results
  box(M, half, 24, `FOB COST · ${port.toUpperCase()}`, `${n0(r.fob)} MAD/t`, `${n1(r.fob / fx)} USD/t of concentrate`);
  box(M + half + 5, half, 24, 'MARGIN PER TONNE OF BARITE', `${sg(mFeed, n0)} MAD/t`, `${sg(mFeed / fx, n1)} USD · sale ${n1(p.sale)} USD/t FOB`, mCol);
  y += 33;

  // breakdown
  const cX = [M, M + 62, W - M];
  doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK); doc.text('How the FOB cost is built', M, y);
  doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTE); doc.text('MAD per tonne of concentrate', W - M, y, { align: 'right' });
  y += 3; doc.setDrawColor(...LINE); doc.line(M, y, W - M, y); y += 6;
  const section = (t) => { doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(40, 90, 150); doc.text(t, M, y); y += 5.5; };
  const row = (item, calc, v, o = {}) => {
    doc.setFontSize(10); doc.setFont('helvetica', o.bold ? 'bold' : 'normal'); doc.setTextColor(...(o.color || INK)); doc.text(item, cX[0], y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTE); doc.text(calc || '', cX[1], y);
    if (v != null) { doc.setFontSize(10); doc.setFont('helvetica', o.bold ? 'bold' : 'normal'); doc.setTextColor(...(o.color || INK)); doc.text(o.txt || (o.signed ? sg(v, n0) : n0(v)), cX[2], y, { align: 'right' }); }
    y += 2.6; doc.setDrawColor(...(o.strong ? INK : [236, 238, 242])); doc.line(M, y, W - M, y); y += 4.6;
  };
  const f = r.feed.toFixed(2);
  section('1 · THE MINE');
  row('Barite price', `${n0(p.ore)} MAD/t x ${f} t of barite`, L.ore);
  row('Truck to Nkob', `${n0(p.log1)} MAD/t x ${f} t`, L.log1);
  section('2 · JIGGING IN NKOB');
  row('Jigging cost', `${n0(p.jig)} MAD/t x ${f} t`, L.jig);
  row('Tailings sold EXW Nkob', `${r.tailT.toFixed(2)} t x ${n1(p.tail)} USD (${n0(p.tail * fx)} MAD)`, -r.credit, { color: GREEN, signed: true });
  row('Cost at Nkob (EXW)', '', exw, { bold: true, strong: true });
  row('Truck to ' + port, `${n0(p.log2)} MAD/t`, L.log2);
  section('3 · PORT');
  row('Port fees', `${n0(p.port)} MAD/t`, L.port);
  if (L.other) row('Other costs', `${n0(p.other)} MAD/t`, L.other);
  row(`FOB cost ${port}`, `${n1(r.fob / fx)} USD/t`, r.fob, { bold: true, strong: true });
  y += 2;
  row('Sale price FOB', `${n1(p.sale)} USD/t x ${n1(fx)}`, r.saleMAD);
  row('Margin per tonne of barite', `(${n0(r.saleMAD)} - ${n0(r.fob)}) x ${pc(p.rec)} recovery`, mFeed, { bold: true, color: mCol, signed: true, strong: true });
  y += 4;

  // assumptions
  const items = [
    ['Recovery', `${pc(p.rec)} · ${f} t of barite for 1 t of concentrate`],
    ['Tailings', `${pc(Tq)} of the feed, sold at ${n1(p.tail)} USD/t EXW Nkob`],
    ['Dust lost', `${pc(p.loss)} of the feed, not sold`],
    ['Density', `S.G. ${(+p.sg).toFixed(2)}`],
    ['Sale price', `${n1(p.sale)} USD/t FOB ${port}`],
    ['Exchange rate', `1 USD = ${n1(fx)} MAD`],
  ];
  const bh = 10 + items.length * 5.6;
  doc.setFillColor(247, 249, 251); doc.setDrawColor(...LINE); doc.roundedRect(M, y, W - 2 * M, bh, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...MUTE); doc.text('ASSUMPTIONS', M + 5, y + 7);
  let yy = y + 13;
  items.forEach(([k, v]) => { doc.setFontSize(9.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK); doc.text(k, M + 5, yy); doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 66, 74); doc.text(v, M + 38, yy); yy += 5.6; });
  y += bh + 6;

  // formula, one block
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...MUTE); doc.text('FORMULA', M, y); y += 5;
  doc.setFont('courier', 'normal'); doc.setFontSize(7.8); doc.setTextColor(...INK);
  doc.text('FOB = (Barite + Truck + Jigging - Tailings% x Tailings price) / Recovery + Truck to port + Port fees', M, y); y += 5;
  doc.text(`    = (${n0(p.ore)} + ${n0(p.log1)} + ${n0(p.jig)} - ${pc(Tq)} x ${n0(p.tail * fx)}) / ${pc(p.rec)} + ${n0(p.log2)} + ${n0(p.port)}${p.other ? ' + ' + n0(p.other) : ''} = ${n0(r.fob)} MAD/t`, M, y); y += 5;
  doc.text(`Margin per t of barite = (Sale - FOB) x Recovery = ${sg(mFeed, n0)} MAD/t`, M, y);

  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTE);
  doc.text('Recovery app · Barite Processing International', W / 2, 288, { align: 'center' });

  const file = `FOB ${mine.name || 'mine'} ${new Date().toISOString().slice(0, 10)}.pdf`.replace(/[\\/:*?"<>|]/g, '-');
  return { blob: doc.output('blob'), file,
    summary: `${mine.name}: feed cost ${n0(p.ore)} MAD/t, density ${(+p.sg).toFixed(2)}. FOB cost ${n0(r.fob)} MAD/t (${n1(r.fob / fx)} USD) ${port}. Margin ${sg(mFeed, n0)} MAD per t of barite.` };
}

// Share sheet with the PDF (WhatsApp, Mail…); falls back to download.
export async function sharePdf(mine) {
  const { blob, file, summary } = await buildPdf(mine);
  const f = new File([blob], file, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    try { await navigator.share({ files: [f], title: file.replace('.pdf', ''), text: summary }); return 'shared'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = file; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
export const canShareFiles = () => { try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] })); } catch { return false; } };
// desktop fallback: download the PDF, then open the mail / WhatsApp draft so it can be attached
export async function emailPdf(mine) {
  const { summary } = await buildPdf(mine);
  await sharePdf(mine);
  location.href = `mailto:?subject=${encodeURIComponent('FOB cost · ' + mine.name)}&body=${encodeURIComponent(summary + '\n\nPDF attached.')}`;
}
export async function whatsappPdf(mine) {
  const { summary } = await buildPdf(mine);
  await sharePdf(mine);
  window.open('https://web.whatsapp.com/send?text=' + encodeURIComponent(summary), '_blank');
}
