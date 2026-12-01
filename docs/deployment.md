# AegisAI Deployment Guide

## Table of Contents
- [Architecture](#architecture)
- [Environment Variables](#environment-variables)
- [Deployment Recipes](#deployment-recipes)
- [Production Checklist](#production-checklist)
- [Upgrades](#upgrades)

## Architecture

AegisAI is a full-stack AI compliance monitoring system with the following components:

### Backend
- **Framework**: FastAPI (Python)
- **Main Service**: Runs on port 8000
- **Health Check**: `/health` endpoint for monitoring
- **Features**: Authentication, compliance monitoring, RAG system, guard functionality

### Frontend
- **Framework**: React with Vite
- **Build Tool**: Vite
- **Environment Variables**: `VITE_API_BASE_URL`, `CORS_ORIGINS`, `FRONTEND_URL`
- **Features**: User interface for compliance monitoring, system configuration

### Database
- **Primary Database**: PostgreSQL
- **Purpose**: Stores user data, AI system configurations, compliance snapshots, audit logs
- **Migration Tool**: Alembic
- **Configuration**: Located in `backend/alembic.ini`

### Cache
- **Technology**: Redis
- **Purpose**: Session management, caching, rate limiting

### AI/ML Components
- **LLM Provider**: Configurable (default: OpenAI GPT-4o-mini)
- **Embeddings Provider**: Configurable
- **Models**: Microsoft DeBERTa-v3-small for classification
- **Storage**: Model weights cached in `/app/models`

### Vector Storage
- **Technology**: FAISS
- **Purpose**: Vector similarity search for RAG
- **Storage Location**: `/app/faiss_index`
- **Index Signing**: Requires re-signing when encryption keys change

### File Storage
- **Purpose**: Stores uploaded documents and RAG documents
- **Location**: `/app/rag_documents`

### ML Tracking
- **Technology**: MLflow
- **Purpose**: Experiment tracking and model management
- **Storage Location**: `/app/mlruns`

## Environment Variables

### Required Variables

| Variable | Description | Default | Production Value |
|----------|-------------|---------|------------------|
| `DATABASE_URL` | PostgreSQL connection string | - | Connection string with credentials |
| `REDIS_URL` | Redis connection string | - | Connection string with credentials |
| `SECRET_KEY` | JWT secret key | - | Strong, randomly generated secret |
| `LLM_API_KEY` | API key for LLM provider | - | Provider-specific API key |
| `LLM_MODEL` | LLM model to use | `gpt-4o-mini` | Provider-specific model name |
| `HF_HOME` | HuggingFace cache directory | `/app/models` | Path to model storage |
| `FAISS_INDEX_PATH` | Path to FAISS index | `/app/faiss_index` | Path to vector index |

### Optional Variables

| Variable | Description | Default | Production Value |
|----------|-------------|---------|------------------|
| `DEBUG` | Debug mode | `false` | `false` |
| `APP_NAME` | Application name | `AegisAI` | `AegisAI` |
| `API_V1_PREFIX` | API prefix | `/api/v1` | `/api/v1` |
| `GUARD_SANITIZATION_LEVEL` | Guard sanitization level | `medium` | `medium` or `high` |
| `GUARD_MAX_PROMPT_LENGTH` | Maximum prompt length | `2000` | `2000` or higher |
| `RAG_CHUNK_SIZE` | RAG chunk size | `1000` | `1000` or higher |
| `RAG_CHUNK_OVERLAP` | RAG chunk overlap | `200` | `200` or higher |

### Frontend-Specific Variables

| Variable | Description | Default | Production Value |
|----------|-------------|---------|------------------|
| `VITE_API_BASE_URL` | Backend API base URL | - | Full URL to backend API |
| `CORS_ORIGINS` | Allowed CORS origins | - | Comma-separated list of origins |
| `FRONTEND_URL` | Frontend URL | - | URL where frontend is hosted |

## Deployment Recipes

### Single VM with Production Compose

1. Set up a VM with Docker and Docker Compose
2. Clone the repository
3. Create a `.env` file with production values
4. Run:
   ```bash
   docker-compose -f docker-compose.prod.yml up -d
   ```

### Kubernetes Deployment

1. Set up a Kubernetes cluster
2. Apply the configuration:
   ```bash
   kubectl apply -f infra/deployment.yaml
   kubectl apply -f infra/configmap.yaml
   kubectl apply -f infra/secrets.yaml
   kubectl apply -f infra/pvcs.yaml
   ```
3. Verify deployment:
   ```bash
   kubectl get pods -l app=aegisai-backend
   kubectl logs deployment/aegisai-backend
   ```

### Frontend on Static Host with API Elsewhere

1. Deploy the frontend to a static host (e.g., Vercel, Netlify, S3)
2. Set environment variables:
   - `VITE_API_BASE_URL`: URL to your backend API
   - `CORS_ORIGINS`: Your frontend URL
   - `FRONTEND_URL`: Your frontend URL
3. Configure your backend to allow CORS for your frontend URL
4. Set up SPA rewrites if needed (see issue #912)

## Production Checklist

### HTTPS
- [ ] Configure HTTPS for all services
- [ ] Use valid TLS certificates
- [ ] Redirect HTTP to HTTPS
- [ ] Configure HSTS headers

### Secrets
- [ ] Store secrets in a secure secrets manager
- [ ] Use environment variables for secrets
- [ ] Never commit secrets to version control
- [ ] Rotate secrets regularly
- [ ] Use strong, randomly generated secrets

### Backups
- [ ] Regular PostgreSQL backups
- [ ] Backup FAISS indexes
- [ ] Backup uploaded documents
- [ ] Test backup restoration
- [ ] Store backups in a secure, offsite location

### Logging
- [ ] Configure structured logging
- [ ] Set up log shipping (e.g., ELK Stack, Splunk)
- [ ] Monitor logs for errors and security events
- [ ] Retain logs for the required period

### Monitoring
- [ ] Set up metrics collection (`/metrics` endpoint)
- [ ] Monitor resource usage (CPU, memory, disk)
- [ ] Set up alerts for critical issues
- [ ] Monitor application health checks

### Rate Limits
- [ ] Configure API rate limiting
- [ ] Set reasonable limits for different endpoints
- [ ] Monitor for abuse
- [ ] Implement IP-based rate limiting

### Security
- [ ] Use non-root user for containers
- [ ] Implement read-only root filesystem
- [ ] Drop unnecessary capabilities
- [ ] Configure network policies
- [ ] Implement proper authentication and authorization

## Upgrades

### Database Migrations
1. Backup your database
2. Run migrations:
   ```bash
   cd backend
   alembic upgrade head
   ```
3. Verify that the application works correctly

### FAISS Index Re-signing
When encryption keys change, FAISS indexes need to be re-signed:

1. Run the re-signing script:
   ```bash
   python scripts/sign_faiss_indexes.py
   ```
2. Verify that the RAG functionality works correctly

### Model Updates
1. Update the model version in your configuration
2. Clear the model cache if needed:
   ```bash
   rm -rf /app/models/*
   ```
3. Restart the backend service to trigger model download

### Backend Updates
1. Pull the latest code
2. Build a new Docker image:
   ```bash
   docker build -t aegisai-backend:latest backend/
   ```
3. Deploy the new image

### Frontend Updates
1. Pull the latest code
2. Build the frontend:
   ```bash
   cd frontend
   npm install
   npm run build
   ```
3. Deploy the built assets to your static host

### Rollback Plan
1. Keep previous versions of images and builds
2. Document the rollback procedure for each component
3. Test rollback procedures in a staging environment
