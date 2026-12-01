FROM python:3.11-slim

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y \
    gcc \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies
COPY requirements.txt .
# Install the CPU-only PyTorch build first: the default PyPI wheel pulls in
# several GB of CUDA libraries that this image never uses.
RUN pip install --no-cache-dir --timeout=120 --retries=5 \
        --index-url https://download.pytorch.org/whl/cpu \
        "$(grep -E '^torch[<>=!~ ]' requirements.txt)" \
    && pip install --no-cache-dir --timeout=120 --retries=5 -r requirements.txt

# Copy application
COPY . .

# Expose port
EXPOSE 8000

# Run the application
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
