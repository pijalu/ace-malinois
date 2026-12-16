#!/usr/bin/env python3
"""Normalize the supplied recordings into small, web-ready MP3 assets.

The original recordings stay untouched. Two-pass loudnorm avoids the pumping of
one-pass dynamic normalization; -24 LUFS and a -2 dBTP ceiling leave headroom
for simultaneous forest, flock, footsteps and one-shots. Runtime gains in
src/ui/audio.js provide the final balance.

Run: python3 tools/process_sounds.py (requires ffmpeg on PATH).
"""
from __future__ import annotations

import json
import os
import re
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOUNDS = os.path.join(ROOT, "assets", "sounds")
SOURCES = {
    "nature_sound_spa_-_charming_birds_in_a_forest.mp3": "forest.mp3",
    "flock-of-sheep.aiff": "flock.mp3",
    "running-on-grass.wav": "steps.mp3",
    "dog-bark.wav": "bark.mp3",
    "shetland-sheep-baa.mp3": "baa.mp3",
}
TARGET = {"I": "-24", "TP": "-2", "LRA": "7"}


def run(args: list[str]) -> str:
    result = subprocess.run(args, capture_output=True, text=True, check=True)
    return result.stderr


def measurements(source: str) -> dict[str, str]:
    report = run([
        "ffmpeg", "-hide_banner", "-nostats", "-i", source,
        "-map", "0:a:0", "-af", f"loudnorm=I={TARGET['I']}:TP={TARGET['TP']}:LRA={TARGET['LRA']}:print_format=json",
        "-f", "null", "-",
    ])
    matches = re.findall(r"\{\s*\"input_i\".*?\}", report, re.DOTALL)
    if not matches:
        raise RuntimeError(f"ffmpeg produced no loudness measurements for {source}")
    return json.loads(matches[-1])


def normalize(source: str, output: str) -> None:
    m = measurements(source)
    if float(m["input_i"]) == float("-inf"):
        # EBU integrated loudness needs a longer window than our 0.25s bark.
        # Peak-normalize that one-shot to the same true-peak ceiling instead.
        gain = float(TARGET["TP"]) - float(m["input_tp"])
        filt = f"volume={gain:.2f}dB"
        detail = f"peak {m['input_tp']} dBTP -> {TARGET['TP']} dBTP"
    else:
        filt = (
            f"loudnorm=I={TARGET['I']}:TP={TARGET['TP']}:LRA={TARGET['LRA']}"
            f":measured_I={m['input_i']}:measured_TP={m['input_tp']}"
            f":measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}"
            f":offset={m['target_offset']}:linear=true"
        )
        detail = f"{m['input_i']} LUFS -> {TARGET['I']} LUFS"
    run([
        "ffmpeg", "-hide_banner", "-nostats", "-y", "-i", source,
        "-map", "0:a:0", "-vn", "-sn", "-dn", "-af", filt,
        "-ar", "48000", "-ac", "2", "-codec:a", "libmp3lame", "-b:a", "128k", output,
    ])
    print(f"  {os.path.basename(source)}: {detail}, {os.path.basename(output)}")


def main() -> int:
    for source_name, output_name in SOURCES.items():
        normalize(os.path.join(SOUNDS, source_name), os.path.join(SOUNDS, output_name))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
