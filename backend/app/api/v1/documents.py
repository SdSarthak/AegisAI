"""
Document Generation API — compliance document creation, management, and export.

This module provides endpoints for:
  - POST /documents/generate  : Generate AI compliance documents using LLM
  - GET  /documents/           : List all documents for the authenticated user
  - GET  /documents/{id}       : Retrieve a specific document
  - PUT  /documents/{id}       : Update document content (saves a version)
  - PATCH /documents/{id}      : Update title, content or status
  - PATCH /documents/{id}/status : Move a document through review
  - POST /documents/{id}/regenerate : Redraft a document with AI drafting
  - GET  /documents/{id}/versions, /diff : Version history and comparison
  - DELETE /documents/{id}     : Delete a document
  - GET  /documents/{id}/pdf   : Export document as PDF
  - POST /documents/{id}/share : Generate a shareable link for a document

Dependencies:
  - reportlab  : PDF generation
  - SQLAlchemy : ORM session for Document persistence
  - pydantic   : request/response schema validation
  - python-jose: JWT token for document sharing
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status, Query
from jose import jwt, JWTError
from jose.exceptions import ExpiredSignatureError


from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session
from typing import List, Optional
from io import BytesIO
from html import escape as html_escape
from urllib.parse import quote
import difflib
import logging
import re

from app.core.config import settings
from app.core.database import get_db
from app.core.rate_limit import document_generation_rate_limiter
from app.core.security import get_current_user
from app.api.v1.notifications import create_notification
from app.models.notification import NotificationType
from app.models.user import User
from app.models.ai_system import AISystem
from app.models.document import Document, DocumentVersion, DocumentType, DocumentStatus
from app.modules.llm.document_generator import (
    generate_compliance_narrative,
    llm_failure_reason,
    template_banner,
)
from app.modules.llm.llm_client import (
    LLM_FAILURE_ERROR,
    LLM_FAILURE_NOT_CONFIGURED,
    LLM_FAILURE_QUOTA,
)
from app.schemas.document import (
    DocumentCreate,
    DocumentResponse,
    DocumentGenerateRequest,
    DocumentGenerateResponse,
    DocumentRegenerateRequest,
    DocumentStatusUpdateRequest,
    DocumentUpdate,
    DocumentShareResponse,
    SharedDocumentResponse,
    DocumentUpdateRequest,
    DocumentTemplateResponse,
    DocumentVersionResponse,
    DocumentVersionWithContent,
    DocumentDiffResponse,
    DiffHunk,
    DiffHunkLine,
)
from app.schemas.pagination import PaginatedResponse

# PDF generation
from reportlab.lib.pagesizes import letter, A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak
from reportlab.lib.enums import TA_LEFT, TA_CENTER


router = APIRouter()
logger = logging.getLogger(__name__)

# Versions kept per document; older ones are pruned.
MAX_DOCUMENT_VERSIONS = 50
DOCUMENT_GENERATION_WINDOW_SECONDS = 24 * 60 * 60

# Review workflow. Content edits also move reviewed/approved documents back
# to draft, and archived documents are read-only until restored to draft.
ALLOWED_STATUS_TRANSITIONS = {
    DocumentStatus.DRAFT: {DocumentStatus.REVIEWED, DocumentStatus.ARCHIVED},
    DocumentStatus.GENERATED: {DocumentStatus.REVIEWED, DocumentStatus.ARCHIVED},
    DocumentStatus.REVIEWED: {
        DocumentStatus.APPROVED,
        DocumentStatus.DRAFT,
        DocumentStatus.ARCHIVED,
    },
    DocumentStatus.APPROVED: {DocumentStatus.DRAFT, DocumentStatus.ARCHIVED},
    DocumentStatus.ARCHIVED: {DocumentStatus.DRAFT},
}

# Shown to the user when generation saved a template instead of an AI draft.
TEMPLATE_FALLBACK_NOTICES = {
    LLM_FAILURE_QUOTA: (
        "AI drafting is unavailable because today's shared AI quota has been "
        "reached, so this document was saved as a template. Fill in the "
        "bracketed sections, or regenerate it later."
    ),
    LLM_FAILURE_NOT_CONFIGURED: (
        "AI drafting isn't set up on this server, so this document was saved "
        "as a template. Fill in the bracketed sections."
    ),
    LLM_FAILURE_ERROR: (
        "The AI service returned an error, so this document was saved as a "
        "template. Fill in the bracketed sections, or regenerate it later."
    ),
}

# Returned when a regeneration can't reach the AI service.
REGENERATE_FAILURE_DETAILS = {
    LLM_FAILURE_QUOTA: (
        "AI drafting is unavailable because today's shared AI quota has been "
        "reached. Your document was not changed. Try again later."
    ),
    LLM_FAILURE_NOT_CONFIGURED: (
        "AI drafting isn't set up on this server. Your document was not changed."
    ),
    LLM_FAILURE_ERROR: (
        "The AI service returned an error. Your document was not changed. "
        "Try again later."
    ),
}


def _get_owned_document(db: Session, document_id: int, user_id: int) -> Document:
    document = (
        db.query(Document)
        .filter(Document.id == document_id, Document.owner_id == user_id)
        .first()
    )
    if not document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )
    return document


def _ensure_editable(document: Document) -> None:
    if document.status == DocumentStatus.ARCHIVED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Archived documents are read-only. Restore the document to draft before editing it.",
        )


def _next_version(version: Optional[str]) -> str:
    """Bump the minor part of a version label: 1.0 -> 1.1 -> 1.2."""
    parts = (version or "").strip().split(".")
    if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
        return f"{int(parts[0])}.{int(parts[1]) + 1}"
    if len(parts) == 1 and parts[0].isdigit():
        return f"{int(parts[0])}.1"
    return "1.1"


def _prune_versions(db: Session, document_id: int) -> None:
    stale_ids = [
        row.id
        for row in db.query(DocumentVersion.id)
        .filter(DocumentVersion.document_id == document_id)
        .order_by(DocumentVersion.id.desc())
        .offset(MAX_DOCUMENT_VERSIONS)
        .all()
    ]
    if stale_ids:
        db.query(DocumentVersion).filter(DocumentVersion.id.in_(stale_ids)).delete(
            synchronize_session=False
        )


def _save_content_change(
    db: Session, document: Document, new_content: str, reason: str
) -> bool:
    """Replace a document's content, keeping both versions in its history.

    Before overwriting, the previous content is saved as a version unless the
    latest version already holds it. The version number is bumped and the new
    content saved too, so the history ends with the current version and the
    compare page can show the latest change. Returns False when nothing changed.
    """
    old_content = document.content or ""
    if new_content == old_content:
        return False

    latest = (
        db.query(DocumentVersion)
        .filter(DocumentVersion.document_id == document.id)
        .order_by(DocumentVersion.id.desc())
        .first()
    )
    if latest is None or latest.content != old_content:
        db.add(
            DocumentVersion(
                document_id=document.id,
                version_number=document.version or "1.0",
                content=old_content,
                regeneration_reason="Original" if latest is None else "Saved before edit",
            )
        )

    document.version = _next_version(document.version)
    document.content = new_content
    db.add(
        DocumentVersion(
            document_id=document.id,
            version_number=document.version,
            content=new_content,
            regeneration_reason=reason,
        )
    )
    db.flush()
    _prune_versions(db, document.id)
    return True


def _status_after_edit(current: DocumentStatus) -> DocumentStatus:
    if current in (DocumentStatus.REVIEWED, DocumentStatus.APPROVED):
        return DocumentStatus.DRAFT
    return current


def _apply_status_change(document: Document, new_status: DocumentStatus) -> bool:
    """Move a document to ``new_status`` if the workflow allows it."""
    current = document.status or DocumentStatus.DRAFT
    if new_status == current:
        return False
    if new_status not in ALLOWED_STATUS_TRANSITIONS.get(current, set()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A {current.value} document can't be marked {new_status.value}.",
        )
    document.status = new_status
    return True


def _enforce_generation_limit(user_id: int) -> None:
    """Cap AI-drafted documents per user per day; every user shares one LLM quota."""
    limit = settings.DOCUMENT_GENERATION_DAILY_LIMIT
    limited, retry_after = document_generation_rate_limiter.check_and_consume(
        key=f"documents:generate:{user_id}",
        limit=limit,
        window_seconds=DOCUMENT_GENERATION_WINDOW_SECONDS,
        fail_closed=True,
    )
    if limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"You've reached today's limit of {limit} AI-drafted documents. Please try again later.",
            headers={"Retry-After": str(retry_after)},
        )


def _latest_assessment(db: Session, ai_system_id: int):
    from app.models.ai_system import RiskAssessment

    return (
        db.query(RiskAssessment)
        .filter(RiskAssessment.ai_system_id == ai_system_id)
        .order_by(RiskAssessment.assessed_at.desc())
        .first()
    )


def _template_content(template: str, ai_system: AISystem, user: User, reason: str) -> str:
    """Fill a document template, headed by a banner saying AI drafting was unavailable."""
    body = template.format(
        system_name=ai_system.name,
        version=ai_system.version or "1.0",
        use_case=ai_system.use_case or "Not specified",
        sector=ai_system.sector or "Not specified",
        description=ai_system.description or "No description provided",
        risk_level=ai_system.risk_level.value if ai_system.risk_level else "Not assessed",
        date=datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        company_name=user.company_name or "Not specified",
        classification_reasons="See risk assessment details",
        recommendations="Based on risk assessment",
        requirements="See applicable requirements above",
        next_steps="Complete all checklist items",
    )
    return f"{template_banner(reason)}\n\n{body.strip()}\n"


def create_share_token(document_id: int, owner_id: int):
    expire = datetime.now(timezone.utc) + timedelta(
        days=settings.DOCUMENT_SHARE_EXPIRE_DAYS
    )

    payload = {
        "document_id": document_id,
        "owner_id": owner_id,
        "type": "document_share",
        "exp": expire
    }

    share_secret = settings.DOCUMENT_SHARE_SECRET_KEY or settings.SECRET_KEY

    token = jwt.encode(
        payload,
        share_secret,
        algorithm=settings.ALGORITHM
    )

    return token

def _escape_pdf_text(value: str) -> str:
    """Escape user-controlled text before ReportLab Paragraph parses it."""
    return html_escape(value, quote=False)


def _render_inline_markdown(value: str) -> str:
    """Render the small markdown subset supported by PDF export safely."""
    escaped = _escape_pdf_text(value.strip())
    return re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', escaped)


def _safe_pdf_filename(title: str) -> str:
    """Return a header-safe PDF filename derived from a document title."""
    filename = re.sub(r"[\x00-\x1f\x7f]", "", title or "").strip()
    filename = re.sub(r'[/\\:*?"<>|]+', "_", filename)
    filename = re.sub(r"\s+", " ", filename).strip(" ._")

    if not filename:
        filename = "document"

    return f"{filename[:120]}.pdf"


# Document templates for generation
DOCUMENT_TEMPLATES = {
    DocumentType.TECHNICAL_DOCUMENTATION: """
