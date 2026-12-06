from pydantic_settings import BaseSettings
from typing import List
from pydantic import field_validator


class Settings(BaseSettings):
    DOCUMENT_SHARE_EXPIRE_DAYS: int = 7
    DOCUMENT_SHARE_SECRET_KEY: str = ""
    # App
    APP_NAME: str = "AegisAI"
    DEBUG: bool = False
    API_V1_PREFIX: str = "/api/v1"

    # Database
    DATABASE_URL: str

    # JWT
    SECRET_KEY: str
    ALGORITHM: str = "HS256"
    # 24 hours, so people aren't signed out in the middle of a working day.
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30

    # Email (password reset links), sent through Resend's HTTP API.
    # Without both, reset links aren't sent and the UI says so.
    RESEND_API_KEY: str = ""
    EMAIL_FROM: str = ""

    # OAuth
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GITHUB_CLIENT_ID: str = ""
    GITHUB_CLIENT_SECRET: str = ""
    FRONTEND_URL: str = "http://localhost:5173"
    # Origin the OAuth provider sends people back to; empty means FRONTEND_URL.
    # The callback must reach the API on the same origin that started sign-in,
    # or the session cookie holding the OAuth state won't match.
    OAUTH_REDIRECT_BASE_URL: str = ""

    # CORS
    CORS_ORIGINS: List[str] = ["http://localhost:5173", "http://localhost:3000"]

    # LLM provider
    LLM_API_KEY: str = "ollama"
    LLM_BASE_URL: str = "http://localhost:11434/v1"
    LLM_MODEL: str = "llama3.2"
    LLM_TIMEOUT: float = 30.0

    # Module 2: LLM Guard
    GUARD_SANITIZATION_LEVEL: str = "medium"
    GUARD_MAX_PROMPT_LENGTH: int = 2000
    GUARD_RATE_LIMIT_REQUESTS: int = 60
    GUARD_RATE_LIMIT_WINDOW_SECONDS: int = 60

    # Rate Limiting & Outage Policies
    RATE_LIMIT_FAIL_CLOSED: bool = True
    BADGE_RATE_LIMIT_REQUESTS: int = 5
    BADGE_RATE_LIMIT_WINDOW_SECONDS: int = 60
    # AI-drafted documents (generate + regenerate) per user per day; all users share one LLM quota.
    DOCUMENT_GENERATION_DAILY_LIMIT: int = 20

    # Shared infrastructure
    REDIS_URL: str = ""

    # Module 1: AI System bulk import
    AI_SYSTEM_BULK_IMPORT_MAX_BYTES: int = 5 * 1024 * 1024
    AI_SYSTEM_BULK_IMPORT_MAX_ROWS: int = 5000

    # Module 3: RAG Intelligence
    S3_BUCKET_NAME: str = ""
    RAG_CHUNK_SIZE: int = 1000
    RAG_CHUNK_OVERLAP: int = 200
    FAISS_INDEX_PATH: str = "faiss_index"
    RAG_DOCUMENT_STORAGE_PATH: str = "rag_documents"
    FAISS_INDEX_BASE_PATH: str = "faiss_data"
    # Key for signing FAISS index files; falls back to SECRET_KEY. Set it
    # separately if you rotate SECRET_KEY, or existing indexes stop loading.
    FAISS_INDEX_SIGNING_KEY: str = ""
    MLFLOW_TRACKING_URI: str = ""
    # Log RAG queries to MLflow. Importing mlflow costs ~70 MB, so the
    # 512 MB hosted image turns it off.
    MLFLOW_ENABLED: bool = True
    # "ollama", "openai" or "huggingface" (local CPU model, no API key)
    EMBEDDING_PROVIDER: str = "ollama"
    EMBEDDINGS_MODEL: str = "nomic-embed-text"
    LOCAL_EMBEDDINGS_MODEL: str = "sentence-transformers/all-MiniLM-L6-v2"
    OPENAI_EMBEDDING_MODEL: str = "text-embedding-3-small"
    OPENAI_API_KEY: str = ""
    RAG_MAX_FILES_PER_REQUEST: int = 10
    # Largest single upload. The hosted site sets 4: Vercel's proxy refuses
    # request bodies over about 4.5 MB.
    RAG_MAX_UPLOAD_MB: int = 10
    RAG_TOTAL_BUDGET_BYTES: int = 50 * 1024 * 1024
    RAG_CACHE_TTL_SECONDS: int = 24 * 60 * 60
    RAG_CACHE_SIMILARITY_THRESHOLD: float = 0.92

    class Config:
        env_file = ".env"
        case_sensitive = True
        extra = "ignore"

    @field_validator("REDIS_URL")
    @classmethod
    def validate_redis_url(cls, v, info):
        if not info.data.get("DEBUG") and not v:
            raise ValueError(
                "REDIS_URL is required in production mode. Set REDIS_URL in your .env file."
            )
        return v

    @field_validator("SECRET_KEY")
    @classmethod
    def validate_secret_key(cls, v, info):
        known_weak_secrets = {
            "changeme",
            "secret",
            "your-secret-key",
            "your-secret-key-here",
            "change-me",
            "change_me",
            "insecure",
            "password",
            "test",
        }
        stripped = v.strip()
        if not stripped:
            raise ValueError(
                "SECRET_KEY must not be empty or whitespace-only. "
                "Generate one with: openssl rand -hex 32"
            )
        if stripped.lower() in known_weak_secrets:
            raise ValueError(
                "SECRET_KEY is set to a well-known insecure default value. "
                "Generate a strong secret with: openssl rand -hex 32"
            )
        if not info.data.get("DEBUG") and len(stripped) < 32:
            raise ValueError(
                "SECRET_KEY must be at least 32 characters in production mode. "
                "Generate one with: openssl rand -hex 32"
            )
        return v


settings = Settings()
