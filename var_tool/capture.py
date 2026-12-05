"""Getting a frame into the tool.

This only captures what is already on your own screen using the operating
system's normal screenshot tools. It does not touch DRM, decrypt streams or
read video data from the browser.

Protected video (Viaplay, Netflix, ...) often shows up as a black rectangle in
screenshots because the browser plays it through a protected hardware path.
On a Mac the usual fix is a browser setting, see README ("Capturing from
Viaplay").
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import time

import numpy as np


def load_image(path: str) -> np.ndarray:
    import cv2

    img = cv2.imread(os.path.expanduser(path), cv2.IMREAD_COLOR)
    if img is None:
        raise SystemExit(f"Could not read image: {path}")
    return img


def from_clipboard() -> np.ndarray:
    """Image currently on the clipboard (Cmd+Ctrl+Shift+4 on macOS)."""
    from PIL import Image, ImageGrab

    data = ImageGrab.grabclipboard()
    if isinstance(data, list) and data:  # file paths copied in Finder
        return load_image(data[0])
    if not isinstance(data, Image.Image):
        raise SystemExit("No image on the clipboard. Take one with Cmd+Ctrl+Shift+4 first.")
    return _pil_to_bgr(data)


def capture_screen(interactive: bool = True, delay: float = 0.0, display: int = 0, window: bool = False) -> np.ndarray:
    """Take a screenshot.

    macOS: uses the built-in `screencapture`. With interactive=True you drag a
    region (press Space to pick a whole window). Without it the main display is
    captured after `delay` seconds, handy for switching back to the browser.
    `display` (1 = main, 2 = second monitor, ...) picks the monitor for a
    full-screen capture; 0 grabs every monitor. Interactive region selection
    works on any monitor.
    Other platforms: full-screen grab through Pillow.
    """
    if delay:
        print(f"Capturing in {delay:.0f}s, switch to the video now...")
        time.sleep(delay)

    if sys.platform == "darwin" and shutil.which("screencapture"):
        fd, path = tempfile.mkstemp(suffix=".png", prefix="var-")
        os.close(fd)
        args = ["screencapture", "-x"]
        if window:
            args += ["-i", "-W", "-o"]  # click a window to capture just it
        elif interactive:
            args.append("-i")
        elif display:
            args.append(f"-D{display}")
        args.append(path)
        subprocess.run(args, check=False)
        if not os.path.exists(path) or os.path.getsize(path) == 0:
            raise SystemExit(
                "No screenshot taken. If this keeps happening, give your terminal "
                "Screen Recording permission: System Settings > Privacy & Security > "
                "Screen & System Audio Recording."
            )
        img = load_image(path)
        os.remove(path)
    else:
        from PIL import ImageGrab

        img = _pil_to_bgr(ImageGrab.grab(all_screens=True))

    warn_if_blacked_out(img)
    return img


def looks_blacked_out(img: np.ndarray) -> bool:
    """True if a big part of the frame is pure black (typical DRM blackout)."""
    gray = img.mean(axis=2) if img.ndim == 3 else img
    black = gray < 4
    return black.mean() > 0.35


def warn_if_blacked_out(img: np.ndarray) -> None:
    if looks_blacked_out(img):
        print(
            "\nWarning: a large part of this capture is black. The browser is probably\n"
            "playing the video through its protected hardware path, which screenshots\n"
            "can't see. See README > 'Capturing from Viaplay' (turn off graphics\n"
            "acceleration in Chrome, restart it, reload the video, try again).\n",
            file=sys.stderr,
        )


def _pil_to_bgr(im) -> np.ndarray:
    arr = np.array(im.convert("RGB"))
    return arr[:, :, ::-1].copy()
