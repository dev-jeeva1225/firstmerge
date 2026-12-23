"""The only LLM client in FirstMerge (root CLAUDE.md, AI rule 7).

Every call goes through `LlmClient`: an ordered chain of free providers, explicit timeouts,
one retry on transient errors, a daily call budget per provider, and a local model last.
"""

from firstmerge_ai.llm.client import (
    Budget,
    LlmClient,
    LlmError,
    LlmResult,
    Provider,
    default_chain,
    load_local_env,
)

__all__ = [
    "Budget",
    "LlmClient",
    "LlmError",
    "LlmResult",
    "Provider",
    "default_chain",
    "load_local_env",
]
