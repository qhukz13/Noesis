/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { URI } from '../../../../base/common/uri.js';
import { joinPath } from '../../../../base/common/resources.js';
import { localize, localize2 } from '../../../../nls.js';
import { Action2, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { IFileDialogService } from '../../../../platform/dialogs/common/dialogs.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { IQuickInputService, IQuickPickItem } from '../../../../platform/quickinput/common/quickInput.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { WalkthroughAction, WalkthroughCommandId, WALKTHROUGH_STATE_CONTEXT_KEY, WalkthroughSessionState } from '../common/walkthrough.js';
import { WALKTHROUGH_PLAN_FILE_SUFFIX, WALKTHROUGH_PLAN_FOLDER } from '../common/walkthroughPlan.js';
import { IWalkthroughService } from './walkthroughService.js';
import { WalkthroughPresenter } from './ui/walkthroughPresenter.js';
import './media/walkthrough.css';

registerWorkbenchContribution2('noesis.walkthrough.presenter', WalkthroughPresenter, WorkbenchPhase.AfterRestored);

interface PlanPick extends IQuickPickItem {
	readonly resource?: URI;
}

registerAction2(class extends Action2 {
	constructor() {
		super({ id: WalkthroughCommandId.Open, title: localize2('openWalkthrough', "Open Walkthrough"), category: localize2('noesis', "Noesis"), f1: true });
	}

	override async run(accessor: ServicesAccessor, argument?: URI): Promise<void> {
		const service = accessor.get(IWalkthroughService);
		const files = accessor.get(IFileService);
		const dialogs = accessor.get(IFileDialogService);
		const quickInput = accessor.get(IQuickInputService);
		const notifications = accessor.get(INotificationService);
		const workspace = accessor.get(IWorkspaceContextService).getWorkspace();
		try {
			let resource = URI.isUri(argument) ? argument : undefined;
			if (!resource) {
				const picks: PlanPick[] = [];
				for (const folder of workspace.folders) {
					const directory = joinPath(folder.uri, WALKTHROUGH_PLAN_FOLDER);
					try {
						if (!await files.exists(directory)) {
							continue;
						}
						const stat = await files.resolve(directory);
						for (const child of stat.children ?? []) {
							if (child.isFile && child.name.endsWith(WALKTHROUGH_PLAN_FILE_SUFFIX)) {
								picks.push({ label: child.name, description: folder.name, resource: child.resource });
							}
						}
					} catch (error) {
						notifications.warn(localize('listFailed', "Could not list walkthroughs in {0}: {1}", directory.toString(), String(error)));
					}
				}
				picks.sort((a, b) => a.label.localeCompare(b.label));
				picks.push({ label: localize('browse', "Browse...") });
				const pick = await quickInput.pick(picks, { placeHolder: localize('choosePlan', "Choose a walkthrough plan") });
				if (!pick) {
					return;
				}
				resource = pick.resource;
				if (!resource) {
					resource = (await dialogs.showOpenDialog({
						title: localize('openPlanDialog', "Open Walkthrough Plan"),
						canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
						filters: [{ name: localize('walkthroughPlans', "Walkthrough Plans"), extensions: ['json'] }],
					}))?.[0];
				}
			}
			if (resource) {
				const planResource = resource;
				const result = await service.openPlan(planResource, CancellationToken.None);
				if (!result.ok) {
					notifications.error(localize('invalidPlan', "Could not open walkthrough:\n{0}", result.issues.map(issue =>
						localize('planIssue', "{0}: {1} ({2})", issue.code, issue.message, issue.path ?? planResource.toString())
					).join('\n')));
				}
			}
		} catch (error) {
			notifications.error(localize('openFailed', "Could not open walkthrough: {0}", String(error)));
		}
	}
});

const state = (value: WalkthroughSessionState) => ContextKeyExpr.equals(WALKTHROUGH_STATE_CONTEXT_KEY, value);
const navigating = ContextKeyExpr.or(state(WalkthroughSessionState.Playing), state(WalkthroughSessionState.Paused), state(WalkthroughSessionState.Stale));
const actions = [
	{ action: 'start', id: WalkthroughCommandId.Start, title: localize2('startWalkthrough', "Start Walkthrough"), precondition: state(WalkthroughSessionState.Preview) },
	{ action: 'next', id: WalkthroughCommandId.Next, title: localize2('nextStep', "Next Walkthrough Step"), precondition: navigating },
	{ action: 'previous', id: WalkthroughCommandId.Previous, title: localize2('previousStep', "Previous Walkthrough Step"), precondition: ContextKeyExpr.or(navigating, state(WalkthroughSessionState.Completed)) },
	{ action: 'pause', id: WalkthroughCommandId.Pause, title: localize2('pauseWalkthrough', "Pause Walkthrough"), precondition: state(WalkthroughSessionState.Playing) },
	{ action: 'resume', id: WalkthroughCommandId.Resume, title: localize2('resumeWalkthrough', "Resume Walkthrough"), precondition: ContextKeyExpr.or(state(WalkthroughSessionState.Paused), state(WalkthroughSessionState.Stale)) },
	{ action: 'stop', id: WalkthroughCommandId.Stop, title: localize2('stopWalkthrough', "Stop Walkthrough"), precondition: ContextKeyExpr.or(navigating, state(WalkthroughSessionState.Preview), state(WalkthroughSessionState.Completed)) },
] satisfies { action: WalkthroughAction; id: string; title: ReturnType<typeof localize2>; precondition: ReturnType<typeof ContextKeyExpr.or> }[];

for (const descriptor of actions) {
	registerAction2(class extends Action2 {
		constructor() {
			super({ id: descriptor.id, title: descriptor.title, category: localize2('noesis', "Noesis"), f1: true, precondition: descriptor.precondition });
		}
		override async run(accessor: ServicesAccessor): Promise<void> {
			const service = accessor.get(IWalkthroughService);
			const notifications = accessor.get(INotificationService);
			try {
				await service[descriptor.action]();
			} catch (error) {
				notifications.error(localize('actionFailed', "Walkthrough action failed: {0}", String(error)));
			}
		}
	});
}
