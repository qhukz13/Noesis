// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../../', import.meta.url);
const extension = new URL('extensions/theme-noesis/', root);
const readJson = url => JSON.parse(readFileSync(url, 'utf8'));
const palette = readJson(new URL('resources/noesis/brand/palette/tokens.json', root));
const manifest = readJson(new URL('package.json', extension));
const themePath = './themes/noesis-dark-color-theme.json';
const theme = readJson(new URL(themePath, extension));
const { colors } = theme;
const comment = theme.tokenColors.find(({ scope }) => scope.includes('comment')).settings.foreground;

test('the built-in extension contributes Noesis Dark', () => {
	assert.equal(manifest.name, 'theme-noesis');
	assert.deepEqual(manifest.contributes.themes, [{
		id: 'Noesis Dark',
		label: '%themeLabel%',
		uiTheme: 'vs-dark',
		path: themePath,
	}]);
	assert.equal(readJson(new URL('package.nls.json', extension)).themeLabel, 'Noesis Dark');
	assert.equal(theme.name, 'Noesis Dark');
	assert.equal(theme.type, 'dark');
	assert.equal(theme.semanticHighlighting, true);
});

test('all workbench and syntax colors use approved palette values', () => {
	const baseColors = new Set(Object.values(palette).map(value => value.toUpperCase()));
	const entries = [
		...Object.entries(colors),
		...theme.tokenColors.flatMap(({ scope, settings }) =>
			Object.entries(settings).filter(([key]) => key !== 'fontStyle')
				.map(([key, value]) => [`${scope} ${key}`, value])),
		...Object.entries(theme.semanticTokenColors).flatMap(([selector, style]) =>
			typeof style === 'string' ? [[selector, style]] : [[selector, style.foreground]]),
	];
	for (const [id, value] of entries) {
		assert.ok(/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value), `${id} must have a hex color`);
		assert.ok(baseColors.has(value.slice(0, 7).toUpperCase()), `${id} uses ${value}`);
	}
});

test('primary controls, selected rows, and status colors preserve their roles', () => {
	assert.equal(colors['button.background'], palette.accent);
	assert.equal(colors['button.foreground'], palette.applicationBackground);
	for (const id of [
		'list.activeSelectionForeground', 'list.inactiveSelectionForeground',
		'quickInputList.focusForeground', 'menu.selectionForeground',
	]) {
		assert.equal(colors[id], palette.primaryText, id);
	}
	const gitStates = ['added', 'modified', 'deleted', 'untracked', 'conflicting', 'ignored'];
	const gitColors = gitStates.map(state => colors[`gitDecoration.${state}ResourceForeground`]);
	assert.ok(gitColors.every(Boolean));
	assert.equal(new Set(gitColors).size, gitStates.length);
});

test('terminal ANSI colors are opaque and share a value within each chromatic pair', () => {
	const chromaticSlots = ['Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan'];
	const ansiEntries = Object.entries(colors).filter(([id]) => id.startsWith('terminal.ansi'));
	assert.equal(ansiEntries.length, 16);
	for (const [id, value] of ansiEntries) {
		assert.match(value, /^#[0-9a-f]{6}$/i, `${id} must be opaque`);
	}
	const distinctSlots = [...chromaticSlots, 'White', 'BrightWhite'];
	const distinctColors = distinctSlots.map(slot => colors[`terminal.ansi${slot}`].toUpperCase());
	assert.equal(new Set(distinctColors).size, distinctSlots.length);
	for (const slot of chromaticSlots) {
		assert.equal(colors[`terminal.ansiBright${slot}`], colors[`terminal.ansi${slot}`], slot);
	}
	assert.equal(colors['terminal.ansiBlack'], palette.border);
	assert.equal(colors['terminal.ansiBrightBlack'], palette.mutedText);
});

const pairs = [
	['Editor text', 'editor.foreground', 'editor.background'],
	['Editor line numbers', 'editorLineNumber.foreground', 'editor.background'],
	['Explorer text', 'sideBar.foreground', 'sideBar.background'],
	['Inactive tab', 'tab.inactiveForeground', 'tab.inactiveBackground'],
	['Breadcrumb', 'breadcrumb.foreground', 'breadcrumb.background'],
	['Title bar', 'titleBar.activeForeground', 'titleBar.activeBackground'],
	['Panel title', 'panelTitle.inactiveForeground', 'panel.background'],
	['Status bar', 'statusBar.foreground', 'statusBar.background'],
	['Status bar while debugging', 'statusBar.debuggingForeground', 'statusBar.debuggingBackground'],
	['Status bar without a folder', 'statusBar.noFolderForeground', 'statusBar.noFolderBackground'],
	['Primary button', 'button.foreground', 'button.background'],
	['Primary button hover', 'button.foreground', 'button.hoverBackground'],
	['Secondary button', 'button.secondaryForeground', 'button.secondaryBackground'],
	['Secondary button hover', 'button.secondaryForeground', 'button.secondaryHoverBackground'],
	['Explorer selection', 'list.activeSelectionForeground', 'list.activeSelectionBackground'],
	['Unfocused explorer selection', 'list.inactiveSelectionForeground', 'list.inactiveSelectionBackground'],
	['Quick input selection', 'quickInputList.focusForeground', 'quickInputList.focusBackground'],
	['Menu selection', 'menu.selectionForeground', 'menu.selectionBackground'],
	['Input placeholder', 'input.placeholderForeground', 'input.background'],
	['Notification', 'notifications.foreground', 'notifications.background'],
	['Terminal text', 'terminal.foreground', 'terminal.background'],
	['Terminal selection', 'terminal.selectionForeground', 'terminal.selectionBackground', 'terminal.background'],
	['Inline chat text', 'inlineChat.foreground', 'inlineChat.background'],
	['Chat slash command', 'chat.slashCommandForeground', 'chat.slashCommandBackground'],
	['Walkthrough comment', 'comment', 'editor.findRangeHighlightBackground', 'editor.background'],
	['Selected editor comment', 'comment', 'editor.selectionBackground', 'editor.background'],
];

function rgb(hex) {
	return [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
}

function luminance(channels) {
	const [red, green, blue] = channels.map(value =>
		value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground, background, underlay) {
	let backgroundRgb = rgb(background);
	if (background.length === 9) {
		assert.ok(underlay, 'a translucent background needs an underlay');
		const alpha = Number.parseInt(background.slice(7), 16) / 255;
		backgroundRgb = rgb(underlay).map((channel, index) =>
			alpha * backgroundRgb[index] + (1 - alpha) * channel);
	}
	const lightness = [luminance(rgb(foreground)), luminance(backgroundRgb)];
	return (Math.max(...lightness) + 0.05) / (Math.min(...lightness) + 0.05);
}

test('documented normal text contrast meets 4.5:1', () => {
	const doc = readFileSync(new URL('docs/noesis/design/branding/NOESIS_DARK.md', root), 'utf8');
	for (const [label, foreground, background, underlay] of pairs) {
		const textColor = foreground === 'comment' ? comment : colors[foreground];
		assert.match(textColor, /^#[0-9a-f]{6}$/i);
		const ratio = contrast(textColor, colors[background], colors[underlay]);
		assert.ok(ratio >= 4.5, `${label}: ${ratio.toFixed(2)}:1`);
		assert.ok(doc.includes(`| ${label} | ${ratio.toFixed(2)}:1 |`), `Expected documented ratio for ${label}: ${ratio.toFixed(2)}:1`);
	}
});
