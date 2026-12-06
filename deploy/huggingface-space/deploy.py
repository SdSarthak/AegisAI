"""Create or update the Hugging Face Space that runs one backend environment.

Called by .github/workflows/deploy-backend.yml. All input comes from
environment variables, so no secret appears on a command line:

  DEPLOY_ENV     dev | staging | production
  GITHUB_SHA     commit to deploy
  HF_TOKEN       Hugging Face token with write access
  DATABASE_URL   PostgreSQL URL for this environment          (secret)
  SECRET_KEY     JWT/FAISS signing key for this environment   (secret)
  LLM_API_KEY    key for the OpenAI-compatible LLM provider   (secret)
  FRONTEND_URL   site allowed to call this API (CORS), optional
  LLM_BASE_URL, LLM_MODEL, HF_SPACE_NAME   optional overrides
"""

import json
import os
import re
import sys
import tempfile
from pathlib import Path

from huggingface_hub import HfApi

HERE = Path(__file__).resolve().parent

SPACE_NAMES = {
    "dev": "aegisai-api-dev",
    "staging": "aegisai-api-staging",
    "production": "aegisai-api",
}


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, "").strip() or default


def required(name: str) -> str:
    value = env(name)
    if not value:
        sys.exit(
            f"::error::{name} is not set for the '{env('DEPLOY_ENV')}' environment. "
            "See docs/deployment.md."
        )
    return value


def space_url(owner: str, name: str) -> str:
    return "https://" + re.sub(r"[^a-z0-9-]", "-", f"{owner}-{name}".lower()) + ".hf.space"


def main() -> None:
    deploy_env = required("DEPLOY_ENV")
    if deploy_env not in SPACE_NAMES:
        sys.exit(f"::error::Unknown DEPLOY_ENV '{deploy_env}'")
    ref = required("GITHUB_SHA")

    api = HfApi(token=required("HF_TOKEN"))
    secrets = {
        "DATABASE_URL": required("DATABASE_URL"),
        "SECRET_KEY": required("SECRET_KEY"),
        "LLM_API_KEY": required("LLM_API_KEY"),
    }
    if len(secrets["SECRET_KEY"]) < 32:
        sys.exit("::error::SECRET_KEY must be at least 32 characters (openssl rand -hex 32).")

    variables = {
        "LLM_BASE_URL": env("LLM_BASE_URL", "https://api.groq.com/openai/v1"),
        "LLM_MODEL": env("LLM_MODEL", "llama-3.3-70b-versatile"),
    }
    frontend_url = env("FRONTEND_URL").rstrip("/")
    if frontend_url:
        variables["FRONTEND_URL"] = frontend_url
        variables["CORS_ORIGINS"] = json.dumps([frontend_url])
    else:
        print(
            "::warning::FRONTEND_URL is not set, so browsers on the hosted site "
            "cannot call this API (CORS). Set it as an environment variable."
        )

    owner = api.whoami()["name"]
    name = env("HF_SPACE_NAME", SPACE_NAMES[deploy_env])
    repo_id = f"{owner}/{name}"

    api.create_repo(repo_id, repo_type="space", space_sdk="docker", exist_ok=True)
    for key, value in secrets.items():
        api.add_space_secret(repo_id, key, value)
    for key, value in variables.items():
        api.add_space_variable(repo_id, key, value)

    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)
        card = (HERE / "space-card.md").read_text(encoding="utf-8")
        (out / "README.md").write_text(
            card.replace("__ENV__", deploy_env).replace("__AEGIS_REF__", ref),
            encoding="utf-8",
        )
        dockerfile = (HERE / "Dockerfile").read_text(encoding="utf-8")
        (out / "Dockerfile").write_text(
            dockerfile.replace("__AEGIS_REF__", ref), encoding="utf-8"
        )
        (out / "start.sh").write_bytes((HERE / "start.sh").read_bytes())
        api.upload_folder(
            repo_id=repo_id,
            repo_type="space",
            folder_path=tmp,
            commit_message=f"Deploy {ref[:7]} to {deploy_env}",
        )

    url = space_url(owner, name)
    print(f"Deployed {ref[:7]} to https://huggingface.co/spaces/{repo_id}")
    print(f"API: {url} (the Space takes several minutes to build)")
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as fh:
            fh.write(f"url={url}\nspace=https://huggingface.co/spaces/{repo_id}\n")


if __name__ == "__main__":
    main()