# Technical Documentation - {system_name}

## 1. General Description
**System Name:** {system_name}
**Version:** {version}
**Use Case:** {use_case}
**Sector:** {sector}

## 2. Intended Purpose
{description}

## 3. System Architecture
[Describe the overall architecture, components, and data flow]

## 4. Training Data
- Data sources used
- Data preprocessing steps
- Data quality measures

## 5. Model Information
- Algorithm/model type
- Training methodology
- Performance metrics

## 6. Input/Output Specifications
- Expected inputs
- Output format and interpretation

## 7. Limitations and Risks
- Known limitations
- Identified risks and mitigations

## 8. Human Oversight Measures
- Human-in-the-loop mechanisms
- Override capabilities

## 9. Logging and Monitoring
- What is logged
- Monitoring procedures

---
Generated by EU AI Act Compliance Tool
""",
    DocumentType.RISK_ASSESSMENT: """
# Risk Assessment Report - {system_name}

## Executive Summary
This document presents the risk assessment for {system_name}, an AI system used for {use_case}.

**Risk Level:** {risk_level}
**Assessment Date:** {date}

## 1. System Overview
{description}

## 2. Risk Classification
Based on EU AI Act criteria, this system is classified as **{risk_level}** risk.

### Classification Rationale
{classification_reasons}

