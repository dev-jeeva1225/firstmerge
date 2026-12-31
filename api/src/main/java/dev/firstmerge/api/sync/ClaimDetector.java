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

    /** The whole issue. "I'll take the French files" claims one part of a checklist, so the rest stays free. */
    private static final String THIS = "(?:this|it)\\b(?! (?:area|part|section|file|piece|slice)\\b)";

    /**
     * Verbs that mean taking the issue. "take a look" and a bare "try" do not count: they are
     * how people ask questions or debug, not how they claim work.
     */
    private static final String ACTION = "(?:work on|(?:start|begin) work(?:ing)? on " + THIS
            + "|pick (?:up )?" + THIS + "|tackle|take (?:" + THIS + "|on\\b)(?! a look)"
            + "|take (?:a (?:stab|shot|crack) at|over|care of) " + THIS
            + "|give " + THIS + " a (?:try|go|shot)"
            + "|try (?:to fix|fixing|this|it)(?! (?:with|on|out|again))"
            + "|fix " + THIS
            // Only "this": "I'll write it up" and "I'll handle it" are often about something else.
            + "|(?:claim|own|handle|implement|write) this\\b"
            + "|contribute to this issue)";

    /** "If anyone would like to work on this" invites others; it does not claim. */
    private static final String NOT_OTHERS = "(?<!\\b(?:anyone|anybody|someone|somebody|everyone|who|whoever|you|they|people|others|else) )";

    /** "@bob, want to pick this up?" asks someone else: no question mark may end the same sentence. */
    private static final String NOT_ASKED = "(?![^.!?\\n]{0,80}\\?)";

    /** Runs on text with single spaces, see {@link #claims}. No "\\s*" after "^": it is slow on many blank lines. */
    static final Pattern CLAIM = Pattern.compile(
            "(?i)(\\bi(?:'|’)?d (?:like|love) to " + ACTION
                    + "|" + NOT_OTHERS + "\\bwould (?:like|love) to " + ACTION
                    + "|(?:\\bi |^|[.!?,] )(?:want to|wanna) " + ACTION + NOT_ASKED
                    + "|\\b(?:can|could|may) i (?:please )?" + ACTION
                    + "|\\b(?:can|could) (?:i|you) (?:please )?(?:be assigned|assign (?:this|it|me))"
                    + "|\\bassign (?:this|it|this issue) to me"
                    + "|\\b(?:please|kindly) assign me"
                    + "|^ ?assign me\\b"
                    + "|\\bi(?:'|’)?ll " + ACTION
                    + "|\\bi(?:'|’)?m (?:currently |already |now )?(?:working on|taking|claiming) " + THIS
                    + "|\\bi am (?:currently |already |now )?(?:working on|taking|claiming) " + THIS
                    + "|\\bi(?:(?:'|’)?ve| have) (?:already |just )?(?:claimed|taken|started (?:working )?on|been working on) "
                    + "(?:" + THIS + "|a fix\\b)"
                    + "|\\bi will " + ACTION
                    + "|\\blet me " + ACTION
                    + "|\\binterested in (?:working on|(?:taking|owning|claiming|fixing) " + THIS + ")"
                    // Without "I", only as the start of a sentence: "Claiming this.", "Hi, picking this up".
                    + "|(?:^ ?|[.!?,] )(?:claiming|taking|working on|picking up) " + THIS + NOT_ASKED
                    + "|(?:^ ?|[.!?,] )picking " + THIS + " up"
                    // A PR that only mentions the issue is not in GitHub's list of closing PRs (D35).
                    + "|(?:\\bi |\\bi(?:'|’)?ve |\\bi have |^ ?|[.!?,] )(?:just |already |also )?(?:opened|raised|submitted|created) (?:(?:a |the )?(?:draft )?(?:pr|pull request)\\b[^.\\n]{0,80}?|#\\d+) "
                    + "(?:for|to fix|fixing|to address|addressing) " + THIS
                    + "|^ ?/(?:assign|take|claim)\\b)",
            Pattern.MULTILINE);

    /** Lines quoted from someone else's comment. */
    private static final Pattern QUOTED = Pattern.compile("(?m)^[ \\t]*>.*$");
    private static final Pattern SPACES = Pattern.compile("[ \\t\\u00a0]+");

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
                .filter(c -> c.body() != null && claims(c.body()))
                .max(Comparator.comparing(Comment::createdAt))
                .map(c -> new Claim(true, c.author(), c.url()))
                .orElse(Claim.NONE);
    }

    /** Whether the comment's own words take the issue. Markdown shows repeated spaces as one, so they count as one. */
    static boolean claims(String body) {
        String own = QUOTED.matcher(body).replaceAll("");
        return CLAIM.matcher(SPACES.matcher(own).replaceAll(" ")).find();
    }
}
