"""Interactive window: calibrate the pitch, click players, get offside lines."""
from __future__ import annotations

import datetime as _dt
import os
from dataclasses import dataclass, field

import cv2
import numpy as np

from var_tool import geometry as g

WINDOW = "VAR tool"
MAX_DISPLAY = (1600, 950)

# BGR colours
ATTACKER = (40, 40, 230)   # red
DEFENDER = (230, 140, 30)  # blue
CALIB = (0, 220, 255)      # yellow
WHITE = (255, 255, 255)

HELP = [
    "Mouse: click to place points, drag a point to move it",
    "m  switch calibration method (2 lines / box corners)",
    "b  box type in corner mode (penalty area / goal area)",
    "a / d  next player line is attacker (red) / defender (blue)",
    "z  undo   r  reset   x  hide calibration   l  loupe",
    "c  new screenshot   v  paste from clipboard   o  open file",
    "s  save PNG   h  toggle this help   q  quit",
]


@dataclass
class Player:
    pt: tuple[float, float]
    role: str  # "attacker" | "defender"


@dataclass
class State:
    mode: str = "vp"  # "vp" (two lines parallel to goal line) or "rect"
    box: str = "penalty"
    calib: list = field(default_factory=list)
    players: list = field(default_factory=list)
    next_role: str = "attacker"
    show_calib: bool = True
    show_help: bool = False
    loupe: bool = True

    # ---- calibration -------------------------------------------------
    def needed(self) -> int:
        return 4

    def calibrated(self) -> bool:
        return len(self.calib) >= 4

    def prompt(self) -> str:
        n = len(self.calib)
        if self.mode == "vp":
            steps = [
                "Line 1: click a point on the goal line (or any line parallel to it)",
                "Line 1: click a second point far along the same line",
                "Line 2: click a point on another line parallel to the goal line (e.g. 18-yard line)",
                "Line 2: click a second point on that line",
            ]
        else:
            w, d = g.RECTANGLES[self.box]
            name = "penalty area" if self.box == "penalty" else "goal area"
            steps = [
                f"Corner 1/4: {name} corner ON the goal line",
                f"Corner 2/4: the other {name} corner on the goal line",
                f"Corner 3/4: {name} front corner in front of corner 2",
                f"Corner 4/4: {name} front corner in front of corner 1",
            ]
        if n < 4:
            return steps[n]
        role = "ATTACKER (red)" if self.next_role == "attacker" else "DEFENDER (blue)"
        return f"Click the ground point under the player's furthest body part: {role}"

    def transform(self):
        """Return a function player_pt -> image line, or None."""
        if not self.calibrated():
            return None
        try:
            if self.mode == "vp":
                vp = g.vanishing_point(self.calib[0:2], self.calib[2:4])
                return lambda p: g.offside_line_vp(vp, p)
            w, d = g.RECTANGLES[self.box]
            H = g.rectangle_homography(self.calib[:4], w, d)
            return lambda p: g.offside_line_h(H, p)
        except (ValueError, np.linalg.LinAlgError, cv2.error):
            return None

    def homography(self):
        if self.mode != "rect" or not self.calibrated():
            return None
        try:
            w, d = g.RECTANGLES[self.box]
            return g.rectangle_homography(self.calib[:4], w, d)
        except (ValueError, cv2.error):
            return None

    # ---- editing -----------------------------------------------------
    def add_point(self, pt):
        if not self.calibrated():
            self.calib.append(pt)
        else:
            self.players.append(Player(pt, self.next_role))
            self.next_role = "defender" if self.next_role == "attacker" else "attacker"

    def undo(self):
        if self.players:
            p = self.players.pop()
            self.next_role = p.role
        elif self.calib:
            self.calib.pop()

    def all_points(self):
        """(kind, index, point) for hit-testing drags."""
        out = [("calib", i, p) for i, p in enumerate(self.calib)]
        out += [("player", i, p.pt) for i, p in enumerate(self.players)]
        return out

    def move_point(self, kind, idx, pt):
        if kind == "calib":
            self.calib[idx] = pt
        else:
            self.players[idx].pt = pt


