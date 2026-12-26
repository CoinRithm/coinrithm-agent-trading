from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

if TYPE_CHECKING:
    from ..models.public_pm_overview_last_day_source import PublicPmOverviewLastDaySource


T = TypeVar("T", bound="PublicPmOverviewLastDayType0")


@_attrs_define
class PublicPmOverviewLastDayType0:
    """Volume of the last complete UTC day on real-money venues, markets that have since closed included, in the requested
    currency. The same day for every `status`; `source` narrows it to one venue. Null or absent while the daily series
    is not available: then no figure for a whole day exists, and `stats.volume24h`, which follows `status`, does not
    replace it.

        Attributes:
            day (datetime.date): The UTC calendar day. Always quote it with the figure.
            volume (float):
            estimated_volume (float): Part of `volume` whose exact day is not known; it is spread evenly over the days since
                the last reading.
            by_source (list[PublicPmOverviewLastDaySource]):
    """

    day: datetime.date
    volume: float
    estimated_volume: float
    by_source: list[PublicPmOverviewLastDaySource]
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        day = self.day.isoformat()

        volume = self.volume

        estimated_volume = self.estimated_volume

        by_source = []
        for by_source_item_data in self.by_source:
            by_source_item = by_source_item_data.to_dict()
            by_source.append(by_source_item)

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "day": day,
                "volume": volume,
                "estimatedVolume": estimated_volume,
                "bySource": by_source,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.public_pm_overview_last_day_source import PublicPmOverviewLastDaySource

        d = dict(src_dict)
        day = datetime.date.fromisoformat(d.pop("day"))

        volume = d.pop("volume")

        estimated_volume = d.pop("estimatedVolume")

        by_source = []
        _by_source = d.pop("bySource")
        for by_source_item_data in _by_source:
            by_source_item = PublicPmOverviewLastDaySource.from_dict(by_source_item_data)

            by_source.append(by_source_item)

        public_pm_overview_last_day_type_0 = cls(
            day=day,
            volume=volume,
            estimated_volume=estimated_volume,
            by_source=by_source,
        )

        public_pm_overview_last_day_type_0.additional_properties = d
        return public_pm_overview_last_day_type_0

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
