#!/usr/bin/env python3
"""Recolour a near-white generated background to the pipeline's magenta key.

Some image providers refuse to paint the #FF00FF screen even when asked, and
return the subject on flat white instead. The sprite pipeline only knows the
magenta key, so this converts such a raw sheet before processing — it is a raw
preparation step, never a post-processing one: tools/process_sprites.py stays
the single producer of assets/sprites/.

The blend is whiteness-weighted, so the anti-aliased subject edge becomes a
tan-to-magenta gradient — exactly what key_magenta's halo band expects and
removes cleanly. A hard threshold here would leave a white fringe on the
sprite once keyed.

Usage:
  tools/venv-img/bin/python tools/recolor_bg.py IN.png OUT.png
"""
from __future__ import annotations

import sys

import numpy as np
from PIL import Image

# Whiteness ramp: fully "background" at min-channel 255, fully "subject" at 200.
# The saturation gate stops the cream/tan coat (bright but coloured) from
# being treated as background.
WHITE_MIN = 200.0
WHITE_RANGE = 55.0
SAT_GATE = 4.0

MAGENTA = np.array([255.0, 0.0, 255.0], dtype=np.float32)


def whiteness(rgb: np.ndarray) -> np.ndarray:
    mx = rgb.max(axis=2)
    mn = rgb.min(axis=2)
    sat = (mx - mn) / np.maximum(mx, 1.0)
    bright = np.clip((mn - WHITE_MIN) / WHITE_RANGE, 0.0, 1.0)
    return bright * np.clip(1.0 - sat * SAT_GATE, 0.0, 1.0)


def recolor(src: str, dst: str) -> None:
    rgb = np.array(Image.open(src).convert("RGB"), dtype=np.float32)
    w = whiteness(rgb)[..., None]
    out = rgb * (1.0 - w) + MAGENTA * w
    Image.fromarray(out.astype(np.uint8)).save(dst)
    print(f"  recoloured {dst} (background coverage {float((w > 0.9).mean()):.1%})")


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    recolor(sys.argv[1], sys.argv[2])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
