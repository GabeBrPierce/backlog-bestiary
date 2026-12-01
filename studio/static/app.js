"use strict";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const TYPE_EMOJI = {
  aberration: "👁️", beast: "🐺", celestial: "👼", construct: "🤖", dragon: "🐉", elemental: "🔥",
  fey: "🧚", fiend: "😈", giant: "🗿", humanoid: "🧑", monstrosity: "👹", ooze: "🟢", plant: "🌿", undead: "💀"
};
const emojiFor = (m) => (/swarm/i.test(m.type) ? "🐝" : TYPE_EMOJI[m.type] || "🐉");
const crText = (cr) => ({ 0.125: "1/8", 0.25: "1/4", 0.5: "1/2" }[cr] || String(cr));
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const metaLine = (m) => `CR ${crText(m.cr)} - ${m.size} ${cap(m.type)}`;

const NEGATIVE_DEFAULT =
  "nsfw, nude, naked, nipples, cleavage, sexual, lingerie, gore, blood, text, watermark, signature, logo, frame, border, blurry, lowres, jpeg artifacts, deformed, extra limbs, bad anatomy, cropped";

function defaultPrompt(m) {
  const sub = m.alignment ? `, ${m.alignment}` : "";
  return `${m.name}, ${m.size.toLowerCase()} ${m.type}${sub}, fantasy monster manual illustration, full body, fully clothed or armored where humanoid, detailed painterly art, dramatic lighting, centered, plain parchment background`;
}

let ROSTER = [];
let NSFW_T = 0.45;
let filter = "all";
let current = null;      // monster index open in studio
let mode = "img2img";
let bust = Date.now();   // cache-buster for published images

// ------------------------------------------------------------ helpers

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: opts.body ? { "content-type": "application/json" } : undefined,
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).detail || detail; } catch (_) { /* not json */ }
    throw new Error(detail);
  }
  return res.json();
}

function toast(text, bad) {
  const t = $("#toast");
  t.textContent = text;
  t.className = "toast" + (bad ? " bad" : "");
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 4000);
}

function needsReview(m) {
  if (m.flag === "ok" || m.status === "reworked") return false;
  return m.flag === "nsfw" || m.flag === "lowq" || (m.nsfw ?? 0) >= NSFW_T || (m.quality?.reasons?.length ?? 0) > 0;
}

function badges(m) {
  const b = [];
  if (m.status === "reworked") b.push(["reworked", "Reworked"]);
  if (m.pending) b.push(["pending", "Unpushed"]);
  if (m.flag === "nsfw" || (m.flag !== "ok" && (m.nsfw ?? 0) >= NSFW_T)) b.push(["nsfw", `NSFW ${m.nsfw != null ? Math.round(m.nsfw * 100) + "%" : ""}`]);
  if (m.flag === "lowq" || (m.flag !== "ok" && m.quality?.reasons?.length)) b.push(["lowq", "Low quality"]);
  if (m.flag === "ok" && m.status !== "reworked") b.push(["ok", "Approved"]);
  if (!m.hash) b.push(["missing", "No image"]);
  return b;
}

// ------------------------------------------------------------ gallery

function visibleList() {
  const q = $("#search").value.trim().toLowerCase();
  const type = $("#typeFilter").value;
  let list = ROSTER.filter((m) => {
    if (q && !m.name.toLowerCase().includes(q) && !m.index.includes(q)) return false;
    if (type && m.type !== type) return false;
    switch (filter) {
      case "review": return needsReview(m);
      case "nsfw": return m.flag === "nsfw" || (m.flag !== "ok" && (m.nsfw ?? 0) >= NSFW_T);
      case "lowq": return m.flag === "lowq" || (m.flag !== "ok" && m.quality?.reasons?.length > 0);
      case "reworked": return m.status === "reworked";
      case "pending": return m.pending;
      case "unscanned": return m.nsfw == null && !!m.hash;
      case "missing": return !m.hash;
      default: return true;
    }
  });
  const s = $("#sort").value;
  const by = {
    name: (a, b) => a.name.localeCompare(b.name),
    cr: (a, b) => a.cr - b.cr || a.name.localeCompare(b.name),
    nsfw: (a, b) => (b.nsfw ?? -1) - (a.nsfw ?? -1),
    sharp: (a, b) => (a.quality?.sharpness ?? 999) - (b.quality?.sharpness ?? 999)
  }[s];
  return list.sort(by);
}

