package dev.firstmerge.api.sync;

import dev.firstmerge.api.catalog.Records.Claim;
import dev.firstmerge.api.catalog.Records.Comment;
import dev.firstmerge.api.catalog.Records.LinkedPr;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Decides whether someone already took an issue (v0, rule-based).
 *
 * <p>An issue is claimed when it has an assignee, when an open PR will close it (D35), or when a
 * non-maintainer, non-bot comment within the claim TTL says they are taking it. Comment claims
 * older than the TTL expire: abandoned claims are common on beginner issues. An open PR counts at
 * any age, and stops counting when it is closed.
 */
public final class ClaimDetector {

    /**
     * Verbs that mean taking the issue. "take a look" and a bare "try" do not count: they are
     * how people ask questions or debug, not how they claim work.
     */
    private static final String ACTION = "(?:work on|pick (?:up )?(?:this|it)|tackle|take (?:this|it|on)(?! a look)"
            + "|try (?:to fix|fixing|this|it)(?! (?:with|on|out|again))|fix (?:this|it))";

    static final Pattern CLAIM = Pattern.compile(
            "(?i)(\\bi(?:'|’)?d (?:like|love) to " + ACTION
                    + "|\\bi would (?:like|love) to " + ACTION
                    + "|\\bi want to " + ACTION
                    + "|\\b(?:can|could|may) i (?:please )?" + ACTION
                    + "|\\b(?:can|could) (?:i|you) (?:please )?(?:be assigned|assign (?:this|it|me))"
                    + "|\\bassign (?:this|it|this issue) to me"
                    + "|\\bplease assign me"
                    + "|\\bi(?:'|’)?ll " + ACTION
                    + "|\\bi(?:'|’)?m (?:currently )?working on (?:this|it)"
                    + "|\\bi am (?:currently )?working on (?:this|it)"
                    + "|\\bi will " + ACTION
                    + "|\\blet me " + ACTION
                    + "|\\binterested in working on"
                    + "|^\\s*/(?:assign|take)\\b)",
            Pattern.MULTILINE);

    private final Duration ttl;

    public ClaimDetector(Duration ttl) {
        this.ttl = ttl;
    }

    public Claim detect(String assignee, LinkedPr openPr, List<Comment> comments, Instant now) {
        if (assignee != null && !assignee.isBlank()) {
            return new Claim(true, assignee, "assignee");
        }
        if (openPr != null) {
            return new Claim(true, openPr.author(), openPr.url());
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
