import io
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

import av
import numpy as np
from faster_whisper import WhisperModel

MAX_BYTES = 4 * 1024 * 1024
SAMPLE_RATE = 16000
MAX_SAMPLES = 8 * 60 * SAMPLE_RATE
FORMATS = {
    "audio/aac": "aac", "audio/amr": "amr", "audio/mp4": "mov",
    "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav",
    "audio/webm": "matroska",
}

model = WhisperModel("/model", device="cpu", compute_type="int8",
                     cpu_threads=1, num_workers=1, local_files_only=True)


def load_samples(raw, audio_format):
    chunks = []
    size = 0
    resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
    with av.open(io.BytesIO(raw), format=audio_format,
                 options={"protocol_whitelist": "pipe", "max_streams": "8"}) as audio:
        if not audio.streams.audio:
            raise ValueError("no audio stream")
        for frame in audio.decode(audio=0):
            for converted in resampler.resample(frame):
                samples = converted.to_ndarray().ravel()
                size += len(samples)
                if size > MAX_SAMPLES:
                    raise OverflowError("audio too long")
                chunks.append(samples)
        for converted in resampler.resample(None):
            samples = converted.to_ndarray().ravel()
            size += len(samples)
            if size > MAX_SAMPLES:
                raise OverflowError("audio too long")
            chunks.append(samples)
    return np.concatenate(chunks).astype(np.float32) / 32768 if chunks else np.empty(0, np.float32)


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *_):
        pass

    def respond(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        except OSError:
            pass

    def do_GET(self):
        self.respond(200, {"ready": True}) if self.path == "/health" else self.respond(404, {})

    def do_POST(self):
        if self.path != "/transcribe":
            return self.respond(404, {})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.respond(400, {})
        audio_format = FORMATS.get(self.headers.get_content_type())
        if not audio_format:
            return self.respond(415, {})
        if not 0 < length <= MAX_BYTES:
            return self.respond(413, {})
        try:
            raw = self.rfile.read(length)
            if len(raw) != length:
                return self.respond(400, {})
            audio = load_samples(raw, audio_format)
        except OverflowError:
            return self.respond(422, {})
        except (av.FFmpegError, ValueError, OSError):
            return self.respond(422, {})
        if not audio.size:
            return self.respond(200, {"text": ""})
        try:
            segments, _ = model.transcribe(audio, beam_size=5, vad_filter=True,
                                          condition_on_previous_text=False)
            text = " ".join(segment.text.strip() for segment in segments).strip()
            self.respond(200, {"text": text[:16000]})
        except Exception:
            print("Falha temporaria na transcricao local.", flush=True)
            self.respond(503, {})


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
