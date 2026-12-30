"""Rules for the workflows that call this module."""

from pathlib import Path

WORKFLOWS = Path(__file__).parents[2] / ".github/workflows"


def test_briefs_never_reads_the_committed_sample_catalogue():
    # The store is pruned against the catalogue, so a run on the small committed sample would
    # delete the pages of every repo that is not in it.
    text = (WORKFLOWS / "briefs.yml").read_text()
    assert "web/public/data" not in text
    assert "gh run download" in text
