"""
Provider-agnostic LLM client using the OpenAI-compatible API.

Works with any OpenAI-compatible backend — set LLM_BASE_URL in .env to switch:
  - OpenAI (default): leave LLM_BASE_URL empty
  - Ollama (local, free): LLM_BASE_URL=http://localhost:11434/v1  LLM_API_KEY=ollama
  - Groq (free tier): LLM_BASE_URL=https://api.groq.com/openai/v1
  - Together AI: LLM_BASE_URL=https://api.together.xyz/v1
  - Any vLLM / LM Studio endpoint

Copyright (C) 2026 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only
"""

import time
import asyncio
import logging
from typing import Optional, Iterator, AsyncIterator

from openai import OpenAI, AsyncOpenAI, APIError

from app.core.config import settings

logger = logging.getLogger(__name__)


# Why an LLM call failed, so callers can tell users what happened.
LLM_FAILURE_QUOTA = "quota"  # HTTP 429, rate limit or quota exhausted
LLM_FAILURE_NOT_CONFIGURED = "not_configured"  # no API key, or the key was rejected
LLM_FAILURE_ERROR = "error"  # anything else
LLM_FAILURE_REASONS = (LLM_FAILURE_QUOTA, LLM_FAILURE_NOT_CONFIGURED, LLM_FAILURE_ERROR)


class LLMUnavailableError(Exception):
    """The LLM could not produce a response. ``reason`` is one of LLM_FAILURE_REASONS."""

    def __init__(self, message: str, reason: str = LLM_FAILURE_ERROR):
        super().__init__(message)
        self.reason = reason if reason in LLM_FAILURE_REASONS else LLM_FAILURE_ERROR


class LLMNotConfiguredError(LLMUnavailableError, ValueError):
    """No LLM API key is configured. Still a ValueError for older callers."""

    def __init__(self, message: str):
        super().__init__(message, reason=LLM_FAILURE_NOT_CONFIGURED)


def classify_llm_error(exc: BaseException) -> str:
    """Return why an LLM call failed: quota, not_configured or error.

    Walks the exception chain, so a wrapped provider error is still recognised.
    """
    seen: set[int] = set()
    current: Optional[BaseException] = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        reason = getattr(current, "reason", None)
        if isinstance(current, LLMUnavailableError) and reason in LLM_FAILURE_REASONS:
            return reason
        status_code = getattr(current, "status_code", None)
        if status_code == 429:
            return LLM_FAILURE_QUOTA
        if status_code == 401:
            return LLM_FAILURE_NOT_CONFIGURED
        message = str(current).lower()
        if "rate limit" in message or "rate_limit" in message or "quota" in message:
            return LLM_FAILURE_QUOTA
        current = current.__cause__ or current.__context__
    return LLM_FAILURE_ERROR


def _will_not_recover_soon(exc: BaseException, reason: str) -> bool:
    """A rejected key or a daily/billing quota won't clear within the retry window.

    Per-minute rate limits can, so those are still retried.
    """
    if reason == LLM_FAILURE_NOT_CONFIGURED:
        return True
    if reason == LLM_FAILURE_QUOTA:
        message = str(exc).lower()
        return "per day" in message or "quota" in message
    return False


