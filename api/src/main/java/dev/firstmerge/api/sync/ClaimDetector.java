package dev.firstmerge.api.sync;

import dev.firstmerge.api.catalog.Records.Claim;
import dev.firstmerge.api.catalog.Records.Comment;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Decides whether someone already took an issue (v0, rule-based).
 *
 * <p>An issue is claimed when it has an assignee, or when a non-maintainer, non-bot comment
 * within the claim TTL says they are taking it. Claims older than the TTL expire: abandoned
 * claims are common on beginner issues. Precision and recall are measured in the evals
 * (PLAN.md section 6).
 */
public final class ClaimDetector {

    static final Pattern CLAIM = Pattern.compile(
            "(?i)(\\bi(?:'|’)?d (?:like|love) to (?:work on|take|pick|try|tackle)"
                    + "|\\b(?:can|could|may) i (?:work on|take|pick|try|tackle|be assigned)"
                    + "|\\bassign (?:this|it) to me"
                    + "|\\bplease assign me"
                    + "|\\bi(?:'|’)?ll (?:work on|take|pick up|tackle)"
                    + "|\\bi(?:'|’)?m (?:currently )?working on (?:this|it)"
                    + "|\\bi am (?:currently )?working on (?:this|it)"
                    + "|\\bi will (?:work on|take|pick up)"
                    + "|\\blet me (?:work on|take|try)"
                    + "|\\binterested in working on"
                    + "|^\\s*/(?:assign|take)\\b)",
            Pattern.MULTILINE);

    private final Duration ttl;

    public ClaimDetector(Duration ttl) {
        this.ttl = ttl;
    }

    public Claim detect(String assignee, List<Comment> comments, Instant now) {
        if (assignee != null && !assignee.isBlank()) {
            return new Claim(true, assignee, "assignee");
        }
        Instant cutoff = now.minus(ttl);
        return comments.stream()
                .filter(c -> !c.insider() && !c.bot() && c.author() != null)
                .filter(c -> c.createdAt() != null && c.createdAt().isAfter(cutoff))
                .filter(c -> c.body() != null && CLAIM.matcher(c.body()).find())
                .max(Comparator.comparing(Comment::createdAt))
                .map(c -> new Claim(true, c.author(), c.url()))
                .orElse(Claim.NONE);
    }
}
