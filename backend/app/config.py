"""Configuração do servidor ÓticaFlow (lida de variáveis de ambiente)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

VERSION = "0.1.0"

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent


def _flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on", "sim"}


@dataclass
class Settings:
    data_dir: Path
    frontend_dir: Path
    secret_key_file: Path
    secret_key: str | None
    demo_providers: bool
    public_url: str | None
    trust_proxy: bool = False
    session_days: int = 7
    session_idle_hours: int = 8  # sem uso por esse tempo, a sessão expira e pede login de novo
    max_upload_bytes: int = 2 * 1024 * 1024
    cookie_name: str = "oticaflow_session"
    login_max_failures: int = 5
    login_window_seconds: int = 300
    extra: dict = field(default_factory=dict)

    @property
    def db_path(self) -> Path:
        return self.data_dir / "oticaflow.db"

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"


def load_settings() -> Settings:
    data_dir = Path(os.environ.get("OTICAFLOW_DATA_DIR") or BACKEND_DIR / "data")
    return Settings(
        data_dir=data_dir,
        frontend_dir=Path(os.environ.get("OTICAFLOW_FRONTEND_DIR") or REPO_DIR / "frontend"),
        secret_key_file=Path(os.environ.get("OTICAFLOW_SECRET_KEY_FILE") or BACKEND_DIR / ".secret_key"),
        secret_key=os.environ.get("OTICAFLOW_SECRET_KEY") or None,
        demo_providers=_flag("OTICAFLOW_DEMO_PROVIDERS"),
        public_url=(os.environ.get("OTICAFLOW_PUBLIC_URL") or "").rstrip("/") or None,
        # Atrás de um proxy (nginx, Cloudflare), o IP real do visitante vem no X-Forwarded-For.
        trust_proxy=_flag("OTICAFLOW_TRUST_PROXY"),
        session_idle_hours=int(os.environ.get("OTICAFLOW_SESSION_IDLE_HOURS") or 8),
    )
