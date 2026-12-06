# Deploying AegisAI for free

The hosted setup uses only free tiers, and none of them needs a credit card.

| Piece | Service | Notes |
|---|---|---|
| Frontend | Vercel (Hobby) | Builds `frontend/` on every push. |
| Backend | Render free web service | Defined in [`render.yaml`](../render.yaml). Has 512 MB RAM and sleeps after 15 minutes without traffic. Redis runs inside the container. |
| Database | Neon Postgres | Use the AWS US East (N. Virginia) region, next to the Render service. |
| LLM | Groq | Any OpenAI-compatible provider works. |
| Embeddings (RAG) | Small ONNX model inside the backend | `EMBEDDING_PROVIDER=huggingface`; no key. |

## Branches

| Git branch | Purpose | Hosted? |
|---|---|---|
| `main` | Development. Every contributor PR lands here. | No |
| `staging` | Release candidate. Promote with a PR from `main` into `staging`. | Not yet |
| `prod` | Production. Promote with a PR from `staging` (or `main`) into `prod`. | Yes. Render deploys every push that touches `backend/`, and Vercel serves the frontend. |

Contributors keep opening PRs against `main`. Only maintainers merge into `staging` and `prod`.

To host staging too, add a second service to `render.yaml` with `branch: staging`. Give it its own Neon branch as `DATABASE_URL`.

## One-time setup

### 1. Database and LLM

1. **Neon** (neon.tech): create a project in **AWS US East 1 (N. Virginia)**. Click **Connect**, then use the copy button next to `DATABASE_URL`. The copied string includes the password; the one shown on screen hides it. Use the direct string, not the `-pooler` one.
2. **Groq** (console.groq.com/keys): create an API key.

### 2. Backend on Render

1. Sign in at render.com with GitHub. No card is needed for the free plan.
2. Click **New → Blueprint** and connect the `SdSarthak/AegisAI` repository, branch `main`. Render reads `render.yaml` and shows one service, `aegisai-api-prod`.
3. Fill in the two values it asks for: `DATABASE_URL` (the Neon string) and `LLM_API_KEY` (the Groq key). `SECRET_KEY` is generated for you. Click **Apply**.
4. The first build takes about 10 minutes. The service URL is shown at the top of its page. It should be `https://aegisai-api-prod.onrender.com`, the address `frontend/vercel.json` forwards to. If Render shows a different one, change both URLs in `frontend/vercel.json` to match. Don't use `https://aegisai-api.onrender.com`: it belongs to another project.
5. Check that `https://aegisai-api-prod.onrender.com/health` returns `"status": "healthy"`. Tables are created on the first start.

Never change `SECRET_KEY` after the first deploy. Doing so logs everyone out, and the FAISS indexes it signed stop loading.

### 3. Frontend on Vercel

`frontend/vercel.json` forwards `/api/*` and `/health` to the Render service. The browser only ever talks to the Vercel site, so there is no API URL to configure and no CORS to set up. While the backend wakes from sleep, Vercel waits up to 120 seconds for it.

The hosted site is https://aegis-ai-two-indol.vercel.app. To set up a Vercel project:

1. **Add New → Project**, and import `SdSarthak/AegisAI`. Vercel lists the apps it finds in the repository. Click **Import single project** next to `frontend`, not **Services**: the backend runs on Render.
2. Check that **Root Directory** is `frontend` and the preset is **Vite**. Add no environment variables, then click **Deploy**.
3. **Settings → Environments → Production → Branch Tracking:** enter `prod` and save, so the frontend and backend release together. Vercel only accepts a branch it has deployed. If it says "No deployments found", push to `prod` first, or use **Deployments → Create Deployment** with `prod`.
4. Put the site's production domain into `FRONTEND_URL` and `CORS_ORIGINS` in `render.yaml`.

Leave `VITE_API_BASE_URL` unset. When it is set, the browser calls that URL directly instead of going through the forwarding.

`FRONTEND_URL` is where the backend sends people back to after Google or GitHub sign-in. `CORS_ORIGINS` only matters if `VITE_API_BASE_URL` is set.

## Password resets

Users can reset their own password by email once `RESEND_API_KEY` and `EMAIL_FROM` are set on the backend (a [Resend](https://resend.com) API key and a sender address on a domain verified there). Reset links go to `{FRONTEND_URL}/reset-password` and work for 30 minutes.

Until then, the "Forgot password?" page tells people to ask the administrator. To reset a password yourself, run this from `backend/` with the backend's environment variables set (`DATABASE_URL` pointing at the Neon database, at least):

```bash
python -m scripts.reset_password user@example.com             # asks for the new password
python -m scripts.reset_password user@example.com --generate  # prints a random strong one
```

Either way, every session that user had open is signed out.

## Limits of the free setup

- **Sleep.** The backend sleeps after 15 minutes without traffic, and the next request takes about a minute to wake it.
- **Disk.** The disk is temporary and is wiped on every restart, redeploy or sleep. Uploaded RAG documents and each user's search index are also stored in Neon (`rag_document_files`, `rag_user_indexes`) and written back to disk the first time they are needed after a restart. Accounts and everything else live in Neon too.
- **Migrations.** `deploy/render/start.sh` runs `python -m scripts.migrate` before starting the API, and the deploy fails if a migration fails. A database that was created without migration history (by the app's `create_all()`) is first stamped at revision `94e531067ebb`, then upgraded.
- **Built-in regulation index.** The image runs `python -m scripts.build_shared_index` at build time. It embeds the EU AI Act text in `backend/data/regulations/` into a read-only index under `backend/data/shared_index/`, which every user's questions search alongside their own uploads, so "Ask the regulation" answers before anyone uploads a document. Run the same command from `backend/` to get it locally; without it, only uploaded documents are searched.
- **512 MB of memory.** Guard uses its rule-based detection; a fine-tuned PyTorch Guard model would not fit. Embeddings use a small ONNX model for the same reason.
- **Quotas.** Render's free plan includes 750 instance hours a month for the whole workspace. Groq limits requests per minute and per day, and Neon limits storage and compute hours. Check each provider's current limits.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Login on the Vercel site fails with 404 or `ROUTER_EXTERNAL_TARGET_ERROR` | The backend isn't running, or its URL differs from the one in `frontend/vercel.json`. Open `https://<vercel-site>/health`: it should show the backend's health JSON. |
| The browser console shows a CORS error | `VITE_API_BASE_URL` is set in Vercel, so the browser calls the backend directly. Delete it and redeploy, or add the site's exact origin to `CORS_ORIGINS`. |
| Refreshing a page like `/dashboard` gives 404 | The Vercel Root Directory isn't `frontend`, so `frontend/vercel.json` isn't used. |
| The first request after a while is slow or fails | The service was asleep. Wait a minute and retry. |
| The deploy fails with "Out of memory (used over 512Mi)" | Something loaded PyTorch: a fine-tuned Guard model, or `EMBEDDING_PROVIDER` set to something other than `huggingface`. |
| The backend exits at startup | Read the service's **Logs** in Render. A missing `DATABASE_URL` or a wrong password is the usual cause. |
