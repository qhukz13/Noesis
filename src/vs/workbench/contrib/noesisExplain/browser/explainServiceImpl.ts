/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { disposableTimeout, raceCancellationError } from '../../../../base/common/async.js';
import { CancellationToken, CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { isCancellationError, onUnexpectedExternalError } from '../../../../base/common/errors.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { isEqualOrParent } from '../../../../base/common/resources.js';
import { generateUuid } from '../../../../base/common/uuid.js';
import { IModelService } from '../../../../editor/common/services/model.js';
import { ITextModelService } from '../../../../editor/common/services/resolverService.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import {
	EXPLAIN_MAX_QUESTION_LENGTH,
	ExplainDepthBudgets,
	ExplainErrorCode,
	ExplainPhase,
	ExplainProviderIds,
	ExplainSettingDefaults,
	ExplainSettings,
	IExplainDisclosureSummary,
	IExplainError,
	IExplainFailure,
	IExplainIssue,
	IExplainLanguageModel,
	IExplainProgress,
	IExplainRequest,
	IExplainResult,
} from '../common/explain.js';
import { ExplainConsentDecision, IExplainConsentService } from '../common/explainConsent.js';
import { IExplainContext } from '../common/explainContext.js';
import { ExplainContextCollector } from '../common/explainContextCollector.js';
import { parseExplainDraftPlan } from '../common/explainDraftPlan.js';
import { compileExplainDraftPlan } from '../common/explainPlanCompiler.js';
import { buildExplainPrompt } from '../common/explainPrompt.js';
import { ExplainProviderError, IExplainEndpoint, IExplainModelProvider, IExplainPrompt, IExplainProviderRegistry, IExplainProviderRequestOptions, IExplainProviderResponse } from '../common/explainProvider.js';
import { IExplainService } from '../common/explainService.js';
import { readExplainSetting } from '../common/explainSettings.js';

/** Returns the request timeout setting, defaulted and clamped to its documented bounds. */
export function getExplainRequestTimeoutMs(value: unknown): number {
	const ms = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : ExplainSettingDefaults.requestTimeoutMs;
	return Math.min(Math.max(ms, ExplainSettingDefaults.minRequestTimeoutMs), ExplainSettingDefaults.maxRequestTimeoutMs);
}

/** How often consent is re-evaluated because the endpoint changed before dispatch. */
const MAX_ENDPOINT_ATTEMPTS = 3;

/** The provider and the endpoint it would send to, read at one instant. */
interface IEndpointState {
	readonly provider: IExplainModelProvider;
	readonly remote: boolean;
	readonly endpoint?: IExplainEndpoint;
}

/**
 * True if consent given for `a` covers sending to `b`. For a native model the
 * origin is `lm:<vendor>/<extension id>` and the model its identifier, so a
 * change of vendor, providing extension or model is detected here.
 */
function isSameEndpointState(a: IEndpointState, b: IEndpointState): boolean {
	return a.provider === b.provider
		&& a.remote === b.remote
		&& a.endpoint?.origin === b.endpoint?.origin
		&& a.endpoint?.model === b.endpoint?.model;
}

/** Thrown internally to end a run with a typed failure. */
class ExplainRunFailure extends Error {
	constructor(readonly error: IExplainError, readonly issues: readonly IExplainIssue[] = []) {
		super(error.code);
		this.name = 'ExplainRunFailure';
	}
}

function failure(code: ExplainErrorCode, message: string, extra?: { httpStatus?: number; issues?: readonly IExplainIssue[] }): ExplainRunFailure {
	const error: IExplainError = extra?.httpStatus !== undefined ? { code, message, httpStatus: extra.httpStatus } : { code, message };
	return new ExplainRunFailure(error, extra?.issues ?? []);
}

/**
 * The trusted explanation pipeline: collect → (consent) → generate → parse →
 * compile. Read-only: it reads documents and workspace files through the
 * collector and never writes files, runs shells or git, or executes editor
 * commands. Logs contain phases, codes and counts only — never disclosed text,
 * provider output or secrets.
 */
