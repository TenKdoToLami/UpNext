/**
 * @fileoverview Wizard chip collections (authors, tags, alternate titles,
 * abbreviations, external links) and autocomplete initialization.
 * @module wizard/tags_links_manager
 */

import { state } from '../state.js';
import {
	escapeHtml, escapeAttr, safeCreateIcons, getRandomPastelHex, initCustomAutocomplete
} from '../dom_utils.js';
import { saveTag } from '../api_service.js';
import { showToast } from '../toast.js';

/**
 * Initializes custom autocomplete dropdowns for wizard fields.
 */
export function initWizardAutocompletes() {
	const authorInput = document.getElementById('authorInput');
	const universeInput = document.getElementById('universe');
	const seriesInput = document.getElementById('series');
	const tagInput = document.getElementById('tagInput');

	[authorInput, universeInput, seriesInput, tagInput].forEach((el) => {
		if (el) {
			el.removeAttribute('list');
			el.setAttribute('autocomplete', 'off');
		}
	});

	const getAuthors = () => {
		const set = new Set();
		state.items.forEach((item) => {
			if (Array.isArray(item.authors)) {
				item.authors.forEach((a) => set.add(a));
			} else if (item.author) {
				set.add(item.author);
			}
		});
		return Array.from(set).sort().filter(Boolean).filter((a) => !state.currentAuthors.includes(a));
	};

	const getTags = () => {
		return Object.values(state.allTags || {})
			.map((t) => t.name)
			.filter((t) => !state.currentTags.includes(t));
	};

	const getUniverses = () => {
		const set = new Set();
		state.items.forEach((item) => { if (item.universe) set.add(item.universe); });
		return Array.from(set);
	};

	const getSeries = () => {
		const set = new Set();
		state.items.forEach((item) => { if (item.series) set.add(item.series); });
		return Array.from(set);
	};

	initCustomAutocomplete(
		authorInput,
		'authorAutocompleteDropdown',
		getAuthors,
		(val) => {
			if (!state.currentAuthors.includes(val)) {
				state.currentAuthors.push(val);
				updateModalTags();
				if (authorInput) authorInput.value = '';
			}
		}
	);

	initCustomAutocomplete(
		universeInput,
		'universeAutocompleteDropdown',
		getUniverses,
		(val) => {
			if (universeInput) {
				universeInput.value = val;
				universeInput.dispatchEvent(new Event('input'));
			}
		}
	);

	initCustomAutocomplete(
		seriesInput,
		'seriesAutocompleteDropdown',
		getSeries,
		(val) => {
			if (seriesInput) {
				seriesInput.value = val;
				seriesInput.dispatchEvent(new Event('input'));
			}
		}
	);

	initCustomAutocomplete(
		tagInput,
		'tagAutocompleteDropdown',
		getTags,
		(val) => {
			if (!state.currentTags.includes(val)) {
				state.currentTags.push(val);
				renderGenericTags();
				if (tagInput) tagInput.value = '';
			}
		}
	);
}

/**
 * Populates autocomplete datalists from existing items.
 */
export function populateAutocomplete() {
	const authors = new Set();
	const universes = new Set();
	const seriesList = new Set();
	const tags = new Set();

	state.items.forEach((item) => {
		if (Array.isArray(item.authors)) item.authors.forEach((a) => authors.add(a));
		if (Array.isArray(item.tags)) item.tags.forEach((t) => tags.add(t));
		if (item.universe) universes.add(item.universe);
		if (item.series) seriesList.add(item.series);
	});

	const fill = (id, set) => {
		const el = document.getElementById(id);
		if (el) el.innerHTML = Array.from(set).sort().map((v) => `<option value="${escapeAttr(v)}">`).join('');
	};

	fill('authorOptions', authors);
	fill('tagOptions', tags);
	fill('universeOptions', universes);
	fill('seriesOptions', seriesList);
}

/**
 * Helper to rebuild chip spans inside a container before its text input.
 * @param {string} containerId
 * @param {string} inputId
 * @param {Array<string>} values
 * @param {Function} renderChipFn - (value) => HTMLElement
 */
