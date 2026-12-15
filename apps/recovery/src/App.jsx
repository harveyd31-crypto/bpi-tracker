import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULTS, ASSUMED, MINE_KEYS, compute, computeBlend, fobAt, maxOreFor, pickMine, pickShared } from './model.js';

const K = {
  bg: '#0B0D10', card: '#12161B', cardBd: '#1E242C', line: '#1A1F26', bd: '#262D36', sub: '#0F1317',
  fg: '#E9EDF1', mute: '#8B949E', soft: '#B9C2CC', dim: '#5E6772',
  green: '#34D399', amber: '#F5B841', red: '#F07167', blue: '#7C93B5', steel: '#56677B', pale: '#9FB3C8',
};
const G = "'Space Grotesk', Inter, sans-serif";
const LS2 = 'recovery-v2';

const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function initial() {
  const v2 = load(LS2, null);
  if (v2 && v2.mines) {
    const sh = { ...pickShared(DEFAULTS), ...v2.shared };
    // one-time update (15 Dec 2026): tailings 40 USD EXW Nkob, 10 MAD/USD
    if (!v2.mig40) { sh.tail = 40; sh.fx = 10; }
    return { ...v2, shared: sh, mig40: true };
  }
  // migrate v1 (single case + saved scenarios)
  const p = { ...DEFAULTS, ...load('recovery-v1', {}) };
  const sc = load('recovery-scenarios-v1', []);
  const mines = sc.length ? sc.map((s) => ({ id: uid() + s.id, name: s.name, v: pickMine({ ...DEFAULTS, ...s.p }) }))
    : [{ id: uid(), name: 'Mine 1', v: pickMine(p) }];
  return { shared: { ...pickShared(p), tail: 40, fx: 10 }, mines, sel: mines[0].id, mig40: true };
}

