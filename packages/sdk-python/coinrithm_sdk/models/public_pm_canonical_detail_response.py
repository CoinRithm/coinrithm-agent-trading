from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.public_pm_canonical_consensus import PublicPmCanonicalConsensus
    from ..models.public_pm_canonical_consensus_point import PublicPmCanonicalConsensusPoint
    from ..models.public_pm_canonical_detail_response_canonical import PublicPmCanonicalDetailResponseCanonical
    from ..models.public_pm_canonical_detail_response_lineage_item import PublicPmCanonicalDetailResponseLineageItem
    from ..models.public_pm_canonical_detail_response_members_item import PublicPmCanonicalDetailResponseMembersItem
    from ..models.public_pm_canonical_detail_response_merged_into_type_0 import (
        PublicPmCanonicalDetailResponseMergedIntoType0,
    )
    from ..models.public_pm_canonical_detail_response_topics_item import PublicPmCanonicalDetailResponseTopicsItem
    from ..models.public_pm_canonical_lead import PublicPmCanonicalLead
    from ..models.public_pm_canonical_prices import PublicPmCanonicalPrices


T = TypeVar("T", bound="PublicPmCanonicalDetailResponse")


@_attrs_define
class PublicPmCanonicalDetailResponse:
    """
    Attributes:
        canonical (PublicPmCanonicalDetailResponseCanonical):
        members (list[PublicPmCanonicalDetailResponseMembersItem]):
        lineage (list[PublicPmCanonicalDetailResponseLineageItem]):
        merged_into (None | PublicPmCanonicalDetailResponseMergedIntoType0 | Unset):
        consensus (None | PublicPmCanonicalConsensus | Unset): Current cross-venue consensus for this question, or null
            when no
            open member holds a current reference that passes selection, or when
            that reference is about another deadline or line than the
            question's own. Absent on a merged canonical.
        lead (None | PublicPmCanonicalLead | Unset): The one answer for a place where only one fits, such as a headline,
            from the most traded open listing that has one (real money first).
            It fits `endDate`: of a series of deadlines the one the question
            ends with, of a ladder the line that says the most, of a game a
            side and never a bet beside it. Null when no open listing prices
            such an answer. Absent on a merged canonical.
        consensus_history (list[PublicPmCanonicalConsensusPoint] | Unset): Daily consensus tape, oldest first, up to 90
            days. A series is
            returned only when one outcome identity holds for the whole window;
            otherwise it is empty. Each point carries its own row's identity.
            Absent on a merged canonical.
        prices (None | PublicPmCanonicalPrices | Unset): Outcomes that two or more venues share, priced by each; null
            when
            there are none. Absent on a merged canonical.
        topics (list[PublicPmCanonicalDetailResponseTopicsItem] | Unset): Subjects most of the listings carry, the main
            ones first. Absent on
            a merged canonical.
        family_slug (None | str | Unset): Recurring family the question belongs to, such as
            `fomc-fed-meetings` or `cpi-releases`; null for none. Absent on a
            merged canonical.
        end_date (datetime.datetime | None | Unset): When the question ends: the first deadline ahead among the open
            listings people trade, or among all open ones when nobody trades.
            Venues pad their closing times, so the first one is closest to the
            event. A venue known to stop early gives way to a day right after
            its own that two other venues name or that ends a month. Midnight
            UTC stands for a day without a time. Null when no open listing has
            a deadline ahead. Absent on a merged canonical.
    """

    canonical: PublicPmCanonicalDetailResponseCanonical
    members: list[PublicPmCanonicalDetailResponseMembersItem]
    lineage: list[PublicPmCanonicalDetailResponseLineageItem]
    merged_into: None | PublicPmCanonicalDetailResponseMergedIntoType0 | Unset = UNSET
    consensus: None | PublicPmCanonicalConsensus | Unset = UNSET
    lead: None | PublicPmCanonicalLead | Unset = UNSET
    consensus_history: list[PublicPmCanonicalConsensusPoint] | Unset = UNSET
    prices: None | PublicPmCanonicalPrices | Unset = UNSET
    topics: list[PublicPmCanonicalDetailResponseTopicsItem] | Unset = UNSET
    family_slug: None | str | Unset = UNSET
    end_date: datetime.datetime | None | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        from ..models.public_pm_canonical_consensus import PublicPmCanonicalConsensus
        from ..models.public_pm_canonical_detail_response_merged_into_type_0 import (
            PublicPmCanonicalDetailResponseMergedIntoType0,
        )
        from ..models.public_pm_canonical_lead import PublicPmCanonicalLead
        from ..models.public_pm_canonical_prices import PublicPmCanonicalPrices

        canonical = self.canonical.to_dict()

        members = []
        for members_item_data in self.members:
            members_item = members_item_data.to_dict()
            members.append(members_item)

        lineage = []
        for lineage_item_data in self.lineage:
            lineage_item = lineage_item_data.to_dict()
            lineage.append(lineage_item)

        merged_into: dict[str, Any] | None | Unset
        if isinstance(self.merged_into, Unset):
            merged_into = UNSET
        elif isinstance(self.merged_into, PublicPmCanonicalDetailResponseMergedIntoType0):
            merged_into = self.merged_into.to_dict()
        else:
            merged_into = self.merged_into

        consensus: dict[str, Any] | None | Unset
        if isinstance(self.consensus, Unset):
            consensus = UNSET
        elif isinstance(self.consensus, PublicPmCanonicalConsensus):
            consensus = self.consensus.to_dict()
        else:
            consensus = self.consensus

        lead: dict[str, Any] | None | Unset
        if isinstance(self.lead, Unset):
            lead = UNSET
        elif isinstance(self.lead, PublicPmCanonicalLead):
            lead = self.lead.to_dict()
        else:
            lead = self.lead

        consensus_history: list[dict[str, Any]] | Unset = UNSET
        if not isinstance(self.consensus_history, Unset):
            consensus_history = []
            for consensus_history_item_data in self.consensus_history:
                consensus_history_item = consensus_history_item_data.to_dict()
                consensus_history.append(consensus_history_item)

        prices: dict[str, Any] | None | Unset
        if isinstance(self.prices, Unset):
            prices = UNSET
        elif isinstance(self.prices, PublicPmCanonicalPrices):
            prices = self.prices.to_dict()
        else:
            prices = self.prices

        topics: list[dict[str, Any]] | Unset = UNSET
        if not isinstance(self.topics, Unset):
            topics = []
            for topics_item_data in self.topics:
                topics_item = topics_item_data.to_dict()
                topics.append(topics_item)

        family_slug: None | str | Unset
        if isinstance(self.family_slug, Unset):
            family_slug = UNSET
        else:
            family_slug = self.family_slug

        end_date: None | str | Unset
        if isinstance(self.end_date, Unset):
            end_date = UNSET
        elif isinstance(self.end_date, datetime.datetime):
            end_date = self.end_date.isoformat()
        else:
            end_date = self.end_date

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "canonical": canonical,
                "members": members,
                "lineage": lineage,
            }
        )
        if merged_into is not UNSET:
            field_dict["mergedInto"] = merged_into
        if consensus is not UNSET:
            field_dict["consensus"] = consensus
        if lead is not UNSET:
            field_dict["lead"] = lead
        if consensus_history is not UNSET:
            field_dict["consensusHistory"] = consensus_history
        if prices is not UNSET:
            field_dict["prices"] = prices
        if topics is not UNSET:
            field_dict["topics"] = topics
        if family_slug is not UNSET:
            field_dict["familySlug"] = family_slug
        if end_date is not UNSET:
            field_dict["endDate"] = end_date

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.public_pm_canonical_consensus import PublicPmCanonicalConsensus
        from ..models.public_pm_canonical_consensus_point import PublicPmCanonicalConsensusPoint
        from ..models.public_pm_canonical_detail_response_canonical import PublicPmCanonicalDetailResponseCanonical
        from ..models.public_pm_canonical_detail_response_lineage_item import PublicPmCanonicalDetailResponseLineageItem
        from ..models.public_pm_canonical_detail_response_members_item import PublicPmCanonicalDetailResponseMembersItem
        from ..models.public_pm_canonical_detail_response_merged_into_type_0 import (
            PublicPmCanonicalDetailResponseMergedIntoType0,
        )
        from ..models.public_pm_canonical_detail_response_topics_item import PublicPmCanonicalDetailResponseTopicsItem
        from ..models.public_pm_canonical_lead import PublicPmCanonicalLead
        from ..models.public_pm_canonical_prices import PublicPmCanonicalPrices

        d = dict(src_dict)
        canonical = PublicPmCanonicalDetailResponseCanonical.from_dict(d.pop("canonical"))

        members = []
        _members = d.pop("members")
        for members_item_data in _members:
            members_item = PublicPmCanonicalDetailResponseMembersItem.from_dict(members_item_data)

            members.append(members_item)

        lineage = []
        _lineage = d.pop("lineage")
        for lineage_item_data in _lineage:
            lineage_item = PublicPmCanonicalDetailResponseLineageItem.from_dict(lineage_item_data)

            lineage.append(lineage_item)

        def _parse_merged_into(data: object) -> None | PublicPmCanonicalDetailResponseMergedIntoType0 | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                merged_into_type_0 = PublicPmCanonicalDetailResponseMergedIntoType0.from_dict(data)

                return merged_into_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmCanonicalDetailResponseMergedIntoType0 | Unset, data)

        merged_into = _parse_merged_into(d.pop("mergedInto", UNSET))

        def _parse_consensus(data: object) -> None | PublicPmCanonicalConsensus | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                consensus_type_0 = PublicPmCanonicalConsensus.from_dict(data)

                return consensus_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmCanonicalConsensus | Unset, data)

        consensus = _parse_consensus(d.pop("consensus", UNSET))

        def _parse_lead(data: object) -> None | PublicPmCanonicalLead | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                lead_type_0 = PublicPmCanonicalLead.from_dict(data)

                return lead_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmCanonicalLead | Unset, data)

        lead = _parse_lead(d.pop("lead", UNSET))

        _consensus_history = d.pop("consensusHistory", UNSET)
        consensus_history: list[PublicPmCanonicalConsensusPoint] | Unset = UNSET
        if _consensus_history is not UNSET:
            consensus_history = []
            for consensus_history_item_data in _consensus_history:
                consensus_history_item = PublicPmCanonicalConsensusPoint.from_dict(consensus_history_item_data)

                consensus_history.append(consensus_history_item)

        def _parse_prices(data: object) -> None | PublicPmCanonicalPrices | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                prices_type_0 = PublicPmCanonicalPrices.from_dict(data)

                return prices_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmCanonicalPrices | Unset, data)

        prices = _parse_prices(d.pop("prices", UNSET))

        _topics = d.pop("topics", UNSET)
        topics: list[PublicPmCanonicalDetailResponseTopicsItem] | Unset = UNSET
        if _topics is not UNSET:
            topics = []
            for topics_item_data in _topics:
                topics_item = PublicPmCanonicalDetailResponseTopicsItem.from_dict(topics_item_data)

                topics.append(topics_item)

        def _parse_family_slug(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        family_slug = _parse_family_slug(d.pop("familySlug", UNSET))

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

        public_pm_canonical_detail_response = cls(
            canonical=canonical,
            members=members,
            lineage=lineage,
            merged_into=merged_into,
            consensus=consensus,
            lead=lead,
            consensus_history=consensus_history,
            prices=prices,
            topics=topics,
            family_slug=family_slug,
            end_date=end_date,
        )

        return public_pm_canonical_detail_response
