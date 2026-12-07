/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * "Explain with Noesis" contract (v0.2): request, progress, result, error and
 * issue codes, settings keys, command ids and budgets.
 *
 * See the module README for the trust boundary. Environment independent: no
 * browser or node imports.
 */

import { URI } from '../../../../base/common/uri.js';
import { IWalkthroughSourceRange } from '../../noesisWalkthrough/common/walkthroughPlan.js';
import { ExplainExclusionReason } from './explainContext.js';

//#region Depth and budgets

/** How much to explain: roughly 3, 5 or 8 steps. */
export type ExplainDepth = 'overview' | 'standard' | 'deep';

export const EXPLAIN_DEPTHS: readonly ExplainDepth[] = ['overview', 'standard', 'deep'];

/** Context and output budget of one depth. Byte values are UTF-8 bytes of disclosed text. */
export interface IExplainDepthBudget {
	/** Maximum steps kept by the compiler; extra draft steps are dropped (`tooManySteps`). */
	readonly maxSteps: number;
	/** Maximum total disclosed bytes; further capped by `noesis.explain.maxContextBytes`. */
	readonly maxContextBytes: number;
	/** Maximum number of disclosed files. */
	readonly maxFiles: number;
	/** Maximum disclosed bytes of one file window. */
	readonly maxFileBytes: number;
	/** Output token budget passed to the provider. */
	readonly maxOutputTokens: number;
}

export const ExplainDepthBudgets: Readonly<Record<ExplainDepth, IExplainDepthBudget>> = Object.freeze({
	overview: Object.freeze({ maxSteps: 3, maxContextBytes: 32 * 1024, maxFiles: 4, maxFileBytes: 16 * 1024, maxOutputTokens: 2048 }),
	standard: Object.freeze({ maxSteps: 5, maxContextBytes: 64 * 1024, maxFiles: 8, maxFileBytes: 24 * 1024, maxOutputTokens: 4096 }),
	deep: Object.freeze({ maxSteps: 8, maxContextBytes: 128 * 1024, maxFiles: 16, maxFileBytes: 32 * 1024, maxOutputTokens: 8192 }),
});

export const EXPLAIN_DEFAULT_DEPTH: ExplainDepth = 'standard';

//#endregion

//#region Request

/** Maximum question length in UTF-16 code units. */
export const EXPLAIN_MAX_QUESTION_LENGTH = 2000;

export interface IExplainRequest {
	/** Workspace folder the explanation is scoped to; becomes walkthrough root `"."`. */
	readonly workspaceFolder: URI;
	/** Document the selection is in; must be inside {@link workspaceFolder}. */
	readonly resource: URI;
	/**
	 * Selection, zero-based, columns in UTF-16 code units, end exclusive (the
	 * walkthrough range convention). May be empty (a cursor position).
	 */
	readonly selection: IWalkthroughSourceRange;
	/** The user's question; may be empty (then "explain the selection"). At most {@link EXPLAIN_MAX_QUESTION_LENGTH}. */
	readonly question: string;
	readonly depth: ExplainDepth;
	/**
	 * Optional per-request native language model (an identifier returned by
	 * `IExplainService.getLanguageModels`). When set, this explanation uses the
	 * `languageModel` provider with this model, whatever `noesis.explain.provider`
	 * and `noesis.explain.languageModel.id` say. It is validated against the
	 * current native model list before anything is read; an unknown model gives
	 * `noProvider`. Consent rules are unchanged.
	 */
	readonly modelId?: string;
}

//#endregion

//#region Native language models

/** Vendor of the deterministic native test model; registered only while `noesis.explain.fixture.responseFile` is set. */
export const NOESIS_FIXTURE_LM_VENDOR = 'noesis-fixture';

/** Identity of a native (`ILanguageModelsService`) model, shown in the consent dialog. Never contains credentials. */
export interface IExplainNativeModelInfo {
	/** Language model vendor id, e.g. `copilot` or a third-party vendor. */
	readonly vendor: string;
	readonly vendorDisplayName: string;
	/** Lower-cased identifier of the extension that provides the model. */
	readonly extensionId: string;
	/** Human readable model name. */
	readonly modelName: string;
}

/** A selectable native model, as listed by `IExplainService.getLanguageModels`. */
export interface IExplainLanguageModel extends IExplainNativeModelInfo {
	/** Native model identifier: the value for `noesis.explain.languageModel.id` and `IExplainRequest.modelId`. */
	readonly id: string;
	/** False only for the native fixture model; every other native model is remote and needs consent. */
	readonly remote: boolean;
}

//#endregion

//#region Progress

