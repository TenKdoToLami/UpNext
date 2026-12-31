/**
 * @fileoverview Wizard children (seasons/volumes) and technical totals manager.
 * @module wizard/children_manager
 */

import { state, isFieldVisible } from '../state.js';
import { STAR_FILLS, getChildLabel } from '../constants.js';
import { escapeAttr, safeCreateIcons } from '../dom_utils.js';

const EPISODIC_TYPES = ['Anime', 'Series', 'Podcast'];
const READING_TYPES = ['Book', 'Manga'];
const PLAYTIME_TYPES = ['Movie', 'Game', 'Visual Novel', 'Board Game', 'Audiobook'];
const CHILD_CAPABLE_TYPES = ['Anime', 'Series', 'Book', 'Podcast', 'Audiobook', 'Game', 'Visual Novel', 'Board Game'];

const CHILD_SINGULAR_PREFIX = {
	Anime: 'Season',
	Series: 'Season',
	Podcast: 'Season',
	Audiobook: 'Part',
	Book: 'Volume',
	Manga: 'Volume',
	Movie: 'Part',
	Game: 'DLC',
	'Visual Novel': 'Route',
	'Board Game': 'Expansion'
};

/**
 * Renders the children (seasons/volumes/DLCs/routes/expansions) list to the DOM.
 */
