"""Optional Probe observability shim.

When `probe-llm` is installed and configured, spans are exported to Probe.
Otherwise every helper becomes a cheap no-op so InsightDock deploys and CI
runs cleanly without requiring an external observability service.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, TypeVar

try:
    import probe as _probe
except ImportError:  # pragma: no cover - tested explicitly via monkeypatch
    _probe = None

F = TypeVar("F", bound=Callable[..., Any])


class _NoopSpan:
    """No-op span returned when the Probe SDK is not installed."""

    attributes: dict[str, Any] = {}

    def set(self, **attributes: Any) -> _NoopSpan:
        return self

    def set_output(self, output: Any) -> _NoopSpan:
        return self

    def set_llm_usage(
        self,
        model: str,
        prompt_tokens: int,
        completion_tokens: int,
        cost_usd: float | None = None,
    ) -> _NoopSpan:
        return self

    def fail(self, exc: BaseException) -> None:
        return None

    def end(self) -> None:
        return None


class _NoopSpanContext:
    """No-op sync/async context manager matching `probe.span(...)`."""

    def __init__(self) -> None:
        self._span = _NoopSpan()

    def __enter__(self) -> _NoopSpan:
        return self._span

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        return None

    async def __aenter__(self) -> _NoopSpan:
        return self._span

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        return None


def is_probe_installed() -> bool:
    return _probe is not None


def init_telemetry(settings: Any) -> bool:
    """Configure Probe exporter if the SDK is installed and configured."""
    if _probe is None:
        return False
    enabled = bool(getattr(settings, "probe_enabled", True))
    api_key = getattr(settings, "probe_api_key", "") or ""
    endpoint = getattr(settings, "probe_endpoint", "http://localhost:8100")
    project = getattr(settings, "probe_project", "insightdock")
    _probe.init(
        api_key=api_key or None,
        endpoint=endpoint,
        project=project,
        enabled=enabled,
    )
    return bool(enabled and api_key)


def flush_telemetry() -> None:
    if _probe is not None:
        _probe.flush()


def current_span() -> Any:
    if _probe is not None:
        return _probe.current_span()
    return _NoopSpan()


def span(name: str, kind: str = "default", input: Any = None) -> Any:
    if _probe is not None:
        return _probe.span(name, kind=kind, input=input)
    return _NoopSpanContext()


def trace(
    fn: F | None = None,
    *,
    name: str | None = None,
    kind: str = "default",
    capture_input: bool = True,
    capture_output: bool = True,
) -> Any:
    """Decorator delegating to `probe.trace` when installed, or identity no-op."""
    if _probe is not None:
        return _probe.trace(
            fn,
            name=name,
            kind=kind,
            capture_input=capture_input,
            capture_output=capture_output,
        )

    def decorate(func: F) -> F:
        return func

    return decorate(fn) if fn is not None else decorate
