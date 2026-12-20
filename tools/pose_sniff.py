#!/usr/bin/env python3
"""Derive the sniffing-dog raw sheet from the canonical standing sheet.

Why a tool instead of a generated sheet: the image generator reliably draws a
sniffing dog with a torso ~30-40% deeper than the running/standing dog's while
keeping the head the same size (six reference-guided attempts, all +27..42% on
the ribcage barrel). The dog is one animal, so this pose is *posed* from the
canonical stand frames instead of redrawn: body, legs, tail, paws and head are
the standing dog's own pixels; only the neck is re-drawn, as a tube from the
withers down to the lowered head. Every bone keeps its drawn size by
construction; only the silhouette changes. It is a raw-sheet producer like
recolor_bg.py: the output goes through tools/process_sprites.py like any other
raw sheet.

Geometry is in 192px-cell coordinates of the processed stand frame (profile
facing right). Per frame:
  body  = frame minus (neck above the back line) minus (head); the withers
          notch the neck left is patched with a copy of the back just behind
          it, so the back line runs on to the chest front
  neck  = a tapered tube along a quadratic curve from inside the shoulder to
          the head joint, shaded across with the coat colours sampled from the
          standing dog's own neck (nape light, throat dark)
  head  = the skull disc around the neck joint plus ears and muzzle, turned
          about that joint so the muzzle points at the ground, then carried to
          the end of the neck tube (the disc hides the tube's end)
The new silhouette is re-outlined so the cut edges read as one drawing.

Usage:
    /tmp/venv-img/bin/python tools/pose_sniff.py
"""
from __future__ import annotations

import os

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAND = os.path.join(ROOT, "assets", "sprites", "dog_stand_side.png")
OUT = os.path.join(ROOT, "assets", "raw", "dog_sniff_side_sheet.png")

SCALE = 2            # work (and write) at 2x the processed cell for smoother warps
CELL_H = 192
FRAMES = 4
PAD_RIGHT = 44.0     # the lowered head sits ahead of the standing dog's nose
# Skeleton landmarks of stand frame 0, in cell px (see the grid overlay in
# screenshots/skeleton/stand-grid-*.png).
JOINT = (160.0, 46.0)      # neck/skull junction (centre of the head disc)
HEAD_R = 34.0              # head disc radius: it must cover the neck tube's end
NECK_CUT_Y = 74.0          # everything above this, right of NECK_CUT_X, is neck
NECK_CUT_X = 126.0
EAR_CUT = (144.0, 44.0)     # ears: x >= 144 above y <= 44
MUZZLE_CUT = (160.0, 70.0)  # muzzle: x >= 160 above y <= 70
HEAD_TURN = 72.0     # degrees clockwise from level: the muzzle points at the ground
NECK_BASE = (150.0, 83.0)  # inside the shoulder; its top edge rises ~3px above the back line
                       # (the withers hunch a little when the head goes down)
NECK_END = (196.0, 128.0)  # = the carried head joint; the nose lands just above the ground
NECK_CTRL = (190.0, 86.0)  # bezier control: forward first, then down
NECK_W_BASE, NECK_W_END = 28.0, 23.0
NAPE_PX, THROAT_PX = (152.0, 52.0), (158.0, 68.0)  # where the neck colours are sampled
BACK_PATCH = (96.0, 126.0, 168.0)  # copy the back strip [96,126) behind the withers over [126,160)
OUTLINE_RGB = (38, 26, 18)
OUTLINE_PX = 2
MAGENTA = (255, 0, 255)


def rot(deg: float) -> np.ndarray:
    t = np.radians(deg)
    return np.array([[np.cos(t), -np.sin(t)], [np.sin(t), np.cos(t)]])


def head_mask(w: int, h: int) -> np.ndarray:
    """Head membership (bool) for a stand frame at 1x cell scale."""
    ys, xs = np.mgrid[0:h, 0:w]
    near = (xs - JOINT[0]) ** 2 + (ys - JOINT[1]) ** 2
    return (near <= HEAD_R ** 2) | ((xs >= EAR_CUT[0]) & (ys <= EAR_CUT[1])) \
        | ((xs >= MUZZLE_CUT[0]) & (ys <= MUZZLE_CUT[1]))