export class ExplainService extends Disposable implements IExplainService {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	private readonly _collector: ExplainContextCollector;
	private _current: CancellationTokenSource | undefined;
	private _busy = false;

	constructor(
		@IExplainProviderRegistry private readonly _providers: IExplainProviderRegistry,
		@IExplainConsentService private readonly _consent: IExplainConsentService,
		@IConfigurationService private readonly _configurationService: IConfigurationService,
		@IFileService fileService: IFileService,
		@ITextModelService textModelService: ITextModelService,
		@IModelService modelService: IModelService,
		@ILogService private readonly _logService: ILogService,
	) {
		super();
		this._collector = new ExplainContextCollector(fileService, textModelService, modelService, _configurationService);
	}

	get busy(): boolean {
		return this._busy;
	}

	override dispose(): void {
		this._current?.dispose(true);
		this._current = undefined;
		super.dispose();
	}

	async explain(request: IExplainRequest, onProgress: (progress: IExplainProgress) => void, token: CancellationToken): Promise<IExplainResult> {
		// Single flight: a new explanation cancels the previous one.
		this._current?.cancel();
		const cts = new CancellationTokenSource(token);
		// A child source learns of an already-cancelled parent only asynchronously:
		// propagate it now so no work (and no request) starts for a cancelled token.
		if (token.isCancellationRequested) {
			cts.cancel();
		}
		this._current = cts;
		this._setBusy(true);

		let disclosure: IExplainDisclosureSummary | undefined;
		const report = (phase: ExplainPhase) => {
			try {
				onProgress(disclosure ? { phase, disclosure } : { phase });
			} catch (e) {
				onUnexpectedExternalError(e);
			}
		};

		let result: IExplainResult;
		try {
			result = await this._run(request, report, d => disclosure = d, cts.token);
		} catch (e) {
			let run: ExplainRunFailure;
			if (e instanceof ExplainRunFailure) {
				run = e;
			} else if (isCancellationError(e) || cts.token.isCancellationRequested) {
				run = failure(ExplainErrorCode.Cancelled, 'The explanation was cancelled.');
			} else {
				// Not expected; still never thrown to the caller. Report the type only, never content.
				this._logService.error(`[noesisExplain] unexpected ${e instanceof Error ? e.name : typeof e}`);
				run = failure(ExplainErrorCode.ContextEmpty, 'The explanation failed unexpectedly.');
			}
			// Cancellation wins over a failure that raced with it.
			if (cts.token.isCancellationRequested && run.error.code !== ExplainErrorCode.Cancelled) {
				run = failure(ExplainErrorCode.Cancelled, 'The explanation was cancelled.');
			}
			const failed: IExplainFailure = disclosure
				? { ok: false, error: run.error, issues: run.issues, disclosure }
				: { ok: false, error: run.error, issues: run.issues };
			result = failed;
		} finally {
			if (this._current === cts) {
				this._current = undefined;
				this._setBusy(false);
			}
			cts.dispose();
		}
		this._logService.trace(`[noesisExplain] done: ${result.ok ? 'ok' : result.error.code}, ${result.issues.length} issues`);
		report(ExplainPhase.Done);
		return result;
	}

	async revokeConsent(): Promise<void> {
		await this._consent.revokeAll();
	}

	async getLanguageModels(token: CancellationToken): Promise<readonly IExplainLanguageModel[]> {
		const provider = this._providers.get(ExplainProviderIds.languageModel);
		if (!provider?.listModels || token.isCancellationRequested) {
			return [];
		}
		try {
			return await raceCancellationError(Promise.resolve(provider.listModels(token)), token);
		} catch (e) {
			if (isCancellationError(e) || token.isCancellationRequested) {
				throw e;
			}
			this._logService.warn(`[noesisExplain] listing native language models failed: ${e instanceof Error ? e.name : typeof e}`);
			return [];
		}
	}

	private _setBusy(busy: boolean): void {
		if (this._busy !== busy) {
			this._busy = busy;
			this._onDidChange.fire();
		}
	}

