-- Phase 4b (D23): PRs a signed-in user asked FirstMerge to follow. Everything here is public
-- GitHub data, read with the app's own token. Reviews (with their text) feed the Merge
-- timeline now and the review explainer (4c) later.
CREATE TABLE tracked_pr (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES app_user (github_id) ON DELETE CASCADE,
    repo            TEXT NOT NULL,                       -- owner/name, as GitHub spells it
    number          INT NOT NULL,
    title           TEXT NOT NULL,
    url             TEXT NOT NULL,
    state           TEXT NOT NULL CHECK (state IN ('OPEN', 'MERGED', 'CLOSED')),
    draft           BOOLEAN NOT NULL,
    review_decision TEXT,                                -- APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED
    checks          TEXT,                                -- SUCCESS, FAILURE, PENDING, ERROR, EXPECTED
    issue_number    INT,                                 -- the issue it closes, if linked
    additions       INT NOT NULL,
    deletions       INT NOT NULL,
    changed_files   INT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL,
    merged_at       TIMESTAMPTZ,
    closed_at       TIMESTAMPTZ,
    merged_by       TEXT,
    reviews         JSONB NOT NULL DEFAULT '[]',
    added_at        TIMESTAMPTZ NOT NULL,
    last_synced_at  TIMESTAMPTZ NOT NULL,
    UNIQUE (user_id, repo, number)
);

CREATE INDEX tracked_pr_open_idx ON tracked_pr (last_synced_at) WHERE state = 'OPEN';
