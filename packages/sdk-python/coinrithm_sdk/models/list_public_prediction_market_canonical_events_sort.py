from enum import Enum


class ListPublicPredictionMarketCanonicalEventsSort(str, Enum):
    VOLUME = "volume"

    def __str__(self) -> str:
        return str(self.value)