	private async _run(
		request: IExplainRequest,
		report: (phase: ExplainPhase) => void,
		setDisclosure: (disclosure: IExplainDisclosureSummary) => void,
		token: CancellationToken,
	): Promise<IExplainResult> {
		const checkCancelled = () => {
			if (token.isCancellationRequested) {
				throw failure(ExplainErrorCode.Cancelled, 'The explanation was cancelled.');
			}
		};
		checkCancelled();

		// Provider first: with no provider nothing is read at all. A provider may
		// first need to resolve asynchronously (the native bridge resolves the
		// model list, validating a per-request model override against it).
		const options: IExplainProviderRequestOptions = request.modelId !== undefined ? { modelId: request.modelId } : {};
		const initialProvider = this._resolveProvider(request);
		if (initialProvider.prepare) {
			await this._prepare(initialProvider, options, token);
			checkCancelled();
		}
		this._endpointState(request, options);

		if (!isEqualOrParent(request.resource, request.workspaceFolder)) {
			throw failure(ExplainErrorCode.ContextEmpty, 'The document is not inside the workspace folder.');
		}
		const normalizedRequest: IExplainRequest = request.question.length > EXPLAIN_MAX_QUESTION_LENGTH
			? { ...request, question: request.question.substring(0, EXPLAIN_MAX_QUESTION_LENGTH) }
			: request;

		report(ExplainPhase.Collecting);
		// The collector races its own I/O against the token; racing here as well
		// guarantees a cancelled or replaced run settles even if any step stalls.
		const context = await raceCancellationError(this._collector.collect(normalizedRequest, token), token);
		checkCancelled();
		this._logService.trace(`[noesisExplain] collected ${context.files.length} files, ${context.totalBytes} bytes, ${context.totalRedactions} redactions`);

		// The provider, its remoteness and its endpoint are re-read after
		// collection (they may have changed meanwhile), consent is obtained for
		// exactly that state, and the state is checked again synchronously right
		// before dispatch. If it changed in between (e.g. host A → host B while
		// the dialog was open, or loopback → remote), nothing is sent and consent
		// is evaluated again for the new state.
		let state = this._endpointState(request, options);
		let disclosure = this._summary(state, context, request);
		setDisclosure(disclosure);
		if (context.files.length === 0) {
			throw failure(ExplainErrorCode.ContextEmpty, 'Nothing could be disclosed: the selected file is excluded or unreadable.');
		}

		const budget = ExplainDepthBudgets[request.depth] ?? ExplainDepthBudgets.standard;
		const prompt = buildExplainPrompt(normalizedRequest, context);
		let response: IExplainProviderResponse | undefined;
		for (let attempt = 0; response === undefined; attempt++) {
			if (attempt >= MAX_ENDPOINT_ATTEMPTS) {
				throw failure(ExplainErrorCode.ConsentDenied, 'The provider endpoint kept changing before the request could be sent; nothing was sent.');
			}
			if (attempt > 0) {
				state = this._endpointState(request, options);
				disclosure = this._summary(state, context, request);
				setDisclosure(disclosure);
			}

			if (state.remote && !this._consent.hasRemembered(disclosure)) {
				report(ExplainPhase.AwaitingConsent);
				let decision: ExplainConsentDecision;
				try {
					decision = await raceCancellationError(this._consent.confirm(disclosure, token), token);
				} catch (e) {
					checkCancelled();
					throw isCancellationError(e) ? e : failure(ExplainErrorCode.ConsentDenied, 'Consent could not be obtained.');
				}
				checkCancelled();
				if (decision !== 'once' && decision !== 'always') {
					throw failure(ExplainErrorCode.ConsentDenied, 'Sending the code was declined.');
				}
			}

			report(ExplainPhase.Generating);
			// Synchronous from these checks to the provider call: no await in between.
			// The progress callback may have cancelled this run or started another one.
			checkCancelled();
			if (!isSameEndpointState(state, this._endpointState(request, options))) {
				this._logService.trace('[noesisExplain] provider endpoint changed before dispatch; re-evaluating consent');
				continue;
			}
			response = await this._generate(state.provider, prompt, token, options);
		}
		checkCancelled();
		if (!response) {
			throw failure(ExplainErrorCode.MalformedOutput, 'The provider returned no text.');
		}

		report(ExplainPhase.Compiling);
		const parsed = parseExplainDraftPlan(response.text);
		if (!parsed.draft) {
			const truncatedNote = response.finishReason === 'length' ? ' The output was cut off at the output token limit.' : '';
			throw failure(ExplainErrorCode.MalformedOutput, `The provider's response is not a valid draft plan.${truncatedNote}`, { issues: parsed.issues });
		}
		const compiled = compileExplainDraftPlan(parsed.draft, context, { maxSteps: budget.maxSteps, planId: `explanation-${generateUuid()}` });
		if (!compiled.ok) {
			throw failure(ExplainErrorCode.NoValidSteps, 'No step of the explanation could be linked to the disclosed source.', { issues: compiled.issues });
		}
		checkCancelled();
		return { ok: true, planText: compiled.planText, issues: compiled.issues, disclosure };
	}

