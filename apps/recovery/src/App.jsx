import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULTS, ASSUMED, compute, fobAt } from './model.js';

const K = {
  bg: '#0B0D10', card: '#12161B', cardBd: '#1E242C', line: '#1A1F26', bd: '#262D36', sub: '#0F1317',
  fg: '#E9EDF1', mute: '#8B949E', soft: '#B9C2CC', dim: '#5E6772',
  green: '#34D399', amber: '#F5B841', red: '#F07167', blue: '#7C93B5', steel: '#56677B', pale: '#9FB3C8',
};
const G = "'Space Grotesk', Inter, sans-serif";
const LS = 'recovery-v1', LS_SC = 'recovery-scenarios-v1';

const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const card = { background: K.card, border: `1px solid ${K.cardBd}`, borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 };
const kick = { fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: K.mute };
const step = { width: 40, height: 36, borderRadius: 8, border: `1px solid ${K.bd}`, background: 'transparent', color: K.fg, fontSize: 16, cursor: 'pointer', fontFamily: 'inherit' };

export default function App() {
  const [p, setP] = useState(() => ({ ...DEFAULTS, ...load(LS, {}) }));
  const [cur, setCur] = useState(() => load('recovery-cur', 'MAD'));
  const [tab, setTab] = useState('cost');
  const [scen, setScen] = useState(() => load(LS_SC, []));
  const mainRef = useRef(null);
  useEffect(() => { mainRef.current && mainRef.current.scrollTo(0, 0); }, [tab]);
  useEffect(() => save(LS, p), [p]);
  useEffect(() => save('recovery-cur', cur), [cur]);
  useEffect(() => save(LS_SC, scen), [scen]);

  const r = useMemo(() => compute(p), [p]);
  const fx = p.fx, usd = cur === 'USD';
  const sgn = (v) => (v < 0 ? '−' : '');
  const PT = (mad, plus) => { const v = usd ? mad / fx : mad; const a = Math.abs(v);
    return (plus && v > 0 ? '+' : sgn(v)) + (usd ? a.toFixed(1) : Math.round(a).toLocaleString('en-US')) + (usd ? ' USD/t' : ' MAD/t'); };
  const N = (mad) => { const v = usd ? mad / fx : mad; return usd ? v.toFixed(1) : Math.round(v).toLocaleString('en-US'); };
  const F = (mad) => { const v = usd ? mad / fx : mad, a = Math.abs(v), u = usd ? ' USD' : ' MAD';
    if (a >= 1e6) return sgn(v) + (a / 1e6).toFixed(2) + ' M' + u; if (a >= 1e4) return sgn(v) + (a / 1e3).toFixed(1) + 'k' + u; return sgn(v) + Math.round(a).toLocaleString('en-US') + u; };
  const fT = (t) => Math.round(t).toLocaleString('en-US') + ' t';
  const pct = (x) => (x < 0 ? '−' : '') + (Math.abs(x) * 100).toFixed(Math.abs(x * 100 - Math.round(x * 100)) > 0.05 ? 1 : 0) + '%';
  const mc = (m) => (m >= 15 * fx ? K.green : m >= 0 ? K.amber : K.red);
  const upd = (o) => setP((q) => ({ ...q, ...o }));

  const TABS = [
    ['cost', 'FOB cost', 'M4 19V9M10 19V5M16 19v-8M22 19H2'],
    ['inputs', 'Inputs', 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4'],
    ['rec', 'Recovery', 'M3 17l5-5 4 3 8-9M15 6h5v5'],
    ['scen', 'Scenarios', 'M5 4h14v16l-7-4-7 4z'],
  ];
  const titles = { cost: ['NKOB JIG PLANT · FOB ' + p.port_name.toUpperCase(), 'FOB cost'], inputs: ['TAP A VALUE TO TYPE IT', 'Inputs'], rec: ['WHAT RECOVERY IS WORTH', 'Recovery'], scen: ['SAVED CASES', 'Scenarios'] };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: K.bg, color: K.fg, fontFamily: 'Inter, system-ui, sans-serif', fontVariantNumeric: 'tabular-nums', maxWidth: 520, margin: '0 auto', width: '100%' }}>
      <header style={{ padding: 'calc(env(safe-area-inset-top) + 18px) 20px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, borderBottom: `1px solid ${K.line}` }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <div style={kick}>{titles[tab][0]}</div>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, letterSpacing: '-0.01em' }}>{titles[tab][1]}</h1>
        </div>
        <Seg opts={[['MAD', 'MAD'], ['USD', 'USD']]} val={cur} set={setCur} small />
      </header>

      <main ref={mainRef} style={{ flex: '1 1 auto', overflowY: 'auto', padding: '16px 20px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {tab === 'cost' && <CostTab {...{ p, r, PT, N, F, fT, pct, mc, upd, usd, fx }} />}
        {tab === 'inputs' && <InputsTab {...{ p, r, upd, fT, pct, usd, fx, PT }} reset={() => setP({ ...DEFAULTS })} />}
        {tab === 'rec' && <RecTab {...{ p, r, PT, F, pct, mc, upd, usd, fx }} />}
        {tab === 'scen' && <ScenTab {...{ p, r, scen, setScen, setP, PT, F, pct, mc, fT, setTab }} />}
      </main>

      <nav style={{ flexShrink: 0, background: K.bg, borderTop: `1px solid ${K.line}`, display: 'flex', justifyContent: 'space-around', padding: '8px 0 calc(env(safe-area-inset-bottom) + 10px)' }}>
        {TABS.map((t) => (
          <button key={t[0]} onClick={() => setTab(t[0])} style={{ width: 76, minHeight: 48, border: 0, background: 'transparent', color: tab === t[0] ? K.fg : K.dim, fontFamily: 'inherit', fontSize: 10, fontWeight: 600, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t[2]} /></svg>
            {t[1]}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Seg({ opts, val, set, small }) {
  return (
    <div style={{ display: 'flex', border: `1px solid ${K.bd}`, borderRadius: 10, padding: 2, gap: 2, flexShrink: 0 }}>
      {opts.map(([k, l]) => (
        <button key={k} onClick={() => set(k)} style={{ flex: small ? '0 0 auto' : '1 1 0', minWidth: 48, height: small ? 32 : 36, padding: '0 10px', border: 0, borderRadius: 8, fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer', background: val === k ? K.fg : 'transparent', color: val === k ? K.bg : K.mute }}>{l}</button>
      ))}
    </div>
  );
}

/* ───────────────────────── FOB COST ───────────────────────── */
function CostTab({ p, r, PT, N, F, fT, pct, mc, upd, usd }) {
  const cols = { ore: '#E9EDF1', log1: '#9FB3C8', jig: '#7C93B5', log2: '#56677B', port: '#3A434F', other: '#2A323C' };
  const fgs = { ore: '#0B0D10', log1: '#0B0D10', jig: '#0B0D10', log2: '#E9EDF1', port: '#E9EDF1', other: '#B9C2CC' };
  const tot = r.gross;
  return (
    <>
      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={kick}>FOB COST · ONE TONNE OF CONCENTRATE</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: G, fontSize: 44, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1 }}>{N(r.fob)}</span>
          <span style={{ fontSize: 14, color: K.mute }}>{usd ? 'USD/t' : 'MAD/t'} · after tailings credit</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 6 }}>
          <Mini l="RECOVERY" v={pct(p.rec)} />
          <Mini l="FEED" v={r.feed.toFixed(2) + ' t'} s="per t concentrate" />
          <Mini l="TAILINGS" v={r.tailT.toFixed(2) + ' t'} s="sold per t conc." />
        </div>
      </div>

      <div style={card}>
        <div style={kick}>WHERE THE COST COMES FROM</div>
        <div style={{ display: 'flex', height: 44, borderRadius: 8, overflow: 'hidden', gap: 2 }}>
          {r.lines.map((l) => { const s = l.v / tot; return (
            <div key={l.k} style={{ width: (s * 100).toFixed(1) + '%', background: cols[l.k], color: fgs[l.k], fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', whiteSpace: 'nowrap' }}>{s > 0.11 ? N(l.v) : ''}</div>); })}
        </div>
        {r.lines.map((l) => (
          <Row key={l.k} dot={cols[l.k]} l={l.label} s={l.basis === 'feed' ? `${N(l.v / r.feed)} × ${r.feed.toFixed(2)} t feed` : 'per t concentrate'} v={PT(l.v)} />
        ))}
        <Row l="Gross cost" v={PT(r.gross)} bold top />
        <Row dot={K.green} l="Tailings credit" s={`${r.tailT.toFixed(2)} t × ${p.tail} USD EXW plant`} v={PT(-r.credit)} vc={K.green} />
        <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `1px solid ${K.line}`, paddingTop: 10, alignItems: 'baseline' }}>
          <span style={{ fontSize: 14, fontWeight: 700 }}>FOB cost</span>
          <span style={{ fontFamily: G, fontSize: 20, fontWeight: 600 }}>{PT(r.fob)}</span>
        </div>
      </div>

      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={kick}>AGAINST THE SALE PRICE</div>
          <Stepper v={p.sale + ' USD/t'} minus={() => upd({ sale: Math.max(0, p.sale - 1) })} plus={() => upd({ sale: p.sale + 1 })} label="FOB sale price" />
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
          <span style={{ fontFamily: G, fontSize: 32, fontWeight: 600, color: mc(r.margin) }}>{PT(r.margin, true)}</span>
          <span style={{ fontSize: 13, color: K.mute }}>{pct(r.marginPct)} of sale</span>
        </div>
        <Bar sale={r.saleMAD} cost={r.fob} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 6 }}>
          <Mini l="BREAK-EVEN RECOVERY" v={r.beRec == null || r.beRec >= 1 ? 'Not reachable' : r.beRec <= 0 ? 'Any' : pct(r.beRec)} c={r.beRec != null && r.beRec < p.rec ? K.green : K.red} />
          <Mini l="MAX FEED PRICE" v={PT(r.maxOre).replace('/t', '/t feed')} c={r.maxOre >= p.ore ? K.green : K.red} />
        </div>
      </div>

      <div style={card}>
        <div style={kick}>A MONTH AT {fT(p.feedMonth)} FEED</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 6 }}>
          <Mini l="CONCENTRATE" v={fT(r.concMonth)} />
          <Mini l="TAILINGS SOLD" v={fT(r.tailMonth)} />
          <Mini l="MARGIN" v={F(r.profitMonth).replace(/ (MAD|USD)$/, '')} s={usd ? 'USD' : 'MAD'} c={mc(r.margin)} />
        </div>
        <Row l="Tailings revenue" v={F(r.tailMonth * p.tail * p.fx)} />
        <Row l="Cash needed for feed + haul + jig" v={F(p.feedMonth * (p.ore + p.log1 + p.jig))} />
      </div>
    </>
  );
}

function Bar({ sale, cost }) {
  const max = Math.max(sale, cost) * 1.05, w = (v) => (Math.max(0, v) / max * 100).toFixed(1) + '%';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {[['Sale', sale, K.fg], ['FOB cost', cost, K.steel]].map(([l, v, c]) => (
        <div key={l} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 62, fontSize: 12, color: K.mute }}>{l}</span>
          <div style={{ flex: 1, height: 10, background: '#1A2028', borderRadius: 3, overflow: 'hidden' }}><div style={{ width: w(v), height: '100%', background: c, borderRadius: 3 }} /></div>
        </div>
      ))}
    </div>
  );
}

/* ───────────────────────── INPUTS ───────────────────────── */
function InputsTab({ p, r, upd, reset, fT, pct }) {
  const groups = [
    ['FEED · PER TONNE OF FEED', [
      ['ore', 'Feedstock ex-mine', 'MAD/t', 10, 0, 3000, 'Purchase price at the mine'],
      ['log1', 'Logistics 1 · mine → Nkob', 'MAD/t', 5, 0, 1000, 'Truck haul to the plant'],
      ['jig', 'Jigging cost', 'MAD/t', 5, 0, 1000, 'Applied on feed tonnage'],
    ]],
    ['PLANT', [
      ['rec', 'Recovery', '%', 0.01, 0.2, 0.95, 'Concentrate out ÷ feed in'],
      ['loss', 'Losses', '%', 0.005, 0, 0.3, 'Fines, moisture · not sold'],
      ['feedMonth', 'Feed per month', 't', 250, 0, 100000, 'For the monthly view'],
    ]],
    ['TO FOB · PER TONNE OF CONCENTRATE', [
      ['log2', 'Logistics 2 · Nkob → port', 'MAD/t', 5, 0, 2000, 'Truck to ' + p.port_name],
      ['port', 'Port fees', 'MAD/t', 5, 0, 1000, 'Handling, stevedoring, dues'],
      ['other', 'Other costs', 'MAD/t', 5, 0, 2000, 'Overheads, analysis, bags…'],
    ]],
    ['PRICES', [
      ['tail', 'Tailings value', 'USD/t', 1, 0, 300, 'EXW plant'],
      ['sale', 'FOB sale price', 'USD/t', 1, 0, 500, 'Concentrate, FOB ' + p.port_name],
      ['fx', 'Exchange rate', 'MAD/USD', 0.05, 5, 15, '1 USD in MAD'],
    ]],
  ];
  return (
    <>
      <div style={{ ...card, gap: 8 }}>
        <div style={kick}>PORT</div>
        <Seg opts={[['Agadir', 'Agadir'], ['Nador', 'Nador'], ['Casablanca', 'Casablanca']]} val={p.port_name} set={(v) => upd({ port_name: v })} />
      </div>
      {groups.map(([title, items]) => (
        <div key={title} style={{ ...card, padding: '6px 16px 10px', gap: 0 }}>
          <div style={{ ...kick, padding: '10px 0 6px' }}>{title}</div>
          {items.map(([k, l, u, st, mn, mx, hint]) => (
            <Lever key={k} k={k} l={l} u={u} st={st} mn={mn} mx={mx} hint={ASSUMED[k] ? 'Assumed · confirm' : hint} hc={ASSUMED[k] ? K.amber : K.mute} val={p[k]} set={(v) => upd({ [k]: v })} />
          ))}
        </div>
      ))}
      <div style={{ fontSize: 12, color: K.mute, lineHeight: 1.45, padding: '0 2px' }}>
        Per tonne of concentrate: {r.feed.toFixed(2)} t feed, {r.tailT.toFixed(2)} t tailings, {(Math.max(0, p.loss) / p.rec).toFixed(2)} t lost.
      </div>
      <button onClick={reset} style={{ height: 44, borderRadius: 10, border: `1px solid ${K.bd}`, background: 'transparent', color: K.soft, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Reset to defaults</button>
    </>
  );
}

function Lever({ l, u, st, mn, mx, hint, hc, val, set }) {
  const isPct = u === '%';
  const shown = isPct ? +(val * 100).toFixed(1) : val;
  const [edit, setEdit] = useState(null);
  const clamp = (v) => Math.min(mx, Math.max(mn, +(+v).toFixed(4)));
  const commit = () => { if (edit !== null && edit !== '' && !isNaN(+edit)) set(clamp(isPct ? +edit / 100 : +edit)); setEdit(null); };
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '9px 0', borderTop: `1px solid ${K.line}` }}>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{l}</span>
        <span style={{ fontSize: 11, color: hc }}>{hint}</span>
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        <button aria-label={'Lower ' + l} onClick={() => set(clamp(val - st))} style={step}>−</button>
        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 74 }}>
          <input inputMode="decimal" value={edit ?? shown} onFocus={(e) => { setEdit(String(shown)); setTimeout(() => e.target.select(), 0); }}
            onChange={(e) => setEdit(e.target.value.replace(',', '.'))} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
            style={{ width: 74, textAlign: 'center', background: 'transparent', border: 0, borderBottom: `1px dashed ${edit !== null ? K.fg : 'transparent'}`, color: K.fg, fontFamily: 'inherit', fontSize: 14, fontWeight: 700, padding: '2px 0', outline: 'none' }} />
          <span style={{ fontSize: 10, color: K.mute }}>{u}</span>
        </span>
        <button aria-label={'Raise ' + l} onClick={() => set(clamp(val + st))} style={step}>+</button>
      </span>
    </div>
  );
}

