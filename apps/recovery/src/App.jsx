import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULTS, compute, blendFull, maxOreFor } from './model.js';
import { watchMines, putMine, dropMine } from './cloud.js';
import { sharePdf, emailPdf, whatsappPdf, canShareFiles } from './pdf.js';

const K = {
  bg: '#0B0D10', card: '#12161B', cardBd: '#1E242C', line: '#1A1F26', bd: '#262D36', sub: '#0F1317',
  fg: '#E9EDF1', mute: '#8B949E', soft: '#B9C2CC', dim: '#5E6772',
  green: '#34D399', amber: '#F5B841', red: '#F07167', blue: '#7C93B5', steel: '#56677B',
};
const G = "'Space Grotesk', Inter, sans-serif";
const LS3 = 'recovery-v3';
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const BASE = { ...DEFAULTS };

function initial() {
  const v3 = load(LS3, null);
  if (v3 && v3.mines) return { ...v3, calc: { ...BASE, ...v3.calc }, mines: v3.mines.map((m) => ({ ...m, p: { ...BASE, ...m.p } })) };
  const v2 = load('recovery-v2', null);
  if (v2 && v2.mines) {
    const shared = { ...v2.shared };
    if (!v2.mig40) { shared.tail = 40; shared.fx = 10; }
    const mines = v2.mines.map((m) => ({ id: m.id, name: m.name || 'Mine', p: { ...BASE, ...shared, ...m.v } }));
    return { calc: { ...BASE, ...shared, name: '' }, mines };
  }
  return { calc: { ...BASE, name: '' }, mines: [] };
}

// every input: label, unit, step, min, max
const F = {
  ore:       { l: 'Barite price', u: 'MAD/t', st: 10, mn: 0, mx: 3000 },
  log1:      { l: 'Truck to Nkob', u: 'MAD/t', st: 5, mn: 0, mx: 1000 },
  jig:       { l: 'Jigging cost', u: 'MAD/t', st: 5, mn: 0, mx: 1000 },
  rec:       { l: 'Recovery', u: '%', st: 0.01, mn: 0.2, mx: 0.95, pct: true },
  loss:      { l: 'Dust lost', u: '%', st: 0.005, mn: 0, mx: 0.3, pct: true },
  tail:      { l: 'Tailings value', u: 'USD/t', st: 1, mn: 0, mx: 300 },
  log2:      { l: 'Truck to port', u: 'MAD/t', st: 5, mn: 0, mx: 2000 },
  port:      { l: 'Port fees', u: 'MAD/t', st: 5, mn: 0, mx: 1000 },
  sale:      { l: 'Sale price FOB', u: 'USD/t', st: 1, mn: 0, mx: 500 },
  fx:        { l: 'Exchange rate', u: 'MAD/USD', st: 0.1, mn: 5, mx: 15 },
  feedMonth: { l: 'Tonnes per month', u: 't', st: 250, mn: 0, mx: 100000 },
  sg:        { l: 'Density (S.G.)', u: 'g/cm³', st: 0.01, mn: 2, mx: 5 },
};
const GROUPS = [['1 · THE MINE', ['ore', 'sg', 'log1']], ['2 · JIGGING IN NKOB', ['rec', 'loss', 'jig', 'log2']], ['3 · PORT', ['port', 'sale', 'tail', 'fx', 'feedMonth']]];