## 3. Identified Risks

### 3.1 Data-Related Risks
- [ ] Data quality issues
- [ ] Bias in training data
- [ ] Privacy concerns

### 3.2 Model-Related Risks
- [ ] Accuracy limitations
- [ ] Robustness issues
- [ ] Explainability gaps

### 3.3 Deployment Risks
- [ ] Misuse potential
- [ ] Human oversight gaps
- [ ] Integration risks

## 4. Mitigation Measures
{recommendations}

## 5. Compliance Requirements
{requirements}

## 6. Next Steps
{next_steps}

---
Generated by EU AI Act Compliance Tool
""",
    DocumentType.CONFORMITY_DECLARATION: """
# EU Declaration of Conformity

## AI System Identification
**System Name:** {system_name}
**Version:** {version}
**Manufacturer/Provider:** {company_name}

## Declaration
We hereby declare that the AI system identified above has been designed and developed in conformity with the requirements of Regulation (EU) 2024/1689 (EU AI Act).

## Applicable Requirements
The following requirements have been addressed:

- [ ] Article 9 - Risk Management System
- [ ] Article 10 - Data and Data Governance
- [ ] Article 11 - Technical Documentation
- [ ] Article 12 - Record-keeping
- [ ] Article 13 - Transparency and Information
- [ ] Article 14 - Human Oversight
- [ ] Article 15 - Accuracy, Robustness, Cybersecurity

