"""Speech to text for the board, on the processor and on this PC only: Whisper base (about 1 s) for English, the more
careful Whisper small for other languages. Started by server.py the first time you
talk or when the window opens, and ends with the window (or after 3 quiet hours). Protocol: a JSON line {"file": ...} in, one JSON line out.
Needs the package faster-whisper and the two models. `python ears.py download` gets the models (about 600 MB, from Hugging Face);
after that nothing here goes to the internet."""
import json
import os
import sys
import threading
import time

T0 = time.time()
GET = "download" in sys.argv
os.environ.update(TOKENIZERS_PARALLELISM="false", **({} if GET else {"HF_HUB_OFFLINE": "1"}))
sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")
HOW = "Speech is not set up. Run: pip install faster-whisper, then python board\\ears.py download"
try:
    from faster_whisper import WhisperModel  # noqa: E402
except ImportError:
    print(json.dumps({"error": HOW}), flush=True)
    sys.exit()
if GET:
    for name in ("base", "small"):
        WhisperModel(name, device="cpu", compute_type="int8")
        print("ready:", name)
    sys.exit()

models = {}


def hear(size, q, **more):
    if size not in models:
        models[size] = WhisperModel(size, device="cpu", compute_type="int8", cpu_threads=6)
    parts, info = models[size].transcribe(q["file"], vad_filter=True, beam_size=1, initial_prompt=q.get("words") or None,
                                          condition_on_previous_text=False, **more)
    return " ".join(x.text.strip() for x in parts if x.no_speech_prob < 0.8).strip(), info


last = [time.time()]


def quit_when_idle():
    while time.time() - last[0] < 10800:
        time.sleep(10)
    os._exit(0)


threading.Thread(target=quit_when_idle, daemon=True).start()
try:
    models["base"] = WhisperModel("base", device="cpu", compute_type="int8", cpu_threads=6)
except Exception:  # the model is not on this PC yet
    print(json.dumps({"error": HOW}), flush=True)
    sys.exit()
print(json.dumps({"ready": True}), flush=True)
print(f"{time.strftime('%H:%M:%S')} ready after {time.time() - T0:.1f} s", file=sys.stderr, flush=True)
for line in sys.stdin:
    last[0] = time.time() + 120
    q, t0 = json.loads(line), time.time()
    try:
        text, info = hear("base", q)
        if text and info.language != "en" and info.language_probability > 0.5:
            text, info = hear("small", q, language=info.language)
        out = {"text": text, "language": info.language}
        print(f"{time.strftime('%H:%M:%S')} {info.duration:.1f} s of sound, {info.language} {info.language_probability:.2f}, {len(text)} letters, "
              f"took {time.time() - t0:.1f} s", file=sys.stderr, flush=True)       # times only, never the words
    except Exception as e:  # a broken recording must not end the process
        out = {"error": f"{type(e).__name__}: {e}"[:300]}
    last[0] = time.time()
    print(json.dumps(out), flush=True)
