#!/usr/bin/env python3
"""Sprite/terrain processing pipeline for ACE: Malinois.

Raw generated art lives in assets/raw/. This script produces web-ready assets in
assets/sprites/:

  * magenta chroma-key removal (sheets, rock, tree) with edge feathering
  * animation sheets are sliced into frames by alpha column clusters, then
    normalised into one uniform cell so the animation does not jitter:
    common cell size, feet on the same baseline, frame centred horizontally
  * sprite frames keep a bottom-anchored alpha bbox (the renderer billboards them
    upright with the bottom-centre of the frame standing on the ground point)
  * terrain tiles are made seamlessly repeating WITHOUT mirroring: the image is
    rolled by half in both axes and cross-faded with the original through a
    window that is 0 at the border (kills the original seam) and 1 at the centre
    (kills the rolled copy's seam cross)

Run:  /tmp/venv-img/bin/python tools/process_sprites.py
"""
from __future__ import annotations

import os
import sys

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "assets", "raw")
OUT = os.path.join(ROOT, "assets", "sprites")


def load_rgba(name: str) -> np.ndarray:
    im = Image.open(os.path.join(RAW, name)).convert("RGBA")
    return np.array(im)


def key_light_matte(a: np.ndarray) -> np.ndarray:
    """Remove the semi-transparent white/grey matte some image edits return.

    Only sheets whose border is light and neutral take this path. The generated
    matte is semi-transparent; opaque neutral pixels are retained so white eyes,
    teeth and cream sheep cannot be punched out with the background.
    """
    border = np.concatenate((a[0], a[-1], a[:, 0], a[:, -1])).astype(np.int16)
    light_border = np.median(border[:, :3].min(axis=1)) > 170
    neutral_border = np.median(np.ptp(border[:, :3], axis=1)) < 18
    if not (light_border and neutral_border):
        return a
    rgb = a[..., :3].astype(np.int16)
    matte = ((np.ptp(rgb, axis=2) < 18) & (rgb.min(axis=2) > 170)
             & (a[..., 3] < 240))
    out = a.copy()
    out[matte] = 0
    return out


def key_magenta(a: np.ndarray, tol: float = 110.0) -> np.ndarray:
    """Remove a magenta (#FF00FF-ish) screen background, keeping the subject solid.

    Only removes pixels that are near-magenta (high R+B, low G). Nothing in the
    art is magenta, so a global key is safe and cleaner than a flood fill.
    """
    a = a.copy()
    rgb = a[..., :3].astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    magenta = np.minimum(r, b) - g
    alpha = np.where(magenta > tol, 0.0, 255.0)
    halo = (magenta > tol * 0.45) & (magenta <= tol)
    alpha = np.where(halo, np.clip((tol - magenta) / (tol * 0.55), 0.0, 1.0) * 255.0, alpha)
    a[..., 3] = np.minimum(a[..., 3], alpha.astype(np.uint8))
    spill = np.maximum(0.0, magenta) * (a[..., 3] > 0)
    rgb2 = rgb.copy()
    rgb2[..., 0] = np.clip(r - spill * 0.9, 0, 255)
    rgb2[..., 2] = np.clip(b - spill * 0.9, 0, 255)
    rgb2[..., 1] = np.clip(g + spill * 0.25, 0, 255)
    a[..., :3] = rgb2.astype(np.uint8)
    a[a[..., 3] == 0] = 0
    return key_light_matte(a)


def alpha_bbox(a: np.ndarray, thresh: int = 12):
    mask = a[..., 3] > thresh
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return 0, 0, a.shape[1], a.shape[0]
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def crop_alpha(a: np.ndarray) -> np.ndarray:
    x0, y0, x1, y1 = alpha_bbox(a)
    return a[y0:y1, x0:x1]


def column_runs(a: np.ndarray, thresh: int = 12, min_gap: int = 1):
    cols = (a[..., 3] > thresh).any(axis=0)
    runs, start = [], None
    for i, on in enumerate(cols):
        if on and start is None:
            start = i
        elif not on and start is not None:
            runs.append((start, i))
            start = None
    if start is not None:
        runs.append((start, len(cols)))
    merged = []
    for r in runs:
        if merged and r[0] - merged[-1][1] < min_gap:
            merged[-1] = (merged[-1][0], r[1])
        else:
            merged.append(r)
    return merged


