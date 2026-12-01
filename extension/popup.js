const BUILT_IN = [/^https:\/\/dev\.azure\.com$/, /^https:\/\/[^/]+\.visualstudio\.com$/];
const $ = (id) => document.getElementById(id);

function status(text) {
  $("status").textContent = text;
}

async function init() {
  const s = await chrome.storage.sync.get({ imageSize: "medium", enabled: true, customOrigins: [] });
  $("enabled").checked = s.enabled;
  $("imageSize").value = s.imageSize;
  $("enabled").addEventListener("change", (e) => chrome.storage.sync.set({ enabled: e.target.checked }));
  $("imageSize").addEventListener("change", (e) => chrome.storage.sync.set({ imageSize: e.target.value }));

  renderCustom(s.customOrigins);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let origin = null;
  try {
    const u = new URL(tab.url);
    if (u.protocol === "https:" || u.protocol === "http:") origin = u.origin;
  } catch (_) { /* chrome:// pages etc. */ }
  if (!origin || BUILT_IN.some((r) => r.test(origin))) return;

  const enabled = s.customOrigins.includes(origin) && (await chrome.permissions.contains({ origins: [origin + "/*"] }));
  $("siteSection").hidden = false;
  $("siteText").textContent = enabled
    ? `Running on ${origin}.`
    : `Using a self-hosted Azure DevOps Server at ${origin}? Turn the bestiary on here.`;
  $("siteToggle").textContent = enabled ? "Turn off for this site" : "Turn on for this site";
  $("siteToggle").addEventListener("click", async () => {
    if (enabled) {
      await removeOrigin(origin);
      status("Turned off. Reload the page.");
    } else {
      const ok = await chrome.permissions.request({ origins: [origin + "/*"] });
      if (!ok) return status("Permission was not granted.");
      const list = (await chrome.storage.sync.get({ customOrigins: [] })).customOrigins;
      if (!list.includes(origin)) list.push(origin);
      await chrome.storage.sync.set({ customOrigins: list });
      await chrome.runtime.sendMessage({ type: "bb:syncCustomHosts" });
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["styles.css"] });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["monsters.js", "content.js"] });
      status("Turned on.");
    }
    setTimeout(() => window.close(), 900);
  });
}

async function removeOrigin(origin) {
  const list = (await chrome.storage.sync.get({ customOrigins: [] })).customOrigins.filter((o) => o !== origin);
  await chrome.storage.sync.set({ customOrigins: list });
  await chrome.permissions.remove({ origins: [origin + "/*"] });
  await chrome.runtime.sendMessage({ type: "bb:syncCustomHosts" });
  renderCustom(list);
}

function renderCustom(list) {
  $("customSection").hidden = list.length === 0;
  const ul = $("customList");
  ul.replaceChildren();
  for (const o of list) {
    const li = document.createElement("li");
    li.textContent = o.replace(/^https?:\/\//, "");
    const x = document.createElement("button");
    x.className = "link";
    x.textContent = "Remove";
    x.addEventListener("click", () => removeOrigin(o));
    li.appendChild(x);
    ul.appendChild(li);
  }
}

$("refresh").addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "bb:getManifest", force: true });
  status(res?.ok ? `Portraits refreshed (${Object.keys(res.manifest.images || {}).length}). Reload the page.` : "Could not reach GitHub.");
});

init();