export const enum ExplainPhase {
	/** Collecting and redacting workspace context. */
	Collecting = 'collecting',
	/** Waiting for the user's consent to disclose context to a remote provider. */
	AwaitingConsent = 'awaitingConsent',
	/** Waiting for the provider's response. */
	Generating = 'generating',
	/** Parsing the draft and compiling it into a walkthrough plan. */
	Compiling = 'compiling',
	/** Finished, successfully or not. */
	Done = 'done',
}

export interface IExplainProgress {
	readonly phase: ExplainPhase;
	/** Present from `awaitingConsent` on: what is (about to be) disclosed. */
	readonly disclosure?: IExplainDisclosureSummary;
}

//#endregion

//#region Result

/** What was (or would be) disclosed, for the consent prompt and the result UI. Contains no file content. */
export interface IExplainDisclosureSummary {
	readonly providerId: string;
	readonly providerDisplayName: string;
	/** True if the endpoint is not a loopback host; requires consent. */
	readonly remote: boolean;
	readonly endpoint?: {
		readonly host: string;
		readonly origin: string;
		readonly model: string;
		/** Present for native language models (`languageModel` provider). */
		readonly native?: IExplainNativeModelInfo;
	};
	/**
	 * Workspace folder of the request. Remembered consent is keyed by this
	 * folder, the endpoint host and the model; without it consent can only be
	 * given once.
	 */
	readonly workspaceFolder?: URI;
	readonly files: readonly {
		readonly id: string;
		readonly relativePath: string;
		readonly startLine: number;
		readonly endLine: number;
		readonly bytes: number;
		readonly redactions: number;
	}[];
	readonly totalBytes: number;
	readonly totalRedactions: number;
	readonly excluded: readonly { readonly reason: ExplainExclusionReason; readonly count: number }[];
}

export const enum ExplainErrorCode {
	/** `noesis.explain.provider` is `none`, unknown, or the provider is not configured (e.g. no API key). */
	NoProvider = 'noProvider',
	/** The user declined disclosure to a remote provider. */
	ConsentDenied = 'consentDenied',
	/** The request was cancelled. */
	Cancelled = 'cancelled',
	/** The provider could not be reached. */
	Network = 'network',
	/** The language model request failed without a known transport cause. */
	RequestFailed = 'requestFailed',
	/** The provider answered with a non-success HTTP status (see {@link IExplainError.httpStatus}). */
	HttpStatus = 'httpStatus',
	/** `noesis.explain.requestTimeoutMs` elapsed. */
	Timeout = 'timeout',
	/** The response exceeded the response size limit. */
	ResponseTooLarge = 'responseTooLarge',
	/** The response is not a valid draft plan; {@link IExplainFailure.issues} says why. */
	MalformedOutput = 'malformedOutput',
	/** The draft parsed but no step survived compilation; {@link IExplainFailure.issues} says why. */
	NoValidSteps = 'noValidSteps',
	/** Nothing could be disclosed (e.g. the selected file is excluded). */
	ContextEmpty = 'contextEmpty',
}

export interface IExplainError {
	readonly code: ExplainErrorCode;
	/** Human readable, non-localized diagnostic. Never contains secrets. */
	readonly message: string;
	/** Present for {@link ExplainErrorCode.HttpStatus}. */
	readonly httpStatus?: number;
}

/**
 * Problems in the model output. Parser codes reject the whole draft; compiler
 * codes drop a step, claim or evidence reference and are reported with a
 * successful result.
 */
export const enum ExplainIssueCode {
	// Parser (whole draft rejected)
	/** Not valid JSON after optional code-fence removal. */
	ParseError = 'parseError',
	/** Wrong type, missing or unknown property, malformed file id. */
	Schema = 'schema',
	/** A string, array, number or total-size limit is exceeded. */
	LimitExceeded = 'limitExceeded',

	// Compiler (item dropped)
	/** A step or evidence cites a file id that is not in the context. */
	UnknownFile = 'unknownFile',
	/** Cited lines are outside the disclosed window of that file. */
	LineOutOfRange = 'lineOutOfRange',
	/** A claim's `quote` does not occur in the cited lines of the disclosed text. */
	QuoteMismatch = 'quoteMismatch',
	/** More steps than the depth allows; the extra steps are dropped. */
	TooManySteps = 'tooManySteps',
	/** A claim's text is empty or whitespace only. */
	EmptyClaim = 'emptyClaim',
	/** A step's title is empty or whitespace only. */
	EmptyTitle = 'emptyTitle',
	/** A step has no surviving claims. */
	NoClaims = 'noClaims',
	/** A `code` claim has no surviving evidence. */
	NoEvidence = 'noEvidence',
	/** Cited lines contain only whitespace, so no non-empty range exists. */
	EmptyRange = 'emptyRange',
	/** A step cites the same file and lines as an earlier step. */
	DuplicateStep = 'duplicateStep',
}

