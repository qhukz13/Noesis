<!-- Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. -->
# Walkthrough fixtures and anchor tools

These dependency-free fixtures implement the task's walkthrough format v1. They
are test data, not a workbench contribution. No network, model, or package install
is needed. Use Node 22 or newer; the optional sample pipeline also needs Python 3.

## Verify

From the repository root:

```sh
node --test test/noesis/fixtures.test.mjs
```

The independent verifier imports no production code or anchor-tool helpers. It
checks every plan against `expected.json`, all scope and step references (primary,
related, and claim evidence), graph ordering, format limits, and UTF-16 ranges.
Variant comparisons ensure each deliberately broken plan has one changed field
or one duplicate insertion. Temporary-copy tests exercise normalization, CLI
refresh, anchor failures, and demo destination safety. Child-process execution
must be permitted to run the CLI and shell tests.

This is a fixture oracle, not integration coverage of the future engine. Source
hashes and locations do not prove explanations correct; review prose when editing
sources. The sample README documents its executable JSON handoff and limitations.

## Open a disposable demo

```sh
bash test/noesis/demo-workspace.sh
# Or specify a path that does not exist, below an existing parent:
bash test/noesis/demo-workspace.sh /tmp/my-noesis-demo
```

The script prints the copied workspace path. Open that folder in the editor;
plans are in `.noesis/walkthroughs/`. The copy includes hidden files. Existing
destinations and destinations within this repository (including symlink aliases)
are refused. Without an argument it uses `mktemp` under `${TMPDIR:-/tmp}`. Remove
your disposable directory when finished. Editing the demo does not edit fixtures.

In v1, root ID `.` means the opened sample workspace containing `.noesis`, not
the nested `walkthroughs` directory or the outer Noesis repository.

## Plans

| File | Expected behavior |
| --- | --- |
| `order-flow.walkthrough.json` | Five valid steps across JavaScript, Python, and the sample README |
| `stale.walkthrough.json` | Loads; step `price` (step 2) has one hash mismatch |
| `missing-file.walkthrough.json` | Loads; step `record` cites a missing file |
| `out-of-bounds.walkthrough.json` | Loads; step `handoff` has a correct hash but an end line past EOF |
| `invalid-parse-error.walkthrough.json` | Trailing comma; `parse-error` |
| `invalid-forbidden-path.walkthrough.json` | Parent-directory escape; `forbidden-path` |
| `invalid-cycle.walkthrough.json` | Final next points to entry; `cycle` |
| `invalid-duplicate-id.walkthrough.json` | Duplicate final step; `duplicate-id` |
| `invalid-unsupported-version.walkthrough.json` | Version 2; `unsupported-version` |
| `invalid-invalid-range.walkthrough.json` | Negative start line; `invalid-range` |

Step references are checked primary first, then related, then claim evidence;
the first failure is the step status. All other references in the loaded failure
fixtures must remain valid. Scope references are checked independently.

## Print or refresh anchors

Run the CLI **from the target workspace root**, using its absolute path (replace
`/path/to/noesis` below). The optional inclusive line span is **1-based**:

```sh
cd /tmp/my-noesis-demo
node /path/to/noesis/test/noesis/anchor.mjs order.mjs 10 12
node /path/to/noesis/test/noesis/anchor.mjs fulfillment.py
```

Output is JSON with `contentHash` and `sourceRef`. SourceRef coordinates are
zero-based UTF-16 code units, end-exclusive. An omitted span covers the complete
file. The emoji on line 11 of `order.mjs` occupies two UTF-16 code units and is
inside the `record` step's cited range. Tabs count as one code unit.

Hashes cover UTF-8 encoded text after removing an initial BOM and normalizing CRLF
and bare CR to LF. The fixture `.gitattributes` enforces LF at checkout. The CLI
rejects paths outside the current workspace, symlink sources, oversized sources,
and empty or out-of-bounds requested spans.

After an intentional source edit, explicitly refresh a particular plan:

```sh
node /path/to/noesis/test/noesis/anchor.mjs --refresh .noesis/walkthroughs/order-flow.walkthrough.json
```

Refresh resolves sources relative to the workspace above `.noesis/walkthroughs`,
updates all scope/primary/related/evidence hashes, and writes only after every
source is successfully read. It never adjusts ranges, explanations, or revisions.
Review those manually. Refresh is never implicit. Do not refresh the intentional
failure fixtures indiscriminately: doing so erases their test conditions. If
changing committed fixtures, update the valid plan and reproduce each single
mutation documented by the variant tests, then run verification again.
