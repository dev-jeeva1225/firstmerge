package dev.firstmerge.api.track;

import java.util.Optional;
import java.util.regex.Pattern;

/** A pull request link a user pasted, parsed strictly: github.com only, nothing else trusted. */
record PrRef(String owner, String name, int number) {

    private static final Pattern URL = Pattern.compile(
            "^https://github\\.com/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))/([A-Za-z0-9._-]{1,100})/pull/(\\d{1,7})(?:[/?#].*)?$");

    static Optional<PrRef> parse(String url) {
        if (url == null || url.length() > 300) {
            return Optional.empty();
        }
        var m = URL.matcher(url.trim());
        if (!m.matches() || m.group(2).equals(".") || m.group(2).equals("..")) {
            return Optional.empty();
        }
        int number = Integer.parseInt(m.group(3));
        return number > 0 ? Optional.of(new PrRef(m.group(1), m.group(2), number)) : Optional.empty();
    }

    String repo() {
        return owner + "/" + name;
    }
}
