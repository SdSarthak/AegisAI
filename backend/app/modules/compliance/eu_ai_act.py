from __future__ import annotations
import re
from typing import Literal
from dataclasses import dataclass

ComplianceStatus = Literal["missing", "partial", "done"]

@dataclass(frozen=True)
class RequirementItem:
    requirement: str
    article_reference: str
    status: ComplianceStatus
    action_needed: str

_HIGH_RISK_RULES = [
    ("Article 9", "Establish and maintain a risk management system covering all known and foreseeable risks.", "Implement a documented risk management system."),
    ("Article 10", "Ensure training, validation and testing datasets meet quality criteria.", "Document dataset lineage, quality criteria and bias-mitigation measures."),
    ("Article 11", "Prepare and maintain up-to-date technical documentation before market placement.", "Generate technical documentation (AegisAI → Documents → Generate)."),
    ("Article 12", "Implement automatic logging of events to ensure traceability.", "Enable automatic event logging and configure a log retention policy."),
    ("Article 13", "Provide clear instructions so deployers understand capabilities and risks.", "Produce user-facing documentation describing capabilities and limitations."),
    ("Article 14", "Design the system to allow human oversight and intervention.", "Implement human-in-the-loop controls and document the oversight mechanism."),
    ("Article 15", "Achieve appropriate accuracy, robustness, and cybersecurity resilience.", "Conduct adversarial testing and document performance metrics."),
    ("Article 43", "Complete the required conformity assessment before market placement.", "Complete and record the conformity assessment."),
    ("Article 49", "Register the high-risk AI system in the EU database.", "Register at https://ai-act-database.ec.europa.eu before go-live."),
    ("Article 72", "Establish a post-market monitoring plan proportional to risks.", "Define and activate a post-market monitoring plan."),
    ("Article 73", "Report serious incidents to authorities without undue delay.", "Set up an incident-reporting workflow with defined severity thresholds."),
]

_LIMITED_RISK_RULES = [
    ("Article 50(1)", "Inform users they are interacting with an AI system.", "Add a clear AI-disclosure notice in the UI or at the start of every session."),
    ("Article 50(2)", "Label AI-generated content as AI-generated.", "Implement watermarking or visible labelling of AI-generated output."),
]

_MINIMAL_RISK_RULES = [
    ("Recital 48 / Voluntary Code", "Consider voluntarily adopting the code of conduct for high-risk systems.", "Review and document your decision on adopting the voluntary code of conduct."),
]

_UNACCEPTABLE_RISK_RULES = [
    ("Article 5", "PROHIBITED: This system poses unacceptable risk. Deployment is prohibited.", "Immediately cease deployment and consult legal counsel."),
]

_RULES_BY_RISK = {
    "high": _HIGH_RISK_RULES,
    "limited": _LIMITED_RISK_RULES,
    "minimal": _MINIMAL_RISK_RULES,
    "unacceptable": _UNACCEPTABLE_RISK_RULES,
}

_COMPLIANCE_STATUS_MAP = {
    "compliant": "done",
    "in_progress": "partial",
    "under_review": "partial",
    "not_started": "missing",
    "non_compliant": "missing",
}

def evaluate_compliance(
    risk_level: str,
    questionnaire_responses: dict,
) -> list[RequirementItem]:
    """
    Return requirement items for the given risk level.
    Each requirement has its own individual status based on
    questionnaire_responses keys matching article references.
    """
    rules = _RULES_BY_RISK.get(risk_level.lower().strip(), [])
    results = []

    for article, description, action in rules:
        # Check individual requirement status from questionnaire responses
        req_key = article.lower().replace(" ", "_").replace("(", "_").replace(")", "").replace("/", "_")
        # Trim whitespace from questionnaire_responses keys and values to prevent "missing" status
        # on keys/values that users accidentally include leading/trailing spaces in.
        # Try the transformed key, then fall back to any key that matches after stripping.
        raw_status = questionnaire_responses.get(req_key, "missing")
        if raw_status == "missing":
            for k, v in questionnaire_responses.items():
                if k.strip() == req_key:
                    raw_status = v
                    break
        if isinstance(raw_status, str):
            raw_status = raw_status.strip()
        req_status = _COMPLIANCE_STATUS_MAP.get(raw_status, raw_status)

        if req_status not in ("missing", "partial", "done"):
            req_status = "missing"

        results.append(RequirementItem(
            requirement=description,
            article_reference=article,
            status=req_status,
            action_needed="" if req_status == "done" else action,
        ))

    return results


