# Image for one backend environment on a Hugging Face Space (free CPU tier).
#
# .github/workflows/deploy-backend.yml uploads this file to the Space with
# __AEGIS_REF__ replaced by the commit being deployed, so every deploy changes
# the file and the Space rebuilds from that exact commit.
FROM python:3.11-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends git gcc libpq-dev redis-server \
    && rm -rf /var/lib/apt/lists/*

# Spaces run the container as uid 1000. The backend writes FAISS indexes,
# uploaded documents and MLflow runs next to its code, so that user owns it.
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    PYTHONUNBUFFERED=1

ARG AEGIS_REPO=https://github.com/SdSarthak/AegisAI.git
ARG AEGIS_REF=__AEGIS_REF__
WORKDIR /home/user/aegisai
RUN git init -q . \
    && git remote add origin "$AEGIS_REPO" \
    && git fetch -q --depth 1 origin "$AEGIS_REF" \
    && git checkout -q FETCH_HEAD

WORKDIR /home/user/aegisai/backend
# CPU-only PyTorch first: the default wheel pulls in GBs of unused CUDA libraries.
RUN pip install --no-cache-dir --user --index-url https://download.pytorch.org/whl/cpu \
        "$(grep -E '^torch[<>=!~ ]' requirements.txt)" \
    && pip install --no-cache-dir --user -r requirements.txt

# Bake the embedding model into the image so the first document upload after
# a restart does not have to download it.
ARG LOCAL_EMBEDDINGS_MODEL=sentence-transformers/all-MiniLM-L6-v2
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('${LOCAL_EMBEDDINGS_MODEL}')"

# Defaults; the Space's variables and secrets override them at runtime.
ENV DEBUG=false \
    REDIS_URL=redis://127.0.0.1:6379/0 \
    EMBEDDING_PROVIDER=huggingface \
    LOCAL_EMBEDDINGS_MODEL=${LOCAL_EMBEDDINGS_MODEL}

COPY --chown=user start.sh /home/user/start.sh
EXPOSE 7860
CMD ["bash", "/home/user/start.sh"]
