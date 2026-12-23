# Brief eval: brief on briefs/holdout

- Date: 2026-12-23
- System: `brief`, prompt `brief-1.1.0`
- Ranking: the brief's files in its order, then the other BM25 candidates. A dropped
  brief shows a newcomer nothing, so it counts as a miss.
- Models used: groq (openai/gpt-oss-120b) x5, gemini (gemini-flash-lite-latest) x49
- Briefs dropped: 5 of 54 (invalid 5)
- A gold file was among the candidates shown to the model: 45 of 54
- Replies replayed from cache (validated again, no new call): 37. Tokens below count only replies that recorded them.
- Cost of this run: 17 new LLM calls, 112877 input and 5867 output tokens, on free tiers.
- Cases scored: 54 of 54 (0 could not be scored)
- Query: issue title + body.
- Candidates: non-test source files at the fix PR's base commit.
- Gold file missing from the snapshot (too big or in a skipped folder): 0 cases. They stay in the denominator.

A case "names a gold file" when the issue text contains a gold file's name, or its
name without the extension as a whole identifier (generic names such as `index` or
`utils` count only with the extension). Those are the easy cases; the other slice is
where a tour helps most.

| Slice | recall@1 | recall@3 | recall@5 | recall@10 | mrr |
|---|---|---|---|---|---|
| all (54) | 0.630 | 0.685 | 0.685 | 0.722 | 0.665 |
| issue names a gold file (30) | 0.833 | 0.867 | 0.867 | 0.867 | 0.850 |
| issue names no gold file (24) | 0.375 | 0.458 | 0.458 | 0.542 | 0.433 |

## Misses at 3

