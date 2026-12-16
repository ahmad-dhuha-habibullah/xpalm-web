const CHANNEL_NAME = 'climsmart_xpalm_bus';
const STORAGE_PREFIX = 'climsmart_xpalm_sync_';

export const TAB_ID = typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : String(Math.random()).slice(2);

let bc = null;
try {
  if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(CHANNEL_NAME);
  }
} catch {
  bc = null;
}

export function broadcastState(type, payload) {
  const msg = {
    type,
    payload,
    sender: TAB_ID,
    ts: Date.now()
  };
  if (bc) {
    try {
      bc.postMessage(msg);
    } catch {
      // ignore structured clone errors
    }
  }
  try {
    localStorage.setItem(STORAGE_PREFIX + 'last_msg', JSON.stringify(msg));
  } catch {
    // ignore quota errors
  }
}

export function saveSharedSnapshot(key, value) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function loadSharedSnapshot(key) {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function subscribeBus(handler) {
  const onBc = (ev) => {
    if (!ev?.data || ev.data.sender === TAB_ID) return;
    handler(ev.data);
  };
  const onStorage = (ev) => {
    if (ev.key !== STORAGE_PREFIX + 'last_msg' || !ev.newValue) return;
    try {
      const msg = JSON.parse(ev.newValue);
      if (msg && msg.sender !== TAB_ID) handler(msg);
    } catch {
      // ignore
    }
  };
  if (bc) bc.addEventListener('message', onBc);
  window.addEventListener('storage', onStorage);
  return () => {
    if (bc) bc.removeEventListener('message', onBc);
    window.removeEventListener('storage', onStorage);
  };
}