## Conformity Assessment
**Assessment Type:** Internal control (Annex VI)
**Date of Assessment:** {date}

## Responsible Person
**Name:** _______________
**Title:** _______________
**Date:** _______________
**Signature:** _______________

---
Generated by EU AI Act Compliance Tool
""",
    DocumentType.DATA_GOVERNANCE: """
# Data Governance Policy - {system_name}

## 1. Policy Scope
This policy defines data governance controls for {system_name}, an AI system used for {use_case} in the {sector} sector.

**System Version:** {version}
**Provider:** {company_name}
**Policy Date:** {date}

## 2. EU AI Act Article 10 Alignment
This policy supports data and data governance obligations under Article 10 of Regulation (EU) 2024/1689.

## 3. Data Quality Controls
- [ ] Define acceptance criteria for training, validation, and testing data
- [ ] Check datasets for completeness, accuracy, relevance, and representativeness
- [ ] Document known data gaps, limitations, and quality risks
- [ ] Review data quality before every material model or system update

## 4. Data Provenance and Lineage
- [ ] Record each dataset source, collection method, and lawful basis for use
- [ ] Maintain dataset version history and transformation records
- [ ] Track synthetic, inferred, or third-party data separately
- [ ] Keep evidence of data licenses, permissions, and provider assurances

## 5. Bias and Representativeness Review
- [ ] Assess whether datasets represent the intended user groups and operating context
- [ ] Identify potential bias across protected or sensitive characteristics
- [ ] Define mitigation steps for detected imbalance or discriminatory outcomes
- [ ] Reassess representativeness after deployment drift or scope changes

## 6. Retention and Disposal
- [ ] Define retention periods for source datasets, derived datasets, model inputs, and logs
- [ ] Restrict retention to documented compliance, safety, and audit needs
- [ ] Apply secure deletion or anonymization when data is no longer required
- [ ] Review retention schedules at least annually

## 7. Ownership and Review
The provider is responsible for maintaining this policy, reviewing it after significant system changes, and preserving evidence for competent authorities.

---
Generated by EU AI Act Compliance Tool
""",
    DocumentType.TRANSPARENCY_NOTICE: """
# Transparency Notice - {system_name}

## 1. Notice Purpose
This notice provides user-facing disclosure for {system_name}, an AI system used for {use_case} in the {sector} sector.

**Provider:** {company_name}
**System Version:** {version}
**Notice Date:** {date}

## 2. EU AI Act Article 50 Disclosure
This notice supports transparency obligations for limited risk AI systems under Article 50 of Regulation (EU) 2024/1689.

## 3. AI System Disclosure
Users should be informed when they are interacting with, or receiving outputs from, this AI system unless the AI nature is obvious from the context.

Suggested disclosure:
> You are interacting with an AI-enabled system. Its outputs may be automated and should be reviewed before being used for important decisions.

## 4. Intended Use
{description}

## 5. User Instructions
- Review AI-generated outputs before relying on them
- Do not provide unnecessary personal, confidential, or sensitive information
- Use the system only for its intended purpose
- Escalate unclear, harmful, or unexpected outputs to the provider contact

## 6. Limitations
- The system may produce incomplete, inaccurate, or context-dependent outputs
- Performance may vary across user groups, input quality, or deployment conditions
- Human review may be required for consequential or high-impact use cases

## 7. Contact and Feedback
Provider: {company_name}

Users may report concerns, request clarification, or provide feedback through the provider's established support channel.

---
Generated by EU AI Act Compliance Tool
""",
    DocumentType.HUMAN_OVERSIGHT_PLAN: """
# Human Oversight Plan - {system_name}

## 1. Plan Scope
This plan defines human oversight measures for {system_name}, an AI system used for {use_case} in the {sector} sector.

**System Version:** {version}
**Provider:** {company_name}
**Plan Date:** {date}

## 2. EU AI Act Article 14 Alignment
This plan supports human oversight obligations under Article 14 of Regulation (EU) 2024/1689.

## 3. Oversight Objectives
- [ ] Ensure assigned personnel can understand the system's intended purpose and limitations
- [ ] Enable effective monitoring of system operation and outputs
- [ ] Define when human review, escalation, or intervention is required
- [ ] Preserve accountability for decisions supported by the AI system

## 4. Human Roles and Responsibilities
- Oversight owner: responsible for maintaining this plan and reviewing oversight evidence
- Operational reviewer: responsible for routine output checks and exception handling
- Escalation contact: responsible for high-risk, harmful, or uncertain outcomes

