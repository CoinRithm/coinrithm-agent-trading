from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar

from attrs import define as _attrs_define

if TYPE_CHECKING:
    from ..models.public_pm_canonical_prices_rows_item import PublicPmCanonicalPricesRowsItem
    from ..models.public_pm_canonical_prices_venues_item import PublicPmCanonicalPricesVenuesItem


T = TypeVar("T", bound="PublicPmCanonicalPrices")


@_attrs_define
class PublicPmCanonicalPrices:
    """One column per venue, one row per outcome, most likely first, at most
    ten. Outcomes pair by identical label only (case, accents and spacing
    aside); Yes/No, leftover buckets and number-only labels never pair. An
    identical label does not prove identical contract rules.

        Attributes:
            venues (list[PublicPmCanonicalPricesVenuesItem]):
            rows (list[PublicPmCanonicalPricesRowsItem]):
    """

    venues: list[PublicPmCanonicalPricesVenuesItem]
    rows: list[PublicPmCanonicalPricesRowsItem]

    def to_dict(self) -> dict[str, Any]:
        venues = []
        for venues_item_data in self.venues:
            venues_item = venues_item_data.to_dict()
            venues.append(venues_item)

        rows = []
        for rows_item_data in self.rows:
            rows_item = rows_item_data.to_dict()
            rows.append(rows_item)

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "venues": venues,
                "rows": rows,
            }
        )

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

        public_pm_canonical_prices = cls(
            venues=venues,
            rows=rows,
        )

        return public_pm_canonical_prices
