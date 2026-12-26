from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.public_pm_outcome_lifecycle_type_0 import PublicPmOutcomeLifecycleType0
    from ..models.public_pm_outcome_prior_probability_type_0 import PublicPmOutcomePriorProbabilityType0
    from ..models.public_pm_outcome_quote_evidence_type_0 import PublicPmOutcomeQuoteEvidenceType0
    from ..models.public_pm_outcome_source_observation_type_0 import PublicPmOutcomeSourceObservationType0
    from ..models.public_pm_outcome_venue_terms import PublicPmOutcomeVenueTerms


T = TypeVar("T", bound="PublicPmOutcome")


@_attrs_define
class PublicPmOutcome:
    """
    Attributes:
        name (str):
        external_market_id (str | Unset):
        open_interest_usd (float | Unset): Event detail, Kalshi multi-market events only (also on
            `representativeOutcome`). This contract's open interest in USD (open contracts times USD notional). Omitted
            elsewhere.
        probability (float | None | Unset): Provider-implied probability on a 0–100 scale (raw venue input; may include
            vig, so a book's outcomes can sum above 100). Execution eligibility and a usable quote are reported by the quote
            endpoint, not inferred from this field alone.
        normalized_probability (float | None | Unset): Vig-removed display probability on a 0–100 scale, proportionally
            normalized so a complete exclusive book sums to ~100. Null when the book is not a complete exclusive book
            (threshold ladders, partial catalogs, non-market sources). This is display context, not an execution quote.
        has_observed_price (bool | Unset): Optional source-data truth flag. `true` means a supported source observation
            validated a usable observed price, including numeric 0; `false` is emitted only for the Rothera explicit writer-
            null marker and means no usable observed price input. Omitted means unknown, legacy, or unsupported source data.
            This flag does not claim live pricing, liquidity, or tradability.
        price_basis (str | Unset): Polymarket, Kalshi and Gemini open outcomes only: what
            `probability` is. `unquoted` means never traded and no usable book,
            so `probability` is not a price (a Polymarket wide-book midpoint
            such as 48 on a 3/93 book, or a stored 0 on Kalshi). `book_mid` is
            the order-book midpoint (Polymarket and Gemini: a spread of 10
            points or less; Kalshi: the venue's quote midpoint). `last_trade`
            is the last traded price (Polymarket and Gemini use it when the
            book is wider than 10 points). Absent when the number is only an
            estimate from a wide book, on other venues, on settled outcomes and
            on responses from an older server (before 2026-09-29; Gemini
            outcomes carry it since contract 1.13.0). Like `hasObservedPrice`,
            it is not an execution quote; use the quote endpoint for
            tradability. A plain string, so a basis added later cannot break
            older clients: treat an unknown value as unknown.
        source_observation (None | PublicPmOutcomeSourceObservationType0 | Unset): Optional bounded provenance for the
            stored outcome price. Null means the supported source marker was unavailable or explicitly null; it does not
            prove that the outcome has no price. Timestamps describe source evidence, not current freshness or executable
            liquidity.
        price_change_24_h (float | None | Unset): Signed outcome probability change in percentage points (-100 to +100;
            probabilities are 0 to 100), not a fraction or relative percent change. For example, 20% to 25.5% is +5.5
            points. The nominal 24h field follows the venue's available lookback basis, which may be a previous-session
            close or an observed-window span rather than exactly 24 hours. Null means unavailable.
        lifecycle (None | PublicPmOutcomeLifecycleType0 | Unset): Per-outcome provider lifecycle evidence. Terminal
            states are results, not live quotes; an open state with providerAcceptingOrders=false is a paused quote.
        prior_probability (None | PublicPmOutcomePriorProbabilityType0 | Unset): Last stored provider quote before the
            outcome closed, when available.
        venue_terms (PublicPmOutcomeVenueTerms | Unset): Venue-published order and settlement terms; null values mean
            unavailable, unreported, or invalid.
        quote_evidence (None | PublicPmOutcomeQuoteEvidenceType0 | Unset): Present only when the request sent
            `includeQuoteEvidence=1`. The
            stored venue book observation for Polymarket and Kalshi outcomes on
            a 0-100 scale (values outside 0-100 are served as null); null for
            other venues or when none is stored. Not an executable quote.
    """

    name: str
    external_market_id: str | Unset = UNSET
    open_interest_usd: float | Unset = UNSET
    probability: float | None | Unset = UNSET
    normalized_probability: float | None | Unset = UNSET
    has_observed_price: bool | Unset = UNSET
    price_basis: str | Unset = UNSET
    source_observation: None | PublicPmOutcomeSourceObservationType0 | Unset = UNSET
    price_change_24_h: float | None | Unset = UNSET
    lifecycle: None | PublicPmOutcomeLifecycleType0 | Unset = UNSET
    prior_probability: None | PublicPmOutcomePriorProbabilityType0 | Unset = UNSET
    venue_terms: PublicPmOutcomeVenueTerms | Unset = UNSET
    quote_evidence: None | PublicPmOutcomeQuoteEvidenceType0 | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        from ..models.public_pm_outcome_lifecycle_type_0 import PublicPmOutcomeLifecycleType0
        from ..models.public_pm_outcome_prior_probability_type_0 import PublicPmOutcomePriorProbabilityType0
        from ..models.public_pm_outcome_quote_evidence_type_0 import PublicPmOutcomeQuoteEvidenceType0
        from ..models.public_pm_outcome_source_observation_type_0 import PublicPmOutcomeSourceObservationType0

        name = self.name

        external_market_id = self.external_market_id

        open_interest_usd = self.open_interest_usd

        probability: float | None | Unset
        if isinstance(self.probability, Unset):
            probability = UNSET
        else:
            probability = self.probability

        normalized_probability: float | None | Unset
        if isinstance(self.normalized_probability, Unset):
            normalized_probability = UNSET
        else:
            normalized_probability = self.normalized_probability

        has_observed_price = self.has_observed_price

        price_basis = self.price_basis

        source_observation: dict[str, Any] | None | Unset
        if isinstance(self.source_observation, Unset):
            source_observation = UNSET
        elif isinstance(self.source_observation, PublicPmOutcomeSourceObservationType0):
            source_observation = self.source_observation.to_dict()
        else:
            source_observation = self.source_observation

        price_change_24_h: float | None | Unset
        if isinstance(self.price_change_24_h, Unset):
            price_change_24_h = UNSET
        else:
            price_change_24_h = self.price_change_24_h

        lifecycle: dict[str, Any] | None | Unset
        if isinstance(self.lifecycle, Unset):
            lifecycle = UNSET
        elif isinstance(self.lifecycle, PublicPmOutcomeLifecycleType0):
            lifecycle = self.lifecycle.to_dict()
        else:
            lifecycle = self.lifecycle

        prior_probability: dict[str, Any] | None | Unset
        if isinstance(self.prior_probability, Unset):
            prior_probability = UNSET
        elif isinstance(self.prior_probability, PublicPmOutcomePriorProbabilityType0):
            prior_probability = self.prior_probability.to_dict()
        else:
            prior_probability = self.prior_probability

        venue_terms: dict[str, Any] | Unset = UNSET
        if not isinstance(self.venue_terms, Unset):
            venue_terms = self.venue_terms.to_dict()

        quote_evidence: dict[str, Any] | None | Unset
        if isinstance(self.quote_evidence, Unset):
            quote_evidence = UNSET
        elif isinstance(self.quote_evidence, PublicPmOutcomeQuoteEvidenceType0):
            quote_evidence = self.quote_evidence.to_dict()
        else:
            quote_evidence = self.quote_evidence

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "name": name,
            }
        )
        if external_market_id is not UNSET:
            field_dict["externalMarketId"] = external_market_id
        if open_interest_usd is not UNSET:
            field_dict["openInterestUsd"] = open_interest_usd
        if probability is not UNSET:
            field_dict["probability"] = probability
        if normalized_probability is not UNSET:
            field_dict["normalizedProbability"] = normalized_probability
        if has_observed_price is not UNSET:
            field_dict["hasObservedPrice"] = has_observed_price
        if price_basis is not UNSET:
            field_dict["priceBasis"] = price_basis
        if source_observation is not UNSET:
            field_dict["sourceObservation"] = source_observation
        if price_change_24_h is not UNSET:
            field_dict["priceChange24h"] = price_change_24_h
        if lifecycle is not UNSET:
            field_dict["lifecycle"] = lifecycle
        if prior_probability is not UNSET:
            field_dict["priorProbability"] = prior_probability
        if venue_terms is not UNSET:
            field_dict["venueTerms"] = venue_terms
        if quote_evidence is not UNSET:
            field_dict["quoteEvidence"] = quote_evidence

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.public_pm_outcome_lifecycle_type_0 import PublicPmOutcomeLifecycleType0
        from ..models.public_pm_outcome_prior_probability_type_0 import PublicPmOutcomePriorProbabilityType0
        from ..models.public_pm_outcome_quote_evidence_type_0 import PublicPmOutcomeQuoteEvidenceType0
        from ..models.public_pm_outcome_source_observation_type_0 import PublicPmOutcomeSourceObservationType0
        from ..models.public_pm_outcome_venue_terms import PublicPmOutcomeVenueTerms

        d = dict(src_dict)
        name = d.pop("name")

        external_market_id = d.pop("externalMarketId", UNSET)

        open_interest_usd = d.pop("openInterestUsd", UNSET)

        def _parse_probability(data: object) -> float | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(float | None | Unset, data)

        probability = _parse_probability(d.pop("probability", UNSET))

        def _parse_normalized_probability(data: object) -> float | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(float | None | Unset, data)

        normalized_probability = _parse_normalized_probability(d.pop("normalizedProbability", UNSET))

        has_observed_price = d.pop("hasObservedPrice", UNSET)

        price_basis = d.pop("priceBasis", UNSET)

        def _parse_source_observation(data: object) -> None | PublicPmOutcomeSourceObservationType0 | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                source_observation_type_0 = PublicPmOutcomeSourceObservationType0.from_dict(data)

                return source_observation_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmOutcomeSourceObservationType0 | Unset, data)

        source_observation = _parse_source_observation(d.pop("sourceObservation", UNSET))

        def _parse_price_change_24_h(data: object) -> float | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(float | None | Unset, data)

        price_change_24_h = _parse_price_change_24_h(d.pop("priceChange24h", UNSET))

        def _parse_lifecycle(data: object) -> None | PublicPmOutcomeLifecycleType0 | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                lifecycle_type_0 = PublicPmOutcomeLifecycleType0.from_dict(data)

                return lifecycle_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmOutcomeLifecycleType0 | Unset, data)

        lifecycle = _parse_lifecycle(d.pop("lifecycle", UNSET))

        def _parse_prior_probability(data: object) -> None | PublicPmOutcomePriorProbabilityType0 | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                prior_probability_type_0 = PublicPmOutcomePriorProbabilityType0.from_dict(data)

                return prior_probability_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmOutcomePriorProbabilityType0 | Unset, data)

        prior_probability = _parse_prior_probability(d.pop("priorProbability", UNSET))

        _venue_terms = d.pop("venueTerms", UNSET)
        venue_terms: PublicPmOutcomeVenueTerms | Unset
        if isinstance(_venue_terms, Unset):
            venue_terms = UNSET
        else:
            venue_terms = PublicPmOutcomeVenueTerms.from_dict(_venue_terms)

        def _parse_quote_evidence(data: object) -> None | PublicPmOutcomeQuoteEvidenceType0 | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                quote_evidence_type_0 = PublicPmOutcomeQuoteEvidenceType0.from_dict(data)

                return quote_evidence_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | PublicPmOutcomeQuoteEvidenceType0 | Unset, data)

        quote_evidence = _parse_quote_evidence(d.pop("quoteEvidence", UNSET))

        public_pm_outcome = cls(
            name=name,
            external_market_id=external_market_id,
            open_interest_usd=open_interest_usd,
            probability=probability,
            normalized_probability=normalized_probability,
            has_observed_price=has_observed_price,
            price_basis=price_basis,
            source_observation=source_observation,
            price_change_24_h=price_change_24_h,
            lifecycle=lifecycle,
            prior_probability=prior_probability,
            venue_terms=venue_terms,
            quote_evidence=quote_evidence,
        )

        public_pm_outcome.additional_properties = d
        return public_pm_outcome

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
