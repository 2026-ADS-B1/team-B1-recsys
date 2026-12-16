# Recommendation service + JavaScript web app (US6.7 task 1, issue #43).
# One image, one process: FastAPI serves the API and the web app (folder web/) at the same address.
#
#   docker compose up --build        -> http://localhost:8000
#
# Python 3.12: the version the champion model was saved with (Release task #206).
FROM public.ecr.aws/docker/library/python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# Dependencies first, so the layer is reused when only the code changes.
COPY api/requirements.txt api/requirements.txt
RUN pip install -r api/requirements.txt

# Only what the service needs to run (see .dockerignore).
COPY params.yaml ./
COPY api/ api/
COPY src/ src/
COPY web/ web/

# Non-root user. /app/var holds the local SQLite database (a volume in docker compose);
# /app/artifacts the precomputed files of the model in use (downloaded from the bucket online).
RUN useradd --create-home --uid 1000 appuser \
    && mkdir -p /app/var /app/data /app/artifacts \
    && chown -R appuser /app/var /app/data /app/artifacts
USER appuser

# Render (and other hosts) give the port in $PORT; 8000 on local.
ENV PORT=8000
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", \"8000\")}/health', timeout=4)"

CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT}"]
