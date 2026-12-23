// Saves in this browser as before, and keeps devices in step through Supabase once connected.
// The theme is left out on purpose, so each device can have its own.
const KEYS = ["planner:tasks", "planner:habits", "planner:catmap", "planner:targets"];
const listeners = new Set();

const fromHash = location.hash.match(/^#sync=([A-Za-z0-9+/=_-]+)/);
if (fromHash) {
  try {
    const c = JSON.parse(atob(fromHash[1]));
    if (c.u && c.k && c.c) localStorage.setItem("jarvis:sync", fromHash[1]);
  } catch (e) {
    console.error("That setup link is not valid", e);
  }
  history.replaceState(null, "", location.pathname + location.search);
}

const config = () => {
  try { return JSON.parse(atob(localStorage.getItem("jarvis:sync"))); } catch { return null; }
};

async function rpc(c, name, body) {
  const headers = { apikey: c.k, "Content-Type": "application/json" };
  if (c.k.startsWith("eyJ")) headers.Authorization = `Bearer ${c.k}`;
  const r = await fetch(`${c.u}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`Sync failed (${r.status})`);
  return r.json();
}

// jsonb reorders object keys, so compare with keys sorted.
const stable = (v) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x);

// Item by item: whatever changed here since the last sync wins, everything else follows the server.
// Lists are matched by id, objects (categories, targets) by key.
export function merge(base, local, remote) {
  const isList = Array.isArray(local) || Array.isArray(remote);
  const toMap = (v) => new Map(isList ? (v || []).map((x) => [x.id, x]) : Object.entries(v || {}));
  const b = toMap(base), l = toMap(local), r = toMap(remote);
  const out = [];
  for (const id of new Set([...r.keys(), ...l.keys()])) {
    const changedHere = stable(l.get(id)) !== stable(b.get(id));
    const pick = changedHere ? l.get(id) : r.get(id);
    if (pick !== undefined) out.push([id, pick]);
  }
  return isList ? out.map(([, v]) => v) : Object.fromEntries(out);
}

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

let running = false;
async function sync() {
  const c = config();
  if (!c || running) return;
  running = true;
  try {
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const { state } = await rpc(c, "jarvis_get", { p_code: c.c, p_day: day });
    let changed = false;
    for (const key of KEYS) {
      const baseKey = `${key}:synced`;
      const before = localStorage.getItem(key);
      const local = parse(before);
      const remote = state[key];
      if (!remote && !local) continue;
      const merged = remote ? merge(parse(localStorage.getItem(baseKey)), local, remote.value) : local;
      if (stable(merged) !== stable(local)) {
        localStorage.setItem(key, JSON.stringify(merged));
        changed = true;
      }
      if (!remote || stable(merged) !== stable(remote.value)) {
        const ok = await rpc(c, "jarvis_set", { p_code: c.c, p_key: key, p_value: merged, p_version: remote?.version || 0 });
        if (!ok) continue; // another device saved first; merge again next round
      }
      localStorage.setItem(baseKey, JSON.stringify(merged));
    }
    if (changed) listeners.forEach((f) => f());
  } catch (e) {
    console.warn(e.message);
  } finally {
    running = false;
  }
}
setInterval(sync, 5000);
document.addEventListener("visibilitychange", sync);
setTimeout(sync, 300);

export const store = {
  async get(key) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? null : { value: v };
    } catch (e) {
      return null;
    }
  },
  async set(key, value) {
    try {
      localStorage.setItem(key, value);
      return { value };
    } catch (e) {
      return null;
    }
  },
  subscribe(f) {
    listeners.add(f);
    return () => listeners.delete(f);
  },
};