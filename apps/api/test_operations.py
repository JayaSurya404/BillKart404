from uuid import uuid4

import pytest
from operations import Operation
from pydantic import ValidationError


def test_pilot_monitor_only_accepts_bounded_days_and_pagination():
    assert Operation(action="pilot_monitor", days_back=30, offset=20).days_back == 30
    for fields in [
        {"days_back": -1},
        {"days_back": 31},
        {"days_back": True},
        {"shop": uuid4()},
        {"revision": 1},
        {"search": "shop"},
        {"queue": "support"},
        {"readiness_confirmed": True},
    ]:
        with pytest.raises(ValidationError):
            Operation.model_validate({"action": "pilot_monitor", **fields})
    with pytest.raises(ValidationError):
        Operation(action="list", days_back=1)


def test_audit_is_read_only_and_scoped():
    shop = uuid4()
    assert Operation(action="audit", shop=shop, offset=20).shop == shop
    assert Operation(action="list", queue="subscriptions").shop is None
    for invalid in [
        {"action": "audit"},
        {"action": "audit", "shop": shop, "revision": 1},
        {"action": "audit", "shop": shop, "search": "all"},
        {"action": "audit", "shop": shop, "queue": "finance"},
        {"action": "list", "queue": "unknown"},
        {"action": "export", "shop": shop},
        {"action": "approve", "shop": shop},
    ]:
        with pytest.raises(ValidationError):
            Operation.model_validate(invalid)
