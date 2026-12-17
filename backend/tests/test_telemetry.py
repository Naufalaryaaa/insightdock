import asyncio
from types import SimpleNamespace

import pytest

from app.core import telemetry


class _MemoryExporter:
    def __init__(self) -> None:
        self.spans: list[dict] = []

    def export(self, span: dict) -> None:
        self.spans.append(span)

    def flush(self) -> None:
        return None


async def test_telemetry_noop_fallback(monkeypatch):
    monkeypatch.setattr(telemetry, "_probe", None)

    assert telemetry.is_probe_installed() is False
    assert (
        telemetry.init_telemetry(
            SimpleNamespace(
                probe_api_key="dev-key",
                probe_endpoint="http://localhost:8100",
                probe_project="insightdock",
                probe_enabled=True,
            )
        )
        is False
    )
    telemetry.flush_telemetry()

    @telemetry.trace
    def sync_fn(x: int) -> int:
        telemetry.current_span().set(step="sync").set_llm_usage("m", 1, 2, cost_usd=0.001)
        return x + 1

    @telemetry.trace(kind="chain", name="async_fn")
    async def async_fn(x: int) -> int:
        with telemetry.span("inner_sync", kind="tool") as s:
            s.set(ok=True)
        async with telemetry.span("inner_async", kind="retrieval") as s2:
            s2.set_output([1, 2])
        return sync_fn(x)

    @telemetry.trace(kind="llm", name="stream_fn")
    async def stream_fn(n: int):
        for i in range(n):
            yield await async_fn(i)

    items = [item async for item in stream_fn(2)]
    assert items == [1, 2]


async def test_telemetry_active_probe_mode(monkeypatch):
    if not telemetry.is_probe_installed():
        pytest.skip("probe-llm SDK is not installed in this environment")

    import probe
    from probe import _tracing

    exp = _MemoryExporter()
    _tracing.configure(exp, project="insightdock-test")
    try:

        @telemetry.trace(kind="llm", name="child.sync")
        def child_sync(prompt: str) -> str:
            telemetry.current_span().set_llm_usage("gemini-2.5-flash", 100, 25, cost_usd=0.00003)
            return prompt.upper()

        @telemetry.trace(kind="chain", name="parent.stream")
        async def parent_stream(q: str):
            res = await asyncio.to_thread(child_sync, q)
            telemetry.current_span().set(route="rag_only")
            yield res

        out = [chunk async for chunk in parent_stream("halo")]
        assert out == ["HALO"]

        parent_span = next(s for s in exp.spans if s["name"] == "parent.stream")
        child_span = next(s for s in exp.spans if s["name"] == "child.sync")
        assert child_span["trace_id"] == parent_span["trace_id"]
        assert child_span["parent_id"] == parent_span["span_id"]
        assert parent_span["attributes"]["route"] == "rag_only"
        assert child_span["attributes"]["llm.model"] == "gemini-2.5-flash"
        assert child_span["attributes"]["llm.prompt_tokens"] == 100
        assert child_span["attributes"]["llm.completion_tokens"] == 25
        assert child_span["output"] == "HALO"

        calls: list[dict] = []
        monkeypatch.setattr(
            probe,
            "init",
            lambda **kw: calls.append(kw),
        )
        assert (
            telemetry.init_telemetry(
                SimpleNamespace(
                    probe_api_key="secret",
                    probe_endpoint="http://localhost:8100",
                    probe_project="insightdock",
                    probe_enabled=True,
                )
            )
            is True
        )
        assert (
            telemetry.init_telemetry(
                SimpleNamespace(
                    probe_api_key="",
                    probe_endpoint="http://localhost:8100",
                    probe_project="insightdock",
                    probe_enabled=True,
                )
            )
            is False
        )
        assert calls[0]["api_key"] == "secret"
        assert calls[1]["api_key"] is None
    finally:
        _tracing.configure(None)