export function renderChildren() {
	const container = document.getElementById('childrenContainer');
	if (!container) return;

	const type = document.getElementById('type')?.value || '';
	const isBookType = READING_TYPES.includes(type);
	const isPlaytimeType = PLAYTIME_TYPES.includes(type);
	const techStatsEnabled = isFieldVisible('technical_stats');

	if (state.currentChildren.length === 0) {
		container.innerHTML = '<div class="text-center text-zinc-400 dark:text-zinc-600 italic text-xs py-3">No items added yet</div>';
		updateChildrenTotals();
		return;
	}

	container.ondragover = window.handleChildDragOver;
	container.ondrop = window.handleChildDrop;

	container.innerHTML = state.currentChildren.map((child, idx) => {
		const starsHtml = [1, 2, 3, 4].map((i) => {
			const fillClass = (child.rating || 0) >= i ? (STAR_FILLS[child.rating] || 'text-amber-400') : 'text-zinc-300 dark:text-zinc-700';
			return `<button type="button" onclick="window.updateChildRating(${idx}, ${i})" class="focus:outline-none star-btn transition-transform"><i data-lucide="star" class="w-3.5 h-3.5 ${fillClass} fill-current"></i></button>`;
		}).join('');

		const hasDetails = child.hasDetails === true;
		const detailsDisabledClass = hasDetails ? '' : 'opacity-40 pointer-events-none';

		let metaHtml = '';
		if (techStatsEnabled) {
			if (isBookType) {
				metaHtml = `
				<div class="flex items-center justify-center gap-4 mt-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 ${detailsDisabledClass}">
					<div class="flex items-center gap-1">
						<span class="text-[10px] text-zinc-400 font-medium uppercase">Ch</span>
						<button type="button" onclick="window.decrementChildField(${idx}, 'chapters')" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">−</button>
						<input type="number" value="${(child.chapters !== undefined && child.chapters !== null) ? escapeAttr(child.chapters) : ''}" min="0"
							oninput="window.updateChild(${idx}, 'chapters', this.value === '' ? null : parseInt(this.value, 10))"
							placeholder="0"
							class="w-12 bg-zinc-100 dark:bg-zinc-800 border-none rounded px-1 py-0.5 text-xs text-zinc-700 dark:text-zinc-300 outline-none focus:ring-1 focus:ring-indigo-500 text-center font-bold">
						<button type="button" onclick="window.incrementChildField(${idx}, 'chapters')" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">+</button>
					</div>
					<div class="flex items-center gap-1">
						<span class="text-[10px] text-zinc-400 font-medium uppercase">Words</span>
						<button type="button" onclick="window.decrementChildField(${idx}, 'avgWords', 100)" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">−</button>
						<input type="number" value="${(child.avgWords !== undefined && child.avgWords !== null) ? escapeAttr(child.avgWords) : ''}" min="0" step="100"
							oninput="window.updateChild(${idx}, 'avgWords', this.value === '' ? null : parseInt(this.value, 10))"
							placeholder="2k"
							class="w-14 bg-zinc-100 dark:bg-zinc-800 border-none rounded px-1 py-0.5 text-xs text-zinc-700 dark:text-zinc-300 outline-none focus:ring-1 focus:ring-indigo-500 text-center font-bold">
						<button type="button" onclick="window.incrementChildField(${idx}, 'avgWords', 100)" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">+</button>
					</div>
				</div>`;
			} else if (isPlaytimeType) {
				metaHtml = `
				<div class="flex items-center justify-center gap-4 mt-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 ${detailsDisabledClass}">
					<div class="flex items-center gap-1">
						<span class="text-[10px] text-zinc-400 font-medium uppercase">Min</span>
						<button type="button" onclick="window.decrementChildField(${idx}, 'duration', 15)" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">−</button>
						<input type="number" value="${(child.duration !== undefined && child.duration !== null) ? escapeAttr(child.duration) : ''}" min="0" step="15"
							oninput="window.updateChild(${idx}, 'duration', this.value === '' ? null : parseInt(this.value, 10))"
							placeholder="60"
							class="w-16 bg-zinc-100 dark:bg-zinc-800 border-none rounded px-1 py-0.5 text-xs text-zinc-700 dark:text-zinc-300 outline-none focus:ring-1 focus:ring-indigo-500 text-center font-bold">
						<button type="button" onclick="window.incrementChildField(${idx}, 'duration', 15)" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">+</button>
					</div>
				</div>`;
			} else {
				metaHtml = `
				<div class="flex items-center justify-center gap-4 mt-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 ${detailsDisabledClass}">
					<div class="flex items-center gap-1">
						<span class="text-[10px] text-zinc-400 font-medium uppercase">Ep</span>
						<button type="button" onclick="window.decrementChildField(${idx}, 'episodes')" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">−</button>
						<input type="number" value="${(child.episodes !== undefined && child.episodes !== null) ? escapeAttr(child.episodes) : ''}" min="0"
							oninput="window.updateChild(${idx}, 'episodes', this.value === '' ? null : parseInt(this.value, 10))"
							placeholder="12"
							class="w-12 bg-zinc-100 dark:bg-zinc-800 border-none rounded px-1 py-0.5 text-xs text-zinc-700 dark:text-zinc-300 outline-none focus:ring-1 focus:ring-indigo-500 text-center font-bold">
						<button type="button" onclick="window.incrementChildField(${idx}, 'episodes')" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">+</button>
					</div>
					<div class="flex items-center gap-1">
						<span class="text-[10px] text-zinc-400 font-medium uppercase">Min/Ep</span>
						<button type="button" onclick="window.decrementChildField(${idx}, 'duration')" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">−</button>
						<input type="number" value="${(child.duration !== undefined && child.duration !== null) ? escapeAttr(child.duration) : ''}" min="0"
							oninput="window.updateChild(${idx}, 'duration', this.value === '' ? null : parseInt(this.value, 10))"
							placeholder="24"
							class="w-12 bg-zinc-100 dark:bg-zinc-800 border-none rounded px-1 py-0.5 text-xs text-zinc-700 dark:text-zinc-300 outline-none focus:ring-1 focus:ring-indigo-500 text-center font-bold">
						<button type="button" onclick="window.incrementChildField(${idx}, 'duration')" class="w-5 h-5 flex items-center justify-center bg-zinc-200 dark:bg-zinc-700 hover:bg-zinc-300 dark:hover:bg-zinc-600 rounded text-zinc-600 dark:text-zinc-300 text-xs font-bold transition-colors">+</button>
					</div>
				</div>`;
			}
		}

		const detailsToggle = techStatsEnabled ? `
			<label class="flex items-center gap-1 cursor-pointer group" title="Toggle details">
				<input type="checkbox" ${hasDetails ? 'checked' : ''}
					onchange="window.toggleChildDetails(${idx}, this.checked)"
					class="w-3.5 h-3.5 rounded border-zinc-300 text-indigo-500 focus:ring-indigo-500">
				<i data-lucide="settings-2" class="w-3.5 h-3.5 text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-300"></i>
			</label>` : '';

		return `
			<div data-child-idx="${idx}" draggable="true"
				ondragstart="window.handleChildDragStart(event, ${idx})"
				ondragend="window.handleChildDragEnd(event)"
				class="child-item bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-2 transition-all cursor-move group hover:border-zinc-300 dark:hover:border-zinc-700">
				<div class="flex items-center gap-3">
					<i data-lucide="grip-vertical" class="w-4 h-4 text-zinc-400 cursor-move"></i>
					<input value="${escapeAttr(child.title || '')}" oninput="window.updateChild(${idx}, 'title', this.value)"
						class="bg-transparent border-b border-zinc-300 dark:border-zinc-700 outline-none text-sm pb-1 text-zinc-700 dark:text-zinc-200 flex-1 font-bold placeholder-zinc-400">
					<div class="flex gap-0.5">${starsHtml}</div>
					${detailsToggle}
					<button type="button" onclick="window.removeChildIdx(${idx})" class="text-zinc-400 hover:text-red-400 transition-colors p-1"><i data-lucide="x" class="w-4 h-4"></i></button>
				</div>
				${hasDetails && techStatsEnabled ? metaHtml : ''}
			</div>`;
	}).join('');

	safeCreateIcons(container);
	updateChildrenTotals();
}