function renderGallery() {
  const list = visibleList();
  const grid = $("#grid");
  grid.replaceChildren();
  const frag = document.createDocumentFragment();
  for (const m of list) {
    const card = document.createElement("article");
    card.className = "card" + (needsReview(m) ? " review" : "");
    card.tabIndex = 0;
    const imgWrap = document.createElement("div");
    imgWrap.className = "thumb";
    if (m.hash) {
      const img = document.createElement("img");
      img.loading = "lazy";
      img.src = `/img/published/${m.index}?v=${m.hash}`;
      img.alt = m.name;
      imgWrap.appendChild(img);
    } else {
      imgWrap.textContent = emojiFor(m);
      imgWrap.classList.add("noimg");
    }
    const b = document.createElement("div");
    b.className = "badges";
    for (const [cls, txt] of badges(m)) {
      const s = document.createElement("span");
      s.className = "badge " + cls;
      s.textContent = txt;
      b.appendChild(s);
    }
    imgWrap.appendChild(b);
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = `${emojiFor(m)} ${m.name}`;
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = metaLine(m);
    card.append(imgWrap, name, meta);
    card.addEventListener("click", () => openStudio(m.index));
    card.addEventListener("keydown", (e) => e.key === "Enter" && openStudio(m.index));
    frag.appendChild(card);
  }
  grid.appendChild(frag);

  const total = ROSTER.length;
  const review = ROSTER.filter(needsReview).length;
  const reworked = ROSTER.filter((m) => m.status === "reworked").length;
  const unscanned = ROSTER.filter((m) => m.nsfw == null && m.hash).length;
  $("#stats").textContent = `Showing ${list.length} of ${total} - ${review} need review - ${reworked} reworked - ${unscanned} unscanned`;
}

async function loadRoster() {
  const data = await api("/api/monsters");
  ROSTER = data.monsters;
  NSFW_T = data.nsfwThreshold;
  const types = [...new Set(ROSTER.map((m) => m.type))].sort();
  const sel = $("#typeFilter");
  if (sel.options.length === 1) {
    for (const t of types) sel.add(new Option(cap(t), t));
  }
  renderGallery();
  $("#pendingCount").textContent = ROSTER.filter((m) => m.pending).length;
}

// ------------------------------------------------------------ jobs

async function runJob(path, label) {
  const { job } = await api(path, { method: "POST" });
  const bar = $("#jobBar");
  bar.hidden = false;
  for (;;) {
    const j = await api(`/api/jobs/${job}`);
    const pct = j.total ? Math.round((100 * j.done) / j.total) : 0;
    $(".fill", bar).style.width = pct + "%";
    $(".label", bar).textContent = `${label}: ${j.done}/${j.total || "?"}`;
    if (j.status !== "running") {
      bar.hidden = true;
      toast(`${label} ${j.status}${j.log.length ? " - " + j.log.length + " notes (see console)" : ""}`, j.status === "failed");
      if (j.log.length) console.log(label, j.log);
      break;
    }
    if (j.done % 10 === 0) loadRoster();
    await new Promise((r) => setTimeout(r, 1200));
  }
  await loadRoster();
}

// ------------------------------------------------------------ studio

function switchView(v) {
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === v));
  $("#gallery").hidden = v !== "gallery";
  $("#studio").hidden = v !== "studio";
  if (v === "gallery") renderGallery();
}

function openStudio(index) {
  current = index;
  switchView("studio");
  renderStudio(true);
}

function setMode(m) {
  mode = m;
  $$("#modeSeg button").forEach((b) => b.classList.toggle("active", b.dataset.mode === m));
  $("#strengthWrap").style.opacity = m === "img2img" ? 1 : 0.35;
  $("#source").disabled = m !== "img2img";
}

function renderStudio(fresh) {
  const m = ROSTER.find((x) => x.index === current);
  if (!m) return;
  $("#studioEmpty").hidden = true;
  $("#studioBody").hidden = false;
  $("#sName").textContent = `${emojiFor(m)} ${m.name}`;
  $("#sMeta").textContent = `${metaLine(m)} - ${m.alignment || ""} - HP ${m.hp} - AC ${m.ac}`;
  const pub = m.hash ? `/img/published/${m.index}?v=${m.hash}-${bust}` : "";
  $("#sPublished").src = pub;
  $("#sOriginal").src = m.hasOriginal ? `/img/original/${m.index}` : "";
  $("#sPubState").textContent = m.status === "reworked" ? "(reworked)" : "(original)";
  $("#pvName").textContent = `${emojiFor(m)} ${m.name}`;
  $("#pvMeta").textContent = metaLine(m);
  $("#pvImg").src = pub;
  $$(".flags .chip").forEach((c) => c.classList.toggle("active", c.dataset.flag === m.flag));

  const sc = [];
  if (m.nsfw != null) sc.push(`<span class="${m.nsfw >= NSFW_T ? "bad" : ""}">NSFW ${(m.nsfw * 100).toFixed(1)}%</span>`);
  else sc.push("<span>not scanned</span>");
  if (m.quality) {
    sc.push(`<span>${m.quality.width}x${m.quality.height}</span>`, `<span>sharp ${m.quality.sharpness}</span>`, `<span>contrast ${m.quality.contrast}</span>`);
    for (const r of m.quality.reasons) sc.push(`<span class="bad">${r}</span>`);
  }
  $("#sScores").innerHTML = sc.join("");

  if (fresh) {
    $("#sNote").value = m.note || "";
    $("#prompt").value = defaultPrompt(m);
    $("#negative").value = NEGATIVE_DEFAULT;
    $("#genMsg").textContent = "";
    setMode(m.hasOriginal ? "img2img" : "txt2img");
    loadVariants();
  }
}

