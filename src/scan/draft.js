// Pages not saved yet are kept on this phone, so a call, a crash or a closed app never loses them.
const open = () => new Promise((ok, no) => { const r = indexedDB.open("bpiscan-draft", 1); r.onupgradeneeded = () => r.result.createObjectStore("pages", { keyPath: "id" }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function tx(mode, fn) {
  try { const db = await open(); return await new Promise((ok, no) => { const t = db.transaction("pages", mode), r = fn(t.objectStore("pages")); t.oncomplete = () => { db.close(); ok(r?.result); }; t.onerror = t.onabort = () => { db.close(); no(t.error); }; }); }
  catch (e) { console.warn("draft:", e?.message); return null; }
}
export const draftPut = (page, order, extra) => page.raw && tx("readwrite", s => s.put({ id: page.id, raw: page.raw, corners: page.corners, rot: page.rot, kind: page.kind, order, ...extra }));
export const draftDelete = id => tx("readwrite", s => s.delete(id));
export const draftClear = () => tx("readwrite", s => s.clear());
export const draftLoad = async () => ((await tx("readonly", s => s.getAll())) || []).filter(p => p.raw).sort((a, b) => a.order - b.order);