/**
 * Adds a new child item (Season, Volume, DLC, Route, Expansion, etc.) to the list.
 */
export function addChild() {
	const type = document.getElementById('type')?.value || '';
	const isBookType = READING_TYPES.includes(type);
	const isPlaytimeType = PLAYTIME_TYPES.includes(type);
	const prefix = CHILD_SINGULAR_PREFIX[type] || 'Part';
	const next = state.currentChildren.length + 1;

	const childData = {
		id: crypto.randomUUID(),
		title: `${prefix} ${next}`,
		rating: 0,
		hasDetails: false
	};

	if (isBookType) {
		childData.chapters = null;
		childData.avgWords = 2000;
	} else if (isPlaytimeType) {
		childData.duration = 60;
	} else {
		childData.episodes = 12;
		childData.duration = type === 'Podcast' ? 45 : 24;
	}

	state.currentChildren.push(childData);
	renderChildren();
}

/**
 * Removes a child item at the specified index and re-renders the list.
 * @param {number} idx
 */
export function removeChildIdx(idx) {
	state.currentChildren.splice(idx, 1);
	renderChildren();
}

/**
 * Updates a specific field of a child item.
 * @param {number} idx
 * @param {string} field
 * @param {string|number|null} val
 */
export function updateChild(idx, field, val) {
	if (!state.currentChildren[idx]) return;
	state.currentChildren[idx][field] = val;
	if (['episodes', 'duration', 'chapters', 'avgWords'].includes(field)) {
		updateChildrenTotals();
	}
}

window.handleChildDragStart = (e, index) => {
	e.dataTransfer.effectAllowed = 'move';
	e.dataTransfer.setData('text/plain', String(index));
	const card = e.target.closest('.child-item');
	if (card) {
		card.classList.add('dragging');
		setTimeout(() => card.classList.add('opacity-50'), 0);
	}
};

window.handleChildDragEnd = (e) => {
	const el = e.target.closest('.child-item');
	if (el) {
		el.classList.remove('dragging', 'opacity-50');
	}
};

window.handleChildDragOver = (e) => {
	e.preventDefault();
	const container = document.getElementById('childrenContainer');
	const dragging = document.querySelector('.dragging');
	if (!container || !dragging) return;

	const afterElement = getDragAfterElement(container, e.clientY);
	if (afterElement == null) {
		container.appendChild(dragging);
	} else {
		container.insertBefore(dragging, afterElement);
	}
};

function getDragAfterElement(container, y) {
	const draggableElements = [...container.querySelectorAll('.child-item:not(.dragging)')];
	return draggableElements.reduce((closest, child) => {
		const box = child.getBoundingClientRect();
		const offset = y - box.top - box.height / 2;
		if (offset < 0 && offset > closest.offset) {
			return { offset, element: child };
		}
		return closest;
	}, { offset: Number.NEGATIVE_INFINITY }).element;
}

window.handleChildDrop = (e) => {
	e.preventDefault();
	const container = document.getElementById('childrenContainer');
	if (!container) return;

	const newOrder = [];
	container.querySelectorAll('.child-item').forEach((child) => {
		const originalIdx = parseInt(child.getAttribute('data-child-idx'), 10);
		if (!Number.isNaN(originalIdx) && state.currentChildren[originalIdx]) {
			newOrder.push(state.currentChildren[originalIdx]);
		}
	});

	if (newOrder.length === state.currentChildren.length) {
		state.currentChildren = newOrder;
	}
	renderChildren();
};

/**
 * Updates the rating of a child item and re-renders.
 * @param {number} idx
 * @param {number} rating
 */