def slice_frames(a: np.ndarray, want: int) -> list[np.ndarray]:
    """Split a one-row animation sheet into `want` frame images.

    Frames are found as alpha column clusters; adjacent clusters are merged until
    exactly `want` remain (the clustered frame may extend past an even division of
    the sheet, so equal slots would decapitate it). Falls back to equal slots when
    clustering cannot produce the right count.
    """
    runs = column_runs(a)
    while len(runs) > want:
        gaps = [runs[i + 1][0] - runs[i][1] for i in range(len(runs) - 1)]
        i = int(np.argmin(gaps))
        runs[i:i + 2] = [(runs[i][0], runs[i + 1][1])]
    if len(runs) != want:
        w = a.shape[1]
        runs = [(i * w // want, (i + 1) * w // want) for i in range(want)]
    return [a[:, x0:x1] for x0, x1 in runs]


def normalise_strip(
    frames: list[np.ndarray], cell_h: int, pad_frac: float = 0.04, preserve_offsets: bool = False
) -> Image.Image:
    """Pack uniform cells, preserving drawn airborne offsets for locomotion.

    Idle drawings use a shared foot baseline. Run drawings instead share the
    source sheet's vertical extent: bottom-aligning each airborne pose moves its
    whole torso down and caused a measured head bounce of up to 48px.
    """
    boxes = [alpha_bbox(f) for f in frames]
    crops = [crop_alpha(f) for f in frames]
    cell_w = max(c.shape[1] for c in crops)
    cell_h_src = max(c.shape[0] for c in crops)
    if preserve_offsets:
        top = min(b[1] for b in boxes)
        bottom = max(b[3] for b in boxes)
        crops = [f[top:bottom, b[0]:b[2]] for f, b in zip(frames, boxes)]
        cell_h_src = bottom - top
    pad = max(2, int(round(max(cell_w, cell_h_src) * pad_frac)))
    cw, ch = cell_w + pad * 2, cell_h_src + pad * 2
    strip = np.zeros((ch, cw * len(crops), 4), dtype=np.uint8)
    for i, c in enumerate(crops):
        h, w = c.shape[:2]
        oy = pad if preserve_offsets else ch - pad - h
        ox = i * cw + (cw - w) // 2       # centred horizontally in its cell
        strip[oy:oy + h, ox:ox + w] = c
    im = Image.fromarray(strip, "RGBA")
    scale = cell_h / ch
    return im.resize((max(1, int(round(im.width * scale))), cell_h), Image.LANCZOS)


def tint_frames(a: np.ndarray, mul) -> np.ndarray:
    """Recolour a keyed sheet by a per-channel multiplier (wool coat variants).

    The multiplier only really moves the light wool pixels; the dark face /
    hooves / outlines stay dark because they are small values either way, so the
    variant keeps the exact same geometry and line work as the base sheet.
    """
    out = a.copy()
    rgb = out[..., :3].astype(np.float32) * np.array(mul, dtype=np.float32)
    out[..., :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    return out


def save_strip(
    sheet: str, out_name: str, cell_h: int, key: bool = True, frames: int = 6, tint=None,
    preserve_offsets: bool = False,
) -> None:
    a = load_rgba(sheet)
    if key:
        a = key_magenta(a)
    if tint is not None:
        a = tint_frames(a, tint)
    parts = slice_frames(a, frames)
    if len(parts) != frames:
        raise SystemExit(f"{sheet}: expected {frames} frames, sliced {len(parts)}")
    im = normalise_strip(parts, cell_h, preserve_offsets=preserve_offsets)
    im.save(os.path.join(OUT, out_name))
    print(f"  wrote {out_name} {im.width}x{im.height} ({frames} frames of {im.width // frames}px)")


def save_decor(sheet: str, names: list[str], height: int, key: bool = True) -> None:
    """Slice a prop-variant sheet into one sprite per item (bottom anchored)."""
    a = load_rgba(sheet)
    if key:
        a = key_magenta(a)
    parts = slice_frames(a, len(names))
    for part, name in zip(parts, names):
        im = Image.fromarray(crop_alpha(part), "RGBA")
        w = max(1, int(round(im.width * height / im.height)))
        im = im.resize((w, height), Image.LANCZOS)
        im.save(os.path.join(OUT, name))
        print(f"  wrote {name} {im.width}x{im.height}")


def save_prop(raw_name: str, out_name: str, height: int, key: bool = True) -> None:
    """Single sprite, tight alpha crop, bottom edge = ground contact line."""
    a = load_rgba(raw_name)
    if key:
        a = key_magenta(a)
    im = Image.fromarray(crop_alpha(a), "RGBA")
    w = max(1, int(round(im.width * height / im.height)))
    im = im.resize((w, height), Image.LANCZOS)
    im.save(os.path.join(OUT, out_name))
    print(f"  wrote {out_name} {im.width}x{im.height}")


def make_seamless(a: np.ndarray, band: float = 0.24) -> np.ndarray:
    """Make a texture tileable without mirroring it.

    C = A*w + roll(A, half)*[1-w], where the separable window w is 0 on the tile
    border and 1 from `band` inward. The original's own seam (the border) is
    therefore never drawn, and the rolled copy's seam (which sits on the centre
    cross) is only ever blended where w is 1, so it is never drawn either. What
    remains is a single continuous non-mirrored field that repeats cleanly.
    """
    h, w = a.shape[:2]
    rolled = np.roll(a, (h // 2, w // 2), axis=(0, 1))
    xs, ys = np.arange(w), np.arange(h)
    bw, bh = max(1, int(band * w)), max(1, int(band * h))
    wx = np.clip(np.minimum(xs, w - 1 - xs) / bw, 0.0, 1.0)
    wy = np.clip(np.minimum(ys, h - 1 - ys) / bh, 0.0, 1.0)
    wx = wx * wx * (3 - 2 * wx)
    wy = wy * wy * (3 - 2 * wy)
    m = (wy[:, None] * wx[None, :])[..., None]
    out = a.astype(np.float32) * m + rolled.astype(np.float32) * (1.0 - m)
    return np.clip(out, 0, 255).astype(np.uint8)


def terrain_tile(name: str, out_name: str, size: int = 512, grade=None, band: float = 0.24) -> None:
    a = load_rgba(name)[..., :3]
    h, w = a.shape[:2]
    side = min(h, w)
    y0, x0 = (h - side) // 2, (w - side) // 2
    a = a[y0:y0 + side, x0:x0 + side]
    if grade is not None:
        a = np.clip(a.astype(np.float32) * np.array(grade, dtype=np.float32), 0, 255).astype(np.uint8)
    a = make_seamless(a, band)
    im = Image.fromarray(a, "RGB").resize((size, size), Image.LANCZOS)
    im = im.filter(ImageFilter.UnsharpMask(radius=1.2, percent=55, threshold=3))
    im.save(os.path.join(OUT, out_name), quality=92)
    print(f"  wrote {out_name} {size}x{size}")


def main() -> int:
    os.makedirs(OUT, exist_ok=True)
    print("processing sprites ->", OUT)

    # Character strips: (raw sheet, out name, cell height, frames, tint).
    # Views: side (profile facing right), fq (front three-quarter), front
    # (head-on), bq (back three-quarter), back (from behind). The renderer
    # mirrors side/fq/bq for the four leftward headings.
    dog_views = ("side", "fq", "front", "bq", "back")
    for view in dog_views:
        save_strip(
            f"dog_run_{view}_sheet.png", f"dog_run_{view}.png", 192, frames=6, preserve_offsets=True
        )
    for view in ("side", "fq", "front"):
        save_strip(f"dog_sit_{view}_sheet.png", f"dog_sit_{view}.png", 192, frames=4)
    for pose in ("stand", "look", "lie", "sleep", "sleep2", "clean", "scratch", "sniff"):
        save_strip(f"dog_{pose}_side_sheet.png", f"dog_{pose}_side.png", 192, frames=4)
    save_strip("dog_bark_side_sheet.png", "dog_bark_side.png", 192, frames=3)

    # sheep: cream is the base coat; grey and toffee-brown are graded copies of
    # the same strips, so all coats share one geometry and animation.
    coats = {
        "": None,
        "_grey": (0.756, 0.752, 0.855),
        "_brown": (0.96, 0.88, 0.78),
    }
    sheep_sheets = {
        "run": (6, ("side", "fq", "front", "bq", "back")),
        "graze": (4, ("side", "fq")),
        "look": (4, ("side",)),
        "lie": (4, ("side",)),
    }
    for pose, (frames, views) in sheep_sheets.items():
        for view in views:
            for suffix, mul in coats.items():
                save_strip(
                    f"sheep_{pose}_{view}_sheet.png",
                    f"sheep{suffix}_{pose}_{view}.png",
                    128,
                    frames=frames,
                    tint=mul,
                )

    # ambient critters (4-frame loops, no coat variants)
    save_strip("bird_fly_sheet.png", "bird_fly.png", 56, frames=4)
    save_strip("mouse_run_sheet.png", "mouse_run.png", 40, frames=4)
    save_strip("butterfly_fly_sheet.png", "butterfly_fly.png", 40, frames=4)

    # props: three rock silhouettes + a bush
    save_prop("rock_upright.png", "rock.png", 192)
    save_prop("rock2_upright.png", "rock2.png", 208)
    save_prop("rock3_upright.png", "rock3.png", 96)
    save_prop("tree_upright.png", "tree.png", 256)
    save_prop("bush_upright.png", "bush.png", 104)

    # small ground decorations (4 variants in one sheet)
    save_decor(
        "decor_sheet.png",
        ["decor_grass.png", "decor_daisy.png", "decor_dandelion.png", "decor_pebbles.png"],
        72,
    )

    terrain_tile("grass_raw.png", "grass.jpg", 512)
    terrain_tile("pen_raw.png", "pen.jpg", 512)
    # mud / trampled creek bank derived from the pen tile (dark, wet, greenish)
    terrain_tile("pen_raw.png", "mud.jpg", 512, grade=(0.46, 0.52, 0.40))
    return 0


if __name__ == "__main__":
    sys.exit(main())