async function loadVariants() {
  const idx = current;
  const { variants } = await api(`/api/monsters/${idx}/variants`);
  if (idx !== current) return;
  const box = $("#variants");
  box.replaceChildren();
  if (!variants.length) {
    box.innerHTML = '<div class="empty small">No variants yet. Generate some.</div>';
    return;
  }
  for (const v of variants) {
    const fig = document.createElement("figure");
    fig.className = "variant";
    const flagged = v.nsfw != null && v.nsfw >= NSFW_T;
    if (flagged) fig.classList.add("flagged");
    fig.innerHTML = `<img loading="lazy" src="/img/variant/${idx}/${v.name}" alt="" />
      <figcaption>
        <span>${v.mode || ""}${v.mode === "img2img" ? " " + v.strength : ""} - seed ${v.seed ?? "?"}</span>
        <span class="${flagged ? "bad" : ""}">NSFW ${v.nsfw != null ? (v.nsfw * 100).toFixed(0) + "%" : "?"}</span>
      </figcaption>
      <div class="vactions">
        <button class="btn primary small" data-act="publish">Use this</button>
        <button class="btn ghost small" data-act="reuse" title="Copy this variant's prompt and seed into the form">Reuse</button>
        <button class="btn ghost small" data-act="delete" title="Delete variant">Delete</button>
      </div>`;
    fig.addEventListener("click", async (e) => {
      const act = e.target.dataset?.act;
      if (!act) return;
      if (act === "publish") {
        if (flagged && !confirm("The classifier flagged this variant as NSFW. Publish anyway?")) return;
        await api(`/api/monsters/${idx}/publish`, { method: "POST", body: { variant: v.name } });
        bust = Date.now();
        toast("Published. Push to GitHub to ship it.");
        await loadRoster();
        renderStudio(false);
      } else if (act === "reuse") {
        if (v.prompt) $("#prompt").value = v.prompt;
        if (v.negative_prompt) $("#negative").value = v.negative_prompt;
        if (v.seed) $("#seed").value = v.seed;
        if (v.mode) setMode(v.mode);
        if (v.strength) { $("#strength").value = v.strength; syncOutputs(); }
      } else if (act === "delete") {
        await api(`/api/monsters/${idx}/variants/${v.name}`, { method: "DELETE" });
        loadVariants();
      }
    });
    box.appendChild(fig);
  }
}

async function generate() {
  const btn = $("#genBtn");
  const count = +$("#count").value;
  btn.disabled = true;
  $("#genMsg").textContent = `Generating ${count} variant${count > 1 ? "s" : ""}... (first run loads the model, ~30s)`;
  const t0 = Date.now();
  try {
    const seed = $("#seed").value.trim();
    await api(`/api/monsters/${current}/generate`, {
      method: "POST",
      body: {
        prompt: $("#prompt").value, negative_prompt: $("#negative").value, mode, source: $("#source").value,
        strength: +$("#strength").value, steps: +$("#steps").value, guidance: +$("#guidance").value,
        width: +$("#width").value, height: +$("#height").value, seed: seed ? +seed : null, count
      }
    });
    $("#genMsg").textContent = `Done in ${((Date.now() - t0) / 1000).toFixed(0)}s.`;
    await loadVariants();
    loadRoster();
  } catch (err) {
    $("#genMsg").textContent = "Failed: " + err.message;
  } finally {
    btn.disabled = false;
  }
}

function step(dir) {
  const list = visibleList();
  const i = list.findIndex((m) => m.index === current);
  const next = list[(i + dir + list.length) % list.length];
  if (next) openStudio(next.index);
}

function syncOutputs() {
  $("#strengthOut").textContent = (+$("#strength").value).toFixed(2);
  $("#countOut").textContent = $("#count").value;
}

// ------------------------------------------------------------ push