const card = { background: K.card, border: `1px solid ${K.cardBd}`, borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 };
const kick = { fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', color: K.mute };
const sqBtn = { width: 32, height: 32, flexShrink: 0, borderRadius: 8, border: `1px solid ${K.bd}`, background: K.sub, color: K.fg, fontSize: 17, lineHeight: 1, cursor: 'pointer', fontFamily: 'inherit', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' };
const btn2 = { flex: 1, height: 42, borderRadius: 10, border: `1px solid ${K.bd}`, background: 'transparent', color: K.fg, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' };
const clampK = (k, v) => Math.min(F[k].mx, Math.max(F[k].mn, +(+v).toFixed(4)));

export default function App() {
  const [st, setSt] = useState(initial);
  const [cur, setCur] = useState(() => load('recovery-cur', 'MAD'));
  const [open, setOpen] = useState(null); // mine id or 'avg'
  const [flash, setFlash] = useState(null);
  const [sync, setSync] = useState('connecting');
  const minesRef = useRef(st.mines);
  minesRef.current = st.mines;
  useEffect(() => {
    let migrated = load('recovery-cloud-migrated', false);
    return watchMines((list, meta) => {
      if (!meta.fromCache && !migrated) {
        // first time on this device: send mines that only exist here to the cloud
        const have = new Set(list.map((m) => m.id));
        minesRef.current.filter((m) => !have.has(m.id)).forEach((m) => putMine(m));
        migrated = true; save('recovery-cloud-migrated', true);
        if (minesRef.current.some((m) => !have.has(m.id))) return;
      }
      if (meta.fromCache && list.length === 0 && minesRef.current.length) { setSync('offline'); return; } // keep local list until the cloud answers
      setSt((s) => ({ ...s, mines: list.map((m) => ({ ...m, p: { ...BASE, ...m.p } })) }));
      setSync(meta.fromCache ? 'offline' : meta.pending ? 'saving' : 'synced');
    }, () => setSync('offline'));
  }, []);
  useEffect(() => save(LS3, st), [st]);
  useEffect(() => save('recovery-cur', cur), [cur]);
  useEffect(() => { document.body.style.overflow = open ? 'hidden' : ''; }, [open]);

  const usd = cur === 'USD';
  const fm = useMemo(() => fmtFor(usd), [usd]);
  const { calc, mines } = st;
  const setCalc = (o) => setSt((s) => ({ ...s, calc: { ...s.calc, ...o } }));
  const updMine = (id, o) => {
    const m0 = minesRef.current.find((m) => m.id === id); if (!m0) return;
    const m1 = { ...m0, ...o, p: { ...m0.p, ...(o.p || {}) } };
    minesRef.current = minesRef.current.map((m) => (m.id === id ? m1 : m));
    setSt((s) => ({ ...s, mines: s.mines.map((m) => (m.id === id ? m1 : m)) }));
    putMine(m1);
  };
  const saveCalc = () => {
    const name = (calc.name || '').trim() || 'Mine ' + (mines.length + 1);
    const { name: _n, editId, ...p } = calc;
    const id = editId && mines.some((m) => m.id === editId) ? editId : uid();
    const prev = mines.find((m) => m.id === id);
    const mine = { ...(prev || {}), id, name, p, created: prev?.created || Date.now() };
    setSt((s) => ({ ...s, calc: { ...s.calc, name: '', editId: null },
      mines: s.mines.some((m) => m.id === id) ? s.mines.map((m) => (m.id === id ? mine : m)) : [mine, ...s.mines] }));
    putMine(mine);
    setFlash(id); setTimeout(() => setFlash(null), 1800);
    setTimeout(() => document.getElementById('list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  const delMine = (id) => { setOpen(null); setSt((s) => ({ ...s, mines: s.mines.filter((m) => m.id !== id) })); dropMine(id); };
  const dupMine = (m) => { const id = uid(); const c = { id, name: m.name + ' (copy)', p: { ...m.p }, created: Date.now() }; setSt((s) => ({ ...s, mines: [c, ...s.mines] })); putMine(c); setOpen(id); };
  const toCalc = (m) => { setOpen(null); setCalc({ ...m.p, name: m.name, editId: m.id }); setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 30); };

  const rc = useMemo(() => compute(calc), [calc]);
  const avg = useMemo(() => (mines.length > 1 ? blendFull(mines.map((m) => m.p)) : null), [mines]);
  const editing = calc.editId && mines.find((m) => m.id === calc.editId);

  return (
    <div style={{ minHeight: '100%', background: K.bg, color: K.fg, fontFamily: 'Inter, system-ui, sans-serif', fontVariantNumeric: 'tabular-nums' }}>
      <div style={{ maxWidth: 520, margin: '0 auto', padding: '0 16px calc(env(safe-area-inset-bottom) + 110px)' }}>
        <header style={{ padding: 'calc(env(safe-area-inset-top) + 18px) 4px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img src="/icon-192.png?v=4" alt="" width="44" height="44" style={{ borderRadius: 11, display: 'block' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={kick}>NKOB JIG PLANT · FOB COST</div>
              <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1.05 }}>Recovery</h1>
            </div>
          </div>
          <Seg opts={[['MAD', 'MAD'], ['USD', 'USD']]} val={cur} set={setCur} />
        </header>

        {/* ── Calculator ── */}
        <div style={{ ...card, gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={kick}>{editing ? 'EDITING · ' + editing.name.toUpperCase() : 'NEW ESTIMATE'}</span>
            {editing && <button onClick={() => setCalc({ editId: null, name: '' })} style={{ border: 0, background: 'transparent', color: K.mute, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>Start new ✕</button>}
          </div>
          <input value={calc.name || ''} onChange={(e) => setCalc({ name: e.target.value })} placeholder="Mine name, e.g. Baraha · Taouz"
            style={{ height: 48, borderRadius: 12, border: `1px solid ${K.bd}`, background: K.sub, color: K.fg, padding: '0 14px', fontFamily: 'inherit', fontSize: 16, fontWeight: 600, outline: 'none' }} />
          {GROUPS.map(([g, keys]) => (
            <div key={g} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ ...kick, fontSize: 10 }}>{g}</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 8 }}>
                {keys.map((k) => <Tile key={k} k={k} val={calc[k]} set={(v) => setCalc({ [k]: v })} />)}
              </div>
            </div>
          ))}
          <button onClick={() => setCalc({ ...BASE, name: calc.name, editId: calc.editId })} style={{ alignSelf: 'flex-start', border: 0, background: 'transparent', color: K.dim, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}>Reset values</button>
        </div>

        {/* ── Saved list ── */}
        <div id="list" style={{ scrollMarginTop: 12, display: 'flex', flexDirection: 'column', gap: 10, marginTop: 22 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '0 4px' }}>
            <span style={kick}>SAVED MINES · {mines.length}</span>
            <span style={{ fontSize: 11, color: sync === 'synced' ? K.green : sync === 'offline' ? K.amber : K.dim, display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 6, height: 6, borderRadius: 3, background: 'currentColor' }} />
              {sync === 'synced' ? 'Synced · all devices' : sync === 'offline' ? 'Offline · will sync' : sync === 'saving' ? 'Saving…' : 'Connecting…'}
            </span>
          </div>
          {mines.length === 0 && <div style={{ ...card, alignItems: 'center', color: K.mute, fontSize: 13, padding: 28 }}>Fill in the numbers above and tap Save.</div>}
          {avg && (
            <ListRow onClick={() => setOpen('avg')} title={`Average · ${mines.length} mines`} sub={`${fm.pct(avg.p.rec)} recovery · ${avg.inProfit}/${mines.length} in profit · by tonnes`}
              fob={fm.PT(avg.fob, false, avg.p.fx)} m={avg.margin} mf={avg.margin * avg.p.rec} fx={avg.p.fx} fm={fm} avg />
          )}
          {mines.map((m) => { const c = compute(m.p); return (
            <ListRow key={m.id} onClick={() => setOpen(m.id)} title={m.name} sub={`Barite ${m.p.ore} MAD · ${fm.pct(m.p.rec)} · sells ${m.p.sale} USD`}
              fob={fm.PT(c.fob, false, m.p.fx)} m={c.margin} mf={c.margin * m.p.rec} fx={m.p.fx} fm={fm} hi={flash === m.id} />); })}
        </div>
      </div>

      {/* ── Live result + save ── */}
      {!open && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, background: 'rgba(11,13,16,0.92)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', borderTop: `1px solid ${K.line}`, padding: '10px 16px calc(env(safe-area-inset-bottom) + 10px)' }}>
          <div style={{ maxWidth: 520, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ flex: 1, display: 'flex', gap: 18, minWidth: 0 }}>
              <span style={{ display: 'flex', flexDirection: 'column' }}><span style={{ fontSize: 10, color: K.mute, fontWeight: 600, letterSpacing: '0.06em' }}>FOB COST</span><span style={{ fontFamily: G, fontSize: 20, fontWeight: 600, whiteSpace: 'nowrap' }}>{fm.PT(rc.fob, false, calc.fx)}</span></span>
              <span style={{ display: 'flex', flexDirection: 'column' }}><span style={{ fontSize: 10, color: K.mute, fontWeight: 600, letterSpacing: '0.06em' }}>MARGIN / T BARITE</span><span style={{ fontFamily: G, fontSize: 20, fontWeight: 600, whiteSpace: 'nowrap', color: mcol(rc.margin, calc.fx) }}>{fm.PT(rc.margin * calc.rec, true, calc.fx)}</span></span>
            </div>
            <button onClick={saveCalc} style={{ height: 48, padding: '0 22px', borderRadius: 12, border: 0, background: K.fg, color: K.bg, fontFamily: 'inherit', fontSize: 15, fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}>{editing ? 'Update' : 'Save'}</button>
          </div>
        </div>
      )}

      {open && (open === 'avg'
        ? avg && <Overview avg mines={mines} r={avg} p={avg.p} fm={fm} close={() => setOpen(null)} openMine={setOpen} cur={cur} setCur={setCur} />
        : (() => { const m = mines.find((x) => x.id === open); return m ? <Overview key={m.id} mine={m} p={m.p} r={compute(m.p)} fm={fm} close={() => setOpen(null)}
            upd={(o) => updMine(m.id, { p: o })} rename={(name) => updMine(m.id, { name })} del={() => delMine(m.id)} dup={() => dupMine(m)} toCalc={() => toCalc(m)} cur={cur} setCur={setCur} /> : null; })())}
    </div>
  );
}

function fmtFor(usd) {
  const sgn = (v) => (v < 0 ? '−' : '');
  const conv = (mad, fx) => (usd ? mad / fx : mad);
  const num = (v) => (usd ? Math.abs(v).toFixed(1) : Math.round(Math.abs(v)).toLocaleString('en-US'));
  return {
    usd,
    PT: (mad, plus, fx, unit = true) => { const v = conv(mad, fx); return (plus && v > 0.05 ? '+' : sgn(v)) + num(v) + (unit ? (usd ? ' USD/t' : ' MAD/t') : ''); },
    N: (mad, fx) => num(conv(mad, fx)),
    M: (mad, fx) => { const v = conv(mad, fx), a = Math.abs(v), u = usd ? ' USD' : ' MAD';
      if (a >= 1e6) return sgn(v) + (a / 1e6).toFixed(2) + ' M' + u; if (a >= 1e4) return sgn(v) + (a / 1e3).toFixed(1) + 'k' + u; return sgn(v) + Math.round(a).toLocaleString('en-US') + u; },
    unit: usd ? 'USD/t' : 'MAD/t',
    pct: (x) => (x < 0 ? '−' : '') + (Math.abs(x) * 100).toFixed(Math.abs(x * 100 - Math.round(x * 100)) > 0.05 ? 1 : 0) + '%',
    t: (t) => Math.round(t).toLocaleString('en-US') + ' t',
  };
}
const mcol = (m, fx) => (m >= 5 * fx ? K.green : m >= 0 ? K.amber : K.red);
const showVal = (k, v) => (F[k].pct ? +(v * 100).toFixed(1) : +(+v).toFixed(2));

function Seg({ opts, val, set }) {
  return (
    <div style={{ display: 'flex', border: `1px solid ${K.bd}`, borderRadius: 10, padding: 2, gap: 2, flexShrink: 0 }}>
      {opts.map(([k, l]) => (
        <button key={k} onClick={() => set(k)} style={{ minWidth: 48, height: 32, padding: '0 10px', border: 0, borderRadius: 8, fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer', background: val === k ? K.fg : 'transparent', color: val === k ? K.bg : K.mute }}>{l}</button>
      ))}
    </div>
  );
}

/* number with − / + squares; tap the number to type */
function Num({ k, val, set, compact }) {
  const f = F[k], shown = showVal(k, val);
  const [edit, setEdit] = useState(null);
  const commit = () => { if (edit !== null && edit !== '' && !isNaN(+edit)) set(clampK(k, f.pct ? +edit / 100 : +edit)); setEdit(null); };
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <button aria-label={'Lower ' + f.l} onClick={() => set(clampK(k, val - f.st))} style={sqBtn}>−</button>
      <input inputMode="decimal" value={edit ?? shown} onFocus={(e) => { setEdit(String(shown)); setTimeout(() => e.target.select(), 0); }}
        onChange={(e) => setEdit(e.target.value.replace(',', '.'))} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
        style={{ width: compact ? 52 : 0, flex: compact ? '0 0 auto' : 1, minWidth: 0, textAlign: 'center', background: 'transparent', border: 0, borderBottom: `1px dashed ${edit !== null ? K.fg : 'transparent'}`, color: K.fg, fontFamily: 'inherit', fontSize: compact ? 14 : 17, fontWeight: 700, padding: '2px 0', outline: 'none' }} />
      <button aria-label={'Raise ' + f.l} onClick={() => set(clampK(k, val + f.st))} style={sqBtn}>+</button>
    </span>
  );
}

function Tile({ k, val, set }) {
  const f = F[k];
  return (
    <div style={{ background: K.sub, border: `1px solid ${K.line}`, borderRadius: 12, padding: '10px 10px 8px', display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: K.soft, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.l}</span>
        <span style={{ fontSize: 10, color: K.dim, flexShrink: 0 }}>{f.u}</span>
      </span>
      <Num k={k} val={val} set={set} />
    </div>
  );
}

function ListRow({ onClick, title, sub, fob, m, mf, fx, fm, avg, hi }) {
  return (
    <button onClick={onClick} style={{ ...card, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '14px 16px', color: K.fg, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer',
      border: `1px solid ${hi ? K.green : avg ? '#2A323C' : K.cardBd}`, background: avg ? '#151A20' : K.card, transition: 'border-color .4s' }}>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <span style={{ fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
          {avg && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>}
          {title}
        </span>
        <span style={{ fontSize: 11, color: K.mute }}>{sub}</span>
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
          <span style={{ fontFamily: G, fontSize: 17, fontWeight: 600, color: mcol(m, fx) }}>{fm.PT(mf, true, fx, false)} <span style={{ fontSize: 11, fontFamily: 'Inter', color: K.mute, fontWeight: 500 }}>/t barite</span></span>
          <span style={{ fontSize: 11, color: K.mute }}>FOB {fob}</span>
        </span>
        <span style={{ color: K.dim, fontSize: 18 }}>›</span>
      </span>
    </button>
  );
}

/* ───────────────────────── MINE OVERVIEW ───────────────────────── */
function Overview({ mine, avg, mines, p, r, fm, close, upd, rename, del, dup, toCalc, openMine, cur, setCur }) {
  const [snap] = useState(() => (mine ? { ...mine.p } : null));
  const [delAsk, setDelAsk] = useState(false);
  const ref = useRef(null);
  useEffect(() => { ref.current && ref.current.scrollTo(0, 0); }, [mine?.id, avg]);
  const fx = p.fx;
  const changed = mine && Object.keys(snap).some((k) => snap[k] !== mine.p[k]);
  const feedSum = r.lines.filter((l) => l.basis === 'feed').reduce((a, l) => a + l.v, 0);
  const exw = feedSum - r.credit;
  const edit = !avg;
  const setK = (k) => (v) => upd({ [k]: v });
  const L = Object.fromEntries(r.lines.map((l) => [l.k, l.v]));
  const feedTx = (k) => `MAD per t of barite × ${r.feed.toFixed(2)}`;

  const line = (k, label, sub, v, color) => (
    <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 0', borderTop: `1px solid ${K.line}` }}>
      <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{label}</span>
        <b style={{ fontSize: 15, color: color || K.fg, whiteSpace: 'nowrap' }}>{v}</b>
      </span>
      <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 11, color: K.mute, minWidth: 0 }}>{sub}</span>
        {k && edit && <Num k={k} val={p[k]} set={setK(k)} compact />}
      </span>
    </div>
  );
  const total = (label, v, color, size = 20) => (
    <div key={label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '12px 0', borderTop: `1px solid ${K.bd}` }}>
      <span style={{ fontSize: 14, fontWeight: 700 }}>{label}</span>
      <span style={{ fontFamily: G, fontSize: size, fontWeight: 600, color: color || K.fg }}>{v}</span>
    </div>
  );
  const portN = p.port_name || 'Agadir';

  return (
    <div style={{ position: 'fixed', inset: 0, background: K.bg, zIndex: 10, display: 'flex', flexDirection: 'column', animation: 'up .22s ease-out' }}>
      <style>{'@keyframes up{from{transform:translateY(24px);opacity:.4}to{transform:none;opacity:1}}'}</style>
      <div style={{ padding: 'calc(env(safe-area-inset-top) + 12px) 16px 10px', borderBottom: `1px solid ${K.line}` }}>
        <div style={{ maxWidth: 520, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <button onClick={close} style={{ border: 0, background: 'transparent', color: K.soft, fontFamily: 'inherit', fontSize: 15, fontWeight: 600, cursor: 'pointer', padding: '8px 0' }}>‹ Mines</button>
          <Seg opts={[['MAD', 'MAD'], ['USD', 'USD']]} val={cur} set={setCur} />
        </div>
      </div>
      <div ref={ref} style={{ flex: 1, overflowY: 'auto' }}>
        <div style={{ maxWidth: 520, margin: '0 auto', padding: '16px 16px calc(env(safe-area-inset-bottom) + 32px)', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '0 4px' }}>
            <span style={kick}>{avg ? `WEIGHTED BY TONNES · ${mines.length} MINES` : 'MINE · TAP NAME TO RENAME'}</span>
            {avg ? <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700 }}>Average of all mines</h1>
              : <input value={mine.name} onChange={(e) => rename(e.target.value)} style={{ margin: 0, fontSize: 26, fontWeight: 700, background: 'transparent', border: 0, color: K.fg, fontFamily: 'inherit', padding: 0, outline: 'none', width: '100%' }} />}
          </div>

          <div style={card}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={kick}>FOB COST</span>
                <span style={{ fontFamily: G, fontSize: 34, fontWeight: 600, lineHeight: 1 }}>{fm.N(r.fob, fx)}</span>
                <span style={{ fontSize: 12, color: K.mute }}>{fm.unit} · {portN}</span>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={kick}>MARGIN / T BARITE</span>
                <span style={{ fontFamily: G, fontSize: 34, fontWeight: 600, lineHeight: 1, color: mcol(r.margin, fx) }}>{(r.margin > 0 ? '+' : r.margin < 0 ? '−' : '') + fm.N(Math.abs(r.margin * p.rec), fx)}</span>
                <span style={{ fontSize: 12, color: K.mute }}>{fm.unit} of barite bought</span>
              </span>
            </div>
            {r.concMonth > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 6 }}>
                <Mini l="PER MONTH" v={fm.M(r.profitMonth, fx)} c={mcol(r.margin, fx)} />
                <Mini l="CONCENTRATE" v={fm.t(r.concMonth)} />
                <Mini l="TAILINGS" v={fm.t(r.tailMonth)} />
              </div>
            )}
            {changed && <button onClick={() => upd(snap)} style={{ ...btn2, flex: 'none', height: 36, color: K.amber, borderColor: '#4A3B1A' }}>Undo changes since opening</button>}
          </div>
          {!avg && <ShareBar mine={mine} />}

          <div style={{ ...card, padding: '6px 16px 4px', gap: 0 }}>
            <div style={{ ...kick, padding: '10px 0 6px', display: 'flex', justifyContent: 'space-between' }}><span>COSTS PER T CONCENTRATE</span>{edit && <span style={{ color: K.dim }}>tap − +</span>}</div>
            <div style={{ ...kick, fontSize: 10, color: K.dim, padding: '14px 0 2px' }}>1 · THE MINE</div>
            {line('ore', 'Barite price', feedTx('ore'), fm.PT(L.ore, false, fx, false))}
            {line('sg', 'Density', 'S.G. of the barite bought', (+p.sg).toFixed(2))}
            {line('log1', 'Truck to Nkob', feedTx('log1'), fm.PT(L.log1, false, fx, false))}
            <div style={{ ...kick, fontSize: 10, color: K.dim, padding: '14px 0 2px' }}>2 · JIGGING IN NKOB</div>
            {line('rec', 'Recovery', `% · ${r.feed.toFixed(2)} t barite per t concentrate`, fm.pct(p.rec))}
            {line('jig', 'Jigging cost', feedTx('jig'), fm.PT(L.jig, false, fx, false))}
            {line('tail', 'Tailings sold', `USD per t · ${r.tailT.toFixed(2)} t sold EXW`, fm.PT(-r.credit, false, fx, false), K.green)}
            {total('At Nkob (EXW)', fm.PT(exw, false, fx), null, 17)}
            {line('log2', 'Truck to ' + portN, 'MAD per t concentrate', fm.PT(L.log2, false, fx, false))}
            <div style={{ ...kick, fontSize: 10, color: K.dim, padding: '14px 0 2px' }}>3 · PORT</div>
            {line('port', 'Port fees', 'MAD per t concentrate', fm.PT(L.port, false, fx, false))}
            {L.other ? line(null, 'Other costs', 'per t concentrate', fm.PT(L.other, false, fx, false)) : null}
            {total('FOB cost', fm.PT(r.fob, false, fx))}
            {line('sale', 'Sale price', `USD per t · × ${+(+fx).toFixed(2)} MAD`, fm.PT(r.saleMAD, false, fx, false))}
            {total(`Margin per t barite · (sale − FOB) × ${fm.pct(p.rec)}`, fm.PT(r.margin * p.rec, true, fx), mcol(r.margin, fx))}
            {edit && <div style={{ display: 'flex', gap: 8, padding: '2px 0 14px', flexWrap: 'wrap' }}>
              <MiniEdit k="loss" p={p} set={setK('loss')} />
              <MiniEdit k="fx" p={p} set={setK('fx')} />
              <MiniEdit k="feedMonth" p={p} set={setK('feedMonth')} />
            </div>}
          </div>

          {avg && (
            <div style={{ ...card, padding: '4px 16px', gap: 0 }}>
              <div style={{ ...kick, padding: '12px 0 6px' }}>MINES · BEST MARGIN FIRST</div>
              {mines.map((m) => ({ m, c: compute(m.p) })).sort((a, b) => b.c.margin * b.m.p.rec - a.c.margin * a.m.p.rec).map(({ m, c }) => (
                <button key={m.id} onClick={() => openMine(m.id)} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '11px 0', border: 0, borderTop: `1px solid ${K.line}`, background: 'transparent', color: K.fg, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}><span style={{ fontSize: 14, fontWeight: 700 }}>{m.name} <span style={{ color: K.dim, fontWeight: 400 }}>›</span></span><span style={{ fontSize: 11, color: K.mute }}>{fm.t(m.p.feedMonth)}/month · {fm.pct(m.p.rec)}</span></span>
                  <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}><b style={{ color: mcol(c.margin, m.p.fx) }}>{fm.PT(c.margin * m.p.rec, true, m.p.fx, false)} <span style={{ fontSize: 11, color: K.mute, fontWeight: 500 }}>/t barite</span></b><span style={{ fontSize: 11, color: K.mute }}>FOB {fm.PT(c.fob, false, m.p.fx)}</span></span>
                </button>))}
            </div>
          )}

          <WhereRockGoes p={p} />
          {!avg && <ChartRecovery p={p} r={r} fm={fm} />}
          {!avg && <ChartRock p={p} fm={fm} />}
          <HowCard p={p} fm={fm} />

          {!avg && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={toCalc} style={btn2}>Edit in calculator</button>
                <button onClick={dup} style={btn2}>Duplicate</button>
              </div>
              <button onClick={() => (delAsk ? del() : setDelAsk(true))} style={{ ...btn2, flex: 'none', color: delAsk ? K.red : K.mute, borderColor: delAsk ? K.red : K.bd }}>{delAsk ? 'Tap again to delete ' + mine.name : 'Delete'}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ShareBar({ mine }) {
  const [busy, setBusy] = useState(null);
  const run = (k, fn) => async () => { if (busy) return; setBusy(k); try { await fn(mine); } catch (e) { alert('Could not create the PDF: ' + e.message); } setBusy(null); };
  const ico = { pdf: 'M6 2h9l5 5v15H6zM14 2v6h6', up: 'M12 15V3M7 8l5-5 5 5M5 13v8h14v-8' };
  const I = ({ d }) => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
  const primary = { ...btn2, background: K.fg, color: K.bg, border: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 46, fontSize: 14 };
  if (canShareFiles()) return (
    <button onClick={run('share', sharePdf)} style={primary}><I d={ico.up} />{busy ? 'Preparing PDF…' : 'Share PDF · WhatsApp, Email…'}</button>
  );
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      <button onClick={run('dl', sharePdf)} style={{ ...primary, flex: 1.2 }}><I d={ico.pdf} />{busy === 'dl' ? '…' : 'PDF'}</button>
      <button onClick={run('mail', emailPdf)} style={{ ...btn2, height: 46 }}>{busy === 'mail' ? '…' : 'Email'}</button>
      <button onClick={run('wa', whatsappPdf)} style={{ ...btn2, height: 46 }}>{busy === 'wa' ? '…' : 'WhatsApp'}</button>
    </div>
  );
}

function MiniEdit({ k, p, set }) {
  return (
    <div style={{ flex: '1 1 140px', background: K.sub, border: `1px solid ${K.line}`, borderRadius: 10, padding: '8px 8px 6px', display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 11, color: K.mute, fontWeight: 600 }}>{F[k].l} <span style={{ color: K.dim, fontWeight: 400 }}>{F[k].u}</span></span>
      <Num k={k} val={p[k]} set={set} />
    </div>
  );
}

function Mini({ l, v, c }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, background: K.sub, borderRadius: 8, padding: 8, minWidth: 0 }}>
      <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.06em', color: K.mute }}>{l}</span>
      <span style={{ fontSize: 14, fontWeight: 700, color: c || K.fg }}>{v}</span>
    </div>
  );
}

