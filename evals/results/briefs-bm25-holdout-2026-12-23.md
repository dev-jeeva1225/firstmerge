# Brief eval: bm25 on briefs/holdout

- Date: 2026-12-23
- System: `bm25` (no LLM, no prompt; this is the baseline to beat)
- Cost: 0 LLM calls, 0 tokens.
- Cases scored: 53 of 54 (1 could not be scored)
- Query: issue title + body.
- Candidates: non-test source files at the fix PR's base commit.
- Gold file missing from the snapshot (too big or in a skipped folder): 0 cases. They stay in the denominator.

A case "names a gold file" when the issue text contains a gold file's name, or its
name without the extension as a whole identifier (generic names such as `index` or
`utils` count only with the extension). Those are the easy cases; the other slice is
where a tour helps most.

| Slice | recall@1 | recall@3 | recall@5 | recall@10 | mrr |
|---|---|---|---|---|---|
| all (53) | 0.321 | 0.604 | 0.679 | 0.755 | 0.472 |
| issue names a gold file (30) | 0.400 | 0.767 | 0.833 | 0.900 | 0.585 |
| issue names no gold file (23) | 0.217 | 0.391 | 0.478 | 0.565 | 0.324 |

## Misses at 3

| Case | Gold | Top 3 |
|---|---|---|
| [BlueWallet/BlueWallet#7964](https://github.com/BlueWallet/BlueWallet/issues/7964) | `screen/SelectFeeScreen.tsx`, `screen/send/SendDetails.tsx` | `class/wallets/legacy-wallet.ts`, `blue_modules/BlueElectrum.ts`, `class/hd-segwit-bech32-transaction.ts` |
| [CatimaLoyalty/Android#3209](https://github.com/CatimaLoyalty/Android/issues/3209) | `app/src/main/java/protect/card_locker/cardimageview/LoyaltyCardImageViewActivity.kt`, `app/src/main/java/protect/card_locker/compose/Catima.kt` | `app/src/main/java/protect/card_locker/MainActivity.kt`, `app/src/main/java/protect/card_locker/Utils.java`, `app/src/main/java/protect/card_locker/cardview/LoyaltyCardViewActivity.java` |
| [agentscope-ai/agentscope-java#4211](https://github.com/agentscope-ai/agentscope-java/issues/4211) | `agentscope-extensions/agentscope-extensions-judge/agentscope-extensions-jev/src/main/java/io/agentscope/extensions/judge/jev/JevClient.java`, `agentscope-extensions/agentscope-spring-boot-starters/agentscope-jev-spring-boot-starter/src/main/java/io/agentscope/spring/boot/jev/JevAutoConfiguration.java`, `agentscope-extensions/agentscope-spring-boot-starters/agentscope-jev-spring-boot-starter/src/main/java/io/agentscope/spring/boot/jev/JevProperties.java` | `agentscope-extensions/agentscope-extensions-model/agentscope-extensions-model-openai/src/main/java/io/agentscope/extensions/model/openai/OpenAIChatModel.java`, `agentscope-extensions/agentscope-extensions-model/agentscope-extensions-model-openai/src/main/java/io/agentscope/extensions/model/openai/compat/kimi/KimiModelProvider.java`, `agentscope-extensions/agentscope-spring-boot-starters/agentscope-openai-spring-boot-starter/src/main/java/io/agentscope/spring/boot/openai/OpenAIAutoConfiguration.java` |
| [alibaba/nacos#13625](https://github.com/alibaba/nacos/issues/13625) | `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/users/AbstractCachedUserService.java`, `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/users/NacosUserServiceDirectImpl.java`, `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/users/NacosUserServiceRemoteImpl.java` | `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/controller/UserController.java`, `console-ui/src/locales/en-US.js`, `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/controller/v3/UserControllerV3.java` |
| [angular/components#33380](https://github.com/angular/components/issues/33380) | `src/components-examples/material/toolbar/index.ts` | `src/material/tabs/tab-nav-bar/tab-nav-bar.ts`, `src/material/tabs/tab-group.ts`, `tools/dgeni/docs-package.ts` |
| [apache/dubbo#16414](https://github.com/apache/dubbo/issues/16414) | `dubbo-rpc/dubbo-rpc-triple/src/main/java/org/apache/dubbo/rpc/protocol/tri/h12/grpc/GrpcHttp2ServerTransportListener.java` | `dubbo-rpc/dubbo-rpc-triple/src/main/java/org/apache/dubbo/rpc/protocol/tri/stream/AbstractTripleClientStream.java`, `dubbo-remoting/dubbo-remoting-http12/src/main/java/org/apache/dubbo/remoting/http12/message/LengthFieldStreamingDecoder.java`, `dubbo-rpc/dubbo-rpc-triple/src/main/java/org/apache/dubbo/rpc/protocol/tri/call/TripleClientCall.java` |
| [apache/fory#3208](https://github.com/apache/fory/issues/3208) | `compiler/fory_compiler/generators/cpp.py`, `cpp/fory/serialization/array_serializer.h`, `cpp/fory/serialization/basic_serializer.h`, `cpp/fory/serialization/collection_serializer.h`, `cpp/fory/serialization/context.h`, `cpp/fory/serialization/struct_serializer.h`, `cpp/fory/util/buffer.h` | `rust/fory-core/src/float16.rs`, `go/fory/float16/float16.go`, `dart/packages/fory/lib/src/datatype/float16.dart` |
| [apache/pulsar#25593](https://github.com/apache/pulsar/issues/25593) | `pulsar-client-tools/src/main/java/org/apache/pulsar/client/cli/CmdConsume.java`, `pulsar-client-tools/src/main/java/org/apache/pulsar/client/cli/CmdRead.java`, `pulsar-client-tools/src/main/java/org/apache/pulsar/client/cli/ConsumeV4.java`, `pulsar-client-tools/src/main/java/org/apache/pulsar/client/cli/ReadV4.java` | `build.gradle.kts`, `pulsar-broker/src/main/java/org/apache/pulsar/broker/service/persistent/PersistentDispatcherSingleActiveConsumer.java`, `pulsar-broker-auth-oidc/src/main/java/org/apache/pulsar/broker/authentication/oidc/JwksCache.java` |
| [axolotl-ai-cloud/axolotl#4079](https://github.com/axolotl-ai-cloud/axolotl/issues/4079) | `src/axolotl/monkeypatch/accelerate/fsdp2.py` | `src/axolotl/utils/schemas/validation.py`, `src/axolotl/cli/config_options.py`, `src/axolotl/utils/schemas/config.py` |
| [bitcart/bitcart#486](https://github.com/bitcart/bitcart/issues/486) | `api/views/stores.py` | `migrations/env.py`, `api/services/notification_manager.py`, `api/services/crud/__init__.py` |
| [crate/crate#20029](https://github.com/crate/crate/issues/20029) | `server/src/main/java/io/crate/expression/scalar/ConcatFunction.java`, `server/src/main/java/io/crate/types/BitStringType.java` | `server/src/main/java/io/crate/analyze/expressions/ExpressionAnalyzer.java`, `server/src/main/java/io/crate/analyze/relations/select/SelectAnalyzer.java`, `server/src/main/java/io/crate/analyze/relations/RelationAnalyzer.java` |
| [jenkinsci/jenkins#26737](https://github.com/jenkinsci/jenkins/issues/26737) | `src/main/js/components/dropdowns/hetero-list.js` | `war/src/main/webapp/scripts/hudson-behavior.js`, `core/src/main/java/hudson/tasks/BuildStep.java`, `src/main/js/pluginSetupWizardGui.js` |
| [medic/cht-core#11242](https://github.com/medic/cht-core/issues/11242) | `webapp/src/ts/app.component.ts`, `webapp/web-components/cht-form/src/app.component.ts` | `webapp/src/js/enketo/widgets/draw.js`, `api/src/controllers/export-data.js`, `webapp/src/ts/polyfills.ts` |
| [onnx/onnx#9092](https://github.com/onnx/onnx/issues/9092) | `onnx/checker.cc`, `onnx/version_converter/convert.cc` | `docs/docsgen/source/onnx_sphinx.py`, `onnx/reference/reference_evaluator.py`, `workflow_scripts/protobuf/build.py` |
| [patternfly/patternfly-react#11975](https://github.com/patternfly/patternfly-react/issues/11975) | `packages/react-core/src/components/Label/Label.tsx` | `packages/code-connect/components/Label/LabelGroups.figma.tsx`, `packages/code-connect/components/Label/LabelInGroup.figma.tsx`, `packages/code-connect/components/FileUpload/SimpleFileUpload.figma.tsx` |
| [progval/Limnoria#1612](https://github.com/progval/Limnoria/issues/1612) | `plugins/DDG/config.py`, `plugins/DDG/plugin.py`, `plugins/DDG/test.py` | `src/conf.py`, `src/callbacks.py`, `src/ircutils.py` |
| [pwndbg/pwndbg#3786](https://github.com/pwndbg/pwndbg/issues/3786) | `pwndbg/dbg_mod/lldb/repl/readline.py` | `pwndbg/dbg_mod/lldb/repl/__init__.py`, `pwndbg/dbg_mod/__init__.py`, `pwndbg/commands/decompiler_integration.py` |
| [pytroll/satpy#3116](https://github.com/pytroll/satpy/issues/3116) | `satpy/utils.py` | `doc/source/conf.py`, `satpy/enhancements/overlays.py`, `satpy/writers/core/compute.py` |
| [quantumlib/Cirq#8106](https://github.com/quantumlib/Cirq/issues/8106) | `cirq-core/cirq/ops/qubit_manager.py` | `cirq-web/cirq_web/src/circuit/main.ts`, `cirq-core/cirq/_doc.py`, `cirq-core/cirq/contrib/quantikz/circuit_to_latex_render.py` |
| [saleor/saleor#19114](https://github.com/saleor/saleor/issues/19114) | `saleor/graphql/checkout/mutations/__init__.py`, `saleor/graphql/checkout/schema.py` | `saleor/graphql/account/types.py`, `saleor/graphql/app/types.py`, `saleor/graphql/account/mutations/base.py` |
| [software-mansion/TypeGPU#2990](https://github.com/software-mansion/TypeGPU/issues/2990) | `packages/typegpu/src/std/derivative.ts`, `packages/typegpu/src/std/numeric.ts` | `packages/typegpu/src/nameUtils.ts`, `packages/typegpu/src/std/index.ts`, `packages/typegpu/src/data/numeric.ts` |

## Not scored (download or provider failures)

- cpinitiative/usaco-guide#6529: RemoteProtocolError
