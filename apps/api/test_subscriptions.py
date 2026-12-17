import pytest
from finance import Unavailable
from subscriptions import covered_periods


def test_prepaid_periods_require_continuous_coverage():
    first = {"start": 5, "end": 10}
    second = {"start": 10, "end": 15}
    later = {"start": 20, "end": 25}
    assert covered_periods([second, first, later], 7) == [first, second]
    assert covered_periods([second], 7) == []
    assert covered_periods([second], 10) == [second]
    assert covered_periods([first, later], 16) == [first]
    with pytest.raises(Unavailable):
        covered_periods([first, {"start": 9, "end": 11}], 7)
