"""Records docs/demo.gif, or docs/evolve.gif with `record.py evolve [course]`.

Needs playwright, Chrome and ffmpeg, after `node scripts/build.js --record`."""
import pathlib, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
evolve = sys.argv[1:2] == ["evolve"]
seed = sys.argv[1] if len(sys.argv) > 1 and not evolve else "8"
course = sys.argv[2] if len(sys.argv) > 2 else "terraces"
url = (root / "docs/record-evolve.html").as_uri() if evolve else f"{(root / 'docs/record.html').as_uri()}?seed={seed}"
out = root / ("docs/evolve.gif" if evolve else "docs/demo.gif")
sim, limit = (0.15, 130) if evolve else (0.35, 420)
frames = pathlib.Path(tempfile.mkdtemp())
flags = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"]
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", args=flags)
    page = browser.new_page(viewport={"width": 560, "height": 360})
    page.goto(url)
    page.wait_for_function("() => !!window.shoot")
    page.add_style_tag(content="#panel,#courses{display:none!important}h1{font-size:26px!important}")
    if evolve:
        page.evaluate("c => { open_(c); orbit.dist = 9; orbit.pitch = 0.5; }", course)
    n = tail = 0
    while tail < 18 and n < limit:
        done = page.evaluate("s => shoot(s, 0.1)", sim)
        page.evaluate("orbit.yaw += 0.004")
        page.screenshot(path=str(frames / f"{n:04d}.png"))
        n, tail = n + 1, tail + bool(done[0])
    browser.close()
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "10", "-i", str(frames / "%04d.png"), "-vf",
                "split[a][b];[a]palettegen=max_colors=32:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
                str(out)], check=True)
print(n, "frames", frames)
