#!/usr/bin/env python3
"""Measure each dog pose's head envelope in world units, against one reference.

The dog is one rigid animal: its skull does not change size between poses, so
the dark head cluster (erect ears + black mask, the darkest rig on every
sheet) measured in WORLD units is the one cross-pose scale invariant. Content
height is not (a lying dog is legitimately shorter), and body span is not
(the neck stretches when sniffing). If a pose's head envelope drifts from the
run sheet's, the dog pops bigger/smaller when the pose switches — the exact
bug this script exists to catch before anyone regenerates art.

Head isolation: per frame, dark pixels (mean RGB < 85, alpha > 100) are
grouped into connected components; the head is the large component whose
centroid sits in the right half of the frame (the sheets face right). The
black tail tip is on the left, and it is thin, so it never wins.

Usage:
    /tmp/venv-img/bin/python tools/measure_pose_scale.py [--json]

Superseded for cross-pose scale by tools/measure_pose_skeleton.py (skull,
ribcage and curled footprint, the arithmetic the browser skeleton audit uses):
the dark-cluster head envelope is pose-dependent (upright poses include the
neck, the curled head is ear tips to chin, the sniff skull is rotated), so
this script's numbers are a per-pose pin, not a cross-pose equality.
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
# src/render/sheets.js. Single source of truth would be nicer, but the sim
# tests run headless JS — this table is verified against it by
# tests/living-render.check.mjs (checkAnatomicalScale).
HEIGHTS = {
    "run": 88, "stand": 84, "look": 84, "bark": 84,
    "sit": 84, "scratch": 79.6, "lie": 71, "sleep": 42.3,
    "sleep2": 42.3, "clean": 69, "sniff": 58.2,
}
CELL_H = 192  # every processed sheet is normalised to this cell height

DARK_MEAN = 85
ALPHA_MIN = 100
# A component smaller than this share of the frame's dark pixels is a paw or
# a stray line, not a head.
MIN_HEAD_SHARE = 0.12


def frames(im: np.ndarray) -> list[np.ndarray]:
    cols = (im[..., 3] > 12).any(axis=0)
    runs, start = [], None
    for i, on in enumerate(cols):
        if on and start is None:
            start = i
        elif not on and start is not None:
            runs.append((start, i))
            start = None
    if start is not None:
        runs.append((start, len(cols)))
    return [im[:, a:b] for a, b in runs]


def components(mask: np.ndarray) -> list[dict]:
    """4-connected components of a boolean mask (iterative flood fill)."""
    h, w = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    out = []
    for sy in range(h):
        for sx in range(w):
            if not mask[sy, sx] or seen[sy, sx]:
                continue
            stack = [(sy, sx)]
            seen[sy, sx] = True
            ys, xs = [], []
            while stack:
                y, x = stack.pop()
                ys.append(y)
                xs.append(x)
                for ny, nx in ((y-1, x), (y+1, x), (y, x-1), (y, x+1)):
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
            out.append({"n": len(ys), "y0": min(ys), "y1": max(ys),
                        "x0": min(xs), "x1": max(xs),
                        "cx": sum(xs) / len(xs)})
    return out


def head_envelope(frame: np.ndarray) -> dict | None:
    dark = (frame[..., :3].mean(axis=2) < DARK_MEAN) & (frame[..., 3] > ALPHA_MIN)
    comps = [c for c in components(dark) if c["n"] >= MIN_HEAD_SHARE * dark.sum()]
    if not comps:
        return None
    w = frame.shape[1]
    # The head is the rightmost big dark mass; dark paws under the body sit
    # further left than the muzzle in every side pose.
    head = max(comps, key=lambda c: c["cx"])
    return {"h": head["y1"] - head["y0"] + 1, "w": head["x1"] - head["x0"] + 1,
            "right_half": head["cx"] > w * 0.5}


def measure(pose: str) -> dict:
    im = np.array(Image.open(os.path.join(SPRITES, f"dog_{pose}_side.png")))
    per = [head_envelope(f) for f in frames(im)]
    hs = [p["h"] for p in per if p]
    world = [h / CELL_H * HEIGHTS[pose] for h in hs]
    return {
        "pose": pose,
        "heights": HEIGHTS[pose],
        "head_px": hs,
        "head_world": [round(v, 2) for v in world],
        "right_half": all(p["right_half"] for p in per if p),
    }


def main() -> int:
    rows = [measure(p) for p in HEIGHTS]
    ref = next(r for r in rows if r["pose"] == "run")
    ref_world = sum(ref["head_world"]) / len(ref["head_world"])
    print(f"{'pose':8s} {'heights':>7s} {'head_world':>22s} {'vs run':>7s}")
    worst = 0.0
    for r in rows:
        mean = sum(r["head_world"]) / len(r["head_world"])
        dev = mean / ref_world - 1
        worst = max(worst, abs(dev))
        vals = " ".join(f"{v:.1f}" for v in r["head_world"])
        print(f"{r['pose']:8s} {r['heights']:7.1f} {vals:>22s} {dev:+6.1%}")
    print(f"worst deviation from run: {worst:.1%}")
    if "--json" in sys.argv:
        print(json.dumps(rows, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
