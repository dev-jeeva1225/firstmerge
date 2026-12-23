-- Core catalogue: curated repos, their health, beginner issues and generated briefs.
-- Users and tracked PRs arrive in a later migration (Phase 4).

CREATE TABLE repo (
    id                  BIGINT PRIMARY KEY,           -- GitHub databaseId
    full_name           TEXT NOT NULL UNIQUE,         -- owner/name
    stack               TEXT[] NOT NULL DEFAULT '{}', -- e.g. {Java,Spring Boot}
    description         TEXT,
    stars               INT NOT NULL DEFAULT 0,
    default_branch      TEXT NOT NULL DEFAULT 'main',
    has_contributing    BOOLEAN NOT NULL DEFAULT FALSE,
    closed_to_outsiders BOOLEAN NOT NULL DEFAULT FALSE,
    opted_out           BOOLEAN NOT NULL DEFAULT FALSE,
    last_activity_at    TIMESTAMPTZ,
    synced_at           TIMESTAMPTZ
);

-- Raw PR history behind the health score. "Newcomer" is computed from this table,
-- not from GitHub's authorAssociation (DECISIONS D6).
CREATE TABLE pr_history (
    repo_id                   BIGINT NOT NULL REFERENCES repo(id) ON DELETE CASCADE,
    number                    INT NOT NULL,
    author                    TEXT NOT NULL,
    created_at                TIMESTAMPTZ NOT NULL,
    merged_at                 TIMESTAMPTZ,
    closed_at                 TIMESTAMPTZ,
    first_maintainer_reply_at TIMESTAMPTZ,
    PRIMARY KEY (repo_id, number)
);
CREATE INDEX pr_history_author_idx ON pr_history (repo_id, author, created_at);

CREATE TABLE repo_health (
    repo_id              BIGINT PRIMARY KEY REFERENCES repo(id) ON DELETE CASCADE,
    median_first_reply_h NUMERIC(8, 1),
    newcomer_merge_rate  NUMERIC(4, 3),
    newcomer_pr_count    INT NOT NULL DEFAULT 0,
    computed_at          TIMESTAMPTZ NOT NULL
);

CREATE TABLE issue (
    id             BIGINT PRIMARY KEY,                -- GitHub databaseId
    repo_id        BIGINT NOT NULL REFERENCES repo(id) ON DELETE CASCADE,
    number         INT NOT NULL,
    title          TEXT NOT NULL,
    body_excerpt   TEXT,
    labels         TEXT[] NOT NULL DEFAULT '{}',
    state          TEXT NOT NULL,                     -- OPEN | CLOSED
    assignee       TEXT,
    claimed        BOOLEAN NOT NULL DEFAULT FALSE,
    claimed_by     TEXT,
    claim_evidence TEXT,                              -- URL of the comment or "assignee"
    difficulty_est TEXT,                              -- EASY | MEDIUM | HARD
    comment_count  INT NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL,
    UNIQUE (repo_id, number)
);
CREATE INDEX issue_open_idx ON issue (state, claimed) WHERE state = 'OPEN';

CREATE TABLE brief (
    issue_id       BIGINT PRIMARY KEY REFERENCES issue(id) ON DELETE CASCADE,
    commit_sha     TEXT NOT NULL,
    content        JSONB NOT NULL,                    -- files, flow, stops, steps, highlighted snippets
    model          TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
