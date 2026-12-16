// Nkob jig plant → FOB cost model. All money in MAD internally; per tonne of concentrate unless noted.

export const DEFAULTS = {
  ore: 370,        // MAD / t feed, ex-mine
  log1: 120,       // MAD / t feed, mine → Nkob
  rec: 0.67,       // recovery, t concentrate / t feed
  loss: 0.02,      // fines / moisture lost, share of feed
  jig: 80,         // MAD / t feed, jigging cost on feed tonnage
  log2: 180,       // MAD / t conc, Nkob → port
  port: 70,        // MAD / t conc, port fees
  other: 0,        // MAD / t conc, overheads, analysis, bagging…
  tail: 40,        // USD / t tailings, EXW Nkob (≈70 FOB − 20 logistics − 7 port, rounded down)
  sale: 98,        // USD / t conc, FOB sale price
  fx: 10,          // MAD per USD
  feedMonth: 3000, // t feed per month
  port_name: 'Agadir',
  sg: 4.1,        // density of the barite bought (S.G.)
  target: 10,      // USD / t concentrate, margin we want
};

// which inputs are still assumptions to confirm
export const ASSUMED = { jig: true, port: true, loss: true, other: false };

export function compute(p) {
  const R = Math.max(0.01, p.rec);
  const feed = 1 / R;                                  // t feed per t conc
  const tailT = Math.max(0, 1 - R - p.loss) / R;       // t tailings per t conc
  const tailMAD = p.tail * p.fx;
  const lines = [
    { k: 'ore',   label: 'Feedstock ex-mine',   v: p.ore * feed,  basis: 'feed' },
    { k: 'log1',  label: 'Mine → Nkob',          v: p.log1 * feed, basis: 'feed' },
    { k: 'jig',   label: 'Jigging',              v: p.jig * feed,  basis: 'feed' },
    { k: 'log2',  label: 'Nkob → ' + p.port_name, v: p.log2,        basis: 'conc' },
    { k: 'port',  label: 'Port fees',            v: p.port,        basis: 'conc' },
  ];
  if (p.other) lines.push({ k: 'other', label: 'Other costs', v: p.other, basis: 'conc' });
  const gross = lines.reduce((a, x) => a + x.v, 0);
  const credit = tailT * tailMAD;
  const fob = gross - credit;
  const saleMAD = p.sale * p.fx;
  const margin = saleMAD - fob;
  // break-even recovery: sale = (A − T(1−loss))/R + T + K
  const A = p.ore + p.log1 + p.jig, K = p.log2 + p.port + (p.other || 0), T = tailMAD;
  const den = saleMAD - T - K;
  const beRec = den > 0 ? (A - T * (1 - p.loss)) / den : null;
  const concMonth = p.feedMonth * R;
  return {
    feed, tailT, lines, gross, credit, fob, saleMAD, margin,
    marginPct: saleMAD ? margin / saleMAD : 0,
    beRec: beRec != null && beRec > 0 && beRec < 1 ? beRec : beRec,
    concMonth, tailMonth: p.feedMonth * Math.max(0, 1 - R - p.loss),
    profitMonth: concMonth * margin,
    maxOre: (saleMAD - K + T * tailT) * R - p.log1 - p.jig, // max feed price to break even at this recovery
  };
}

export const fobAt = (p, R) => compute({ ...p, rec: R }).fob;

// per-mine inputs; everything else is shared by the plant / market
export const MINE_KEYS = ['ore', 'log1', 'rec', 'loss', 'feedMonth'];
export const pickMine = (p) => Object.fromEntries(MINE_KEYS.map((k) => [k, p[k]]));
export const pickShared = (p) => Object.fromEntries(Object.keys(DEFAULTS).filter((k) => !MINE_KEYS.includes(k)).map((k) => [k, p[k]]));

