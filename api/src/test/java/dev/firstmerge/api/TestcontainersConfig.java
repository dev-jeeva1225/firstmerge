package dev.firstmerge.api;

import dev.firstmerge.api.github.Sleeper;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Shared test infrastructure: one Postgres container, a fixed clock, instant retries. */
@TestConfiguration(proxyBeanMethods = false)
public class TestcontainersConfig {

    public static final Instant NOW = Instant.parse("2026-12-23T00:00:00Z");

    @Bean
    @ServiceConnection
    PostgreSQLContainer postgres() {
        return new PostgreSQLContainer("postgres:16-alpine");
    }

    @Bean
    @Primary
    Clock fixedClock() {
        return Clock.fixed(NOW, ZoneOffset.UTC);
    }

    @Bean
    @Primary
    Sleeper noSleep() {
        return d -> {};
    }
}
