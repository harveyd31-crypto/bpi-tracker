// One-page A4 PDF of a mine's FOB cost calculation, and sharing it.
import { jsPDF } from 'jspdf';
import { compute, maxOreFor } from './model.js';

const NAVY = [11, 22, 40], INK = [20, 24, 30], MUTE = [110, 118, 128], LINE = [222, 226, 232], GREEN = [22, 150, 100], RED = [200, 60, 60], AMBER = [190, 130, 20];
const n0 = (v) => Math.round(v).toLocaleString('en-US');
const n1 = (v) => (Math.round(v * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const sg = (v, f) => (v > 0.0001 ? '+' : v < -0.0001 ? '-' : '') + f(Math.abs(v));
const pc = (x) => (Math.round(x * 1000) / 10) + '%';

async function logoData() {
  try {
    const b = await (await fetch('/icon-192.png?v=3')).blob();
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
  } catch { return null; }
}

export async function buildPdf(mine) {
  const p = mine.p, r = compute(p), fx = p.fx, port = p.port_name || 'Agadir';
  const L = Object.fromEntries(r.lines.map((l) => [l.k, l.v]));
  const exw = L.ore + L.log1 + L.jig - r.credit;
  const Tq = Math.max(0, 1 - p.rec - p.loss);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 16;
  let y = 0;

  // header band
  doc.setFillColor(...NAVY); doc.rect(0, 0, W, 34, 'F');
  const logo = await logoData();
  if (logo) doc.addImage(logo, 'PNG', M, 8, 18, 18);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(17);
  doc.text(mine.name || 'Mine', M + 24, 16);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(170, 190, 215);
  doc.text(`FOB cost estimate · Nkob jig plant · FOB ${port}`, M + 24, 22);
  const date = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  doc.text(`${date} · 1 USD = ${n1(fx)} MAD`, W - M, 22, { align: 'right' });
  doc.text('Barite Processing International', W - M, 16, { align: 'right' });
  y = 44;

  // key figures
  const boxes = [
    ['FOB COST', `${n0(r.fob)} MAD/t`, `${n1(r.fob / fx)} USD/t`, INK],
    ['SALE PRICE', `${n0(r.saleMAD)} MAD/t`, `${n1(p.sale)} USD/t`, INK],
    ['MARGIN / T BARITE', `${sg(r.margin * p.rec, n0)} MAD/t`, `${sg(r.margin * p.rec / fx, n1)} USD · ${sg(r.margin, n0)} MAD per t conc.`, r.margin >= 5 * fx ? GREEN : r.margin >= 0 ? AMBER : RED],
  ];
  const bw = (W - 2 * M - 8) / 3;
  boxes.forEach(([l, a, b, c], i) => {
    const x = M + i * (bw + 4);
    doc.setDrawColor(...LINE); doc.setFillColor(247, 249, 251); doc.roundedRect(x, y, bw, 24, 2, 2, 'FD');
    doc.setFontSize(7.5); doc.setTextColor(...MUTE); doc.setFont('helvetica', 'bold'); doc.text(l, x + 4, y + 6);
    doc.setFontSize(14); doc.setTextColor(...c); doc.text(a, x + 4, y + 14);
    doc.setFontSize(8.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTE); doc.text(b, x + 4, y + 20);
  });
  y += 32;

  // breakdown table
  const cols = [M, M + 70, W - M - 38, W - M];
  const head = () => {
    doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...MUTE);
    doc.text('ITEM', cols[0], y); doc.text('INPUT', cols[1], y); doc.text('MAD / t conc.', cols[2], y, { align: 'right' }); doc.text('USD / t conc.', cols[3], y, { align: 'right' });
    y += 2.5; doc.setDrawColor(...LINE); doc.line(M, y, W - M, y); y += 5;
  };
  const section = (t) => { doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(40, 90, 150); doc.text(t, M, y); y += 5.5; };
  const row = (item, input, mad, opt = {}) => {
    doc.setFontSize(9.5); doc.setFont('helvetica', opt.bold ? 'bold' : 'normal'); doc.setTextColor(...(opt.color || INK));
    doc.text(item, cols[0], y);
    doc.setTextColor(...MUTE); doc.setFont('helvetica', 'normal'); doc.text(input || '', cols[1], y);
    if (mad != null) {
      doc.setFont('helvetica', opt.bold ? 'bold' : 'normal'); doc.setTextColor(...(opt.color || INK));
      doc.text(opt.signed ? sg(mad, n0) : n0(mad), cols[2], y, { align: 'right' });
      doc.text(opt.signed ? sg(mad / fx, n1) : n1(mad / fx), cols[3], y, { align: 'right' });
    }
    y += 2.6; doc.setDrawColor(238, 240, 244); doc.line(M, y, W - M, y); y += 4.4;
  };
  const total = (item, mad, color) => {
    doc.setDrawColor(...INK); doc.line(M, y - 4.4, W - M, y - 4.4);
    row(item, '', mad, { bold: true, color, signed: item.startsWith('Margin') });
  };

  doc.setFontSize(10); doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK); doc.text('Cost breakdown', M, y); y += 6;
  head();
  section('1 · THE MINE');
  row('Barite price', `${n0(p.ore)} MAD/t × ${r.feed.toFixed(2)} t`, L.ore);
  row('Truck to Nkob', `${n0(p.log1)} MAD/t × ${r.feed.toFixed(2)} t`, L.log1);
  section('2 · JIGGING IN NKOB');
  row('Recovery', `${pc(p.rec)} · ${r.feed.toFixed(2)} t barite per t conc.`, null);
  row('Dust lost', pc(p.loss), null);
  row('Jigging cost', `${n0(p.jig)} MAD/t × ${r.feed.toFixed(2)} t`, L.jig);
  row('Tailings sold (EXW Nkob)', `${r.tailT.toFixed(2)} t × ${n1(p.tail)} USD`, -r.credit, { color: GREEN, signed: true });
  total('Cost at Nkob (EXW)', exw);
  row('Truck to ' + port, `${n0(p.log2)} MAD/t conc.`, L.log2);
  section('3 · PORT');
  row('Port fees', `${n0(p.port)} MAD/t conc.`, L.port);
  if (L.other) row('Other costs', `${n0(p.other)} MAD/t conc.`, L.other);
  total('FOB cost', r.fob);
  row('Sale price FOB', `${n1(p.sale)} USD/t`, r.saleMAD);
  total('Margin per t concentrate', r.margin, r.margin >= 0 ? GREEN : RED);
  row('Margin per t barite', `x ${pc(p.rec)} recovery`, r.margin * p.rec, { bold: true, color: r.margin >= 0 ? GREEN : RED, signed: true });
  y += 2;

  // volumes + decisions, two columns
  const colW = (W - 2 * M - 6) / 2, x2 = M + colW + 6, y0 = y;
  const kv = (x, k, v) => { doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTE); doc.text(k, x, y); doc.setTextColor(...INK); doc.setFont('helvetica', 'bold'); doc.text(v, x + colW, y, { align: 'right' }); y += 5.6; };
  doc.setFontSize(10); doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK);
  doc.text('Per 100 t of barite', M, y); doc.text('Limits', x2, y); y += 6.5;
  kv(M, 'Concentrate', `${n1(100 * p.rec)} t`);
  kv(M, 'Tailings sold', `${n1(100 * Tq)} t`);
  kv(M, 'Dust lost', `${n1(100 * p.loss)} t`);
  if (p.feedMonth > 0) { kv(M, `Month · ${n0(p.feedMonth)} t barite`, `${n0(r.concMonth)} t conc.`); kv(M, 'Margin per month', `${sg(r.profitMonth, n0)} MAD`); }
  const yL = y; y = y0 + 6.5;
  const be = r.beRec;
  kv(x2, 'Max barite price, break-even', `${n0(maxOreFor(p, 0))} MAD/t`);
  kv(x2, 'Max barite price, +10 USD/t', `${n0(maxOreFor(p, 10 * fx))} MAD/t`);
  kv(x2, 'Recovery to break even', be == null || be >= 1 ? 'not reachable' : be <= 0 ? 'any' : pc(be));
  kv(x2, 'Sale price to break even', `${n1(r.fob / fx)} USD/t`);
  y = Math.max(y, yL) + 4;

  // formula
  doc.setFillColor(247, 249, 251); doc.setDrawColor(...LINE); doc.roundedRect(M, y, W - 2 * M, 30, 2, 2, 'FD');
  doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(...MUTE); doc.text('HOW IT IS CALCULATED', M + 4, y + 6);
  doc.setFont('courier', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...INK);
  doc.text('FOB = (Barite + Truck + Jig - Tailings% x Tailings price) / Recovery + Truck to port + Port fees', M + 4, y + 12);
  doc.text(`    = (${n0(p.ore)} + ${n0(p.log1)} + ${n0(p.jig)} - ${pc(Tq)} x ${n0(p.tail * fx)}) / ${pc(p.rec)} + ${n0(p.log2)} + ${n0(p.port)}${p.other ? ' + ' + n0(p.other) : ''}`, M + 4, y + 18);
  doc.text(`    = ${n0(r.fob)} MAD/t   (Tailings% = 100% - Recovery - Dust lost)`, M + 4, y + 24);

  // footer
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTE);
  doc.text('Estimate from the Recovery app · bpi-recovery.vercel.app · figures per tonne of concentrate unless stated', W / 2, 288, { align: 'center' });

  const file = `FOB ${mine.name || 'mine'} ${new Date().toISOString().slice(0, 10)}.pdf`.replace(/[\\/:*?"<>|]/g, '-');
  return { blob: doc.output('blob'), file, summary: `${mine.name}: margin ${sg(r.margin * p.rec, n0)} MAD per t of barite (${sg(r.margin, n0)} MAD per t of concentrate). FOB cost ${n0(r.fob)} MAD/t, sale ${n1(p.sale)} USD FOB ${port}.` };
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