function WhereRockGoes({ p }) {
  const R = p.rec, L = Math.max(0, p.loss), T = Math.max(0, 1 - R - L);
  const parts = [['Concentrate', R, K.fg, 'exported'], ['Tailings', T, K.green, 'sold EXW Nkob'], ['Dust', L, K.dim, 'lost']];
  return (
    <div style={card}>
      <div style={kick}>WHERE 100 T OF BARITE GOES</div>
      <div style={{ display: 'flex', gap: 8 }}>
        {parts.map(([l, x, c, s]) => (
          <div key={l} style={{ flex: Math.max(0.16, x), background: K.sub, borderRadius: 10, padding: '10px', borderTop: `3px solid ${c}`, minWidth: 0 }}>
            <div style={{ fontFamily: G, fontSize: 22, fontWeight: 600 }}>{+(x * 100).toFixed(1)}<span style={{ fontSize: 13, color: K.mute }}> t</span></div>
            <div style={{ fontSize: 12, fontWeight: 600 }}>{l}</div>
            <div style={{ fontSize: 10, color: K.mute, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LineChart({ xs, ys, xLab, cur, aria }) {
  const W = 340, H = 160, pl = 8, pr = 8, pt = 14, pb = 22;
  const all = [...ys, 0];
  const y0 = Math.min(...all), y1 = Math.max(...all), pad = (y1 - y0) * 0.12 || 1;
  const X = (i) => pl + (i / (xs.length - 1)) * (W - pl - pr), Y = (v) => pt + (1 - (v - (y0 - pad)) / (y1 - y0 + 2 * pad)) * (H - pt - pb);
  const pos = ys.map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ');
  const ticks = [0, Math.floor((xs.length - 1) / 2), xs.length - 1];
  const yz = Y(0);
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }} role="img" aria-label={aria}>
      <defs><clipPath id={aria + 'a'}><rect x="0" y="0" width={W} height={yz} /></clipPath><clipPath id={aria + 'b'}><rect x="0" y={yz} width={W} height={H} /></clipPath></defs>
      <line x1={pl} x2={W - pr} y1={yz} y2={yz} stroke={K.bd} strokeWidth="1" />
      <text x={W - pr} y={yz - 4} textAnchor="end" fontSize="10" fill={K.mute}>break-even</text>
      <polyline points={pos} fill="none" stroke={K.green} strokeWidth="2" strokeLinejoin="round" clipPath={`url(#${aria}a)`} />
      <polyline points={pos} fill="none" stroke={K.red} strokeWidth="2" strokeLinejoin="round" clipPath={`url(#${aria}b)`} />
      {cur != null && <circle cx={X(cur)} cy={Y(ys[cur])} r="5" fill={K.bg} stroke={K.fg} strokeWidth="2" />}
      {ticks.map((i) => <text key={i} x={X(i)} y={H - 6} fontSize="10" fill={K.mute} textAnchor={i === 0 ? 'start' : i === xs.length - 1 ? 'end' : 'middle'}>{xLab(xs[i])}</text>)}
    </svg>
  );
}

function ChartRecovery({ p, r, fm }) {
  const xs = []; for (let x = 0.45; x <= 0.9001; x += 0.01) xs.push(+x.toFixed(2));
  const conv = (v) => (fm.usd ? v / p.fx : v);
  const ys = xs.map((R) => conv(compute({ ...p, rec: R }).margin * R));
  const ci = xs.reduce((b, x, i) => (Math.abs(x - p.rec) < Math.abs(xs[b] - p.rec) ? i : b), 0);
  const be = r.beRec;
  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <span style={kick}>MARGIN BY RECOVERY</span>
        <span style={{ fontSize: 12, color: K.mute }}>break-even <b style={{ color: K.fg }}>{be == null || be >= 1 ? 'never' : be <= 0 ? 'any' : fm.pct(be)}</b></span>
      </div>
      <LineChart xs={xs} ys={ys} cur={ci} xLab={(x) => Math.round(x * 100) + '%'} aria="recov" />
      <div style={{ fontSize: 12, color: K.mute }}>Each extra point of recovery: <b style={{ color: K.fg }}>{fm.PT(compute({ ...p, rec: p.rec + 0.01 }).margin * (p.rec + 0.01) - r.margin * p.rec, true, p.fx)} per t barite</b></div>
    </div>
  );
}

function ChartRock({ p, fm }) {
  const lo = Math.max(0, Math.round((p.ore - 150) / 10) * 10), xs = []; for (let x = lo; x <= lo + 300; x += 10) xs.push(x);
  const conv = (v) => (fm.usd ? v / p.fx : v);
  const ys = xs.map((o) => conv(compute({ ...p, ore: o }).margin * p.rec));
  const ci = xs.reduce((b, x, i) => (Math.abs(x - p.ore) < Math.abs(xs[b] - p.ore) ? i : b), 0);
  const be = maxOreFor(p, 0), t10 = maxOreFor(p, 10 * p.fx);
  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span style={kick}>MARGIN BY BARITE PRICE</span>
        <span style={{ fontSize: 12, color: K.mute }}>MAD/t at the mine</span>
      </div>
      <LineChart xs={xs} ys={ys} cur={ci} xLab={(x) => x} aria="rock" />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <Mini l="MAX TO BREAK EVEN" v={Math.round(be) + ' MAD'} c={be >= p.ore ? K.green : K.red} />
        <Mini l="MAX FOR +10 USD/T" v={Math.round(t10) + ' MAD'} c={t10 >= p.ore ? K.green : K.red} />
      </div>
    </div>
  );
}

function HowCard({ p, fm }) {
  const [open, setOpen] = useState(false);
  const R = p.rec, Lo = Math.max(0, p.loss), Tq = Math.max(0, 1 - R - Lo);
  const perFeed = p.ore + p.log1 + p.jig, tailMAD = p.tail * p.fx;
  const spent = 100 * perFeed, back = 100 * Tq * tailMAD, conc = 100 * R;
  const exw = (spent - back) / conc, after = (p.log2 || 0) + (p.port || 0) + (p.other || 0);
  const n0 = (x) => (Math.round(x * 10) / 10).toLocaleString('en-US');
  const M = (v) => fm.M(v, p.fx);
  if (!open) return (
    <button onClick={() => setOpen(true)} style={{ ...card, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', color: K.fg, fontFamily: 'inherit', cursor: 'pointer', padding: '14px 16px' }}>
      <span style={kick}>HOW IT'S CALCULATED</span><span style={{ fontSize: 13, color: K.mute }}>show ›</span>
    </button>);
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
  return (
    <div style={{ ...card, padding: '4px 16px 16px', gap: 0 }}>
      <button onClick={() => setOpen(false)} style={{ ...kick, padding: '12px 0 6px', background: 'transparent', border: 0, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', justifyContent: 'space-between' }}><span>HOW IT'S CALCULATED · 100 T OF BARITE</span><span>HIDE</span></button>
      {step(1, 'Buy 100 t of barite', `${n0(p.ore)} mine + ${n0(p.log1)} truck + ${n0(p.jig)} jigging = ${n0(perFeed)} MAD per t`, M(spent))}
      {step(2, 'The plant splits it', `${n0(conc)} t concentrate · ${n0(100 * Tq)} t tailings · ${n0(100 * Lo)} t dust`, '')}
      {step(3, 'Sell the tailings', `${n0(100 * Tq)} t × ${n0(p.tail)} USD (${n0(tailMAD)} MAD)`, '−' + M(back), K.green)}
      {step(4, 'Concentrate cost at Nkob', `(${M(spent)} − ${M(back)}) ÷ ${n0(conc)} t`, fm.PT(exw, false, p.fx))}
      {step(5, 'Take it to the boat', `truck ${n0(p.log2)} + port ${n0(p.port)}${p.other ? ' + other ' + n0(p.other) : ''}`, '+' + fm.PT(after, false, p.fx))}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderTop: `1px solid ${K.line}`, padding: '10px 0 12px' }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>FOB cost</span>
        <span style={{ fontFamily: G, fontSize: 20, fontWeight: 600 }}>{fm.PT(exw + after, false, p.fx)}</span>
      </div>
      <div style={mono}>{`FOB = ( Mine + Truck + Jig
        − Tailings% × Tailings price )
        ÷ Recovery
      + Truck to port + Port fees

Tailings% = 100% − Recovery − Dust

= ( ${n0(p.ore)} + ${n0(p.log1)} + ${n0(p.jig)}
    − ${fm.pct(Tq)} × ${n0(tailMAD)} )
        ÷ ${fm.pct(R)}
      + ${n0(p.log2)} + ${n0(p.port)}${p.other ? ' + ' + n0(p.other) : ''}
= ${n0(exw + after)} MAD/t`}</div>
    </div>
  );
}
