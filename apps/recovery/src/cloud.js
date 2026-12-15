// Saved mines live in the shared BPI Firebase project, one document per mine:
//   bpi/recmine-<id>   { _recTs, mine: { id, name, p, created } }
// Every phone / Mac that opens the app sees the same list, live.
import { initializeApp, getApps } from 'firebase/app';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, setDoc, deleteDoc, collection, query, where, onSnapshot } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyDzg3HPJasesSozO7CXFlNBIQ-9n7n3ZN4',
  authDomain: 'bpi-tracker-e0dab.firebaseapp.com',
  projectId: 'bpi-tracker-e0dab',
  storageBucket: 'bpi-tracker-e0dab.firebasestorage.app',
  messagingSenderId: '798502862536',
  appId: '1:798502862536:web:ff49a69f54b5f4b3e9effd',
};
const app = getApps()[0] || initializeApp(firebaseConfig);
let db;
try { db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch { db = initializeFirestore(app, {}); }

const ref = (id) => doc(db, 'bpi', 'recmine-' + id);

export function watchMines(onList, onError) {
  const q = query(collection(db, 'bpi'), where('_recTs', '>', 0));
  return onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
    const list = snap.docs.map((d) => d.data().mine).filter(Boolean).sort((a, b) => (b.created || 0) - (a.created || 0));
    onList(list, { fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
  }, onError);
}
export const putMine = (m) => setDoc(ref(m.id), { _recTs: Date.now(), mine: { ...m, created: m.created || Date.now() } });
export const dropMine = (id) => deleteDoc(ref(id));