	/** Runs the provider's optional preparation; maps its failures to typed ones. Sends nothing. */
	private async _prepare(provider: IExplainModelProvider, options: IExplainProviderRequestOptions, token: CancellationToken): Promise<void> {
		try {
			let pending: Promise<void>;
			try {
				pending = Promise.resolve(provider.prepare?.(options, token));
			} catch (e) {
				pending = Promise.reject(e);
			}
			await raceCancellationError(pending, token);
		} catch (e) {
			if (token.isCancellationRequested || isCancellationError(e)) {
				throw failure(ExplainErrorCode.Cancelled, 'The explanation was cancelled.');
			}
			if (e instanceof ExplainProviderError && e.code === ExplainErrorCode.NoProvider) {
				throw failure(ExplainErrorCode.NoProvider, e.message);
			}
			throw failure(ExplainErrorCode.NoProvider, `The explanation provider '${provider.id}' could not be prepared.`);
		}
	}

	/** Resolves the configured provider and reads its remoteness and endpoint now. */
	private _endpointState(request: IExplainRequest, options: IExplainProviderRequestOptions): IEndpointState {
		const provider = this._resolveProvider(request);
		let remote: boolean;
		let endpoint: IExplainEndpoint | undefined;
		try {
			remote = provider.isRemote(options);
			const described = provider.describeEndpoint(options);
			endpoint = described
				? (described.native
					? { host: described.host, origin: described.origin, model: described.model, native: { ...described.native } }
					: { host: described.host, origin: described.origin, model: described.model })
				: undefined;
		} catch (e) {
			// A provider's own NoProvider message (e.g. "unknown model") is kept; it never contains secrets.
			const message = e instanceof ExplainProviderError && e.code === ExplainErrorCode.NoProvider
				? e.message
				: `The explanation provider '${provider.id}' is not configured.`;
			throw failure(ExplainErrorCode.NoProvider, message);
		}
		if (remote && !endpoint) {
			throw failure(ExplainErrorCode.NoProvider, `The explanation provider '${provider.id}' has no endpoint configured.`);
		}
		return endpoint ? { provider, remote, endpoint } : { provider, remote };
	}

	/**
	 * A per-request native model override selects the `languageModel` bridge;
	 * otherwise `noesis.explain.provider` decides.
	 */
	private _resolveProvider(request: IExplainRequest): IExplainModelProvider {
		if (request.modelId !== undefined) {
			const bridge = this._providers.get(ExplainProviderIds.languageModel);
			if (!bridge) {
				throw failure(ExplainErrorCode.NoProvider, 'Native language models are not available.');
			}
			return bridge;
		}
		const setting = readExplainSetting(this._configurationService, ExplainSettings.provider);
		const id = typeof setting === 'string' ? setting : ExplainSettingDefaults.provider;
		if (id === 'none') {
			throw failure(ExplainErrorCode.NoProvider, 'No explanation provider is configured (noesis.explain.provider is "none").');
		}
		const provider = this._providers.get(id);
		if (!provider) {
			throw failure(ExplainErrorCode.NoProvider, `The explanation provider '${id}' is not available.`);
		}
		return provider;
	}