async function openPush() {
  const st = await api("/api/git/status");
  const list = $("#pushList");
  list.replaceChildren();
  if (!st.changes.length && !st.unpushedCommits) {
    list.textContent = `Nothing to push on ${st.branch}.`;
  } else {
    const p = document.createElement("p");
    p.textContent = `${st.changes.length} changed file(s) in images/ on ${st.branch}` + (st.unpushedCommits ? `, ${st.unpushedCommits} unpushed commit(s)` : "");
    list.appendChild(p);
    const ul = document.createElement("ul");
    for (const c of st.changes.slice(0, 40)) {
      const li = document.createElement("li");
      const m = ROSTER.find((x) => x.index === c.index);
      li.textContent = `${c.code} ${m ? m.name : c.path}`;
      ul.appendChild(li);
    }
    list.appendChild(ul);
  }
  $("#pushOut").textContent = "";
  $("#pushDlg").showModal();
}

async function doPush(e) {
  e.preventDefault();
  const btn = $("#pushGo");
  btn.disabled = true;
  $("#pushOut").textContent = "Committing and pushing... (first push may open a GitHub sign-in window)";
  try {
    const r = await api("/api/git/push", { method: "POST", body: { message: $("#pushMsg").value || null } });
    $("#pushOut").textContent = `Pushed ${r.pushed} file(s) as ${r.commit}. Extension users get it within 6 hours (or via Refresh portraits).`;
    $("#pushMsg").value = "";
    loadRoster();
  } catch (err) {
    $("#pushOut").textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------ health

async function pollHealth() {
  try {
    const h = await api("/api/health");
    const g = h.imageGen;
    const pill = $("#genStatus");
    if (!g.ok) {
      pill.textContent = "image service offline";
      pill.className = "pill bad";
      pill.title = `${h.imageGenUrl}: ${g.error || ""}`;
    } else {
      pill.textContent = `${g.device || "GPU"} - ${g.modelLoaded ? "model ready" : "model cold"}${g.vramLow ? " - VRAM low" : ""}`;
      pill.className = "pill " + (g.vramLow ? "warn" : "good");
      pill.title = `${h.imageGenUrl} - free VRAM ${g.freeVramMb ?? "?"} MB`;
    }
    $("#pendingCount").textContent = h.pending;
  } catch (_) {
    $("#genStatus").textContent = "studio server offline";
    $("#genStatus").className = "pill bad";
  }
}

// ------------------------------------------------------------ wiring

$$(".tabs button").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));
$$("#filters .chip").forEach((c) =>
  c.addEventListener("click", () => {
    filter = c.dataset.f;
    $$("#filters .chip").forEach((x) => x.classList.toggle("active", x === c));
    renderGallery();
  })
);
$("#search").addEventListener("input", renderGallery);
$("#typeFilter").addEventListener("change", renderGallery);
$("#sort").addEventListener("change", renderGallery);
$("#importBtn").addEventListener("click", () => runJob("/api/import", "Import"));
$("#scanBtn").addEventListener("click", (e) => runJob("/api/scan" + (e.shiftKey ? "?all=true" : ""), "Scan"));
$$("#modeSeg button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
$("#strength").addEventListener("input", syncOutputs);
$("#count").addEventListener("input", syncOutputs);
$("#genBtn").addEventListener("click", generate);
$("#prevBtn").addEventListener("click", () => step(-1));
$("#nextBtn").addEventListener("click", () => step(1));
$("#resetPrompt").addEventListener("click", () => {
  const m = ROSTER.find((x) => x.index === current);
  $("#prompt").value = defaultPrompt(m);
  $("#negative").value = NEGATIVE_DEFAULT;
});
$$(".flags .chip").forEach((c) =>
  c.addEventListener("click", async () => {
    const m = ROSTER.find((x) => x.index === current);
    const flag = m.flag === c.dataset.flag ? null : c.dataset.flag;
    await api(`/api/monsters/${current}/flag`, { method: "POST", body: { flag, note: $("#sNote").value } });
    await loadRoster();
    renderStudio(false);
  })
);
$("#sNote").addEventListener("change", async () => {
  const m = ROSTER.find((x) => x.index === current);
  await api(`/api/monsters/${current}/flag`, { method: "POST", body: { flag: m.flag || null, note: $("#sNote").value } });
  m.note = $("#sNote").value;
});
$("#revertBtn").addEventListener("click", async () => {
  if (!confirm("Replace the published portrait with the original source image?")) return;
  try {
    await api(`/api/monsters/${current}/revert`, { method: "POST" });
    bust = Date.now();
    await loadRoster();
    renderStudio(false);
  } catch (err) { toast(err.message, true); }
});
$("#pushBtn").addEventListener("click", openPush);
$("#pushGo").addEventListener("click", doPush);
document.addEventListener("keydown", (e) => {
  if ($("#studio").hidden || ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
  if (e.key === "ArrowLeft") step(-1);
  if (e.key === "ArrowRight") step(1);
});

syncOutputs();
loadRoster().catch((err) => toast(err.message, true));
pollHealth();
setInterval(pollHealth, 10000);
