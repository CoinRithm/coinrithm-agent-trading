from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar

from attrs import define as _attrs_define

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.public_pm_canonical_prices_rows_item import PublicPmCanonicalPricesRowsItem
    from ..models.public_pm_canonical_prices_venues_item import PublicPmCanonicalPricesVenuesItem


T = TypeVar("T", bound="PublicPmCanonicalPrices")


@_attrs_define
class PublicPmCanonicalPrices:
    """One column per venue, one row per outcome, most likely first, at most
    ten. Outcomes pair by the same label (case, accents and spacing aside)
    and, since 28 December 2026, by labels that name the same thing in
    other words, such as "25 bps increase" and "Hike 25bps"; `aliases` then
    lists the other wordings. The pairing reads labels and titles, never
    prices. A shared row does not prove identical contract rules.

        Attributes:
            venues (list[PublicPmCanonicalPricesVenuesItem]):
            rows (list[PublicPmCanonicalPricesRowsItem]):
            shared_answer_count (int | Unset): Outcomes two or more venues share, also beyond the ten rows.
    """

    venues: list[PublicPmCanonicalPricesVenuesItem]
    rows: list[PublicPmCanonicalPricesRowsItem]
    shared_answer_count: int | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        venues = []
        for venues_item_data in self.venues:
            venues_item = venues_item_data.to_dict()
            venues.append(venues_item)

        rows = []
        for rows_item_data in self.rows:
            rows_item = rows_item_data.to_dict()
            rows.append(rows_item)

        shared_answer_count = self.shared_answer_count

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "venues": venues,
                "rows": rows,
            }
        )
        if shared_answer_count is not UNSET:
            field_dict["sharedAnswerCount"] = shared_answer_count

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.public_pm_canonical_prices_rows_item import PublicPmCanonicalPricesRowsItem
        from ..models.public_pm_canonical_prices_venues_item import PublicPmCanonicalPricesVenuesItem

        d = dict(src_dict)
        venues = []
        _venues = d.pop("venues")
        for venues_item_data in _venues:
            venues_item = PublicPmCanonicalPricesVenuesItem.from_dict(venues_item_data)

            venues.append(venues_item)

        rows = []
        _rows = d.pop("rows")
        for rows_item_data in _rows:
            rows_item = PublicPmCanonicalPricesRowsItem.from_dict(rows_item_data)

            rows.append(rows_item)

        shared_answer_count = d.pop("sharedAnswerCount", UNSET)

        public_pm_canonical_prices = cls(
            venues=venues,
            rows=rows,
            shared_answer_count=shared_answer_count,
        )

        return public_pm_canonical_prices