/* ───────────────────────── RECOVERY ───────────────────────── */
function RecTab({ p, r, PT, F, pct, mc, upd, usd, fx }) {
  const lo = 0.4, hi = 0.9, Rs = [];
  for (let x = lo; x <= hi + 1e-9; x += 0.01) Rs.push(+x.toFixed(2));
  const conv = (m) => (usd ? m / fx : m);
  const vals = Rs.map((R) => conv(fobAt(p, R)));
  const sale = conv(r.saleMAD);
  const yMax = Math.max(sale, ...vals) * 1.08, yMin = Math.min(sale, ...vals) * 0.85;
  const W = 340, H = 170, x = (R) => 10 + (R - lo) / (hi - lo) * (W - 20), y = (v) => 10 + (1 - (v - yMin) / (yMax - yMin)) * (H - 30);
  const pts = Rs.map((R, i) => x(R).toFixed(1) + ',' + y(vals[i]).toFixed(1)).join(' ');
  const cx = x(Math.min(hi, Math.max(lo, p.rec))), cy = y(conv(r.fob));
  const be = r.beRec != null && r.beRec > lo && r.beRec < hi ? r.beRec : null;
  const pt1 = (conv(fobAt(p, p.rec - 0.005)) - conv(fobAt(p, p.rec + 0.005)));
  const rows = [0.55, 0.6, 0.65, 0.67, 0.7, 0.75, 0.8].filter((v, i, a) => a.indexOf(v) === i);
  if (!rows.includes(+p.rec.toFixed(2))) { rows.push(+p.rec.toFixed(2)); rows.sort(); }
  return (
    <>
      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={kick}>RECOVERY</div>
          <Stepper v={pct(p.rec)} minus={() => upd({ rec: Math.max(0.2, +(p.rec - 0.01).toFixed(3)) })} plus={() => upd({ rec: Math.min(0.95, +(p.rec + 0.01).toFixed(3)) })} label="recovery" />
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: G, fontSize: 32, fontWeight: 600 }}>{PT(pt1)}</span>
          <span style={{ fontSize: 13, color: K.mute }}>saved on FOB cost per extra point</span>
        </div>
        <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }} role="img" aria-label="FOB cost by recovery">
          <line x1="10" x2={W - 10} y1={y(sale)} y2={y(sale)} stroke={K.green} strokeDasharray="3 4" strokeWidth="1.2" />
          <text x={W - 10} y={y(sale) - 5} textAnchor="end" fontSize="10" fill={K.green} fontWeight="600">Sale {usd ? sale.toFixed(0) : Math.round(sale).toLocaleString('en-US')}</text>
          <polyline points={pts} fill="none" stroke={K.fg} strokeWidth="1.8" strokeLinejoin="round" />
          {be && <><line x1={x(be)} x2={x(be)} y1="8" y2={H - 20} stroke={K.amber} strokeWidth="1.2" /><text x={be > 0.72 ? x(be) - 4 : x(be) + 4} textAnchor={be > 0.72 ? 'end' : 'start'} y="18" fontSize="10" fill={K.amber} fontWeight="600">Break-even {pct(be)}</text></>}
          <circle cx={cx} cy={cy} r="4.5" fill={K.bg} stroke={K.green} strokeWidth="2" />
          {[0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((R) => <text key={R} x={x(R)} y={H - 4} fontSize="10" fill={K.mute} textAnchor="middle">{R * 100}%</text>)}
        </svg>
      </div>

      <div style={{ ...card, padding: '4px 16px', gap: 0 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', ...kick, padding: '12px 0 6px' }}>
          <span>RECOVERY</span><span style={{ textAlign: 'right' }}>FOB</span><span style={{ textAlign: 'right' }}>MARGIN</span><span style={{ textAlign: 'right' }}>MONTH</span>
        </div>
        {rows.map((R) => { const c = { ...r, ...fobRow(p, R) }; const on = Math.abs(R - p.rec) < 0.001; return (
          <button key={R} onClick={() => upd({ rec: R })} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', padding: '10px 0', borderTop: `1px solid ${K.line}`, fontSize: 13, background: 'transparent', border: 0, borderTopStyle: 'solid', color: K.fg, fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left', fontWeight: on ? 700 : 500 }}>
            <span style={{ color: on ? K.fg : K.soft }}>{pct(R)}{on ? ' ·' : ''}</span>
            <span style={{ textAlign: 'right' }}>{PT(c.fob).replace(/ (MAD|USD)\/t/, '')}</span>
            <span style={{ textAlign: 'right', color: mc(c.margin) }}>{PT(c.margin, true).replace(/ (MAD|USD)\/t/, '')}</span>
            <span style={{ textAlign: 'right', color: K.soft }}>{F(c.profitMonth).replace(/ (MAD|USD)/, '')}</span>
          </button>); })}
      </div>
      <div style={{ fontSize: 12, color: K.mute, lineHeight: 1.45, padding: '0 2px' }}>
        Higher recovery spreads feed, haul and jigging over more concentrate, but leaves fewer tailings to sell at {p.tail} USD.
      </div>
    </>
  );
}
const fobRow = (p, R) => { const c = compute({ ...p, rec: R }); return { fob: c.fob, margin: c.margin, profitMonth: c.profitMonth }; };

