# Changelog

All notable changes to AegisAI are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added
- Free hosted deployment ([docs/deployment.md](docs/deployment.md)), live at https://aegis-ai-two-indol.vercel.app. `render.yaml` deploys the `prod` branch to Render's free plan, with Neon Postgres and Groq, and Vercel serves the frontend. `staging` and `prod` are release branches that maintainers update from `main`.
- `EMBEDDING_PROVIDER=huggingface` runs a Hugging Face embedding model (`LOCAL_EMBEDDINGS_MODEL`, default `all-MiniLM-L6-v2`) on the CPU inside the backend, through fastembed (ONNX Runtime, no PyTorch). RAG then works without Ollama or a paid embeddings API.
- `MLFLOW_ENABLED` (default `true`) turns MLflow logging of RAG queries on or off. Importing MLflow costs about 70 MB, so the hosted image turns it off.
- `frontend/vercel.json` rewrites client-side routes to `index.html`, so refreshing a page such as `/dashboard` on Vercel no longer returns 404. It also forwards `/api/*` and `/health` to the Render backend, so the hosted site and its API share one origin and need neither `VITE_API_BASE_URL` nor CORS settings.
- A new design for every page, in light and dark themes, and a product website at `/` for signed-out visitors: a quick risk check, how it works, how data is handled, FAQ and pricing. Shared components live in `frontend/src/components/ui`, and `npm run check:design` finds leftover old style classes.
- "Ask the regulation" answers before anyone uploads a document. The EU AI Act (Regulation (EU) 2024/1689, text from EUR-Lex) ships in `backend/data/regulations/`. `python -m scripts.build_shared_index` embeds it, article by article, into a read-only index, which the hosted image builds at build time. Every question searches it alongside the user's own uploads, and citations name the article, for example "EU AI Act (Regulation (EU) 2024/1689), Article 5".
- Uploaded regulation files and each user's search index are stored in the database (new tables `rag_document_files` and `rag_user_indexes`). They are written back to disk when needed, so uploads survive the hosted server's restarts and sleeps.
- Deploys run database migrations: `python -m scripts.migrate` runs before the API starts. A database created by `create_all()` without migration history is stamped at `94e531067ebb` first; an empty one is created and stamped at the latest revision.
- AI system checklists: `PUT /api/v1/ai-systems/{id}/checklist` saves which of the risk tier's obligations are done (new column `ai_systems.checklist_progress`), and the assessment result ticks are saved as you click.
- Documents:
  - a version is saved on every edit, so Compare versions has something to compare;
  - `PATCH /api/v1/documents/{id}/status` moves a document through draft, reviewed, approved and archived;
  - `POST /api/v1/documents/{id}/regenerate` drafts it again;
  - AI drafting is limited per user per day (`DOCUMENT_GENERATION_DAILY_LIMIT`, default 20), so one person can't use up the shared LLM quota.
