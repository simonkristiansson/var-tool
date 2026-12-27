# VAR tool

Draw VAR-style offside lines on a football frame. You show the tool which
pitch lines are which, click the players, and it draws lines parallel to the
goal line in the correct perspective, like the broadcast VAR graphics.

![example](examples/sample-result.png)

## In the browser

`docs/` holds a web version that needs no install: open a screenshot (or drop
or paste one), calibrate, click the players, save the image (JPEG, to keep it small). Everything runs in
the browser; images are never uploaded.

- Online: https://simonkristiansson.github.io/var-tool/ (GitHub Pages, served
  from the `docs/` folder on `main`)
- Locally: `python3 -m http.server -d docs 8000`, then open http://localhost:8000

Same keys and both calibration methods as the desktop tool, plus scroll/pinch to
zoom and right-drag or Space+drag to pan. Geometry tests for the web version:
`node tests/geometry.test.mjs`.

## Install (macOS)

```bash
cd ~/code/var-tool
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -e .
```

The macOS system Python ships an old pip (21.x) that can't install this
project in editable mode, so upgrade pip first. Python 3.9 or newer works.

## Run

```bash
var-tool --capture              # drag a box around the video (Space = pick a window)
var-tool --capture --full --delay 3   # whole main screen after 3 s
var-tool --capture --full --display 2 # whole second monitor
var-tool --clipboard            # after Cmd+Ctrl+Shift+4
var-tool path/to/frame.png      # any screenshot or saved frame
var-tool --capture --window     # click the browser window to capture it
var-tool clip.mov               # step through a screen recording, Enter = use frame
var-tool examples/sample-frame.png    # try it on the bundled sample
```

The first time you capture, macOS asks to give your terminal **Screen
Recording** permission (System Settings > Privacy & Security > Screen & System
Audio Recording). Restart the terminal after allowing it.

## Drawing the line

1. **Calibrate** (4 clicks). Two methods, switch with `m`:
   - **Two lines** (default): click two points on the goal line, then two
     points on another line parallel to it (the 18-yard line or the 6-yard
     line). Any two lines parallel to the goal line work. Pick points far
     apart for accuracy.
   - **Box corners**: click the 4 corners of the penalty area (or the goal
     area, toggle with `b`): the two on the goal line first, then the front
     corner in front of corner 2, then the one in front of corner 1. This mode
     also measures the gap in centimetres and says OFFSIDE / ONSIDE.
2. **Click players.** Click the spot on the grass straight below the
   attacker's furthest body part that can score (foot, knee, shoulder), then
   the same for the second-last defender. Red = attacker, blue = defender.
   Press `a` / `d` to choose which one the next click is.
3. Drag any point to fine-tune. The loupe in the bottom-right corner shows a
   4x zoom under your cursor.
4. `s` saves a clean PNG (to `~/Desktop` by default, change with `--out`).

Keys: `m` method, `b` box type, `a`/`d` attacker/defender, `z` undo, `r` reset,
`x` hide calibration marks, `l` loupe, `c` new screenshot, `v` paste from
clipboard, `o` open file, `h` help, `q` quit.

### Accuracy notes

- The line is drawn on the ground. For a shoulder or head, click the grass
  directly beneath it, not the shoulder itself.
- Broadcast cameras have a little lens distortion. Calibrating with lines close
  to where the players are gives the best result.
- Centimetre readings are only as good as your clicks on a compressed stream
  frame; treat anything within ~10 cm as too close to call.

## Capturing from Viaplay

Streaming sites protect their video with DRM, and when the browser decodes it
through the protected hardware path, any screenshot shows a black rectangle.
The tool warns you when a capture looks blacked out. It does not try to get
around the DRM; it only captures what your screen shows. Things that usually
help, in order:

1. **Chrome** (or Edge/Brave): Settings > System > turn off *Use graphics
   acceleration when available*, click **Relaunch**, reload the video, pause
   on the frame, then `var-tool --capture`.
2. **Firefox**: Settings > General > Performance > untick *Use recommended
   performance settings* and *Use hardware acceleration when available*,
   restart Firefox.
3. **Safari** always plays protected video through FairPlay's protected path,
   so it will stay black. Use Chrome or Firefox for this.

4. **Record a short clip instead of a screenshot.** If a screen-share or
   recording app (Discord, OBS, macOS Cmd+Shift+5 > Record) shows the video,
   record a few seconds around the moment, then `var-tool clip.mov` and step to
   the exact frame with `,` `.` (one frame) and `[` `]` (ten frames), Enter to
   use it.

If Viaplay still shows black, the service is requiring hardware-level
protection for that stream and screen capture won't work on it. You can
still load any other image of the moment (for example a clip someone posted)
with `var-tool path/to/image.png`.

## How it works

- *Two lines*: lines on the pitch that are parallel to the goal line meet at a
  single **vanishing point** in the image. The offside line through a player
  is the line from their ground point to that vanishing point.
- *Box corners*: the four corners of a rectangle with known size
  (penalty area 40.32 x 16.5 m, goal area 18.32 x 5.5 m) give a homography
  between image and pitch. A player's distance from the goal line is read off
  the pitch coordinates and the line `x = that distance` is projected back
  into the image.

See `var_tool/geometry.py`. Tests: `pip install -e '.[dev]' && pytest`.

## Ideas for later

- Auto-detect the pitch lines (Hough transform on white pixels) so calibration
  is one click to confirm.
- Lens-distortion correction.
- Step through a paused video frame by frame.
