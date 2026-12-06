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
2. Click **New → Blueprint** and connect the `SdSarthak/AegisAI` repository, branch `main`. Render reads `render.yaml` and shows one service, `aegisai-api`.
3. Fill in the two values it asks for: `DATABASE_URL` (the Neon string) and `LLM_API_KEY` (the Groq key). `SECRET_KEY` is generated for you. Click **Apply**.
4. The first build takes about 10 minutes. The service URL is shown at the top of its page, usually `https://aegisai-api.onrender.com` (Render adds a suffix if the name is taken).
5. Check that `https://<service-url>/health` returns `"status": "healthy"`. Tables are created on the first start.

Never change `SECRET_KEY` after the first deploy. Doing so logs everyone out, and the FAISS indexes it signed stop loading.

### 3. Frontend on Vercel

In the Vercel project settings:

1. **General → Root Directory:** `frontend`.
2. **Environment Variables:** add `VITE_API_BASE_URL` = `https://<service-url>/api/v1` for **Production**.
3. **Redeploy** the latest production deployment. Vite bakes the value in at build time.
4. Optional: set **Git → Production Branch** to `prod`, so the frontend and backend release together.

The site's origin must match `FRONTEND_URL` and `CORS_ORIGINS` in `render.yaml`. If you use another domain, change both there.

## Limits of the free setup

- **Sleep.** The backend sleeps after 15 minutes without traffic, and the next request takes about a minute to wake it.
- **Disk.** The disk is temporary. Uploaded RAG documents and their indexes disappear on restart or redeploy. Accounts and everything else live in Neon and persist.
- **512 MB of memory.** Guard uses its rule-based detection; a fine-tuned PyTorch Guard model would not fit. Embeddings use a small ONNX model for the same reason.
- **Quotas.** Render's free plan includes 750 instance hours a month for the whole workspace. Groq limits requests per minute and per day, and Neon limits storage and compute hours. Check each provider's current limits.

## Troubleshooting

| Symptom | Fix |
|---|---|
| The browser console shows a CORS error | `CORS_ORIGINS` in `render.yaml` (or the service's environment in Render) must contain the site's exact origin. |
| Login calls `/api/v1/...` on vercel.app and gets 404 | `VITE_API_BASE_URL` is missing in Vercel, or the site wasn't redeployed after you set it. |
| Refreshing a page like `/dashboard` gives 404 | The Vercel Root Directory isn't `frontend`, so `frontend/vercel.json` isn't used. |
| The first request after a while is slow or fails | The service was asleep. Wait a minute and retry. |
| The deploy fails with "Out of memory (used over 512Mi)" | Something loaded PyTorch: a fine-tuned Guard model, or `EMBEDDING_PROVIDER` set to something other than `huggingface`. |
| The backend exits at startup | Read the service's **Logs** in Render. A missing `DATABASE_URL` or a wrong password is the usual cause. |