## 5. Intervention and Override Controls
- [ ] Define conditions for pausing, overriding, or rejecting system outputs
- [ ] Maintain clear escalation paths for unexpected or harmful behavior
- [ ] Record intervention decisions, rationale, and follow-up actions
- [ ] Review recurring interventions for model or process improvement

## 6. Monitoring and Review Cadence
- [ ] Review sampled outputs at a documented frequency
- [ ] Monitor performance, drift, incident reports, and user feedback
- [ ] Reassess oversight controls after material system or use-case changes
- [ ] Preserve evidence for audits and competent authority requests

## 7. Training and Competence
Personnel responsible for oversight should receive training on the system purpose, limitations, expected outputs, escalation criteria, and override procedures.

---
Generated by EU AI Act Compliance Tool
""",
}


@router.post("/", response_model=DocumentResponse, status_code=status.HTTP_201_CREATED)
def create_document(
    doc_data: DocumentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a new document for the authenticated user."""
    if doc_data.ai_system_id is not None:
        ai_system = (
            db.query(AISystem)
            .filter(
                AISystem.id == doc_data.ai_system_id,
                AISystem.owner_id == current_user.id,
            )
            .first()
        )
        if not ai_system:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="AI system not found",
            )

    document = Document(
        owner_id=current_user.id,
        title=doc_data.title,
        document_type=doc_data.document_type,
        ai_system_id=doc_data.ai_system_id,
        content=doc_data.content,
    )
    db.add(document)
    db.commit()
    db.refresh(document)
    return document


@router.get("/", response_model=PaginatedResponse[DocumentResponse])
def list_documents(
    skip: int = Query(0, ge=0, description="Items to skip"),
    limit: int = Query(50, ge=1, le=100, description="Items per page"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """List the current user's documents with pagination."""
    base_query = db.query(Document).filter(Document.owner_id == current_user.id)
    total = base_query.count()

    documents = base_query.offset(skip).limit(limit).all()
    return PaginatedResponse(items=documents, total=total, skip=skip, limit=limit)


@router.get("/share/{token}", response_model=SharedDocumentResponse)
def get_shared_document(
    token: str,
    db: Session = Depends(get_db)
):
    """Access shared document without authentication."""

    share_secret = settings.DOCUMENT_SHARE_SECRET_KEY or settings.SECRET_KEY

    try:
        payload = jwt.decode(
            token,
            share_secret,
            algorithms=[settings.ALGORITHM]
        )

    except ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Share link expired"
        )

    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid share token"
        )

    if payload.get("type") != "document_share":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token type"
        )

    document_id = payload.get("document_id")
    token_owner_id = payload.get("owner_id")

    if not document_id or token_owner_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid token payload"
        )

    document = db.query(Document).filter(
        Document.id == document_id
    ).first()

    if not document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found"
        )

    if hasattr(document, "is_deleted") and document.is_deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Share link revoked"
        )

    if document.owner_id != token_owner_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Share link revoked"
        )

    return document

@router.post(
    "/{document_id}/share",
    response_model=DocumentShareResponse
)
def share_document(
    document_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Generate share link for a document."""

    document = db.query(Document).filter(
        Document.id == document_id,
        Document.owner_id == current_user.id
    ).first()

    if not document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found"
        )

    token = create_share_token(document.id, current_user.id)

    return {
        "share_url": f"/api/v1/documents/share/{token}",
        "expires_in_days": settings.DOCUMENT_SHARE_EXPIRE_DAYS
    }
@router.get("/templates", response_model=List[DocumentTemplateResponse])
def list_document_templates(
    current_user: User = Depends(get_current_user),
):
    """List available document templates for generation."""
    descriptions = {
        DocumentType.TECHNICAL_DOCUMENTATION: "Generate technical documentation for an AI system.",
        DocumentType.RISK_ASSESSMENT: "Generate a risk assessment report for an AI system.",
        DocumentType.CONFORMITY_DECLARATION: "Generate an EU declaration of conformity for an AI system.",
        DocumentType.DATA_GOVERNANCE: "Generate a data governance policy covering quality, provenance, and retention controls.",
        DocumentType.TRANSPARENCY_NOTICE: "Generate a user-facing transparency notice for limited risk AI systems.",
        DocumentType.HUMAN_OVERSIGHT_PLAN: "Generate a human oversight plan covering review, intervention, and escalation controls.",
    }

    return [
        DocumentTemplateResponse(
            type=document_type,
            name=document_type.value.replace("_", " ").title(),
            description=descriptions[document_type],
        )
        for document_type in DOCUMENT_TEMPLATES.keys()
    ]


@router.get("/{document_id}", response_model=DocumentResponse)
def get_document(
    document_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return a single document owned by the current user."""
    document = (
        db.query(Document)
        .filter(Document.id == document_id, Document.owner_id == current_user.id)
        .first()
    )

    if not document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )
    return document