function renderChipList(containerId, inputId, values, renderChipFn) {
	const container = document.getElementById(containerId);
	const input = document.getElementById(inputId);
	if (!container) return;

	Array.from(container.children).forEach((child) => {
		if (child.tagName === 'SPAN') child.remove();
	});

	values.forEach((val) => {
		const chip = renderChipFn(val);
		if (input) {
			container.insertBefore(chip, input);
		} else {
			container.appendChild(chip);
		}
	});

	safeCreateIcons(container);
}

/**
 * Updates the author tags display in the modal.
 */
export function updateModalTags() {
	renderChipList('authorTagsContainer', 'authorInput', state.currentAuthors, (auth) => {
		const tag = document.createElement('span');
		tag.className = 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-xs px-2 py-1 rounded flex items-center gap-1 font-medium';
		tag.appendChild(document.createTextNode(`${auth} `));

		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'hover:text-red-400 flex items-center';
		btn.innerHTML = '<i data-lucide="x" class="w-3 h-3"></i>';
		btn.onclick = () => removeAuthor(auth);
		tag.appendChild(btn);
		return tag;
	});
}

/**
 * Removes an author from the current list.
 * @param {string} val
 */
export function removeAuthor(val) {
	state.currentAuthors = state.currentAuthors.filter((a) => a !== val);
	updateModalTags();
}

/**
 * Renders generic tags with persistent colors.
 */
export function renderGenericTags() {
	renderChipList('tagTagsContainer', 'tagInput', state.currentTags, (tagName) => {
		const tagEl = document.createElement('span');
		tagEl.className = 'text-zinc-800 dark:text-zinc-900 text-xs px-2 py-1 rounded flex items-center gap-1 font-bold shadow-sm border border-black/5 transition-transform hover:scale-105';

		const tagData = state.allTags?.[tagName];
		if (tagData?.color && /^#[0-9a-fA-F]{6}$/.test(tagData.color)) {
			tagEl.style.backgroundColor = tagData.color;
		} else {
			tagEl.classList.add('bg-zinc-200', 'dark:bg-zinc-700');
		}

		tagEl.appendChild(document.createTextNode(`${tagName} `));
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'hover:text-red-700 flex items-center opacity-50 hover:opacity-100 transition-opacity';
		btn.innerHTML = '<i data-lucide="x" class="w-3 h-3"></i>';
		btn.onclick = () => removeTag(tagName);
		tagEl.appendChild(btn);
		return tagEl;
	});
}

/**
 * Removes a generic tag.
 * @param {string} val
 */
export function removeTag(val) {
	state.currentTags = state.currentTags.filter((t) => t !== val);
	renderGenericTags();
}

/**
 * Handles Enter key for tag inputs.
 * @param {KeyboardEvent} e
 * @param {'author'|'altTitle'|'abbr'|'tag'} type
 */
export async function checkEnterKey(e, type) {
	if (e.key !== 'Enter') return;

	e.preventDefault();
	const val = e.target.value.trim();
	if (!val) return;

	switch (type) {
		case 'author':
			if (!state.currentAuthors.includes(val)) {
				state.currentAuthors.push(val);
				e.target.value = '';
				updateModalTags();
			}
			break;
		case 'altTitle':
			if (!state.currentAlternateTitles.includes(val)) {
				state.currentAlternateTitles.push(val);
				e.target.value = '';
				renderAltTitles();
			}
			break;
		case 'abbr': {
			const abbrVal = val.toUpperCase();
			if (!state.currentAbbreviations.includes(abbrVal)) {
				state.currentAbbreviations.push(abbrVal);
				e.target.value = '';
				renderAbbrTags();
			}
			break;
		}
		case 'tag':
			if (!state.currentTags.includes(val)) {
				state.currentTags.push(val);
				e.target.value = '';
				renderGenericTags();

				if (!state.allTags[val]) {
					const newColor = getRandomPastelHex();
					state.allTags[val] = { name: val, color: newColor, description: '' };
					try {
						await saveTag(val, newColor);
					} catch (err) {
						showToast(`Failed to persist tag "${val}": ${err.message}`, 'error');
					}
				}
			}
			break;
		default:
			break;
	}
}

