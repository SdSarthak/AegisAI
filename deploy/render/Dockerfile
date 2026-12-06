# Backend image for Render's free web service (512 MB RAM); see render.yaml
# and docs/deployment.md. Built with the repository root as context.
FROM python:3.11-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc libpq-dev redis-server \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# CPU-only PyTorch first: the default wheel pulls in GBs of unused CUDA
# libraries. It is installed but never imported here: Guard uses its
# rule-based fallback and embeddings run on ONNX, keeping memory low.
COPY backend/requirements.txt .
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
        "$(grep -E '^torch[<>=!~ ]' requirements.txt)" \
    && pip install --no-cache-dir -r requirements.txt

# Bake the ONNX embedding model into the image so the first document upload
# after a restart does not have to download it.
ENV FASTEMBED_CACHE_PATH=/app/.fastembed_cache \
    LOCAL_EMBEDDINGS_MODEL=sentence-transformers/all-MiniLM-L6-v2
RUN python -c "import os; from fastembed import TextEmbedding; TextEmbedding(os.environ['LOCAL_EMBEDDINGS_MODEL'])"

COPY backend/ .
COPY deploy/render/start.sh /start.sh

# Embed the bundled EU AI Act into a read-only index that every user's
# questions search, so the chat works before anyone uploads a document.
# Settings needs a database URL and secret key to load; this step uses
# neither, and the placeholders are not kept in the image.
RUN EMBEDDING_PROVIDER=huggingface \
    DATABASE_URL=sqlite:// \
    SECRET_KEY=image-build-placeholder-never-used-at-runtime \
    REDIS_URL=redis://127.0.0.1:6379/0 \
    python -m scripts.build_shared_index

# Defaults for the hosted backend; Render's environment variables override them.
ENV DEBUG=false \
    REDIS_URL=redis://127.0.0.1:6379/0 \
    EMBEDDING_PROVIDER=huggingface \
    MLFLOW_ENABLED=false \
    PYTHONUNBUFFERED=1 \
    MALLOC_ARENA_MAX=2

CMD ["bash", "/start.sh"]
