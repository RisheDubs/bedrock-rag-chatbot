"""Application settings, read from environment variables (and a local .env file)."""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "DocuChat"
    log_level: str = "INFO"

    # Providers: "bedrock" calls AWS; "fake" runs fully offline (tests, CI, local demo).
    llm_provider: Literal["bedrock", "fake"] = "fake"
    vector_store: Literal["pgvector", "memory"] = "memory"

    # AWS / Bedrock
    aws_region: str = "ap-southeast-2"
    chat_model_id: str = "anthropic.claude-opus-5-5"
    # Used only if the primary model declines a request (stop_reason "refusal"). Empty = off.
    fallback_model_id: str = "anthropic.claude-opus-4-8"
    chat_effort: Literal["low", "medium", "high", "xhigh", "max"] = "low"
    chat_max_tokens: int = 16000
    embed_model_id: str = "amazon.titan-embed-text-v2:0"
    embed_dim: int = 1024

    # PostgreSQL + pgvector
    database_url: str | None = None
    db_host: str = "localhost"
    db_port: int = 5432
    db_name: str = "rag"
    db_username: str = "rag"
    db_password: str = "rag"
    db_sslmode: str = "prefer"

    # Retrieval
    chunk_size: int = 1200
    chunk_overlap: int = 200
    top_k: int = 5
    candidates: int = 20
    min_similarity: float = 0.2
    history_turns: int = 4
    # If set and the knowledge base is empty at startup, index every file in this folder.
    seed_docs_dir: str | None = None

    # API protection
    admin_api_key: str | None = None
    rate_limit_per_minute: int = 20
    max_question_chars: int = 2000
    max_upload_mb: int = 10

    @property
    def dsn(self) -> str:
        if self.database_url:
            return self.database_url
        return (
            f"host={self.db_host} port={self.db_port} dbname={self.db_name} "
            f"user={self.db_username} password={self.db_password} sslmode={self.db_sslmode}"
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
