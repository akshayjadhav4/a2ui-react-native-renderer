# Pinned A2UI schema fixtures

These JSON files are copied from [a2ui-project/a2ui](https://github.com/a2ui-project/a2ui) at commit [`1444719acd8833eeb5e70529c7ac47bc50b7390c`](https://github.com/a2ui-project/a2ui/tree/1444719acd8833eeb5e70529c7ac47bc50b7390c). The upstream repository is [Apache-2.0 licensed](https://github.com/a2ui-project/a2ui/blob/1444719acd8833eeb5e70529c7ac47bc50b7390c/LICENSE). They are test-only inputs and are excluded from this package's published `files` list.

The JSON files are excluded from Prettier so the recorded checksums continue to match upstream bytes. This README and the audit document remain formatted normally.

For each version directory, the source paths are:

| Local file               | Upstream source path                                  |
| ------------------------ | ----------------------------------------------------- |
| `common_types.json`      | `specification/<version>/json/common_types.json`      |
| `server_to_client.json`  | `specification/<version>/json/server_to_client.json`  |
| `client_data_model.json` | `specification/<version>/json/client_data_model.json` |
| `catalog.json`           | `specification/<version>/catalogs/basic/catalog.json` |

The raw source URL is `https://raw.githubusercontent.com/a2ui-project/a2ui/1444719acd8833eeb5e70529c7ac47bc50b7390c/<upstream source path>`. `<version>` is `v0_9` or `v0_9_1`.

SHA-256 checksums:

| Local file                      | SHA-256                                                            |
| ------------------------------- | ------------------------------------------------------------------ |
| `v0_9/common_types.json`        | `ac79788e95e5bdf0a39808953593a53c1bc9fcdcdb55480f4610613c6591e94c` |
| `v0_9/server_to_client.json`    | `77080edd7d15077e5d345682c7bedec27b59c6df13ed3a72fd3de66318acb2d6` |
| `v0_9/catalog.json`             | `8cc94d0a482e67048f9fc989964ca5da56fe42f531d919315a508989fb22e13e` |
| `v0_9_1/common_types.json`      | `ac79788e95e5bdf0a39808953593a53c1bc9fcdcdb55480f4610613c6591e94c` |
| `v0_9_1/server_to_client.json`  | `ed1ee11b4f1e94dd08ebe0d57bedb436cb452cc546d26cae407858ae477af288` |
| `v0_9_1/catalog.json`           | `8cc94d0a482e67048f9fc989964ca5da56fe42f531d919315a508989fb22e13e` |
| `v0_9/client_data_model.json`   | `a2d9301eda70f71be089a6fae09428ed9fab9fcc23775e2cd227e220419ef6cd` |
| `v0_9_1/client_data_model.json` | `6aefe455be9287caaf2f964ae480e8cf87706718106130908b41df19d5e982be` |

The common-type and catalog fixtures are byte-identical across these two
versions; the server-to-client schema files differ. Compatibility is checked
by the protocol and catalog-schema tests against these pinned fixtures.

## A2UI 1.0 message, catalog, and metadata fixtures

The files below retain the upstream filenames, schema IDs, and exact bytes from
[`58379ad4c7b23289992acea44e99126374e41063`](https://github.com/a2ui-project/a2ui/tree/58379ad4c7b23289992acea44e99126374e41063/specification/v1_0/json).
The wire-contract test supplies an app-owned catalog at the schema's local
`catalog.json` reference.

| Local file                        | SHA-256                                                            |
| --------------------------------- | ------------------------------------------------------------------ |
| `v1_0/agent_to_renderer.json`     | `2f575f783fdda0e4d175fe5d331661655e4a4901613262322792dae7e823761d` |
| `v1_0/common_types.json`          | `c4e78305be1de73eecb37f8179ba169730250611703683af291b18135a6430dc` |
| `v1_0/renderer_to_agent.json`     | `58ecde02101f0f37566b5e238dc6ef6af628c3ff312fce0e17ab7670b7215465` |
| `v1_0/catalog_definition.json`    | `836a48b2deb7ae76c3b68cb4e79c2faa24cba36d4d5396474894796797364d44` |
| `v1_0/agent_capabilities.json`    | `6a4282dfb26af95a73d960572a31b91c5d5c89d1f9e54cbb8d24c599afcbc3a2` |
| `v1_0/renderer_capabilities.json` | `3ebd2889764d892df16d034643ecd9e3a3fc02f298fa05577b95d9e287e703de` |
| `v1_0/renderer_data_model.json`   | `16f7d6a9aa31fed6fd3a1deb924db14a759ff6514bfe386a0dca8c48389cdbc8` |

The catalog composition integration test adapts `test_v10_topology_template_child_reachable`
from the [pinned validator suite](https://github.com/a2ui-project/a2ui/blob/58379ad4c7b23289992acea44e99126374e41063/conformance/core/validator_v1_0.yaml).
It streams the template target separately and applies the placement rules from the
[protocol specification](https://github.com/a2ui-project/a2ui/blob/58379ad4c7b23289992acea44e99126374e41063/specification/v1_0/docs/a2ui_protocol.md#composition-validation-rules).

The accessibility integration tests adapt the dynamic label and hidden binding
case and the legacy bare accessibility case from the
[pinned accessibility suite](https://github.com/a2ui-project/a2ui/blob/58379ad4c7b23289992acea44e99126374e41063/conformance/core/accessibility.yaml).
