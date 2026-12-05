import numpy as np
import pytest

from var_tool import geometry as g
from var_tool.app import State, render

# A made-up broadcast camera: pitch metres (x from goal line, y along it) -> image px
P2I = np.array([[30.0, 25.0, 400.0], [-6.0, 2.0, 600.0], [-0.012, 0.004, 1.0]])


def img(x, y):
    p = P2I @ np.array([x, y, 1.0])
    return (p[0] / p[2], p[1] / p[2])


def on_line(line, pt, tol=1e-6):
    a, b, c = line
    return abs(a * pt[0] + b * pt[1] + c) / np.hypot(a, b) < tol


@pytest.mark.parametrize("px,py", [(3.0, 2.0), (11.2, -8.0), (25.0, 15.0)])
def test_vanishing_point_line(px, py):
    goal = (img(0, -20), img(0, 25))
    box = (img(16.5, -20), img(16.5, 20))
    vp = g.vanishing_point(goal, box)
    line = g.offside_line_vp(vp, img(px, py))
    for y in (-30, 0, 30):
        assert on_line(line, img(px, y), tol=1e-3)


def test_rectangle_homography_line_and_distance():
    w, d = g.RECTANGLES["penalty"]
    corners = [img(0, 0), img(0, w), img(d, w), img(d, 0)]
    H = g.rectangle_homography(corners, w, d)
    assert np.allclose(g.to_pitch(H, img(7.3, 12.0)), [7.3, 12.0], atol=1e-6)
    line = g.offside_line_h(H, img(7.3, 12.0))
    for y in (-10, 5, 40):
        assert on_line(line, img(7.3, y), tol=1e-3)


def test_parallel_image_lines_vp_at_infinity():
    vp = g.vanishing_point(((0, 0), (100, 0)), ((0, 50), (100, 50)))
    line = g.offside_line_vp(vp, (30, 20))
    assert on_line(line, (500, 20))


def test_clip_line():
    seg = g.clip_line(np.array([0.0, 1.0, -50.0]), 200, 100)  # y = 50
    assert seg is not None
    xs = sorted(p[0] for p in seg)
    assert xs == [0.0, 199.0]
    assert g.clip_line(np.array([0.0, 1.0, -500.0]), 200, 100) is None


def test_state_flow_and_render():
    st = State(mode="rect")
    w, d = g.RECTANGLES["penalty"]
    for c in [img(0, 0), img(0, w), img(d, w), img(d, 0)]:
        st.add_point(c)
    assert st.calibrated()
    st.add_point(img(8.0, 10))  # attacker
    st.add_point(img(8.5, 30))  # defender
    assert [p.role for p in st.players] == ["attacker", "defender"]
    frame = np.full((1080, 1920, 3), 80, np.uint8)
    out = render(frame, st)
    assert out.shape == frame.shape and not np.array_equal(out, frame)
    st.undo()
    assert len(st.players) == 1 and st.next_role == "defender"


def test_video_read_frame(tmp_path):
    import cv2
    from var_tool import video

    path = str(tmp_path / "clip.avi")
    vw = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"MJPG"), 25, (64, 48))
    for i in range(5):
        vw.write(np.full((48, 64, 3), i * 50, np.uint8))
    vw.release()
    assert video.is_video(path) and video.is_video("A.MOV") and not video.is_video("a.png")
    cap = cv2.VideoCapture(path)
    f = video.read_frame(cap, 3)
    assert f is not None and abs(int(f.mean()) - 150) < 10
