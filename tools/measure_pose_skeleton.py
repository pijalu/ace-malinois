#!/usr/bin/env python3
"""Audit each dog pose's skeleton in WORLD units against the run sheet.

The dog is one animal: skull, torso thickness and paws keep their size in
every pose; only the silhouette's outline changes (a curled dog is short, a
sniffing dog is long). Content width/height alone cannot tell a compact pose
from an oversized one, so this script measures the parts that must not scale:

  skull   — dark-pixel bounding height (erect ears + black mask, the darkest
            rig on every sheet) inside a per-pose head box. The upright poses
            are boxed from the ear tips down to the chest line (head + neck
            block) and compared with the run sheet's same block. A curled dog
            folds its neck under its head, so sleep/sleep2 are boxed from the
            ear tips to the chin and compared with the run sheet's HEAD ALONE
            (box RUN_HEAD): like-for-like. The sniff pose turns its head
            ~70° down, so its skull is the diameter (largest point-to-point
            distance) of the solid black ears+mask mass — ear tips to nose,
            i.e. the same skull length as the upright head alone — and it is
            compared with run's HEAD ALONE as well. (Compared with the upright
            head+neck block it let an oversized pasted head pass: measured.)
  torso   — inscribed-disc diameter of the alpha silhouette (the barrel of the
            ribcage, legs and head excluded by geometry: the disc can only sit
            inside the torso). Pose-invariant for the upright poses. The
            sniff pose is compared with the STAND sheet: it is the standing
            dog posed head-down (an edit of the stand sheet), and the disc in
            the run/stand sheets includes the neck base where it meets the
            shoulder — the lowered head carries that away, so comparing with
            run would demand a bigger dog AND a bigger skull at once.
  content — alpha bounding box; the width is the curled-pose invariant (a dog
            curled nose-to-tail never spans as wide as the same dog standing).

Everything is converted to world units with the per-pose cell height
(ANIM.dog.heights); a part that drifts from the run sheet's value in world
units is the "dog pops bigger/smaller on pose switch" bug, caught here before
anyone regenerates art.

This is the offline twin of the browser gate (checkSkeletonScale in
tests/living-render.check.mjs) and deliberately uses the SAME arithmetic:
frames are equal divisions of the processed strip, the disc is the iterative
4-neighbour erosion diameter, the opening is a 4-neighbour erode/dilate of
radius 2, the regions and thresholds are identical. Run it on candidate sheets
in well under a second instead of a 40 s browser pass; the browser test
remains the gate.

Usage:
    /tmp/venv-img/bin/python tools/measure_pose_skeleton.py [--json] [--dir DIR]
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPRITES = os.path.join(ROOT, "assets", "sprites")

# World-unit cell height per pose; must match ANIM.dog.heights in
# src/render/sheets.js (verified by tests/living-render.check.mjs).
HEIGHTS = {
    "run": 88, "stand": 84, "look": 84, "bark": 84,
    "sit": 84, "scratch": 79.6, "lie": 71, "sleep": 40,
    "sleep2": 46, "clean": 69, "sniff": 51,
}
FRAMES = {"run": 6, "bark": 3}  # every other pose has 4 frames
# Head box per pose [x0, y0, x1, y1] as fractions of the 192px cell; must
# match SKELETON_PROBE in tests/living-render.check.mjs.
HEAD_REGIONS = {
    "run": (0.55, 0, 1, 0.58), "stand": (0.55, 0, 1, 0.60),
    "look": (0.55, 0, 1, 0.60), "bark": (0.55, 0, 1, 0.60),
    "sit": (0.45, 0, 1, 0.60), "scratch": (0.45, 0, 1, 0.62),
    "lie": (0.50, 0, 1, 0.72), "clean": (0.45, 0.25, 1, 1),
    # the right half only: the lifted hind leg of sleep2 lives in the left half
    "sleep": (0.50, 0, 1, 1), "sleep2": (0.50, 0, 1, 1),
    # rotated head: the box only has to contain ears, mask and nose
    "sniff": (0.62, 0.25, 1, 1),
}
RUN_HEAD = (0.55, 0, 1, 0.40)  # the run sheet's head alone: ear tips to chin
UPRIGHT = ("stand", "look", "bark", "sit", "scratch", "lie", "clean")
CURLED = ("sleep", "sleep2")
SKULL_TOL = 0.10      # skull: ±10% of run in every pose
RIBCAGE_TOL = 0.15    # ribcage: ±15% of run for the upright poses, of stand for sniff
FOOTPRINT_MAX = 0.80  # curled footprint: ≤80% of the standing dog's width
CELL_H = 192  # every processed sheet is normalised to this cell height
DARK_MEAN = 85
ALPHA_MIN = 100
ALPHA_ANY = 12


def frames(im: np.ndarray, count: int) -> list[np.ndarray]:
    """Split a processed strip into its `count` equal cells (as the page does)."""
    w = im.shape[1] / count
    return [im[:, int(f * w):int(np.ceil((f + 1) * w))] for f in range(count)]


def erode(m: np.ndarray) -> np.ndarray:
    p = np.pad(m, 1)
    return p[1:-1, 1:-1] & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]


def dilate(m: np.ndarray) -> np.ndarray:
    p = np.pad(m, 1)
    return p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]


def inscribed_disc(mask: np.ndarray) -> int:
    """Diameter of the largest disc fitting inside a boolean mask.

    Iterative 4-neighbour erosion, exactly like the browser probe: the mask
    survives `n` erosions where `n` is its (city-block) inradius. Same
    arithmetic on both sides keeps this script a faithful offline predictor of
    the gate (cv2's exact Euclidean inradius reads ~12% smaller on the run
    sheet and would misreport borderline poses).
    """
    m = mask.copy()
    n = 0
    while True:
        m = erode(m)
        if not m.any():
            break
        n += 1
    return 2 * n + 1


def dark_mask(frame: np.ndarray, region: tuple) -> np.ndarray:
    h, w = frame.shape[:2]
    sub = frame[int(h * region[1]):int(h * region[3]), int(w * region[0]):int(w * region[2])]
    return (sub[..., :3].mean(axis=2) < DARK_MEAN) & (sub[..., 3] > ALPHA_MIN)


def head_box(frame: np.ndarray, region: tuple) -> int | None:
    """Dark-pixel bounding height inside the head region, in px."""
    dark = dark_mask(frame, region)
    if not dark.any():
        return None
    ys = np.where(dark.any(axis=1))[0]
    return int(ys[-1] - ys[0] + 1)


def convex_hull(points: list[tuple[int, int]]) -> list[tuple[int, int]]:
    pts = sorted(set(points))

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def head_diameter(frame: np.ndarray, region: tuple) -> int | None:
    """Largest point-to-point distance of the solid black ears+mask mass, px.

    A 2px opening drops the painted outlines (2-3px) and the thin dark
    shading, leaving the black ears and mask; their diameter does not change
    when the head is turned, unlike any bounding box.
    """
    m = dark_mask(frame, region)
    m = dilate(dilate(erode(erode(m))))
    ys, xs = np.where(m)
    if len(xs) < 2:
        return None
    hull = convex_hull(list(zip(xs.tolist(), ys.tolist())))
    return int(round(max(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5
                         for i, a in enumerate(hull) for b in hull[i + 1:])))


def measure(pose: str, sprites: str) -> dict:
    im = np.array(Image.open(os.path.join(sprites, f"dog_{pose}_side.png")).convert("RGBA"))
    cell = HEIGHTS[pose] / CELL_H  # world units per source pixel
    per = []
    for f in frames(im, FRAMES.get(pose, 4)):
        alpha = f[..., 3] > ALPHA_ANY
        ys, xs = np.where(alpha)
        if len(xs) == 0:
            continue
        head = head_diameter(f, HEAD_REGIONS[pose]) if pose == "sniff" else head_box(f, HEAD_REGIONS[pose])
        per.append({
            "w": (xs.max() - xs.min() + 1) * cell,
            "h": (ys.max() - ys.min() + 1) * cell,
            "torso": inscribed_disc(alpha) * cell,
            "head": head * cell if head is not None else None,
        })
    med = lambda k: float(np.median([p[k] for p in per if p[k] is not None]))
    return {"pose": pose, "heights": HEIGHTS[pose], "frames": len(per),
            "width": round(med("w"), 1), "height": round(med("h"), 1),
            "torso": round(med("torso"), 1), "head": round(med("head"), 1)}


def run_head_only(sprites: str) -> float:
    """The run sheet's head alone (ear tips to chin), world units."""
    im = np.array(Image.open(os.path.join(sprites, "dog_run_side.png")).convert("RGBA"))
    heads = [head_box(f, RUN_HEAD) for f in frames(im, FRAMES["run"])]
    return float(np.median(heads)) * HEIGHTS["run"] / CELL_H


