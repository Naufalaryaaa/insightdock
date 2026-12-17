from collections.abc import AsyncGenerator
from typing import TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.telemetry import current_span, trace

T = TypeVar("T", bound=BaseModel)
settings = get_settings()

# Approximate Gemini 2.5 Flash pricing (USD per 1M tokens) for telemetry estimation
INPUT_COST_PER_1M = 0.15
OUTPUT_COST_PER_1M = 0.60


def estimate_cost_usd(prompt_tokens: int, completion_tokens: int) -> float:
    return (prompt_tokens / 1_000_000) * INPUT_COST_PER_1M + (
        completion_tokens / 1_000_000
    ) * OUTPUT_COST_PER_1M


class GeminiClient:
    """Thin, testable wrapper over the official google-genai SDK."""

    def __init__(self, api_key: str | None = None):
        key = api_key or settings.gemini_api_key
        if not key:
            raise RuntimeError(
                "GEMINI_API_KEY is not configured. Set it in .env to enable AI features."
            )
        self.client = genai.Client(api_key=key)
        self.chat_model = settings.gemini_chat_model
        self.embedding_model = settings.gemini_embedding_model
        self.embedding_dim = settings.embedding_dimension

    @trace(kind="llm", name="gemini.embed_texts", capture_input=False, capture_output=False)
    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        current_span().set(
            model=self.embedding_model,
            text_count=len(texts),
            dimension=self.embedding_dim,
        )
        if not texts:
            return []
        embeddings: list[list[float]] = []
        batch_size = 32
        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            response = self.client.models.embed_content(
                model=self.embedding_model,
                contents=batch,
                config=types.EmbedContentConfig(output_dimensionality=self.embedding_dim),
            )
            for item in response.embeddings:
                embeddings.append(list(item.values))
        return embeddings

    @trace(kind="llm", name="gemini.generate_structured", capture_input=True, capture_output=False)
    def generate_structured(
        self,
        prompt: str,
        response_schema: type[T],
        system_instruction: str | None = None,
        temperature: float = 0.1,
    ) -> tuple[T, int, int]:
        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=temperature,
            response_mime_type="application/json",
            response_schema=response_schema,
        )
        response = self.client.models.generate_content(
            model=self.chat_model,
            contents=prompt,
            config=config,
        )
        usage = response.usage_metadata
        prompt_tokens = int(getattr(usage, "prompt_token_count", 0) or 0)
        completion_tokens = int(getattr(usage, "candidates_token_count", 0) or 0)
        parsed = response_schema.model_validate_json(response.text)
        current_span().set(response_schema=response_schema.__name__, temperature=temperature)
        current_span().set_llm_usage(
            self.chat_model,
            prompt_tokens,
            completion_tokens,
            cost_usd=estimate_cost_usd(prompt_tokens, completion_tokens),
        )
        current_span().set_output(parsed.model_dump(mode="json"))
        return parsed, prompt_tokens, completion_tokens

    @trace(kind="llm", name="gemini.stream_text", capture_input=True, capture_output=False)
    async def stream_text(
        self,
        prompt: str,
        system_instruction: str | None = None,
        temperature: float = 0.2,
    ) -> AsyncGenerator[dict, None]:
        """Yields {'type': 'token', 'text': ...} and final {'type': 'usage', ...}."""
        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=temperature,
        )
        prompt_tokens = 0
        completion_tokens = 0
        emitted: list[str] = []
        stream = self.client.models.generate_content_stream(
            model=self.chat_model,
            contents=prompt,
            config=config,
        )
        for chunk in stream:
            if chunk.text:
                emitted.append(chunk.text)
                yield {"type": "token", "text": chunk.text}
            if getattr(chunk, "usage_metadata", None):
                usage = chunk.usage_metadata
                prompt_tokens = int(getattr(usage, "prompt_token_count", prompt_tokens) or 0)
                completion_tokens = int(
                    getattr(usage, "candidates_token_count", completion_tokens) or 0
                )
        current_span().set(temperature=temperature)
        current_span().set_llm_usage(
            self.chat_model,
            prompt_tokens,
            completion_tokens,
            cost_usd=estimate_cost_usd(prompt_tokens, completion_tokens),
        )
        current_span().set_output("".join(emitted))
        yield {
            "type": "usage",
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
        }
