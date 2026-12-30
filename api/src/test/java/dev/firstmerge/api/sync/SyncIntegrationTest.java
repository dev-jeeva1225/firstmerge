package dev.firstmerge.api.sync;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.containing;
import static com.github.tomakehurst.wiremock.client.WireMock.matching;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.github.tomakehurst.wiremock.junit5.WireMockExtension;
import dev.firstmerge.api.TestcontainersConfig;
import dev.firstmerge.api.catalog.Records.SeedRepo;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Full sync against recorded GitHub responses, then the read API on the stored data. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
class SyncIntegrationTest {

    @RegisterExtension
    static WireMockExtension gh = WireMockExtension.newInstance().options(wireMockConfig().dynamicPort()).build();

    @DynamicPropertySource
    static void github(DynamicPropertyRegistry registry) {
        registry.add("firstmerge.github.base-url", gh::baseUrl);
        registry.add("firstmerge.github.token", () -> "test-token");
        registry.add("firstmerge.sync.max-pr-pages", () -> "1");
    }

    @org.junit.jupiter.api.BeforeEach
    void cleanDatabase() {
        jdbc.sql("TRUNCATE repo, sync_run CASCADE").update();
    }

    @Autowired
    SyncService sync;

    @Autowired
    dev.firstmerge.api.profile.ProfileDao profileDao;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    MockMvc mvc;

    static final SeedRepo SHOP = new SeedRepo("acme/shop", List.of("Java", "Spring Boot"));

    static String comment(String author, String association, String body, String at) {
        return """
                {"url": "https://github.com/acme/shop/issues/1#%s", "createdAt": "%s", "body": "%s",
                 "authorAssociation": "%s", "author": {"login": "%s", "__typename": "User"}}
                """.formatted(author, at, body, association, author);
    }

    static String issue(long id, int number, String title, String assignee, String comments) {
        String assignees = assignee == null ? "[]" : "[{\"login\": \"" + assignee + "\"}]";
        return """
                {"databaseId": %d, "number": %d, "title": "%s", "body": "Steps to reproduce...",
                 "createdAt": "2026-11-01T00:00:00Z", "updatedAt": "2026-12-20T00:00:00Z",
                 "labels": {"nodes": [{"name": "good first issue"}]},
                 "assignees": {"nodes": %s},
                 "comments": {"totalCount": 1, "nodes": [%s]}}
                """.formatted(id, number, title, assignees, comments);
    }

    static String pr(int number, String author, String association, String created, String merged, String closed,
            String replyAt) {
        String reply = replyAt == null ? "" : """
                {"createdAt": "%s", "authorAssociation": "MEMBER", "author": {"login": "maint", "__typename": "User"}}
                """.formatted(replyAt);
        return """
                {"number": %d, "createdAt": "%s", "updatedAt": "%s", "mergedAt": %s, "closedAt": %s,
                 "authorAssociation": "%s", "author": {"login": "%s", "__typename": "%s"},
                 "comments": {"nodes": [%s]}, "reviews": {"nodes": []}}
                """.formatted(number, created, created, q(merged), q(closed), association, author,
                author.endsWith("[bot]") ? "Bot" : "User", reply);
    }

    static String q(String v) {
        return v == null ? "null" : "\"" + v + "\"";
    }

    static final String ISSUES = """
            {"data": {"rateLimit": {"remaining": 4900, "resetAt": "2026-12-23T01:00:00Z"},
             "repository": {
               "databaseId": 1001, "nameWithOwner": "acme/shop", "description": "Coffee shop API",
               "stargazerCount": 900, "pushedAt": "2026-12-22T00:00:00Z", "isArchived": false,
               "defaultBranchRef": {"name": "main"},
               "contributingRoot": {"id": "x"}, "contributingGithub": null, "contributingDocs": null,
               "issues": {"pageInfo": {"hasNextPage": false, "endCursor": null}, "nodes": [%s, %s, %s, %s, %s]}}}}
            """.formatted(
            issue(10, 10, "Return 400 for negative quantity", null, comment("x", "NONE", "Also on Windows", "2026-12-20T00:00:00Z")),
            issue(11, 11, "Assigned\\u0000 issue", "bob", comment("x", "NONE", "ok", "2026-12-20T00:00:00Z")),
            issue(12, 12, "Claimed in a comment", null, comment("carol", "NONE", "Can I work on this?", "2026-12-21T00:00:00Z")),
            issue(13, 13, "Stale claim", null, comment("dave", "NONE", "Can I work on this?", "2026-10-01T00:00:00Z")),
            issue(14, 14, "Open PR", null, "").replaceFirst("\\{", """
                    {"closedByPullRequestsReferences": {"nodes": [{"url": "https://github.com/acme/shop/pull/90",
                     "state": "OPEN", "author": {"login": "erin"}, "repository": {"databaseId": 1001}}]},
                    """));

