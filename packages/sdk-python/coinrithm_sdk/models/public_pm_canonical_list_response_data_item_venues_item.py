from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="PublicPmCanonicalListResponseDataItemVenuesItem")


@_attrs_define
class PublicPmCanonicalListResponseDataItemVenuesItem:
    """
    Attributes:
        source (str):
        source_name (str):
    """

    source: str
    source_name: str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        source = self.source

        source_name = self.source_name

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "source": source,
                "sourceName": source_name,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        source = d.pop("source")

        source_name = d.pop("sourceName")

        public_pm_canonical_list_response_data_item_venues_item = cls(
            source=source,
            source_name=source_name,
        )

        public_pm_canonical_list_response_data_item_venues_item.additional_properties = d
        return public_pm_canonical_list_response_data_item_venues_item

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
