package dev.firstmerge.api.github;

import java.time.Duration;

/** Indirection over Thread.sleep so retry tests run instantly. */
@FunctionalInterface
public interface Sleeper {

    void sleep(Duration duration) throws InterruptedException;

    Sleeper REAL = d -> Thread.sleep(d.toMillis());
}