- Password reset. The "Forgot password?" link emails a 30-minute, single-use link through Resend once `RESEND_API_KEY` and `EMAIL_FROM` are set. Until then, administrators can run `python -m scripts.reset_password user@example.com` ([docs/deployment.md](docs/deployment.md#password-resets)).
- `GET /api/v1/auth/oauth/providers` and `GET /api/v1/guard/explain/available`. The sign-in pages show only the Google and GitHub buttons that are configured, and the Guard console disables Explain when the trained classifier isn't installed.
- Screens for the API features that had none. 85 of the 91 backend routes are now used by the app, counting the two OAuth callbacks. Not used: the health and metrics checks (`/`, `/ready`, `/metrics`, `/guard/health`), `GET /auth/csrf-token` and `POST /rag/query`, the non-streaming twin of the chat endpoint, kept for API clients.
  - **Regulation library** (`/library`): upload PDFs for "Ask the regulation" (`POST /rag/ingest`), list and remove them (`GET`/`DELETE /rag/documents`) and see past questions (`GET /rag/history`). On the Scale plan it also shows the sources behind poorly rated answers (`GET /rag/low-quality-chunks`) and clears cached answers (`DELETE /rag/cache`, `DELETE /rag/cache/{hash}`). "Ask the regulation" sends you to the library while it is empty, and each answer can be rated (`POST /rag/feedback`).
  - **AI system page** (`/ai-systems/:id`): status, what the AI Act asks of the system (`GET /ai-systems/{id}/gaps`), its documents, its compliance badge with a Markdown snippet, change history (`GET /ai-systems/{id}/history`), duplicate (`POST /ai-systems/{id}/clone`) and check again with the saved answers (`POST /classification/bulk`). The AI systems list imports a CSV (`POST /ai-systems/import`) and offers a template.
  - **Documents:** blank documents, a generate list from `GET /documents/templates`, PDF download (`GET /documents/{id}/pdf`), read-only share links (`POST /documents/{id}/share`) that open at `/shared/:token` without signing in, and a link for each open document (`/documents/:id`). In the editor, a document moves through review (mark reviewed, approve, back to draft, archive and restore: `PATCH /documents/{id}/status`), can be renamed (`PATCH /documents/{id}`) and redrafted with AI with an optional reason, keeping the old text as a version (`POST /documents/{id}/regenerate`). Archived documents open read-only. When AI drafting was unavailable, generating says why, and the document shows a Template badge and a note.
  - **Settings** (`/settings`): profile (`PATCH /users/me`), account figures (`GET /users/me/stats`), password change (`POST /auth/change-password`) and webhooks (`GET`/`POST`/`DELETE /webhooks`).
  - **Prompt guard:** settings (`GET`/`PATCH /guard/config`) with the classifier model (`GET /guard/info`), checking up to 50 prompts at once (`POST /guard/scan/batch`), testing the pattern rules or the classifier alone (`POST /guard/test`) and downloading the scan log as CSV or JSON (`GET /guard/logs/export`).
  - **Assess a system:** a quick read from a description (`POST /classification/explain`), past assessments (`GET /classification/history`) and the risk factor behind each question (`GET /classification/risk-factors`).
  - **Analytics:** the prompt guard log, filtered by decision and period (`GET /analytics/audit-logs`).
  - **Notifications:** "Clear read" (`DELETE /notifications/read`). The bell's count comes from `GET /notifications/unread-count`, so it is right past 50 unread.
  - **Overview:** hide and reorder its sections, saved for each user (`GET`/`PUT /users/me/dashboard-layout`).
- `frontend/vercel.json` and the Vite dev server forward `/badge/*` to the backend, so compliance badges load on the hosted site.

### Changed
- Signed-in pages load on demand, so the website and sign-in pages download 110 KB of script instead of 487 KB (gzipped).
- The layout scales with the window. Nothing changes up to 1440px wide; beyond that, text and spacing grow to 1.25x at 2560px and the content area is wider (`max-w-page` is now 80rem), so large screens no longer get a small page with wide margins. Frontend sizes are in rem so they scale together.
- The risk assessment starts with the Article 5 prohibited practices and preselects nothing. A prohibited result lists next steps instead of a single checkbox.
- The Guard intent classifier imports PyTorch, transformers and scikit-learn only when it loads or trains a fine-tuned model. The rule-based fallback, used when no model is installed, no longer loads them, which saves a few hundred MB of memory.
- Sign-ins last 24 hours instead of 30 minutes (`ACCESS_TOKEN_EXPIRE_MINUTES` now defaults to 1440). When a session does expire, the app says so on the sign-in page and returns you to the page you were on.
- Risk classification uses the use-case answer:
  - Annex III areas such as hiring, credit scoring, education, law enforcement and border control are high risk;
  - Article 5 practices are prohibited;
  - chatbots and generated content are at least limited risk.
- The compliance score is the share of the risk tier's required checklist items that are done (minimal risk scores 100). The status moves on its own from not started to in progress, and to under review once every item is done. It never overrides a compliant or non-compliant status that a person set, except that a prohibited classification sets non-compliant. Assessments, and systems that become ready for sign-off, send notifications.
- A compliance snapshot is written whenever a system's score or status changes, one row per system per day. On startup the server also runs any daily jobs it slept through, because the free host is usually asleep at 02:00 UTC.
- If AI drafting fails, the saved document is a draft that starts with "Template only — AI drafting was unavailable" and the reason, such as the daily AI quota. The response includes `is_template` and a `notice`, and the owner gets a notification. Per-minute rate limits are still retried; daily quota and rejected-key errors fail at once.
- `RAG_MAX_FILE_SIZE_BYTES` is replaced by `RAG_MAX_UPLOAD_MB` (default 10). The hosted backend uses 4, because Vercel's proxy refuses larger requests.
- Guard settings are saved for each user in a new `guard_settings` table (migration `9fc6a9143d44`) and applied to `/guard/scan`, `/guard/scan/batch` and `/guard/test`. They used to live in memory, were lost on restart and were ignored by scans.
- `/guard/scan` and `/guard/scan/batch` no longer pass an allowed or sanitized prompt on to the LLM. They return only the verdict, so the answer was discarded, and a batch of 50 prompts made 50 LLM calls. `LLMGuard.guard()` takes `call_llm=False` for this.
- `GET /classification/history` items include `system_id`.
- `POST /auth/change-password` also returns a new access token. The new password signs out every older token, this session's too, so Settings stores the new one and the page stays signed in.
- `GET /documents/share/{token}` returns only the title, type, text, version and update time. Anyone with a share link used to get the server's file path and the system's id too.
- `POST /guard/test` in `full` mode no longer passes the prompt on to the LLM.

### Removed
- Unused files: `backend/test_dummy.py`, three badge SVGs left from a local run, the first browser extension (`backend/extension/`, replaced by `backend/aegis-extension/`), `backend/download_model.py`, `infra/Dockerfile.rag`, `mcp/VERIFICATION.md`, `mcp/test_implementation.py`, the unrouted `Onboarding` page and the unused NIST RMF profile template.
- `backend/data/regulatory_qa.csv` and the committed `backend/data/regulatory_docs/` files, which nothing loaded. The folder stays gitignored as the place for your own PDFs.
- `ingest_nist.py` and `scripts/generate_adversarial.py`, one-off scripts.
- The `guard-scan` workflow and its `scan_prompts.py`/`print_scan_comment.py` scripts. They only ran on a `.prompts/` folder this repo does not have.
- The `pytest.yml` workflow, which ran the same suite as `ci.yml`.
- Duplicate tests, merged into `test_eu_ai_act.py` and `test_request_id.py`, and a test that grepped frontend source.
- Unused dependencies: `stripe`, `opentelemetry-api` and `opentelemetry-sdk` (backend); `react-hook-form`, `@hookform/resolvers`, `zod` and `tailwind-merge` (frontend). The unused `STRIPE_*` and `OTEL_*` settings are gone too.

### Fixed
- The hybrid RAG checker now labels answers below the configured confidence threshold as low, even when the score reaches 0.80.
- `/api/v1/analytics/compliance-timeline` now validates the `days` query parameter (1-365) to prevent invalid ranges.
- Signing in failed when the email was capitalised differently from sign-up, for example `John@…` typed on a phone, and an email entered with capitals in the domain could never sign in as typed. Emails are now saved in lowercase and matched without regard to case, so accounts saved earlier keep working, and the same address can no longer be registered twice in different cases.
- The first request after the hosted database had been idle for a few minutes could fail, because Neon closes idle connections. PostgreSQL connections are now checked before use and replaced after 5 minutes.
- Every RAG query failed with "LangChain RetrievalQA is unavailable in this environment". `langchain.chains` exports `RetrievalQA` lazily, so the fallback shim was installed before the real class loaded and shadowed it.
- The Groq examples used `llama-3.3-70b-versatile`, which Groq has retired. They now use `openai/gpt-oss-20b`.
- RAG upload and queries crashed with the default `EMBEDDING_PROVIDER=ollama` because `langchain-ollama` was missing from `backend/requirements.txt`. Adding it raises `httpx` to 0.27.2, which the `ollama` client requires.
- AI systems: the Edit button did nothing, and pages after the first showed the first page again.
- The analytics risk tier chart was always empty because it called the API without the sign-in token.
- Times the API sends in UTC without an offset were read as local time, so a notification from 12 minutes ago could say "5 hours ago".
- The sign-in page showed the password field twice.
- On the hosted site, the AI systems and documents lists failed with "response was empty or invalid", and adding an AI system failed too. Vercel's `/api/:path*` rewrite does not match paths that end in a slash such as `/api/v1/ai-systems/`, so they were served `index.html` instead of reaching the API. The rewrite now uses `/api/:path(.*)`.
- AI systems: the Score column was always empty and the "Compliant" and "Under review" filters never matched, because the compliance score was never calculated and the status never changed. Analytics trends were empty for the same reason.
- Reassessing a system started from a blank questionnaire; it now starts from the saved answers. Answers in progress are kept in the browser, so an expired session doesn't lose them.
- "Ask the regulation" failed with "AI analysis service temporarily unavailable" after the hosted server slept, because its uploads and index lived only on the temporary disk. `/api/v1/rag/health` always said unavailable, and citations showed the stored file name with its random prefix instead of the uploaded name.
- Opening the site while the hosted backend was waking up could sign people out. Only a 401 signs anyone out now, and the app says "Waking the server up — this can take up to a minute" while it waits. Error details sent as objects or lists no longer show as "[object Object]".
- The Google and GitHub sign-in buttons led to an error page when the provider wasn't configured. The callback URL is built from `OAUTH_REDIRECT_BASE_URL` (default `FRONTEND_URL`), so the login cookie set through the Vercel proxy matches at the callback. Tokens from OAuth sign-in also carry `token_version` now, so people who had changed their password are no longer rejected right after signing in.
- Guard Explain loaded hundreds of MB of machine learning libraries before discovering that no trained classifier was installed, which could crash the 512 MB hosted server. It now checks first and returns 503 with a clear message.
- Very long AI system names, and other text longer than its database column, caused a server error on PostgreSQL. Request bodies now have length limits that match the columns, CSV import rejects rows with long fields, and cloning shortens the name so " (copy)" still fits.
- Status changes from assessments were missing from an AI system's change history.
- An encoded `%` in `DATABASE_URL` broke Alembic, whose config parser treats `%` as interpolation.
- Questions asked in "Ask the regulation" were missing from the question history (`GET /rag/history`): only the non-streaming `/rag/query` recorded them.
- `GET /rag/low-quality-chunks` counted every user's feedback, so a Scale user saw the file names in other users' libraries. It now counts only feedback on the user's own answers.
- An error from "Ask the regulation" whose `detail` was an object showed as "[object Object]".
- "Ask the regulation" sent every question to the LLM twice: the prompt guard asked for an answer, threw it away and then the library answer was made. Each question now makes one LLM call.
- Adding a webhook failed with a 500 error: the URL reached the database as a Pydantic `Url` object instead of text.
- Closing the document editor within 2 seconds of typing lost that typing, and the PDF and share buttons could use the text from before it. The editor now saves pending typing first.
- After signing out, cached data and the recently viewed systems stayed in the browser for whoever signed in next.
- A failed CSV export of the AI systems showed no message.

## [0.2.0] — 2026-12-01

Everything since 0.1.0, most of it contributed during GSSoC 2026 (May–August 2026), plus the post-program cleanup.

### Upgrade notes
- **FAISS indexes must be re-signed or rebuilt.** Indexes are now signed (see Security) and unsigned ones are refused. Re-ingest the documents, or if you trust the existing files run `python -m scripts.sign_faiss_indexes --yes` from `backend/`. Set `FAISS_INDEX_SIGNING_KEY` if you plan to rotate `SECRET_KEY`.
- **Docker Compose:** the LLM provider now comes from `backend/.env`. Containerised Ollama is opt-in with `docker compose -f docker-compose.yml -f docker-compose.ollama.yml up -d`. The database credentials come from `POSTGRES_USER`/`POSTGRES_PASSWORD` (default `postgres`/`postgres`).
- **`SECRET_KEY`** must be non-empty in every mode, including `DEBUG`.
- **Alembic** history has a single head again (`94e531067ebb`). New migrations must set `down_revision` to the current head; `tests/test_migrations.py` enforces this. A baseline migration for the core tables is still missing (#70), so tables are created at startup.

### Added
- **Compliance engine**
  - Article 5 prohibited-practice flags returning UNACCEPTABLE.
  - Education & Vocational Training (Annex III point 3) risk factor.
  - Bulk classification (`POST /classification/bulk`, max 100 systems) and classification history.
  - Single-system detail and status endpoints, plus AI system search, filters and pagination.
  - CSV import and export.
  - Document versions and diff, PDF export, shareable document links.
- **Analytics:** compliance timeline, summary and per-system risk endpoints with dashboard charts. Daily compliance snapshot and reassessment-reminder jobs (APScheduler).
- **Notifications:** model, list/read/delete endpoints including unread count, read-all and delete-read, and a bell with unread polling.
- **Webhooks:** outbound webhooks with HMAC signatures, including a `guard_block` event. Public SVG/JSON compliance badges with caching headers.
- **LLM Guard**
  - Prompt normalisation against Unicode, zero-width and homoglyph bypasses.
  - Scan audit log (prompt hashes only), history, statistics and CSV/JSON export.
  - Batch scans, SHAP/LIME explanations and a Guard console page.
- **RAG**
  - Per-user document ingestion and management, with streaming answers over SSE and structured article/paragraph citations.
  - Answer feedback with low-quality chunk reporting, grounding scores and a semantic response cache.
  - Chat page with sanitised markdown citations, copy buttons and Clear Chat.
- **Auth:** Google/GitHub OAuth (backend), password change, token invalidation, login/registration rate limiting and CSRF middleware for cookie-based requests.
- **Platform**
  - MCP server (`mcp/`).
  - Reusable compliance-check GitHub Action (`action.yml`).
  - Regulation plugin loader for YAML rulesets.
  - Structured JSON logging with request IDs, Prometheus `/metrics` and OpenTelemetry hooks.
- **Developer tooling:** pre-commit hooks, a Guard model evaluation workflow, a stale issue/PR workflow, contributor program rules, and issue/PR templates.
- **Guard SDK 0.2.0** packaging and PyPI publishing workflow (`guard-sdk/`). The base install works without the ML stack (deterministic rules); `pip install "aegisai-guard[ml]"` adds the fine-tuned classifier. The publish workflow refuses tags that don't match the package version.

### Changed
- Docker Compose respects `backend/.env` and keeps database credentials consistent (see Upgrade notes).
- Docker images and CI install the CPU-only PyTorch build instead of the CUDA one.
- Kubernetes manifests run the backend as non-root with a read-only root filesystem and a pinned image tag.
- Frontend Guard/RAG API types consolidated, and cursor-based pagination for Guard scan history.
- The Guard evaluation workflow only enforces its threshold when fine-tuned weights are available.

### Fixed
- **SECRET_KEY validation (#1715):** `Settings` strips `SECRET_KEY` before validating and rejects empty or whitespace-only keys in every mode; the production length check applies to the stripped value.
- **CSV export (#1723):** `sanitize_csv_field` also prefixes values whose formula character (`=`, `+`, `-`, `@`) follows leading whitespace, and values that start with a tab or carriage return.
- **Registration rate limit:** the limiter's peek check could never trigger locally (and triggered one attempt late with Redis).
- **RAG:** `/rag/query` no longer fails with a 503 because of a lazy import, and blocked or unscannable questions on `/rag/query/stream` are refused with an audit record before streaming starts.
- **Analytics dashboard (#921):** live data instead of mock data, with loading and error states.
- **Webhook delivery (#1033):** delivered synchronously with retries.
- **Frontend theme:** dark-mode flash of unstyled content and state overwrite bugs.
- **Documents API:** `ai_system_id` ownership is validated before creating documents.
- **PDF export:** user-controlled text is escaped and download filenames are sanitised.
- Alembic history restored to a single head; Guard API merge conflicts and ESLint issues fixed.
- **Setup without Docker**
  - The Vite dev proxy targets `127.0.0.1` (Node 17+ resolved `localhost` to IPv6 and every API call failed).
  - `.env.example` no longer points at a Redis that manual setups don't run (login and register were refused).
  - The Guard classifier no longer crashes on Windows when stdout isn't UTF-8.

### Security
- **RAG privacy (#1717):** MLflow tracking logs question/answer hashes and lengths only; raw questions and answers are no longer stored.
- **Error details (#1711):** RAG endpoints no longer return server paths or raw exception text; details go to the server logs.
- **Streaming RAG (#1493):** retrieved chunks are scanned for injected instructions and dropped, as on `/rag/query`, and sanitized questions and dropped chunks are audited. Grounding verification is not yet applied to streamed answers.
- **Guard detection:** "ignore/disregard all previous instructions" phrasings are now caught by the regex layer (previously only a single qualifier was matched).
- **Webhook SSRF and DNS rebinding (#1530):** URLs are validated at creation and delivery. At delivery the host is resolved and rejected if any address is not public, and the request is pinned to the checked address (original Host header and TLS hostname kept). Redirects are not followed.
- **FAISS index signing (#1490):** indexes are signed with an HMAC over `index.faiss` and `index.pkl` (key: `FAISS_INDEX_SIGNING_KEY`, falling back to `SECRET_KEY`). Unsigned or modified indexes are refused before anything is unpickled.
- **CSRF and bearer auth (#1062):** bearer-authenticated requests skip the double-submit CSRF check, which had been rejecting every write from the UI, SDK and GitHub Action.
- **Tenant isolation:**
  - Per-user FAISS indexes (#920); rebuilding a user's index only uses that user's documents (#223).
  - RAG documents scoped to their owner.
  - RAG questions and answers stored as SHA-256 hashes (#1034).
- **CI:** the Guard evaluation workflow no longer runs PR code under `pull_request_target`.
- Weak and well-known JWT secrets are rejected; bcrypt's 72-byte limit is enforced.

## [0.1.0] — 2026-04-05

### Added
- **Compliance Engine** — EU AI Act risk classification (Minimal / Limited / High / Unacceptable)
- AI system registry with CRUD endpoints
- Compliance document generation (Technical Documentation, Risk Assessment, Conformity Declaration)
- JWT authentication (register, login, `/me`)
- **LLM Guard module** — 4-layer prompt injection defence:
  - Regex heuristic filter
  - DeBERTa-v3 intent classifier (benign / suspicious / malicious)
  - Decision engine (allow / sanitize / block)
  - Prompt sanitizer (LOW / MEDIUM / HIGH levels)
- `POST /api/v1/guard/scan` endpoint
- **RAG Intelligence module** — FAISS vector store + LangChain 0.2 retrieval chain
- `POST /api/v1/rag/query` endpoint
- Provider-agnostic LLM client (OpenAI-compatible: works with Ollama, Groq, Together AI, vLLM …)
- React 18 + TypeScript frontend (Dashboard, AI Systems, Classification, Documents)
- Docker Compose setup
- Kubernetes deployment & HPA configs
- Colab-ready notebook for fine-tuning the Guard classifier

### Known Limitations
- RAG knowledge base is empty by default — needs regulatory documents ingested
- No audit log for Guard decisions yet
- Stripe billing wired up but not activated
- Frontend pages for Guard and RAG not yet built
