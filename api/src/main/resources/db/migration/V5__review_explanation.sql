-- Phase 4c (D24): plain-words explanations of review comments on tracked PRs. Written only by
-- the review explainer job (ai/review/batch.py) from the Actions pipeline; the API reads them.
-- One row per review that had words. `failed` rows keep the review from being retried too often.
-- Size: about 1 kB a row; 1,000 users with 10 PRs and 5 reviews each is about 50 MB.
CREATE TABLE review_explanation (
    tracked_pr_id   BIGINT NOT NULL REFERENCES tracked_pr (id) ON DELETE CASCADE,
    review_url      TEXT NOT NULL,                       -- the review's GitHub URL, its identity
    content_hash    TEXT NOT NULL,                       -- of the review's text, to notice edits
    prompt_version  TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
    attempts        INT NOT NULL DEFAULT 1,
    explanation     JSONB,                               -- {summary, actions[{text, comment}]} when ok
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tracked_pr_id, review_url),
    CHECK ((status = 'ok') = (explanation IS NOT NULL))
);
