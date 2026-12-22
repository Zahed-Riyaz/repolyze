"""Sound effects for the demo video, made from scratch and placed by frames/events.json.

    python3 sfx.py   # silent.mp4 + sounds -> repolyze-demo.mp4
"""
import json, os, subprocess, wave
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
FFMPEG = os.environ.get("FFMPEG", "/opt/homebrew/bin/ffmpeg")
SR = 48000
rng = np.random.default_rng(7)  # the same sounds every time


def t(sec): return np.arange(int(SR * sec)) / SR


def band(x, lo, hi):
    f = np.fft.rfft(x); hz = np.fft.rfftfreq(len(x), 1 / SR)
    f *= 1 / (1 + (lo / np.maximum(hz, 1)) ** 4) / (1 + (hz / hi) ** 4)
    y = np.fft.irfft(f, len(x))
    return y / (np.abs(y).max() + 1e-9)


def tone(hz, sec, decay, attack=0.004):
    x = t(sec)
    return np.sin(2 * np.pi * hz * x) * np.minimum(1, x / attack) * np.exp(-x / decay)


def noise(sec, lo, hi): return band(rng.standard_normal(int(SR * sec)), lo, hi)


def click():
    x = np.zeros(int(SR * .12))
    for at, g in ((0, 1), (.055, .55)):  # press, release
        n = noise(.02, 1200, 6000) * np.exp(-t(.02) / .003) + .5 * tone(210, .02, .006)
        i = int(at * SR); x[i:i + len(n)] += g * n
    return x


def key(low=False):
    p = rng.uniform(.85, 1.15)
    return noise(.05, 700 * p, (2600 if low else 4200) * p) * np.exp(-t(.05) / .007) + .35 * tone((120 if low else 170) * p, .05, .01)


def move():  # a soft rush of air as the camera moves
    x = t(.95)
    return noise(.95, 180, 1100) * np.sin(np.pi * x / .95) ** 2.2


def chord(notes, sec, decay, gap=.0):
    out = np.zeros(int(SR * (sec + gap * len(notes))))
    for k, hz in enumerate(notes):
        n = tone(hz, sec, decay, .012) + .25 * tone(hz * 2, sec, decay * .5, .008)
        i = int(k * gap * SR); out[i:i + len(n)] += n
    out[-2400:] *= np.linspace(1, 0, 2400)
    return out / len(notes)


# name -> (maker, level)
SOUNDS = {
    "click": (click, .34), "key": (key, .13), "space": (lambda: key(True), .14), "move": (move, .10),
    "caption": (lambda: chord([659.3, 987.8], .28, .06, .035), .15),
    "alert": (lambda: chord([440, 349.2], .6, .16, .13), .26),
    "done": (lambda: chord([587.3, 880], .8, .2, .09), .24),
    "card": (lambda: chord([261.6, 392, 523.3, 784], 2.2, .65, .07), .42),
}

log = json.load(open(f"{HERE}/frames/events.json"))
silent, out = f"{HERE}/silent.mp4", f"{HERE}/repolyze-demo.mp4"
length = float(subprocess.check_output([os.path.join(os.path.dirname(FFMPEG), "ffprobe"), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", silent]))
mix = np.zeros(int(SR * length))
last, used = {}, {}
for e in log["events"]:
    at, name = max(0, e["t"] - log["start"]), e["name"]
    if name in ("move", "caption") and at - last.get(name, -9) < .7: continue  # one per change of scene
    last[name] = at
    make, level = SOUNDS[name]
    x = make(); x = x / np.abs(x).max() * level
    i = int(at * SR); x = x[:max(0, len(mix) - i)]
    mix[i:i + len(x)] += x; used[name] = used.get(name, 0) + 1
mix *= min(1, .7 / np.abs(mix).max())
with wave.open(f"{HERE}/frames/sfx.wav", "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.repeat(mix[:, None], 2, 1) * 32767).astype("<i2").tobytes())
subprocess.check_call([FFMPEG, "-v", "error", "-y", "-i", silent, "-i", f"{HERE}/frames/sfx.wav", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out])
print("sounds", used)
