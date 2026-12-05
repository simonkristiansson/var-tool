"""Projective geometry helpers for drawing offside lines.

All lines and points are homogeneous 3-vectors. Image coordinates are pixels
(x right, y down).

Two calibration methods:

* Vanishing point: the user marks two pitch lines that are parallel to the
  goal line (e.g. the goal line and the 18-yard line). In the image they meet
  at a vanishing point. Every line on the pitch parallel to the goal line
  passes through that point, so the offside line through a player is simply
  the line from the player's ground point to the vanishing point.

* Rectangle homography: the user marks the 4 corners of a known rectangle on
  the pitch (penalty area by default). This gives a full image<->pitch mapping,
  so the tool can also measure the gap between two players in metres.
"""
from __future__ import annotations

import numpy as np

# Pitch rectangles (width along goal line, depth into the pitch), metres.
RECTANGLES = {
    "penalty": (40.32, 16.5),
    "goal": (18.32, 5.5),
}


def h(p) -> np.ndarray:
    """Point (x, y) -> homogeneous (x, y, 1)."""
    return np.array([float(p[0]), float(p[1]), 1.0])


def line_through(p, q) -> np.ndarray:
    return np.cross(h(p), h(q))


def intersect(l1, l2) -> np.ndarray:
    """Intersection of two lines (may be at infinity: w ~ 0)."""
    return np.cross(l1, l2)


def vanishing_point(line_a, line_b) -> np.ndarray:
    """line_a/line_b are ((x1,y1),(x2,y2)) pairs of image points."""
    vp = intersect(line_through(*line_a), line_through(*line_b))
    n = np.linalg.norm(vp)
    if n == 0:
        raise ValueError("Calibration lines are identical")
    return vp / n


def offside_line_vp(vp: np.ndarray, player_pt) -> np.ndarray:
    """Line through the player's ground point and the vanishing point."""
    return np.cross(h(player_pt), vp)


def rectangle_homography(img_pts, width: float, depth: float) -> np.ndarray:
    """Homography image -> pitch from 4 clicked rectangle corners.

    Click order: two corners on the goal line (A, B), then the two corners on
    the far edge of the box, first the one in front of B, then the one in front
    of A. Pitch coords: x = distance from goal line, y = along goal line.
    """
    import cv2

    src = np.asarray(img_pts, dtype=np.float64)
    dst = np.array([[0, 0], [0, width], [depth, width], [depth, 0]], dtype=np.float64)
    H, _ = cv2.findHomography(src, dst)
    if H is None:
        raise ValueError("Could not compute homography from these points")
    return H


def to_pitch(H: np.ndarray, img_pt) -> np.ndarray:
    p = H @ h(img_pt)
    return p[:2] / p[2]


def offside_line_h(H: np.ndarray, player_pt) -> np.ndarray:
    """Image line of {x = player's distance from goal line} on the pitch."""
    x = to_pitch(H, player_pt)[0]
    pitch_line = np.array([1.0, 0.0, -x])
    # points map p' = H p  =>  lines map l = H^T l'
    return H.T @ pitch_line


def clip_line(line, w: int, h_: int):
    """Clip an infinite homogeneous line to the image rectangle.

    Returns ((x1, y1), (x2, y2)) or None if it misses the image.
    """
    a, b, c = line
    pts = []
    eps = 1e-12
    if abs(b) > eps:
        for x in (0.0, w - 1.0):
            y = -(a * x + c) / b
            if -1e-6 <= y <= h_ - 1 + 1e-6:
                pts.append((x, y))
    if abs(a) > eps:
        for y in (0.0, h_ - 1.0):
            x = -(b * y + c) / a
            if -1e-6 <= x <= w - 1 + 1e-6:
                pts.append((x, y))
    # dedupe (corners)
    uniq = []
    for p in pts:
        if all(abs(p[0] - q[0]) > 0.5 or abs(p[1] - q[1]) > 0.5 for q in uniq):
            uniq.append(p)
    if len(uniq) < 2:
        return None
    # pick the farthest pair
    best, bd = None, -1.0
    for i in range(len(uniq)):
        for j in range(i + 1, len(uniq)):
            d = (uniq[i][0] - uniq[j][0]) ** 2 + (uniq[i][1] - uniq[j][1]) ** 2
            if d > bd:
                best, bd = (uniq[i], uniq[j]), d
    return best