def violations(rows: dict, sprites: str) -> list[str]:
    """The browser gate's invariant list, evaluated on the measured rows."""
    ref = rows["run"]
    run_head = run_head_only(sprites)
    out = []
    for pose in UPRIGHT + ("sniff",):
        against = rows["stand"] if pose == "sniff" else ref
        dev = rows[pose]["torso"] / against["torso"] - 1
        if abs(dev) > RIBCAGE_TOL:
            out.append(f"{pose} ribcage barrel {rows[pose]['torso']:.1f} vs {'stand' if pose == 'sniff' else 'run'} {against['torso']:.1f} ({dev:+.0%})")
    for pose in UPRIGHT:
        dev = rows[pose]["head"] / ref["head"] - 1
        if abs(dev) > SKULL_TOL:
            out.append(f"{pose} skull {rows[pose]['head']:.1f} vs run {ref['head']:.1f} ({dev:+.0%})")
    for pose in CURLED + ("sniff",):
        dev = rows[pose]["head"] / run_head - 1
        if abs(dev) > SKULL_TOL:
            out.append(f"{pose} skull {rows[pose]['head']:.1f} vs run head {run_head:.1f} ({dev:+.0%})")
    for pose in CURLED:
        if rows[pose]["width"] > rows["stand"]["width"] * FOOTPRINT_MAX:
            out.append(f"{pose} curled footprint {rows[pose]['width']:.1f} is wider than 80% of the standing dog ({rows['stand']['width']:.1f})")
    return out


