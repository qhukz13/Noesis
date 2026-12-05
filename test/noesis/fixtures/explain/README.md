<!-- Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. -->
# Explain fixture responses

These are raw provider responses, not compiled walkthrough plans. The real Explain parser and compiler must process them. No model or endpoint is needed.

The e2e selects `order.mjs` from line 6 column 1 through the end of line 12 (1-based, inclusive lines), asks “How does this order become a paid record?” and accepts the default Standard depth. Standard includes 30 surrounding lines, so F1 contains the entire short file (lines 1–13 and its trailing empty line). The relative import on line 3 is inside that window. It collects `pricing.mjs` as F2, also in full (below the 150-line related-file limit). No language extension is required for lexical import collection. `fulfillment.py` is not imported or cited.

| Response | References and expected result |
| --- | --- |
| `order-flow.draft.json` | Step 1: F1 lines 7–9, the validation guard and throw. Step 2: F2 lines 11–12, the reducer accumulation and initial zero. Step 3: F1 lines 10–12, price calculation and returned record. Every quote is copied exactly from the cited lines, including tabs and newlines where present. All three steps should survive and play in this order. |
| `malformed.draft.json` | Deliberately invalid JSON; `malformedOutput`, with “The provider response was not a valid walkthrough. No preview was opened.” |
| `all-invalid.draft.json` | Structurally valid draft; its only step and evidence cite F1 lines 1000–1001, outside the disclosed window and file. The compiler drops the step (`lineOutOfRange`), yielding `noValidSteps`, with “No walkthrough steps had usable source references. No preview was opened.” |

The valid response uses literal quotes to exercise quote checking; the all-invalid response omits the optional quote so failure comes from the line bounds. Line numbers are source-file line numbers, not offsets within the disclosed window. If the sample changes, update the fixtures and the harness's explicit expected file/range table together.
