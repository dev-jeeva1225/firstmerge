-- Phase 1: what the sync job needs to run incrementally, plus the health score.

-- Newest PR updatedAt already stored, so the next run only fetches newer changes.
ALTER TABLE repo ADD COLUMN prs_synced_until TIMESTAMPTZ;

-- False when the repo is archived or no longer in the curated list: its issues stop being served.
ALTER TABLE repo ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE;

-- Maintainers (owner, member, collaborator) are excluded from newcomer metrics.
-- GitHub's association reflects current status, which is right for maintainers.
ALTER TABLE pr_history ADD COLUMN author_is_insider BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE repo_health ADD COLUMN outside_pr_count INT NOT NULL DEFAULT 0;
ALTER TABLE repo_health ADD COLUMN score NUMERIC(5, 1);

CREATE INDEX issue_repo_idx ON issue (repo_id);

-- One row per sync run, for monitoring and the README.
CREATE TABLE sync_run (
    id               BIGSERIAL PRIMARY KEY,
    started_at       TIMESTAMPTZ NOT NULL,
    finished_at      TIMESTAMPTZ,
    status           TEXT NOT NULL,          -- RUNNING | OK | PARTIAL | FAILED
    repos_ok         INT NOT NULL DEFAULT 0,
    repos_failed     INT NOT NULL DEFAULT 0,
    rate_limit_left  INT,
    message          TEXT
);

-- Did an outside author have a merged PR before the sync backfill window? Checked once per
-- author and repo with a batched search, so long-time contributors are never counted as
-- newcomers just because their earlier merges are older than the history we keep.
CREATE TABLE prior_contributor (
    repo_id          BIGINT NOT NULL REFERENCES repo(id) ON DELETE CASCADE,
    author           TEXT NOT NULL,
    has_prior_merge  BOOLEAN NOT NULL,
    checked_at       TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (repo_id, author)
);
