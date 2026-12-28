from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..models.public_pm_canonical_detail_response_members_item_orientation import (
    PublicPmCanonicalDetailResponseMembersItemOrientation,
)
from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.public_pm_canonical_detail_response_members_item_top_outcomes_item import (
        PublicPmCanonicalDetailResponseMembersItemTopOutcomesItem,
    )
    from ..models.public_pm_listing_result import PublicPmListingResult


T = TypeVar("T", bound="PublicPmCanonicalDetailResponseMembersItem")


@_attrs_define
class PublicPmCanonicalDetailResponseMembersItem:
    """
    Attributes:
        source (str | Unset):
        source_name (str | Unset):
        event_slug (str | Unset):
        event_title (str | Unset):
        event_status (str | Unset):
        is_anchor (bool | Unset):
        orientation (PublicPmCanonicalDetailResponseMembersItemOrientation | Unset):
        confidence (float | Unset):
        basis (None | str | Unset):
        source_icon (None | str | Unset):
        source_kind (str | Unset): `market` for real money; `forecast` for play money and forecasting sites, which
            report no dollar volume.
        market_subtitle (None | str | Unset): What `Yes` means where the title does not say it, such as `Over 2.5 maps`.
        end_date (datetime.datetime | None | Unset):
        expected_resolve_at (datetime.datetime | None | Unset): When the venue expects the result, where that is before
            `endDate`. Show it instead of `endDate`.
        volume24h (float | None | Unset): 24-hour volume in USD; null when the venue reports none.
        volume (float | None | Unset): Total volume in USD; null when the venue reports none.
        settled_at (datetime.datetime | None | Unset): When the venue settled the listing; null where it names no time.
        result (None | PublicPmListingResult | Unset): How a closed listing ended; null while it is open or when the
            venue reports no final result.
        top_outcomes (list[PublicPmCanonicalDetailResponseMembersItemTopOutcomesItem] | Unset): Up to three leading
            priced outcomes of an open listing (the
            Yes side alone for a Yes/No pair); empty for a closed listing,
            a venue that is no longer collected, or no price.
    """

    source: str | Unset = UNSET
    source_name: str | Unset = UNSET
    event_slug: str | Unset = UNSET
    event_title: str | Unset = UNSET
    event_status: str | Unset = UNSET
    is_anchor: bool | Unset = UNSET
    orientation: PublicPmCanonicalDetailResponseMembersItemOrientation | Unset = UNSET
    confidence: float | Unset = UNSET
    basis: None | str | Unset = UNSET
    source_icon: None | str | Unset = UNSET
    source_kind: str | Unset = UNSET
    market_subtitle: None | str | Unset = UNSET
    end_date: datetime.datetime | None | Unset = UNSET
    expected_resolve_at: datetime.datetime | None | Unset = UNSET
    volume24h: float | None | Unset = UNSET
    volume: float | None | Unset = UNSET
    settled_at: datetime.datetime | None | Unset = UNSET
    result: None | PublicPmListingResult | Unset = UNSET
    top_outcomes: list[PublicPmCanonicalDetailResponseMembersItemTopOutcomesItem] | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        from ..models.public_pm_listing_result import PublicPmListingResult

        source = self.source

        source_name = self.source_name

        event_slug = self.event_slug

        event_title = self.event_title

        event_status = self.event_status

        is_anchor = self.is_anchor

        orientation: str | Unset = UNSET
        if not isinstance(self.orientation, Unset):
            orientation = self.orientation.value

        confidence = self.confidence

        basis: None | str | Unset
        if isinstance(self.basis, Unset):
            basis = UNSET
        else:
            basis = self.basis

        source_icon: None | str | Unset
        if isinstance(self.source_icon, Unset):
            source_icon = UNSET
        else:
            source_icon = self.source_icon

        source_kind = self.source_kind

        market_subtitle: None | str | Unset
        if isinstance(self.market_subtitle, Unset):
            market_subtitle = UNSET
        else:
            market_subtitle = self.market_subtitle

        end_date: None | str | Unset
        if isinstance(self.end_date, Unset):
            end_date = UNSET
        elif isinstance(self.end_date, datetime.datetime):
            end_date = self.end_date.isoformat()
        else:
            end_date = self.end_date

        expected_resolve_at: None | str | Unset
        if isinstance(self.expected_resolve_at, Unset):
            expected_resolve_at = UNSET
        elif isinstance(self.expected_resolve_at, datetime.datetime):
            expected_resolve_at = self.expected_resolve_at.isoformat()
        else:
            expected_resolve_at = self.expected_resolve_at

        volume24h: float | None | Unset
        if isinstance(self.volume24h, Unset):
            volume24h = UNSET
        else:
            volume24h = self.volume24h

        volume: float | None | Unset
        if isinstance(self.volume, Unset):
            volume = UNSET
        else:
            volume = self.volume

        settled_at: None | str | Unset
        if isinstance(self.settled_at, Unset):
            settled_at = UNSET
        elif isinstance(self.settled_at, datetime.datetime):
            settled_at = self.settled_at.isoformat()
        else:
            settled_at = self.settled_at

        result: dict[str, Any] | None | Unset
        if isinstance(self.result, Unset):
            result = UNSET
        elif isinstance(self.result, PublicPmListingResult):
            result = self.result.to_dict()
        else:
            result = self.result

        top_outcomes: list[dict[str, Any]] | Unset = UNSET
        if not isinstance(self.top_outcomes, Unset):
            top_outcomes = []
            for top_outcomes_item_data in self.top_outcomes:
                top_outcomes_item = top_outcomes_item_data.to_dict()
                top_outcomes.append(top_outcomes_item)

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({})
        if source is not UNSET:
            field_dict["source"] = source
        if source_name is not UNSET:
            field_dict["sourceName"] = source_name
        if event_slug is not UNSET:
            field_dict["eventSlug"] = event_slug
        if event_title is not UNSET:
            field_dict["eventTitle"] = event_title
        if event_status is not UNSET:
            field_dict["eventStatus"] = event_status
        if is_anchor is not UNSET:
            field_dict["isAnchor"] = is_anchor
        if orientation is not UNSET:
            field_dict["orientation"] = orientation
        if confidence is not UNSET:
            field_dict["confidence"] = confidence
        if basis is not UNSET:
            field_dict["basis"] = basis
        if source_icon is not UNSET:
            field_dict["sourceIcon"] = source_icon
        if source_kind is not UNSET:
            field_dict["sourceKind"] = source_kind
        if market_subtitle is not UNSET:
            field_dict["marketSubtitle"] = market_subtitle
        if end_date is not UNSET:
            field_dict["endDate"] = end_date
        if expected_resolve_at is not UNSET:
            field_dict["expectedResolveAt"] = expected_resolve_at
        if volume24h is not UNSET:
            field_dict["volume24h"] = volume24h
        if volume is not UNSET:
            field_dict["volume"] = volume
        if settled_at is not UNSET:
            field_dict["settledAt"] = settled_at
        if result is not UNSET:
            field_dict["result"] = result
        if top_outcomes is not UNSET:
            field_dict["topOutcomes"] = top_outcomes

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.public_pm_canonical_detail_response_members_item_top_outcomes_item import (
            PublicPmCanonicalDetailResponseMembersItemTopOutcomesItem,
        )
        from ..models.public_pm_listing_result import PublicPmListingResult

        d = dict(src_dict)
        source = d.pop("source", UNSET)

        source_name = d.pop("sourceName", UNSET)

        event_slug = d.pop("eventSlug", UNSET)

        event_title = d.pop("eventTitle", UNSET)

        event_status = d.pop("eventStatus", UNSET)

        is_anchor = d.pop("isAnchor", UNSET)

        _orientation = d.pop("orientation", UNSET)
        orientation: PublicPmCanonicalDetailResponseMembersItemOrientation | Unset
        if isinstance(_orientation, Unset):
            orientation = UNSET
        else:
            orientation = PublicPmCanonicalDetailResponseMembersItemOrientation(_orientation)

        confidence = d.pop("confidence", UNSET)

        def _parse_basis(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        basis = _parse_basis(d.pop("basis", UNSET))

        def _parse_source_icon(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        source_icon = _parse_source_icon(d.pop("sourceIcon", UNSET))

        source_kind = d.pop("sourceKind", UNSET)

        def _parse_market_subtitle(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        market_subtitle = _parse_market_subtitle(d.pop("marketSubtitle", UNSET))

        def _parse_end_date(data: object) -> datetime.datetime | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, str):
                    raise TypeError()
                end_date_type_0 = datetime.datetime.fromisoformat(data.replace("Z", "+00:00"))

                return end_date_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(datetime.datetime | None | Unset, data)

        end_date = _parse_end_date(d.pop("endDate", UNSET))

        def _parse_expected_resolve_at(data: object) -> datetime.datetime | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, str):
                    raise TypeError()
                expected_resolve_at_type_0 = datetime.datetime.fromisoformat(data.replace("Z", "+00:00"))

                return expected_resolve_at_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(datetime.datetime | None | Unset, data)

        expected_resolve_at = _parse_expected_resolve_at(d.pop("expectedResolveAt", UNSET))

        def _parse_volume24h(data: object) -> float | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(float | None | Unset, data)

        volume24h = _parse_volume24h(d.pop("volume24h", UNSET))

        def _parse_volume(data: object) -> float | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(float | None | Unset, data)

        volume = _parse_volume(d.pop("volume", UNSET))

        def _parse_settled_at(data: object) -> datetime.datetime | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, str):
                    raise TypeError()
                settled_at_type_0 = datetime.datetime.fromisoformat(data.replace("Z", "+00:00"))

                return settled_at_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(datetime.datetime | None | Unset, data)

        settled_at = _parse_settled_at(d.pop("settledAt", UNSET))

        def _parse_result(data: object) -> None | PublicPmListingResult | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                result_type_0 = PublicPmListingResult.from_dict(data)

                return result_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmListingResult | Unset, data)

        result = _parse_result(d.pop("result", UNSET))

        _top_outcomes = d.pop("topOutcomes", UNSET)
        top_outcomes: list[PublicPmCanonicalDetailResponseMembersItemTopOutcomesItem] | Unset = UNSET
        if _top_outcomes is not UNSET:
            top_outcomes = []
            for top_outcomes_item_data in _top_outcomes:
                top_outcomes_item = PublicPmCanonicalDetailResponseMembersItemTopOutcomesItem.from_dict(
                    top_outcomes_item_data
                )

                top_outcomes.append(top_outcomes_item)

        public_pm_canonical_detail_response_members_item = cls(
            source=source,
            source_name=source_name,
            event_slug=event_slug,
            event_title=event_title,
            event_status=event_status,
            is_anchor=is_anchor,
            orientation=orientation,
            confidence=confidence,
            basis=basis,
            source_icon=source_icon,
            source_kind=source_kind,
            market_subtitle=market_subtitle,
            end_date=end_date,
            expected_resolve_at=expected_resolve_at,
            volume24h=volume24h,
            volume=volume,
            settled_at=settled_at,
            result=result,
            top_outcomes=top_outcomes,
        )

        public_pm_canonical_detail_response_members_item.additional_properties = d
        return public_pm_canonical_detail_response_members_item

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
