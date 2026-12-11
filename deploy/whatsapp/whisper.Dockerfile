FROM python:3.12-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir faster-whisper==1.2.1 ctranslate2==4.6.0 huggingface-hub==0.36.0 av==16.0.1
RUN HF_HUB_DISABLE_XET=1 python -c 'from huggingface_hub import snapshot_download; snapshot_download("Systran/faster-whisper-small", revision="536b0662742c02347bc0e980a01041f333bce120", local_dir="/model", allow_patterns=["model.bin","config.json","tokenizer.json","vocabulary.txt"])' \
    && rm -rf /model/.cache && chmod -R a+rX /model

RUN echo '3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671  /model/model.bin' | sha256sum -c -

ENV HF_HUB_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OMP_NUM_THREADS=1
WORKDIR /app
COPY deploy/whatsapp/whisper-api.py ./
USER 65532:65532
CMD ["python", "/app/whisper-api.py"]