@router.get("/{document_id}/versions", response_model=list[DocumentVersionResponse])
def list_document_versions(
    document_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List all versions of a document."""
    doc = db.query(Document).filter(
        Document.id == document_id,
        Document.owner_id == current_user.id
    ).first()
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    return db.query(DocumentVersion).filter(
        DocumentVersion.document_id == document_id
    ).order_by(DocumentVersion.created_at.asc(), DocumentVersion.id.asc()).all()


@router.get("/{document_id}/diff", response_model=DocumentDiffResponse)
def get_document_diff(
    document_id: int,
    v1: int = Query(..., description="First version ID"),
    v2: int = Query(..., description="Second version ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Compare two versions of a document and return a structured diff."""
    doc = db.query(Document).filter(
        Document.id == document_id,
        Document.owner_id == current_user.id
    ).first()
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)

    ver1 = db.query(DocumentVersion).filter(
        DocumentVersion.id == v1,
        DocumentVersion.document_id == document_id,
    ).first()
    ver2 = db.query(DocumentVersion).filter(
        DocumentVersion.id == v2,
        DocumentVersion.document_id == document_id,
    ).first()

    if not ver1 or not ver2:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Version not found")

    lines1 = ver1.content.splitlines(keepends=True)
    lines2 = ver2.content.splitlines(keepends=True)

    diff = difflib.unified_diff(
        lines1, lines2,
        fromfile=f'v{ver1.version_number}',
        tofile=f'v{ver2.version_number}',
        n=3,
    )

    hunks = _parse_unified_diff(list(diff))

    return DocumentDiffResponse(
        v1=DocumentVersionWithContent(
            id=ver1.id,
            document_id=ver1.document_id,
            version_number=ver1.version_number,
            content=ver1.content,
            created_at=ver1.created_at,
            regeneration_reason=ver1.regeneration_reason,
        ),
        v2=DocumentVersionWithContent(
            id=ver2.id,
            document_id=ver2.document_id,
            version_number=ver2.version_number,
            content=ver2.content,
            created_at=ver2.created_at,
            regeneration_reason=ver2.regeneration_reason,
        ),
        hunks=hunks,
    )


def _parse_unified_diff(diff_lines: list[str]) -> list[DiffHunk]:
    """Parse unified diff output into a structured list of hunks."""
    hunks: list[DiffHunk] = []
    current_hunk = None

    for line in diff_lines:
        if line.startswith('---') or line.startswith('+++'):
            continue
        if line.startswith('@@'):
            if current_hunk is not None:
                hunks.append(current_hunk)
            match = re.match(r'@@ -(\d+),?(\d*) \+(\d+),?(\d*) @@', line)
            if match:
                current_hunk = DiffHunk(
                    old_start=int(match.group(1)),
                    old_count=int(match.group(2)) if match.group(2) else 1,
                    new_start=int(match.group(3)),
                    new_count=int(match.group(4)) if match.group(4) else 1,
                    lines=[],
                )
            continue
        if current_hunk is not None:
            if line.startswith(' '):
                current_hunk.lines.append(DiffHunkLine(type="context", content=line[1:]))
            elif line.startswith('+'):
                current_hunk.lines.append(DiffHunkLine(type="added", content=line[1:]))
            elif line.startswith('-'):
                current_hunk.lines.append(DiffHunkLine(type="removed", content=line[1:]))

    if current_hunk is not None:
        hunks.append(current_hunk)

    return hunks


