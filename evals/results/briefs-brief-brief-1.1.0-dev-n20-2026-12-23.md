# Brief eval: brief on briefs/dev

- Date: 2026-12-23
- System: `brief`, prompt `brief-1.1.0`
- Ranking: the brief's files in its order, then the other BM25 candidates. A dropped
  brief shows a newcomer nothing, so it counts as a miss.
- Models used: groq (openai/gpt-oss-120b) x17
- Briefs dropped: 2 of 17 (invalid 2)
- A gold file was among the candidates shown to the model: 12 of 17
- Cost: 17 LLM calls, 93382 input and 9076 output tokens, on free tiers.
- Cases scored: 17 of 20 (3 could not be scored)
- Query: issue title + body.
- Candidates: non-test source files at the fix PR's base commit.
- Gold file missing from the snapshot (too big or in a skipped folder): 0 cases. They stay in the denominator.

A case "names a gold file" when the issue text contains a gold file's name, or its
name without the extension as a whole identifier (generic names such as `index` or
`utils` count only with the extension). Those are the easy cases; the other slice is
where a tour helps most.

| Slice | recall@1 | recall@3 | recall@5 | recall@10 | mrr |
|---|---|---|---|---|---|
| all (17) | 0.412 | 0.529 | 0.529 | 0.529 | 0.474 |
| issue names a gold file (9) | 0.667 | 0.778 | 0.778 | 0.778 | 0.722 |
| issue names no gold file (8) | 0.125 | 0.250 | 0.250 | 0.250 | 0.195 |

## Misses at 3

| Case | Gold | Top 3 |
|---|---|---|
| [Apicurio/apicurio-registry#11131](https://github.com/Apicurio/apicurio-registry/issues/11131) | `cli/src/main/java/io/apicurio/registry/cli/services/Client.java`, `java-sdk/adapter-jdk/src/main/java/io/apicurio/registry/client/common/JdkAdapterFactory.java`, `java-sdk/adapter-vertx/src/main/java/io/apicurio/registry/client/common/VertxAdapterFactory.java`, `java-sdk/common/src/main/java/io/apicurio/registry/client/common/RegistryClientOptions.java` | `cli/src/main/java/io/apicurio/registry/cli/gitops/GitOpsValidateCommand.java`, `java-sdk/adapter-vertx/src/main/java/io/apicurio/registry/client/common/HttpLoggingInterceptor.java`, `perf-tests/src/main/java/io/apicurio/registry/perftest/simulations/RegistryApiSimulation.java` |
| [Automattic/harper#4694](https://github.com/Automattic/harper/issues/4694) | `harper-core/src/weir/error.rs`, `harper-core/src/weir/parsing/mod.rs`, `harper-core/src/weir/parsing/stmt.rs` | `harper-core/src/weir/mod.rs`, `harper-core/src/linting/thing_think.rs`, `harper-core/src/linting/avoid_contractions.rs` |
| [DioxusLabs/dioxus#5455](https://github.com/DioxusLabs/dioxus/issues/5455) | `packages/html/src/attribute_groups.rs`, `packages/ssr/src/renderer.rs` | `packages/html/src/elements.rs`, `packages/html/src/lib.rs`, `examples/07-fullstack/middleware.rs` |
| [IntellectualSites/FastAsyncWorldEdit#3264](https://github.com/IntellectualSites/FastAsyncWorldEdit/issues/3264) | `worldedit-core/src/main/java/com/sk89q/worldedit/EditSessionBuilder.java` | `worldedit-core/src/main/java/com/sk89q/worldedit/extent/clipboard/Clipboard.java`, `worldedit-core/src/main/java/com/sk89q/worldedit/EditSession.java`, `worldedit-core/src/main/java/com/fastasyncworldedit/core/configuration/Settings.java` |
| [Kozea/WeasyPrint#2816](https://github.com/Kozea/WeasyPrint/issues/2816) | `weasyprint/pdf/tags.py` | `weasyprint/svg/__init__.py`, `weasyprint/draw/__init__.py`, `weasyprint/html.py` |
| [LearningCircuit/local-deep-research#11021](https://github.com/LearningCircuit/local-deep-research/issues/11021) | `src/local_deep_research/research_library/downloaders/arxiv.py` | none |
| [SigNoz/signoz#10741](https://github.com/SigNoz/signoz/issues/10741) | `frontend/src/api/dashboard/public/createPublicDashboard.ts`, `frontend/src/api/dashboard/public/updatePublicDashboard.ts`, `frontend/src/container/DashboardContainer/DashboardSettings/PublicDashboard/index.tsx`, `frontend/src/container/Home/Home.tsx`, `frontend/src/container/PublicDashboardContainer/PublicDashboardContainer.tsx`, `frontend/src/container/TopNav/DateTimeSelectionV2/constants.ts`, `frontend/src/pages/AlertDetails/hooks.tsx` | none |
| [activist-org/activist#2529](https://github.com/activist-org/activist/issues/2529) | `frontend/app/components/grid/GridGitHubShields.vue` | `utils/dependency_update_check/compare_backend_versions.py`, `frontend/nuxt.config.ts`, `backend/core/settings.py` |

## Not scored (download or provider failures)

- SkriptLang/Skript#8462: llm: groq: HTTP 429; gemini: HTTP 503
- aegra/aegra#671: llm: groq: HTTP 429; gemini: HTTP 503
- alibaba/spring-cloud-alibaba#4364: llm: groq: HTTP 429; gemini: HTTP 503