def main() -> int:
    sprites = SPRITES
    if "--dir" in sys.argv:
        sprites = os.path.abspath(sys.argv[sys.argv.index("--dir") + 1])
    rows = {p: measure(p, sprites) for p in HEIGHTS}
    ref = rows["run"]
    run_head = run_head_only(sprites)
    print(f"world units per pose (ref run: torso {ref['torso']}, head+neck {ref['head']}, head alone {run_head:.1f})")
    print(f"{'pose':8s} {'cell':>5s} {'width':>6s} {'height':>6s} {'torso':>6s} {'vs ref':>7s} {'head':>6s} {'vs run':>7s}")
    for r in rows.values():
        against = rows["stand"] if r["pose"] == "sniff" else ref
        dt = r["torso"] / against["torso"] - 1
        dh = r["head"] / (run_head if r["pose"] in CURLED or r["pose"] == "sniff" else ref["head"]) - 1
        print(f"{r['pose']:8s} {r['heights']:5.1f} {r['width']:6.1f} {r['height']:6.1f} "
              f"{r['torso']:6.1f} {dt:+6.0%} {r['head']:6.1f} {dh:+6.0%}")
    fails = violations(rows, sprites)
    for f in fails:
        print(f"  FAIL {f}")
    print("skeleton invariants:", "GREEN" if not fails else f"RED ({len(fails)})")
    if "--json" in sys.argv:
        print(json.dumps(rows, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
