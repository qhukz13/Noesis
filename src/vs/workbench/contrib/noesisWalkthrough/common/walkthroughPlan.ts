/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Noesis walkthrough plan format, version 1.
 *
 * Plans are JSON files named `*.walkthrough.json`, conventionally stored in
 * `.noesis/walkthroughs/`. They are data, never instructions: validation must
 * reject anything outside this format instead of guessing.
 *
 * This module is environment independent (no browser or node imports).
 */

/** The only supported plan schema version. Any other value is `unsupported-version`. */
export const WALKTHROUGH_PLAN_SCHEMA_VERSION = 1;

/** File name suffix identifying a walkthrough plan. */
export const WALKTHROUGH_PLAN_FILE_SUFFIX = '.walkthrough.json';

/** Conventional workspace-relative folder for plans. */
export const WALKTHROUGH_PLAN_FOLDER = '.noesis/walkthroughs';

/** `workspaceRootId` value meaning "the workspace folder containing the plan file". */
export const WALKTHROUGH_PLAN_ROOT_SELF = '.';

/** Prefix of every `contentHash`; followed by exactly 64 lowercase hex digits. */
export const WALKTHROUGH_CONTENT_HASH_PREFIX = 'sha256:';

/** Full pattern a `contentHash` must match. */
export const WALKTHROUGH_CONTENT_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

/**
 * Hard limits. Exceeding any of them is `limit-exceeded` (plan limits) or
 * `too-large` (source file size, per anchor).
 */
export const WalkthroughPlanLimits = Object.freeze({
	/** Maximum plan file size in bytes (256 KiB). */
	maxPlanFileBytes: 256 * 1024,
	/** Minimum number of steps. */
	minSteps: 1,
	/** Maximum number of steps. */
	maxSteps: 50,
	/** Maximum length (UTF-16 code units) of any string in the plan. */
	maxStringLength: 4000,
	/** Maximum claims per step. */
	maxClaimsPerStep: 8,
	/** Maximum source references per step: primary + related + all claim evidence. */
	maxRefsPerStep: 16,
	/** Maximum plan `scope` references. */
	maxScopeRefs: 32,
	/** Maximum plan `coverageGaps` entries. */
	maxCoverageGaps: 32,
	/** Maximum cited source file size in bytes (2 MiB). */
	maxSourceFileBytes: 2 * 1024 * 1024,
});

/**
 * Zero-based source range. Columns are UTF-16 code unit offsets; the end is
 * exclusive. A valid range is non-empty and not reversed; all values are
 * non-negative integers.
 */
export interface IWalkthroughSourceRange {
	readonly startLine: number;
	readonly startColumn: number;
	readonly endLine: number;
	readonly endColumn: number;
}

/**
 * Content snapshot a reference was authored against.
 *
 * `contentHash` is `sha256:` + 64 lowercase hex digits of the SHA-256 of the
 * UTF-8 bytes of the document text with any BOM removed and CRLF/CR
 * normalised to LF. Snapshot kind `git` is not supported in v1.
 */
export interface IWalkthroughBufferSnapshot {
	readonly kind: 'buffer';
	readonly contentHash: string;
}

/**
 * Reference to a range of a source file.
 *
 * - `workspaceRootId`: name of an open workspace folder, or `"."` for the
 *   workspace folder containing the plan file.
 * - `relativePath`: `/`-separated path below that root. Absolute paths,
 *   backslashes, `.`/`..`/empty segments, URI schemes and drive letters are
 *   `forbidden-path`.
 */
export interface IWalkthroughSourceRef {
	readonly workspaceRootId: string;
	readonly relativePath: string;
	readonly snapshot: IWalkthroughBufferSnapshot;
	readonly range: IWalkthroughSourceRange;
}

export type WalkthroughClaimBasis = 'source-observation' | 'documented-intent' | 'inference';

export const WALKTHROUGH_CLAIM_BASES: readonly WalkthroughClaimBasis[] = ['source-observation', 'documented-intent', 'inference'];

