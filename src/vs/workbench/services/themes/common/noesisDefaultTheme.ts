/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ColorScheme } from '../../../../platform/theme/common/theme.js';
import { COLOR_THEME_DARK_INITIAL_COLORS, COLOR_THEME_LIGHT_INITIAL_COLORS, ThemeSettingDefaults } from './workbenchThemeService.js';

/**
 * Noesis: colors used before 'Noesis Dark' has loaded, to avoid a flash of the upstream palette.
 * Values are copied verbatim from extensions/theme-noesis/themes/noesis-dark-color-theme.json
 * (kept in sync by a unit test).
 */
export const NOESIS_DARK_INITIAL_COLORS: { [id: string]: string } = {
	'activityBar.activeBorder': '#7399C6',
	'activityBar.background': '#0C0D10',
	'activityBar.border': '#303238',
	'activityBar.foreground': '#E5E8ED',
	'activityBar.inactiveForeground': '#ABB0BB',
	'activityBarBadge.background': '#7399C6',
	'activityBarBadge.foreground': '#0C0D10',
	'badge.background': '#7399C6',
	'badge.foreground': '#0C0D10',
	'button.background': '#7399C6',
	'button.foreground': '#0C0D10',
	'button.hoverBackground': '#A6C6EB',
	'button.secondaryBackground': '#25272C',
	'button.secondaryForeground': '#E5E8ED',
	'button.secondaryHoverBackground': '#293B50',
	'chat.editedFileForeground': '#DCBD88',
	'chat.slashCommandBackground': '#293B50',
	'chat.slashCommandForeground': '#A6C6EB',
	'descriptionForeground': '#ABB0BB',
	'dropdown.background': '#191B20',
	'dropdown.border': '#303238',
	'dropdown.foreground': '#E5E8ED',
	'dropdown.listBackground': '#191B20',
	'editor.background': '#111215',
	'editor.findMatchBackground': '#DCBD8830',
	'editor.foreground': '#E5E8ED',
	'editor.inactiveSelectionBackground': '#9197A230',
	'editor.selectionHighlightBackground': '#7399C62B',
	'editorGroup.border': '#303238',
	'editorGroupHeader.tabsBackground': '#151619',
	'editorGroupHeader.tabsBorder': '#303238',
	'editorGutter.addedBackground': '#9FC5AD',
	'editorGutter.deletedBackground': '#E39B99',
	'editorGutter.modifiedBackground': '#A5B9CF',
	'editorLineNumber.activeForeground': '#E5E8ED',
	'editorLineNumber.foreground': '#9197A2',
	'editorWidget.background': '#191B20',
	'errorForeground': '#E39B99',
	'focusBorder': '#A6C6EB',
	'foreground': '#E5E8ED',
	'input.background': '#191B20',
	'input.border': '#303238',
	'input.foreground': '#E5E8ED',
	'input.placeholderForeground': '#ABB0BB',
	'list.activeSelectionIconForeground': '#E5E8ED',
	'list.dropBackground': '#25272C',
	'menu.background': '#191B20',
	'menu.border': '#303238',
	'menu.foreground': '#E5E8ED',
	'menu.selectionBackground': '#293B50',
	'notificationCenterHeader.background': '#191B20',
	'notificationCenterHeader.foreground': '#E5E8ED',
	'notifications.background': '#191B20',
	'notifications.border': '#303238',
	'notifications.foreground': '#E5E8ED',
	'panel.background': '#111215',
	'panel.border': '#303238',
	'panelTitle.activeBorder': '#7399C6',
	'panelTitle.activeForeground': '#E5E8ED',
	'panelTitle.inactiveForeground': '#ABB0BB',
	'peekViewEditor.background': '#111215',
	'peekViewEditor.matchHighlightBackground': '#7399C62B',
	'peekViewResult.background': '#111215',
	'peekViewResult.matchHighlightBackground': '#7399C62B',
	'progressBar.background': '#7399C6',
	'quickInput.background': '#191B20',
	'quickInput.foreground': '#E5E8ED',
	'sideBar.background': '#151619',
	'sideBar.border': '#303238',
	'sideBar.foreground': '#ABB0BB',
	'sideBarSectionHeader.background': '#151619',
	'sideBarSectionHeader.border': '#303238',
	'sideBarSectionHeader.foreground': '#E5E8ED',
	'sideBarTitle.foreground': '#E5E8ED',
	'statusBar.background': '#0C0D10',
	'statusBar.border': '#303238',
	'statusBar.debuggingBackground': '#DCBD88',
	'statusBar.debuggingForeground': '#0C0D10',
	'statusBar.foreground': '#ABB0BB',
	'statusBar.noFolderBackground': '#0C0D10',
	'statusBarItem.remoteBackground': '#7399C6',
	'statusBarItem.remoteForeground': '#0C0D10',
	'tab.activeBackground': '#111215',
	'tab.activeBorderTop': '#7399C6',
	'tab.activeForeground': '#E5E8ED',
	'tab.border': '#303238',
	'tab.inactiveBackground': '#151619',
	'tab.inactiveForeground': '#ABB0BB',
	'terminal.foreground': '#E5E8ED',
	'terminal.inactiveSelectionBackground': '#9197A230',
	'textCodeBlock.background': '#111215',
	'textLink.activeForeground': '#A6C6EB',
	'textLink.foreground': '#A6C6EB',
	'titleBar.activeBackground': '#0C0D10',
	'titleBar.activeForeground': '#E5E8ED',
	'titleBar.border': '#303238',
	'titleBar.inactiveBackground': '#0C0D10',
	'titleBar.inactiveForeground': '#ABB0BB',
};

/**
 * Noesis: initial (pre-load) colors for a configured color theme settings id, or `undefined`
 * if the id is not one of the built-in defaults.
 */
export function getDefaultThemeInitialColors(settingsId: string | undefined): { [id: string]: string } | undefined {
	switch (settingsId) {
		case ThemeSettingDefaults.COLOR_THEME_DARK: return NOESIS_DARK_INITIAL_COLORS;
		case ThemeSettingDefaults.COLOR_THEME_DARK_FALLBACK: return COLOR_THEME_DARK_INITIAL_COLORS;
		case ThemeSettingDefaults.COLOR_THEME_LIGHT: return COLOR_THEME_LIGHT_INITIAL_COLORS;
	}
	return undefined;
}

/**
 * Noesis: whether the settings id is the dark default or its upstream fallback.
 */
export function isDefaultDarkColorThemeSettingsId(settingsId: string | undefined): boolean {
	return settingsId === ThemeSettingDefaults.COLOR_THEME_DARK || settingsId === ThemeSettingDefaults.COLOR_THEME_DARK_FALLBACK;
}

/**
 * Noesis: finds the default color theme to use when the configured theme is unavailable.
 * For dark (and high contrast dark, as upstream) this is 'Noesis Dark', falling back to the
 * upstream dark default 'Dark 2026' when 'Noesis Dark' is not installed or disabled.
 * The lookup never writes settings.
 */
export function findDefaultColorTheme<T>(findThemeBySettingsId: (settingsId: string) => T | undefined, type: ColorScheme): T | undefined {
	if (type === ColorScheme.LIGHT) {
		return findThemeBySettingsId(ThemeSettingDefaults.COLOR_THEME_LIGHT);
	}
	return findThemeBySettingsId(ThemeSettingDefaults.COLOR_THEME_DARK) ?? findThemeBySettingsId(ThemeSettingDefaults.COLOR_THEME_DARK_FALLBACK);
}
