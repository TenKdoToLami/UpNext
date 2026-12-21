/**
 * @fileoverview Tag CRUD management inside the Settings modal.
 * @module settings/tag_settings
 */

import { state } from '../state.js';
import { escapeAttr, hslToHex } from '../dom_utils.js';
import { renderGrid } from '../render_utils.js';
import { showToast } from '../toast.js';
import { saveTag, renameTag, deleteTag } from '../api_service.js';
import { showConfirmationModal } from '../main_helpers.js';

function confirmAction(title, message, confirmText = 'Confirm', type = 'danger') {
	return new Promise((resolve) => {
		showConfirmationModal(
			title,
			message,
			() => resolve(true),
			type === 'danger' ? 'warning' : 'info',
			() => resolve(false),
			confirmText
		);
	});
}

/**
 * Renders the Tags settings panel into ``#settings-tags-container``.
 */
export function renderTagSettingsPanel() {
	const tagsContainer = document.getElementById('settings-tags-container');
	if (!tagsContainer) return;

	const sortedTags = Object.values(state.allTags || {}).sort((a, b) => a.name.localeCompare(b.name));

	const createHtml = `
		<div class="flex items-center gap-3 p-4 bg-indigo-50 dark:bg-indigo-500/5 rounded-xl border border-indigo-100 dark:border-indigo-500/20">
			<div class="p-2 rounded-lg bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400">
				<i data-lucide="plus" class="w-5 h-5"></i>
			</div>
			<input type="text" id="newTagName" placeholder="Create new tag..."
				class="flex-1 bg-transparent border-0 border-b border-indigo-200 dark:border-indigo-500/30 text-sm focus:ring-0 focus:border-indigo-500 p-0 pb-1 text-zinc-800 dark:text-zinc-200 placeholder:text-indigo-300 dark:placeholder:text-indigo-500/50"
				onkeydown="if(event.key === 'Enter') window.addNewTagHandler(this.value)">
			<button onclick="window.addNewTagHandler(document.getElementById('newTagName').value)"
				class="text-xs font-bold uppercase tracking-wide px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors shadow-sm shadow-indigo-500/20">Add</button>
		</div>`;

	const listHtml = sortedTags.map((tag) => {
		const safeColor = /^#[0-9a-fA-F]{6}$/.test(tag.color || '') ? tag.color : '#e4e4e7';
		const attrName = escapeAttr(tag.name);

		return `
			<div class="flex items-center gap-4 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors group">
				<div class="relative w-10 h-10 shrink-0">
					<input type="color"
						value="${safeColor}"
						class="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
						title="Change Color"
						data-tag-name="${attrName}"
						onchange="window.saveTagColor(this.dataset.tagName, this.value)">
					<div class="w-full h-full rounded-full border-2 border-white dark:border-zinc-700 shadow-sm transition-transform group-hover:scale-105" style="background-color: ${safeColor}"></div>
				</div>

				<div class="flex-1 min-w-0">
					<input type="text"
						value="${attrName}"
						data-tag-name="${attrName}"
						class="w-full bg-transparent font-bold text-zinc-800 dark:text-zinc-200 text-sm mb-1 border-0 border-b border-transparent focus:border-indigo-500 hover:border-zinc-300 dark:hover:border-zinc-700 transition-all p-0 pb-0.5 focus:ring-0 truncate"
						title="Rename Tag"
						onchange="window.renameTagHandler(this.dataset.tagName, this.value)">

					<input type="text"
						value="${escapeAttr(tag.description || '')}"
						data-tag-name="${attrName}"
						placeholder="Add description..."
						class="w-full bg-transparent border-0 border-b border-transparent group-hover:border-zinc-200 dark:group-hover:border-zinc-700 hover:border-zinc-300 transition-all text-xs text-zinc-500 dark:text-zinc-400 focus:ring-0 focus:border-indigo-500 p-0 pb-0.5 placeholder:text-zinc-300 dark:placeholder:text-zinc-700"
						onchange="window.saveTagDesc(this.dataset.tagName, this.value)">
				</div>

				<button type="button" data-tag-name="${attrName}" onclick="window.deleteTagHandler(this.dataset.tagName)"
					class="p-2 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 transition-colors opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100" title="Delete Tag" aria-label="Delete Tag ${attrName}">
					<i data-lucide="trash-2" class="w-4 h-4"></i>
				</button>
			</div>
		`;
	}).join('');

	tagsContainer.innerHTML = createHtml + (listHtml || '<div class="text-zinc-400 dark:text-zinc-600 italic text-sm text-center py-8 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl mt-4">No tags found. Create one above.</div>');
}

export async function saveTagColor(name, color) {
	const t = state.allTags?.[name];
	if (!t) return;
	try {
		await saveTag(name, color, t.description || '');
		window.renderSettings?.();
		renderGrid();
		window.renderGenericTags?.();
	} catch (err) {
		showToast(`Failed to update tag color: ${err.message}`, 'error');
	}
}

export async function saveTagDesc(name, desc) {
	const t = state.allTags?.[name];
	if (!t) return;
	try {
		await saveTag(name, t.color, desc);
	} catch (err) {
		showToast(`Failed to save tag description: ${err.message}`, 'error');
	}
}

export async function addNewTagHandler(name) {
	if (!name || !name.trim()) return;
	const cleanName = name.trim();
	if (state.allTags && state.allTags[cleanName]) {
		showToast('Tag already exists', 'error');
		return;
	}
	const color = hslToHex(Math.floor(Math.random() * 360), 70, 85);
	try {
		await saveTag(cleanName, color, '');
		showToast('Tag created', 'success');
		window.renderSettings?.();
	} catch (err) {
		showToast(`Failed to create tag: ${err.message}`, 'error');
	}
}

export async function renameTagHandler(oldName, newName) {
	if (!newName || !newName.trim()) {
		window.renderSettings?.();
		return;
	}
	const cleanName = newName.trim();
	if (oldName === cleanName) return;

	if (state.allTags && state.allTags[cleanName]) {
		const confirmed = await confirmAction(
			'Merge Tags?',
			`Tag "${cleanName}" already exists. Do you want to merge "${oldName}" into it? This will update all items using the old tag.`,
			'Merge',
			'info'
		);
		if (!confirmed) {
			window.renderSettings?.();
			return;
		}
	}

	try {
		await renameTag(oldName, cleanName);
		showToast('Tag renamed', 'success');
		window.renderSettings?.();
		renderGrid();
	} catch (err) {
		showToast(`Rename failed: ${err.message}`, 'error');
		window.renderSettings?.();
	}
}

export async function deleteTagHandler(name) {
	const confirmed = await confirmAction(
		'Delete Tag',
		`Are you sure you want to delete tag "${name}"? It will be removed from all items.`,
		'Delete',
		'danger'
	);
	if (!confirmed) return;

	try {
		await deleteTag(name);
		showToast('Tag deleted', 'success');
		window.renderSettings?.();
		renderGrid();
	} catch (err) {
		showToast(`Delete failed: ${err.message}`, 'error');
	}
}