export interface IWalkthroughClaim {
	readonly text: string;
	readonly basis: WalkthroughClaimBasis;
	readonly evidence: readonly IWalkthroughSourceRef[];
	readonly limitations: readonly string[];
}

export interface IWalkthroughStep {
	readonly id: string;
	readonly title: string;
	readonly primary: IWalkthroughSourceRef;
	readonly claims: readonly IWalkthroughClaim[];
	readonly related: readonly IWalkthroughSourceRef[];
	/** Step ids that must precede this step in the linear order. */
	readonly requires: readonly string[];
	/** Following step id; absent on the last step. */
	readonly next?: string;
}

/**
 * A linear walkthrough plan. Starting at `entryStepId` and following `next`
 * must reach every step exactly once. `diagramId`, branches, snapshot kind
 * `git` and unknown schema versions are rejected.
 */
export interface IWalkthroughPlan {
	readonly schemaVersion: typeof WALKTHROUGH_PLAN_SCHEMA_VERSION;
	readonly id: string;
	/** Integer >= 1. */
	readonly revision: number;
	readonly title: string;
	readonly scope: readonly IWalkthroughSourceRef[];
	readonly coverageGaps: readonly string[];
	readonly entryStepId: string;
	readonly steps: readonly IWalkthroughStep[];
}

/** Reasons a plan is rejected. A plan with any issue is not loaded. */
export const enum WalkthroughPlanIssueCode {
	/** Not valid JSON, or the file could not be read as text. */
	ParseError = 'parse-error',
	/** Wrong type, missing/unknown property, unsupported field (`diagramId`, branches, snapshot kind `git`), bad hash format. */
	Schema = 'schema',
	/** `schemaVersion` is not 1. */
	UnsupportedVersion = 'unsupported-version',
	/** Two steps share an id. */
	DuplicateId = 'duplicate-id',
	/** `entryStepId`, `next` or `requires` names a step that does not exist. */
	MissingTarget = 'missing-target',
	/** The `next` chain revisits a step. */
	Cycle = 'cycle',
	/** A step is not reached from `entryStepId`. */
	UnreachableStep = 'unreachable-step',
	/** A `requires` id does not precede the step in the linear order. */
	PrerequisiteOrder = 'prerequisite-order',
	/** Negative, non-integer, empty or reversed range. */
	InvalidRange = 'invalid-range',
	/** Absolute path, backslash, `.`/`..`/empty segment, URI scheme or drive letter. */
	ForbiddenPath = 'forbidden-path',
	/** A size or count limit in {@link WalkthroughPlanLimits} is exceeded. */
	LimitExceeded = 'limit-exceeded',
}

export interface IWalkthroughPlanIssue {
	readonly code: WalkthroughPlanIssueCode;
	/** Human readable, non-localized diagnostic. */
	readonly message: string;
	/** JSON path of the offending value, e.g. `steps[2].primary.range`. */
	readonly path?: string;
}

/**
 * Per-step anchor verification result. Checked on every display; a step is
 * verified only if every reference of the step (primary, related, evidence)
 * is `ok`.
 */
export const enum WalkthroughAnchorStatus {
	Ok = 'ok',
	/** The file does not exist. */
	MissingFile = 'missing-file',
	/** Current content hash differs from the snapshot hash. */
	HashMismatch = 'hash-mismatch',
	/** The range does not lie within the current document. */
	RangeOutOfBounds = 'range-out-of-bounds',
	/** A path segment below the workspace root is a symbolic link. */
	Symlink = 'symlink',
	/** `workspaceRootId` does not name an open workspace folder. */
	UnknownRoot = 'unknown-root',
	/** The source file exceeds {@link WalkthroughPlanLimits.maxSourceFileBytes}. */
	TooLarge = 'too-large',
	/** The file exists but could not be read. */
	Unreadable = 'unreadable',
}