    static final String PRS = """
            {"data": {"rateLimit": {"remaining": 4890, "resetAt": "2026-12-23T01:00:00Z"},
             "repository": {"pullRequests": {"pageInfo": {"hasNextPage": false, "endCursor": null}, "nodes": [%s]}}}}
            """.formatted(String.join(",",
            pr(1, "u1", "CONTRIBUTOR", "2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z", "2026-11-02T00:00:00Z", "2026-11-01T02:00:00Z"),
            pr(2, "u2", "CONTRIBUTOR", "2026-11-05T00:00:00Z", "2026-11-06T00:00:00Z", "2026-11-06T00:00:00Z", "2026-11-05T02:00:00Z"),
            pr(3, "u3", "CONTRIBUTOR", "2026-11-10T00:00:00Z", "2026-11-11T00:00:00Z", "2026-11-11T00:00:00Z", "2026-11-10T02:00:00Z"),
            pr(4, "u4", "NONE", "2026-11-15T00:00:00Z", null, "2026-11-16T00:00:00Z", "2026-11-15T10:00:00Z"),
            pr(5, "maint", "MEMBER", "2026-11-20T00:00:00Z", "2026-11-20T01:00:00Z", "2026-11-20T01:00:00Z", null),
            pr(6, "dependabot[bot]", "CONTRIBUTOR", "2026-11-21T00:00:00Z", "2026-11-21T01:00:00Z", "2026-11-21T01:00:00Z", null)));