const card = { background: K.card, border: `1px solid ${K.cardBd}`, borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 };
const kick = { fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: K.mute };
const step = { width: 40, height: 36, borderRadius: 8, border: `1px solid ${K.bd}`, background: 'transparent', color: K.fg, fontSize: 16, cursor: 'pointer', fontFamily: 'inherit' };
const btn2 = { flex: 1, height: 38, borderRadius: 8, border: `1px solid ${K.bd}`, background: 'transparent', color: K.fg, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' };

export default function App() {
  const [st, setSt] = useState(initial);
  const [cur, setCur] = useState(() => load('recovery-cur', 'MAD'));
  const [tab, setTab] = useState('cost');
  const [focusName, setFocusName] = useState(false);
  const mainRef = useRef(null);
  useEffect(() => { mainRef.current && mainRef.current.scrollTo(0, 0); }, [tab, st.sel]);
  useEffect(() => save(LS2, st), [st]);
  useEffect(() => save('recovery-cur', cur), [cur]);

  const { shared, mines } = st;
  const sel = st.sel === 'all' || mines.some((m) => m.id === st.sel) ? st.sel : mines[0]?.id;
  const mine = mines.find((m) => m.id === sel);
  const isAll = sel === 'all' || !mine;
  const blend = useMemo(() => computeBlend(shared, mines), [shared, mines]);
  const p = isAll ? (blend ? blend.p : { ...DEFAULTS, ...shared }) : { ...shared, ...mine.v };
  const r = useMemo(() => (isAll ? blend || compute(p) : compute(p)), [isAll, blend, shared, mine]);

  const setSel = (id) => setSt((s) => ({ ...s, sel: id }));
  // updates route to the mine or to the shared plant/market values
  const upd = (o) => setSt((s) => {
    const mk = Object.fromEntries(Object.entries(o).filter(([k]) => MINE_KEYS.includes(k)));
    const sk = Object.fromEntries(Object.entries(o).filter(([k]) => !MINE_KEYS.includes(k)));
    const target = s.sel === 'all' ? null : s.sel;
    return { ...s, shared: { ...s.shared, ...sk },
      mines: Object.keys(mk).length && target ? s.mines.map((m) => (m.id === target ? { ...m, v: { ...m.v, ...mk } } : m)) : s.mines };
  });
  const addMine = (from) => {
    const id = uid();
    setSt((s) => ({ ...s, mines: [...s.mines, { id, name: from ? from.name + ' (copy)' : '', v: { ...(from ? from.v : pickMine(DEFAULTS)) } }], sel: id }));
    setFocusName(true); setTab('inputs');
  };
  const renameMine = (id, name) => setSt((s) => ({ ...s, mines: s.mines.map((m) => (m.id === id ? { ...m, name } : m)) }));
  const delMine = (id) => setSt((s) => { const ms = s.mines.filter((m) => m.id !== id); return { ...s, mines: ms, sel: ms.length > 1 ? 'all' : ms[0]?.id || 'all' }; });

  const fx = p.fx, usd = cur === 'USD';
  const sgn = (v) => (v < 0 ? '−' : '');
  const PT = (mad, plus) => { if (mad == null || isNaN(mad)) return '—'; const v = usd ? mad / fx : mad; const a = Math.abs(v);
    return (plus && v > 0 ? '+' : sgn(v)) + (usd ? a.toFixed(1) : Math.round(a).toLocaleString('en-US')) + (usd ? ' USD/t' : ' MAD/t'); };
  const N = (mad) => { const v = usd ? mad / fx : mad; return usd ? v.toFixed(1) : Math.round(v).toLocaleString('en-US'); };
  const F = (mad) => { const v = usd ? mad / fx : mad, a = Math.abs(v), u = usd ? ' USD' : ' MAD';
    if (a >= 1e6) return sgn(v) + (a / 1e6).toFixed(2) + ' M' + u; if (a >= 1e4) return sgn(v) + (a / 1e3).toFixed(1) + 'k' + u; return sgn(v) + Math.round(a).toLocaleString('en-US') + u; };
  const fT = (t) => Math.round(t).toLocaleString('en-US') + ' t';
  const pct = (x) => (x < 0 ? '−' : '') + (Math.abs(x) * 100).toFixed(Math.abs(x * 100 - Math.round(x * 100)) > 0.05 ? 1 : 0) + '%';
  const mc = (m) => (m >= 15 * fx ? K.green : m >= 0 ? K.amber : K.red);
  const nm = (m) => m.name || 'Unnamed mine';
  const fmt = { PT, N, F, fT, pct, mc, usd, fx, nm };

  const TABS = [
    ['cost', 'Dashboard', 'M4 19V9M10 19V5M16 19v-8M22 19H2'],
    ['inputs', 'Inputs', 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M14 4v4M8 10v4M16 16v4'],
    ['rec', 'Recovery', 'M3 17l5-5 4 3 8-9M15 6h5v5'],
    ['mines', 'Mines', 'M2 20l7-12 4 6 3-4 6 10z'],
  ];
  const where = isAll ? `ALL ${mines.length} MINES · AVERAGE` : nm(mine).toUpperCase();
  const titles = { cost: [where, 'Dashboard'], inputs: [where, 'Inputs'], rec: [where, 'Recovery'], mines: ['REGISTERED AT NKOB', 'Mines'] };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: K.bg, color: K.fg, fontFamily: 'Inter, system-ui, sans-serif', fontVariantNumeric: 'tabular-nums', maxWidth: 520, margin: '0 auto', width: '100%' }}>
      <header style={{ padding: 'calc(env(safe-area-inset-top) + 18px) 20px 12px', display: 'flex', flexDirection: 'column', gap: 12, borderBottom: `1px solid ${K.line}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <div style={{ ...kick, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{titles[tab][0]}</div>
            <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, letterSpacing: '-0.01em' }}>{titles[tab][1]}</h1>
          </div>
          <Seg opts={[['MAD', 'MAD'], ['USD', 'USD']]} val={cur} set={setCur} small />
        </div>
        {tab !== 'mines' && <MinePicker mines={mines} sel={isAll ? 'all' : sel} setSel={setSel} addMine={() => addMine(null)} nm={nm} />}
      </header>

      <main ref={mainRef} style={{ flex: '1 1 auto', overflowY: 'auto', padding: '16px 20px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {tab === 'cost' && <CostTab {...{ p, r, upd, isAll, mines, shared, setSel, ...fmt }} />}
        {tab === 'inputs' && <InputsTab {...{ p, r, upd, isAll, mine, renameMine, delMine, focusName, setFocusName, mines, setSel, ...fmt }} />}
        {tab === 'rec' && <RecTab {...{ p, r, upd, isAll, mines, shared, setSel, ...fmt }} />}
        {tab === 'mines' && <MinesTab {...{ mines, shared, blend, sel: isAll ? 'all' : sel, setSel, setTab, addMine, delMine, ...fmt }} />}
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

/* Horizontal mine chips: Average + each mine + add */
function MinePicker({ mines, sel, setSel, addMine, nm }) {
  const ref = useRef(null);
  useEffect(() => { const el = ref.current?.querySelector('[data-on="1"]'); el && el.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [sel]);
  const chip = (on) => ({ flexShrink: 0, height: 34, padding: '0 14px', borderRadius: 17, border: `1px solid ${on ? K.fg : K.bd}`, background: on ? K.fg : 'transparent', color: on ? K.bg : K.soft, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 });
  return (
    <div ref={ref} style={{ display: 'flex', gap: 6, overflowX: 'auto', margin: '0 -20px', padding: '0 20px', scrollbarWidth: 'none' }}>
      {mines.length > 1 && (
        <button data-on={sel === 'all' ? '1' : '0'} onClick={() => setSel('all')} style={chip(sel === 'all')}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
          Average · {mines.length}
        </button>)}
      {mines.map((m) => <button key={m.id} data-on={sel === m.id ? '1' : '0'} onClick={() => setSel(m.id)} style={chip(sel === m.id)}>{nm(m)}</button>)}
      <button onClick={addMine} aria-label="Add a mine" style={{ ...chip(false), padding: '0 12px', borderStyle: 'dashed', color: K.mute }}>+ Mine</button>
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

/* ───────────────────────── DASHBOARD ───────────────────────── */
function CostTab({ p, r, upd, isAll, mines, shared, setSel, PT, N, F, fT, pct, mc, usd, fx, nm }) {
  const tgt = (p.target ?? 10) * p.fx;
  // margin after a change, for one mine or for the weighted average of all mines
  const marginWith = (fShared, fMine) => {
    if (!isAll) return compute(fMine(fShared({ ...p }))).margin;
    const sh = fShared({ ...shared });
    const b = computeBlend(sh, mines.map((m) => ({ ...m, v: pickMine(fMine({ ...sh, ...m.v })) })));
    return b.margin;
  };
  const id = (x) => x;
  const sens = [
    ['Rock price −10 MAD', marginWith(id, (q) => ({ ...q, ore: q.ore - 10 }))],
    ['Recovery +1 point', marginWith(id, (q) => ({ ...q, rec: q.rec + 0.01 }))],
    ['Tailings +5 USD', marginWith((q) => ({ ...q, tail: q.tail + 5 }), id)],
    ['Sale price +1 USD', marginWith((q) => ({ ...q, sale: q.sale + 1 }), id)],
    ['Trucking to port −10 MAD', marginWith((q) => ({ ...q, log2: q.log2 - 10 }), id)],
  ].map(([l, m]) => ({ l, d: m - r.margin })).sort((a, b) => b.d - a.d);
  const conc = r.concMonth;
  const ranked = useMemo(() => mines.map((m) => { const q = { ...shared, ...m.v }; return { m, q, c: compute(q), mx: maxOreFor(q, tgt) }; }).sort((a, b) => b.c.margin - a.c.margin), [mines, shared, tgt]);
  const mxOre = !isAll ? maxOreFor(p, tgt) : null, beOre = !isAll ? maxOreFor(p, 0) : null;
  const saleBE = r.fob / p.fx;
  const room = (v, now) => { const d = v - now; return <span style={{ color: d >= 0 ? K.green : K.red }}>{d >= 0 ? '+' : '−'}{Math.round(Math.abs(d))} vs {Math.round(now)} today</span>; };
  return (
    <>
      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={kick}>{isAll ? 'AVERAGE MARGIN · ALL MINES' : 'MARGIN PER TONNE'}</div>
          <Stepper v={p.sale + ' USD'} minus={() => upd({ sale: Math.max(0, p.sale - 1) })} plus={() => upd({ sale: p.sale + 1 })} label="FOB sale price" />
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: G, fontSize: 44, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1, color: mc(r.margin) }}>{(r.margin > 0 ? '+' : r.margin < 0 ? '−' : '') + N(Math.abs(r.margin))}</span>
          <span style={{ fontSize: 14, color: K.mute }}>{usd ? 'USD/t' : 'MAD/t'} · {pct(r.marginPct)} of sale</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 6 }}>
          <Mini l="SALE FOB" v={PT(r.saleMAD)} s={p.port_name} />
          <Mini l="FOB COST" v={PT(r.fob)} s={'≈ ' + saleBE.toFixed(1) + ' USD'} />
          <Mini l="PER MONTH" v={conc ? F(r.profitMonth).replace(/ (MAD|USD)$/, '') : '—'} s={conc ? fT(conc) + ' conc.' : 'set feed/month'} c={mc(r.margin)} />
        </div>
      </div>

      <div style={card}>
        <div style={kick}>COST BREAKDOWN · PER TONNE OF CONCENTRATE</div>
        {r.lines.filter((l) => l.basis === 'feed').map((l) => (
          <Row key={l.k} l={l.label} s={`${N(l.v / r.feed)}${isAll ? ' avg' : ''} × ${r.feed.toFixed(2)} t feed`} v={PT(l.v)} />
        ))}
        <Row l="Tailings sold" s={`${r.tailT.toFixed(2)} t × ${p.tail} USD EXW Nkob`} v={PT(-r.credit)} vc={K.green} />
        <Row l="EXW Nkob · concentrate" s="after tailings credit" v={PT(r.lines.filter((l) => l.basis === 'feed').reduce((a, l) => a + l.v, 0) - r.credit)} bold top />
        {r.lines.filter((l) => l.basis === 'conc').map((l) => (
          <Row key={l.k} l={l.label} s="per t concentrate" v={PT(l.v)} />
        ))}
        <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `1px solid ${K.line}`, paddingTop: 10, alignItems: 'baseline' }}>
          <span style={{ fontSize: 14, fontWeight: 700 }}>FOB cost</span>
          <span style={{ fontFamily: G, fontSize: 20, fontWeight: 600 }}>{PT(r.fob)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
          <span style={{ color: K.soft }}>Sale FOB {p.port_name}</span><b>{PT(r.saleMAD)}</b>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ fontSize: 14, fontWeight: 700 }}>Margin</span>
          <span style={{ fontFamily: G, fontSize: 20, fontWeight: 600, color: mc(r.margin) }}>{PT(r.margin, true)}</span>
        </div>
      </div>

      {isAll ? (
        <div style={{ ...card, padding: '4px 16px', gap: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0 6px' }}>
            <span style={kick}>MINES · BEST MARGIN FIRST</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: r.inProfit === mines.length ? K.green : r.inProfit ? K.amber : K.red }}>{r.inProfit}/{mines.length} in profit</span>
          </div>
          {ranked.map(({ m, c, mx }) => (
            <button key={m.id} onClick={() => setSel(m.id)} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '11px 0', border: 0, borderTop: `1px solid ${K.line}`, background: 'transparent', color: K.fg, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer', width: '100%' }}>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 700 }}>{nm(m)}<span style={{ color: K.dim, fontWeight: 400 }}> ›</span></span>
                <span style={{ fontSize: 11, color: K.mute }}>Pays {m.v.ore} · max {Math.round(mx)} MAD for +{p.target} USD · {pct(m.v.rec)}</span>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flexShrink: 0 }}>
                <b style={{ fontSize: 14, color: mc(c.margin) }}>{PT(c.margin, true)}</b>
                <span style={{ fontSize: 11, color: K.mute }}>FOB {PT(c.fob)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div style={{ ...card, padding: '4px 16px', gap: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0 6px', gap: 10 }}>
            <span style={kick}>DECIDE</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: K.mute }}>Target
              <Stepper v={'+' + p.target + ' USD'} minus={() => upd({ target: Math.max(0, p.target - 1) })} plus={() => upd({ target: p.target + 1 })} label="target margin" />
            </span>
          </div>
          <Decide l={`Max rock price for +${p.target} USD/t`} s={room(mxOre, p.ore)} v={Math.round(mxOre) + ' MAD'} c={mxOre >= p.ore ? K.green : K.red} />
          <Decide l="Max rock price to break even" s={room(beOre, p.ore)} v={Math.round(beOre) + ' MAD'} />
          <Decide l="Recovery needed to break even" s={<span>today {pct(p.rec)}</span>} v={r.beRec == null || r.beRec >= 1 ? 'Not reachable' : r.beRec <= 0 ? 'Any' : pct(r.beRec)} c={r.beRec != null && r.beRec < p.rec ? K.green : K.red} />
          <Decide l="Lowest sale price to break even" s={<span>selling at {p.sale} USD</span>} v={saleBE.toFixed(1) + ' USD'} c={saleBE <= p.sale ? K.green : K.red} />
        </div>
      )}

      <div style={{ ...card, padding: '4px 16px', gap: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0 6px' }}>
          <span style={kick}>WHAT MOVES THE MARGIN</span>
          <span style={{ ...kick, letterSpacing: '0.04em' }}>PER T{conc ? ' · PER MONTH' : ''}</span>
        </div>
        {sens.map((x) => (
          <div key={x.l} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 0', borderTop: `1px solid ${K.line}`, fontSize: 13 }}>
            <span style={{ color: K.soft }}>{x.l}</span>
            <span style={{ display: 'flex', gap: 10, whiteSpace: 'nowrap' }}>
              <b style={{ color: K.green }}>{PT(x.d, true).replace(/\/t$/, '')}</b>
              {conc > 0 && <span style={{ color: K.mute, minWidth: 64, textAlign: 'right' }}>{(x.d >= 0 ? '+' : '') + F(x.d * conc).replace(/ (MAD|USD)$/, '')}</span>}
            </span>
          </div>
        ))}
      </div>

      <HowCard {...{ p, r, isAll, PT, F, pct, usd }} />
    </>
  );
}

function Decide({ l, s, v, c }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '10px 0', borderTop: `1px solid ${K.line}` }}>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{l}</span>
        <span style={{ fontSize: 11, color: K.mute }}>{s}</span>
      </span>
      <b style={{ fontSize: 15, color: c || K.fg, whiteSpace: 'nowrap' }}>{v}</b>
    </div>
  );
}

function HowCard({ p, r, isAll, PT, F, pct, usd }) {
  const R = p.rec, L = Math.max(0, p.loss), Tq = Math.max(0, 1 - R - L);
  const perFeed = p.ore + p.log1 + p.jig, tailMAD = p.tail * p.fx;
  const spent = 100 * perFeed, back = 100 * Tq * tailMAD, conc = 100 * R;
  const exw = (spent - back) / conc, after = (p.log2 || 0) + (p.port || 0) + (p.other || 0);
  const n0 = (x) => (Math.round(x * 10) / 10).toLocaleString('en-US');
  const M = (mad) => F(mad);
  const step = (i, t, d, v, c) => (
    <div style={{ display: 'flex', gap: 12, padding: '10px 0', borderTop: `1px solid ${K.line}` }}>
      <span style={{ width: 20, height: 20, borderRadius: 10, background: K.sub, border: `1px solid ${K.bd}`, fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{i}</span>
      <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{t}</span>
        <span style={{ fontSize: 12, color: K.mute, lineHeight: 1.45 }}>{d}</span>
      </span>
      <b style={{ fontSize: 13, color: c || K.fg, whiteSpace: 'nowrap', alignSelf: 'center' }}>{v}</b>
    </div>);
  const mono = { fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace", fontSize: 12, lineHeight: 1.6, color: K.soft, background: K.sub, borderRadius: 8, padding: '10px 12px', overflowX: 'auto', whiteSpace: 'pre' };
  const [open, setOpen] = useState(false);
  if (!open) return (
    <button onClick={() => setOpen(true)} style={{ ...card, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', color: K.fg, fontFamily: 'inherit', cursor: 'pointer', padding: '14px 16px' }}>
      <span style={kick}>HOW IT'S CALCULATED</span><span style={{ fontSize: 13, color: K.mute }}>FOB {PT(exw + after)} ›</span>
    </button>);
  return (
    <div style={{ ...card, padding: '4px 16px 16px', gap: 0 }}>
      <button onClick={() => setOpen(false)} style={{ ...kick, padding: '12px 0 6px', background: 'transparent', border: 0, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', justifyContent: 'space-between' }}><span>HOW IT'S CALCULATED · 100 T OF ROCK{isAll ? ' · AVERAGE' : ''}</span><span>HIDE</span></button>
      {step(1, 'Buy 100 t of rock', `${n0(p.ore)} mine + ${n0(p.log1)} haul + ${n0(p.jig)} jigging = ${n0(perFeed)} MAD per t`, M(spent))}
      {step(2, 'The plant splits it', `${n0(conc)} t concentrate · ${n0(100 * Tq)} t tailings · ${n0(100 * L)} t lost`, '')}
      {step(3, 'Sell the tailings', `${n0(100 * Tq)} t × ${p.tail} USD (${n0(tailMAD)} MAD)`, '−' + M(back), K.green)}
      {step(4, 'Concentrate cost at Nkob', `(${M(spent)} − ${M(back)}) ÷ ${n0(conc)} t`, PT(exw))}
      {step(5, 'Take it to the boat', `Nkob → ${p.port_name} ${n0(p.log2)} + port ${n0(p.port)}${p.other ? ' + other ' + n0(p.other) : ''}`, '+' + PT(after))}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderTop: `1px solid ${K.line}`, padding: '10px 0 12px' }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>FOB cost</span>
        <span style={{ fontFamily: G, fontSize: 20, fontWeight: 600 }}>{PT(exw + after)}</span>
      </div>
      <div style={{ ...kick, padding: '0 0 6px' }}>THE FORMULA</div>
      <div style={mono}>{`FOB = ( Mine + Haul + Jig
        − Tail% × Tail price )
        ÷ Recovery
      + Nkob→Port + Port fees

Tail% = 1 − Recovery − Losses

= ( ${n0(p.ore)} + ${n0(p.log1)} + ${n0(p.jig)}
    − ${pct(Tq)} × ${n0(tailMAD)} )
        ÷ ${pct(R)}
      + ${n0(p.log2)} + ${n0(p.port)}${p.other ? ' + ' + n0(p.other) : ''}
= ${n0(exw + after)} MAD/t`}</div>
      {usd && <div style={{ fontSize: 11, color: K.mute, paddingTop: 6 }}>Formula in MAD · ÷ {p.fx} for USD</div>}
    </div>
  );
}

function MineRow({ onClick, name, sub, fob, margin, mcol, fobV, max, lo = 0, sale, chev = true }) {
  const sc = (v) => (Math.min(1, Math.max(0, (v - lo) / (max - lo || 1))) * 100).toFixed(1) + '%';
  return (
    <button onClick={onClick} style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '11px 0', borderTop: `1px solid ${K.line}`, borderLeft: 0, borderRight: 0, borderBottom: 0, background: 'transparent', color: K.fg, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer', width: '100%' }}>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, width: '100%' }}>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 700 }}>{name}{chev && <span style={{ color: K.dim, fontWeight: 400 }}> ›</span>}</span>
          <span style={{ fontSize: 11, color: K.mute }}>{sub}</span>
        </span>
        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2, flexShrink: 0 }}>
          <b style={{ fontSize: 13 }}>{fob}</b>
          <span style={{ fontSize: 11, color: mcol, fontWeight: 600 }}>{margin}</span>
        </span>
      </span>
      {max > 0 && (
        <span style={{ position: 'relative', height: 6, background: '#1A2028', borderRadius: 2, width: '100%' }}>
          <span style={{ position: 'absolute', left: 0, top: 0, height: 6, borderRadius: 2, width: sc(fobV), background: mcol }} />
          <span style={{ position: 'absolute', left: sc(sale), top: -3, width: 2, height: 12, background: K.fg }} />
        </span>
      )}
    </button>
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
function InputsTab({ p, r, upd, isAll, mine, renameMine, delMine, focusName, setFocusName, mines, setSel, nm }) {
  const [confirmDel, setConfirmDel] = useState(false);
  const nameRef = useRef(null);
  useEffect(() => { setConfirmDel(false); }, [mine?.id]);
  useEffect(() => { if (focusName && nameRef.current) { nameRef.current.focus(); setFocusName(false); } }, [focusName, mine?.id]);
  const mineGroup = ['THIS MINE · PER TONNE OF FEED', [
    ['ore', 'Feedstock ex-mine', 'MAD/t', 10, 0, 3000, 'Purchase price at the mine'],
    ['log1', 'Logistics 1 · mine → Nkob', 'MAD/t', 5, 0, 1000, 'Truck haul to the plant'],
    ['rec', 'Recovery', '%', 0.01, 0.2, 0.95, 'Concentrate out ÷ feed in'],
    ['loss', 'Losses', '%', 0.005, 0, 0.3, 'Fines, moisture · not sold'],
    ['feedMonth', 'Feed per month', 't', 250, 0, 100000, 'Also the weight in the average'],
  ]];
  const shared = [
    ['NKOB PLANT · ALL MINES', [
      ['jig', 'Jigging cost', 'MAD/t', 5, 0, 1000, 'Per tonne of feed'],
    ]],
    ['TO FOB · PER TONNE OF CONCENTRATE', [
      ['log2', 'Logistics 2 · Nkob → port', 'MAD/t', 5, 0, 2000, 'Truck to ' + p.port_name],
      ['port', 'Port fees', 'MAD/t', 5, 0, 1000, 'Handling, stevedoring, dues'],
      ['other', 'Other costs', 'MAD/t', 5, 0, 2000, 'Overheads, analysis, bags…'],
    ]],
    ['PRICES', [
      ['tail', 'Tailings value', 'USD/t', 1, 0, 300, 'EXW Nkob · ~70 FOB − 20 haul − 7 port'],
      ['sale', 'FOB sale price', 'USD/t', 1, 0, 500, 'Concentrate, FOB ' + p.port_name],
      ['fx', 'Exchange rate', 'MAD/USD', 0.05, 5, 15, '1 USD in MAD'],
      ['target', 'Target margin', 'USD/t', 1, 0, 100, 'Sets the max rock price on the dashboard'],
    ]],
  ];
  const levers = (items) => items.map(([k, l, u, st, mn, mx, hint]) => (
    <Lever key={k + (mine?.id || '')} l={l} u={u} st={st} mn={mn} mx={mx} hint={ASSUMED[k] ? 'Assumed · confirm' : hint} hc={ASSUMED[k] ? K.amber : K.mute} val={p[k]} set={(v) => upd({ [k]: v })} />
  ));
  return (
    <>
      {isAll ? (
        <div style={{ ...card, gap: 10 }}>
          <div style={kick}>MINE INPUTS</div>
          <div style={{ fontSize: 13, color: K.soft, lineHeight: 1.45 }}>Pick a mine to edit its price, haul, recovery and tonnage. The values below apply to every mine.</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {mines.map((m) => <button key={m.id} onClick={() => setSel(m.id)} style={{ ...btn2, flex: '0 0 auto', padding: '0 14px' }}>{nm(m)}</button>)}
          </div>
        </div>
      ) : (
        <div style={{ ...card, padding: '6px 16px 12px', gap: 0 }}>
          <div style={{ ...kick, padding: '10px 0 8px' }}>MINE NAME</div>
          <input ref={nameRef} value={mine.name} onChange={(e) => renameMine(mine.id, e.target.value)} placeholder="e.g. Baraha · Taouz"
            onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
            style={{ height: 46, borderRadius: 10, border: `1px solid ${K.bd}`, background: K.sub, color: K.fg, padding: '0 12px', fontFamily: 'inherit', fontSize: 16, fontWeight: 600, outline: 'none', marginBottom: 6 }} />
          <div style={{ ...kick, padding: '12px 0 6px' }}>{mineGroup[0]}</div>
          {levers(mineGroup[1])}
          {mines.length > 1 && <button onClick={() => (confirmDel ? delMine(mine.id) : setConfirmDel(true))}
            style={{ ...btn2, marginTop: 10, color: confirmDel ? K.red : K.mute, borderColor: confirmDel ? K.red : K.bd }}>
            {confirmDel ? 'Tap again to delete ' + nm(mine) : 'Delete this mine'}
          </button>}
        </div>
      )}
      <div style={{ ...card, gap: 8 }}>
        <div style={kick}>PORT · ALL MINES</div>
        <Seg opts={[['Agadir', 'Agadir'], ['Nador', 'Nador'], ['Casablanca', 'Casablanca']]} val={p.port_name} set={(v) => upd({ port_name: v })} />
      </div>
      {shared.map(([title, items]) => (
        <div key={title} style={{ ...card, padding: '6px 16px 10px', gap: 0 }}>
          <div style={{ ...kick, padding: '10px 0 6px' }}>{title}</div>
          {levers(items)}
        </div>
      ))}
      {!isAll && <div style={{ fontSize: 12, color: K.mute, lineHeight: 1.45, padding: '0 2px' }}>
        Per tonne of concentrate: {r.feed.toFixed(2)} t feed, {r.tailT.toFixed(2)} t tailings, {(Math.max(0, p.loss) / p.rec).toFixed(2)} t lost.
      </div>}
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
function RecTab({ p, r, upd, isAll, mines, shared, setSel, PT, F, pct, mc, usd, fx, nm }) {
  if (isAll) {
    const rows = mines.map((m) => ({ m, c: compute({ ...shared, ...m.v }) }));
    return (
      <>
        <div style={{ ...card, padding: '4px 16px', gap: 0 }}>
          <div style={{ ...kick, padding: '12px 0 6px' }}>RECOVERY NOW VS BREAK-EVEN</div>
          {rows.map(({ m, c }) => {
            const be = c.beRec, ok = be != null && be > 0 && be < m.v.rec, reach = be != null && be < 1;
            const w = (x) => (Math.min(1, Math.max(0, (x - 0.4) / 0.55)) * 100).toFixed(1) + '%';
            return (
              <button key={m.id} onClick={() => setSel(m.id)} style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '11px 0', border: 0, borderTop: `1px solid ${K.line}`, background: 'transparent', color: K.fg, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ fontSize: 14, fontWeight: 700 }}>{nm(m)}<span style={{ color: K.dim, fontWeight: 400 }}> ›</span></span>
                  <span style={{ fontSize: 12, color: K.mute }}>now <b style={{ color: K.fg }}>{pct(m.v.rec)}</b> · needs <b style={{ color: ok ? K.green : K.red }}>{!reach ? 'not reachable' : be <= 0 ? 'any' : pct(be)}</b></span>
                </span>
                <span style={{ position: 'relative', height: 6, background: '#1A2028', borderRadius: 2 }}>
                  <span style={{ position: 'absolute', left: 0, height: 6, borderRadius: 2, width: w(m.v.rec), background: ok ? K.green : K.red }} />
                  {reach && be > 0 && <span style={{ position: 'absolute', left: w(be), top: -3, width: 2, height: 12, background: K.amber }} />}
                </span>
              </button>);
          })}
        </div>
        <div style={{ fontSize: 12, color: K.mute, lineHeight: 1.45, padding: '0 2px' }}>Bar from 40% to 95%. The amber mark is the recovery each mine needs to break even at {p.sale} USD. Tap a mine for its curve.</div>
      </>
    );
  }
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
  const pt1 = conv(fobAt(p, p.rec - 0.005)) - conv(fobAt(p, p.rec + 0.005));
  const rows = [0.55, 0.6, 0.65, 0.7, 0.75, 0.8];
  if (!rows.includes(+p.rec.toFixed(2))) { rows.push(+p.rec.toFixed(2)); rows.sort(); }
  return (
    <>
      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={kick}>RECOVERY</div>
          <Stepper v={pct(p.rec)} minus={() => upd({ rec: Math.max(0.2, +(p.rec - 0.01).toFixed(3)) })} plus={() => upd({ rec: Math.min(0.95, +(p.rec + 0.01).toFixed(3)) })} label="recovery" />
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: G, fontSize: 32, fontWeight: 600 }}>{PT(pt1 * (usd ? fx : 1))}</span>
          <span style={{ fontSize: 13, color: K.mute }}>saved on FOB cost per extra point</span>
        </div>
        <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }} role="img" aria-label="FOB cost by recovery">
          <line x1="10" x2={W - 10} y1={y(sale)} y2={y(sale)} stroke={K.green} strokeDasharray="3 4" strokeWidth="1.2" />
          <text x={W - 10} y={y(sale) - 5} textAnchor="end" fontSize="10" fill={K.green} fontWeight="600">Sale {usd ? sale.toFixed(0) : Math.round(sale).toLocaleString('en-US')}</text>
          <polyline points={pts} fill="none" stroke={K.fg} strokeWidth="1.8" strokeLinejoin="round" />
          {be && <><line x1={x(be)} x2={x(be)} y1="8" y2={H - 20} stroke={K.amber} strokeWidth="1.2" /><text x={be > 0.72 ? x(be) - 4 : x(be) + 4} textAnchor={be > 0.72 ? 'end' : 'start'} y="18" fontSize="10" fill={K.amber} fontWeight="600">Break-even {pct(be)}</text></>}
          <circle cx={cx} cy={cy} r="4.5" fill={K.bg} stroke={K.green} strokeWidth="2" />
          {[0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((R) => <text key={R} x={x(R)} y={H - 4} fontSize="10" fill={K.mute} textAnchor="middle">{Math.round(R * 100)}%</text>)}
        </svg>
      </div>

      <div style={{ ...card, padding: '4px 16px', gap: 0 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', ...kick, padding: '12px 0 6px' }}>
          <span>RECOVERY</span><span style={{ textAlign: 'right' }}>FOB</span><span style={{ textAlign: 'right' }}>MARGIN</span><span style={{ textAlign: 'right' }}>MONTH</span>
        </div>
        {rows.map((R) => { const c = compute({ ...p, rec: R }); const on = Math.abs(R - p.rec) < 0.001; return (
          <button key={R} onClick={() => upd({ rec: R })} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', padding: '10px 0', border: 0, borderTop: `1px solid ${K.line}`, fontSize: 13, background: 'transparent', color: K.fg, fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left', fontWeight: on ? 700 : 500 }}>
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

/* ───────────────────────── MINES ───────────────────────── */
function MinesTab({ mines, shared, blend, sel, setSel, setTab, addMine, PT, F, fT, pct, mc, nm }) {
  const open = (id) => { setSel(id); setTab('cost'); };
  const fobs = mines.map((m) => compute({ ...shared, ...m.v }).fob), saleM = shared.sale * shared.fx;
  const max = Math.max(...fobs, saleM) * 1.02, lo = Math.min(...fobs, saleM) * 0.85;
  return (
    <>
      <button onClick={() => addMine(null)} style={{ height: 48, borderRadius: 12, border: 0, background: K.fg, color: K.bg, fontFamily: 'inherit', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>+ Register a mine</button>
      {mines.length > 1 && blend && (
        <button onClick={() => open('all')} style={{ ...card, color: K.fg, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer', border: `1px solid ${sel === 'all' ? '#3A434F' : K.cardBd}`, gap: 8 }}>
          <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', width: '100%' }}>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span style={kick}>AVERAGE OF {mines.length} MINES</span>
              <span style={{ fontSize: 12, color: K.mute }}>Weighted by feed · {fT(blend.p.feedMonth)}/month · {pct(blend.p.rec)} recovery</span>
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
              <span style={{ fontFamily: G, fontSize: 20, fontWeight: 600, whiteSpace: 'nowrap' }}>{PT(blend.fob)}</span>
              <span style={{ fontSize: 11, color: mc(blend.margin), fontWeight: 600 }}>{PT(blend.margin, true)}</span>
            </span>
          </span>
        </button>
      )}
      <div style={{ ...card, padding: '4px 16px', gap: 0 }}>
        <div style={{ ...kick, padding: '12px 0 6px' }}>{mines.length} {mines.length === 1 ? 'MINE' : 'MINES'} · TAP TO OPEN</div>
        {mines.map((m) => { const c = compute({ ...shared, ...m.v }); return (
          <MineRow key={m.id} onClick={() => open(m.id)} name={nm(m)} sub={`${m.v.ore} MAD feed · haul ${m.v.log1} · ${pct(m.v.rec)} · ${fT(m.v.feedMonth)}/month`}
            fob={PT(c.fob)} margin={PT(c.margin, true)} mcol={mc(c.margin)} fobV={c.fob} max={max} lo={lo} sale={saleM} />); })}
      </div>
      <div style={{ fontSize: 12, color: K.mute, lineHeight: 1.45, padding: '0 2px' }}>
        Each mine keeps its own price, haul, recovery, losses and monthly tonnage. Jigging, port, tailings value and sale price are the same for all. The white mark on each bar is the sale price.
      </div>
    </>
  );
}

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
