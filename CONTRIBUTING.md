# Contributing to AegisAI

First off — thank you! AegisAI is built by the community and every contribution matters.

---

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [How to Contribute](#how-to-contribute)
- [Contributor Programs](#contributor-programs)
- [Issue Labels — Find Your Level](#issue-labels--find-your-level)
- [Development Setup](#development-setup)
- [Pull Request Process](#pull-request-process)
- [Commit Style](#commit-style)
- [Project Structure Guide](#project-structure-guide)

---

## Code of Conduct

By participating, you agree to our [Code of Conduct](CODE_OF_CONDUCT.md). Be kind, constructive, and inclusive.

---

## How to Contribute

1. **Find an issue** — browse [open issues](https://github.com/SdSarthak/AegisAI/issues), starting with [`good first issue`](https://github.com/SdSarthak/AegisAI/labels/good%20first%20issue). For anything not already tracked, open an issue first and describe what you want to change.
2. **Ask to be assigned** — comment on the issue. Start work once a maintainer assigns it to you; this avoids several people building the same thing.
3. **Fork** the repo and create a branch from the latest `main`: `git checkout -b feat/short-description`
4. **Build** your change (see [Development Setup](#development-setup)).
5. **Test** it: `cd backend && pytest`, and for frontend changes `cd frontend && npm run lint && npm run build`.
6. **Open a PR** against `main`, fill in the PR template and link the issue (`Closes #123`). Don't target `staging` or `prod`: those are release branches that maintainers update from `main` ([deployment](docs/deployment.md)).

Small fixes (typos, broken links, obvious one-line bugs) don't need an issue or an assignment. Just open the PR.

---

## Contributor Programs

AegisAI takes part in open-source contributor programs (for example GSSoC and Hacktoberfest). Program participants follow the same process as everyone else, plus these rules that keep the queue reviewable:

- **One assigned issue at a time.** Finish or release it before asking for another.
- **Assignments expire after 7 days without visible progress** (a draft PR or an update on the issue). The issue is then unassigned and open to others.
- **At most 2 open PRs per contributor.** Additional PRs will be closed without review.
- **Each PR must link an issue that is assigned to you**, except the small fixes described above.
- **No bulk or mass-generated PRs.** Splitting one change into many PRs, re-submitting the same change under a different title, or opening PRs for problems that already have an open PR will be closed.
- **You must understand and be able to explain every line you submit.** PRs that don't build, don't match the description, or add tests that don't test anything will be closed.
- Program labels (points, difficulty) are applied by maintainers at merge time. Please don't ask for labels in comments.

PRs and issues with no activity for 30 days are marked stale and closed two weeks later. You can always reopen or resubmit after rebasing onto `main`.

---

## Issue Labels — Find Your Level

### Beginner (`good first issue`)
No deep domain knowledge required. Each one is scoped to a single file or behaviour and lists where to start.

Typical work:
- Improve an unclear API error message or validation response
- Add a missing test for an existing function (real behaviour, not mocks of the thing under test)
- Fix a UI inconsistency (dark mode, empty/loading states, accessibility labels)
- Fix inaccurate or outdated documentation

### Intermediate (`help wanted`)
Requires understanding of the architecture and one of the three modules.

Typical work:
- New compliance document templates (Data Governance, Transparency Notice)
- Extending analytics and dashboards on top of the existing endpoints
- Guard rule and sanitizer improvements with evaluation data
- RAG ingestion and retrieval-quality improvements

### Advanced (`high priority`)
Architectural or ML work. Discuss the approach in the issue before writing code.

Typical work:
- Pre-loaded regulatory knowledge base (EU AI Act, GDPR, ISO 42001, NIST AI RMF) with a reproducible ingestion pipeline
- Fine-tuning and publishing Guard classifier weights so CI can evaluate them
- Multi-tenant organisations and role-based access
- Publishing the Guard SDK to PyPI and a tagged release process

---

## Development Setup

### Prerequisites
- Python 3.11+
- Node.js 20+
- Optional: Docker & Docker Compose (see the README quick start). Without Docker, SQLite works for local development and Redis is optional.

### Backend

```bash
cd backend
python -m venv venv
# macOS / Linux
source venv/bin/activate
# Windows CMD
# venv\Scripts\activate.bat
# Windows PowerShell
# venv\Scripts\Activate.ps1
pip install --index-url https://download.pytorch.org/whl/cpu "torch>=2.11.0"   # CPU-only build
pip install -r requirements.txt
cp .env.example .env      # set SECRET_KEY; DATABASE_URL=sqlite:///./aegisai.db is fine locally
uvicorn app.main:app --reload
```

API docs: http://localhost:8000/docs

### Frontend

```bash
cd frontend
npm install
npm run dev
```

### Running Tests

```bash
cd backend
pytest tests/ -v --cov=app
```

### Pre-commit Hooks

We use [pre-commit](https://pre-commit.com/) to catch common issues before they reach CI.

```bash
pip install pre-commit   # one-time install
pre-commit install       # activate hooks for this repo
```

Hooks run automatically on `git commit`. To run them manually against all files:

```bash
pre-commit run --all-files
```

---

## Pull Request Process

1. Make sure tests pass locally before opening a PR, and that CI is green once it runs.
2. Keep PRs focused — one feature or fix per PR. Don't commit generated files (`mlruns/`, `rag_documents/`, model weights, editor settings, lock files you didn't intend to change).
3. Fill in the PR template completely.
4. Link the issue your PR closes: `Closes #123`
5. A maintainer will review as soon as possible, usually within a week. If a week passes with no response, a polite ping on the PR is welcome.
6. Address review comments and push to the same branch — the PR updates automatically. If `main` has moved on and your PR conflicts, rebase it onto the latest `main`.

---

## Updating the Changelog

When submitting a PR, add a line to `CHANGELOG.md` under the `[Unreleased]` section using this format:

- **Added** `<new features>`
- **Fixed** `<bug fixes>`
- **Changed** `<changes to existing functionality>`
- **Removed** `<removed features>`

---

## Commit Style

We follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add audit log for guard scan decisions
fix: handle empty prompt in /guard/scan
docs: add RAG module usage guide
test: add unit tests for risk classifier
chore: bump fastapi to 0.110
```

---

## Project Structure Guide

| Path | What to touch |
|---|---|
| `backend/app/api/v1/` | Add or modify REST endpoints |
| `backend/app/modules/guard/` | LLM Guard ML logic |
| `backend/app/modules/rag/` | RAG / vector store logic |
| `backend/app/models/` | Database ORM models |
| `backend/app/schemas/` | Pydantic request/response shapes |
| `frontend/src/pages/` | React page components |
| `frontend/src/services/api.ts` | Frontend API calls |
| `docs/` | Documentation |

---

Questions? Open a [Discussion](https://github.com/SdSarthak/AegisAI/discussions) or ping in the issue thread.
