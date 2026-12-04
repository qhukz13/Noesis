/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import { status } from '../../../../../base/browser/ui/aria/aria.js';
import { Disposable, DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { ICodeEditor, IOverlayWidget, IViewZone } from '../../../../../editor/browser/editorBrowser.js';
import { OverviewRulerLane, TrackedRangeStickiness } from '../../../../../editor/common/model.js';
import { localize } from '../../../../../nls.js';
import { IContextKeyService, RawContextKey } from '../../../../../platform/contextkey/common/contextkey.js';
import { INotificationService } from '../../../../../platform/notification/common/notification.js';
import { IWorkbenchLayoutService } from '../../../../services/layout/browser/layoutService.js';
import { IWalkthroughView, WalkthroughAction, WalkthroughDomHooks, WalkthroughSessionState, WALKTHROUGH_STATE_CONTEXT_KEY, WALKTHROUGH_STATE_NONE } from '../../common/walkthrough.js';
import { WalkthroughAnchorStatus, WalkthroughClaimBasis } from '../../common/walkthroughPlan.js';
import { IWalkthroughService } from '../walkthroughService.js';

const basisLabels: Record<WalkthroughClaimBasis, string> = {
	'source-observation': localize('sourceObservation', "Source observation"),
	'documented-intent': localize('documentedIntent', "Documented intent"),
	inference: localize('inference', "Inference"),
};

const anchorLabels: Record<WalkthroughAnchorStatus, string> = {
	[WalkthroughAnchorStatus.Ok]: localize('sourceMatches', "Source located · matches plan snapshot"),
	[WalkthroughAnchorStatus.MissingFile]: localize('missingFile', "Source file is missing"),
	[WalkthroughAnchorStatus.HashMismatch]: localize('hashMismatch', "Source content differs from the plan snapshot"),
	[WalkthroughAnchorStatus.RangeOutOfBounds]: localize('rangeOutOfBounds', "Source range is outside the document"),
	[WalkthroughAnchorStatus.Symlink]: localize('symlink', "Source path contains a symbolic link"),
	[WalkthroughAnchorStatus.UnknownRoot]: localize('unknownRoot', "Workspace folder is unavailable"),
	[WalkthroughAnchorStatus.TooLarge]: localize('tooLarge', "Source file exceeds the size limit"),
	[WalkthroughAnchorStatus.Unreadable]: localize('unreadable', "Source file cannot be read"),
};

const stateLabels: Record<WalkthroughSessionState, string> = {
	[WalkthroughSessionState.Preview]: localize('preview', "Preview"),
	[WalkthroughSessionState.Playing]: localize('playing', "Playing"),
	[WalkthroughSessionState.Paused]: localize('paused', "Paused"),
	[WalkthroughSessionState.Stale]: localize('stale', "Stale source"),
	[WalkthroughSessionState.Completed]: localize('completed', "Completed"),
};

const actionLabels: Record<WalkthroughAction, string> = {
	start: localize('start', "Start"),
	next: localize('next', "Next"),
	previous: localize('previous', "Previous"),
	pause: localize('pause', "Pause"),
	resume: localize('resume', "Resume"),
	stop: localize('stop', "Stop"),
};

/** Owns presentation only. The service remains the sole navigation authority. */
export class WalkthroughPresenter extends Disposable {
	private readonly visuals = this._register(new DisposableStore());
	private lastAnnouncement: string | undefined;
	private readonly surfaceButtons = new Map<HTMLElement, Map<WalkthroughAction, HTMLButtonElement>>();
	private dockExpanded = false;
	private expanded = false;

	constructor(
		@IWalkthroughService private readonly service: IWalkthroughService,
		@IWorkbenchLayoutService private readonly layout: IWorkbenchLayoutService,
		@IContextKeyService contextKeys: IContextKeyService,
		@INotificationService private readonly notifications: INotificationService,
	) {
		super();
		const stateKey = new RawContextKey<string>(WALKTHROUGH_STATE_CONTEXT_KEY, WALKTHROUGH_STATE_NONE).bindTo(contextKeys);
		this._register(toDisposable(() => stateKey.reset()));
		const update = () => {
			stateKey.set(this.service.view?.state ?? WALKTHROUGH_STATE_NONE);
			this.render();
		};
		this._register(service.onDidChange(update));
		this._register(layout.onDidChangeActiveContainer(() => this.render()));
		update();
	}

	private render(): void {
		// Capture only focus owned by this presenter; never pull focus from source.
		const active = dom.getActiveElement();
		const oldSurface = dom.isHTMLElement(active) ? active.closest(`.${WalkthroughDomHooks.surfaceClass}`) : null;
		const oldButtons = dom.isHTMLElement(oldSurface) ? this.surfaceButtons.get(oldSurface) : undefined;
		const focusedAction = oldButtons ? Array.from(oldButtons).find(([, button]) => button === active)?.[0] : undefined;
		const wasZone = oldSurface?.classList.contains('noesis-walkthrough-zone');
		this.visuals.clear();
		const view = this.service.view;
		if (!view) {
			this.lastAnnouncement = undefined;
			this.expanded = false;
			this.dockExpanded = false;
			if (oldSurface) {
				// Focus the workbench's current part after the service has handled
				// restoration; do not activate an editor or restore a selection here.
				this.layout.focus();
			}
			return;
		}
		if (view.state === WalkthroughSessionState.Preview) {
			this.lastAnnouncement = undefined;
		}

		// A workbench overlay remains reachable even when the inline zone scrolls
		// out of view, or there is no code editor (preview, stale, completed).
		const dock = this.surface(view, this.layout.activeContainer.ownerDocument);
		dock.classList.add('noesis-walkthrough-dock');
		this.layout.activeContainer.appendChild(dock);
		this.visuals.add(toDisposable(() => dock.remove()));
		const editor = this.service.editor;
		const anchored = editor && view.range && view.anchor.status === WalkthroughAnchorStatus.Ok;
		if (anchored) {
			// Only the inline explanation owns action buttons during playback.
			// The persistent secondary surface starts collapsed and can be expanded
			// without duplicating the command hooks or obscuring a large source area.
			dock.setAttribute('data-noesis-role', 'secondary');
			dock.classList.add('noesis-walkthrough-dock-secondary');
			const details = dock.ownerDocument.createElement('details');
			details.open = this.dockExpanded;
			this.text(details, 'summary', localize('compactSession', "Walkthrough · {0} · {1} of {2}", stateLabels[view.state], view.stepIndex + 1, view.stepCount));
			this.text(details, 'p', view.stepTitle);
			this.text(details, 'p', localize('inlineControls', "Use the controls below the highlighted source or the Noesis commands in the Command Palette."));
			dock.appendChild(details);
			this.visuals.add(dom.addDisposableListener(details, 'toggle', () => { this.dockExpanded = details.open; }));
		} else {
			this.renderContent(dock, view, true);
		}
		let zoneRoot: HTMLElement | undefined;
		if (anchored) {
			zoneRoot = this.renderEditor(editor, view);
		}

		if (oldSurface) {
			const target = zoneRoot && (wasZone || focusedAction) ? zoneRoot : dock;
			const button = focusedAction ? this.surfaceButtons.get(target)?.get(focusedAction) : undefined;
			(button && !button.disabled ? button : target).focus({ preventScroll: true });
		}
		if (view.state !== WalkthroughSessionState.Preview) {
			const step = JSON.stringify([view.planId, view.stepId, view.state, view.anchor.status]);
			if (this.lastAnnouncement !== step) {
				this.lastAnnouncement = step;
				status(localize('announceStep', "{0}, {1} of {2}. {3}. {4}", view.stepTitle, view.stepIndex + 1, view.stepCount, stateLabels[view.state], anchorLabels[view.anchor.status]));
			}
		}
	}

	private surface(view: IWalkthroughView, document: Document): HTMLElement {
		const root = document.createElement('section');
		root.className = WalkthroughDomHooks.surfaceClass;
		root.style.fontFamily = dom.getWindow(this.layout.activeContainer).getComputedStyle(this.layout.activeContainer).fontFamily;
		root.setAttribute(WalkthroughDomHooks.stateAttribute, view.state);
		root.setAttribute(WalkthroughDomHooks.stepIdAttribute, view.stepId);
		root.setAttribute('aria-label', localize('surfaceLabel', "Noesis walkthrough: {0}", view.planTitle));
		root.tabIndex = -1;
		return root;
	}

	private text(parent: HTMLElement, tag: string, value: string, className?: string): HTMLElement {
		const element = parent.ownerDocument.createElement(tag);
		element.textContent = value;
		if (className) {
			element.className = className;
		}
		parent.appendChild(element);
		return element;
	}

	private renderContent(root: HTMLElement, view: IWalkthroughView, full: boolean): HTMLElement | undefined {
		const buttons = new Map<WalkthroughAction, HTMLButtonElement>();
		this.surfaceButtons.set(root, buttons);
		this.visuals.add(toDisposable(() => this.surfaceButtons.delete(root)));
		let body: HTMLElement | undefined;
		if (root.classList.contains('noesis-walkthrough-zone')) {
			this.text(root, 'h3', localize('inlineHeading', "{0} · {1} of {2}", view.stepTitle, view.stepIndex + 1, view.stepCount));
		} else {
			this.text(root, 'div', localize('sessionHeading', "Walkthrough · {0}", stateLabels[view.state]), 'noesis-walkthrough-state');
			this.text(root, 'h3', view.state === WalkthroughSessionState.Preview ? view.planTitle : view.stepTitle);
			this.text(root, 'div', view.state === WalkthroughSessionState.Preview
				? localize('stepCount', "{0} steps", view.stepCount)
				: localize('stepPosition', "{0} of {1}", view.stepIndex + 1, view.stepCount));
		}
		if (full) {
			body = this.text(root, 'div', '', 'noesis-walkthrough-body');
			body.tabIndex = 0;
			body.setAttribute('role', 'region');
			body.setAttribute('aria-label', localize('detailsLabel', "Walkthrough details"));
			if (view.state === WalkthroughSessionState.Preview) {
				this.text(body, 'h4', localize('coverageGaps', "Coverage gaps"));
				if (view.coverageGaps.length === 0) {
					this.text(body, 'p', localize('noGaps', "No coverage gaps listed. This does not imply complete coverage."));
				} else {
					const list = this.text(body, 'ul', '');
					for (const gap of view.coverageGaps) {
						this.text(list, 'li', gap);
					}
				}
			} else {
				const location = view.range
					? localize('sourceLocation', "{0} · lines {1}–{2}", view.relativePath, view.range.startLineNumber, view.range.endLineNumber)
					: view.relativePath;
				if (view.state === WalkthroughSessionState.Stale) {
					this.text(body, 'p', location, 'noesis-walkthrough-location');
					this.text(body, 'p', anchorLabels[view.anchor.status]);
					this.text(body, 'p', localize('notHighlighted', "Not highlighted because the source no longer matches the plan."));
					if (view.anchor.message) {
						this.text(body, 'p', view.anchor.message);
					}
				} else if (view.state === WalkthroughSessionState.Completed) {
					this.text(body, 'p', location, 'noesis-walkthrough-location');
					this.text(body, 'p', localize('completeMessage', "Walkthrough complete. Return to the last step or stop."));
				} else {
					for (const claim of view.claims) {
						const article = this.text(body, 'article', '', 'noesis-walkthrough-claim');
						const statement = this.text(article, 'p', '');
						this.text(statement, 'strong', localize('claimBasis', "{0}: ", basisLabels[claim.basis]));
						this.text(statement, 'span', claim.text);
						this.text(article, 'p', localize('limitations', "Limitations: {0}", claim.limitations.length
							? claim.limitations.join('\n') : localize('noLimitations', "None stated in the plan.")));
					}
					this.text(body, 'p', localize('sourceMetadata', "{0} · {1}", location, anchorLabels[view.anchor.status]), 'noesis-walkthrough-location');
					this.text(body, 'p', localize('evidenceCaveat', "Source matching does not verify the explanation's correctness."), 'noesis-walkthrough-caveat');
				}
			}
		}
		const controls = this.text(root, 'div', '', 'noesis-walkthrough-controls');
		const addButton = (action: WalkthroughAction, disabled = false, label = actionLabels[action]) => buttons.set(action, this.button(controls, action, disabled, label));
		if (view.state === WalkthroughSessionState.Preview) {
			addButton('start');
		} else {
			addButton('previous', !view.canGoPrevious && view.state !== WalkthroughSessionState.Completed);
			if (view.state !== WalkthroughSessionState.Completed) {
				// Next on the final step is also the explicit completion action.
				addButton('next', !view.canGoNext && view.stepIndex < view.stepCount - 1);
			}
			if (view.state === WalkthroughSessionState.Playing) {
				addButton('pause');
			} else if (view.state === WalkthroughSessionState.Paused) {
				addButton('resume');
			} else if (view.state === WalkthroughSessionState.Stale) {
				addButton('resume', false, localize('recheckSource', "Re-check Source"));
			}
		}
		addButton('stop');
		return body;
	}

	private button(parent: HTMLElement, action: WalkthroughAction, disabled: boolean, label: string): HTMLButtonElement {
		const button = parent.ownerDocument.createElement('button');
		button.type = 'button';
		button.textContent = label;
		button.setAttribute('aria-label', label);
		button.setAttribute(WalkthroughDomHooks.actionAttribute, action);
		button.disabled = disabled;
		parent.appendChild(button);
		this.visuals.add(dom.addDisposableListener(button, 'click', async () => {
			try {
				await this.service[action]();
			} catch (error) {
				this.notifications.error(localize('controlFailed', "Walkthrough action failed: {0}", String(error)));
			}
		}));
		return button;
	}

	private renderEditor(editor: ICodeEditor, view: IWalkthroughView): HTMLElement | undefined {
		const model = editor.getModel();
		if (!view.range || !model || model.isDisposed()) {
			return undefined;
		}
		// Editor groups reuse an editor across tabs. Retain the owning model so
		// cleanup cannot remove these ids from a different, newly active model.
		let decorationIds = model.deltaDecorations([], [{
			range: view.range,
			options: {
				description: 'noesis-walkthrough',
				className: WalkthroughDomHooks.highlightClass,
				isWholeLine: true,
				linesDecorationsClassName: 'noesis-walkthrough-gutter',
				overviewRuler: { color: { id: 'editorInfo.foreground' }, position: OverviewRulerLane.Center },
				stickiness: TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
			},
		}]);
		const clearDecorations = () => {
			const ids = decorationIds;
			decorationIds = [];
			if (ids.length > 0 && !model.isDisposed()) {
				model.deltaDecorations(ids, []);
			}
		};
		this.visuals.add(toDisposable(clearDecorations));
		const root = this.surface(view, editor.getDomNode()?.ownerDocument ?? this.layout.activeContainer.ownerDocument);
		root.classList.add('noesis-walkthrough-zone');
		const body = this.renderContent(root, view, true);
		const details = root.ownerDocument.createElement('details');
		const summary = root.ownerDocument.createElement('summary');
		const updateSummary = () => {
			summary.textContent = details.open
				? localize('compactExplanation', "Compact Explanation")
				: localize('expandExplanation', "Expand Explanation");
		};
		details.appendChild(summary);
		details.open = this.expanded;
		updateSummary();
		this.text(details, 'span', localize('expandedReadingArea', "More reading space; source remains above and below."));
		root.appendChild(details);
		// The view zone only reserves vertical space. Interactive content belongs
		// to the overlay layer, outside the horizontally scrolling lines container.
		const overlay: IOverlayWidget = {
			getId: () => 'noesis.walkthrough.explanation',
			getDomNode: () => root,
			getPosition: () => null,
		};
		const zone: IViewZone = {
			afterLineNumber: view.range.endLineNumber,
			heightInPx: this.expanded ? 420 : 260,
			domNode: root.ownerDocument.createElement('div'),
			onComputedHeight: height => { root.style.height = `${height}px`; },
			onDomNodeTop: top => { root.style.top = `${top}px`; },
		};
		let zoneId = '';
		let removed = false;
		editor.changeViewZones(accessor => { zoneId = accessor.addZone(zone); });
		editor.addOverlayWidget(overlay);
		const removeZone = () => {
			if (!removed) {
				removed = true;
				editor.removeOverlayWidget(overlay);
				editor.changeViewZones(accessor => accessor.removeZone(zoneId));
			}
			root.remove();
		};
		this.visuals.add(toDisposable(removeZone));
		const layoutOverlay = () => {
			if (removed) {
				return;
			}
			const layout = editor.getLayoutInfo();
			const minimapWidth = layout.minimap.minimapWidth;
			root.style.left = `${layout.minimap.minimapLeft === 0 ? minimapWidth : 0}px`;
			root.style.width = `${Math.max(0, layout.width - minimapWidth - layout.verticalScrollbarWidth)}px`;
		};
		this.visuals.add(editor.onDidLayoutChange(layoutOverlay));
		layoutOverlay();
		this.visuals.add(dom.addDisposableListener(details, 'toggle', () => {
			if (removed) {
				return;
			}
			this.expanded = details.open;
			updateSummary();
			zone.heightInPx = this.expanded ? 420 : 260;
			editor.changeViewZones(accessor => accessor.layoutZone(zoneId));
		}));
		this.visuals.add(dom.addDisposableListener(root, 'mousedown', event => event.stopPropagation()));
		this.visuals.add(dom.addDisposableListener(root, 'wheel', event => {
			if (!body || !dom.isHTMLElement(event.target) || !body.contains(event.target)) {
				return;
			}
			const canScroll = event.deltaY < 0 ? body.scrollTop > 0
				: event.deltaY > 0 && body.scrollTop + body.clientHeight < body.scrollHeight;
			if (canScroll) {
				event.stopPropagation();
			}
		}, { passive: true }));
		this.visuals.add(dom.addDisposableListener(root, 'keydown', event => {
			if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				editor.focus();
			}
		}));
		// Defensive cleanup if the host disposes or repurposes the editor before
		// the service publishes its next view. No stale range survives that gap.
		const clearEditor = () => {
			clearDecorations();
			removeZone();
		};
		this.visuals.add(editor.onDidChangeModel(clearEditor));
		this.visuals.add(editor.onDidChangeModelContent(clearEditor));
		this.visuals.add(editor.onDidDispose(clearEditor));
		return root;
	}
}