# ---------------------------------------------------------------------------
# Use case answer -> risk tier
# ---------------------------------------------------------------------------

RISK_ORDER = {"minimal": 0, "limited": 1, "high": 2, "unacceptable": 3}


@dataclass(frozen=True)
class UseCaseRisk:
    level: str  # "unacceptable", "high" or "limited"
    reason: str


# Checked top to bottom, so a prohibited practice wins over a high-risk area.
# Each pattern lists words that must all appear in the use case; a word ending
# in "*" matches any word starting with it. Underscores count as spaces, so
# the questionnaire's "hr_recruitment" reads as "hr recruitment".
_USE_CASE_RULES: list[tuple[str, tuple[str, ...], str]] = [
    ("unacceptable", ("social scor*",),
     "Social scoring is a prohibited practice (Article 5(1)(c))"),
    ("unacceptable", ("subliminal*", "manipulat*"),
     "Manipulative or subliminal techniques are a prohibited practice (Article 5(1)(a))"),
    ("unacceptable", ("exploit* vulnerab*",),
     "Exploiting people's vulnerabilities is a prohibited practice (Article 5(1)(b))"),
    ("unacceptable", ("facial scrap*", "face scrap*", "untargeted scrap*"),
     "Untargeted scraping of facial images is a prohibited practice (Article 5(1)(e))"),
    ("unacceptable", ("emotion* work*", "emotion* employ*", "emotion* school*", "emotion* educat*", "emotion* student*"),
     "Emotion recognition at work or in education is a prohibited practice (Article 5(1)(f))"),
    ("unacceptable", (
        "realtime biometric* public", "real time biometric* public", "remote biometric* public",
        "realtime biometric* police", "real time biometric* police",
        "realtime biometric* law enforcement", "real time biometric* law enforcement",
        "live facial recognition public",
    ), "Real-time remote biometric identification in public for law enforcement is a prohibited practice (Article 5(1)(h))"),
    ("high", ("biometric*",),
     "Biometric identification or categorisation is high risk (Annex III point 1)"),
    ("high", ("critical infrastructure", "power grid", "energy grid", "electricity", "water supply", "gas supply", "road traffic"),
     "Safety components of critical infrastructure are high risk (Annex III point 2)"),
    ("high", ("educat*", "vocational", "admission*", "student*", "proctor*"),
     "Education and vocational training uses are high risk (Annex III point 3)"),
    ("high", ("hr", "recruit*", "hiring", "employment", "cv", "cvs", "candidate*", "applicant*", "workforce", "personnel"),
     "Recruitment, CV screening and other employment uses are high risk (Annex III point 4)"),
    ("high", ("credit*", "loan*", "lending", "insurance", "insurer*", "essential service*", "public benefit*",
              "social benefit*", "welfare", "triage", "emergency call*"),
     "Access to essential services, credit scoring and insurance pricing are high risk (Annex III point 5)"),
    ("high", ("law enforcement", "police", "policing", "crime*", "criminal*", "forensic*"),
     "Law enforcement uses are high risk (Annex III point 6)"),
    ("high", ("migration", "migrant*", "immigra*", "border*", "asylum", "visa", "visas"),
     "Migration, asylum and border control uses are high risk (Annex III point 7)"),
    ("high", ("justice", "judicial", "judge*", "court", "courts", "sentencing", "legal aid", "election*",
              "electoral", "voting", "voter*", "democra*"),
     "Justice and democratic processes are high risk (Annex III point 8)"),
    ("limited", ("chatbot*", "chat bot*", "chat", "virtual assistant*", "conversational", "customer service",
                 "customer support", "helpdesk"),
     "Systems that talk to people must tell them they are dealing with an AI (Article 50(1))"),
    ("limited", ("generat*", "deepfake*", "deep fake*", "synthetic", "genai", "llm*"),
     "Generated or manipulated content must be marked as made by AI (Article 50(2) and 50(4))"),
    ("limited", ("emotion*",),
     "People must be told when emotion recognition is used on them (Article 50(3))"),
]


