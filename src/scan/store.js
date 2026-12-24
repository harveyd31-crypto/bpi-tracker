// BPI Scan storage: same Firebase project as BPI Tracker, separate encrypted documents.
//   scan-meta            salt + encrypted check value (verifies the passcode)
//   scan-folders         encrypted folder list            {_scanCfg}
//   scandoc-<id>         encrypted document info + thumb  {_scanTs, enc}
//   scanpage-<pid>-<k>   encrypted page image, in chunks  {data}
import { initializeApp, getApps } from "firebase/app";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, getDoc, getDocs, setDoc, deleteDoc, collection, query, orderBy, limit, onSnapshot, documentId, startAt, endAt } from "firebase/firestore";
import { deriveKey, encryptBytes, decryptBytes, encryptJSON, decryptJSON, randomBytes, b64 } from "./crypto.js";

const firebaseConfig = {
  apiKey: "AIzaSyDzg3HPJasesSozO7CXFlNBIQ-9n7n3ZN4",
  authDomain: "bpi-tracker-e0dab.firebaseapp.com",
  projectId: "bpi-tracker-e0dab",
  storageBucket: "bpi-tracker-e0dab.firebasestorage.app",
  messagingSenderId: "798502862536",
  appId: "1:798502862536:web:ff49a69f54b5f4b3e9effd",
};
const app = getApps()[0] || initializeApp(firebaseConfig);
let db;
try { db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch { db = initializeFirestore(app, {}); }

const ref = id => doc(db, "bpi", id);
let ring = [];                                   // extra keys (older keys from this phone)
export function setKeyRing(keys) { ring = keys.filter(Boolean); }
const all = key => [key, ...ring.filter(k => k !== key)];
const CHUNK = 800000; // characters per Firestore document (limit is ~1 MB)
const CHECK = "BPI-SCAN-OK";

export async function getMeta() {
  const s = await getDoc(ref("scan-meta"));
  return s.exists() ? s.data() : null;
}
export async function createVault(pass) {
  if ((await getDoc(ref("scan-meta"))).exists()) throw new Error("A passcode already exists. Reload and unlock instead.");
  const salt = b64.from(randomBytes(16));
  const key = await deriveKey(pass, salt);
  await setDoc(ref("scan-meta"), { salt, check: await encryptJSON(key, CHECK), createdAt: Date.now() });
  await saveFolders(key, DEFAULT_FOLDERS);
  return key;
}
// No-passcode vault: a random key kept on this phone (shown as a backup code in settings)
export async function createDeviceVault() {
  if ((await getDoc(ref("scan-meta"))).exists()) throw new Error("vault exists");
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  await setDoc(ref("scan-meta"), { type: "device", check: await encryptJSON(key, CHECK), createdAt: Date.now() });
  await saveFolders(key, DEFAULT_FOLDERS);
  return key;
}
export async function checkKey(key, meta) {
  try { return (await decryptJSON(key, meta.check)) === CHECK; } catch { return false; }
}
export async function hasAnyDocs() {
  const q = await getDocs(query(collection(db, "bpi"), orderBy("_scanTs", "desc"), limit(1)));
  return !q.empty;
}
// Give up on documents whose key is lost: delete them (and their page images), and make
// this phone's key the vault key so the app stops asking for a backup code.
export async function removeLockedDocs(key, ids) {
  for (const id of ids) {
    const pages = await getDocs(query(collection(db, "bpi"), orderBy(documentId()), startAt(`scanpage-${id}-`), endAt(`scanpage-${id}-\uf8ff`)));
    for (const p of pages.docs) await deleteDoc(p.ref);
    await deleteDoc(ref("scandoc-" + id));
  }
  await setDoc(ref("scan-meta"), { type: "device", check: await encryptJSON(key, CHECK), createdAt: Date.now() });
}
export async function resetVault() {
  await deleteDoc(ref("scan-meta"));
}
export async function unlock(pass, meta) {
  const key = await deriveKey(pass, meta.salt);
  try { if ((await decryptJSON(key, meta.check)) === CHECK) return key; } catch { /* wrong passcode */ }
  return null;
}

export const DEFAULT_FOLDERS = [
  { id: "personal", name: "Personal", color: "#2DD4BF" },
  { id: "id", name: "ID & Passport", color: "#F5B942" },
  { id: "work", name: "Work", color: "#60A5FA" },
  { id: "car", name: "Car", color: "#F87171" },
  { id: "house", name: "House", color: "#A78BFA" },
  { id: "receipts", name: "Receipts", color: "#FB923C" },
];

export function watchFolders(key, cb) {
  return onSnapshot(ref("scan-folders"), async s => {
    if (!s.exists()) return cb(DEFAULT_FOLDERS);
    try { cb(await decryptJSON(all(key), s.data().enc)); } catch { cb(DEFAULT_FOLDERS); }
  }, () => {});
}
export function saveFolders(key, folders) {
  return encryptJSON(key, folders).then(e => setDoc(ref("scan-folders"), { _scanCfg: 1, enc: e, updatedAt: Date.now() }));
}

export function watchDocs(key, cb) {
  const q = query(collection(db, "bpi"), orderBy("_scanTs", "desc"));
  return onSnapshot(q, { includeMetadataChanges: true }, async snap => {
    const out = []; const locked = [];
    for (const d of snap.docs) {
      try { out.push({ ...(await decryptJSON(all(key), d.data().enc)), id: d.id.replace("scandoc-", ""), _pending: d.metadata.hasPendingWrites }); }
      catch { locked.push(d.id.replace("scandoc-", "")); } // saved with a key this phone doesn't have
    }
    cb(out, locked);
  }, e => console.error("scan list:", e.message));
}

// Save page images (Uint8Array JPEG) and the document record. Writes are queued offline.
export async function saveDoc(key, info, pageBlobs) {
  const pages = [];
  for (const blob of pageBlobs) {
    const pid = info.id + "-" + Math.random().toString(36).slice(2, 8);
    const ct = await encryptBytes(key, new Uint8Array(await blob.arrayBuffer()));
    const parts = Math.ceil(ct.length / CHUNK);
    for (let k = 0; k < parts; k++) setDoc(ref(`scanpage-${pid}-${k}`), { data: ct.slice(k * CHUNK, (k + 1) * CHUNK) }).catch(err => console.error(err));
    pages.push({ pid, parts });
  }
  return updateDoc(key, { ...info, pages: [...(info.pages || []), ...pages] });
}
export async function updateDoc(key, info) {
  const { id, _pending, ...rest } = info; // eslint-disable-line no-unused-vars
  const rec = { ...rest, updatedAt: Date.now() };
  setDoc(ref("scandoc-" + id), { _scanTs: rec.createdAt || Date.now(), enc: await encryptJSON(key, rec) }).catch(err => console.error(err));
  return { ...rec, id };
}
export async function deletePages(pages) {
  for (const p of pages) for (let k = 0; k < p.parts; k++) deleteDoc(ref(`scanpage-${p.pid}-${k}`)).catch(() => {});
}
export async function deleteDocument(info) {
  await deletePages(info.pages || []);
  deleteDoc(ref("scandoc-" + info.id)).catch(() => {});
}

const pageCache = new Map();
export async function loadPage(key, page) {
  if (pageCache.has(page.pid)) return pageCache.get(page.pid);
  let ct = "";
  const parts = await Promise.all(Array.from({ length: page.parts }, (_, k) => getDoc(ref(`scanpage-${page.pid}-${k}`)))); // all at once
  for (const s of parts) {
    if (!s.exists()) throw new Error("page not found (still uploading from another phone?)");
    ct += s.data().data;
  }
  const url = URL.createObjectURL(new Blob([await decryptBytes(all(key), ct)], { type: "image/jpeg" }));
  pageCache.set(page.pid, url);
  return url;
}
