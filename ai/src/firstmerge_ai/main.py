"""HTTP entry point. Briefs are built by the batch pipeline; this service serves the
on-demand parts (review explanations, rate-limited brief fallback)."""

from fastapi import FastAPI

app = FastAPI(title="FirstMerge AI", version="0.1.0")


@app.get("/livez")
def livez() -> dict[str, str]:
    return {"status": "ok"}
