from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define

from ..types import UNSET, Unset

T = TypeVar("T", bound="PublicPmCanonicalPricesRowsItem")


@_attrs_define
class PublicPmCanonicalPricesRowsItem:
    """
    Attributes:
        name (str):
        probabilities (list[float | None]): In `venues` order, in percent (0-100); null where that venue
            has no price for the outcome.
        aliases (list[str] | Unset): How other venues word the same outcome; empty when they all use `name`.
    """

    name: str
    probabilities: list[float | None]
    aliases: list[str] | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        name = self.name

        probabilities = []
        for probabilities_item_data in self.probabilities:
            probabilities_item: float | None
            probabilities_item = probabilities_item_data
            probabilities.append(probabilities_item)

        aliases: list[str] | Unset = UNSET
        if not isinstance(self.aliases, Unset):
            aliases = self.aliases

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "name": name,
                "probabilities": probabilities,
            }
        )
        if aliases is not UNSET:
            field_dict["aliases"] = aliases

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        name = d.pop("name")

        probabilities = []
        _probabilities = d.pop("probabilities")
        for probabilities_item_data in _probabilities:

            def _parse_probabilities_item(data: object) -> float | None:
                if data is None:
                    return data
                return cast(float | None, data)

            probabilities_item = _parse_probabilities_item(probabilities_item_data)

            probabilities.append(probabilities_item)

        aliases = cast(list[str], d.pop("aliases", UNSET))

        public_pm_canonical_prices_rows_item = cls(
            name=name,
            probabilities=probabilities,
            aliases=aliases,
        )

        return public_pm_canonical_prices_rows_item