/**
 * Renders alternate titles as interactive swap/remove chips.
 */
export function renderAltTitles() {
	renderChipList('altTitleTagsContainer', 'altTitleInput', state.currentAlternateTitles, (title) => {
		const tag = document.createElement('span');
		tag.className = 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-xs px-2 py-1 rounded flex items-center gap-1 font-medium group';

		const labelBtn = document.createElement('span');
		labelBtn.className = 'cursor-pointer hover:text-indigo-500 hover:underline transition-colors';
		labelBtn.title = 'Click to swap with Main Title';
		labelBtn.textContent = title;
		labelBtn.onclick = () => swapTitle(title);

		const removeBtn = document.createElement('button');
		removeBtn.type = 'button';
		removeBtn.className = 'hover:text-red-400 flex items-center';
		removeBtn.innerHTML = '<i data-lucide="x" class="w-3 h-3"></i>';
		removeBtn.onclick = () => removeAltTitle(title);

		tag.appendChild(labelBtn);
		tag.appendChild(document.createTextNode(' '));
		tag.appendChild(removeBtn);
		return tag;
	});

	const input = document.getElementById('altTitleInput');
	if (input) {
		input.placeholder = state.currentAlternateTitles.length > 0 ? '' : 'Type & Enter...';
	}
}

/**
 * Removes an alternate title.
 * @param {string} val
 */
export function removeAltTitle(val) {
	state.currentAlternateTitles = state.currentAlternateTitles.filter((t) => t !== val);
	renderAltTitles();
}

/**
 * Swaps an alternate title with the main title.
 * @param {string} altTitle
 */
export function swapTitle(altTitle) {
	const titleInput = document.getElementById('title');
	if (!titleInput) return;
	const oldTitle = titleInput.value.trim();

	titleInput.value = altTitle;
	state.currentAlternateTitles = state.currentAlternateTitles.filter((t) => t !== altTitle);

	if (oldTitle && !state.currentAlternateTitles.includes(oldTitle)) {
		state.currentAlternateTitles.push(oldTitle);
	}

	renderAltTitles();
	if (window.triggerDuplicateCheck) {
		window.triggerDuplicateCheck();
	}
}

/**
 * Renders the external links list.
 */
export function renderLinks() {
	const container = document.getElementById('linksContainer');
	if (!container) return;

	if (state.currentLinks.length === 0) {
		container.innerHTML = '<div class="text-center text-zinc-400 dark:text-zinc-600 italic text-xs py-1">No links added</div>';
		return;
	}

	container.innerHTML = state.currentLinks.map((link, idx) => `
		<div class="flex gap-2 items-center slide-in-bottom">
			<div class="w-1/3 relative">
				<input list="linkNameOptions" value="${escapeAttr(link.label || '')}" onchange="window.updateLink(${idx}, 'label', this.value)" placeholder="Label" class="w-full bg-zinc-50 dark:bg-zinc-800 text-xs p-2 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 outline-none focus:border-indigo-500">
			</div>
			<input value="${escapeAttr(link.url || '')}" oninput="window.updateLink(${idx}, 'url', this.value)" placeholder="URL" class="flex-1 bg-zinc-50 dark:bg-zinc-800 text-xs p-2 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 outline-none focus:border-indigo-500">
			<button type="button" onclick="window.pasteLink(${idx})" title="Paste from clipboard" class="px-2 py-1 text-xs rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700">Paste</button>
			<button type="button" onclick="window.removeLink(${idx})" class="text-zinc-400 hover:text-red-400"><i data-lucide="x" class="w-4 h-4"></i></button>
		</div>
	`).join('');

	safeCreateIcons(container);
}

/** Adds a new empty external link object to the list and re-renders. */
export function addLink() {
	state.currentLinks.push({ label: '', url: '' });
	renderLinks();
}