| Case | Gold | Top 3 |
|---|---|---|
| [CatimaLoyalty/Android#3209](https://github.com/CatimaLoyalty/Android/issues/3209) | `app/src/main/java/protect/card_locker/cardimageview/LoyaltyCardImageViewActivity.kt`, `app/src/main/java/protect/card_locker/compose/Catima.kt` | `app/src/main/java/protect/card_locker/cardview/LoyaltyCardViewActivity.java`, `app/src/main/java/protect/card_locker/MainActivity.kt`, `app/src/main/java/protect/card_locker/Utils.java` |
| [alibaba/nacos#13625](https://github.com/alibaba/nacos/issues/13625) | `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/users/AbstractCachedUserService.java`, `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/users/NacosUserServiceDirectImpl.java`, `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/users/NacosUserServiceRemoteImpl.java` | `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/controller/v3/UserControllerV3.java`, `plugin-default-impl/nacos-default-auth-plugin/src/main/java/com/alibaba/nacos/plugin/auth/impl/controller/UserController.java`, `console-ui/src/locales/en-US.js` |
| [angular/components#33380](https://github.com/angular/components/issues/33380) | `src/components-examples/material/toolbar/index.ts` | `src/material/toolbar/toolbar.ts`, `src/material/tabs/tab-nav-bar/tab-nav-bar.ts`, `src/material/tabs/tab-group.ts` |
| [apache/dubbo#16414](https://github.com/apache/dubbo/issues/16414) | `dubbo-rpc/dubbo-rpc-triple/src/main/java/org/apache/dubbo/rpc/protocol/tri/h12/grpc/GrpcHttp2ServerTransportListener.java` | `dubbo-rpc/dubbo-rpc-triple/src/main/java/org/apache/dubbo/rpc/protocol/tri/stream/AbstractTripleClientStream.java`, `dubbo-remoting/dubbo-remoting-http12/src/main/java/org/apache/dubbo/remoting/http12/message/LengthFieldStreamingDecoder.java`, `dubbo-rpc/dubbo-rpc-triple/src/main/java/org/apache/dubbo/rpc/protocol/tri/h12/grpc/GrpcStreamingDecoder.java` |
| [apache/fory#3208](https://github.com/apache/fory/issues/3208) | `compiler/fory_compiler/generators/cpp.py`, `cpp/fory/serialization/array_serializer.h`, `cpp/fory/serialization/basic_serializer.h`, `cpp/fory/serialization/collection_serializer.h`, `cpp/fory/serialization/context.h`, `cpp/fory/serialization/struct_serializer.h`, `cpp/fory/util/buffer.h` | `cpp/fory/serialization/type_resolver.cc`, `rust/fory-core/src/float16.rs`, `go/fory/float16/float16.go` |
| [apache/pulsar#25593](https://github.com/apache/pulsar/issues/25593) | `pulsar-client-tools/src/main/java/org/apache/pulsar/client/cli/CmdConsume.java`, `pulsar-client-tools/src/main/java/org/apache/pulsar/client/cli/CmdRead.java`, `pulsar-client-tools/src/main/java/org/apache/pulsar/client/cli/ConsumeV4.java`, `pulsar-client-tools/src/main/java/org/apache/pulsar/client/cli/ReadV4.java` | `pulsar-client-api/src/main/java/org/apache/pulsar/client/api/PulsarClient.java`, `build.gradle.kts`, `pulsar-broker/src/main/java/org/apache/pulsar/broker/service/persistent/PersistentDispatcherSingleActiveConsumer.java` |
| [bitcart/bitcart#486](https://github.com/bitcart/bitcart/issues/486) | `api/views/stores.py` | none |
| [cpinitiative/usaco-guide#6529](https://github.com/cpinitiative/usaco-guide/issues/6529) | `scripts/load-content.ts`, `scripts/watch-content.ts` | `src/hooks/useContactFormAction.tsx`, `src/functions/src/submitContactForm.ts`, `src/components/ContactUsSlideover/ContactUsSlideover.tsx` |
| [crate/crate#20029](https://github.com/crate/crate/issues/20029) | `server/src/main/java/io/crate/expression/scalar/ConcatFunction.java`, `server/src/main/java/io/crate/types/BitStringType.java` | `server/src/main/java/io/crate/analyze/expressions/ExpressionAnalyzer.java`, `server/src/main/java/io/crate/analyze/relations/select/SelectAnalyzer.java`, `server/src/main/java/io/crate/analyze/relations/RelationAnalyzer.java` |
| [falconry/falcon#2628](https://github.com/falconry/falcon/issues/2628) | `falcon/asgi/app.py`, `falcon/asgi/request.py`, `falcon/asgi/ws.py`, `falcon/asgi_spec.py` | none |
| [freemocap/freemocap#772](https://github.com/freemocap/freemocap/issues/772) | `freemocap/gui/qt/widgets/calibration_guide_link_qlabel.py` | none |
| [medic/cht-core#11242](https://github.com/medic/cht-core/issues/11242) | `webapp/src/ts/app.component.ts`, `webapp/web-components/cht-form/src/app.component.ts` | `webapp/src/ts/services/format-date.service.ts`, `webapp/src/ts/services/format-data-record.service.ts`, `webapp/src/js/enketo/widgets/draw.js` |
| [patternfly/patternfly-react#11975](https://github.com/patternfly/patternfly-react/issues/11975) | `packages/react-core/src/components/Label/Label.tsx` | `packages/code-connect/components/Label/LabelGroups.figma.tsx`, `packages/code-connect/components/Label/LabelNonStatus.figma.tsx`, `packages/code-connect/components/Label/LabelInGroup.figma.tsx` |
| [quantumlib/Cirq#8106](https://github.com/quantumlib/Cirq/issues/8106) | `cirq-core/cirq/ops/qubit_manager.py` | `cirq-core/cirq/transformers/qubit_management_transformers.py`, `cirq-core/cirq/protocols/decompose_protocol.py`, `cirq-web/cirq_web/src/circuit/main.ts` |
| [saleor/saleor#19114](https://github.com/saleor/saleor/issues/19114) | `saleor/graphql/checkout/mutations/__init__.py`, `saleor/graphql/checkout/schema.py` | `saleor/graphql/checkout/mutations/checkout_lines_update.py`, `saleor/graphql/webhook/mutations/webhook_delete.py`, `saleor/graphql/account/types.py` |
| [sequelize/sequelize#18260](https://github.com/sequelize/sequelize/issues/18260) | `packages/mssql/src/dialect.ts`, `packages/mssql/src/query.js` | none |
| [software-mansion/TypeGPU#2990](https://github.com/software-mansion/TypeGPU/issues/2990) | `packages/typegpu/src/std/derivative.ts`, `packages/typegpu/src/std/numeric.ts` | none |
