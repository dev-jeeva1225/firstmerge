package dev.firstmerge.api.profile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.firstmerge.api.TestcontainersConfig;
import dev.firstmerge.api.auth.SessionUser;
import dev.firstmerge.api.auth.UserDao;
import dev.firstmerge.api.catalog.CatalogDao;
import dev.firstmerge.api.catalog.ExportJob;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.json.JsonMapper;

/** The opt-in public profile: the owner's preview and switch, and the static files the export job writes. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
class ProfileIntegrationTest {

    static final SessionUser DEV = new SessionUser(4242, "New-Dev", "New Dev", "https://avatars.githubusercontent.com/u/new-dev");
    static final SessionUser OTHER = new SessionUser(7, "someone-else", null, null);

    @Autowired
    MockMvc mvc;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    UserDao users;

    @Autowired
    ProfileDao profiles;

    @Autowired
    CatalogDao catalog;

    @Autowired
    JsonMapper json;

    @BeforeEach
    void reset() {
        jdbc.sql("TRUNCATE app_user CASCADE").update();
        // The export refuses an empty catalogue (D29), so one listed repo exists.
        jdbc.sql("""
                INSERT INTO repo (id, full_name, stack) VALUES (900001, 'acme/profile-test', '{Java}')
                ON CONFLICT DO NOTHING
                """).update();
        jdbc.sql("UPDATE repo SET active = TRUE, opted_out = FALSE WHERE id = 900001").update();
        users.upsert(DEV);
        users.upsert(OTHER);
        pr(DEV, 91, "MERGED", "2026-12-20T10:00:00Z");
        pr(DEV, 95, "MERGED", "2026-12-23T10:00:00Z");
        pr(DEV, 99, "OPEN", null);
        pr(OTHER, 12, "OPEN", null);
    }

    void pr(SessionUser user, int number, String state, String mergedAt) {
        jdbc.sql("""
                INSERT INTO tracked_pr (user_id, repo, number, title, url, state, draft, additions, deletions,
                    changed_files, created_at, merged_at, reviews, added_at, last_synced_at)
                VALUES (:u, 'acme/Shop', :n, :t, :url, :s, false, 42, 3, 3, TIMESTAMPTZ '2026-12-18T09:00:00Z',
                    CAST(:m AS timestamptz), CAST(:r AS jsonb), now(), now())
                """)
                .param("u", user.githubId())
                .param("n", number)
                .param("t", "PR " + number)
                .param("url", "https://github.com/acme/Shop/pull/" + number)
                .param("s", state)
                .param("m", mergedAt)
                .param("r", number == 91 ? "[{\"author\": \"maint\"}, {\"author\": \"maint\"}]" : "[]")
                .update();
    }

    static RequestPostProcessor as(SessionUser user) {
        return authentication(UsernamePasswordAuthenticationToken.authenticated(
                user, null, AuthorityUtils.createAuthorityList("ROLE_USER")));
    }

    @Test
    void theOwnerSeesTheirPrivateProfileAndCanPublishIt() throws Exception {
        mvc.perform(get("/api/me/profile").with(as(DEV)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.isPublic").value(false))
                .andExpect(jsonPath("$.profile.login").value("New-Dev"))
                .andExpect(jsonPath("$.profile.firstMergedAt").value("2026-12-20T10:00:00Z"))
                .andExpect(jsonPath("$.profile.merged.length()").value(2))
                .andExpect(jsonPath("$.profile.merged[0].number").value(91))
                .andExpect(jsonPath("$.profile.merged[0].reviews").value(2));

        mvc.perform(put("/api/me/profile").with(as(DEV)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"isPublic\": true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.isPublic").value(true));
        assertThat(profiles.isPublic(DEV.githubId())).isTrue();
        assertThat(profiles.isPublic(OTHER.githubId())).isFalse();
    }

    @Test
    void theSwitchNeedsSignInCsrfAndAValue() throws Exception {
        mvc.perform(get("/api/me/profile")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/me/profile").with(as(DEV))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"isPublic\": true}"))
                .andExpect(status().isForbidden());
        mvc.perform(put("/api/me/profile").with(as(DEV)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest());
        assertThat(profiles.isPublic(DEV.githubId())).isFalse();
    }

    @Test
    void exportWritesOnlyPublicProfilesWithAMergeAndDropsSwitchedOffOnes(@TempDir Path dir) throws Exception {
        profiles.setPublic(OTHER.githubId(), true); // public, but nothing merged yet
        ExportJob export = new ExportJob(catalog, profiles, json, Clock.systemUTC(), dir);

        export.run(null);
        assertThat(dir.resolve("profiles")).isEmptyDirectory();

        profiles.setPublic(DEV.githubId(), true);
        export.run(null);
        Path file = dir.resolve("profiles/new-dev.json");
        assertThat(Files.list(dir.resolve("profiles")).toList()).containsExactly(file);
        var written = json.readTree(file.toFile());
        assertThat(written.get("schemaVersion").asInt()).isEqualTo(Profile.SCHEMA_VERSION);
        assertThat(written.get("login").asString()).isEqualTo("New-Dev");
        assertThat(written.get("merged")).hasSize(2);
        // Only public fields: no GitHub id, no open PRs.
        assertThat(written.toString()).doesNotContain("4242").doesNotContain("\"PR 99\"");

        profiles.setPublic(DEV.githubId(), false);
        export.run(null);
        assertThat(file).doesNotExist();
        assertThat(dir.resolve("profiles.tmp")).doesNotExist();
    }
}