/**
 * Adds a specific external link with a pre-defined label.
 * @param {string} label
 */
export function addSpecificLink(label) {
	state.currentLinks.push({ label, url: '' });
	renderLinks();
}

/**
 * Removes an external link at the specified index.
 * @param {number} idx
 */
export function removeLink(idx) {
	state.currentLinks.splice(idx, 1);
	renderLinks();
}

/**
 * Updates a specific field of an external link.
 * @param {number} idx
 * @param {'label'|'url'} field
 * @param {string} val
 */
export function updateLink(idx, field, val) {
	if (!state.currentLinks[idx]) return;
	state.currentLinks[idx][field] = val;
}

function doBrowserPaste(idx) {
	if (!navigator.clipboard) return;
	navigator.clipboard.readText().then((text) => {
		if (!state.currentLinks[idx]) return;
		state.currentLinks[idx].url = text || '';
		renderLinks();
	}).catch(() => {});
}

/**
 * Pastes text from the clipboard into the URL field of a specific link.
 * @param {number} idx
 */
export function pasteLink(idx) {
	if (window.pywebview?.api?.read_clipboard) {
		window.pywebview.api.read_clipboard().then((text) => {
			if (text && state.currentLinks[idx]) {
				state.currentLinks[idx].url = text;
				renderLinks();
			} else {
				doBrowserPaste(idx);
			}
		}).catch(() => doBrowserPaste(idx));
		return;
	}
	doBrowserPaste(idx);
}

/**
 * Renders abbreviation tags.
 */
export function renderAbbrTags() {
	renderChipList('abbrTagsContainer', 'abbrInput', state.currentAbbreviations, (abbr) => {
		const tag = document.createElement('span');
		tag.className = 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-xs px-2 py-1 rounded flex items-center gap-1 font-medium';
		tag.appendChild(document.createTextNode(`${abbr} `));

		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'hover:text-red-400 flex items-center';
		btn.innerHTML = '<i data-lucide="x" class="w-3 h-3"></i>';
		btn.onclick = () => removeAbbreviation(abbr);
		tag.appendChild(btn);
		return tag;
	});
}

/**
 * Removes an abbreviation.
 * @param {string} val
 */
export function removeAbbreviation(val) {
	state.currentAbbreviations = state.currentAbbreviations.filter((a) => a !== val);
	renderAbbrTags();
}

/**
 * Toggles the auto-abbreviation feature based on current title.
 * @param {boolean} checked
 */
export function toggleAutoAbbrevs(checked) {
	const input = document.getElementById('abbrInput');
	const titleVal = document.getElementById('title')?.value || '';
	const abbr = generateAbbreviation(titleVal);

	if (checked) {
		if (abbr && !state.currentAbbreviations.includes(abbr)) {
			state.currentAbbreviations.push(abbr);
			renderAbbrTags();
		}
	} else if (abbr && state.currentAbbreviations.includes(abbr)) {
		state.currentAbbreviations = state.currentAbbreviations.filter((a) => a !== abbr);
		renderAbbrTags();
	}

	if (input) {
		input.disabled = false;
		input.placeholder = 'Auto-filled from title...';
		input.classList.remove('opacity-50', 'cursor-not-allowed');
	}
}

/**
 * Generates an uppercase abbreviation from a title string.
 * @param {string} title
 * @returns {string}
 */
export function generateAbbreviation(title) {
	if (!title) return '';
	const cleanTitle = title.replace(/['":,.-]/g, '');
	const words = cleanTitle.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return '';
	return words.map((w) => w[0]).join('').toUpperCase();
}

window.initWizardAutocompletes = initWizardAutocompletes;
window.removeAuthor = removeAuthor;
window.removeTag = removeTag;
window.removeAltTitle = removeAltTitle;
window.swapTitle = swapTitle;
window.removeAbbreviation = removeAbbreviation;
window.updateLink = updateLink;
window.removeLink = removeLink;
window.pasteLink = pasteLink;
