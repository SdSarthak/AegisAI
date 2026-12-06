from pydantic import BaseModel, Field
from typing import Optional, Dict, Any, List
from datetime import datetime
from app.models.ai_system import RiskLevel, ComplianceStatus


class AISystemCreate(BaseModel):
    # Limits match the database column sizes.
    name: str = Field(..., max_length=255)
    description: Optional[str] = Field(None, max_length=5000)
    version: Optional[str] = Field(None, max_length=50)
    use_case: Optional[str] = Field(None, max_length=255)
    sector: Optional[str] = Field(None, max_length=255)


class AISystemUpdate(BaseModel):
    name: Optional[str] = Field(None, max_length=255)
    description: Optional[str] = Field(None, max_length=5000)
    version: Optional[str] = Field(None, max_length=50)
    use_case: Optional[str] = Field(None, max_length=255)
    sector: Optional[str] = Field(None, max_length=255)
    questionnaire_responses: Optional[Dict[str, Any]] = None


class AISystemResponse(BaseModel):
    id: int
    name: str
    description: Optional[str]
    version: Optional[str]
    use_case: Optional[str]
    sector: Optional[str]
    risk_level: Optional[RiskLevel]
    compliance_status: ComplianceStatus
    compliance_score: Optional[float] = None
    questionnaire_responses: Optional[Dict[str, Any]] = None
    checklist_progress: Optional[Dict[str, bool]] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

class AISystemSummarySchema(BaseModel):
    """Lighter schema for list views."""

    id: int
    name: str
    use_case: Optional[str]
    sector: Optional[str]
    risk_level: Optional[RiskLevel]
    compliance_status: ComplianceStatus
    compliance_score: Optional[float] = None
    checklist_progress: Optional[Dict[str, bool]] = None
    created_at: datetime

    class Config:
        from_attributes = True

# Risk Classification
class RiskClassificationRequest(BaseModel):
    """Questionnaire for EU AI Act risk classification."""

    # Prohibited practices (Article 5) — checked first
    social_scoring: bool = False
    # AI used by public authorities to evaluate/classify people based on social behaviour
    realtime_biometric_public: bool = False
    # Real-time remote biometric identification in publicly accessible spaces
    biometric_categorisation: bool = False
    # Categorises people using biometric data to infer sensitive attributes
    subliminal_manipulation: bool = False
    # Techniques that manipulate behaviour subliminally causing harm
    exploits_vulnerable_groups: bool = False
    # Targets or exploits vulnerabilities of specific groups (age, disability, etc.)

    # Basic use case
    use_case_category: str  # "hr_recruitment", "credit_scoring", "healthcare", etc.

    # High-risk indicators (Article 6)
    is_safety_component: bool = False  # Part of a safety component of a product
    affects_fundamental_rights: bool = (
        False  # Employment, education, essential services
    )
    uses_biometric_data: bool = False
    makes_automated_decisions: bool = True  # Decisions without human review

    # Specific high-risk areas (Annex III)
    hr_recruitment_screening: bool = False  # CV filtering, candidate ranking
    hr_promotion_termination: bool = False  # Promotion/termination decisions
    credit_worthiness: bool = False
    insurance_risk_assessment: bool = False
    law_enforcement: bool = False
    border_control: bool = False
    justice_system: bool = False
    education_vocational_training: bool = False

    # Transparency (Article 52)
    interacts_with_humans: bool = True  # Chatbots, virtual assistants
    generates_synthetic_content: bool = False  # Deepfakes, AI-generated media
    emotion_recognition: bool = False
    biometric_categorization: bool = False


class NISTMapping(BaseModel):
    primary_functions: List[str]
    subcategories: List[str]
    rationale: str
    nist_risk_tier: str


class ChecklistItemSchema(BaseModel):
    id: str
    label: str
    article: Optional[str] = None
    required: bool = True


class RiskClassificationResponse(BaseModel):
    risk_level: RiskLevel
    confidence: float  # 0-1
    reasons: List[str]
    requirements: List[str]
    next_steps: List[str]
    nist_mapping: Optional["NISTMapping"] = None
    # The tier's checklist; the score is the share of required items done.
    checklist: List[ChecklistItemSchema] = []
    # Filled in when the result is saved to a system.
    compliance_score: Optional[float] = None
    compliance_status: Optional[ComplianceStatus] = None
    checklist_progress: Optional[Dict[str, bool]] = None


class RiskAssessmentResponse(BaseModel):
    id: int
    ai_system_id: int
    assessment_type: str
    risk_level: RiskLevel
    overall_score: int
    data_governance_score: Optional[int]
    transparency_score: Optional[int]
    human_oversight_score: Optional[int]
    robustness_score: Optional[int]
    findings: List[Dict[str, Any]]
    recommendations: List[Dict[str, Any]]
    assessed_at: datetime

    class Config:
        from_attributes = True


# Compliance Status Update
class ComplianceStatusUpdateSchema(BaseModel):
    compliance_status: ComplianceStatus


# Bulk Import
class BulkImportResponse(BaseModel):
    created: int
    errors: List[Dict[str, Any]]

# Model for Questionnaire Risk Factor
class QuestionnaireRiskFactor(BaseModel):
    id: str
    question: str
    article: str
    triggers_level: RiskLevel
