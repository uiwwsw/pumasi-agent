// Pumasi's signing and sealing with the browser's WebCrypto, byte for byte what
// electron/pumasi.cjs does with node:crypto: Ed25519 request signatures, and X25519 +
// HKDF-SHA256 + AES-256-GCM boxes. The rules and the asking loop are not here; they are the
// shared electron/pumasi-core.cjs.
//
// The device key: a browser has no OS keychain. The signing key is made as a key the page cannot
// export (the browser will sign with it but never hand out its bytes) and kept in this browser's
// IndexedDB. Anyone who uses this browser profile can use it, and clearing site data removes it,
// along with the points that belong to its id.

export type Sealed = { epk: string; iv: string; ct: string; tag: string };
export type BoxKeys = { privateKey: CryptoKey; publicRaw: string };
export type WebIdentity = { id: string; sign(message: string): Promise<string> };
/** Where the device key is kept. The value holds a CryptoKey, so it must be stored as it is. */
export type IdentityStore = {
  get(): Promise<{ id: string; privateKey: CryptoKey } | undefined>;
  set(value: { id: string; privateKey: CryptoKey }): Promise<void>;
};

const TAG_BYTES = 16;
const text = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  // In pieces: a long answer would overflow the argument list in one call.
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error("bad base64url");
  const s = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

let support: Promise<boolean> | null = null;
/** Whether this browser can do Pumasi's signing and sealing, and keep a key. */
export function supported(): Promise<boolean> {
  return (support ??= (async () => {
    try {
      if (!globalThis.isSecureContext && globalThis.isSecureContext !== undefined) return false;
      await subtle().generateKey({ name: "Ed25519" }, false, ["sign"]);
      await subtle().generateKey({ name: "X25519" }, false, ["deriveBits"]);
      return true;
    } catch {
      return false;
    }
  })());
}

export async function sha256Hex(value: string): Promise<string> {
  const hash = new Uint8Array(await subtle().digest("SHA-256", text.encode(value)));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- sealing ----------

async function aesKey(privateKey: CryptoKey, peerRaw: string, epkRaw: string, recipientRaw: string, label: string, use: "encrypt" | "decrypt") {
  const peer = await subtle().importKey("raw", fromBase64Url(peerRaw), { name: "X25519" }, false, []);
  const shared = await subtle().deriveBits({ name: "X25519", public: peer }, privateKey, 256);
  const material = await subtle().importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: join(fromBase64Url(epkRaw), fromBase64Url(recipientRaw)), info: text.encode(`pumasi-v1|${label}`) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    [use],
  );
}

/** A one-time X25519 key pair. Lives in memory only, and its private half cannot be exported. */
export async function boxKeys(): Promise<BoxKeys> {
  const pair = (await subtle().generateKey({ name: "X25519" }, false, ["deriveBits"])) as CryptoKeyPair;
  return { privateKey: pair.privateKey, publicRaw: toBase64Url(new Uint8Array(await subtle().exportKey("raw", pair.publicKey))) };
}

/** Encrypt text so only the holder of recipientRaw's private key can read it. */
export async function seal(value: string, recipientRaw: string, label: string): Promise<Sealed> {
  const eph = await boxKeys();
  const key = await aesKey(eph.privateKey, recipientRaw, eph.publicRaw, recipientRaw, label, "encrypt");
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  // WebCrypto returns the ciphertext with the 16-byte tag on the end; the wire format keeps them apart.
  const out = new Uint8Array(
    await subtle().encrypt({ name: "AES-GCM", iv, additionalData: text.encode(label), tagLength: TAG_BYTES * 8 }, key, text.encode(String(value))),
  );
  return {
    epk: eph.publicRaw,
    iv: toBase64Url(iv),
    ct: toBase64Url(out.subarray(0, out.length - TAG_BYTES)),
    tag: toBase64Url(out.subarray(out.length - TAG_BYTES)),
  };
}

/** Open a box sealed for `keys`. Throws when it was changed, or made for another slot or direction. */
export async function open(sealed: Sealed, keys: BoxKeys, label: string): Promise<string> {
  const tag = fromBase64Url(sealed.tag);
  const iv = fromBase64Url(sealed.iv);
  // The other side always sends a full tag and a 12-byte nonce; anything shorter is refused.
  if (tag.length !== TAG_BYTES || iv.length !== 12) throw new Error("bad box");
  const key = await aesKey(keys.privateKey, sealed.epk, sealed.epk, keys.publicRaw, label, "decrypt");
  const plain = await subtle().decrypt(
    { name: "AES-GCM", iv, additionalData: text.encode(label), tagLength: TAG_BYTES * 8 },
    key,
    join(fromBase64Url(sealed.ct), tag),
  );
  return new TextDecoder("utf-8", { fatal: true }).decode(plain);
}

// ---------- device identity ----------

/** The device's signing key from the store, made on first use. Its public half is the id the relay knows. */
export async function loadIdentity(store: IdentityStore): Promise<WebIdentity> {
  let saved = await store.get();
  if (!saved) {
    // extractable: false applies to the private half; the public half can always be read.
    const pair = (await subtle().generateKey({ name: "Ed25519" }, false, ["sign"])) as CryptoKeyPair;
    saved = { id: toBase64Url(new Uint8Array(await subtle().exportKey("raw", pair.publicKey))), privateKey: pair.privateKey };
    await store.set(saved);
    // Two tabs opened at once could each make a key; both use the one that was kept.
    saved = (await store.get()) ?? saved;
  }
  const { id, privateKey } = saved;
  return {
    id,
    sign: async (message) => toBase64Url(new Uint8Array(await subtle().sign({ name: "Ed25519" }, privateKey, text.encode(message)))),
  };
}

const DB = "pumasi-web";
const TABLE = "identity";
const KEY = "device";

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(TABLE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB"));
    req.onblocked = () => reject(new Error("indexedDB"));
  });
}

/** This browser's IndexedDB. A private window or blocked site data makes it throw. */
export const browserStore: IdentityStore = {
  async get() {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const req = db.transaction(TABLE, "readonly").objectStore(TABLE).get(KEY);
        req.onsuccess = () => resolve(req.result ?? undefined);
        req.onerror = () => reject(req.error ?? new Error("indexedDB"));
      });
    } finally {
      db.close();
    }
  },
  async set(value) {
    const db = await database();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(TABLE, "readwrite");
        // add, not put: a key another tab saved first is kept.
        tx.objectStore(TABLE).add(value, KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => (tx.error?.name === "ConstraintError" ? resolve() : reject(tx.error ?? new Error("indexedDB")));
      });
    } finally {
      db.close();
    }
  },
};