    void stubGitHub() {
        gh.stubFor(post(urlEqualTo("/graphql")).withRequestBody(matchingJsonPath("$.query", containing("RepoIssues")))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(ISSUES)));
        gh.stubFor(post(urlEqualTo("/graphql")).withRequestBody(matchingJsonPath("$.query", containing("RepoPullRequests")))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(PRS)));
        // u4 has merges from before the stored history, so u4 is not a newcomer.
        gh.stubFor(post(urlEqualTo("/graphql")).withRequestBody(matchingJsonPath("$.query", containing("PriorMerges")))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody("""
                        {"data": {"rateLimit": {"remaining": 4880},
                         "a0": {"issueCount": 0}, "a1": {"issueCount": 0}, "a2": {"issueCount": 0},
                         "a3": {"issueCount": 2}}}
                        """)));
    }

    @Test
    void syncStoresIssuesClaimsHistoryAndHealthThenServesThem() throws Exception {
        stubGitHub();

        var result = sync.syncAll(List.of(SHOP));
        assertThat(result.status()).isEqualTo("OK");

        var claimed = jdbc.sql("SELECT number FROM issue WHERE claimed ORDER BY number").query(Integer.class).list();
        assertThat(claimed).containsExactly(11, 12, 14);
        assertThat(jdbc.sql("SELECT claim_evidence FROM issue WHERE number = 14").query(String.class).single())
                .isEqualTo("https://github.com/acme/shop/pull/90");
        // The mapper reads a missing field as "no PR", so the query itself must ask for it.
        gh.verify(postRequestedFor(urlEqualTo("/graphql")).withRequestBody(matchingJsonPath("$.query", matching(
                "(?s).*closedByPullRequestsReferences\\(first: 10\\) \\{\\s*"
                        + "nodes \\{ url state author \\{ login } repository \\{ databaseId } }.*"))));
        assertThat(jdbc.sql("SELECT count(*) FROM pr_history").query(Long.class).single())
                .as("bot PR skipped").isEqualTo(5L);
        assertThat(jdbc.sql("SELECT newcomer_pr_count FROM repo_health").query(Integer.class).single()).isEqualTo(3);
        assertThat(jdbc.sql("SELECT author FROM prior_contributor WHERE has_prior_merge").query(String.class).list())
                .containsExactly("u4");
        assertThat(jdbc.sql("SELECT status FROM sync_run ORDER BY id DESC LIMIT 1").query(String.class).single())
                .isEqualTo("OK");

        mvc.perform(get("/api/v1/issues").param("stack", "Java"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[*].number", org.hamcrest.Matchers.containsInAnyOrder(10, 13)))
                .andExpect(jsonPath("$[0].repo").value("acme/shop"));
        mvc.perform(get("/api/v1/repos"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].fullName").value("acme/shop"))
                .andExpect(jsonPath("$[0].newcomerMergeRate").value(0.8))
                .andExpect(jsonPath("$[0].openIssues").value(2));

        // Second run is idempotent: same rows, no duplicates.
        sync.syncAll(List.of(SHOP));
        assertThat(jdbc.sql("SELECT count(*) FROM issue").query(Long.class).single()).isEqualTo(5L);
        // A NUL in GitHub's text (first production sync, mattermost) is dropped, not a failed repo.
        assertThat(jdbc.sql("SELECT title FROM issue WHERE number = 11").query(String.class).single())
                .isEqualTo("Assigned issue");
        assertThat(jdbc.sql("SELECT count(*) FROM pr_history").query(Long.class).single()).isEqualTo(5L);
    }

    static String json(String body) {
        return body;
    }

    void stub(String operation, String body) {
        gh.stubFor(post(urlEqualTo("/graphql")).withRequestBody(matchingJsonPath("$.query", containing(operation)))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(body)));
    }

    @Test
    void issuesThatDisappearAreClosedAndDroppedReposStopBeingServed() throws Exception {
        stubGitHub();
        sync.syncAll(List.of(SHOP));
        // Second run: GitHub no longer lists any beginner issue for the repo.
        // The first "nodes": [ in ISSUES is the issue list; cut it to an empty list.
        stub("RepoIssues", ISSUES.substring(0, ISSUES.indexOf("\"nodes\": [")) + "\"nodes\": []}}}}");
        sync.syncAll(List.of(SHOP));
        assertThat(jdbc.sql("SELECT count(*) FROM issue WHERE state = 'OPEN'").query(Long.class).single()).isZero();

        // Third run: the repo was removed from the curated list.
        sync.syncAll(List.of());
        assertThat(jdbc.sql("SELECT active FROM repo").query(Boolean.class).single()).isFalse();
        mvc.perform(get("/api/v1/repos")).andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void pageCapAdvancesTheCursorOnlyOnTheFirstRun() {
        var capped = PRS.replace("\"hasNextPage\": false", "\"hasNextPage\": true")
                .replace("\"endCursor\": null", "\"endCursor\": \"c1\"");
        stubGitHub();
        stub("RepoPullRequests", capped);
        sync.syncAll(List.of(SHOP));
        var first = jdbc.sql("SELECT prs_synced_until FROM repo").query(java.time.OffsetDateTime.class).single();
        assertThat(first).as("first run: backfill depth is capped, cursor still set").isNotNull();

        // Incremental run with newer PRs that is also capped: the cursor must not move past the gap.
        stub("RepoPullRequests", capped.replace("2026-11-", "2026-12-"));
        sync.syncAll(List.of(SHOP));
        var second = jdbc.sql("SELECT prs_synced_until FROM repo").query(java.time.OffsetDateTime.class).single();
        assertThat(second).isEqualTo(first);

        // A complete incremental pass advances it.
        stub("RepoPullRequests", PRS.replace("2026-11-", "2026-12-"));
        sync.syncAll(List.of(SHOP));
        var third = jdbc.sql("SELECT prs_synced_until FROM repo").query(java.time.OffsetDateTime.class).single();
        assertThat(third).isAfter(first);
    }

    @Test
    void lowBudgetStopsCleanlyAsPartial() {
        stub("RepoIssues", "{\"data\": {\"rateLimit\": {\"remaining\": 10}}}");
        var result = sync.syncAll(List.of(SHOP, new SeedRepo("acme/other", List.of("Java"))));
        assertThat(result.status()).isEqualTo("PARTIAL");
        assertThat(jdbc.sql("SELECT status FROM sync_run").query(String.class).single()).isEqualTo("PARTIAL");
        gh.verify(1, com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor(urlEqualTo("/graphql")));
    }

    @Test
    void unexpectedErrorInOneRepoIsIsolatedAndTheRunIsClosed() {
        stubGitHub();
        stub("RepoIssues", ISSUES.replace("\"pushedAt\": \"2026-12-22T00:00:00Z\"", "\"pushedAt\": \"not-a-date\""));
        var result = sync.syncAll(List.of(SHOP));
        assertThat(result.status()).isEqualTo("FAILED");
        assertThat(jdbc.sql("SELECT status FROM sync_run").query(String.class).single()).isEqualTo("FAILED");
    }

    @Test
    void archivedReposAreHidden() throws Exception {
        stubGitHub();
        stub("RepoIssues", ISSUES.replace("\"isArchived\": false", "\"isArchived\": true"));
        sync.syncAll(List.of(SHOP));
        mvc.perform(get("/api/v1/issues")).andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void malformedParametersGetProblemDetail() throws Exception {
        mvc.perform(get("/api/v1/issues").param("limit", "abc"))
                .andExpect(status().isBadRequest())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content()
                        .contentTypeCompatibleWith("application/problem+json"));
    }

    @Autowired
    dev.firstmerge.api.catalog.CatalogDao dao;

    @Autowired
    tools.jackson.databind.json.JsonMapper json;

    @Test
    void exportWritesTheStaticCatalogWithClaimedIssuesFlagged(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir)
            throws Exception {
        stubGitHub();
        sync.syncAll(List.of(SHOP));
        new dev.firstmerge.api.catalog.ExportJob(dao, profileDao, json, java.time.Clock.systemUTC(), dir).run(null);

        var root = json.readTree(dir.resolve("catalog.json").toFile());
        assertThat(root.path("schemaVersion").asInt()).isEqualTo(1);
        var repo = root.path("repos").get(0);
        assertThat(repo.path("fullName").asString()).isEqualTo("acme/shop");
        assertThat(repo.path("newcomerMergeRate").asDouble()).isEqualTo(0.8);
        var issues = repo.path("issues");
        assertThat(issues.size()).isEqualTo(5);
        long claimed = 0;
        for (var issue : issues) {
            claimed += issue.path("claimed").asBoolean() ? 1 : 0;
            assertThat(issue.has("claimedBy")).as("no claimer logins in public files").isFalse();
        }
        assertThat(claimed).isEqualTo(3);
        assertThat(issues.get(0).path("claimed").asBoolean()).as("unclaimed first").isFalse();
        try (var files = java.nio.file.Files.list(dir)) {
            assertThat(files.map(f -> f.getFileName().toString()).toList())
                    .containsExactlyInAnyOrder("catalog.json", "profiles");
        }
        // Dates must stay ISO strings: the web schema rejects the whole file otherwise.
        var iso = "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z";
        assertThat(root.path("generatedAt").isString()).isTrue();
        assertThat(root.path("generatedAt").asString()).matches(iso);
        assertThat(issues.get(0).path("createdAt").asString()).matches(iso);
        assertThat(repo.path("lastActivityAt").asString()).matches(iso);

        // Closed to outsiders: kept on the map, but no issues are suggested.
        jdbc.sql("UPDATE repo SET closed_to_outsiders = TRUE").update();
        new dev.firstmerge.api.catalog.ExportJob(dao, profileDao, json, java.time.Clock.systemUTC(), dir).run(null);
        var closed = json.readTree(dir.resolve("catalog.json").toFile()).path("repos").get(0);
        assertThat(closed.path("closedToOutsiders").asBoolean()).isTrue();
        assertThat(closed.path("issues").size()).isZero();

        // Opted out: not exported at all.
        jdbc.sql("UPDATE repo SET opted_out = TRUE").update();
        assertThat(dao.exportCatalog()).isEmpty();

        // An empty catalogue is refused, and the last good file stays as it was.
        String lastGood = java.nio.file.Files.readString(dir.resolve("catalog.json"));
        var export = new dev.firstmerge.api.catalog.ExportJob(dao, profileDao, json, java.time.Clock.systemUTC(), dir);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> export.run(null))
                .hasMessageContaining("empty catalogue");
        assertThat(java.nio.file.Files.readString(dir.resolve("catalog.json"))).isEqualTo(lastGood);
        assertThat(dir.resolve("catalog.json.tmp")).doesNotExist();
    }

    @Test
    void theOptOutListHidesReposAndTakingAnEntryOffBringsThemBack() {
        stubGitHub();
        assertThat(sync.syncAll(List.of(SHOP)).status()).isEqualTo("OK");
        assertThat(dao.markOptedOut(java.util.Set.of(), java.util.Set.of("acme"))).isEqualTo(1);
        assertThat(jdbc.sql("SELECT opted_out FROM repo").query(Boolean.class).single()).isTrue();
        assertThat(dao.listRepos()).isEmpty();

        assertThat(dao.markOptedOut(java.util.Set.of(), java.util.Set.of())).isZero();
        assertThat(jdbc.sql("SELECT opted_out FROM repo").query(Boolean.class).single()).isFalse();
        assertThat(dao.listRepos()).hasSize(1);

        assertThat(dao.markOptedOut(java.util.Set.of(SHOP.fullName().toLowerCase()), java.util.Set.of())).isEqualTo(1);
    }

    @Test
    void rejectsBadQueryParameters() throws Exception {
        mvc.perform(get("/api/v1/issues").param("stack", "Cobol"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").exists());
        mvc.perform(get("/api/v1/issues").param("limit", "500")).andExpect(status().isBadRequest());
    }

    @Test
    void missingRepoIsCountedAsFailedNotFatal() {
        gh.stubFor(post(urlEqualTo("/graphql")).willReturn(aResponse().withHeader("Content-Type", "application/json")
                .withBody("{\"data\": {\"rateLimit\": {\"remaining\": 4800}, \"repository\": null}}")));
        var result = sync.syncAll(List.of(new SeedRepo("acme/gone", List.of("Java"))));
        assertThat(result.status()).isEqualTo("FAILED");
        assertThat(result.failed()).isEqualTo(1);
    }
}
