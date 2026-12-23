package dev.firstmerge.api.health;

import dev.firstmerge.api.catalog.Records.Health;
import dev.firstmerge.api.catalog.Records.PullRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Repo health from PR history (DECISIONS D6). Pure: no I/O, easy to test.
 *
 * <p>A newcomer PR is a PR by an outside author (not owner, member or collaborator) who had no
 * earlier merged PR in the repo. Authors with merges older than the stored history are passed in
 * as {@code priorContributors} (checked once per author by the sync) and never count as newcomers.
 *
 * <ul>
 *   <li>Newcomer merge rate: merged / decided newcomer PRs opened in the window, smoothed with
 *       one virtual merged and one virtual rejected PR (Laplace), so 1 of 1 is not 100%.
 *   <li>Median first reply: hours from opening to the first human maintainer comment or review,
 *       over newcomer PRs in the window. A PR that never got a reply counts with the time it has
 *       waited (until closed, or until now), so ignoring most PRs cannot look fast.
 *   <li>Closed to outsiders: enough decided outside PRs in the window and none merged.
 *   <li>Score 0–100: 60 × smoothed merge rate + 40 × reply speed, where a reply in one day gives
 *       0.5 of the speed points. Null when there are too few newcomer PRs to judge.
 * </ul>
 */
public final class HealthScorer {

    private final Duration window;
    private final int minNewcomerPrs;
    private final int closedMinDecided;

    public HealthScorer(Duration window, int minNewcomerPrs, int closedMinDecided) {
        this.window = window;
        this.minNewcomerPrs = minNewcomerPrs;
        this.closedMinDecided = closedMinDecided;
    }

    public Health score(long repoId, List<PullRequest> history, Instant now) {
        return score(repoId, history, java.util.Set.of(), now);
    }

    public Health score(long repoId, List<PullRequest> history, java.util.Set<String> priorContributors, Instant now) {
        Instant since = now.minus(window);
        List<PullRequest> outside = history.stream()
                .filter(pr -> !pr.authorIsInsider())
                .sorted(Comparator.comparing(PullRequest::createdAt))
                .toList();

        Map<String, Instant> firstMergeByAuthor = new HashMap<>();
        for (PullRequest pr : outside) {
            if (pr.mergedAt() != null) {
                firstMergeByAuthor.merge(pr.author(), pr.mergedAt(), (a, b) -> a.isBefore(b) ? a : b);
            }
        }

        int outsideInWindow = 0;
        int outsideDecided = 0;
        int outsideMerged = 0;
        int newcomerDecided = 0;
        int newcomerMerged = 0;
        List<Double> replyHours = new ArrayList<>();

        for (PullRequest pr : outside) {
            if (pr.createdAt().isBefore(since)) {
                continue;
            }
            outsideInWindow++;
            boolean decided = pr.mergedAt() != null || pr.closedAt() != null;
            if (decided) {
                outsideDecided++;
                if (pr.mergedAt() != null) {
                    outsideMerged++;
                }
            }
            Instant firstMerge = firstMergeByAuthor.get(pr.author());
            boolean newcomer = !priorContributors.contains(pr.author())
                    && (firstMerge == null || !firstMerge.isBefore(pr.createdAt()));
            if (!newcomer) {
                continue;
            }
            if (decided) {
                newcomerDecided++;
                if (pr.mergedAt() != null) {
                    newcomerMerged++;
                }
            }
            Instant replyOrWait = pr.firstMaintainerReplyAt() != null
                    ? pr.firstMaintainerReplyAt()
                    : (pr.closedAt() != null ? pr.closedAt() : now);
            replyHours.add(Duration.between(pr.createdAt(), replyOrWait).toMinutes() / 60.0);
        }

        Double rate = newcomerDecided == 0 ? null : round((newcomerMerged + 1.0) / (newcomerDecided + 2.0), 3);
        Double median = replyHours.isEmpty() ? null : round(median(replyHours), 1);
        boolean closed = outsideDecided >= closedMinDecided && outsideMerged == 0;
        Double score = null;
        if (newcomerDecided >= minNewcomerPrs && rate != null && median != null) {
            double speed = 1.0 / (1.0 + median / 24.0);
            score = round(60 * rate + 40 * speed, 1);
        }
        return new Health(repoId, median, rate, newcomerDecided, outsideInWindow, score, closed, now);
    }

    private static double median(List<Double> values) {
        List<Double> sorted = values.stream().sorted().toList();
        int n = sorted.size();
        return n % 2 == 1 ? sorted.get(n / 2) : (sorted.get(n / 2 - 1) + sorted.get(n / 2)) / 2.0;
    }

    private static double round(double value, int places) {
        double f = Math.pow(10, places);
        return Math.round(value * f) / f;
    }
}
