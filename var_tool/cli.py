"""Command line entry point.

    var-tool image.png          open a screenshot / frame
    var-tool clip.mov           step through a screen recording, pick a frame
    var-tool --clipboard        use the image on the clipboard
    var-tool --capture          drag to select a region of the screen (macOS)
    var-tool --capture --delay 3 --full   full screen after 3 s
    var-tool --capture --full --display 2 second monitor
"""
from __future__ import annotations

import argparse

from var_tool import __version__, capture


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="var-tool", description="Draw VAR offside lines on a football frame.")
    ap.add_argument("image", nargs="?", help="image or screen recording (.mov/.mp4) to open")
    src = ap.add_mutually_exclusive_group()
    src.add_argument("--clipboard", action="store_true", help="use the image on the clipboard")
    src.add_argument("--capture", action="store_true", help="take a screenshot now")
    ap.add_argument("--window", action="store_true", help="with --capture: click a window to capture it")
    ap.add_argument("--full", action="store_true", help="with --capture: whole screen instead of a region")
    ap.add_argument("--display", type=int, default=1,
                    help="with --capture --full: monitor number (1 = main, 2 = second, 0 = all)")
    ap.add_argument("--delay", type=float, default=0, help="with --capture: wait N seconds first")
    ap.add_argument("--out", default="~/Desktop", help="folder for saved images (default ~/Desktop)")
    ap.add_argument("--version", action="version", version=__version__)
    args = ap.parse_args(argv)

    if args.image:
        from var_tool import video

        if video.is_video(args.image):
            img = video.pick_frame(args.image)
        else:
            img = capture.load_image(args.image)
    elif args.clipboard:
        img = capture.from_clipboard()
    else:
        img = capture.capture_screen(interactive=not args.full, delay=args.delay, display=args.display,
                                     window=args.window)

    from var_tool.app import App

    App(img, out_dir=args.out).run()
    return 0
