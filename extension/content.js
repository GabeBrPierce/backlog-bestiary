// Backlog Bestiary - content script.
// Gives every Azure DevOps work item a stable monster: the same work item ID
// always maps to the same monster, for every user, on every page. Runs fully
// clientside; the only network traffic is loading portraits from the public
// GitHub repo (see background.js).

(function () {
  if (window.__backlogBestiaryLoaded) return; // guard against double injection
  window.__backlogBestiaryLoaded = true;

  const ROSTER = globalThis.BB_MONSTERS || [];
  if (ROSTER.length === 0) return;

  // ---------- assignment ----------
  // roster[(id * A + B) mod N] is a bijection on any run of N consecutive IDs
  // when gcd(A, N) = 1, so neighbouring work items never share a monster.
  const N = ROSTER.length;
  const B = 41;
  const A = (() => {
    const gcd = (x, y) => (y ? gcd(y, x % y) : x);
    let a = 97;
    while (gcd(a, N) !== 1) a++;
    return a;
  })();

  function monsterFor(workItemId) {
    const id = Number(workItemId);
    if (!Number.isFinite(id)) return null;
    const i = ((((id * A + B) % N) + N) % N);
    return ROSTER[i];
  }

  const TYPE_EMOJI = {
    aberration: "\u{1F441}️", beast: "\u{1F43A}", celestial: "\u{1F47C}", construct: "\u{1F916}",
    dragon: "\u{1F409}", elemental: "\u{1F525}", fey: "\u{1F9DA}", fiend: "\u{1F608}", giant: "\u{1F5FF}",
    humanoid: "\u{1F9D1}", monstrosity: "\u{1F479}", ooze: "\u{1F7E2}", plant: "\u{1F33F}", undead: "\u{1F480}"
  };
  function emojiFor(m) {
    if (/swarm/i.test(m.type)) return "\u{1F41D}";
    return TYPE_EMOJI[m.type] || "\u{1F409}";
  }
  function formatCR(cr) {
    if (cr === 0.125) return "1/8";
    if (cr === 0.25) return "1/4";
    if (cr === 0.5) return "1/2";
    return String(cr);
  }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }
  function metaLine(m) {
    return `CR ${formatCR(m.cr)} - ${m.size} ${cap(m.type)}`;
  }

  // ---------- settings + image manifest ----------
  let settings = { imageSize: "medium", enabled: true };
  let imageVersions = null; // { index: hash } from images/manifest.json
  let imageBase = null;

  function loadSettings() {
    return new Promise((resolve) => {
      chrome.storage.sync.get({ imageSize: "medium", enabled: true }, (s) => {
        settings = s;
        document.documentElement.dataset.bbImageSize = s.imageSize;
        resolve();
      });
    });
  }

  function loadManifest() {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "bb:getManifest" }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) {
          resolve();
          return;
        }
        imageVersions = res.manifest.images || {};
        imageBase = res.base;
        resolve();
      });
    });
  }

  function imageUrlFor(m) {
    if (!imageBase || !imageVersions || !imageVersions[m.index]) return null;
    return `${imageBase}/${m.index}.webp?v=${imageVersions[m.index]}`;
  }

  // If the page's CSP blocks the remote image, ask the service worker to
  // fetch it and hand back a data: URL instead.
  function attachImage(img, m) {
    const url = imageUrlFor(m);
    if (!url) {
      img.replaceWith(placeholder(m));
      return;
    }
    img.alt = m.name;
    img.draggable = false;
    img.loading = "lazy";
    img.decoding = "async";
    img.dataset.bbTriedFallback = "";
    img.onerror = () => {
      if (img.dataset.bbTriedFallback) {
        img.replaceWith(placeholder(m));
        return;
      }
      img.dataset.bbTriedFallback = "1";
      chrome.runtime.sendMessage({ type: "bb:fetchImage", url }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) img.replaceWith(placeholder(m));
        else img.src = res.dataUrl;
      });
    };
    img.src = url;
  }

  function placeholder(m) {
    const ph = document.createElement("div");
    ph.className = "bb-img bb-img-placeholder";
    ph.textContent = emojiFor(m);
    return ph;
  }

  // ---------- UI building ----------

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function buildBlock(workItemId, m, variant) {
    const block = el("div", `bb-block bb-${variant}`);
    block.dataset.bbId = String(workItemId);
    block.title = `${m.name} - click for details`;
    block.appendChild(el("div", "bb-name", `${emojiFor(m)} ${m.name}`));
    block.appendChild(el("div", "bb-meta", metaLine(m)));
    if (settings.imageSize !== "off") {
      const img = el("img", "bb-img");
      block.appendChild(img);
      attachImage(img, m);
    }
    // Board cards open the work item on click and start a drag on mousedown;
    // keep our block's clicks to ourselves.
    const swallow = (e) => e.stopPropagation();
    block.addEventListener("mousedown", swallow);
    block.addEventListener("pointerdown", swallow);
    block.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      showModal(workItemId, m);
    });
    return block;
  }

  function showModal(workItemId, m) {
    document.getElementById("bb-modal")?.remove();
    const overlay = el("div", "bb-modal-overlay");
    overlay.id = "bb-modal";
    const modal = el("div", "bb-modal");
    const close = el("button", "bb-modal-close", "×");
    close.title = "Close";
    modal.appendChild(close);
    modal.appendChild(el("h2", "bb-modal-name", `${emojiFor(m)} ${m.name}`));
    modal.appendChild(el("div", "bb-modal-meta", `${metaLine(m)}${m.alignment ? " - " + m.alignment : ""}`));
    const img = el("img", "bb-modal-img");
    modal.appendChild(img);
    attachImage(img, m);
    modal.appendChild(el("div", "bb-modal-stats", `HP ${m.hp ?? "?"} - AC ${m.ac ?? "?"}`));
    modal.appendChild(el("div", "bb-modal-foot", `Work item ${workItemId}`));
    overlay.appendChild(modal);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay || e.target === close) overlay.remove();
    });
    document.addEventListener("keydown", function esc(e) {
      if (e.key === "Escape") {
        overlay.remove();
        document.removeEventListener("keydown", esc);
      }
    });
    document.body.appendChild(overlay);
  }

  // ---------- board / backlog / taskboard cards ----------
  // ADO has shipped several card implementations; each entry says how to find
  // the card, read its ID, and where our block goes inside it.
  const CARD_STRATEGIES = [
    { card: ".wit-card[data-itemid]", id: (c) => c.getAttribute("data-itemid"), mount: (c) => c.querySelector(".card-content") || c },
    { card: ".board-tile[data-item-id]", id: (c) => c.getAttribute("data-item-id"), mount: (c) => c.querySelector(".board-tile-content") || c },
    { card: ".tbTile[id^='tile-']", id: (c) => (c.id.match(/tile-(\d+)/) || [])[1], mount: (c) => c.querySelector(".tbTileContent") || c },
    { card: "[class*='card'][data-itemid], [class*='card'][data-item-id]", id: (c) => c.getAttribute("data-itemid") || c.getAttribute("data-item-id"), mount: (c) => c }
  ];

  function processCards() {
    const seen = new Set();
    for (const s of CARD_STRATEGIES) {
      for (const card of document.querySelectorAll(s.card)) {
        if (seen.has(card)) continue;
        seen.add(card);
        const id = s.id(card);
        if (!id || !/^\d+$/.test(id)) continue;
        const mount = s.mount(card);
        const existing = mount.querySelector(":scope > .bb-block");
        if (existing && existing.dataset.bbId === id) continue; // up to date
        existing?.remove(); // card node was recycled for another item
        const m = monsterFor(id);
        if (!m) continue;
        mount.insertBefore(buildBlock(id, m, "card"), mount.firstChild);
      }
    }
  }

  // ---------- work item form (full page or dialog) ----------

  function idFromUrl() {
    const u = location.href;
    const m = u.match(/_workitems\/edit\/(\d+)/) || u.match(/[?&]workitem=(\d+)/i) || u.match(/[?&]id=(\d+)/);
    return m ? m[1] : null;
  }

  // Each open form has a title input; its ID is normally rendered in the form
  // header. Fall back to the URL when there is only one form.
  const TITLE_SELECTORS = ["[aria-label='Title Field']", "[aria-label='Title field']", ".work-item-form-title input", ".work-item-form-title textarea"];

  function formRootFor(titleEl) {
    return titleEl.closest(".work-item-form, .work-item-form-main, [role='dialog'], .witform-layout") || titleEl.parentElement;
  }

  function idForForm(root, onlyForm) {
    const idEl = root.querySelector(".work-item-form-id, [class*='work-item-form-id'], .info-text-wrapper a[href*='_workitems/edit/']");
    if (idEl) {
      const href = idEl.getAttribute("href");
      const m = (href && href.match(/edit\/(\d+)/)) || (idEl.textContent || "").match(/(\d+)/);
      if (m) return m[1];
    }
    return onlyForm ? idFromUrl() : null;
  }

  function processForms() {
    const titles = [];
    for (const sel of TITLE_SELECTORS) document.querySelectorAll(sel).forEach((t) => titles.includes(t) || titles.push(t));
    for (const title of titles) {
      const root = formRootFor(title);
      const id = idForForm(root, titles.length === 1);
      if (!id) continue;
      const header = title.closest(".work-item-form-header, .work-item-form-title, [class*='form-header']") || title.parentElement;
      const host = header.parentElement || header;
      const existing = host.querySelector(":scope > .bb-block.bb-form");
      if (existing && existing.dataset.bbId === id) continue;
      existing?.remove();
      const m = monsterFor(id);
      if (!m) continue;
      host.insertBefore(buildBlock(id, m, "form"), header);
    }
  }

  // ---------- main loop ----------
  // ADO is a SPA that re-renders constantly; a MutationObserver drives a
  // throttled, idempotent scan. A slow interval catches anything missed.

  let scheduled = false;
  function scan() {
    scheduled = false;
    if (!settings.enabled) {
      document.querySelectorAll(".bb-block").forEach((b) => b.remove());
      return;
    }
    try {
      processCards();
      processForms();
    } catch (err) {
      console.error("[Backlog Bestiary]", err);
    }
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(scan, 250);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    loadSettings().then(() => {
      document.querySelectorAll(".bb-block").forEach((b) => b.remove());
      schedule();
    });
  });

  Promise.all([loadSettings(), loadManifest()]).then(() => {
    scan();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    setInterval(schedule, 3000);
  });
})();
