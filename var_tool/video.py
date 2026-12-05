"""Pick a single frame from a screen recording (.mov/.mp4).

Record a few seconds with macOS's own recorder (Cmd+Shift+5 > Record Selected
Portion), OBS or similar, then open the file here and step to the exact frame
where the ball is played.
"""
from __future__ import annotations

import cv2
import numpy as np

VIDEO_EXTS = (".mov", ".mp4", ".m4v", ".mkv", ".webm", ".avi")
WINDOW = "Pick frame"


def is_video(path: str) -> bool:
    return path.lower().endswith(VIDEO_EXTS)


def read_frame(cap, idx: int):
    cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
    ok, frame = cap.read()
    return frame if ok else None


def pick_frame(path: str) -> np.ndarray:
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise SystemExit(f"Could not open video: {path}")
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    state = {"i": 0}
    cache = {}

    def get(i):
        if i not in cache:
            f = read_frame(cap, i)
            if f is not None:
                cache.clear()
                cache[i] = f
        return cache.get(i)

    first = get(0)
    if first is None:
        raise SystemExit(f"Could not read frames from: {path}")
    h, w = first.shape[:2]
    scale = min(1.0, 1600 / w, 900 / h)

    cv2.namedWindow(WINDOW, cv2.WINDOW_AUTOSIZE)
    cv2.createTrackbar("frame", WINDOW, 0, max(1, n - 1), lambda v: state.update(i=v))
    print("Pick frame:  , / .  step one frame   [ / ]  step 10   Enter = use this frame   q = quit")
    while True:
        f = get(state["i"])
        if f is not None:
            disp = cv2.resize(f, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale != 1 else f.copy()
            cv2.putText(disp, f"frame {state['i'] + 1}/{n}   , .  step   [ ]  x10   Enter = use", (12, 30),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2, cv2.LINE_AA)
            cv2.imshow(WINDOW, disp)
        k = cv2.waitKey(30) & 0xFF
        step = {ord(","): -1, ord("."): 1, ord("["): -10, ord("]"): 10}.get(k)
        if step:
            state["i"] = int(np.clip(state["i"] + step, 0, n - 1))
            cv2.setTrackbarPos("frame", WINDOW, state["i"])
        elif k in (13, 10, 32):
            cv2.destroyWindow(WINDOW)
            cv2.waitKey(1)
            return get(state["i"])
        elif k in (27, ord("q")):
            raise SystemExit(0)
