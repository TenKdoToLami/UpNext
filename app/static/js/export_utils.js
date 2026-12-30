/**
 * @fileoverview Export utilities for the UpNext application.
 * Handles export modal operations, format selection, field filtering, and downloads.
 * @module export_utils
 */

import { state } from './state.js';
import {
	ALL_EXPORT_FIELDS,
	EXPORT_CONFIG,
	MEDIA_TYPES,
	STATUS_TYPES,
	RATING_LABELS,
	ICON_MAP,
	STATUS_ICON_MAP
} from './constants.js';
import { escapeHtml, escapeAttr, safeCreateIcons } from './dom_utils.js';
import { showToast } from './toast.js';

let exportState = {
	category: null,
	filterTypes: [],
	filterStatuses: [],
	filterRatings: [],
	fieldStates: {},
	fieldOrder: []
};

function isFieldSelectedForExport(fieldId, config) {
	if (config.excluded?.includes(fieldId)) return false;
	if (config.mandatory?.includes(fieldId)) return true;
	if (exportState.fieldStates[fieldId] !== undefined) {
		return exportState.fieldStates[fieldId];
	}
	return config.defaultOn?.includes(fieldId) ?? true;
}

export function openExportModal() {
	try {
		window.closeModal?.();
		window.closeInfoModal?.();
		window.closeStatsModal?.();
	} catch (_) { /* ignore */ }

	const modal = document.getElementById('exportModal');
	if (!modal) {
		showToast('Export modal not found. Please refresh the page.', 'error');
		return;
	}

	const content = document.getElementById('exportContent');
	resetExportModal();
	modal.classList.remove('hidden');

	setTimeout(() => {
		modal.classList.remove('opacity-0');
		content?.classList.remove('scale-95');
	}, 10);

	safeCreateIcons(modal);
}

let schemaFetchController = null;
let clipboardFetchController = null;

export function closeExportModal() {
	if (schemaFetchController) {
		schemaFetchController.abort();
		schemaFetchController = null;
	}
	if (clipboardFetchController) {
		clipboardFetchController.abort();
		clipboardFetchController = null;
	}
	const blocksContainer = document.getElementById('clipboardBlocksList');
	if (blocksContainer && window.Sortable) {
		const existing = window.Sortable.get(blocksContainer);
		if (existing) existing.destroy();
	}

	const modal = document.getElementById('exportModal');
	if (!modal) return;

	const content = document.getElementById('exportContent');
	modal.classList.add('opacity-0');
	content?.classList.add('scale-95');
	setTimeout(() => modal.classList.add('hidden'), 200);
}

function resetExportModal() {
	exportState = {
		category: null,
		filterTypes: [],
		filterStatuses: [],
		filterRatings: [],
		fieldStates: {},
		fieldOrder: []
	};

	document.getElementById('exportStep1')?.classList.remove('hidden');
	document.getElementById('exportStep2')?.classList.add('hidden');
	document.getElementById('exportFooter')?.classList.add('hidden');

	document.querySelectorAll('.export-category-tile').forEach((tile) => {
		tile.classList.remove(
			'border-indigo-500', 'border-emerald-500', 'border-amber-500',
			'bg-indigo-500/10', 'bg-emerald-500/10', 'bg-amber-500/10'
		);
	});
}

export function selectExportCategory(category) {
	exportState.category = category;

	const elements = {
		step1: document.getElementById('exportStep1'),
		step2: document.getElementById('exportStep2'),
		footer: document.getElementById('exportFooter'),
		visual: document.getElementById('visualExportOptions'),
		raw: document.getElementById('rawExportOptions'),
		full: document.getElementById('fullExportOptions'),
		clipboard: document.getElementById('clipboardExportOptions'),
		filters: document.getElementById('exportFilters')
	};

	elements.step1?.classList.add('hidden');
	elements.step2?.classList.remove('hidden');
	elements.footer?.classList.remove('hidden');

	['visual', 'raw', 'full', 'clipboard'].forEach((key) => elements[key]?.classList.add('hidden'));
	elements[category]?.classList.remove('hidden');

	elements.filters?.classList.toggle('hidden', category === 'full');
	if (category === 'clipboard') elements.footer?.classList.add('hidden');

	if (category !== 'full') {
		renderExportFilters();
		updateExportOptions();
		if (category === 'clipboard') generateClipboardText();
	}

	safeCreateIcons(document.getElementById('exportModal'));
}

export function backToExportCategories() {
	resetExportModal();
	safeCreateIcons(document.getElementById('exportModal'));
}

