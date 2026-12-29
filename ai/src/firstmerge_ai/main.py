"""HTTP entry point, kept as a stub with a liveness check. It is not deployed: briefs and
review explanations are built by batch jobs in GitHub Actions (D21, D24, D31)."""

from fastapi import FastAPI

app = FastAPI(title="FirstMerge AI", version="0.1.0")


@app.get("/livez")
def livez() -> dict[str, str]:
    return {"status": "ok"}
