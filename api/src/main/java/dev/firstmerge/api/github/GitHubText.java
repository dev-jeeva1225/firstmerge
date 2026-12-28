package dev.firstmerge.api.github;

/**
 * Text from GitHub, made safe to store. Postgres refuses the NUL character in {@code text} and
 * {@code jsonb}, and one issue or review that contains it would fail the whole repo's sync (seen
 * on the first production sync). It is never meaningful in a title or a comment, so it is dropped.
 */
public final class GitHubText {

    private GitHubText() {}

    public static String clean(String text) {
        return text == null || text.indexOf('\u0000') < 0 ? text : text.replace("\u0000", "");
    }
}