export interface IExplainIssue {
	readonly code: ExplainIssueCode;
	/** Human readable, non-localized diagnostic. */
	readonly message: string;
	/** JSON path in the draft, e.g. `steps[2].claims[0].evidence[1]`. */
	readonly path?: string;
}

export interface IExplainSuccess {
	readonly ok: true;
	/**
	 * Compiled walkthrough plan JSON (schema version 1). Already validated by
	 * the compiler; pass it to `IWalkthroughService.openPlanFromText`, which
	 * validates it again.
	 */
	readonly planText: string;
	/** Items dropped during compilation (may be empty). */
	readonly issues: readonly IExplainIssue[];
	readonly disclosure: IExplainDisclosureSummary;
}

export interface IExplainFailure {
	readonly ok: false;
	readonly error: IExplainError;
	/** Details for `malformedOutput` and `noValidSteps`; otherwise empty. */
	readonly issues: readonly IExplainIssue[];
	/** Present if context was disclosed (or offered for consent) before the failure. */
	readonly disclosure?: IExplainDisclosureSummary;
}

export type IExplainResult = IExplainSuccess | IExplainFailure;

//#endregion

//#region Settings, commands, secrets

/** URI scheme of synthetic plan origins (labels and issues only; never read or written). */
export const EXPLAIN_ORIGIN_SCHEME = 'noesis-explain';

export type ExplainProviderSetting = 'none' | 'openaiCompatible' | 'fixture' | 'languageModel';

export const EXPLAIN_PROVIDER_SETTINGS: readonly ExplainProviderSetting[] = ['none', 'openaiCompatible', 'fixture', 'languageModel'];

/** Provider ids; equal to the `noesis.explain.provider` values except `none`. */
export const ExplainProviderIds = Object.freeze({
	openaiCompatible: 'openaiCompatible',
	fixture: 'fixture',
	/** Bridge to the native language model infrastructure (`ILanguageModelsService`). */
	languageModel: 'languageModel',
} as const);

/**
 * Setting keys. All are registered application scoped
 * (explainConfiguration.contribution.ts) and read only through
 * `readExplainSetting` (explainSettings.ts): a workspace must never be able to
 * choose where its own source is sent. A new key must be added to the
 * registration too; a unit test fails otherwise.
 */
export const ExplainSettings = Object.freeze({
	/** `none` (default) | `openaiCompatible` | `fixture` | `languageModel`. */
	provider: 'noesis.explain.provider',
	/** Native model identifier used by the `languageModel` provider (see `IExplainService.getLanguageModels`). */
	languageModelId: 'noesis.explain.languageModel.id',
	/** Base URL of an OpenAI-compatible endpoint, e.g. `http://127.0.0.1:11434/v1`. */
	openaiCompatibleBaseUrl: 'noesis.explain.openaiCompatible.baseUrl',
	/** Model name sent to the OpenAI-compatible endpoint. */
	openaiCompatibleModel: 'noesis.explain.openaiCompatible.model',
	/** Absolute path of a file whose content the fixture provider returns verbatim. */
	fixtureResponseFile: 'noesis.explain.fixture.responseFile',
	/** Upper bound for disclosed bytes across all depths. */
	maxContextBytes: 'noesis.explain.maxContextBytes',
	/** Provider request timeout in milliseconds. */
	requestTimeoutMs: 'noesis.explain.requestTimeoutMs',
} as const);

export const ExplainSettingDefaults = Object.freeze({
	provider: 'none' as ExplainProviderSetting,
	maxContextBytes: 64 * 1024,
	minContextBytes: 4 * 1024,
	maxContextBytesCeiling: 256 * 1024,
	requestTimeoutMs: 60_000,
	minRequestTimeoutMs: 1_000,
	maxRequestTimeoutMs: 600_000,
});

export const ExplainCommandIds = Object.freeze({
	explainSelection: 'noesis.explain.explainSelection',
	revokeConsent: 'noesis.explain.revokeConsent',
	setApiKey: 'noesis.explain.setApiKey',
} as const);

/** `ISecretStorageService` key of the OpenAI-compatible API key. The key is never stored in settings. */
export const EXPLAIN_API_KEY_SECRET = 'noesis.explain.openaiCompatible.apiKey';

/**
 * Application-scoped storage key recording remote disclosure consent. The
 * value identifies the consented endpoint (host and model); a different
 * endpoint requires consent again. Cleared by `noesis.explain.revokeConsent`.
 */
export const EXPLAIN_CONSENT_STORAGE_KEY = 'noesis.explain.remoteConsent';

//#endregion