def neck_mask(w: int, h: int) -> np.ndarray:
    ys, xs = np.mgrid[0:h, 0:w]
    return (xs >= NECK_CUT_X) & (ys <= NECK_CUT_Y)


def affine_image(img: Image.Image, forward: np.ndarray, pivot: np.ndarray, shift: np.ndarray) -> Image.Image:
    """Apply p' = forward @ (p - pivot) + pivot + shift to an RGBA image."""
    inv = np.linalg.inv(forward)
    # PIL AFFINE maps output (x, y) -> input (a x + b y + c, d x + e y + f)
    c = pivot - inv @ (pivot + shift)
    coeffs = (inv[0, 0], inv[0, 1], c[0], inv[1, 0], inv[1, 1], c[1])
    return img.transform(img.size, Image.AFFINE, coeffs, resample=Image.BICUBIC)


def reoutline(rgba: np.ndarray) -> np.ndarray:
    """Paint a dark rim along the silhouette so cut edges read as one drawing."""
    a = rgba[..., 3] > 96
    m = a.copy()
    for _ in range(OUTLINE_PX):
        p = np.pad(m, 1)
        m = p[1:-1, 1:-1] & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]
    rim = a & ~m
    out = rgba.copy()
    out[rim, :3] = OUTLINE_RGB
    out[rim, 3] = 255
    return out


def patch_withers(body: np.ndarray, cut: np.ndarray) -> np.ndarray:
    """Continue the back line over the notch the neck left at the withers."""
    s = SCALE
    src0, src1, dst1 = (int(v * s) for v in BACK_PATCH)
    width = src1 - src0
    out = body.copy()
    for dx in range(0, dst1 - src1, 4):
        x0, x1 = src1 + dx, min(src1 + dx + width, dst1)
        src = body[:, src0:src0 + (x1 - x0)]
        dst = out[:, x0:x1]
        fill = cut[:, x0:x1] & (src[..., 3] > 0)
        dst[fill] = src[fill]
    return out


def bezier(t: np.ndarray) -> np.ndarray:
    b, c, e = (np.array(p) for p in (NECK_BASE, NECK_CTRL, NECK_END))
    return (1 - t)[:, None] ** 2 * b + 2 * (1 - t)[:, None] * t[:, None] * c + t[:, None] ** 2 * e