export function updateChildRating(idx, rating) {
	if (!state.currentChildren[idx]) return;
	const current = state.currentChildren[idx].rating;
	state.currentChildren[idx].rating = current === rating ? 0 : rating;
	renderChildren();
}

/**
 * Toggles the hasDetails flag on a child item.
 * @param {number} idx
 * @param {boolean} enabled
 */
export function toggleChildDetails(idx, enabled) {
	const child = state.currentChildren[idx];
	if (!child) return;
	child.hasDetails = enabled;

	if (enabled) {
		const type = document.getElementById('type')?.value || '';
		if (READING_TYPES.includes(type)) {
			if (child.chapters === undefined || child.chapters === null) child.chapters = 0;
			if (child.avgWords === undefined || child.avgWords === null) child.avgWords = 2000;
		} else if (PLAYTIME_TYPES.includes(type)) {
			if (child.duration === undefined || child.duration === null) child.duration = 60;
		} else {
			if (child.episodes === undefined || child.episodes === null) child.episodes = 12;
			if (child.duration === undefined || child.duration === null) child.duration = type === 'Podcast' ? 45 : 24;
		}
	}

	renderChildren();
}

/**
 * Increments a numeric field on a child item.
 */
export function incrementChildField(idx, field, step = 1) {
	if (!state.currentChildren[idx]) return;
	const current = state.currentChildren[idx][field] || 0;
	state.currentChildren[idx][field] = current + step;
	renderChildren();
}

/**
 * Decrements a numeric field on a child item (minimum 0).
 */
export function decrementChildField(idx, field, step = 1) {
	if (!state.currentChildren[idx]) return;
	const current = state.currentChildren[idx][field] || 0;
	state.currentChildren[idx][field] = Math.max(0, current - step);
	renderChildren();
}

/**
 * Applies editable vs calculated visual styling to a totals input.
 * @param {HTMLInputElement|null} input
 * @param {boolean} readonly
 */
function styleTotalsInput(input, readonly) {
	if (!input) return;
	input.readOnly = readonly;
	if (readonly) {
		input.classList.add('bg-zinc-100', 'dark:bg-zinc-800', 'text-zinc-500', 'dark:text-zinc-400');
		input.classList.remove('bg-white', 'dark:bg-zinc-900', 'text-zinc-700', 'dark:text-zinc-200');
	} else {
		input.classList.remove('bg-zinc-100', 'dark:bg-zinc-800', 'text-zinc-500', 'dark:text-zinc-400');
		input.classList.add('bg-white', 'dark:bg-zinc-900', 'text-zinc-700', 'dark:text-zinc-200');
	}
}

/**
 * Calculates totals from children and updates the totals inputs.
 * Canonical ``avgDurationMinutes`` semantics:
 * - Episodic types (Anime/Series/Podcast): average minutes per episode.
 * - Playtime types (Movie/Game/Visual Novel/Board Game): total duration/playtime minutes.
 */
export function updateChildrenTotals() {
	const type = document.getElementById('type')?.value || '';
	const hasChildItems = CHILD_CAPABLE_TYPES.includes(type);
	if (!hasChildItems) return;

	const isManual = document.getElementById('overrideTotals')?.checked;
	const children = state.currentChildren.filter((c) => c.hasDetails);
	let totalEpisodes = 0;
	let avgDuration = 0;
	let totalChapters = 0;
	let totalWords = 0;

	if (READING_TYPES.includes(type)) {
		totalChapters = children.reduce((sum, c) => sum + (c.chapters || 0), 0);
		totalWords = children.reduce((sum, c) => sum + ((c.chapters || 0) * (c.avgWords || 0)), 0);
	} else if (EPISODIC_TYPES.includes(type)) {
		totalEpisodes = children.reduce((sum, c) => sum + (c.episodes || 0), 0);
		const totalDuration = children.reduce((sum, c) => sum + ((c.episodes || 0) * (c.duration || 0)), 0);
		avgDuration = totalEpisodes > 0 ? Math.round(totalDuration / totalEpisodes) : 0;
	} else if (PLAYTIME_TYPES.includes(type)) {
		avgDuration = children.reduce((sum, c) => sum + (c.duration || 0), 0);
	}

	const epIn = document.getElementById('episodeCount');
	const durIn = document.getElementById('avgDurationMinutes');
	const chIn = document.getElementById('chapterCount');
	const wIn = document.getElementById('wordCount');
	const vIn = document.getElementById('volumeCount');

	if (!isManual) {
		const hasDetailedChildren = children.length > 0;
		if (epIn && (hasDetailedChildren || !epIn.value)) epIn.value = totalEpisodes || '';
		if (durIn && (hasDetailedChildren || !PLAYTIME_TYPES.includes(type))) {
			durIn.value = avgDuration || '';
		}
		if (chIn && READING_TYPES.includes(type) && (hasDetailedChildren || !chIn.value)) {
			chIn.value = totalChapters || '';
		}
		if (wIn) {
			if (totalWords > 0) {
				wIn.value = totalWords;
			} else {
				const pages = parseInt(document.getElementById('pageCount')?.value, 10) || 0;
				wIn.value = pages > 0 ? pages * 250 : '';
			}
		}
		if (vIn && (state.currentChildren.length > 0 || !vIn.value)) {
			vIn.value = state.currentChildren.length || '';
		}
	}

	const canAutoEdit = PLAYTIME_TYPES.includes(type)
		? children.length === 0
		: state.currentChildren.length <= 1;
	[epIn, durIn, chIn, wIn, vIn].forEach((input) => {
		if (!input) return;
		styleTotalsInput(input, isManual ? false : !canAutoEdit);
	});
	// Keep pageCount always editable for books, and chapterCount for audiobooks
	styleTotalsInput(document.getElementById('pageCount'), false);
	if (type === 'Audiobook') {
		styleTotalsInput(chIn, false);
	}
}

