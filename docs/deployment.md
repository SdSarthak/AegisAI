# Deploying AegisAI for free

The hosted setup uses only free tiers, and none of them needs a credit card.

| Piece | Service | Notes |
|---|---|---|
| Frontend | Vercel (Hobby) | Builds `frontend/` on every push. |
| Backend | Hugging Face Spaces (Docker, free CPU) | One Space per environment, deployed by GitHub Actions. Redis runs inside the Space. |
| Database | Neon Postgres | One Neon project; one Neon branch per environment. |
| LLM | Groq | Any OpenAI-compatible provider works. |
| Embeddings (RAG) | Local CPU model inside the Space | `EMBEDDING_PROVIDER=huggingface`; no key. |

## Branches and environments

| Git branch | Environment | Backend Space | Frontend (Vercel) | How code gets there |
|---|---|---|---|---|
| `main` | dev | `<hf-user>/aegisai-api-dev` | Preview deployment of `main` | Every merged PR |
| `staging` | staging | `<hf-user>/aegisai-api-staging` | Preview deployment of `staging` | PR `main` → `staging` |
| `prod` | production | `<hf-user>/aegisai-api` | Production deployment | PR `staging` → `prod` |

Contributors keep opening PRs against `main`. Only maintainers merge into `staging` and `prod`.

To release: open a PR from `main` into `staging`, merge it, and check the staging site. Then open a PR from `staging` into `prod` and merge it. Each merge runs [`deploy-backend.yml`](../.github/workflows/deploy-backend.yml) for that branch, and Vercel rebuilds the frontend.

## One-time setup

### 1. Accounts and keys

1. **Neon** (neon.tech): create a project. It starts with one branch; it holds production. Add two more branches named `staging` and `dev`. For each branch, open **Connect** and copy the connection string. It looks like `postgresql://…neon.tech/neondb?sslmode=require`.
2. **Groq** (console.groq.com): create an API key.
3. **Hugging Face** (huggingface.co): create an account. Under **Settings → Access Tokens**, create a token with **Write** access. You don't need to create the Spaces; the workflow does that.

### 2. GitHub secrets and variables

The deploy reads repository-level values for everything that is shared, and GitHub environments (`dev`, `staging`, `production`) for everything that differs. Using the `gh` CLI (each `secret set` prompts for the value, so it stays out of your shell history):

```bash
REPO=SdSarthak/AegisAI
gh secret set HF_TOKEN --repo $REPO        # Hugging Face write token
gh secret set LLM_API_KEY --repo $REPO     # Groq key

for e in dev staging production; do
  gh secret set DATABASE_URL --env $e --repo $REPO   # that environment's Neon URL
  openssl rand -hex 32 | gh secret set SECRET_KEY --env $e --repo $REPO
done

# The site that may call each API (CORS). Use the Vercel URLs from step 3.
gh variable set FRONTEND_URL --env production --repo $REPO --body https://aegis-ai-sigma-seven.vercel.app
gh variable set FRONTEND_URL --env staging --repo $REPO --body https://<vercel-staging-url>
gh variable set FRONTEND_URL --env dev --repo $REPO --body https://<vercel-main-url>
```

Or use **Settings → Environments** in the GitHub UI.

Optional variables (repository or environment level):
- `LLM_BASE_URL`: defaults to `https://api.groq.com/openai/v1`.
- `LLM_MODEL`: defaults to `llama-3.3-70b-versatile`.
- `HF_SPACE_NAME`: overrides the Space name.

Never change `SECRET_KEY` after the first deploy. Doing so logs everyone out, and the FAISS indexes it signed stop loading.

### 3. Vercel

In the Vercel project settings:

1. **General → Root Directory:** `frontend`.
2. **Git → Production Branch:** `prod`. Pushes to `main` and `staging` then create preview deployments. Each branch keeps a stable URL like `https://<project>-git-staging-<team>.vercel.app`. Put these URLs in the `FRONTEND_URL` variables above.
3. **Environment Variables:** add `VITE_API_BASE_URL` three times:

   | Value | Environment |
   |---|---|
   | `https://<hf-user>-aegisai-api.hf.space/api/v1` | Production |
   | `https://<hf-user>-aegisai-api-staging.hf.space/api/v1` | Preview, branch `staging` |
   | `https://<hf-user>-aegisai-api-dev.hf.space/api/v1` | Preview, branch `main` |

   Vite bakes the value in at build time. After changing it, redeploy.

Vercel puts preview deployments behind a Vercel login by default (**Deployment Protection**). That is fine for dev and staging. Turn it off only if outsiders need to see them.

### 4. First deploy

Run **Actions → Deploy backend → Run workflow** on `main`, `staging` and `prod`. Or merge something that touches `backend/`. The job creates the Space and sets its secrets. The Space then builds the image, which takes about 10–15 minutes the first time. Watch the build under the Space's **Logs** tab.

When `https://<hf-user>-aegisai-api-dev.hf.space/health` returns `"status": "healthy"`, open the frontend and register an account. Tables are created on the first start.

## Limits of the free setup

- **The Space sleeps** after about 48 hours without traffic. The next visit wakes it, which takes a minute or two.
- **The Space disk is temporary.** Uploaded RAG documents and their indexes disappear when the Space restarts or redeploys. Accounts, AI systems and everything else live in Neon and persist.
- **One container per environment.** Rate limits, the scheduler and FAISS assume a single replica; see #1760 before scaling out.
- **Quotas.** Groq limits requests per minute and per day. Neon limits storage and compute hours. Vercel Hobby is for non-commercial use. Check each provider's current limits.

## Troubleshooting

| Symptom | Fix |
|---|---|
| The workflow says "HF_TOKEN or this environment's DATABASE_URL is not set" | Add the `HF_TOKEN` repository secret, or `DATABASE_URL` in that GitHub environment. Environments without one are skipped, so you can set up production first and dev/staging later. |
| The workflow fails with "`SECRET_KEY` is not set" | Add `SECRET_KEY` to that GitHub environment. |
| The browser console shows a CORS error | `FRONTEND_URL` for that environment must match the site's origin exactly. Redeploy after changing it. |
| Login reaches `/api/v1/...` on vercel.app and gets 404 | `VITE_API_BASE_URL` is missing for that Vercel environment, or the site wasn't redeployed after setting it. |
| Refreshing a page like `/dashboard` gives 404 | The Vercel Root Directory isn't `frontend`, so `frontend/vercel.json` isn't used. |
| The Space shows "Runtime error" | Read the Space's **Logs**. A missing or invalid secret makes the backend exit at startup. |

## Deploying from a fork

The workflow only runs in `SdSarthak/AegisAI`. In a fork, change the `github.repository` check in `.github/workflows/deploy-backend.yml`. Also change `AEGIS_REPO` in `deploy/huggingface-space/Dockerfile` so the Space builds your code.