@router.put("/{document_id}", response_model=DocumentResponse)
def update_document(
    document_id: int,
    body: DocumentUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Update a document's content, saving the change in its version history.

    Unchanged content is a no-op. Editing a reviewed or approved document
    moves it back to draft.
    """
    document = _get_owned_document(db, document_id, current_user.id)
    _ensure_editable(document)

    if _save_content_change(db, document, body.content, reason="Edited"):
        document.status = _status_after_edit(document.status)
        db.commit()
        db.refresh(document)

    return document


@router.patch("/{document_id}", response_model=DocumentResponse)
def patch_document(
    document_id: int,
    body: DocumentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Update a document's title, content and/or status.

    Content changes are versioned like PUT; a status change follows the same
    rules as PATCH /{id}/status and is applied after any content change.
    """
    document = _get_owned_document(db, document_id, current_user.id)
    changed = False

    if body.title is not None or body.content is not None:
        _ensure_editable(document)
    if body.title is not None and body.title != document.title:
        document.title = body.title
        changed = True
    if body.content is not None and _save_content_change(
        db, document, body.content, reason="Edited"
    ):
        document.status = _status_after_edit(document.status)
        changed = True
    if body.status is not None and _apply_status_change(document, body.status):
        changed = True

    if changed:
        db.commit()
        db.refresh(document)
    return document


@router.patch("/{document_id}/status", response_model=DocumentResponse)
def update_document_status(
    document_id: int,
    body: DocumentStatusUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Move a document through review.

    draft/generated -> reviewed -> approved; reviewed/approved -> draft;
    any -> archived; archived -> draft (restore). Anything else is a 400.
    Setting the current status again is a no-op.
    """
    document = _get_owned_document(db, document_id, current_user.id)
    previous = document.status
    if _apply_status_change(document, body.status):
        db.commit()
        db.refresh(document)
        logger.info(
            "Document %s status changed from %s to %s by user %s",
            document.id,
            previous.value if previous else None,
            document.status.value,
            current_user.id,
        )
    return document


@router.post(
    "/generate",
    response_model=DocumentGenerateResponse,
    status_code=status.HTTP_201_CREATED,
)
def generate_document(
    request: DocumentGenerateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Generate a compliance document for a user's AI system.

    If AI drafting is unavailable the document is saved as a draft template
    with a banner at the top, ``is_template`` is true, ``notice`` says why and
    the user gets a notification.
    """
    # Get the AI system
    ai_system = (
        db.query(AISystem)
        .filter(
            AISystem.id == request.ai_system_id, AISystem.owner_id == current_user.id
        )
        .first()
    )

    if not ai_system:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="AI system not found"
        )

    # Get template
    template = DOCUMENT_TEMPLATES.get(request.document_type)
    if not template:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No template available for {request.document_type}",
        )

    _enforce_generation_limit(current_user.id)

    assessment = _latest_assessment(db, ai_system.id)

    fallback_reason: Optional[str] = None
    try:
        content = generate_compliance_narrative(
            document_type=request.document_type,
            ai_system=ai_system,
            risk_assessment=assessment,
            company_name=current_user.company_name
        )
    except Exception as e:
        fallback_reason = llm_failure_reason(e)
        logger.warning(
            "AI drafting failed (%s), saving a template instead: %s", fallback_reason, e
        )
        content = _template_content(template, ai_system, current_user, fallback_reason)

    # Create document
    document = Document(
        owner_id=current_user.id,
        ai_system_id=ai_system.id,
        title=f"{request.document_type.value.replace('_', ' ').title()} - {ai_system.name}",
        document_type=request.document_type,
        status=DocumentStatus.DRAFT if fallback_reason else DocumentStatus.GENERATED,
        content=content,
    )
    db.add(document)
    db.commit()
    db.refresh(document)

    notice = None
    if fallback_reason:
        notice = TEMPLATE_FALLBACK_NOTICES[fallback_reason]
        try:
            create_notification(
                db=db,
                user_id=current_user.id,
                notification_type=NotificationType.DOCUMENT_GENERATED.value,
                title="Document saved as a template",
                message=f"{document.title}: {notice}",
                resource_type="document",
                resource_id=document.id,
            )
        except Exception:
            db.rollback()
            logger.warning("Failed to create template notification for document %s", document.id)

    response = DocumentGenerateResponse.model_validate(document)
    response.notice = notice
    return response


@router.post("/{document_id}/regenerate", response_model=DocumentGenerateResponse)
def regenerate_document(
    document_id: int,
    body: Optional[DocumentRegenerateRequest] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Redraft a document with AI drafting, keeping the old content as a version.

    The new draft has status "generated". If AI drafting is unavailable the
    document is left unchanged and a 503 explains why. Counts toward the
    daily AI-drafted document limit.
    """
    document = _get_owned_document(db, document_id, current_user.id)
    _ensure_editable(document)

    if document.ai_system_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This document isn't linked to an AI system, so it can't be regenerated.",
        )
    ai_system = (
        db.query(AISystem)
        .filter(
            AISystem.id == document.ai_system_id, AISystem.owner_id == current_user.id
        )
        .first()
    )
    if not ai_system:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="AI system not found"
        )

    _enforce_generation_limit(current_user.id)

    try:
        content = generate_compliance_narrative(
            document_type=document.document_type,
            ai_system=ai_system,
            risk_assessment=_latest_assessment(db, ai_system.id),
            company_name=current_user.company_name,
        )
    except Exception as e:
        reason = llm_failure_reason(e)
        logger.warning("AI redrafting of document %s failed (%s): %s", document.id, reason, e)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=REGENERATE_FAILURE_DETAILS.get(reason, REGENERATE_FAILURE_DETAILS[LLM_FAILURE_ERROR]),
        )

    note = (body.reason or "").strip() if body else ""
    if _save_content_change(db, document, content, reason=note or "Regenerated"):
        document.status = DocumentStatus.GENERATED
        db.commit()
        db.refresh(document)

    return DocumentGenerateResponse.model_validate(document)


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    document_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Delete a document owned by the current user."""
    document = (
        db.query(Document)
        .filter(Document.id == document_id, Document.owner_id == current_user.id)
        .first()
    )

    if not document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )

    db.delete(document)
    db.commit()


