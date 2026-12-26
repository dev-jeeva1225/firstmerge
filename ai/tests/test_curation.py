from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from firstmerge_ai.curation import opted_out, read_opt_outs, score_repo

NOW = datetime(2026, 12, 23, tzinfo=UTC)


def iso(days_ago: float) -> str:
    return (NOW - timedelta(days=days_ago)).isoformat().replace("+00:00", "Z")


def pr(number, author, association, created_days_ago, merged=True, reply_after_h=5.0):
    created = NOW - timedelta(days=created_days_ago)
    reply = (created + timedelta(hours=reply_after_h)).isoformat().replace("+00:00", "Z")
    return {
        "number": number,
        "createdAt": created.isoformat().replace("+00:00", "Z"),
        "state": "MERGED" if merged else "CLOSED",
        "mergedAt": iso(created_days_ago - 1) if merged else None,
        "closedAt": iso(created_days_ago - 1),
        "authorAssociation": association,
        "author": {"login": author, "__typename": "User"},
        "comments": {
            "nodes": [{"createdAt": reply, "authorAssociation": "MEMBER", "author": {"login": "m"}}]
        },
        "reviews": {"nodes": []},
    }


def repo(prs, unassigned=3, pushed_days_ago=2, topics=("spring-boot",)):
    return {
        "nameWithOwner": "acme/shop",
        "databaseId": 1,
        "description": "Shop",
        "stargazerCount": 900,
        "isArchived": False,
        "isFork": False,
        "createdAt": iso(800),
        "pushedAt": iso(pushed_days_ago),
        "primaryLanguage": {"name": "Java"},
        "languages": {"nodes": [{"name": "Java"}]},
        "repositoryTopics": {"nodes": [{"topic": {"name": t}} for t in topics]},
        "defaultBranchRef": {"name": "main"},
        "contributingRoot": {"id": "x"},
        "contributingGithub": None,
        "contributingDocs": None,
        "beginnerIssues": {
            "totalCount": unassigned,
            "nodes": [{"number": i, "assignees": {"totalCount": 0}} for i in range(unassigned)],
        },
        "pullRequests": {"nodes": prs},
    }


def test_welcoming_repo_is_accepted_with_stack_and_metrics():
    prs = [pr(i, f"user{i}", "CONTRIBUTOR", 10 + i, merged=i != 3) for i in range(4)]
    s = score_repo(repo(prs), NOW)
    assert s.accepted, s.reasons
    assert s.stack == ["Java", "Spring Boot"]
    assert s.outside_prs == 4 and s.outside_merged == 3
    assert s.median_first_reply_h == 5.0


def test_stack_comes_from_build_files_when_topics_are_missing():
    data = repo([], topics=())
    data["pom"] = {"text": "<artifactId>spring-boot-starter-web</artifactId>"}
    data["languages"] = {"nodes": [{"name": "Java"}, {"name": "TypeScript"}]}
    data["packageJson"] = {"text": '{"dependencies": {"react": "^19.0.0"}}'}
    assert score_repo(data, NOW).stack == ["Java", "Spring Boot", "TypeScript", "React"]


def test_insiders_and_bots_are_ignored():
    prs = [pr(1, "owner", "MEMBER", 5), pr(2, "dependabot", "CONTRIBUTOR", 5)]
    s = score_repo(repo(prs), NOW)
    assert s.outside_prs == 0
    assert "fewer than 3 outside PRs in the window" in s.reasons


def test_repo_that_never_merges_outsiders_is_rejected():
    prs = [pr(i, f"user{i}", "NONE", 10, merged=False) for i in range(5)]
    s = score_repo(repo(prs), NOW)
    assert not s.accepted
    assert any("closed to outsiders" in r for r in s.reasons)


def test_stale_repo_is_rejected():
    prs = [pr(i, f"user{i}", "CONTRIBUTOR", 10) for i in range(4)]
    s = score_repo(repo(prs, pushed_days_ago=90), NOW)
    assert "no push in 45 days" in s.reasons


def test_bot_replies_do_not_count_as_maintainer_replies():
    p = pr(1, "user1", "CONTRIBUTOR", 10)
    p["comments"]["nodes"][0]["author"] = {"login": "github-actions", "__typename": "Bot"}
    s = score_repo(repo([p]), NOW)
    assert s.median_first_reply_h is None


def test_young_or_single_author_repo_is_rejected():
    prs = [pr(i, "same-user", "CONTRIBUTOR", 10 + i) for i in range(5)]
    data = repo(prs)
    data["createdAt"] = iso(100)
    s = score_repo(data, NOW)
    assert "younger than one year" in s.reasons
    assert any("distinct outside authors" in r for r in s.reasons)


def test_old_prs_fall_outside_the_window():
    prs = [pr(i, f"user{i}", "CONTRIBUTOR", 400) for i in range(5)]
    assert score_repo(repo(prs), NOW).outside_prs == 0


def test_opt_out_list_matches_repos_and_owners_in_any_case():
    opt_outs = read_opt_outs("# comment\n\nAcme/Shop  # issue 12\nbig-org/*\n")
    assert opted_out("acme/shop", opt_outs)
    assert opted_out("ACME/Shop", opt_outs)
    assert opted_out("Big-Org/anything", opt_outs)
    assert not opted_out("acme/other", opt_outs)
    assert not opted_out("big-org-two/x", opt_outs)


def test_opt_out_list_refuses_a_malformed_line():
    with pytest.raises(ValueError, match="not a repo"):
        read_opt_outs("not a repo\n")


def test_the_committed_opt_out_list_parses():
    path = Path(__file__).parents[2] / "data" / "opt-out.txt"
    read_opt_outs(path.read_text())
