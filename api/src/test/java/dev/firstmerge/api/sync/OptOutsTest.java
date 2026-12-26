package dev.firstmerge.api.sync;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.firstmerge.api.catalog.Records.SeedRepo;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class OptOutsTest {

    @Test
    void readsReposOwnersAndCommentsIgnoringCase() {
        var optOuts = OptOuts.parse(List.of(
                "# Maintainers who asked not to be listed",
                "",
                "Acme/Shop   # asked in issue 12",
                "big-org/*"));
        assertThat(optOuts.repos()).containsExactly("acme/shop");
        assertThat(optOuts.owners()).containsExactly("big-org");
        assertThat(optOuts.covers("acme/Shop")).isTrue();
        assertThat(optOuts.covers("ACME/shop")).isTrue();
        assertThat(optOuts.covers("acme/other")).isFalse();
        assertThat(optOuts.covers("Big-Org/anything")).isTrue();
        assertThat(optOuts.covers("big-org-two/x")).isFalse();
    }

    @Test
    void filtersTheCuratedList() {
        var optOuts = OptOuts.parse(List.of("acme/shop"));
        var seeds = List.of(new SeedRepo("acme/Shop", List.of("Java")), new SeedRepo("acme/other", List.of("Java")));
        assertThat(optOuts.filter(seeds)).extracting(SeedRepo::fullName).containsExactly("acme/other");
    }

    @Test
    void aMalformedLineFailsLoudly() {
        assertThatThrownBy(() -> OptOuts.parse(List.of("not a repo"))).hasMessageContaining("not a repo");
        assertThatThrownBy(() -> OptOuts.parse(List.of("*/*"))).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void aMissingFileMeansNoOptOuts(@TempDir Path dir) throws Exception {
        assertThat(OptOuts.load(dir.resolve("missing.txt"))).isEqualTo(OptOuts.none());
        Path file = Files.writeString(dir.resolve("opt-out.txt"), "acme/shop\n");
        assertThat(OptOuts.load(file).covers("acme/shop")).isTrue();
    }
}