/**
 * Synchronizes manually entered totals back to the first child item when appropriate.
 * @param {string} field - 'episodes' | 'duration' | 'chapters' | 'words'
 * @param {number} value - Entered value
 */
export function syncTotalsToChild(field, value) {
	const type = document.getElementById('type')?.value || '';
	const hasChildItems = CHILD_CAPABLE_TYPES.includes(type);
	if (!hasChildItems) return;

	const overrideCheckbox = document.getElementById('overrideTotals');
	if (overrideCheckbox?.checked || state.currentChildren.length > 1) return;
	// For playtime types (Game/VN/Board Game), entering total playtime shouldn't auto-spawn a fake DLC/Route
	if (PLAYTIME_TYPES.includes(type) && state.currentChildren.length === 0) return;

	const isBook = READING_TYPES.includes(type);
	const prefix = CHILD_SINGULAR_PREFIX[type] || 'Part';

	if (state.currentChildren.length === 0) {
		state.currentChildren.push({
			id: crypto.randomUUID(),
			title: `${prefix} 1`,
			rating: 0,
			hasDetails: true
		});
	}

	const child = state.currentChildren[0];
	child.hasDetails = true;

	if (field === 'episodes') child.episodes = value;
	if (field === 'duration') {
		child.duration = value;
	}
	if (field === 'chapters') child.chapters = value;
	if (field === 'words' && isBook) {
		const chapters = child.chapters || 1;
		child.avgWords = Math.round(value / chapters);
	}

	renderChildren();
}

/**
 * Toggles manual override mode for totals inputs.
 * @param {boolean} enabled
 */
export function toggleTotalsOverride(enabled) {
	const inputs = document.querySelectorAll('#totalsGrid input:not(#pageCount)');
	inputs.forEach((input) => styleTotalsInput(input, !enabled));
	if (!enabled) {
		updateChildrenTotals();
	}
}

/**
 * Updates the totals UI based on media type.
 */
