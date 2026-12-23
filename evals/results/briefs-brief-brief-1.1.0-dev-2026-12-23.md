# Brief eval: brief on briefs/dev

- Date: 2026-12-23
- System: `brief`, prompt `brief-1.1.0`
- Ranking: the brief's files in its order, then the other BM25 candidates. A dropped
  brief shows a newcomer nothing, so it counts as a miss.
- Models used: groq (openai/gpt-oss-120b) x5, gemini (gemini-flash-lite-latest) x99
- Briefs dropped: 7 of 104 (invalid 7)
- A gold file was among the candidates shown to the model: 85 of 104
- Cost of the replies scored: 104 LLM calls, 60099 input and 2926 output tokens, on free tiers (95 replies saved without token counts).
- This run: 0 new calls; 104 replies replayed from the local cache and validated again.
- Cases scored: 104 of 105 (1 could not be scored)
- Query: issue title + body.
- Candidates: non-test source files at the fix PR's base commit.
- Gold file missing from the snapshot (too big or in a skipped folder): 2 cases. They stay in the denominator.

A case "names a gold file" when the issue text contains a gold file's name, or its
name without the extension as a whole identifier (generic names such as `index` or
`utils` count only with the extension). Those are the easy cases; the other slice is
where a tour helps most.

| Slice | recall@1 | recall@3 | recall@5 | recall@10 | mrr |
|---|---|---|---|---|---|
| all (104) | 0.654 | 0.731 | 0.731 | 0.750 | 0.694 |
| issue names a gold file (60) | 0.800 | 0.817 | 0.817 | 0.817 | 0.808 |
| issue names no gold file (44) | 0.455 | 0.614 | 0.614 | 0.659 | 0.537 |

## Misses at 3

