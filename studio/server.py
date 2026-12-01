"""
Backlog Bestiary Studio: gallery + rework studio for the monster portraits.

Gallery side: browse every portrait the extension serves, filter by NSFW /
low-quality flags, scan everything with the local NSFW classifier.
Studio side: regenerate or adapt a portrait through the local
image-generation service (img2img from the original, or txt2img from
scratch), pick a variant, publish it into images/, then push to GitHub.

Run:  start-studio.bat   (http://127.0.0.1:8510)

Local working data lives in <repo>/.studio/ (gitignored):
  originals/<index>.png     untouched mirror of the source art
  variants/<index>/*.png    generated candidates
  state.json                flags, scores, notes, history
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Optional

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageFilter, ImageStat
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent.parent           # repo root
DATA = ROOT / "data" / "monsters.json"
IMAGES = ROOT / "images"
MANIFEST = IMAGES / "manifest.json"
WORK = ROOT / ".studio"
ORIGINALS = WORK / "originals"
VARIANTS = WORK / "variants"
STATE = WORK / "state.json"

IMAGE_GEN = os.environ.get("IMAGE_GEN_URL", "http://127.0.0.1:8500")
SRD_API = "https://www.dnd5eapi.co"
PUBLISH_MAX = 512          # published portraits fit inside 512x512
WEBP_QUALITY = 82
NSFW_THRESHOLD = 0.45      # same default as the image service

for d in (IMAGES, ORIGINALS, VARIANTS):
    d.mkdir(parents=True, exist_ok=True)

ROSTER: list[dict] = json.loads(DATA.read_text(encoding="utf-8"))["monsters"]
BY_INDEX = {m["index"]: m for m in ROSTER}

_state_lock = threading.Lock()


# ---------------------------------------------------------------- state io

def load_state() -> dict:
    if STATE.exists():
        return json.loads(STATE.read_text(encoding="utf-8"))
    return {"monsters": {}}


def save_state(state: dict) -> None:
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=1), encoding="utf-8")
    tmp.replace(STATE)


def update_monster_state(index: str, **fields) -> dict:
    with _state_lock:
        state = load_state()
        entry = state["monsters"].setdefault(index, {})
        for k, v in fields.items():
            if v is None:
                entry.pop(k, None)
            else:
                entry[k] = v
        save_state(state)
        return entry


def load_manifest() -> dict:
    if MANIFEST.exists():
        return json.loads(MANIFEST.read_text(encoding="utf-8"))
    return {"version": 1, "images": {}}


def save_manifest(man: dict) -> None:
    man["images"] = dict(sorted(man["images"].items()))
    man["updated"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    MANIFEST.write_text(json.dumps(man, indent=1) + "\n", encoding="utf-8")


def guard_index(index: str) -> dict:
    m = BY_INDEX.get(index)
    if not m:
        raise HTTPException(404, f"unknown monster {index!r}")
    return m


# ---------------------------------------------------------------- imaging

def to_webp_bytes(img: Image.Image) -> bytes:
    img = img.convert("RGBA") if img.mode in ("RGBA", "LA", "P") else img.convert("RGB")
    img.thumbnail((PUBLISH_MAX, PUBLISH_MAX), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="WEBP", quality=WEBP_QUALITY, method=6)
    return buf.getvalue()


def publish_image(index: str, img: Image.Image) -> str:
    data = to_webp_bytes(img)
    (IMAGES / f"{index}.webp").write_bytes(data)
    digest = hashlib.sha1(data).hexdigest()[:10]
    man = load_manifest()
    man["images"][index] = digest
    save_manifest(man)
    return digest


def quality_report(img: Image.Image, file_bytes: int, reworked: bool = False) -> dict:
    """Cheap heuristics for 'this portrait probably needs rework'.

    Calibrated against the SRD API art set (Dec 2026): 308 of 334 sources are
    1024px paintings from one consistent generation; the rest are an older,
    visibly worse batch (garbled text, trading-card frames, cartoon styles),
    so source resolution is the strongest signal. Many good paintings are
    dark and moody, so contrast alone is NOT a defect; only near-black images
    that turn into a dark smudge at board-card size are flagged.
    """
    w, h = img.size
    gray = img.convert("L")
    small = gray.copy()
    small.thumbnail((256, 256))
    edges = small.filter(ImageFilter.FIND_EDGES)
    stat = ImageStat.Stat(small)
    sharpness = ImageStat.Stat(edges).mean[0]           # low = blurry
    contrast = stat.stddev[0]
    brightness = stat.mean[0]
    reasons = []
    if not reworked and min(w, h) < 1024:
        reasons.append(f"older low-res art ({w}x{h})")
    elif min(w, h) < 384:
        reasons.append(f"small ({w}x{h})")
    if sharpness < 3.5:
        reasons.append(f"blurry (edge {sharpness:.1f})")
    if brightness < 40 and contrast < 12:
        reasons.append(f"too dark for a card (brightness {brightness:.0f})")
    return {"width": w, "height": h, "sharpness": round(sharpness, 2), "contrast": round(contrast, 1),
            "brightness": round(brightness, 1), "bytes": file_bytes, "reasons": reasons}


def nsfw_score(png: bytes) -> Optional[float]:
    try:
        r = httpx.post(f"{IMAGE_GEN}/classify/nsfw", files={"image": ("i.png", png, "image/png")},
                       data={"threshold": str(NSFW_THRESHOLD)}, timeout=120)
        r.raise_for_status()
        return float(r.json()["nsfwScore"])
    except Exception:  # noqa: BLE001 - service down is reported via /api/health
        return None


# ---------------------------------------------------------------- jobs

JOBS: dict[str, dict] = {}


def start_job(kind: str, fn) -> str:
    job_id = uuid.uuid4().hex[:8]
    job = {"id": job_id, "kind": kind, "done": 0, "total": 0, "status": "running", "log": []}
    JOBS[job_id] = job

    def run():
        try:
            fn(job)
            job["status"] = "finished"
        except Exception as exc:  # noqa: BLE001
            job["status"] = "failed"
            job["log"].append(str(exc))

    threading.Thread(target=run, daemon=True).start()
    return job_id


def running_job(kind: str) -> Optional[dict]:
    return next((j for j in JOBS.values() if j["kind"] == kind and j["status"] == "running"), None)


def job_import(job: dict) -> None:
    """Mirror missing originals from the SRD API, then publish any monster that has no portrait yet."""
    job["total"] = len(ROSTER)
    man = load_manifest()
    with httpx.Client(timeout=60) as client:
        for m in ROSTER:
            idx = m["index"]
            orig = ORIGINALS / f"{idx}.png"
            try:
                if not orig.exists():
                    r = client.get(f"{SRD_API}/api/images/monsters/{idx}.png")
                    if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"):
                        orig.write_bytes(r.content)
                    else:
                        job["log"].append(f"{idx}: no source image (HTTP {r.status_code})")
                if orig.exists() and idx not in man["images"]:
                    publish_image(idx, Image.open(orig))
                    man = load_manifest()
            except Exception as exc:  # noqa: BLE001
                job["log"].append(f"{idx}: {exc}")
            job["done"] += 1


def job_scan(job: dict, only_unscanned: bool) -> None:
    """NSFW-classify and quality-check what is currently published."""
    state = load_state()["monsters"]
    todo = [m["index"] for m in ROSTER
            if (IMAGES / f"{m['index']}.webp").exists()
            and not (only_unscanned and "nsfw" in state.get(m["index"], {}))]
    job["total"] = len(todo)
    for idx in todo:
        try:
            path = IMAGES / f"{idx}.webp"
            src = ORIGINALS / f"{idx}.png"
            st = state.get(idx, {})
            # quality is judged on the full-size source when the portrait is still the original
            reworked = st.get("status") == "reworked"
            q_path = src if (src.exists() and not reworked) else path
            img = Image.open(q_path)
            q = quality_report(img, q_path.stat().st_size, reworked=reworked)
            buf = io.BytesIO()
            Image.open(path).convert("RGB").save(buf, format="PNG")
            score = nsfw_score(buf.getvalue())
            update_monster_state(idx, nsfw=score, quality=q, scannedAt=int(time.time()))
        except Exception as exc:  # noqa: BLE001
            job["log"].append(f"{idx}: {exc}")
        job["done"] += 1


# ---------------------------------------------------------------- git

def git(*args: str, check: bool = True) -> str:
    p = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    if check and p.returncode != 0:
        raise HTTPException(500, f"git {' '.join(args)} failed:\n{p.stderr.strip() or p.stdout.strip()}")
    return p.stdout


def pending_changes() -> list[dict]:
    out = git("status", "--porcelain", "--untracked-files=all", "--", "images")
    changes = []
    for line in out.splitlines():
        code, path = line[:2].strip(), line[3:].strip().strip('"')
        name = Path(path).name
        changes.append({"code": code, "path": path, "index": name[:-5] if name.endswith(".webp") else None})
    return changes


# ---------------------------------------------------------------- api

app = FastAPI(title="Backlog Bestiary Studio")


class FlagBody(BaseModel):
    flag: Optional[str] = None          # "nsfw" | "lowq" | "ok" | None (clear)
    note: Optional[str] = None


class GenerateBody(BaseModel):
    prompt: str
    negative_prompt: str = ""
    mode: str = "img2img"               # img2img | txt2img
    source: str = "original"            # original | published (img2img base)
    strength: float = 0.55
    steps: int = 8
    guidance: float = 1.8
    width: int = 512
    height: int = 512
    seed: Optional[int] = None
    count: int = 4


class PublishBody(BaseModel):
    variant: str


class PushBody(BaseModel):
    message: Optional[str] = None


@app.get("/api/health")
def health():
    try:
        r = httpx.get(f"{IMAGE_GEN}/health", timeout=3)
        gen = r.json()
    except Exception as exc:  # noqa: BLE001
        gen = {"ok": False, "error": str(exc)}
    branch = git("rev-parse", "--abbrev-ref", "HEAD", check=False).strip()
    return {"imageGen": gen, "imageGenUrl": IMAGE_GEN, "branch": branch, "pending": len(pending_changes())}


@app.get("/api/monsters")
def monsters():
    state = load_state()["monsters"]
    man = load_manifest()["images"]
    pend = {c["index"] for c in pending_changes() if c["index"]}
    out = []
    for m in ROSTER:
        idx = m["index"]
        st = state.get(idx, {})
        out.append({
            **m,
            "hash": man.get(idx),
            "hasOriginal": (ORIGINALS / f"{idx}.png").exists(),
            "status": st.get("status", "original"),
            "flag": st.get("flag"),
            "note": st.get("note"),
            "nsfw": st.get("nsfw"),
            "quality": st.get("quality"),
            "pending": idx in pend,
            "variants": len(list((VARIANTS / idx).glob("*.png"))) if (VARIANTS / idx).exists() else 0,
        })
    return {"monsters": out, "nsfwThreshold": NSFW_THRESHOLD}


@app.get("/img/published/{index}")
def img_published(index: str):
    guard_index(index)
    p = IMAGES / f"{index}.webp"
    if not p.exists():
        raise HTTPException(404)
    return FileResponse(p, headers={"Cache-Control": "no-cache"})


@app.get("/img/original/{index}")
def img_original(index: str):
    guard_index(index)
    p = ORIGINALS / f"{index}.png"
    if not p.exists():
        raise HTTPException(404)
    return FileResponse(p)


@app.get("/img/variant/{index}/{name}")
def img_variant(index: str, name: str):
    guard_index(index)
    if "/" in name or "\\" in name or not name.endswith(".png"):
        raise HTTPException(400)
    p = VARIANTS / index / name
    if not p.exists():
        raise HTTPException(404)
    return FileResponse(p)


@app.post("/api/import")
def api_import():
    j = running_job("import")
    return {"job": j["id"] if j else start_job("import", job_import)}


@app.post("/api/scan")
def api_scan(all: bool = False):
    j = running_job("scan")
    return {"job": j["id"] if j else start_job("scan", lambda job: job_scan(job, only_unscanned=not all))}


@app.get("/api/jobs/{job_id}")
def api_job(job_id: str):
    j = JOBS.get(job_id)
    if not j:
        raise HTTPException(404)
    return {**j, "log": j["log"][-30:]}


@app.post("/api/monsters/{index}/flag")
def api_flag(index: str, body: FlagBody):
    guard_index(index)
    if body.flag not in (None, "nsfw", "lowq", "ok"):
        raise HTTPException(400, "flag must be nsfw, lowq, ok or null")
    return update_monster_state(index, flag=body.flag, note=body.note or None)


@app.get("/api/monsters/{index}/variants")
def api_variants(index: str):
    guard_index(index)
    d = VARIANTS / index
    meta = json.loads((d / "meta.json").read_text(encoding="utf-8")) if (d / "meta.json").exists() else {}
    files = sorted(d.glob("*.png"), key=lambda p: p.stat().st_mtime, reverse=True) if d.exists() else []
    return {"variants": [{"name": p.name, **meta.get(p.name, {})} for p in files]}


@app.delete("/api/monsters/{index}/variants/{name}")
def api_delete_variant(index: str, name: str):
    guard_index(index)
    p = VARIANTS / index / name
    if p.parent != VARIANTS / index or not p.exists():
        raise HTTPException(404)
    p.unlink()
    return {"ok": True}


@app.post("/api/monsters/{index}/generate")
def api_generate(index: str, body: GenerateBody):
    guard_index(index)
    init_png = None
    if body.mode == "img2img":
        src = ORIGINALS / f"{index}.png" if body.source == "original" else IMAGES / f"{index}.webp"
        if not src.exists():
            raise HTTPException(400, f"no {body.source} image to adapt")
        img = Image.open(src).convert("RGB")
        img.thumbnail((body.width, body.height), Image.Resampling.LANCZOS)
        canvas = Image.new("RGB", (body.width, body.height), (236, 224, 200))
        canvas.paste(img, ((body.width - img.width) // 2, (body.height - img.height) // 2))
        buf = io.BytesIO()
        canvas.save(buf, format="PNG")
        init_png = buf.getvalue()

    d = VARIANTS / index
    d.mkdir(parents=True, exist_ok=True)
    meta_path = d / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    made = []
    count = max(1, min(body.count, 8))
    for i in range(count):
        seed = None if body.seed is None else body.seed + i
        data = {"prompt": body.prompt, "negative_prompt": body.negative_prompt, "width": str(body.width),
                "height": str(body.height), "steps": str(body.steps), "guidance": str(body.guidance),
                "strength": str(body.strength)}
        if seed is not None:
            data["seed"] = str(seed)
        files = {"init_image": ("init.png", init_png, "image/png")} if init_png else None
        try:
            r = httpx.post(f"{IMAGE_GEN}/generate", data=data, files=files, timeout=600)
        except httpx.HTTPError as exc:
            raise HTTPException(502, f"image service unreachable at {IMAGE_GEN}: {exc}")
        if r.status_code != 200:
            raise HTTPException(r.status_code, f"image service: {r.text[:400]}")
        used_seed = r.headers.get("X-Seed")
        name = f"{int(time.time() * 1000)}-{used_seed or 'x'}.png"
        (d / name).write_bytes(r.content)
        score = nsfw_score(r.content)
        meta[name] = {"seed": used_seed, "mode": body.mode, "strength": body.strength, "prompt": body.prompt,
                      "negative_prompt": body.negative_prompt, "nsfw": score}
        made.append({"name": name, **meta[name]})
    meta_path.write_text(json.dumps(meta, indent=1), encoding="utf-8")
    return {"variants": made}


@app.post("/api/monsters/{index}/publish")
def api_publish(index: str, body: PublishBody):
    guard_index(index)
    p = VARIANTS / index / body.variant
    if p.parent != VARIANTS / index or not p.exists():
        raise HTTPException(404, "variant not found")
    digest = publish_image(index, Image.open(p))
    entry = update_monster_state(index, status="reworked", flag="ok", reworkedFrom=body.variant,
                                 reworkedAt=int(time.time()))
    return {"hash": digest, "state": entry}


@app.post("/api/monsters/{index}/revert")
def api_revert(index: str):
    guard_index(index)
    src = ORIGINALS / f"{index}.png"
    if not src.exists():
        raise HTTPException(400, "no original to revert to")
    digest = publish_image(index, Image.open(src))
    entry = update_monster_state(index, status=None, reworkedFrom=None, reworkedAt=None)
    return {"hash": digest, "state": entry}


@app.get("/api/git/status")
def api_git_status():
    branch = git("rev-parse", "--abbrev-ref", "HEAD").strip()
    ahead = git("rev-list", "--count", "@{u}..HEAD", check=False).strip() or "0"
    return {"branch": branch, "changes": pending_changes(), "unpushedCommits": int(ahead) if ahead.isdigit() else 0}


@app.post("/api/git/push")
def api_git_push(body: PushBody):
    changes = pending_changes()
    if changes:
        names = sorted({BY_INDEX[c["index"]]["name"] for c in changes if c["index"] in BY_INDEX})
        msg = body.message or ("Rework portraits: " + ", ".join(names[:12]) + (f" (+{len(names) - 12} more)" if len(names) > 12 else "")
                               if names else "Update image manifest")
        git("add", "--", "images")
        git("commit", "-m", msg, "--", "images")
    # rebase our image commits onto whatever else landed (extension code, etc.)
    git("pull", "--rebase", "--autostash")
    out = subprocess.run(["git", "push"], cwd=ROOT, capture_output=True, text=True)
    if out.returncode != 0:
        raise HTTPException(500, "git push failed:\n" + (out.stderr or out.stdout).strip())
    head = git("rev-parse", "--short", "HEAD").strip()
    return {"ok": True, "commit": head, "pushed": len(changes)}


app.mount("/", StaticFiles(directory=Path(__file__).parent / "static", html=True), name="static")


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("STUDIO_PORT", "8510"))
    uvicorn.run(app, host="127.0.0.1", port=port)
