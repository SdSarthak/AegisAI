from typing import Optional

from app.models.ai_system import AISystem, RiskAssessment
import logging

from app.models.document import DocumentType, TEMPLATE_BANNER_MARKER
from app.modules.llm.llm_client import (
    LLM_FAILURE_ERROR,
    LLM_FAILURE_NOT_CONFIGURED,
    LLM_FAILURE_QUOTA,
    LLMClient,
    LLMUnavailableError,
    classify_llm_error,
)
from app.modules.rag.vector_store import load_vector_store

logger = logging.getLogger(__name__)

# Short reason shown in the banner of a template saved instead of an AI draft.
TEMPLATE_FALLBACK_LABELS = {
    LLM_FAILURE_QUOTA: "daily AI quota reached",
    LLM_FAILURE_NOT_CONFIGURED: "AI service not configured",
    LLM_FAILURE_ERROR: "AI service error",
}


def template_banner(reason: str) -> str:
    """Markdown banner that marks content as a template, not an AI draft."""
    label = TEMPLATE_FALLBACK_LABELS.get(reason, TEMPLATE_FALLBACK_LABELS[LLM_FAILURE_ERROR])
    return (
        f"{TEMPLATE_BANNER_MARKER} ({label}). "
        "Fill in the bracketed sections, or regenerate later."
    )


def llm_failure_reason(exc: BaseException) -> str:
    """Why document drafting failed: quota, not_configured or error."""
    return classify_llm_error(exc)


def generate_compliance_narrative(
    document_type: DocumentType,
    ai_system: AISystem,
    risk_assessment: Optional[RiskAssessment],
    company_name: str,
    user_id: Optional[int] = None,
) -> str:
    """
    Generates a professional compliance narrative using LLM + RAG.
    """
    # 1. Build the search query based on system context
    query = f"EU AI Act requirements for {document_type.value} regarding an AI system used for {ai_system.use_case} in the {ai_system.sector} sector."

    # 2. Retrieve context using RAG
    try:
        vector_store = load_vector_store(user_id=user_id)
        docs = vector_store.similarity_search(query, k=5)
        rag_context = "\n\n".join([doc.page_content for doc in docs])
    except FileNotFoundError:
        # Fallback if the vector store hasn't been initialized yet
        rag_context = "No specific regulation context available in the vector store."
    except Exception as exc:
        # Retrieval is optional context; an unreachable embeddings service
        # shouldn't stop the LLM from drafting the document.
        logger.warning("Regulation context unavailable for document drafting: %s", exc)
        rag_context = "No specific regulation context available in the vector store."

    # 3. Build the prompt
    system_prompt = (
        "You are an expert legal compliance officer specializing in the EU AI Act. "
        "Write a formal, comprehensive, and professional narrative compliance document. "
        "Do NOT output a simple filled-in template or form. The output should read like "
        "a professional legal assessment grounded in the actual regulation text."
    )

    risk_assessment_details = "None available"
    if risk_assessment:
        risk_level = risk_assessment.risk_level.value if hasattr(risk_assessment.risk_level, 'value') else str(risk_assessment.risk_level)
        risk_assessment_details = f"Assessed Risk Level: {risk_level}\nFindings: {risk_assessment.findings}\nRecommendations: {risk_assessment.recommendations}"

    prompt = f"""
    Please write a {document_type.value} report for the following AI system.

    === SYSTEM CONTEXT ===
    - Name: {ai_system.name}
    - Company: {company_name or "Not Specified"}
    - Version: {ai_system.version or "1.0"}
    - Use Case: {ai_system.use_case or "Not Specified"}
    - Sector: {ai_system.sector or "Not Specified"}
    - Declared Risk Level: {ai_system.risk_level.value if ai_system.risk_level else "Not assessed"}
    - Description: {ai_system.description or "No description provided"}

    === RISK ASSESSMENT DETAILS ===
    {risk_assessment_details}

    === RELEVANT EU AI ACT REGULATION (RAG CONTEXT) ===
    {rag_context}

    Ensure the document is structured logically with headings, bullet points where appropriate, and a concluding statement.
    """

    # 4. Call the LLM. Every failure is raised as LLMUnavailableError whose
    # reason says why (quota, not_configured or error).
    try:
        client = LLMClient()
        final_document = client.call(prompt=prompt, system_prompt=system_prompt, max_tokens=2500)
    except LLMUnavailableError:
        raise
    except Exception as exc:
        raise LLMUnavailableError(
            f"LLM call failed: {exc}", reason=classify_llm_error(exc)
        ) from exc

    if isinstance(final_document, str) and not final_document.strip():
        raise LLMUnavailableError("LLM returned an empty document", reason=LLM_FAILURE_ERROR)

    return final_document
