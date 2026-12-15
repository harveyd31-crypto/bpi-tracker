// Nkob jig plant → FOB cost model. All money in MAD internally; per tonne of concentrate unless noted.

export const DEFAULTS = {
  ore: 380,        // MAD / t feed, ex-mine
  log1: 120,       // MAD / t feed, mine → Nkob
  rec: 0.67,       // recovery, t concentrate / t feed
  loss: 0.02,      // fines / moisture lost, share of feed
  jig: 80,         // MAD / t feed, jigging cost on feed tonnage
  log2: 220,       // MAD / t conc, Nkob → port
  port: 60,        // MAD / t conc, port fees
  other: 0,        // MAD / t conc, overheads, analysis, bagging…
  tail: 45,        // USD / t tailings, EXW plant
  sale: 98,        // USD / t conc, FOB sale price
  fx: 9.2,         // MAD per USD
  feedMonth: 3000, // t feed per month
  port_name: 'Agadir',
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
