import math
import random
from typing import Any

import httpx

from app.config import settings

SIZE_KEYS = (
    "width",
    "height",
    "original_width",
    "original_height",
    "target_width",
    "target_height",
    "negative_original_width",
    "negative_original_height",
)

SELF_ALIASED_KEYS = (
    "compression_artifacts",
    "compression_artifacts_quality",
    "color_calibration",
    "expand_prompt_to_json",
)

RANGES: dict[str, tuple[float, float]] = {
    "width": (128, 8192),
    "height": (128, 8192),
    "original_width": (128, 2048),
    "original_height": (128, 2048),
    "target_width": (128, 2048),
    "target_height": (128, 2048),
    "negative_original_width": (128, 2048),
    "negative_original_height": (128, 2048),
    "hires_fix_width": (128, 2048),
    "hires_fix_height": (128, 2048),
    "hires_fix_strength": (0, 1),
    "decoding_tile_width": (128, 2048),
    "decoding_tile_height": (128, 2048),
    "decoding_tile_overlap": (64, 1024),
    "diffusion_tile_width": (128, 2048),
    "diffusion_tile_height": (128, 2048),
    "diffusion_tile_overlap": (64, 1024),
    "steps": (1, 150),
    "guidance_scale": (0, 50),
    "clip_skip": (1, 23),
    "image_guidance": (0, 25),
    "mask_blur": (0, 25),
    "mask_blur_outset": (-100, 1000),
    "sharpness": (0, 30),
    "shift": (0.1, 12),
    "shift_for_audio": (0.1, 12),
    "stage_2_guidance": (0, 25),
    "stage_2_shift": (0.1, 5),
    "clip_weight": (0, 1),
    "image_prior_steps": (3, 60),
    "refiner_start": (0, 1),
    "aesthetic_score": (0, 10),
    "negative_aesthetic_score": (0, 10),
    "strength": (0, 1),
    "batch_count": (1, 100),
    "batch_size": (1, 4),
    "upscaler_scale": (0, 4),
    "num_frames": (1, 201),
    "fps": (1, 30),
    "motion_scale": (0, 255),
    "start_frame_guidance": (0, 25),
    "guidance_embed": (0, 25),
    "tea_cache_start": (0, 1000),
    "tea_cache_end": (0, 1000),
    "tea_cache_threshold": (0, 1),
    "tea_cache_max_skip_steps": (1, 1000),
    "sol_attention_start": (0, 1000),
    "sol_attention_tau": (0, 4),
    "causal_inference": (0, 1000),
    "causal_inference_pad": (0, 1000),
    "cfg_zero_init_steps": (0, 1000),
    "compression_artifacts_quality": (0, 100),
    "seed": (-1, 4294967295),
}


def clamp_ranges(body: dict[str, Any]) -> None:
    for key, value in list(body.items()):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            continue
        bounds = RANGES.get(key)
        if bounds is not None:
            lo, hi = bounds
            body[key] = min(hi, max(lo, value))


async def check_draw_things_reachable() -> bool:
    base = settings.DRAW_THINGS_URL.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(f"{base}/sdapi/v1/options")
            return 200 <= resp.status_code < 300
    except Exception:
        return False


async def generate_via_draw_things(
    prompt: str,
    negative_prompt: str | None = None,
    width: int | None = None,
    height: int | None = None,
    seed: int | None = None,
) -> str:
    """Call Draw Things HTTP API (/sdapi/v1/options + /sdapi/v1/txt2img) and return base64 PNG."""
    base = settings.DRAW_THINGS_URL.rstrip("/")
    async with httpx.AsyncClient(timeout=httpx.Timeout(connect=10.0, read=600.0, write=30.0, pool=10.0)) as client:
        try:
            opt_resp = await client.get(f"{base}/sdapi/v1/options", timeout=20.0)
        except httpx.HTTPError as exc:
            raise RuntimeError(
                f"Draw Things API is unreachable at {base}. Enable API Server (HTTP, port 7860) in Draw Things. ({exc})"
            ) from exc

        if opt_resp.status_code < 200 or opt_resp.status_code >= 300:
            raise RuntimeError(f"Draw Things /sdapi/v1/options returned {opt_resp.status_code}")

        options: dict[str, Any] = opt_resp.json()
        body: dict[str, Any] = {**options, "prompt": prompt}
        if "negative_prompt" in options:
            body["negative_prompt"] = negative_prompt or settings.DEFAULT_NEGATIVE_PROMPT
        if "seed" in options:
            body["seed"] = seed if seed is not None else random.randint(1, 2_000_000_000)

        w = width or settings.DEFAULT_IMAGE_SIZE
        h = height or settings.DEFAULT_IMAGE_SIZE
        for key in SIZE_KEYS:
            if key in options:
                body[key] = h if "height" in key else w

        clamp_ranges(body)
        for key in SELF_ALIASED_KEYS:
            body.pop(key, None)

        gen_resp = await client.post(f"{base}/sdapi/v1/txt2img", json=body)
        if gen_resp.status_code < 200 or gen_resp.status_code >= 300:
            raise RuntimeError(f"Draw Things /sdapi/v1/txt2img failed ({gen_resp.status_code}): {gen_resp.text[:300]}")

        data = gen_resp.json()
        images = data.get("images") or []
        if not images:
            raise RuntimeError("Draw Things returned no images")

        raw_b64 = str(images[0])
        if raw_b64.startswith("data:image/"):
            return raw_b64
        return f"data:image/png;base64,{raw_b64}"