| Case | Gold | Top 3 |
|---|---|---|
| [Apicurio/apicurio-registry#11131](https://github.com/Apicurio/apicurio-registry/issues/11131) | `cli/src/main/java/io/apicurio/registry/cli/services/Client.java`, `java-sdk/adapter-jdk/src/main/java/io/apicurio/registry/client/common/JdkAdapterFactory.java`, `java-sdk/adapter-vertx/src/main/java/io/apicurio/registry/client/common/VertxAdapterFactory.java`, `java-sdk/common/src/main/java/io/apicurio/registry/client/common/RegistryClientOptions.java` | `cli/src/main/java/io/apicurio/registry/cli/gitops/GitOpsValidateCommand.java`, `java-sdk/adapter-vertx/src/main/java/io/apicurio/registry/client/common/HttpLoggingInterceptor.java`, `perf-tests/src/main/java/io/apicurio/registry/perftest/simulations/RegistryApiSimulation.java` |
| [Automattic/harper#4694](https://github.com/Automattic/harper/issues/4694) | `harper-core/src/weir/error.rs`, `harper-core/src/weir/parsing/mod.rs`, `harper-core/src/weir/parsing/stmt.rs` | `harper-core/src/weir/mod.rs`, `harper-core/src/linting/thing_think.rs`, `harper-core/src/linting/avoid_contractions.rs` |
| [DioxusLabs/dioxus#5455](https://github.com/DioxusLabs/dioxus/issues/5455) | `packages/html/src/attribute_groups.rs`, `packages/ssr/src/renderer.rs` | `packages/html/src/elements.rs`, `packages/html/src/lib.rs`, `examples/07-fullstack/middleware.rs` |
| [IntellectualSites/FastAsyncWorldEdit#3264](https://github.com/IntellectualSites/FastAsyncWorldEdit/issues/3264) | `worldedit-core/src/main/java/com/sk89q/worldedit/EditSessionBuilder.java` | `worldedit-core/src/main/java/com/sk89q/worldedit/extent/clipboard/Clipboard.java`, `worldedit-core/src/main/java/com/sk89q/worldedit/LocalSession.java`, `worldedit-core/src/main/java/com/fastasyncworldedit/core/configuration/Settings.java` |
| [NVIDIA/garak#1401](https://github.com/NVIDIA/garak/issues/1401) | `garak/probes/latentinjection.py` | none |
| [SkriptLang/Skript#8462](https://github.com/SkriptLang/Skript/issues/8462) | `src/main/java/ch/njol/skript/expressions/ExprInventoryCloseReason.java` | `src/main/java/ch/njol/skript/classes/data/BukkitClasses.java`, `src/main/java/ch/njol/skript/SkriptCommand.java`, `src/main/java/ch/njol/skript/Skript.java` |
| [activist-org/activist#2529](https://github.com/activist-org/activist/issues/2529) | `frontend/app/components/grid/GridGitHubShields.vue` | `utils/dependency_update_check/compare_frontend_versions.ts`, `utils/dependency_update_check/compare_backend_versions.py`, `frontend/nuxt.config.ts` |
| [adobe/react-spectrum#10539](https://github.com/adobe/react-spectrum/issues/10539) | `packages/react-stately/src/data/useTreeData.ts` | none |
| [antvis/G6#7168](https://github.com/antvis/G6/issues/7168) | `packages/g6/src/transforms/process-parallel-edges.ts` | `packages/site/examples/behavior/combo/demo/collapse-expand.js`, `packages/site/examples/scene-case/default/demo/performance-diagnosis-flowchart.js`, `packages/g6/src/themes/base.ts` |
| [apache/pinot#18226](https://github.com/apache/pinot/issues/18226) | `pinot-common/src/main/java/org/apache/pinot/common/function/scalar/StringFunctions.java`, `pinot-common/src/main/java/org/apache/pinot/common/function/scalar/regexp/RegexpReplaceConstFunctions.java` | `pinot-plugins/pinot-minion-tasks/pinot-minion-builtin-tasks/src/main/java/org/apache/pinot/plugin/minion/tasks/refreshsegment/RefreshSegmentTaskExecutor.java`, `pinot-plugins/pinot-minion-tasks/pinot-minion-builtin-tasks/src/main/java/org/apache/pinot/plugin/minion/tasks/refreshsegment/RefreshSegmentTaskExecutorFactory.java`, `pinot-plugins/pinot-minion-tasks/pinot-minion-builtin-tasks/src/main/java/org/apache/pinot/plugin/minion/tasks/refreshsegment/RefreshSegmentTaskGenerator.java` |
| [authorjapps/zerocode#811](https://github.com/authorjapps/zerocode/issues/811) | `core/src/main/java/org/jsmart/zerocode/core/logbuilder/ZerocodeCorrelationshipLogger.java`, `core/src/main/java/org/jsmart/zerocode/core/report/ZeroCodeReportGeneratorImpl.java` | `core/src/main/java/org/jsmart/zerocode/core/runner/ZeroCodeMultiStepsScenarioRunnerImpl.java`, `core/src/main/java/org/jsmart/zerocode/core/domain/reports/ZeroCodeReportStep.java`, `core/src/main/java/org/jsmart/zerocode/core/runner/StepNotificationHandler.java` |
| [conda/conda#15584](https://github.com/conda/conda/issues/15584) | `conda/cli/helpers.py`, `conda/cli/main_install.py`, `conda/cli/main_update.py` | `conda/cli/conda_argparse.py`, `conda/cli/main_info.py`, `conda/base/constants.py` |
| [ghostfolio/ghostfolio#8599](https://github.com/ghostfolio/ghostfolio/issues/8599) | `apps/api/eslint.config.cjs`, `apps/client/eslint.config.cjs`, `libs/common/eslint.config.cjs`, `libs/ui/eslint.config.cjs` | `eslint.config.cjs`, `libs/ui/src/lib/file-drop-area/file-drop-area.component.stories.ts`, `apps/api/src/helper/security-headers.helper.ts` |
| [gnuradio/gnuradio#7940](https://github.com/gnuradio/gnuradio/issues/7940) | `grc/gui_qt/components/canvas/block.py` | `grc/gui_qt/components/canvas/flowgraph.py`, `grc/gui/Actions.py`, `grc/main.py` |
| [grommet/grommet#7924](https://github.com/grommet/grommet/issues/7924) | `src/js/components/DataTable/Header.js`, `src/js/components/DataTable/propTypes.js`, `src/js/components/Grommet/propTypes.js` | none |
| [keephq/keep#3554](https://github.com/keephq/keep/issues/3554) | `keep-ui/app/(keep)/workflows/[workflow_id]/workflow-detail-page.tsx`, `keep-ui/entities/workflows/model/types.ts`, `keep-ui/entities/workflows/ui/NodeTriggerIcon.tsx`, `keep-ui/shared/lib/hooks/useApi.tsx`, `keep/api/routes/workflows.py`, `keep/contextmanager/contextmanager.py`, `keep/parser/parser.py`, `keep/workflowmanager/workflow.py` | none |
| [kornia/kornia-rs#1798](https://github.com/kornia/kornia-rs/issues/1798) | `crates/kornia-3d/examples/camera_projection.rs`, `crates/kornia-3d/examples/pnp_pose.rs`, `crates/kornia-3d/examples/pointcloud_filter.rs` | `examples/sfm/src/ply_viewer.rs`, `examples/sfm/src/main.rs`, `examples/tsdf_submaps/src/main.rs` |
| [kyegomez/swarms#1831](https://github.com/kyegomez/swarms/issues/1831) | `examples/multi_agent/utils/unique_swarms_examples.py`, `swarms/structs/__init__.py`, `swarms/structs/context_utils.py`, `swarms/structs/swarming_architectures.py`, `swarms/structs/various_alt_swarms.py` | none |
| [lightgbm-org/LightGBM#6793](https://github.com/lightgbm-org/LightGBM/issues/6793) | `python-package/lightgbm/basic.py` | `python-package/lightgbm/engine.py`, `include/LightGBM/config.h`, `python-package/lightgbm/sklearn.py` |
| [mapeditor/tiled#4355](https://github.com/mapeditor/tiled/issues/4355) | `src/tiled/tilesetdock.cpp` | `src/tiled/tilesetview.cpp`, `src/tiled/scriptdialog.cpp`, `util/java/libtiled-java/src/main/java/org/mapeditor/io/TMXMapReader.java` |
| [nusmodifications/nusmods#4602](https://github.com/nusmodifications/nusmods/issues/4602) | `website/src/reducers/planner.ts` | `website/src/views/planner/PlannerModuleSelect.tsx`, `website/src/views/planner/AddModule.tsx`, `website/src/views/static/FaqContainer.tsx` |
| [open-telemetry/opentelemetry-python-contrib#4256](https://github.com/open-telemetry/opentelemetry-python-contrib/issues/4256) | `instrumentation/opentelemetry-instrumentation-asyncio/src/opentelemetry/instrumentation/asyncio/__init__.py`, `instrumentation/opentelemetry-instrumentation-asyncio/src/opentelemetry/instrumentation/asyncio/environment_variables.py` | none |
| [openremote/core#3350](https://github.com/openremote/core/issues/3350) | `ui/app/manager/src/pages/page-alarms.ts` | none |
| [reatom/reatom#1065](https://github.com/reatom/reatom/issues/1065) | `packages/core/bench_utils.ts` | `tools/new-package.ts`, `packages/core/src/primitives/reatomLinkedList.ts`, `packages/core/src/methods/transaction.ts` |
| [thanos-io/thanos#8964](https://github.com/thanos-io/thanos/issues/8964) | `pkg/store/limiter.go` | `cmd/thanos/query.go`, `cmd/thanos/config.go`, `cmd/thanos/tools_bucket.go` |
| [the-momentum/open-wearables#862](https://github.com/the-momentum/open-wearables/issues/862) | `backend/app/services/user_service.py` | `mcp/app/tools/users.py`, `backend/app/services/providers/templates/base_webhook_handler.py`, `backend/app/services/outgoing_webhooks/svix.py` |
| [unit8co/darts#3335](https://github.com/unit8co/darts/issues/3335) | `darts/timeseries.py` | `darts/utils/historical_forecasts/utils.py`, `darts/utils/utils.py`, `darts/utils/mlflow.py` |
| [usemoss/moss#200](https://github.com/usemoss/moss/issues/200) | `apps/next-js/vitest.config.ts` | `examples/cookbook/haystack/example_usage.py`, `examples/cookbook/daytona/log_agent.py`, `examples/cookbook/moss-cognee-daytona/main.py` |

## Not scored (download or provider failures)

- zaproxy/zaproxy#9291: HTTPStatusError