@router.get("/{document_id}/pdf")
def export_document_pdf(
    document_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Export a document as a PDF attachment."""
    # Retrieve the document
    document = db.query(Document).filter(
        Document.id == document_id,
        Document.owner_id == current_user.id
    ).first()
    
    if not document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found"
        )
    
    if not document.content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Document has no content to export"
        )
    
    # Generate PDF
    pdf_buffer = BytesIO()
    
    # Create PDF document
    doc = SimpleDocTemplate(
        pdf_buffer,
        pagesize=A4,
        rightMargin=0.75*inch,
        leftMargin=0.75*inch,
        topMargin=0.75*inch,
        bottomMargin=0.75*inch,
    )
    
    # Container for PDF elements
    story = []
    
    # Get styles
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        'CustomTitle',
        parent=styles['Heading1'],
        fontSize=24,
        textColor='#1f2937',
        spaceAfter=12,
        alignment=TA_CENTER,
    )
    
    body_style = ParagraphStyle(
        'CustomBody',
        parent=styles['BodyText'],
        fontSize=11,
        alignment=TA_LEFT,
        spaceAfter=12,
    )
    
    # Add title
    story.append(Paragraph(_escape_pdf_text(document.title), title_style))
    story.append(Spacer(1, 0.2*inch))
    
    # Add metadata
    metadata_style = ParagraphStyle(
        'Metadata',
        parent=styles['Normal'],
        fontSize=9,
        textColor='#6b7280',
        spaceAfter=12,
    )
    story.append(Paragraph(f"<b>Document Type:</b> {document.document_type.value}", metadata_style))
    story.append(Paragraph(f"<b>Status:</b> {document.status.value}", metadata_style))
    story.append(Paragraph(f"<b>Created:</b> {document.created_at.strftime('%Y-%m-%d %H:%M:%S')}", metadata_style))
    story.append(Spacer(1, 0.3*inch))
    
    # Process content - split by lines and handle markdown-like formatting
    content_lines = document.content.split('\n')
    for line in content_lines:
        if not line.strip():
            story.append(Spacer(1, 0.1*inch))
        elif line.startswith('# '):
            # Heading 1
            heading_style = ParagraphStyle(
                'CustomHeading1',
                parent=styles['Heading1'],
                fontSize=16,
                textColor='#1f2937',
                spaceAfter=12,
                spaceBefore=12,
            )
            story.append(Paragraph(_escape_pdf_text(line[2:]), heading_style))
        elif line.startswith('## '):
            # Heading 2
            heading_style = ParagraphStyle(
                'CustomHeading2',
                parent=styles['Heading2'],
                fontSize=13,
                textColor='#374151',
                spaceAfter=10,
                spaceBefore=10,
            )
            story.append(Paragraph(_escape_pdf_text(line[3:]), heading_style))
        elif line.startswith('### '):
            # Heading 3
            heading_style = ParagraphStyle(
                'CustomHeading3',
                parent=styles['Heading3'],
                fontSize=11,
                textColor='#4b5563',
                spaceAfter=8,
                spaceBefore=8,
            )
            story.append(Paragraph(_escape_pdf_text(line[4:]), heading_style))
        elif line.startswith('- '):
            # Bullet point
            story.append(Paragraph('• ' + _escape_pdf_text(line[2:]), body_style))
        else:
            story.append(Paragraph(_render_inline_markdown(line), body_style))
    
    # Build PDF
    doc.build(story)
    
    # Get PDF bytes
    pdf_bytes = pdf_buffer.getvalue()
    
    # Verify PDF is valid (starts with %PDF- magic bytes)
    if not pdf_bytes.startswith(b'%PDF-'):
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="PDF generation failed - invalid PDF format"
        )
    
    # Verify PDF is larger than 1KB
    if len(pdf_bytes) < 1024:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="PDF generation failed - PDF too small"
        )
    
    # Return PDF response
    filename = _safe_pdf_filename(document.title)
    return StreamingResponse(
        BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={
            "Content-Disposition": (
                f'attachment; filename="{filename}"; '
                f"filename*=UTF-8''{quote(filename)}"
            )
        }
    )
