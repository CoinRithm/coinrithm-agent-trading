from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="PublicPmOverviewLastDaySource")


@_attrs_define
class PublicPmOverviewLastDaySource:
    """
    Attributes:
        source (str):
        name (str):
        volume (float):
        estimated_volume (float):
    """

    source: str
    name: str
    volume: float
    estimated_volume: float
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        source = self.source

        name = self.name

        volume = self.volume

        estimated_volume = self.estimated_volume

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "source": source,
                "name": name,
                "volume": volume,
                "estimatedVolume": estimated_volume,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        source = d.pop("source")

        name = d.pop("name")

        volume = d.pop("volume")

        estimated_volume = d.pop("estimatedVolume")

        public_pm_overview_last_day_source = cls(
            source=source,
            name=name,
            volume=volume,
            estimated_volume=estimated_volume,
        )

        public_pm_overview_last_day_source.additional_properties = d
        return public_pm_overview_last_day_source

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