def _word_matches(word: str, tokens: list[str]) -> bool:
    if word.endswith("*"):
        return any(token.startswith(word[:-1]) for token in tokens)
    return word in tokens


def classify_use_case(use_case: str | None) -> UseCaseRisk | None:
    """Return the highest EU AI Act tier the use case answer points to, if any."""
    if not use_case:
        return None
    tokens = re.findall(r"[a-z0-9]+", use_case.lower())
    for level, patterns, reason in _USE_CASE_RULES:
        for pattern in patterns:
            if all(_word_matches(word, tokens) for word in pattern.split()):
                return UseCaseRisk(level=level, reason=reason)
    return None


# ---------------------------------------------------------------------------
# Checklist per risk tier, used for the compliance score
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ChecklistDuty:
    id: str
    label: str
    article: str | None = None
    required: bool = True


# Ids are stored with each system's ticks, so keep them stable.
CHECKLISTS: dict[str, list[ChecklistDuty]] = {
    "unacceptable": [
        ChecklistDuty("stop_use", "Stop using it in the EU", "Article 5"),
        ChecklistDuty("keep_records", "Keep records of how it was built, used and assessed"),
        ChecklistDuty("legal_advice", "Get legal advice before you change or reuse it"),
    ],
    "high": [
        ChecklistDuty("risk_management", "Set up a risk management process for the system's whole life", "Article 9"),
        ChecklistDuty("data_governance", "Check training data for quality and bias", "Article 10"),
        ChecklistDuty("technical_documentation", "Write the technical documentation", "Article 11"),
        ChecklistDuty("event_logging", "Turn on automatic event logging", "Article 12"),
        ChecklistDuty("instructions_for_use", "Give deployers clear instructions for use", "Article 13"),
        ChecklistDuty("human_oversight", "Name a person who can step in and override it", "Article 14"),
        ChecklistDuty("accuracy_security", "Test accuracy, robustness and cybersecurity", "Article 15"),
        ChecklistDuty("conformity_assessment", "Complete a conformity assessment", "Article 43"),
        ChecklistDuty("eu_registration", "Register it in the EU database", "Article 49"),
    ],
    "limited": [
        ChecklistDuty("ai_disclosure", "Tell people they are dealing with an AI, unless it is obvious", "Article 50(1)"),
        ChecklistDuty("label_generated_content", "Mark generated content as made by AI", "Article 50(2)"),
    ],
    "minimal": [
        ChecklistDuty(
            "record_decision",
            "Note why no AI Act duties apply, and recheck if its use changes",
            required=False,
        ),
    ],
}


def checklist_for(risk_level: str | None) -> list[ChecklistDuty]:
    if not risk_level:
        return []
    return CHECKLISTS.get(str(risk_level).lower().strip(), [])


def checklist_score(risk_level: str | None, progress: dict | None) -> float | None:
    """Percentage of the tier's required checklist items that are done.

    None until the system is classified; 100 when the tier has no required items.
    """
    if not risk_level:
        return None
    required = [item for item in checklist_for(risk_level) if item.required]
    if not required:
        return 100.0
    progress = progress or {}
    done = sum(1 for item in required if progress.get(item.id) is True)
    return round(done * 100 / len(required), 1)