def render(img: np.ndarray, st: State, for_export: bool = False) -> np.ndarray:
    out = img.copy()
    H_, W_ = out.shape[:2]
    t = max(2, int(round(W_ / 700)))
    font = max(0.5, W_ / 2400)

    if st.show_calib and not for_export:
        for i, p in enumerate(st.calib):
            cv2.circle(out, _i(p), t * 3, CALIB, -1, cv2.LINE_AA)
            cv2.putText(out, str(i + 1), _i((p[0] + t * 4, p[1] - t * 4)),
                        cv2.FONT_HERSHEY_SIMPLEX, font, CALIB, max(1, t // 2), cv2.LINE_AA)
        if st.mode == "vp":
            for a, b in ((0, 1), (2, 3)):
                if len(st.calib) > b:
                    seg = g.clip_line(g.line_through(st.calib[a], st.calib[b]), W_, H_)
                    if seg:
                        cv2.line(out, _i(seg[0]), _i(seg[1]), CALIB, max(1, t // 2), cv2.LINE_AA)
        else:
            pts = st.calib
            for i in range(len(pts) - 1 + (1 if len(pts) == 4 else 0)):
                cv2.line(out, _i(pts[i]), _i(pts[(i + 1) % len(pts)]), CALIB, max(1, t // 2), cv2.LINE_AA)

    line_fn = st.transform()
    if line_fn is not None:
        overlay = out.copy()
        for p in st.players:
            col = ATTACKER if p.role == "attacker" else DEFENDER
            seg = g.clip_line(line_fn(p.pt), W_, H_)
            if seg:
                cv2.line(overlay, _i(seg[0]), _i(seg[1]), col, t * 2, cv2.LINE_AA)
            cv2.circle(overlay, _i(p.pt), t * 3, col, -1, cv2.LINE_AA)
        out = cv2.addWeighted(overlay, 0.85, out, 0.15, 0)

        Hm = st.homography()
        if Hm is not None:
            _draw_measurements(out, st, Hm, t, font)

    if not for_export:
        _banner(out, st.prompt(), font, t)
        if st.show_help:
            _help(out, font, t)
    return out


def _draw_measurements(out, st, Hm, t, font):
    atts = [g.to_pitch(Hm, p.pt)[0] for p in st.players if p.role == "attacker"]
    defs = [g.to_pitch(Hm, p.pt)[0] for p in st.players if p.role == "defender"]
    if atts and defs:
        a, d = min(atts), min(defs)  # closest to the goal line
        gap = d - a
        verdict = "OFFSIDE" if gap > 0 else "ONSIDE"
        txt = f"{verdict}: attacker {abs(gap) * 100:.0f} cm {'beyond' if gap > 0 else 'behind'} defender"
        col = ATTACKER if gap > 0 else (60, 200, 60)
        y = out.shape[0] - int(30 * font * 2)
        cv2.putText(out, txt, (20, y), cv2.FONT_HERSHEY_SIMPLEX, font * 1.4, (0, 0, 0), t * 3, cv2.LINE_AA)
        cv2.putText(out, txt, (20, y), cv2.FONT_HERSHEY_SIMPLEX, font * 1.4, col, t, cv2.LINE_AA)


def _banner(out, text, font, t):
    h = int(40 * font * 1.6)
    cv2.rectangle(out, (0, 0), (out.shape[1], h), (0, 0, 0), -1)
    cv2.putText(out, text + "   (h = help)", (12, int(h * 0.7)), cv2.FONT_HERSHEY_SIMPLEX,
                font, WHITE, max(1, t // 2), cv2.LINE_AA)


def _help(out, font, t):
    lh = int(36 * font * 1.5)
    top = int(40 * font * 1.6) + 10
    cv2.rectangle(out, (10, top), (int(out.shape[1] * 0.6), top + lh * len(HELP) + 20), (0, 0, 0), -1)
    for i, line in enumerate(HELP):
        cv2.putText(out, line, (24, top + lh * (i + 1)), cv2.FONT_HERSHEY_SIMPLEX,
                    font, WHITE, max(1, t // 2), cv2.LINE_AA)


def _i(p):
    return int(round(p[0])), int(round(p[1]))


def _loupe(disp: np.ndarray, full: np.ndarray, img_pt, scale: float):
    """Magnified view of the full-resolution image around the cursor."""
    r = 40
    zoom = 4
    x, y = int(img_pt[0]), int(img_pt[1])
    pad = cv2.copyMakeBorder(full, r, r, r, r, cv2.BORDER_CONSTANT, value=0)
    crop = pad[y:y + 2 * r, x:x + 2 * r]
    if crop.shape[0] != 2 * r or crop.shape[1] != 2 * r:
        return
    big = cv2.resize(crop, (2 * r * zoom, 2 * r * zoom), interpolation=cv2.INTER_NEAREST)
    c = r * zoom
    cv2.line(big, (c, 0), (c, 2 * c), WHITE, 1)
    cv2.line(big, (0, c), (2 * c, c), WHITE, 1)
    cv2.rectangle(big, (0, 0), (2 * c - 1, 2 * c - 1), WHITE, 1)
    s = big.shape[0]
    dx = disp.shape[1] - s - 10
    dy = disp.shape[0] - s - 10
    if dx > 0 and dy > 0:
        disp[dy:dy + s, dx:dx + s] = big


class App:
    def __init__(self, img: np.ndarray, out_dir: str = "."):
        self.img = img
        self.st = State()
        self.out_dir = os.path.expanduser(out_dir)
        self.cursor = None
        self.drag = None
        self._set_scale()

    def _set_scale(self):
        h, w = self.img.shape[:2]
        self.scale = min(1.0, MAX_DISPLAY[0] / w, MAX_DISPLAY[1] / h)

    def _to_img(self, x, y):
        return (x / self.scale, y / self.scale)

    def on_mouse(self, event, x, y, flags, _):
        pt = self._to_img(x, y)
        self.cursor = pt
        if event == cv2.EVENT_LBUTTONDOWN:
            hit = self._hit(pt)
            if hit:
                self.drag = hit
            else:
                self.st.add_point(pt)
        elif event == cv2.EVENT_MOUSEMOVE and self.drag and (flags & cv2.EVENT_FLAG_LBUTTON):
            self.st.move_point(*self.drag, pt)
        elif event == cv2.EVENT_LBUTTONUP:
            self.drag = None

    def _hit(self, pt):
        radius = 12 / self.scale
        for kind, idx, p in self.st.all_points():
            if (p[0] - pt[0]) ** 2 + (p[1] - pt[1]) ** 2 <= radius ** 2:
                return (kind, idx)
        return None

    def save(self) -> str:
        os.makedirs(self.out_dir, exist_ok=True)
        name = _dt.datetime.now().strftime("var-%Y%m%d-%H%M%S.png")
        path = os.path.join(self.out_dir, name)
        cv2.imwrite(path, render(self.img, self.st, for_export=True))
        print(f"Saved {path}")
        return path

    def replace_image(self, img):
        self.img = img
        self.st.calib.clear()
        self.st.players.clear()
        self.st.next_role = "attacker"
        self._set_scale()

    def run(self):
        from var_tool import capture

        cv2.namedWindow(WINDOW, cv2.WINDOW_AUTOSIZE)
        cv2.setMouseCallback(WINDOW, self.on_mouse)
        while True:
            frame = render(self.img, self.st)
            if self.scale != 1.0:
                frame = cv2.resize(frame, None, fx=self.scale, fy=self.scale, interpolation=cv2.INTER_AREA)
            if self.st.loupe and self.cursor is not None:
                _loupe(frame, self.img, self.cursor, self.scale)
            cv2.imshow(WINDOW, frame)
            k = cv2.waitKey(20) & 0xFF
            if k == 255:
                if cv2.getWindowProperty(WINDOW, cv2.WND_PROP_VISIBLE) < 1:
                    break
                continue
            ch = chr(k).lower() if k < 128 else ""
            if k == 27 or ch == "q":
                break
            elif ch == "m":
                self.st.mode = "rect" if self.st.mode == "vp" else "vp"
                self.st.calib.clear()
            elif ch == "b":
                self.st.box = "goal" if self.st.box == "penalty" else "penalty"
            elif ch == "a":
                self.st.next_role = "attacker"
            elif ch == "d":
                self.st.next_role = "defender"
            elif ch == "z":
                self.st.undo()
            elif ch == "r":
                self.st.calib.clear()
                self.st.players.clear()
                self.st.next_role = "attacker"
            elif ch == "x":
                self.st.show_calib = not self.st.show_calib
            elif ch == "h":
                self.st.show_help = not self.st.show_help
            elif ch == "l":
                self.st.loupe = not self.st.loupe
            elif ch == "s":
                self.save()
            elif ch == "c":
                try:
                    self.replace_image(capture.capture_screen(interactive=True))
                except SystemExit as e:
                    print(e)
            elif ch == "v":
                try:
                    self.replace_image(capture.from_clipboard())
                except SystemExit as e:
                    print(e)
            elif ch == "o":
                path = _ask_file()
                if path:
                    self.replace_image(capture.load_image(path))
        cv2.destroyAllWindows()


def _ask_file():
    """Native file picker on macOS via osascript; falls back to stdin."""
    import shutil
    import subprocess
    import sys

    if sys.platform == "darwin" and shutil.which("osascript"):
        r = subprocess.run(
            ["osascript", "-e", 'POSIX path of (choose file of type {"public.image"} with prompt "Open frame")'],
            capture_output=True, text=True,
        )
        return r.stdout.strip() or None
    try:
        return input("Image path: ").strip() or None
    except EOFError:
        return None
