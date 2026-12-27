package dev.firstmerge.api.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ProductionSettingsTest {

    private static final String NEON = "jdbc:postgresql://ep-quiet-1.eu-central-1.aws.neon.tech/firstmerge?sslmode=require";
    private static final String SITE = "https://firstmerge.vercel.app";

    private static FirstMergeProperties.Auth auth(String publicUrl, String clientId) {
        return new FirstMergeProperties.Auth(publicUrl, clientId, clientId.isEmpty() ? "" : "secret", "https://github.com");
    }

    @Test
    void completeProductionSettingsPass() {
        assertThat(ProductionSettings.problems(NEON, auth(SITE, "Iv1.abc"), false)).isEmpty();
    }

    @Test
    void theLocalDefaultsAreAllRefused() {
        assertThat(ProductionSettings.problems(
                        "jdbc:postgresql://localhost:5432/firstmerge", auth("http://localhost:5173", ""), false))
                .hasSize(3)
                .anyMatch(p -> p.contains("SPRING_DATASOURCE_URL"))
                .anyMatch(p -> p.contains("FIRSTMERGE_PUBLIC_URL"))
                .anyMatch(p -> p.contains("GITHUB_CLIENT_ID"));
    }

    @Test
    void aMissingDatabaseUrlOrPlainHttpSiteIsRefused() {
        assertThat(ProductionSettings.problems("", auth(SITE, "Iv1.abc"), false)).hasSize(1);
        assertThat(ProductionSettings.problems(NEON, auth("http://firstmerge.vercel.app", "Iv1.abc"), false))
                .containsExactly("FIRSTMERGE_PUBLIC_URL must be the site's https address");
    }

    @Test
    void everyFormOfALocalDatabaseIsCaught() {
        assertThat(ProductionSettings.isLocal("jdbc:postgresql://localhost:5432,localhost:5433/db")).isTrue();
        assertThat(ProductionSettings.isLocal("jdbc:postgresql://db.neon.tech,127.0.0.2/db")).isTrue();
        assertThat(ProductionSettings.isLocal("jdbc:postgresql:///db")).isTrue();
        assertThat(ProductionSettings.isLocal("jdbc:postgresql:db")).isTrue();
        assertThat(ProductionSettings.isLocal("jdbc:postgresql://0.0.0.0/db")).isTrue();
        assertThat(ProductionSettings.isLocal("jdbc:postgresql://[::1]:5432/db")).isTrue();
        assertThat(ProductionSettings.isLocal(NEON)).isFalse();
        assertThat(ProductionSettings.isLocal("jdbc:postgresql://a.neon.tech:5432,b.neon.tech/db")).isFalse();
        assertThat(ProductionSettings.isLocal("https://firstmerge.vercel.app")).isFalse();
    }

    @Test
    void theLoadTestNeedsOnlyARealDatabase() {
        assertThat(ProductionSettings.problems(
                        "jdbc:postgresql://fm-load-db:5432/fm", auth("http://localhost:5173", ""), true))
                .isEmpty();
        assertThat(ProductionSettings.problems("jdbc:postgresql://127.0.0.1/fm", auth(SITE, ""), true))
                .hasSize(1);
    }
}
