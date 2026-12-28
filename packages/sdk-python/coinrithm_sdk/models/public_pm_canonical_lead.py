from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define

T = TypeVar("T", bound="PublicPmCanonicalLead")


@_attrs_define
class PublicPmCanonicalLead:
    """The answer that stands for a question, as one venue prices it.

    Attributes:
        source (str):
        event_slug (str):
        name (str):
        probability (float): The venue's own price in percent. 0 is a price, not a missing one.
    """

    source: str
    event_slug: str
    name: str
    probability: float

    def to_dict(self) -> dict[str, Any]:
        source = self.source

        event_slug = self.event_slug

        name = self.name

        probability = self.probability

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "source": source,
                "eventSlug": event_slug,
                "name": name,
                "probability": probability,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        source = d.pop("source")

        event_slug = d.pop("eventSlug")

        name = d.pop("name")

        probability = d.pop("probability")

        public_pm_canonical_lead = cls(
            source=source,
            event_slug=event_slug,
            name=name,
            probability=probability,
        )

        return public_pm_canonical_lead
