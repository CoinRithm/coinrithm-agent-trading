# Package publication

The package archives, the hosted services, the GitHub release and the official
MCP Registry are delivered separately. Current publication status is in the
[README](../README.md#version-clarity); package changes are in the
[changelog](../CHANGELOG.md).

## Verified delivery - 29 December 2026

| Registry | Package                  | Version  | Files                                                                  |
| -------- | ------------------------ | -------- | ---------------------------------------------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.8.0`  | `coinrithm-mcp-trading-0.8.0.tgz`                                      |
| npm      | `@coinrithm/sdk`         | `0.6.0`  | `coinrithm-sdk-0.6.0.tgz`                                              |
| PyPI     | `coinrithm-sdk`          | `1.11.0` | `coinrithm_sdk-1.11.0-py3-none-any.whl`, `coinrithm_sdk-1.11.0.tar.gz` |

Source `fd55b9b6641f8bd5f61e1611f945dba710cd0761` (the commit tagged
`mcp-trading-v0.8.0`, API contract **1.15.0**), built from a `git archive` of it
on the production host (`npm ci`, `npm run build`, `npm pack` in `node:24-alpine`,
`python -m build` in `python:3.12-slim`), installed into empty folders and
started once, then `twine check`. The owner uploaded them with an npm web login
and Twine. SHA-256:

| File | SHA-256 |
| ---- | ------- |
| `coinrithm-mcp-trading-0.8.0.tgz` | `d2efe6ac60db3b1f9a2c4b8e529521e1b87ccb4fa59c67c50ba33d08d2d43a43` |
| `coinrithm-sdk-0.6.0.tgz` | `5c949936e808bcaf03bdbe0c4e868f74ab353b5d6cc1062b0412783e0109c120` |
| `coinrithm_sdk-1.11.0-py3-none-any.whl` | `763497bac07e8330fbf16b3bc7a64b7ea4321b6b419258faaaec8664156ef5d4` |
| `coinrithm_sdk-1.11.0.tar.gz` | `6bf163897a37dc1d947ab566f8093c75417f1fc1a777448bc26df9fcfd200b64` |

All four registry files match these values byte for byte; both npm packages are
the `latest` tag. The official MCP Registry lists 0.8.0 (run 52560692470); the
[GitHub release](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.8.0)
carries the archives. 49 default tools (23 keyless). Runnable examples now pin
TypeScript 0.6.0 and Python 1.11.0.

## Verified delivery - 18 November 2026 (MCP 0.7.21)

| Registry | Package                  | Version  | File                               |
| -------- | ------------------------ | -------- | ---------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.7.21` | `coinrithm-mcp-trading-0.7.21.tgz` |

Source `61df4199bc149f889038a147cc283e18e52de690` (main after #197, API
contract 1.11.0), built from a `git archive` of that commit on the production
host (`npm ci`, `npm run build`, `npm pack` in `node:24-alpine`); its file
list is the same as 0.7.20 (153 files). SHA-256
`81573521c6f9ada04469c3ffc3d8ca4dc21b6292abc02e95a45c0bd11aa1b292`; the npm
download matches byte for byte and is the `latest` tag. The official MCP
Registry lists 0.7.21 as active/latest (run 44365118718, second attempt: the
first timed out connecting to the registry); the
[GitHub release](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.21)
carries the archive. 49 default tools (23 keyless); the SDKs were not
republished.

## Verified delivery - 16 October 2026 (MCP 0.7.20)

| Registry | Package                  | Version  | File                               |
| -------- | ------------------------ | -------- | ---------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.7.20` | `coinrithm-mcp-trading-0.7.20.tgz` |

Source `15bf0105359ebd16b56f4ed7b2e0a96b53057bbe` (main after #183, API
contract 1.11.0), built from a clean clone on the production host
(`npm ci`, `npm run build`, `npm pack` in `node:24-alpine`); its file list
differs from 0.7.19 only by `dist/requestContext.*` (#177). SHA-256
`752f358cc96d0f1d27a7bcdbcbd45e27aefa6f1111a6a1d0924e7c7c3f5206b1`; the npm
download matches byte for byte and is the `latest` tag. The official MCP
Registry lists 0.7.20 as active/latest (run 38910603849); the
[GitHub release](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.20)
carries the archive. 49 default tools (23 keyless).

## Verified delivery - 16 October 2026

| Registry | Package                  | Version  | Files                                                                  |
| -------- | ------------------------ | -------- | ---------------------------------------------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.7.19` | `coinrithm-mcp-trading-0.7.19.tgz`                                     |
| npm      | `@coinrithm/sdk`         | `0.5.0`  | `coinrithm-sdk-0.5.0.tgz`                                              |
| PyPI     | `coinrithm-sdk`          | `1.10.0` | `coinrithm_sdk-1.10.0-py3-none-any.whl`, `coinrithm_sdk-1.10.0.tar.gz` |

MCP 0.7.19 source is `e4e2c3f` (main after #175, API contract 1.9.0). SDK
source is `7587395975095404cbc353b2d3c3756cce28c2d6` (main after #181); both
SDKs are generated from API contract **1.11.0** (additive). The SDK archives
were built from a clean clone of that commit on the production host
(`npm run build` + `npm pack` in `node:24-alpine`, `python -m build` in
`python:3.12-slim`) and passed `twine check`. The owner uploaded them with an
npm web login and Twine. SHA-256 (`SHA256SUMS.txt`, retained in the shared
workspace at `temp/release-20261016` and attached to the
[GitHub release](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.19)):

| File | SHA-256 |
| ---- | ------- |
| `coinrithm-mcp-trading-0.7.19.tgz` | `1f539f4e31084f564a0c5617171b28891abe2158230defd685093e037fa46b4e` |
| `coinrithm-sdk-0.5.0.tgz` | `8db6f1f7405c0d46455d28905237ce69c1f36311f20ad0e770757db645d3658c` |
| `coinrithm_sdk-1.10.0-py3-none-any.whl` | `8bd4cf4cbc0f97f8164adddda54486472e3502a3aa0e6cbc0f29f50cd4d073f3` |
| `coinrithm_sdk-1.10.0.tar.gz` | `1724a5770e8d486a157f0f4af7ad921ad85d73cb7248f21d68f4dee79df11e92` |

All four registry downloads match these values byte for byte (PyPI's own
digests included); both npm packages are the `latest` tag. The official MCP
Registry lists **0.7.19** as active/latest (publish workflow on tag
`mcp-trading-v0.7.19`). Runnable examples now pin TypeScript 0.5.0 and Python
1.10.0. Immutable registry versions must not be uploaded again.

Packaging note: `@coinrithm/sdk` has no `prepack` script, so `npm pack` must
follow `npm run build`; a first 0.5.0 pack without `dist/` was caught by
comparing its file list with 0.4.1 and was never published.

## Previous verified delivery - 15 October 2026

| Registry | Package                  | Version  | Files                                                                |
| -------- | ------------------------ | -------- | -------------------------------------------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.7.18` | `coinrithm-mcp-trading-0.7.18.tgz`                                   |
| npm      | `@coinrithm/sdk`         | `0.4.1`  | `coinrithm-sdk-0.4.1.tgz`                                            |
| PyPI     | `coinrithm-sdk`          | `1.9.1`  | `coinrithm_sdk-1.9.1-py3-none-any.whl`, `coinrithm_sdk-1.9.1.tar.gz` |

Archive source is `be06a22e42d02498ddc89a6eacc2d7af7ee74922` (main after #164);
both SDKs are generated from API contract **1.9.0** (additive). The four
archives were built on the production host (`npm pack` in `node:24-alpine`,
`python -m build` in `python:3.12-slim`) and passed `twine check`. The owner
uploaded them with an npm web login and Twine. SHA-256 (`SHA256SUMS.txt`,
retained in the shared workspace at `temp/release-20261015` and attached to the
GitHub release):

| File | SHA-256 |
| ---- | ------- |
| `coinrithm-mcp-trading-0.7.18.tgz` | `53b3711d80c62b09f3aa6646212acfaa3e573f8a11bf1eb22019e1acb1fede81` |
| `coinrithm-sdk-0.4.1.tgz` | `66bdd8f287b6f1234636e2268bec4e89376f3e40f230d8550aefbab82f148ffe` |
| `coinrithm_sdk-1.9.1-py3-none-any.whl` | `5bb5b96ac7fd55c177b12041090ab24308feb34356b332cbe21d65a31ef0829f` |
| `coinrithm_sdk-1.9.1.tar.gz` | `043160ba0cb52d40ef8c5a3e4e4638aec096220166c4843acec18021ccfad8c1` |

All four registry downloads match these values byte for byte (PyPI's own wheel
digest included); both npm packages are the `latest` tag. The official MCP
Registry lists **0.7.18** as active/latest (publish workflow on tag
`mcp-trading-v0.7.18`), the GitHub release carries the four archives, and hosted
MCP reports **0.7.18**. Runnable examples now pin TypeScript 0.4.1 and Python
1.9.1. Immutable registry versions must not be uploaded again.

Correction to the packaged 0.4.1 / 1.9.1 changelogs: the Hyperliquid
large-trade `taker` block is served by the live API but is not yet in the
contract, so neither SDK types it; `bothSidesTraded` is described in the
contract, not a typed field. Both are corrected in the repository notes.

## Earlier verified delivery - 14 October 2026

| Registry | Package                  | Version  | Files                                                                |
| -------- | ------------------------ | -------- | -------------------------------------------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.7.17` | `coinrithm-mcp-trading-0.7.17.tgz`                                   |
| npm      | `@coinrithm/sdk`         | `0.4.0`  | `coinrithm-sdk-0.4.0.tgz`                                            |
| PyPI     | `coinrithm-sdk`          | `1.9.0`  | `coinrithm_sdk-1.9.0-py3-none-any.whl`, `coinrithm_sdk-1.9.0.tar.gz` |

Archive source is `1fb74c5bcb2f6ca066f21f4e22048c484dba20a4` (main after #159);
both SDKs are generated from API contract **1.8.0**. The four archives were
built on the production host (`npm pack` in `node:24-alpine`, `python -m build`
in `python:3.12-slim`) and passed `twine check`. The owner uploaded them with
an npm web login and Twine. SHA-256 values from `release-manifest.json` and
`SHA256SUMS.txt`, retained in the shared workspace at `temp/release-20261014`:

| File                                   | SHA-256                                                            |
| -------------------------------------- | ------------------------------------------------------------------ |
| `coinrithm-mcp-trading-0.7.17.tgz`     | `ecd6844b2dc0d99c9930c8bb0668519dc79a594a143162b54b1f72e5ecfe399e` |
| `coinrithm-sdk-0.4.0.tgz`              | `d609eeeb2edb1ad380c1e4f9cb9d8f639573aa1b1347a2d2ca485ae3b1024cb7` |
| `coinrithm_sdk-1.9.0-py3-none-any.whl` | `edda75b827d362b5a40a437ca16e701177576c0b584b449c4e5c3f6ecc56485c` |
| `coinrithm_sdk-1.9.0.tar.gz`           | `3ce09ad976eb3a4f427f36f9061d435d8d44fc4eb8358a40b09343b57896b425` |

All four registry downloads match these values byte for byte. npm reports
shasum `beabf3e04335d0b6e57e470f7d865eb80d39119d` for MCP 0.7.17 and
`077d4e5b3e95ac29089b6ebf1d861bba9ba98464` for TypeScript 0.4.0; both are the
npm `latest` tag. Hosted MCP reported 0.7.17 with its 41 default tools on the
same day. The GitHub release and the official MCP Registry entry follow the
`mcp-trading-v0.7.17` tag and the registry workflow. Runnable examples now pin
TypeScript 0.4.0 and Python 1.9.0. Immutable registry versions must not be
uploaded again.

## Previous verified delivery - 7 October 2026

MCP **0.7.16**, TypeScript **0.3.5** and Python **1.8.5** are published to
npm/PyPI. All four registry downloads match the selected manifest and checksums;
npm integrity and clean installs also passed. Artifacts are retained in the
shared workspace at `output/release-packages-20261007`.

The two npm archives and Python wheel are exact artifacts from
[CI 37689422037](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/37689422037),
with all 26 jobs passing. Archive source `966ee6089d7f78a4ec40e527970a2a38ec89212c`,
CI checkout `85391bb5581c59b9826924e24a5b24450abeb275` and release revision
`ac555de90c2474f88103f9d9d892b84b2cfedfbf` share source tree
`a946bdcbc9d2e4f0db7dab487d85c5387a999b49`. Python's source archive was built with
poetry-core 2.5.0 and an LF Git export: all 475 package files and distribution
metadata match the CI wheel. Twine, isolated source installation, archive path
checks and secret scanning passed. The earlier Windows CRLF preparations and
MCP-only draft from `56ceb2b4` are retained as history and were not uploaded.

The [GitHub release](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.16) is published. Official MCP Registry version
**0.7.16** is active/latest after [workflow 37692247498](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/37692247498).
Hosted MCP was separately deployed at `ac555de90` and verified with 41 tools,
health, internal API access and public read-only envelopes. The scheduler's
container, image and start time remained unchanged.

This release includes provider-response guards, strategy controls, independently
timed funding/market context, bounded benchmark attempt diagnostics, and both
SDKs generated from API contract 1.7.0. Runnable examples now pin TypeScript
0.3.5 and Python 1.8.5. Immutable registry versions must not be uploaded again.

## Previous verified delivery — 23 September 2026

| Registry | Package                  | Version  | Files                                                                |
| -------- | ------------------------ | -------- | -------------------------------------------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.7.13` | `coinrithm-mcp-trading-0.7.13.tgz`                                   |
| npm      | `@coinrithm/sdk`         | `0.3.2`  | `coinrithm-sdk-0.3.2.tgz`                                            |
| PyPI     | `coinrithm-sdk`          | `1.8.2`  | `coinrithm_sdk-1.8.2-py3-none-any.whl`, `coinrithm_sdk-1.8.2.tar.gz` |

The MCP package ships **both** `coinrithm-mcp` and `coinrithm-agent`; there is no
separate agent-runner npm upload. The Python wheel and source archive must come
from the same reviewed source. Do not mix archives from older preparation runs.

All three versions above are published. All four registry downloads match the
reviewed SHA-256 manifest; npm integrity also matches. Clean installs of the
downloaded packages passed the existing Node and Python smoke checks. The
commands below record the upload procedure; a subsequent release must use its
own reviewed versions and filenames, because these versions are immutable.

## Verified delivery — 24 September 2026

| Registry | Package                  | Version  | Files                                                                |
| -------- | ------------------------ | -------- | -------------------------------------------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.7.14` | `coinrithm-mcp-trading-0.7.14.tgz`                                   |
| npm      | `@coinrithm/sdk`         | `0.3.3`  | `coinrithm-sdk-0.3.3.tgz`                                            |
| PyPI     | `coinrithm-sdk`          | `1.8.3`  | `coinrithm_sdk-1.8.3-py3-none-any.whl`, `coinrithm_sdk-1.8.3.tar.gz` |

All four registry downloads match the reviewed manifest for release source
`c374e782a87d01ee3b7a2fbff304ac6e6edb7123`, including npm integrity. The uploads
used the reviewed archives without repacking. The commands below document this
completed upload; do not upload these immutable versions again.

Clean-install Node/Python checks passed. The GitHub release is published, and
the official MCP Registry lists **0.7.14** as active and latest after the
[registry workflow](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/36003403675).

## Verified delivery — 2 October 2026

| Registry | Package                  | Version  | Files                                                                |
| -------- | ------------------------ | -------- | -------------------------------------------------------------------- |
| npm      | `@coinrithm/mcp-trading` | `0.7.15` | `coinrithm-mcp-trading-0.7.15.tgz`                                   |
| npm      | `@coinrithm/sdk`         | `0.3.4`  | `coinrithm-sdk-0.3.4.tgz`                                            |
| PyPI     | `coinrithm-sdk`          | `1.8.4`  | `coinrithm_sdk-1.8.4-py3-none-any.whl`, `coinrithm_sdk-1.8.4.tar.gz` |

All four public registry downloads match the reviewed `release-manifest.json`
and `SHA256SUMS.txt` byte for byte; npm integrity also matches. The archive build
source is `50d04c34c0349091d615519a16d93466df446e98`, with source tree
`61093354cce641c66b10c9efa40af479d85adb89`, identical to release revision
`04ecd28b7bf5e89a0117f72bfb40be56e66c7e3a`. The reviewed archive directory is
`output/release-20261001` in the shared workspace; registry verification is dated
2 October. These immutable versions are already uploaded; do not upload again.

The npm archives and Python wheel are the exact artifacts from
[CI run 36936874687](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/36936874687).
The source archive was built from the same reviewed source with poetry-core
2.5.0; its 455 package files and metadata match the wheel. Twine and the isolated
source-install smoke check passed before upload. Fresh installs of the downloaded
npm packages and Python wheel passed Node/Python smoke checks, including 41-tool
MCP discovery and runner interruption/recovery checks.

The [GitHub release](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.15)
is published at the exact release revision above. The official MCP Registry
lists **0.7.15** as active and latest after
[workflow 36950719862](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/36950719862).
This publication does not restart hosted MCP or scheduler services.

### Superseded preparation — 28 September 2026

The older four archives and manifest used archive build source
`b8130033e89014ed9739c1916bf5b8495495ae3d`; that draft targeted the reviewed
`6ba6bb79356f5529b55879553a75fce70009a0eb`, whose subsequent changes affect only
the root README. These archives do not contain the contract, SDK and runner
changes merged after that preparation. **Do not treat the September 28 archives
as a release of current source**, even though the package version numbers have
not changed.

The October 2 verified delivery replaces that preparation. The old receipt is
retained as history; its archives were not the ones published. Runnable examples
were then pinned to the verified TypeScript 0.3.4 and Python 1.8.4 releases.

## Prepare a release from newer source

To include changes made after the frozen draft:

1. Select an exact reviewed source revision and confirm its package versions
   are still available to publish. Align the release notes and package
   documentation with the features included in that revision.
2. Regenerate both SDKs from that revision's canonical `openapi.yaml`, using
   the committed generator configuration and Python templates. Follow the
   package and compatibility checks in [CI](../.github/workflows/ci.yml),
   reusing valid evidence only for unchanged source and dependencies.
3. Build the MCP archive, TypeScript SDK archive, and Python wheel and source
   archive from the selected source. Collect all four in a fresh artifact
   directory; do not mix them with the September 28 archives. Record the exact
   build revision, versions, filenames and SHA-256 values in a new
   `release-manifest.json` and matching `SHA256SUMS.txt`.
4. Verify the new archives and their clean-install checks, then update the
   GitHub draft's target, notes, complete archive set and manifest together.
   Retain the previous preparation's receipt as history, clearly identifying
   which artifact set is selected for upload.

A successful source CI run alone does not update release assets or publish
packages. The completed October 2 delivery is recorded above.

## Before uploading

1. Use the reviewed archive directory and its `release-manifest.json`. Verify
   each SHA-256 against that manifest. Stage the same archives and manifest in
   a GitHub draft, keeping it unpublished until registry delivery is verified.
2. Confirm the manifest's source tree has passed the applicable checks, that
   the generated SDKs match the contract, and that package documentation describes
   the same version. Reuse valid checks for unchanged runtime source.
3. Check whether each target version already exists. Registry versions are
   immutable. If a previous upload succeeded, compare its bytes with the manifest
   and skip only that matching upload; do not overwrite or blindly retry.

```powershell
npm view @coinrithm/mcp-trading@0.7.15 version dist.integrity --registry=https://registry.npmjs.org/
npm view @coinrithm/sdk@0.3.4 version dist.integrity --registry=https://registry.npmjs.org/
python -m pip index versions coinrithm-sdk
```

An npm `E404` can also occur while an accepted upload is still processing.
Check the original upload result and allow propagation before retrying. If a
target version already exists, verify its files instead of uploading again.

As verified on 15 October 2026, the registry versions are MCP 0.7.18,
TypeScript 0.4.1 and Python 1.9.1. The API reference follows the current contract;
its runnable examples are pinned to these published SDK versions.

## Upload the exact archives

Run these commands from the selected, reviewed artifact directory after the
checks above. The examples record the completed October 2 upload; future
releases must use their own unpublished versions and reviewed filenames.
Use the authorized publishing accounts.
Keep credentials in the local login/password prompts.

```powershell
npm login --auth-type=web --registry=https://registry.npmjs.org/
npm whoami --registry=https://registry.npmjs.org/
npm publish ./coinrithm-sdk-0.3.4.tgz --access public --registry=https://registry.npmjs.org/
npm publish ./coinrithm-mcp-trading-0.7.15.tgz --access public --registry=https://registry.npmjs.org/
```

For Python, use Twine in a dedicated local virtual environment. Check both
archives before uploading them together:

```powershell
python -m twine check ./coinrithm_sdk-1.8.4-py3-none-any.whl ./coinrithm_sdk-1.8.4.tar.gz
python -m twine upload --repository-url https://upload.pypi.org/legacy/ --username __token__ ./coinrithm_sdk-1.8.4-py3-none-any.whl ./coinrithm_sdk-1.8.4.tar.gz
```

At Twine's password prompt, use a PyPI API token authorized for `coinrithm-sdk`.
Do not put the token in a command, chat, source file or release asset. The
[npm publishing reference](https://docs.npmjs.com/cli/v11/commands/npm-publish/)
and [Python packaging guide](https://packaging.python.org/en/latest/tutorials/packaging-projects/)
describe the underlying upload commands.

## Verify and finish the release

1. Download the exact versions from npm/PyPI and compare every archive's SHA-256
   and npm integrity with the reviewed manifest. Run clean-install SDK and
   MCP/agent startup checks without provider calls or trades.
2. Publish the prepared GitHub release only after registry verification. Its
   target commit, attached archives and checksums must match the reviewed source
   and uploads. Keep the previous release available.
3. Dispatch `.github/workflows/publish-mcp.yml` against the exact release ref
   after the matching npm version exists. The workflow publishes **MCP Registry
   metadata only**; it does not upload an npm package. Verify the resulting
   registry entry.
4. Update the README, changelog and release-status records from prepared to
   verified publication. Update runnable-example SDK pins to the published
   versions and run their existing tests before rebuilding Pages.
5. Verify the live documentation revision and contract. Package publication
   alone does not require restarting hosted MCP or scheduler. Compare runtime
   source first and deploy only if it differs and deployment is in scope.
