"""Records docs/demo.gif. Needs playwright, Chrome and ffmpeg, after `node scripts/build.js --record`."""
import pathlib, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
seed = sys.argv[1] if len(sys.argv) > 1 else "8"
frames = pathlib.Path(tempfile.mkdtemp())
flags = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"]
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", args=flags)
    page = browser.new_page(viewport={"width": 560, "height": 360})
    page.goto(f"{(root / 'docs/record.html').as_uri()}?seed={seed}")
    page.wait_for_function("() => !!window.shoot")
    page.add_style_tag(content="#panel{display:none!important}h1{font-size:26px!important}")
    n = tail = 0
    while tail < 18 and n < 420:
        done, _ = page.evaluate("shoot(0.35, 0.1)")
        page.evaluate("orbit.yaw += 0.004")
        page.screenshot(path=str(frames / f"{n:04d}.png"))
        n, tail = n + 1, tail + bool(done)
    browser.close()
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "10", "-i", str(frames / "%04d.png"), "-vf",
                "split[a][b];[a]palettegen=max_colors=32:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
                str(root / "docs/demo.gif")], check=True)
print(n, "frames", frames)
