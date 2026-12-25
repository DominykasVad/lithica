from datetime import datetime
from typing import Any

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from lithica.model.base import Base
from lithica.model.types import json_type


class UserSetting(Base):
    __tablename__ = "user_setting"

    user_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("user.id", ondelete="CASCADE"),
        primary_key=True,
    )
    name: Mapped[str] = mapped_column(sa.Unicode(64), primary_key=True)
    # Any: values are JSON scalars (str, bool, int), validated by func.user_settings.
    value: Mapped[Any] = mapped_column(json_type(), nullable=False)
    last_edit_time: Mapped[datetime] = mapped_column(sa.DateTime, nullable=False)