/* ───────────────────────── SCENARIOS ───────────────────────── */
function ScenTab({ p, r, scen, setScen, setP, PT, F, pct, mc, fT, setTab }) {
  const [name, setName] = useState('');
  const add = () => { const n = name.trim() || `${p.port_name} · ${pct(p.rec)} · ${p.ore} MAD`; setScen([{ id: Date.now(), name: n, p: { ...p } }, ...scen]); setName(''); };
  return (
    <>
      <div style={card}>
        <div style={kick}>SAVE THE CURRENT CASE · {PT(r.fob)}</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Baraha rock 70%" style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 10, border: `1px solid ${K.bd}`, background: K.sub, color: K.fg, padding: '0 12px', fontFamily: 'inherit', fontSize: 14, outline: 'none' }} />
          <button onClick={add} style={{ height: 44, padding: '0 16px', borderRadius: 10, border: 0, background: K.fg, color: K.bg, fontFamily: 'inherit', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>Save</button>
        </div>
      </div>
      {scen.length === 0 && <div style={{ fontSize: 13, color: K.mute, textAlign: 'center', padding: 24 }}>No saved cases yet</div>}
      {scen.map((s) => { const c = compute(s.p); return (
        <div key={s.id} style={{ ...card, gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
              <span style={{ fontSize: 15, fontWeight: 700 }}>{s.name}</span>
              <span style={{ fontSize: 11, color: K.mute }}>{s.p.ore} MAD feed · {pct(s.p.rec)} · tailings {s.p.tail} USD · FOB {s.p.port_name}</span>
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
              <span style={{ fontFamily: G, fontSize: 18, fontWeight: 600, whiteSpace: 'nowrap' }}>{PT(c.fob)}</span>
              <span style={{ fontSize: 11, color: mc(c.margin) }}>{PT(c.margin, true)}</span>
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => { setP({ ...s.p }); setTab('cost'); }} style={btn2}>Open</button>
            <button onClick={() => setScen(scen.filter((x) => x.id !== s.id))} style={{ ...btn2, color: K.mute, flex: '0 0 auto', padding: '0 14px' }}>Delete</button>
          </div>
        </div>); })}
    </>
  );
}
const btn2 = { flex: 1, height: 38, borderRadius: 8, border: `1px solid ${K.bd}`, background: 'transparent', color: K.fg, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' };

/* ───────────────────────── bits ───────────────────────── */
function Mini({ l, v, c, s }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, background: K.sub, borderRadius: 8, padding: 8, minWidth: 0 }}>
      <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.06em', color: K.mute }}>{l}</span>
      <span style={{ fontSize: 14, fontWeight: 700, color: c || K.fg }}>{v}</span>
      {s && <span style={{ fontSize: 10, color: K.mute }}>{s}</span>}
    </div>
  );
}
function Row({ dot, l, s, v, vc, bold, top }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 13, ...(top ? { borderTop: `1px solid ${K.line}`, paddingTop: 10 } : {}) }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: bold ? K.fg : K.soft, fontWeight: bold ? 700 : 400, minWidth: 0 }}>
        {dot && <span style={{ width: 8, height: 8, borderRadius: 2, background: dot, flexShrink: 0, border: `1px solid ${K.bd}` }} />}
        <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
          <span>{l}</span>{s && <span style={{ fontSize: 11, color: K.mute }}>{s}</span>}
        </span>
      </span>
      <b style={{ color: vc || K.fg, whiteSpace: 'nowrap' }}>{v}</b>
    </div>
  );
}
function Stepper({ v, minus, plus, label }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <button aria-label={'Lower ' + label} onClick={minus} style={{ ...step, width: 40, height: 32 }}>−</button>
      <span style={{ minWidth: 70, textAlign: 'center', fontSize: 13, fontWeight: 600 }}>{v}</span>
      <button aria-label={'Raise ' + label} onClick={plus} style={{ ...step, width: 40, height: 32 }}>+</button>
    </span>
  );
}
