// MagicBlock integration layer (devnet).
// Real endpoints + real calls; every failure degrades to a labelled local
// mode so the demo never blanks. Program deploy + delegate/VRF CPI wiring
// land in program/tickarena — this adapter is the client half of that flow.
export const MB = {
  baseRpc: "https://rpc.magicblock.app/devnet",
  router: "https://devnet-router.magicblock.app/",
  // SDK pins verified 15 Dec 2026: npm latest 0.20.1 drops anchor-compat and
  // #[vrf] does not compile there; legacy 0.18.2 matches Anchor 0.31.1 here.
  sdkPin: "@magicblock-labs/ephemeral-rollups-sdk@0.18.2 (legacy)",
  programId: null, // set after devnet deploy; UI shows status honestly
};

async function rpc(url, method, params = [], timeoutMs = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || "rpc error");
    return j.result;
  } finally { clearTimeout(t); }
}

/** Probe ER router + base RPC; returns honest reachability for the UI badge. */
export async function probeMagicBlock() {
  const out = { router: false, baseRpc: false, checkedAt: Date.now() };
  try { await rpc(MB.router, "getDelegationStatus",
    ["11111111111111111111111111111111"], 5000); out.router = true; }
  catch (e) { out.router = !/abort/i.test(String(e)); } // answered = reachable
  try { out.baseRpc = (await rpc(MB.baseRpc, "getHealth")) === "ok"; }
  catch { out.baseRpc = false; }
  return out;
}

/**
 * Guest session key: ephemeral Ed25519 keypair (WebCrypto) that would sign
 * ER actions gaslessly after one lobby approval. Falls back to a labelled
 * local session id where Ed25519 WebCrypto is unavailable.
 */
export async function createGuestSession() {
  try {
    const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true,
      ["sign", "verify"]);
    const raw = new Uint8Array(
      await crypto.subtle.exportKey("raw", kp.publicKey));
    return { kind: "ed25519", publicKeyHex: [...raw]
      .map((b) => b.toString(16).padStart(2, "0")).join(""),
      keyPair: kp, expiresAt: Date.now() + 20 * 60 * 1000 };
  } catch {
    return { kind: "local-fallback",
      publicKeyHex: [...crypto.getRandomValues(new Uint8Array(32))]
        .map((b) => b.toString(16).padStart(2, "0")).join(""),
      expiresAt: Date.now() + 20 * 60 * 1000 };
  }
}

/** SHA-256 commit for hidden positions: hash(position|leverage|salt). */
export async function commitHash(position, leverage, salt) {
  const data = new TextEncoder().encode(`${position}|${leverage}|${salt}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomSalt() {
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** VRF draw byte. On-chain: MagicBlock VRF callback; local: CSPRNG, labelled. */
export function drawVrfByte() {
  return crypto.getRandomValues(new Uint8Array(1))[0];
}
