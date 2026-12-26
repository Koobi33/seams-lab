# deepeval: a clean voice reply is flagged as noisy when its pauses are digital silence

    pip install deepeval numpy
    python repro.py            # synthetic voice
    python repro.py clip.wav   # your own 16-bit mono clip

deepeval 4.3.7, synthetic voice:

    clean, pauses are zeros          score 0.0  ['Background noise was high (SNR 10 dB)']
    same clip + noise at -60 dBFS    score 1.0  no noise reported
    same clip + noise at -30 dBFS    score 0.0  ['Background noise was high (SNR 16 dB)']
