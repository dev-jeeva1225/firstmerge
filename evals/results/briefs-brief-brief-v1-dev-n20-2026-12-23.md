# Brief eval: brief on briefs/dev

- Date: 2026-12-23
- System: `brief`, prompt `brief-v1`
- Ranking: the brief's files in its order, then the other BM25 candidates. A dropped
  brief shows a newcomer nothing, so it counts as a miss.
- Models used: groq (openai/gpt-oss-120b) x19
- Briefs dropped: 3 of 19 (invalid 3)
- A gold file was among the candidates shown to the model: 11 of 19
- Cost: 19 LLM calls, 81032 input and 9865 output tokens, on free tiers.
- Cases scored: 19 of 20 (1 could not be scored)
- Query: issue title + body.
- Candidates: non-test source files at the fix PR's base commit.
- Gold file missing from the snapshot (too big or in a skipped folder): 0 cases. They stay in the denominator.

A case "names a gold file" when the issue text contains a gold file's name, or its
name without the extension as a whole identifier (generic names such as `index` or
`utils` count only with the extension). Those are the easy cases; the other slice is
where a tour helps most.

| Slice | recall@1 | recall@3 | recall@5 | recall@10 | mrr |
|---|---|---|---|---|---|
| all (19) | 0.421 | 0.474 | 0.474 | 0.474 | 0.447 |
| issue names a gold file (10) | 0.800 | 0.800 | 0.800 | 0.800 | 0.800 |
| issue names no gold file (9) | 0.000 | 0.111 | 0.111 | 0.111 | 0.056 |

## Misses at 3

| Case | Gold | Top 3 |
|---|---|---|
| [Apicurio/apicurio-registry#11131](https://github.com/Apicurio/apicurio-registry/issues/11131) | `cli/src/main/java/io/apicurio/registry/cli/services/Client.java`, `java-sdk/adapter-jdk/src/main/java/io/apicurio/registry/client/common/JdkAdapterFactory.java`, `java-sdk/adapter-vertx/src/main/java/io/apicurio/registry/client/common/VertxAdapterFactory.java`, `java-sdk/common/src/main/java/io/apicurio/registry/client/common/RegistryClientOptions.java` | `cli/src/main/java/io/apicurio/registry/cli/gitops/GitOpsValidateCommand.java`, `perf-tests/src/main/java/io/apicurio/registry/perftest/simulations/RegistryApiSimulation.java`, `app/src/main/java/io/apicurio/registry/storage/impl/gitops/GitOpsConfig.java` |
| [Automattic/harper#4694](https://github.com/Automattic/harper/issues/4694) | `harper-core/src/weir/error.rs`, `harper-core/src/weir/parsing/mod.rs`, `harper-core/src/weir/parsing/stmt.rs` | none |
| [DioxusLabs/dioxus#5455](https://github.com/DioxusLabs/dioxus/issues/5455) | `packages/html/src/attribute_groups.rs`, `packages/ssr/src/renderer.rs` | `packages/html/src/elements.rs`, `packages/rsx-rosetta/src/lib.rs`, `packages/html/src/lib.rs` |
| [IntellectualSites/FastAsyncWorldEdit#3264](https://github.com/IntellectualSites/FastAsyncWorldEdit/issues/3264) | `worldedit-core/src/main/java/com/sk89q/worldedit/EditSessionBuilder.java` | `worldedit-core/src/main/java/com/sk89q/worldedit/extent/clipboard/Clipboard.java`, `worldedit-core/src/main/java/com/fastasyncworldedit/core/configuration/Settings.java`, `worldedit-core/src/main/java/com/fastasyncworldedit/core/util/UpdateNotification.java` |
| [Kozea/WeasyPrint#2816](https://github.com/Kozea/WeasyPrint/issues/2816) | `weasyprint/pdf/tags.py` | `weasyprint/html.py`, `weasyprint/images.py`, `weasyprint/__init__.py` |
| [LearningCircuit/local-deep-research#11021](https://github.com/LearningCircuit/local-deep-research/issues/11021) | `src/local_deep_research/research_library/downloaders/arxiv.py` | none |
| [Lightning-AI/pytorch-lightning#21553](https://github.com/Lightning-AI/pytorch-lightning/issues/21553) | `src/lightning/pytorch/loops/fit_loop.py` | none |
| [RPTools/maptool#5348](https://github.com/RPTools/maptool/issues/5348) | `src/main/java/net/rptools/maptool/client/functions/DrawingSetterFunctions.java` | `src/main/java/net/rptools/maptool/client/functions/DrawingMiscFunctions.java`, `src/main/java/net/rptools/maptool/client/functions/DrawingGetterFunctions.java`, `src/main/java/net/rptools/maptool/client/ui/drawpanel/DrawPanelPopupMenu.java` |
| [SkriptLang/Skript#8462](https://github.com/SkriptLang/Skript/issues/8462) | `src/main/java/ch/njol/skript/expressions/ExprInventoryCloseReason.java` | `src/main/java/ch/njol/skript/effects/EffOpenInventory.java`, `src/main/java/ch/njol/skript/SkriptCommand.java`, `src/main/java/ch/njol/skript/Skript.java` |
| [activist-org/activist#2529](https://github.com/activist-org/activist/issues/2529) | `frontend/app/components/grid/GridGitHubShields.vue` | `utils/dependency_update_check/compare_backend_versions.py`, `frontend/nuxt.config.ts`, `backend/core/settings.py` |

## Not scored (download or provider failures)

- alibaba/spring-cloud-alibaba#4364: llm: groq: RemoteProtocolError; gemini: ConnectError