	/** Calls the provider under the configured timeout; maps every failure to a typed one. */
	private async _generate(provider: IExplainModelProvider, prompt: IExplainPrompt, token: CancellationToken, options: IExplainProviderRequestOptions): Promise<IExplainProviderResponse> {
		// Never create a request for a cancelled run (see the note in `explain`).
		if (token.isCancellationRequested) {
			throw failure(ExplainErrorCode.Cancelled, 'The explanation was cancelled.');
		}
		const timeoutMs = getExplainRequestTimeoutMs(readExplainSetting(this._configurationService, ExplainSettings.requestTimeoutMs));
		const requestCts = new CancellationTokenSource(token);
		let timedOut = false;
		const timer = disposableTimeout(() => {
			timedOut = true;
			requestCts.cancel();
		}, timeoutMs);
		try {
			let pending: Promise<IExplainProviderResponse>;
			if (requestCts.token.isCancellationRequested || token.isCancellationRequested) {
				throw failure(ExplainErrorCode.Cancelled, 'The explanation was cancelled.');
			}
			try {
				pending = Promise.resolve(provider.generate(prompt, requestCts.token, options));
			} catch (e) {
				pending = Promise.reject(e);
			}
			const response = await raceCancellationError(pending, requestCts.token);
			if (!response || typeof response.text !== 'string') {
				throw failure(ExplainErrorCode.MalformedOutput, 'The provider returned no text.');
			}
			return response;
		} catch (e) {
			if (e instanceof ExplainRunFailure) {
				throw e;
			}
			if (timedOut) {
				throw failure(ExplainErrorCode.Timeout, `The provider did not answer within ${timeoutMs} ms.`);
			}
			if (token.isCancellationRequested) {
				throw failure(ExplainErrorCode.Cancelled, 'The explanation was cancelled.');
			}
			if (e instanceof ExplainProviderError) {
				return this._throwProviderError(e);
			}
			if (isCancellationError(e)) {
				throw failure(ExplainErrorCode.Cancelled, 'The provider cancelled the request.');
			}
			throw failure(ExplainErrorCode.Network, 'The provider failed.');
		} finally {
			timer.dispose();
			requestCts.dispose();
		}
	}

	/** Maps an {@link ExplainProviderError} to the matching service error. The provider's message must not contain secrets. */
	private _throwProviderError(e: ExplainProviderError): never {
		if (e.providerErrorType) {
			// Report the type only: provider messages and stacks can contain disclosed source.
			this._logService.error(`[noesisExplain] provider failed: ${e.providerErrorType}`);
		}
		switch (e.code) {
			case ExplainErrorCode.NoProvider:
			case ExplainErrorCode.Cancelled:
			case ExplainErrorCode.Network:
			case ExplainErrorCode.RequestFailed:
			case ExplainErrorCode.Timeout:
			case ExplainErrorCode.ResponseTooLarge:
			case ExplainErrorCode.MalformedOutput:
				throw failure(e.code, e.message);
			case ExplainErrorCode.HttpStatus:
				throw failure(ExplainErrorCode.HttpStatus, e.message, { httpStatus: e.httpStatus });
			default:
				throw failure(ExplainErrorCode.Network, e.message);
		}
	}

	private _summary(state: IEndpointState, context: IExplainContext, request: IExplainRequest): IExplainDisclosureSummary {
		const { provider, remote, endpoint } = state;
		const base = {
			providerId: provider.id,
			providerDisplayName: provider.displayName,
			remote,
			workspaceFolder: request.workspaceFolder,
			files: context.files.map(f => ({ id: f.id, relativePath: f.relativePath, startLine: f.startLine, endLine: f.endLine, bytes: f.bytes, redactions: f.redactions })),
			totalBytes: context.totalBytes,
			totalRedactions: context.totalRedactions,
			excluded: context.excluded.map(e => ({ reason: e.reason, count: e.count })),
		};
		return endpoint ? { ...base, endpoint } : base;
	}
}
