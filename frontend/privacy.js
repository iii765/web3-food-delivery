// 零依赖端到端加密模块：Web Crypto ECDH (P-256) + SHA-256 + AES-256-GCM
// 兼容浏览器 (window.WEB3_FOOD_PRIVACY) 与 Node.js (module.exports)
(function (root) {
  "use strict";

  function getCrypto() {
    if (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.subtle) {
      return globalThis.crypto;
    }
    throw new Error("当前环境不支持 Web Crypto API");
  }

  function bytesToHex(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let out = "0x";
    for (let i = 0; i < arr.length; i++) {
      out += arr[i].toString(16).padStart(2, "0");
    }
    return out;
  }

  function hexToBytes(hex) {
    if (typeof hex !== "string") throw new Error("公钥格式无效");
    const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
    if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
      throw new Error("十六进制公钥格式无效");
    }
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function bytesToBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof Buffer !== "undefined" && typeof btoa === "undefined") {
      return Buffer.from(arr).toString("base64");
    }
    let bin = "";
    for (let i = 0; i < arr.length; i++) {
      bin += String.fromCharCode(arr[i]);
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    if (typeof b64 !== "string" || !b64) throw new Error("密文字段无效");
    if (typeof Buffer !== "undefined" && typeof atob === "undefined") {
      return new Uint8Array(Buffer.from(b64, "base64"));
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  async function deriveSharedAesKey(privateKey, peerPublicKey, usages) {
    const subtle = getCrypto().subtle;
    const sharedBits = await subtle.deriveBits(
      { name: "ECDH", public: peerPublicKey },
      privateKey,
      256
    );
    const keyMaterial = await subtle.digest("SHA-256", sharedBits);
    return subtle.importKey(
      "raw",
      keyMaterial,
      { name: "AES-GCM" },
      false,
      usages
    );
  }

  async function importPublicKeyHex(pubHex) {
    const subtle = getCrypto().subtle;
    return subtle.importKey(
      "raw",
      hexToBytes(pubHex),
      { name: "ECDH", namedCurve: "P-256" },
      true,
      []
    );
  }

  async function importPrivateJwk(privateJwk) {
    const subtle = getCrypto().subtle;
    return subtle.importKey(
      "jwk",
      privateJwk,
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"]
    );
  }

  async function generateKeyPair() {
    const subtle = getCrypto().subtle;
    const pair = await subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"]
    );
    const rawPub = await subtle.exportKey("raw", pair.publicKey);
    const privateJwk = await subtle.exportKey("jwk", pair.privateKey);
    return {
      publicKeyHex: bytesToHex(rawPub),
      privateJwk
    };
  }

  async function wrapKeyForPublicKey(rawOrderKeyBytes, recipientPubHex) {
    const c = getCrypto();
    const subtle = c.subtle;
    const rawKey = rawOrderKeyBytes instanceof Uint8Array
      ? rawOrderKeyBytes
      : new Uint8Array(rawOrderKeyBytes);
    const recipientKey = await importPublicKeyHex(recipientPubHex);
    const ephemeral = await subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"]
    );
    const epkRaw = await subtle.exportKey("raw", ephemeral.publicKey);
    const wrapKey = await deriveSharedAesKey(ephemeral.privateKey, recipientKey, ["encrypt"]);
    const iv = c.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, wrapKey, rawKey);
    return JSON.stringify({
      v: 1,
      epk: bytesToHex(epkRaw),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(ct)
    });
  }

  async function unwrapOrderKey(wrappedKeyJson, myPrivateJwk) {
    const subtle = getCrypto().subtle;
    const envelope = typeof wrappedKeyJson === "string" ? JSON.parse(wrappedKeyJson) : wrappedKeyJson;
    if (!envelope || envelope.v !== 1 || !envelope.epk || !envelope.iv || !envelope.ct) {
      throw new Error("信封密钥格式无效");
    }
    const epk = await importPublicKeyHex(envelope.epk);
    const priv = await importPrivateJwk(myPrivateJwk);
    const wrapKey = await deriveSharedAesKey(priv, epk, ["decrypt"]);
    const raw = await subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(envelope.iv) },
      wrapKey,
      base64ToBytes(envelope.ct)
    );
    return new Uint8Array(raw);
  }

  async function encryptDeliveryInfo(payloadObj, customerPubHex, merchantPubHex) {
    const c = getCrypto();
    const subtle = c.subtle;
    const rawOrderKey = c.getRandomValues(new Uint8Array(32));
    const dataKey = await subtle.importKey(
      "raw",
      rawOrderKey,
      { name: "AES-GCM" },
      false,
      ["encrypt"]
    );
    const iv = c.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(payloadObj));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, dataKey, plaintext);
    const ciphertext = JSON.stringify({
      v: 1,
      iv: bytesToBase64(iv),
      ct: bytesToBase64(ct)
    });
    const [customerWrappedKey, merchantWrappedKey] = await Promise.all([
      wrapKeyForPublicKey(rawOrderKey, customerPubHex),
      wrapKeyForPublicKey(rawOrderKey, merchantPubHex)
    ]);
    return { ciphertext, customerWrappedKey, merchantWrappedKey };
  }

  async function decryptDeliveryInfo(ciphertextJson, wrappedKeyJson, myPrivateJwk) {
    const subtle = getCrypto().subtle;
    const rawOrderKey = await unwrapOrderKey(wrappedKeyJson, myPrivateJwk);
    const payload = typeof ciphertextJson === "string" ? JSON.parse(ciphertextJson) : ciphertextJson;
    if (!payload || payload.v !== 1 || !payload.iv || !payload.ct) {
      throw new Error("配送密文格式无效");
    }
    const dataKey = await subtle.importKey(
      "raw",
      rawOrderKey,
      { name: "AES-GCM" },
      false,
      ["decrypt"]
    );
    const decrypted = await subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(payload.iv) },
      dataKey,
      base64ToBytes(payload.ct)
    );
    return JSON.parse(new TextDecoder().decode(decrypted));
  }

  async function rewrapKeyForRider(myWrappedKeyJson, myPrivateJwk, riderPubHex) {
    const rawOrderKey = await unwrapOrderKey(myWrappedKeyJson, myPrivateJwk);
    return wrapKeyForPublicKey(rawOrderKey, riderPubHex);
  }

  function storageKey(chainId, account) {
    return `web3food:encKey:${chainId}:${String(account || "").toLowerCase()}`;
  }

  function loadStoredKey(chainId, account) {
    try {
      if (typeof localStorage === "undefined" || !account) return null;
      const raw = localStorage.getItem(storageKey(chainId, account));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.publicKeyHex && parsed.privateJwk) return parsed;
      return null;
    } catch {
      return null;
    }
  }

  function saveStoredKey(chainId, account, record) {
    try {
      if (typeof localStorage === "undefined" || !account) return false;
      localStorage.setItem(storageKey(chainId, account), JSON.stringify(record));
      return true;
    } catch {
      return false;
    }
  }

  const api = {
    generateKeyPair,
    wrapKeyForPublicKey,
    unwrapOrderKey,
    encryptDeliveryInfo,
    decryptDeliveryInfo,
    rewrapKeyForRider,
    loadStoredKey,
    saveStoredKey
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.WEB3_FOOD_PRIVACY = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
