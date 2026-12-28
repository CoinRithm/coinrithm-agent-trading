from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="PublicPmCanonicalDetailResponseTopicsItem")


@_attrs_define
class PublicPmCanonicalDetailResponseTopicsItem:
    """
    Attributes:
        slug (str):
        label (str):
        kind (str): Such as `macro`, `crypto`, `politics` or `sports`; `horizon` topics name a time frame, not a
            subject.
    """

    slug: str
    label: str
    kind: str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        slug = self.slug

        label = self.label

        kind = self.kind

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "slug": slug,
                "label": label,
                "kind": kind,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        slug = d.pop("slug")

        label = d.pop("label")

        kind = d.pop("kind")

        public_pm_canonical_detail_response_topics_item = cls(
            slug=slug,
            label=label,
            kind=kind,
        )

        public_pm_canonical_detail_response_topics_item.additional_properties = d
        return public_pm_canonical_detail_response_topics_item

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
