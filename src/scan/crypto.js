// End-to-end encryption for BPI Scan. Everything is encrypted on the phone with a key
// derived from the user's passcode; the database only ever sees ciphertext.
const enc = new TextEncoder(), dec = new TextDecoder();
const ITER = 310000;

export const b64 = {
  from: bytes => { let s = ""; const b = new Uint8Array(bytes); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); },
  to: str => Uint8Array.from(atob(str), c => c.charCodeAt(0)),
};

export function randomBytes(n) { return crypto.getRandomValues(new Uint8Array(n)); }

export async function deriveKey(pass, saltB64) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64.to(saltB64), iterations: ITER, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

export async function encryptBytes(key, bytes) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64.from(out);
}
// key may be one key or a list (key ring): documents saved with an older key stay readable
export async function decryptBytes(key, str) {
  const all = b64.to(str), keys = Array.isArray(key) ? key : [key];
  let err;
  for (const k of keys) {
    try { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, k, all.slice(12))); }
    catch (e) { err = e; }
  }
  throw err || new Error("decrypt failed");
}
export const encryptJSON = async (key, obj) => encryptBytes(key, enc.encode(JSON.stringify(obj)));
export const decryptJSON = async (key, str) => JSON.parse(dec.decode(await decryptBytes(key, str)));

export async function exportKey(key) { return b64.from(await crypto.subtle.exportKey("raw", key)); }
export async function importKey(str) { return crypto.subtle.importKey("raw", b64.to(str), { name: "AES-GCM" }, true, ["encrypt", "decrypt"]); }
