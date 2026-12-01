// Backlog Bestiary - service worker.
// 1. Fetches the image manifest from the public GitHub repo (cached 6h) so
//    reworked portraits reach everyone without an extension update.
// 2. Fetches a portrait as a data: URL when a page's CSP blocks the direct URL.
// 3. Keeps the content script registered on self-hosted Azure DevOps Server
//    origins the user has enabled from the popup.

const REPO = "GabeBrPierce/backlog-bestiary";
const BRANCH = "main";
const RAW_BASE = `https://raw.githubusercontent.com/${REPO}/${BRANCH}`;
const IMAGE_BASE = `${RAW_BASE}/images`;
const MANIFEST_URL = `${IMAGE_BASE}/manifest.json`;
const MANIFEST_TTL_MS = 6 * 60 * 60 * 1000;
const CUSTOM_SCRIPT_ID = "bb-custom-hosts";

async function getManifest(force) {
  const { bbManifest } = await chrome.storage.local.get("bbManifest");
  if (!force && bbManifest && Date.now() - bbManifest.fetchedAt < MANIFEST_TTL_MS) {
    return bbManifest.data;
  }
  try {
    const res = await fetch(MANIFEST_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    await chrome.storage.local.set({ bbManifest: { data, fetchedAt: Date.now() } });
    return data;
  } catch (err) {
    if (bbManifest) return bbManifest.data; // stale beats nothing
    throw err;
  }
}

async function fetchAsDataUrl(url) {
  if (!url.startsWith(IMAGE_BASE + "/")) throw new Error("refusing non-bestiary URL");
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const blob = await res.blob();
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return `data:${blob.type || "image/webp"};base64,${btoa(bin)}`;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "bb:getManifest") {
    getManifest(!!msg.force)
      .then((manifest) => sendResponse({ ok: true, manifest, base: IMAGE_BASE }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  if (msg?.type === "bb:fetchImage") {
    fetchAsDataUrl(msg.url)
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  if (msg?.type === "bb:syncCustomHosts") {
    syncCustomHosts().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});

// ---------- self-hosted Azure DevOps Server support ----------

async function syncCustomHosts() {
  const { customOrigins = [] } = await chrome.storage.sync.get("customOrigins");
  const granted = [];
  for (const origin of customOrigins) {
    if (await chrome.permissions.contains({ origins: [origin + "/*"] })) granted.push(origin + "/*");
  }
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [CUSTOM_SCRIPT_ID] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [CUSTOM_SCRIPT_ID] });
  if (granted.length) {
    await chrome.scripting.registerContentScripts([{
      id: CUSTOM_SCRIPT_ID,
      matches: granted,
      js: ["monsters.js", "content.js"],
      css: ["styles.css"],
      runAt: "document_idle",
      persistAcrossSessions: true
    }]);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  // v1 ("ADO Monster Names") cached API pools and per-browser assignments here;
  // v2 assigns from the work item ID alone, so drop them.
  const all = await chrome.storage.local.get(null);
  const legacy = Object.keys(all).filter((k) => /^(assignment_|used_|pool_|detail_)/.test(k));
  if (legacy.length) await chrome.storage.local.remove(legacy);
  syncCustomHosts();
});
chrome.permissions.onRemoved.addListener(() => { syncCustomHosts(); });