function getCurrentFormat() {
	if (exportState.category === 'clipboard') return 'clipboard';

	const selector = exportState.category === 'visual'
		? 'input[name="visualFormat"]:checked'
		: 'input[name="rawFormat"]:checked';
	const input = document.querySelector(selector);
	return input?.value || (exportState.category === 'visual' ? 'html_accordion' : (exportState.category === 'raw' ? 'json_raw' : null));
}

export function updateExportOptions() {
	const format = getCurrentFormat();
	const config = EXPORT_CONFIG[format];
	if (!config) return;

	renderFieldCheckboxes(format, config);
	if (format === 'clipboard') renderClipboardBlocks();
	safeCreateIcons(document.getElementById('exportModal'));
}

function renderFieldCheckboxes(format, config) {
	let containerId = '';
	if (exportState.category === 'visual') containerId = 'visualFieldsContainer';
	if (exportState.category === 'raw') containerId = 'rawFieldsContainer';
	if (exportState.category === 'clipboard') containerId = 'clipboardFieldsContainer';

	const container = document.getElementById(containerId);
	if (!container) return;

	container.className = format === 'db' ? '' : 'grid grid-cols-3 gap-2';

	if (format === 'db') {
		if (schemaFetchController) {
			schemaFetchController.abort();
		}
		const controller = new AbortController();
		schemaFetchController = controller;

		container.innerHTML = `
			<div class="flex flex-col h-full bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-700/50 overflow-hidden">
				<div class="px-4 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 flex items-center justify-between shrink-0">
					<span class="text-[10px] font-mono text-zinc-500 uppercase tracking-wider font-bold">Database & Schema</span>
					<span id="schemaTableCount" class="text-[10px] text-zinc-500 font-mono"></span>
				</div>
				<div id="dbSchemaOutput" class="flex-1 overflow-y-auto custom-scrollbar p-4 grid grid-cols-1 md:grid-cols-2 gap-4 content-start bg-zinc-50/50 dark:bg-zinc-950/30">
					<div class="bg-white dark:bg-zinc-800/20 border-2 border-dashed border-zinc-200 dark:border-zinc-800 rounded-lg p-5 flex flex-col justify-center items-center text-center">
						<div class="w-10 h-10 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center mb-3">
							<i data-lucide="database" class="w-5 h-5 text-zinc-600 dark:text-zinc-300"></i>
						</div>
						<h3 class="text-sm font-bold text-zinc-800 dark:text-zinc-200 mb-1">Full Database Backup</h3>
						<p class="text-xs text-zinc-500 leading-relaxed mb-3">Includes complete structure and data for the active database (including hidden items).</p>
						<p class="text-[10px] text-amber-600 dark:text-amber-500/80 bg-amber-500/10 px-2 py-1.5 rounded border border-amber-500/20">SQLite snapshots export the full database file.</p>
					</div>
					<div class="col-span-full md:col-span-1 text-center py-12 flex flex-col items-center justify-center h-full">
						<i data-lucide="loader-2" class="w-6 h-6 text-indigo-500 animate-spin mb-2"></i>
						<span class="text-xs text-zinc-500">Loading tables...</span>
					</div>
				</div>
			</div>
		`;
		safeCreateIcons(container);

		fetch('/api/database/schema', { signal: controller.signal })
			.then((res) => {
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				return res.json();
			})
			.then((data) => {
				if (schemaFetchController !== controller) return;
				const el = document.getElementById('dbSchemaOutput');
				const countEl = document.getElementById('schemaTableCount');
				if (!el) return;

				if (el.children.length > 1) el.removeChild(el.lastElementChild);

				if (data.status === 'success' && Array.isArray(data.schema)) {
					if (countEl) countEl.textContent = `${data.schema.length} TABLES`;

					data.schema.forEach((sql) => {
						const tableNameMatch = sql.match(/CREATE\s+TABLE\s+["`]?(\w+)["`]?/i);
						const tableName = tableNameMatch ? tableNameMatch[1] : 'Unknown Table';
						const cleanSql = sql.trim();

						const card = document.createElement('div');
						card.className = 'w-full flex flex-col h-64 bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg overflow-hidden transition-all hover:border-zinc-300 dark:hover:border-zinc-700';
						card.innerHTML = `
							<div class="px-3 py-2 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-2 shrink-0">
								<i data-lucide="table-2" class="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400"></i>
								<span class="text-xs font-bold text-zinc-700 dark:text-zinc-300 font-mono truncate" title="${escapeAttr(tableName)}">${escapeHtml(tableName)}</span>
							</div>
							<pre class="flex-1 p-3 text-[10px] font-mono text-emerald-700 dark:text-emerald-400/90 overflow-x-auto custom-scrollbar leading-relaxed whitespace-pre">${escapeHtml(cleanSql)}</pre>
						`;
						el.appendChild(card);
					});
					safeCreateIcons(el);
				} else {
					const errDiv = document.createElement('div');
					errDiv.className = 'col-span-full text-center py-8 text-red-500 dark:text-red-400 text-sm';
					errDiv.textContent = `Failed to load schema: ${data.message || 'Unknown error'}`;
					el.appendChild(errDiv);
				}
			})
			.catch((err) => {
				if (err.name === 'AbortError') return;
				const el = document.getElementById('dbSchemaOutput');
				if (!el) return;
				if (el.children.length > 1) el.removeChild(el.lastElementChild);
				const errDiv = document.createElement('div');
				errDiv.className = 'col-span-full text-center py-8 text-red-500 dark:text-red-400 text-sm';
				errDiv.textContent = `Error loading schema: ${err.message}`;
				el.appendChild(errDiv);
			});

		return;
	}

	const fieldsHtml = ALL_EXPORT_FIELDS
		.filter((field) => field.id !== 'isHidden')
		.filter((field) => !config.excluded?.includes(field.id))
		.map((field) => createFieldCheckbox(field, config))
		.join('');

	const hiddenOptionsHtml = state.isHidden ? createHiddenOptionsSection() : '';
	container.innerHTML = fieldsHtml + hiddenOptionsHtml;
}

function createFieldCheckbox(field, config) {
	const isMandatory = config.mandatory?.includes(field.id);
	const isChecked = isFieldSelectedForExport(field.id, config);
	const colorClass = field.color || 'text-zinc-700 dark:text-zinc-300';
	const cursorClass = isMandatory ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800';
	const onclick = isMandatory ? '' : `toggleVisualField('${field.id}')`;

	return `
		<button type="button" role="checkbox" aria-checked="${isChecked ? 'true' : 'false'}" ${isMandatory ? 'disabled' : ''}
			class="w-full text-left flex items-center justify-between bg-zinc-50 dark:bg-zinc-800/40 p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700/50 transition-colors ${cursorClass}"
			onclick="${onclick}">
			<span class="text-xs font-medium ${colorClass}">
				${field.label}${isMandatory ? ' <span class="text-zinc-400 dark:text-zinc-500 text-[9px]">(Required)</span>' : ''}
			</span>
			<div class="w-4 h-4 rounded border border-zinc-400 dark:border-zinc-600 flex items-center justify-center transition-colors ${isChecked ? 'bg-indigo-500 border-indigo-500' : 'bg-transparent'}">
				${isChecked ? '<i data-lucide="check" class="w-3 h-3 text-white"></i>' : ''}
			</div>
		</button>
	`;
}

function createHiddenOptionsSection() {
	const includeHidden = exportState.fieldStates.includeHidden ?? true;
	const showHiddenTag = exportState.fieldStates.isHidden ?? true;

	return `
		<div class="col-span-3 mt-3 pt-3 border-t border-red-500/20">
			<div class="flex items-center gap-2 mb-2">
				<i data-lucide="shield-alert" class="w-4 h-4 text-red-400"></i>
				<span class="text-xs font-bold text-red-400 uppercase tracking-wider">Hidden Items Options</span>
			</div>
			<div class="grid grid-cols-2 gap-2">
				${createHiddenOptionCheckbox('includeHidden', 'Include Hidden Items', includeHidden)}
				${createHiddenOptionCheckbox('isHidden', 'Show Hidden Tag', showHiddenTag)}
			</div>
		</div>
	`;
}

function createHiddenOptionCheckbox(id, label, isChecked) {
	return `
		<div class="flex items-center justify-between bg-red-500/10 p-2.5 rounded-lg border border-red-500/30 transition-colors cursor-pointer hover:bg-red-500/20"
			onclick="toggleVisualField('${id}')">
			<span class="text-xs font-medium text-red-300">${label}</span>
			<div class="w-4 h-4 rounded border border-red-500/50 flex items-center justify-center transition-colors ${isChecked ? 'bg-red-500 border-red-500' : 'bg-transparent'}">
				${isChecked ? '<i data-lucide="check" class="w-3 h-3 text-white"></i>' : ''}
			</div>
		</div>
	`;
}

export function toggleVisualField(id) {
	const format = getCurrentFormat();
	const config = EXPORT_CONFIG[format];
	if (!config || config.mandatory?.includes(id)) return;

	const field = ALL_EXPORT_FIELDS.find((f) => f.id === id);
	if (!field && id !== 'includeHidden') return;

	const currentState = isFieldSelectedForExport(id, config);
	exportState.fieldStates[id] = !currentState;
	updateExportOptions();

	if (exportState.category === 'clipboard') {
		syncClipboardOrder(id);
		generateClipboardText();
	}
}

function syncClipboardOrder(id) {
	const field = ALL_EXPORT_FIELDS.find((f) => f.id === id);
	if (!field) return;

	const config = EXPORT_CONFIG.clipboard;
	const isSelected = isFieldSelectedForExport(id, config);

	if (isSelected) {
		if (!exportState.fieldOrder.includes(id)) exportState.fieldOrder.push(id);
	} else {
		exportState.fieldOrder = exportState.fieldOrder.filter((fid) => fid !== id);
	}
	renderClipboardBlocks();
}

function renderClipboardBlocks() {
	const container = document.getElementById('clipboardBlocksList');
	if (!container) return;

	const config = EXPORT_CONFIG.clipboard;
	if (exportState.fieldOrder.length === 0) {
		const selectedFieldIds = [...(config.mandatory || [])];
		ALL_EXPORT_FIELDS.forEach((f) => {
			if (!f.id || config.excluded?.includes(f.id) || selectedFieldIds.includes(f.id)) return;
			if (isFieldSelectedForExport(f.id, config)) selectedFieldIds.push(f.id);
		});
		exportState.fieldOrder = selectedFieldIds;
	}

	container.innerHTML = exportState.fieldOrder
		.map((id) => {
			const field = ALL_EXPORT_FIELDS.find((f) => f.id === id);
			if (!field) return '';
			return `
				<div class="clipboard-block flex items-center gap-2 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 rounded-lg cursor-move transition-all hover:bg-zinc-200 dark:hover:bg-zinc-700 select-none shadow-sm" data-id="${escapeAttr(id)}">
					<i data-lucide="grip-vertical" class="w-3 h-3 text-zinc-400"></i>
					<span class="text-xs font-bold text-zinc-700 dark:text-zinc-200">${escapeHtml(field.label)}</span>
				</div>
			`;
		}).join('');

	if (window.Sortable) {
		const existing = window.Sortable.get(container);
		if (existing) existing.destroy();

		new window.Sortable(container, {
			animation: 150,
			ghostClass: 'opacity-50',
			onEnd: () => {
				const blocks = container.querySelectorAll('.clipboard-block');
				exportState.fieldOrder = Array.from(blocks).map((b) => b.getAttribute('data-id'));
				generateClipboardText();
			}
		});
	}

	safeCreateIcons(container);
}

const FILTER_COLORS = {
	type: {
		Anime: { text: 'text-violet-600 dark:text-violet-400', border: 'border-violet-500/50', bg: 'bg-violet-500/10', activeBorder: 'border-violet-400', activeBg: 'bg-violet-500/25' },
		Manga: { text: 'text-pink-600 dark:text-pink-400', border: 'border-pink-500/50', bg: 'bg-pink-500/10', activeBorder: 'border-pink-400', activeBg: 'bg-pink-500/25' },
		Book: { text: 'text-blue-600 dark:text-blue-400', border: 'border-blue-500/50', bg: 'bg-blue-500/10', activeBorder: 'border-blue-400', activeBg: 'bg-blue-500/25' },
		Movie: { text: 'text-red-600 dark:text-red-400', border: 'border-red-500/50', bg: 'bg-red-500/10', activeBorder: 'border-red-400', activeBg: 'bg-red-500/25' },
		Series: { text: 'text-amber-600 dark:text-amber-400', border: 'border-amber-500/50', bg: 'bg-amber-500/10', activeBorder: 'border-amber-400', activeBg: 'bg-amber-500/25' },
		Game: { text: 'text-emerald-600 dark:text-emerald-400', border: 'border-emerald-500/50', bg: 'bg-emerald-500/10', activeBorder: 'border-emerald-400', activeBg: 'bg-emerald-500/25' },
		'Visual Novel': { text: 'text-cyan-600 dark:text-cyan-400', border: 'border-cyan-500/50', bg: 'bg-cyan-500/10', activeBorder: 'border-cyan-400', activeBg: 'bg-cyan-500/25' },
		'Board Game': { text: 'text-orange-600 dark:text-orange-400', border: 'border-orange-500/50', bg: 'bg-orange-500/10', activeBorder: 'border-orange-400', activeBg: 'bg-orange-500/25' },
		Podcast: { text: 'text-indigo-600 dark:text-indigo-400', border: 'border-indigo-500/50', bg: 'bg-indigo-500/10', activeBorder: 'border-indigo-400', activeBg: 'bg-indigo-500/25' },
		Audiobook: { text: 'text-teal-600 dark:text-teal-400', border: 'border-teal-500/50', bg: 'bg-teal-500/10', activeBorder: 'border-teal-400', activeBg: 'bg-teal-500/25' }
	},
	status: {
		Planning: { text: 'text-zinc-600 dark:text-zinc-400', border: 'border-zinc-500/50', bg: 'bg-zinc-500/10', activeBorder: 'border-zinc-400', activeBg: 'bg-zinc-500/25' },
		'Reading/Watching': { text: 'text-sky-600 dark:text-sky-400', border: 'border-sky-500/50', bg: 'bg-sky-500/10', activeBorder: 'border-sky-400', activeBg: 'bg-sky-500/25' },
		Dropped: { text: 'text-red-600 dark:text-red-400', border: 'border-red-500/50', bg: 'bg-red-500/10', activeBorder: 'border-red-400', activeBg: 'bg-red-500/25' },
		'On Hold': { text: 'text-orange-600 dark:text-orange-400', border: 'border-orange-500/50', bg: 'bg-orange-500/10', activeBorder: 'border-orange-400', activeBg: 'bg-orange-500/25' },
		Anticipating: { text: 'text-fuchsia-600 dark:text-fuchsia-400', border: 'border-fuchsia-500/50', bg: 'bg-fuchsia-500/10', activeBorder: 'border-fuchsia-400', activeBg: 'bg-fuchsia-500/25' },
		Completed: { text: 'text-emerald-600 dark:text-emerald-400', border: 'border-emerald-500/50', bg: 'bg-emerald-500/10', activeBorder: 'border-emerald-400', activeBg: 'bg-emerald-500/25' }
	},
	rating: {
		1: { text: 'text-red-600 dark:text-red-400', border: 'border-red-500/50', bg: 'bg-red-500/10', activeBorder: 'border-red-400', activeBg: 'bg-red-500/25' },
		2: { text: 'text-amber-600 dark:text-amber-400', border: 'border-amber-500/50', bg: 'bg-amber-500/10', activeBorder: 'border-amber-400', activeBg: 'bg-amber-500/25' },
		3: { text: 'text-blue-600 dark:text-blue-400', border: 'border-blue-500/50', bg: 'bg-blue-500/10', activeBorder: 'border-blue-400', activeBg: 'bg-blue-500/25' },
		4: { text: 'text-emerald-600 dark:text-emerald-400', border: 'border-emerald-500/50', bg: 'bg-emerald-500/10', activeBorder: 'border-emerald-400', activeBg: 'bg-emerald-500/25' }
	}
};

const DEFAULT_TILE_COLOR = {
	text: 'text-zinc-600 dark:text-zinc-400',
	border: 'border-zinc-500/50',
	bg: 'bg-zinc-500/10',
	activeBorder: 'border-zinc-400',
	activeBg: 'bg-zinc-500/25'
};

const RATING_RELEVANT_STATUSES = ['Dropped', 'On Hold', 'Anticipating', 'Completed'];

function renderExportFilters() {
	renderTypeFilters();
	renderStatusFilters();
	renderRatingFilters();
	safeCreateIcons(document.getElementById('exportFilters'));
}

function renderTypeFilters() {
	const container = document.getElementById('exportTypeFilters');
	if (!container) return;

	const allSelected = exportState.filterTypes.length === 0;
	let html = createFilterTile('All', 'grid-2x2', allSelected, 'toggleExportTypeFilter', "'All'");

	MEDIA_TYPES.forEach((type) => {
		const isActive = exportState.filterTypes.includes(type);
		const colors = FILTER_COLORS.type[type] || DEFAULT_TILE_COLOR;
		const icon = ICON_MAP[type] || 'circle';
		html += createColoredFilterTile(type, icon, isActive, colors, 'toggleExportTypeFilter', `'${type}'`);
	});

	container.innerHTML = html;
}

function renderStatusFilters() {
	const container = document.getElementById('exportStatusFilters');
	if (!container) return;

	const allSelected = exportState.filterStatuses.length === 0;
	let html = createFilterTile('Any', 'layers', allSelected, 'toggleExportStatusFilter', "'All'");

	STATUS_TYPES.forEach((status) => {
		const isActive = exportState.filterStatuses.includes(status);
		const colors = FILTER_COLORS.status[status];
		const icon = STATUS_ICON_MAP[status] || 'circle';
		html += createColoredFilterTile(status, icon, isActive, colors, 'toggleExportStatusFilter', `'${status}'`);
	});

	container.innerHTML = html;
}

function renderRatingFilters() {
	const container = document.getElementById('exportRatingFilters');
	const section = document.getElementById('exportRatingSection');
	if (!container || !section) return;

	const showRating = exportState.filterStatuses.length === 0
		|| exportState.filterStatuses.some((s) => RATING_RELEVANT_STATUSES.includes(s));

	if (!showRating) {
		section.classList.add('hidden');
		exportState.filterRatings = [];
		return;
	}

	section.classList.remove('hidden');
	const allSelected = exportState.filterRatings.length === 0;
	let html = createFilterTile('Any', 'star', allSelected, 'toggleExportRatingFilter', "'All'");

	[1, 2, 3, 4].forEach((rating) => {
		html += createRatingFilterTile(rating, '⭐'.repeat(rating), exportState.filterRatings.includes(rating), FILTER_COLORS.rating[rating]);
	});

	container.innerHTML = html;
}

function createFilterTile(label, icon, isActive, handler, value) {
	const activeClass = isActive
		? 'bg-white text-black border-white shadow-lg shadow-white/20 scale-105'
		: 'bg-zinc-900/50 text-zinc-400 border-zinc-700/50 hover:border-zinc-500';
	return `
		<button type="button" onclick="${handler}(${value})"
			class="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl text-xs font-bold transition-all border-2 ${activeClass}">
			<i data-lucide="${icon}" class="${isActive ? 'w-6 h-6' : 'w-5 h-5'}"></i>
			<span>${label}</span>
		</button>
	`;
}

function createColoredFilterTile(label, icon, isActive, colors, handler, value) {
	const border = isActive ? colors.activeBorder : colors.border;
	const bg = isActive ? colors.activeBg : colors.bg;
	const scale = isActive ? 'scale-105 shadow-md' : '';
	return `
		<button type="button" onclick="${handler}(${value})"
			class="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl text-xs font-bold transition-all border-2 ${border} ${bg} ${colors.text} ${scale}">
			<i data-lucide="${icon}" class="${isActive ? 'w-6 h-6' : 'w-5 h-5'}"></i>
			<span>${label}</span>
		</button>
	`;
}

function createRatingFilterTile(rating, stars, isActive, colors) {
	const border = isActive ? colors.activeBorder : colors.border;
	const bg = isActive ? colors.activeBg : colors.bg;
	const scale = isActive ? 'scale-105 shadow-md' : '';
	return `
		<button type="button" onclick="toggleExportRatingFilter(${rating})"
			class="flex flex-col items-center justify-center gap-1 p-3 rounded-xl text-xs font-bold transition-all border-2 ${border} ${bg} ${colors.text} ${scale}">
			<span class="text-sm">${stars}</span>
			<span>${RATING_LABELS[rating]}</span>
		</button>
	`;
}

export function toggleExportTypeFilter(type) {
	if (type === 'All') {
		exportState.filterTypes = [];
	} else {
		const idx = exportState.filterTypes.indexOf(type);
		if (idx === -1) exportState.filterTypes.push(type);
		else exportState.filterTypes.splice(idx, 1);
		if (exportState.filterTypes.length === MEDIA_TYPES.length) exportState.filterTypes = [];
	}
	renderExportFilters();
	if (exportState.category === 'clipboard') generateClipboardText();
}

export function toggleExportStatusFilter(status) {
	if (status === 'All') {
		exportState.filterStatuses = [];
	} else {
		const idx = exportState.filterStatuses.indexOf(status);
		if (idx === -1) exportState.filterStatuses.push(status);
		else exportState.filterStatuses.splice(idx, 1);
		if (exportState.filterStatuses.length === STATUS_TYPES.length) exportState.filterStatuses = [];
	}
	renderExportFilters();
	if (exportState.category === 'clipboard') generateClipboardText();
}

export function toggleExportRatingFilter(rating) {
	if (rating === 'All') {
		exportState.filterRatings = [];
	} else {
		const ratingNum = parseInt(rating, 10);
		const idx = exportState.filterRatings.indexOf(ratingNum);
		if (idx === -1) exportState.filterRatings.push(ratingNum);
		else exportState.filterRatings.splice(idx, 1);
		if (exportState.filterRatings.length === Object.keys(RATING_LABELS).length) exportState.filterRatings = [];
	}
	renderExportFilters();
	if (exportState.category === 'clipboard') generateClipboardText();
}

/**
 * Triggers the selected export download via pywebview bridge or browser Blob download.
 */
export async function triggerExport() {
	const submitBtn = document.querySelector('#exportFooter button');
	const originalContent = submitBtn ? submitBtn.innerHTML : '';

	try {
		if (submitBtn) {
			submitBtn.disabled = true;
			submitBtn.innerHTML = '<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Processing...';
			safeCreateIcons(submitBtn);
		}

		let relativeUrl = '';
		if (exportState.category === 'full') {
			relativeUrl = 'api/export/full';
		} else {
			const format = getCurrentFormat();
			if (format === 'db') {
				relativeUrl = 'api/export?format=db';
			} else {
				const config = EXPORT_CONFIG[format];
				if (!config) throw new Error(`Invalid configuration for format ${format}`);

				const selectedFields = ALL_EXPORT_FIELDS
					.filter((f) => isFieldSelectedForExport(f.id, config))
					.map((f) => f.backendField);

				const params = new URLSearchParams({
					format,
					fields: selectedFields.join(','),
					filterTypes: exportState.filterTypes.join(','),
					filterStatuses: exportState.filterStatuses.join(','),
					filterRatings: exportState.filterRatings.join(','),
					excludeHidden: (!state.isHidden || !(exportState.fieldStates.includeHidden ?? true)).toString(),
					includeCovers: isFieldSelectedForExport('coverUrl', config).toString()
				});
				relativeUrl = `api/export?${params.toString()}`;
			}
		}

		if (window.pywebview?.api?.download_file) {
			const format = exportState.category === 'full' ? 'zip' : getCurrentFormat();
			let filenameEstimate = 'upnext_export.zip';
			if (format === 'db') filenameEstimate = 'library.db';
			else if (format === 'csv') filenameEstimate = 'upnext_library.zip';
			else if (format?.startsWith('html')) filenameEstimate = `upnext_${format}.html`;

			const result = await window.pywebview.api.download_file(relativeUrl, filenameEstimate);
			if (result === 'CANCELLED') {
				return;
			}
			if (result !== 'OK') {
				throw new Error(String(result).replace(/^ERROR:\s*/, ''));
			}
			showToast('Export saved successfully!', 'success');
			closeExportModal();
			return;
		}

		const res = await fetch(`/${relativeUrl}`);
		if (!res.ok) {
			const contentType = res.headers.get('content-type') || '';
			if (contentType.includes('application/json')) {
				const errorData = await res.json();
				throw new Error(errorData.message || 'Export failed on server.');
			}
			throw new Error(`Server returned status ${res.status}`);
		}

		const blob = await res.blob();
		const downloadUrl = window.URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = downloadUrl;

		const contentDisposition = res.headers.get('Content-Disposition');
		const currentFormat = exportState.category === 'full' ? 'zip' : getCurrentFormat();
		let fileName = 'export.zip';
		if (currentFormat === 'db') fileName = 'library.db';
		else if (currentFormat?.startsWith('html')) fileName = `upnext_${currentFormat}.html`;

		if (contentDisposition && contentDisposition.includes('filename=')) {
			fileName = contentDisposition.split('filename=')[1].replace(/['"]/g, '').trim();
		}

		a.download = fileName;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 10000);

		showToast('Export downloaded!', 'success');
		closeExportModal();
	} catch (e) {
		console.error('Export Error:', e);
		showToast(`Export Failed: ${e.message}`, 'error');
	} finally {
		if (submitBtn) {
			submitBtn.disabled = false;
			submitBtn.innerHTML = originalContent;
			safeCreateIcons(submitBtn);
		}
	}
}

export async function generateClipboardText() {
	const textarea = document.getElementById('clipboardTextarea');
	if (!textarea) return;

	if (clipboardFetchController) {
		clipboardFetchController.abort();
	}
	const controller = new AbortController();
	clipboardFetchController = controller;

	textarea.value = '';
	textarea.placeholder = 'Generating preview...';

	try {
		const config = EXPORT_CONFIG.clipboard;
		if (!config) throw new Error('Invalid configuration for clipboard');

		const selectedFieldIds = ALL_EXPORT_FIELDS
			.filter((f) => f.id && isFieldSelectedForExport(f.id, config))
			.map((f) => f.id);
		const selectedFields = ALL_EXPORT_FIELDS
			.filter((f) => selectedFieldIds.includes(f.id))
			.map((f) => f.backendField);

		const params = new URLSearchParams({
			format: 'json_pure',
			fields: selectedFields.join(','),
			filterTypes: exportState.filterTypes.join(','),
			filterStatuses: exportState.filterStatuses.join(','),
			filterRatings: exportState.filterRatings.join(','),
			excludeHidden: (!state.isHidden || !(exportState.fieldStates.includeHidden ?? true)).toString(),
			includeCovers: 'false'
		});

		const response = await fetch(`/api/export?${params.toString()}`, { signal: controller.signal });
		if (!response.ok) throw new Error('Failed to fetch data');
		const data = await response.json();
		if (clipboardFetchController !== controller) return;

		data.sort((a, b) => {
			for (const fieldId of exportState.fieldOrder) {
				const field = ALL_EXPORT_FIELDS.find((f) => f.id === fieldId);
				if (!field) continue;
				const bField = field.backendField;
				const valA = String(a[bField] || '').toLowerCase();
				const valB = String(b[bField] || '').toLowerCase();
				if (valA < valB) return -1;
				if (valA > valB) return 1;
			}
			return 0;
		});

		const textLines = [];
		for (const item of data) {
			const lineParts = [];
			for (const fieldId of exportState.fieldOrder) {
				const fieldObj = ALL_EXPORT_FIELDS.find((f) => f.id === fieldId);
				if (!fieldObj) continue;
				const bField = fieldObj.backendField;

				if (item[bField] === undefined || item[bField] === null || item[bField] === '') continue;

				let val = item[bField];
				if (bField === 'rating' && (val === 0 || val === '0')) continue;
				if (bField === 'seriesNumber') val = `#${val}`;
				if (bField === 'rating') val = RATING_LABELS[Math.floor(val)] || val;
				if (bField === 'externalLinks' && Array.isArray(val)) {
					val = val.map((l) => l.url || l).join(', ');
				}
				if (bField === 'isHidden') {
					if (val === true || val === 1 || val === '1') val = '[HIDDEN]';
					else continue;
				}
				if (val === undefined || val === null || String(val).trim() === '') continue;
				lineParts.push(String(val).trim());
			}
			if (lineParts.length > 0) textLines.push(lineParts.join(' - '));
		}

		textarea.value = textLines.length === 0 ? 'No items found matching your filters.' : textLines.join('\n');

		const timestampSpan = document.getElementById('clipboardTimestamp');
		if (timestampSpan) {
			const now = new Date();
			timestampSpan.innerText = `(${now.toLocaleDateString()} ${now.toLocaleTimeString()})`;
		}
	} catch (err) {
		if (err.name === 'AbortError') return;
		textarea.value = '';
		textarea.placeholder = `Error generating preview: ${err.message}`;
		console.error('Clipboard Generation Error:', err);
	}
}

export async function copyClipboardText() {
	const textarea = document.getElementById('clipboardTextarea');
	if (!textarea) return;

	try {
		if (window.pywebview?.api?.copy_to_clipboard) {
			await window.pywebview.api.copy_to_clipboard(textarea.value);
		} else if (navigator.clipboard) {
			await navigator.clipboard.writeText(textarea.value);
		} else {
			throw new Error('Clipboard API not available');
		}
		showToast('Copied to clipboard!', 'success');
	} catch (_) {
		try {
			textarea.select();
			document.execCommand('copy');
			textarea.setSelectionRange(0, 0);
			showToast('Copied to clipboard!', 'success');
		} catch (__) {
			showToast('Failed to copy text', 'error');
		}
	}
}

export function toggleClipboardMaximize() {
	const wrapper = document.getElementById('clipboardPreviewWrapper');
	const icon = document.getElementById('clipboardMaximizeIcon');
	const text = document.getElementById('clipboardMaximizeText');
	if (!wrapper) return;

	const isMaximized = wrapper.classList.contains('absolute') && wrapper.classList.contains('inset-0');
	const floatingBtn = document.getElementById('clipboardMinimizeFloatingBtn');
	const floatingCopyBtn = document.getElementById('clipboardCopyFloatingBtn');

	if (isMaximized) {
		wrapper.classList.remove('absolute', 'inset-0', 'z-[60]', 'bg-white', 'dark:bg-[#0c0c0e]', 'p-6', 'rounded-3xl');
		wrapper.classList.add('relative', 'flex-1');
		icon?.setAttribute('data-lucide', 'maximize');
		if (text) text.innerText = 'Maximize';
		floatingBtn?.classList.add('hidden');
		floatingCopyBtn?.classList.add('hidden');
	} else {
		wrapper.classList.remove('relative', 'flex-1');
		wrapper.classList.add('absolute', 'inset-0', 'z-[60]', 'bg-white', 'dark:bg-[#0c0c0e]', 'p-6', 'rounded-3xl');
		icon?.setAttribute('data-lucide', 'minimize');
		if (text) text.innerText = 'Minimize';
		floatingBtn?.classList.remove('hidden');
		floatingCopyBtn?.classList.remove('hidden');
	}

	safeCreateIcons(document.getElementById('clipboardExportOptions'));
}

export function toggleClipboardWrap() {
	const textarea = document.getElementById('clipboardTextarea');
	const icon = document.getElementById('clipboardWrapIcon');
	const text = document.getElementById('clipboardWrapText');
	if (!textarea) return;

	const isWrapped = !textarea.classList.contains('whitespace-pre');
	if (isWrapped) {
		textarea.classList.add('whitespace-pre');
		icon?.setAttribute('data-lucide', 'wrap-text');
		if (text) text.innerText = 'Wrap Off';
	} else {
		textarea.classList.remove('whitespace-pre');
		icon?.setAttribute('data-lucide', 'align-left');
		if (text) text.innerText = 'Wrap On';
	}

	safeCreateIcons(document.getElementById('clipboardExportOptions'));
}

window.generateClipboardText = generateClipboardText;
window.copyClipboardText = copyClipboardText;
window.toggleClipboardMaximize = toggleClipboardMaximize;
window.toggleClipboardWrap = toggleClipboardWrap;
