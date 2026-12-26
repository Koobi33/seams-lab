"""BackgroundNoiseMetric on a clean clip whose pauses are digital silence.

pip install deepeval numpy && python repro.py [clip.wav]
"""
import io, sys, wave
from importlib.metadata import version

import numpy as np
from deepeval.metrics import BackgroundNoiseMetric
from deepeval.test_case import Audio, ConversationalTestCase, Turn

RATE = 16000


def speech(seconds=4.0):
    """Voiced sound in 0.35 s words with 0.15 s pauses of exact zeros."""
    t = np.arange(int(seconds * RATE)) / RATE
    phase = 2 * np.pi * np.cumsum(150 + 20 * np.sin(2 * np.pi * 0.7 * t)) / RATE
    voice = sum(np.sin(k * phase) / k for k in range(1, 12))
    word = (t % 0.5) / 0.35
    return 7000 * voice * np.where(word < 1, np.sin(np.pi * np.clip(word, 0, 1)) ** 0.5, 0)


def load(path):
    with wave.open(path) as f:
        return np.frombuffer(f.readframes(f.getnframes()), "<i2").astype(float), f.getframerate()


def check(label, samples, rate):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as f:
        f.setnchannels(1), f.setsampwidth(2), f.setframerate(rate)
        f.writeframes(np.clip(np.round(samples), -32768, 32767).astype("<i2").tobytes())
    audio = Audio.from_bytes(buffer.getvalue(), "audio/wav", encoding="wav", start_time=0.0)
    turns = [Turn(role="user", content="Hi"), Turn(role="assistant", content="Hello", audio=audio)]
    metric = BackgroundNoiseMetric()
    metric.measure(ConversationalTestCase(turns=turns), _show_indicator=False)
    events = [event["description"] for event in metric.score_breakdown["events"]]
    print(f"{label:32} score {metric.score}  {events or 'no noise reported'}")


samples, rate = load(sys.argv[1]) if len(sys.argv) > 1 else (speech(), RATE)
noise = np.random.default_rng(0).normal(0, 1, len(samples))
print("deepeval", version("deepeval"))
check("clean, pauses are zeros", samples, rate)
check("same clip + noise at -60 dBFS", samples + 33 * noise, rate)
check("same clip + noise at -30 dBFS", samples + 1036 * noise, rate)
