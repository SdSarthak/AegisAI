from pydantic import BaseModel, Field
from typing import Optional
from datetime import datetime
from app.models.document import DocumentType, DocumentStatus
from app.models.document import is_template_content
from pydantic import Field as PydanticField, computed_field

class DocumentShareResponse(BaseModel):
    share_url: str
    expires_in_days: int

class DocumentCreate(BaseModel):
    title: str = Field(..., max_length=255)
    document_type: DocumentType
    ai_system_id: Optional[int] = None
    content: Optional[str] = Field(None, max_length=200000)


class DocumentUpdate(BaseModel):
    title: Optional[str] = Field(None, max_length=255)
    content: Optional[str] = Field(None, max_length=200000)
    status: Optional[DocumentStatus] = None

class DocumentUpdateRequest(BaseModel):
    """Request to update document content only."""
    content: str = Field(..., max_length=200000)

class DocumentTemplateResponse(BaseModel):
    """Available document template metadata for generation."""

    type: DocumentType
    name: str
    description: str

class DocumentResponse(BaseModel):
    id: int
    title: str
    document_type: DocumentType
    status: DocumentStatus
    content: Optional[str]
    file_path: Optional[str]
    version: str
    ai_system_id: Optional[int]
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

    @computed_field
    @property
    def is_template(self) -> bool:
        """True when the content is a template saved because AI drafting was unavailable."""
        return is_template_content(self.content)


class DocumentGenerateResponse(DocumentResponse):
    """A generated document, plus a message for the user when AI drafting was unavailable."""

    notice: Optional[str] = None


class DocumentStatusUpdateRequest(BaseModel):
    """Request to move a document to another review status."""

    status: DocumentStatus


class DocumentRegenerateRequest(BaseModel):
    """Optional note saved with the version that a regeneration replaces."""

    reason: Optional[str] = PydanticField(None, max_length=500)


class SharedDocumentResponse(BaseModel):
    """What a share link shows to anyone who has it: the text, not internal ids or paths."""

    title: str
    document_type: DocumentType
    content: Optional[str]
    version: str
    updated_at: datetime

    class Config:
        from_attributes = True


class DocumentGenerateRequest(BaseModel):
    """Request to generate a compliance document."""

    document_type: DocumentType
    ai_system_id: int
    include_recommendations: bool = True


class DocumentVersionResponse(BaseModel):
    id: int
    document_id: int
    version_number: str
    created_at: datetime
    regeneration_reason: Optional[str] = None

    class Config:
        from_attributes = True


class DiffHunkLine(BaseModel):
    type: str  # "context" | "added" | "removed"
    content: str


class DiffHunk(BaseModel):
    old_start: int
    old_count: int
    new_start: int
    new_count: int
    lines: list[DiffHunkLine]


class DocumentVersionWithContent(DocumentVersionResponse):
    content: str


class DocumentDiffResponse(BaseModel):
    v1: DocumentVersionWithContent
    v2: DocumentVersionWithContent
    hunks: list[DiffHunk]