// Blend of several mines, weighted by monthly feed (equal weights if no tonnage given).
export function computeBlend(shared, mines) {
  if (!mines.length) return null;
  const anyFeed = mines.some((m) => m.v.feedMonth > 0);
  const rs = mines.map((m) => {
    const p = { ...shared, ...m.v, feedMonth: anyFeed ? m.v.feedMonth : 1000 };
    return { m, p, c: compute(p) };
  });
  const conc = rs.reduce((a, x) => a + x.c.concMonth, 0) || 1;
  const feedT = rs.reduce((a, x) => a + x.p.feedMonth, 0) || 1;
  const w = (f) => rs.reduce((a, x) => a + f(x) * x.c.concMonth, 0) / conc;  // per t conc
  const wf = (f) => rs.reduce((a, x) => a + f(x) * x.p.feedMonth, 0) / feedT; // per t feed
  const base = rs[0].c;
  const lines = base.lines.map((l, i) => ({ ...l, v: w((x) => x.c.lines[i].v) }));
  const gross = w((x) => x.c.gross), credit = w((x) => x.c.credit), fob = gross - credit;
  const saleMAD = shared.sale * shared.fx, margin = saleMAD - fob;
  const tailMonth = rs.reduce((a, x) => a + x.c.tailMonth, 0);
  const p = { ...shared, ore: wf((x) => x.p.ore), log1: wf((x) => x.p.log1), loss: wf((x) => x.p.loss), rec: conc / feedT, feedMonth: anyFeed ? feedT : 0 };
  return {
    blend: true, p, rows: rs,
    feed: feedT / conc, tailT: tailMonth / conc, lines, gross, credit, fob, saleMAD, margin,
    marginPct: saleMAD ? margin / saleMAD : 0, beRec: null, maxOre: null,
    concMonth: anyFeed ? conc : 0, tailMonth: anyFeed ? tailMonth : 0, profitMonth: anyFeed ? conc * margin : 0,
    inProfit: rs.filter((x) => x.c.margin >= 0).length,
  };
}

// highest rock price (MAD/t feed) that still leaves `marginMAD` per t concentrate
export function maxOreFor(p, marginMAD) {
  const R = Math.max(0.01, p.rec), tailT = Math.max(0, 1 - R - p.loss) / R;
  const K = p.log2 + p.port + (p.other || 0);
  return (p.sale * p.fx - marginMAD - K + p.tail * p.fx * tailT) * R - p.log1 - p.jig;
}

// Average of saved estimates, each with its own full inputs, weighted by concentrate produced.
export function blendFull(list) {
  if (!list.length) return null;
  const anyFeed = list.some((p) => p.feedMonth > 0);
  const rs = list.map((p0) => { const p = { ...p0, feedMonth: anyFeed ? p0.feedMonth : 1000 }; return { p, c: compute(p) }; });
  const conc = rs.reduce((a, x) => a + x.c.concMonth, 0) || 1;
  const feedT = rs.reduce((a, x) => a + x.p.feedMonth, 0) || 1;
  const w = (f) => rs.reduce((a, x) => a + f(x) * x.c.concMonth, 0) / conc;
  const keys = ['ore', 'log1', 'jig', 'log2', 'port', 'other', 'tail', 'sale', 'fx', 'loss'];
  const p = { ...rs[0].p, ...Object.fromEntries(keys.map((k) => [k, rs.reduce((a, x) => a + (x.p[k] || 0) * x.p.feedMonth, 0) / feedT])), rec: conc / feedT, feedMonth: anyFeed ? feedT : 0 };
  const lines = ['ore', 'log1', 'jig', 'log2', 'port', 'other'].map((k) => {
    const v = w((x) => (x.c.lines.find((l) => l.k === k) || { v: 0 }).v);
    const l = rs[0].c.lines.find((q) => q.k === k) || { k, label: 'Other costs', basis: 'conc' };
    return { ...l, v };
  }).filter((l) => l.v || l.k !== 'other');
  const gross = w((x) => x.c.gross), credit = w((x) => x.c.credit), fob = gross - credit;
  const saleMAD = w((x) => x.c.saleMAD), margin = saleMAD - fob;
  const tailMonth = rs.reduce((a, x) => a + x.c.tailMonth, 0);
  return { blend: true, p, feed: feedT / conc, tailT: tailMonth / conc, lines, gross, credit, fob, saleMAD, margin,
    marginPct: saleMAD ? margin / saleMAD : 0, concMonth: anyFeed ? conc : 0, tailMonth: anyFeed ? tailMonth : 0,
    profitMonth: anyFeed ? conc * margin : 0, inProfit: rs.filter((x) => x.c.margin >= 0).length };
}
