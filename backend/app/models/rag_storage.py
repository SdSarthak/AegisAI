"""Database copies of RAG uploads and per-user FAISS indexes.

Hosted servers can lose their local disk (Render's free plan wipes it when
the service sleeps), so the uploaded files and the signed index files are
also kept in the database and written back to disk when they are missing.
"""

from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, LargeBinary

from app.core.database import Base


class RAGDocumentFile(Base):
    """The bytes of an uploaded RAG document."""

    __tablename__ = "rag_document_files"

    document_id = Column(
        Integer,
        ForeignKey("rag_documents.id", ondelete="CASCADE"),
        primary_key=True,
    )
    content = Column(LargeBinary, nullable=False)


class RAGUserIndex(Base):
    """The files of a user's FAISS index, signature included."""

    __tablename__ = "rag_user_indexes"

    user_id = Column(Integer, primary_key=True, autoincrement=False)
    index_faiss = Column(LargeBinary, nullable=False)
    index_pkl = Column(LargeBinary, nullable=False)
    index_sig = Column(LargeBinary, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)
