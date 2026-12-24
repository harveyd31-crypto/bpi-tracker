import { handle, buffersOf } from "./jobs.js";
self.onmessage = e => {
  const { n, op, args } = e.data;
  try { const r = handle(op, args); self.postMessage({ n, r }, [...new Set(buffersOf(r))]); }
  catch (err) { self.postMessage({ n, err: err.message }); }
};