class LLMClient:
    """
    Thin, provider-agnostic LLM wrapper supporting both sync and async operations.

    Uses the OpenAI chat-completions interface, which is supported by OpenAI,
    Ollama, Groq, Together AI, vLLM, LM Studio, and most OSS inference servers.
    Configure via environment variables — no code change needed to switch providers.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        model: Optional[str] = None,
        timeout: Optional[float] = None,
    ):
        self.api_key = api_key or settings.LLM_API_KEY
        self.base_url = base_url or settings.LLM_BASE_URL or None
        self.model = model or settings.LLM_MODEL
        self.timeout = timeout if timeout is not None else getattr(settings, "LLM_TIMEOUT", 30.0)

        if not self.api_key:
            raise LLMNotConfiguredError(
                "LLM_API_KEY is not set. "
                "For Ollama (local, free) set LLM_API_KEY=ollama and LLM_BASE_URL=http://localhost:11434/v1"
            )

        self.client = OpenAI(
            api_key=self.api_key,
            base_url=self.base_url,
            timeout=self.timeout,
        )
        self.aclient = AsyncOpenAI(
            api_key=self.api_key,
            base_url=self.base_url,
            timeout=self.timeout,
        )
        logger.info(
            "LLMClient ready — model=%s base_url=%s timeout=%.1f",
            self.model,
            self.base_url or "OpenAI default",
            self.timeout,
        )

    def call(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        temperature: float = 0.7,
        max_tokens: int = 1024,
        max_retries: int = 3,
        retry_delay: float = 2.0,
        timeout: Optional[float] = None,
    ) -> str:
        """
        Send a prompt and return the response text.

        Args:
            prompt: User message
            system_prompt: Optional system instruction
            temperature: Sampling temperature (0.0–2.0)
            max_tokens: Maximum response tokens
            max_retries: Retry attempts on transient API errors
            retry_delay: Initial retry delay in seconds (exponential back-off)
            timeout: Optional per-request timeout override

        Returns:
            Model response as a string

        Raises:
            Exception: If all retry attempts fail
        """
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        t_out = timeout if timeout is not None else self.timeout

        for attempt in range(max_retries):
            try:
                response = self.client.chat.completions.create(
                    model=self.model,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    timeout=t_out,
                )
                return response.choices[0].message.content or ""

            except APIError as e:
                logger.error(
                    "LLM API error occurred — model=%s attempt=%d/%d status_code=%s error=%s",
                    self.model,
                    attempt + 1,
                    max_retries,
                    getattr(e, "status_code", "None"),
                    str(e),
                )
                reason = classify_llm_error(e)
                if _will_not_recover_soon(e, reason):
                    # Retrying only holds the worker and burns more requests.
                    raise LLMUnavailableError(
                        f"LLM API call failed ({reason}): {e}", reason=reason
                    ) from e
                if attempt < max_retries - 1:
                    wait = retry_delay * (2**attempt)
                    logger.warning(
                        "LLM API error (attempt %d): %s — retrying in %.1fs",
                        attempt + 1,
                        e,
                        wait,
                    )
                    time.sleep(wait)
                else:
                    raise LLMUnavailableError(
                        f"LLM API call failed after {max_retries} attempts: {e}",
                        reason=reason,
                    ) from e

    def stream(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        temperature: float = 0.7,
        max_tokens: int = 1024,
        max_retries: int = 3,
        retry_delay: float = 2.0,
        timeout: Optional[float] = None,
    ) -> Iterator[str]:
        """
        Stream a response token-by-token.

        Args:
            prompt: User message
            system_prompt: Optional system instruction
            temperature: Sampling temperature (0.0–2.0)
            max_tokens: Maximum response tokens
            max_retries: Retry attempts on transient API errors
            retry_delay: Initial retry delay in seconds (exponential back-off)
            timeout: Optional per-request timeout override

        Yields:
            Text chunks as they arrive

        Note:
            Wraps the openai stream in try/finally so that when the consumer
            closes this generator (e.g. on client disconnect), the underlying
            HTTP response is released — otherwise tokens keep generating /
            billing after nobody is listening.
        """
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        t_out = timeout if timeout is not None else self.timeout

        stream = None
        for attempt in range(max_retries):
            try:
                stream = self.client.chat.completions.create(
                    model=self.model,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    stream=True,
                    timeout=t_out,
                )
                break
            except APIError as e:
                logger.error(
                    "LLM API stream error occurred — model=%s attempt=%d/%d status_code=%s error=%s",
                    self.model,
                    attempt + 1,
                    max_retries,
                    getattr(e, "status_code", "None"),
                    str(e),
                )
                if attempt < max_retries - 1:
                    wait = retry_delay * (2**attempt)
                    logger.warning(
                        "LLM API stream error (attempt %d): %s — retrying in %.1fs",
                        attempt + 1,
                        e,
                        wait,
                    )
                    time.sleep(wait)
                else:
                    raise Exception(
                        f"LLM API stream call failed after {max_retries} attempts: {e}"
                    ) from e

        if stream is None:
            raise Exception("LLM API stream creation failed.")

        try:
            for chunk in stream:
                delta = chunk.choices[0].delta.content
                if delta:
                    yield delta
        except Exception as e:
            logger.error("Error during LLM stream generation: %s", e)
            raise

    async def acall(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        temperature: float = 0.7,
        max_tokens: int = 1024,
        max_retries: int = 3,
        retry_delay: float = 2.0,
        timeout: Optional[float] = None,
    ) -> str:
        """
        Send an async prompt and return the response text.

        Args:
            prompt: User message
            system_prompt: Optional system instruction
            temperature: Sampling temperature (0.0–2.0)
            max_tokens: Maximum response tokens
            max_retries: Retry attempts on transient API errors
            retry_delay: Initial retry delay in seconds (exponential back-off)
            timeout: Optional per-request timeout override

        Returns:
            Model response as a string

        Raises:
            Exception: If all retry attempts fail
        """
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        t_out = timeout if timeout is not None else self.timeout

        for attempt in range(max_retries):
            try:
                response = await self.aclient.chat.completions.create(
                    model=self.model,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    timeout=t_out,
                )
                return response.choices[0].message.content or ""

            except APIError as e:
                logger.error(
                    "LLM API async error occurred — model=%s attempt=%d/%d status_code=%s error=%s",
                    self.model,
                    attempt + 1,
                    max_retries,
                    getattr(e, "status_code", "None"),
                    str(e),
                )
                if attempt < max_retries - 1:
                    wait = retry_delay * (2**attempt)
                    logger.warning(
                        "LLM API async error (attempt %d): %s — retrying in %.1fs",
                        attempt + 1,
                        e,
                        wait,
                    )
                    await asyncio.sleep(wait)
                else:
                    raise Exception(
                        f"LLM API async call failed after {max_retries} attempts: {e}"
                    ) from e

    async def astream(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        temperature: float = 0.7,
        max_tokens: int = 1024,
        max_retries: int = 3,
        retry_delay: float = 2.0,
        timeout: Optional[float] = None,
    ) -> AsyncIterator[str]:
        """
        Stream an async response token-by-token.

        Args:
            prompt: User message
            system_prompt: Optional system instruction
            temperature: Sampling temperature (0.0–2.0)
            max_tokens: Maximum response tokens
            max_retries: Retry attempts on transient API errors
            retry_delay: Initial retry delay in seconds (exponential back-off)
            timeout: Optional per-request timeout override

        Yields:
            Text chunks as they arrive
        """
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        t_out = timeout if timeout is not None else self.timeout

        stream = None
        for attempt in range(max_retries):
            try:
                stream = await self.aclient.chat.completions.create(
                    model=self.model,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    stream=True,
                    timeout=t_out,
                )
                break
            except APIError as e:
                logger.error(
                    "LLM API async stream error occurred — model=%s attempt=%d/%d status_code=%s error=%s",
                    self.model,
                    attempt + 1,
                    max_retries,
                    getattr(e, "status_code", "None"),
                    str(e),
                )
                if attempt < max_retries - 1:
                    wait = retry_delay * (2**attempt)
                    logger.warning(
                        "LLM API async stream error (attempt %d): %s — retrying in %.1fs",
                        attempt + 1,
                        e,
                        wait,
                    )
                    await asyncio.sleep(wait)
                else:
                    raise Exception(
                        f"LLM API async stream call failed after {max_retries} attempts: {e}"
                    ) from e

        if stream is None:
            raise Exception("LLM API async stream creation failed.")

        try:
            async for chunk in stream:
                delta = chunk.choices[0].delta.content
                if delta:
                    yield delta
        except Exception as e:
            logger.error("Error during LLM async stream generation: %s", e)
            raise
