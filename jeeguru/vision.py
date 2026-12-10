"""Vision helper for the agent teacher (TRACK 9, idea 2).

``read_page`` renders a scanned page to PNG (reusing the webapp's
``render_page`` machinery) and asks the Step-0 vision model to read it. If no
vision model is configured, or the lane rejects the image, it degrades HONESTLY
to the page's diagram metadata + OCR text and says so (``vision_available``
False) — it never fabricates having seen the page.

The vision model is separate from the teacher model: config key
``llm_vision_model`` (default off). The request is an OpenAI-shaped multimodal
chat call through the same gateway/key the LLM layer already uses.
"""
from __future__ import annotations

import base64
import json
import urllib.error
import urllib.request

from . import retrieve
from .llm.config import _keys

PROMPT = (
    "This is a scanned page of handwritten physics class notes. Describe what "
    "is actually on it: any diagram (what it depicts, labels, angles, forces) "
    "and any formula or derivation written out. Be concrete and faithful to the "
    "page; do not invent content that is not visible."
)


def _ocr_fallback(file: str, page: int, reason: str) -> dict:
    """Honest non-vision payload: diagram metadata + OCR text, clearly labelled."""
    page_data = retrieve.page_text(file, page) or {}
    diagrams = page_data.get("diagrams") or []
    text = (page_data.get("text") or "").strip()
    note = ("Vision is not available (" + reason + "); this is the page's OCR "
            "text and diagram metadata, not a visual reading.")
    summary = note
    if diagrams:
        summary += f" The page carries {len(diagrams)} diagram(s)."
    if text:
        summary += " OCR text: " + text[:800]
    return {"ok": bool(text or diagrams), "file": file, "page": page,
            "vision_available": False, "vision_text": summary,
            "diagrams": [{"path": d.get("path"), "url": d.get("url")}
                         for d in diagrams],
            "note": note}


def read_page(file: str, page: int, cfg: dict, dpi: int = 110) -> dict:
    """Render the page and have the vision model read it; honest OCR fallback."""
    byo_cfg = cfg.get("_byo")
    if byo_cfg:
        # The student's own model reads the page — never the server
        # lane's vision model or its key. The reading is one
        # OpenAI-shaped multimodal call; a BYO provider in another
        # format cannot take that shape, so those students keep the
        # honest OCR fallback instead of a doomed request.
        if byo_cfg.get("format") != "openai-chat":
            return _ocr_fallback(
                file, page, "your model's format cannot read page images")
        model = byo_cfg["model"]
        base = byo_cfg["base_url"].rstrip("/")
        keys = [byo_cfg["api_key"]]
    else:
        model = (cfg.get("llm_vision_model") or "").strip()
        if not model:
            return _ocr_fallback(file, page, "no vision model configured")
        base = (cfg.get("llm_base_url") or "").rstrip("/")
        keys = _keys(cfg)
        if not base or not keys:
            return _ocr_fallback(file, page, "no gateway configured")
    try:
        from . import webapp
        png = webapp.render_page(file, int(page), dpi=dpi)
    except Exception:
        png = None
    if not png:
        return _ocr_fallback(file, page, "page image could not be rendered")

    data_url = "data:image/png;base64," + base64.b64encode(png).decode()
    # The reading budget derives from the VISION model's own limits
    # (jeeguru.llm.limits) — the old fixed 400 could be spent entirely
    # on a reasoning vision model's hidden thinking, returning no read.
    from .llm import limits as _limits
    _vcfg = dict(cfg)
    _vcfg["llm_model"] = model
    payload = {"model": model, "stream": False, "temperature": 0,
               "max_tokens": _limits.output_cap(_vcfg),
               "messages": [{"role": "user", "content": [
                   {"type": "text", "text": PROMPT},
                   {"type": "image_url", "image_url": {"url": data_url}}]}]}
    url = base + ("" if base.endswith("/chat/completions")
                  else "/chat/completions")
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json",
                 "Authorization": "Bearer " + keys[0]}, method="POST")
    timeout = int(cfg.get("llm_vision_timeout", 8))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8", "replace"))
        text = (body["choices"][0]["message"].get("content") or "").strip()
    except urllib.error.HTTPError as exc:
        return _ocr_fallback(file, page, f"vision HTTP {exc.code}")
    except Exception as exc:
        return _ocr_fallback(file, page, f"vision unreachable: {type(exc).__name__}")
    if not text:
        return _ocr_fallback(file, page, "vision returned no text")
    page_data = retrieve.page_text(file, page) or {}
    return {"ok": True, "file": file, "page": page, "vision_available": True,
            "vision_text": text, "model": model,
            "diagrams": [{"path": d.get("path"), "url": d.get("url")}
                         for d in (page_data.get("diagrams") or [])]}
