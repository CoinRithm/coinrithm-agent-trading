from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define

T = TypeVar("T", bound="PublicPmCanonicalPricesVenuesItem")


@_attrs_define
class PublicPmCanonicalPricesVenuesItem:
    """
    Attributes:
        source (str):
        source_name (str):
        event_slug (str):
    """

    source: str
    source_name: str
    event_slug: str

    def to_dict(self) -> dict[str, Any]:
        source = self.source

        source_name = self.source_name

        event_slug = self.event_slug

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "source": source,
                "sourceName": source_name,
                "eventSlug": event_slug,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        source = d.pop("source")

        source_name = d.pop("sourceName")

        event_slug = d.pop("eventSlug")

        public_pm_canonical_prices_venues_item = cls(
            source=source,
            source_name=source_name,
            event_slug=event_slug,
        )

        return public_pm_canonical_prices_venues_item
