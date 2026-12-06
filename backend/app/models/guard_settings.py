"""
GuardSettings model — each user's saved prompt guard settings.
Copyright (C) 2024 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only

A user without a row uses the server defaults. The scan endpoints read the
row on every request, so a change applies to the next scan.
"""

from datetime import datetime

from sqlalchemy import Column, DateTime, Float, ForeignKey, Integer, String

from app.core.database import Base


class GuardSettings(Base):
    __tablename__ = "guard_settings"

    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    # "low", "medium" or "high"; see app.modules.guard.sanitizer.SanitizationLevel
    sanitization_level = Column(String(10), nullable=False, default="medium")
    # Classifier confidence (0-1) from which a malicious prompt is blocked
    malicious_threshold = Column(Float, nullable=False, default=0.8)
    # Classifier confidence (0-1) from which a suspicious prompt is cleaned
    suspicious_threshold = Column(Float, nullable=False, default=0.5)
    updated_at = Column(
        DateTime,
        nullable=False,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
    )