export function updateTotalsUIForType() {
	const type = document.getElementById('type')?.value || '';
	const hasChildItems = CHILD_CAPABLE_TYPES.includes(type);
	const techStatsEnabled = isFieldVisible('technical_stats');

	const showEpisodes = EPISODIC_TYPES.includes(type);
	const showDuration = EPISODIC_TYPES.includes(type) || PLAYTIME_TYPES.includes(type);
	const showChapters = READING_TYPES.includes(type) || type === 'Audiobook';
	const showWords = type === 'Book';
	const showPageCount = type === 'Book';

	document.querySelectorAll('.series-total').forEach((el) => el.classList.toggle('hidden', !showEpisodes));
	document.querySelectorAll('.duration-total').forEach((el) => el.classList.toggle('hidden', !showDuration));
	document.querySelectorAll('.reading-total').forEach((el) => el.classList.toggle('hidden', !showChapters));
	document.querySelectorAll('.book-only-total').forEach((el) => el.classList.toggle('hidden', !showWords));
	document.querySelectorAll('.page-count-total, .book-pages-group').forEach((el) => el.classList.toggle('hidden', !showPageCount));

	const pageInput = document.getElementById('pageCount');
	if (pageInput) {
		pageInput.readOnly = false;
		if (!pageInput.dataset.listenerAttached) {
			pageInput.addEventListener('input', () => {
				const overrideCheckbox = document.getElementById('overrideTotals');
				if (overrideCheckbox?.checked) return;

				const pages = parseInt(pageInput.value, 10) || 0;
				const wordInput = document.getElementById('wordCount');
				if (wordInput && state.currentChildren.filter((c) => c.hasDetails).length === 0) {
					wordInput.value = pages > 0 ? pages * 250 : '';
				}
			});
			pageInput.dataset.listenerAttached = 'true';
		}
	}

	const totalsContainer = document.getElementById('childrenTotalsContainer');
	const totalsHeader = totalsContainer?.querySelector('.flex.items-center.justify-between');
	const overrideLabel = document.getElementById('overrideTotals')?.closest('label');

	if (type === 'Movie' || type === 'Manga') {
		if (totalsContainer) totalsContainer.style.display = techStatsEnabled ? '' : 'none';
		if (totalsHeader) totalsHeader.style.display = 'none';
		if (overrideLabel) overrideLabel.style.display = 'none';

		totalsContainer?.querySelectorAll('input[type="number"]').forEach((input) => {
			styleTotalsInput(input, false);
			input.placeholder = '';
		});
	} else if (hasChildItems) {
		if (totalsContainer) totalsContainer.style.display = techStatsEnabled ? '' : 'none';
		if (totalsHeader) totalsHeader.style.display = techStatsEnabled ? '' : 'none';
		if (overrideLabel) overrideLabel.style.display = techStatsEnabled ? '' : 'none';

		if (techStatsEnabled) {
			const overrideCheckbox = document.getElementById('overrideTotals');
			if (overrideCheckbox && !overrideCheckbox.checked) {
				const detailedCount = state.currentChildren.filter((c) => c.hasDetails).length;
				const canAutoEdit = PLAYTIME_TYPES.includes(type)
					? detailedCount === 0
					: state.currentChildren.length <= 1;
				totalsContainer?.querySelectorAll('input[type="number"]:not(#pageCount)').forEach((input) => {
					if (type === 'Audiobook' && input.id === 'chapterCount') {
						styleTotalsInput(input, false);
						input.placeholder = '';
						return;
					}
					styleTotalsInput(input, !canAutoEdit);
					input.placeholder = PLAYTIME_TYPES.includes(type) ? 'Minutes' : 'Auto';
				});
			}
			styleTotalsInput(pageInput, false);
		}
	}

	const durationLabel = document.getElementById('durationLabel');
	if (durationLabel) {
		if (type === 'Movie' || type === 'Audiobook') durationLabel.textContent = 'Duration (min)';
		else if (type === 'Game' || type === 'Visual Novel') durationLabel.textContent = 'Playtime (min)';
		else if (type === 'Board Game') durationLabel.textContent = 'Avg Game Length (min)';
		else durationLabel.textContent = 'Avg Duration (min/ep)';
	}

	const chapterLabel = document.querySelector('.reading-total label');
	if (chapterLabel) {
		chapterLabel.textContent = (type === 'Manga' || type === 'Audiobook') ? 'Chapters' : 'Total Chapters';
	}

	const registryChildLabel = getChildLabel(type, state.mediaTypeRegistry);
	const volumeLabel = document.getElementById('volumeCountLabel');
	if (volumeLabel) {
		if (hasChildItems && techStatsEnabled) {
			volumeLabel.parentElement?.classList.remove('hidden');
			volumeLabel.textContent = `Total ${registryChildLabel}`;
		} else {
			volumeLabel.parentElement?.classList.add('hidden');
		}
	}

	const childLabel = document.getElementById('childLabel');
	if (childLabel) {
		if (type === 'Movie' || type === 'Manga') {
			childLabel.textContent = 'Technical Stats';
		} else {
			childLabel.textContent = techStatsEnabled ? `${registryChildLabel} & Stats` : registryChildLabel;
		}
	}

	const addBtn = document.getElementById('addChildBtn');
	const wrapperEl = document.getElementById('childrenWrapper');
	if (addBtn) addBtn.style.display = hasChildItems ? '' : 'none';
	if (wrapperEl) wrapperEl.style.display = hasChildItems ? '' : 'none';
}
