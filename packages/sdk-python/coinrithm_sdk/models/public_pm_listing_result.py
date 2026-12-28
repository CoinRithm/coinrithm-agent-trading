from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="PublicPmListingResult")


@_attrs_define
class PublicPmListingResult:
    """How one venue settled its listing, from its own report. Never read from a price.

    Attributes:
        winners (list[str]): Up to three winning outcomes. Empty when the listing was voided or no outcome came true.
        winner_count (int): All winning outcomes, also beyond the ones named.
        answer_count (int): All outcomes of the listing.
        ladder (bool): True for thresholds such as `Above 4.0%`, where every line up to the value came true. `winners`
            then names the last one.
        voided (bool): Every outcome was cancelled by the venue.
    """

    winners: list[str]
    winner_count: int
    answer_count: int
    ladder: bool
    voided: bool
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        winners = self.winners

        winner_count = self.winner_count

        answer_count = self.answer_count

        ladder = self.ladder

        voided = self.voided

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "winners": winners,
                "winnerCount": winner_count,
                "answerCount": answer_count,
                "ladder": ladder,
                "voided": voided,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        winners = cast(list[str], d.pop("winners"))

        winner_count = d.pop("winnerCount")

        answer_count = d.pop("answerCount")

        ladder = d.pop("ladder")

        voided = d.pop("voided")

        public_pm_listing_result = cls(
            winners=winners,
            winner_count=winner_count,
            answer_count=answer_count,
            ladder=ladder,
            voided=voided,
        )

        public_pm_listing_result.additional_properties = d
        return public_pm_listing_result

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