def neck_tube(size: tuple[int, int], nape: np.ndarray, throat: np.ndarray) -> Image.Image:
    """A tapered tube along the neck curve, shaded across from nape to throat.

    Each pixel is projected onto the curve (segment by segment, so the result
    is smooth rather than fanned around the samples) and coloured by its
    signed offset across the tube; the alpha ramps over the last pixel so the
    edge stays anti-aliased for the magenta key.
    """
    w, h = size
    s = SCALE
    ts = np.linspace(0.0, 1.0, 48)
    pts = bezier(ts) * s
    tang = np.gradient(pts, axis=0)
    tang /= np.linalg.norm(tang, axis=1)[:, None]
    normal = np.stack([-tang[:, 1], tang[:, 0]], axis=1)
    width = (NECK_W_BASE + (NECK_W_END - NECK_W_BASE) * ts) * s / 2.0
    ys, xs = np.mgrid[0:h, 0:w]
    px = np.stack([xs.ravel(), ys.ravel()], axis=1).astype(float)
    best_d2 = np.full(len(px), np.inf)
    best_t = np.zeros(len(px))
    best_off = np.zeros(len(px))
    for i in range(len(ts) - 1):
        a, b = pts[i], pts[i + 1]
        ab = b - a
        u = np.clip(((px - a) @ ab) / (ab @ ab), 0.0, 1.0)
        proj = a + u[:, None] * ab
        d = px - proj
        d2 = (d ** 2).sum(axis=1)
        better = d2 < best_d2
        n = normal[i] + u[:, None] * (normal[i + 1] - normal[i])
        n /= np.linalg.norm(n, axis=1)[:, None]
        best_d2 = np.where(better, d2, best_d2)
        best_t = np.where(better, (i + u) / (len(ts) - 1), best_t)
        best_off = np.where(better, (d * n).sum(axis=1), best_off)
    width_at = NECK_W_BASE + (NECK_W_END - NECK_W_BASE) * best_t
    offset = best_off / (width_at * s / 2.0)
    along = best_t
    across = np.clip((offset + 1.0) / 2.0, 0.0, 1.0)
    rgb = throat[None, :] * (1 - across[:, None]) + nape[None, :] * across[:, None]
    # a soft highlight along the upper third, like the painted neck
    hi = np.exp(-((across - 0.68) / 0.18) ** 2) * 18.0
    rgb = np.clip(rgb + hi[:, None], 0, 255)
    # tube ends: fade in inside the shoulder, out under the head disc
    ends = np.clip(along / 0.10, 0.0, 1.0) * np.clip((1.0 - along) / 0.08, 0.0, 1.0)
    alpha = np.clip((1.0 - np.abs(offset)) * s + 0.5, 0.0, 1.0) * 255.0 * ends
    out = np.zeros((h, w, 4), np.uint8)
    out[..., :3] = rgb.reshape(h, w, 3).astype(np.uint8)
    out[..., 3] = alpha.reshape(h, w).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def pose_frame(frame: Image.Image) -> Image.Image:
    """Pose one stand frame into the sniffing silhouette (RGBA, padded width)."""
    w, h = frame.size
    W = w + int(PAD_RIGHT * SCALE)
    canvas = Image.new("RGBA", (W, h))
    canvas.paste(frame, (0, 0))
    arr = np.array(canvas)
    s = SCALE
    up = lambda m: np.repeat(np.repeat(m, s, axis=0), s, axis=1)
    head_m = np.pad(up(head_mask(w // s, h // s)), ((0, 0), (0, W - w)))
    cut_m = np.pad(up(neck_mask(w // s, h // s)), ((0, 0), (0, W - w)))
    head_only = arr.copy()
    head_only[~head_m] = 0
    body = arr.copy()
    body[cut_m | head_m] = 0
    body = patch_withers(body, cut_m | head_m)

    def sample(p):
        return np.array(frame)[int(p[1] * s), int(p[0] * s), :3].astype(float)

    tube = neck_tube((W, h), sample(NAPE_PX), sample(THROAT_PX))
    J = np.array(JOINT) * s
    shift = np.array(NECK_END) * s - J
    head_img = affine_image(Image.fromarray(head_only, "RGBA"), rot(HEAD_TURN), J, shift)
    out = Image.fromarray(body, "RGBA")
    out = Image.alpha_composite(out, tube)
    out = Image.alpha_composite(out, head_img)
    return Image.fromarray(reoutline(np.array(out)), "RGBA")


def main() -> int:
    strip = Image.open(STAND).convert("RGBA")
    fw = strip.width // FRAMES
    frames = [strip.crop((i * fw, 0, (i + 1) * fw, strip.height)) for i in range(FRAMES)]
    posed = [pose_frame(f.resize((fw * SCALE, CELL_H * SCALE), Image.LANCZOS)) for f in frames]
    # shared baseline: the stand frames already share one; keep each frame's
    # own cell so the pipeline slices four clean clusters.
    cw = max(p.width for p in posed) + 24
    sheet = Image.new("RGB", (cw * FRAMES, CELL_H * SCALE), MAGENTA)
    for i, p in enumerate(posed):
        bg = Image.new("RGBA", p.size, MAGENTA + (255,))
        bg.alpha_composite(p)
        sheet.paste(bg.convert("RGB"), (i * cw + 12, 0))
    sheet.save(OUT)
    print(f"  wrote {os.path.relpath(OUT, ROOT)} {sheet.size} ({FRAMES} posed frames)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
