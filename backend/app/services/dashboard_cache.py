"""Small process-local cache for the shared teacher dashboard.

Authentication is always performed by FastAPI before the route is called.
Dashboard data is currently global. Include class IDs in the key if that changes.
"""
from collections import OrderedDict
from concurrent.futures import Future
from datetime import datetime
from functools import wraps
from threading import Lock
from time import monotonic
from zoneinfo import ZoneInfo

from app.core.config import settings

_TTL = 30
_CAPACITY = 64
_lock = Lock()
_results = OrderedDict()
_pending = {}


def invalidate_dashboard():
    with _lock:
        _results.clear()
        # Readers already waiting can finish, but cannot populate the new cache.
        _pending.clear()


def cached_dashboard(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if args or "db" not in kwargs or kwargs.get("date_from") or kwargs.get("date_to"):
            return fn(*args, **kwargs)
        params = tuple(sorted((k, v) for k, v in kwargs.items() if k != "db"))
        day = datetime.now(ZoneInfo(settings.DEFAULT_TIMEZONE)).date()
        key = (kwargs["db"].get_bind(), day, fn.__name__, params)
        with _lock:
            entry = _results.get(key)
            if entry and monotonic() < entry[0]:
                _results.move_to_end(key)
                return entry[1]
            pending = _pending.get(key)
            if pending is None:
                future = _pending[key] = Future()
        if pending is not None:
            return pending.result()
        try:
            result = fn(**kwargs)
            with _lock:
                if _pending.get(key) is future:
                    _results[key] = (monotonic() + _TTL, result)
                    if len(_results) > _CAPACITY:
                        _results.popitem(last=False)
            future.set_result(result)
            return result
        except BaseException as exc:
            future.set_exception(exc)
            raise
        finally:
            with _lock:
                if _pending.get(key) is future:
                    del _pending[key]
    return wrapper
