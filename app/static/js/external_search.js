/**
 * @fileoverview External API search module for UpNext.
 * Searches AniList, TMDB, TVMaze, Open Library, MangaDex, Google Books,
 * and Comic Vine and prefills wizard fields cleanly.
 * @module external_search
 */

import { state } from './state.js';
import { escapeHtml, escapeAttr, sanitizeUrl, safeCreateIcons, getRandomPastelHex } from './dom_utils.js';
import { showToast } from './toast.js';
import { saveTag } from './api_service.js';
import { resetWizardFields } from './wizard_logic.js';

const SOURCE_CONFIG = {
	anilist: { name: 'AniList', icon: 'sparkles', color: 'text-blue-400' },
	tmdb: { name: 'TMDB', icon: 'film', color: 'text-green-400', keyUrl: 'https://www.themoviedb.org/settings/api', keyLabel: 'TMDB API Key' },
	openlibrary: { name: 'Open Library', icon: 'book-open', color: 'text-amber-400' },
	tvmaze: { name: 'TVMaze', icon: 'tv', color: 'text-teal-400' },
	mangadex: { name: 'MangaDex', icon: 'book', color: 'text-orange-400' },
	googlebooks: { name: 'Google Books', icon: 'search', color: 'text-blue-500' },
	comicvine: { name: 'Comic Vine', icon: 'zap', color: 'text-yellow-400', keyUrl: 'https://comicvine.gamespot.com/api/', keyLabel: 'Comic Vine API Key' },
	steam: { name: 'Steam', icon: 'gamepad-2', color: 'text-emerald-400' },
	rawg: { name: 'RAWG', icon: 'gamepad-2', color: 'text-emerald-500', keyUrl: 'https://rawg.io/apidocs', keyLabel: 'RAWG API Key' },
	vndb: { name: 'VNDB', icon: 'book-open', color: 'text-cyan-400' },
	bgg: { name: 'BoardGameGeek', icon: 'dices', color: 'text-orange-400', keyUrl: 'https://boardgamegeek.com/applications', keyLabel: 'BoardGameGeek Bearer Token' },
	itunes: { name: 'Apple Podcasts', icon: 'mic', color: 'text-indigo-400' }
};

function getSourceDisplayConfig(sourceId, mediaType = currentSearchType) {
	if (sourceId === 'itunes' && mediaType === 'Audiobook') {
		return { name: 'Apple Books / iTunes', icon: 'headphones', color: 'text-teal-400' };
	}
	return SOURCE_CONFIG[sourceId];
}

let searchDebounceTimer = null;
let activeSearchController = null;
let openModalToken = 0;
let currentSearchType = '';
let currentSearchSource = '';
let searchPriorities = {};
let currentResults = [];

/**
 * Updates the active source label inside the external search modal.
 */
function updateSearchSourceBadge() {
	const badge = document.getElementById('externalSearchSourceBadge');
	if (!badge) return;
	if (!currentSearchSource) {
		badge.textContent = 'Search Parameters';
		return;
	}
	const cfg = getSourceDisplayConfig(currentSearchSource);
	badge.textContent = cfg ? `Searching in ${cfg.name}` : 'Search Parameters';
}

/**
 * Opens the external search modal for a given media type.
 * @param {string} mediaType
 */
export function openExternalSearchModal(mediaType) {
	resetWizardFields?.(3);
	currentSearchType = mediaType;

	if (!document.getElementById('externalSearchModal')) {
		createSearchModal();
	}

	const modalEl = document.getElementById('externalSearchModal');
	const typeDisplay = document.getElementById('externalSearchType');
	const input = document.getElementById('externalSearchInput');
	const resultsContainer = document.getElementById('externalSearchResults');

	if (typeDisplay) typeDisplay.textContent = mediaType;
	if (input) input.value = '';
	if (resultsContainer) resultsContainer.innerHTML = renderEmptyState();

	modalEl?.classList.remove('hidden');
	modalEl?.classList.add('flex');

	setTimeout(() => input?.focus(), 100);

	const myToken = ++openModalToken;
	fetch('/api/config')
		.then((res) => {
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			return res.json();
		})
		.then((config) => {
			if (myToken !== openModalToken) return;
			searchPriorities = config.searchPriorities || {};
			const regEntry = (config.mediaTypeRegistry || state.mediaTypeRegistry)?.[mediaType];
			currentSearchSource = searchPriorities[mediaType] || regEntry?.defaultProvider || null;

			if (!currentSearchSource && resultsContainer) {
				resultsContainer.innerHTML = `<div class="text-center py-10 px-4 text-zinc-400 text-sm">Online metadata search is not configured for <strong>${escapeHtml(mediaType)}</strong> yet. Close this dialog to add details manually.</div>`;
			}
			updateSearchSourceBadge();
		})
		.catch((err) => console.error('Failed to load search config', err));

	if (modalEl) safeCreateIcons(modalEl);
}

function createSearchModal() {
	const modalHtml = `
		<div id="externalSearchModal" role="dialog" aria-modal="true" aria-labelledby="externalSearchHeading" class="fixed inset-0 z-[100] hidden items-center justify-center bg-black/60 backdrop-blur-sm">
			<div class="relative w-full max-w-2xl mx-4 bg-zinc-900 rounded-2xl shadow-2xl border border-zinc-700 overflow-hidden">
				<div class="flex items-center justify-between p-4 border-b border-zinc-700">
					<div class="flex items-center gap-3">
						<div class="p-2 rounded-xl bg-indigo-500/20">
							<i data-lucide="search" class="w-5 h-5 text-indigo-400"></i>
						</div>
						<div>
							<h3 id="externalSearchHeading" class="font-bold text-white">Search Online</h3>
							<p class="text-xs text-zinc-400">Searching for <span id="externalSearchType" class="text-indigo-400 font-medium">Anime</span></p>
						</div>
					</div>
					<button type="button" aria-label="Close Search Online" onclick="window.closeExternalSearchModal()" class="p-2 rounded-lg hover:bg-zinc-800 transition-colors">
						<i data-lucide="x" class="w-5 h-5 text-zinc-400"></i>
					</button>
				</div>

				<div id="externalSearchInputContainer" class="p-4 border-b border-zinc-800 transition-all origin-top duration-300">
					<div class="relative">
						<i data-lucide="search" class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500"></i>
						<input
							type="text"
							id="externalSearchInput"
							placeholder="Type to search..."
							class="w-full pl-10 pr-4 py-3 bg-zinc-800 border border-zinc-700 rounded-xl text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
							oninput="window.handleExternalSearchInput(this.value)"
						>
						<div id="externalSearchSpinner" class="hidden absolute right-3 top-1/2 -translate-y-1/2">
							<i data-lucide="loader-2" class="w-4 h-4 text-indigo-400 animate-spin"></i>
						</div>
					</div>
				</div>

				<div class="w-full flex items-center justify-between px-4 py-2 bg-zinc-800/30 border-b border-zinc-800 transition-colors">
					<div class="flex items-center gap-2 text-zinc-400">
						<i data-lucide="filter" class="w-3 h-3"></i>
						<span id="externalSearchSourceBadge" class="text-[10px] font-bold uppercase tracking-wider">Search Parameters</span>
					</div>
				</div>

				<div id="externalSearchResults" class="max-h-[400px] overflow-y-auto custom-scrollbar p-4">
					${renderEmptyState()}
				</div>

				<div class="p-3 border-t border-zinc-800 bg-zinc-900/50">
					<p class="text-[11px] text-zinc-500 text-center leading-relaxed">
						Powered by <span class="text-blue-400">AniList</span>, <span class="text-green-400">TMDB</span>, <span class="text-teal-400">TVMaze</span>, <span class="text-amber-400">Open Library</span>, <span class="text-pink-400">MangaDex</span>, <span class="text-blue-500">Google Books</span>, <span class="text-yellow-400">Comic Vine</span>, <span class="text-emerald-400">Steam</span>, <span class="text-emerald-500">RAWG</span>, <span class="text-cyan-400">VNDB</span>, <span class="text-orange-400">BGG</span> &amp; <span class="text-indigo-400">iTunes</span>
					</p>
				</div>
			</div>
		</div>
	`;

	document.body.insertAdjacentHTML('beforeend', modalHtml);

	const modal = document.getElementById('externalSearchModal');
	modal?.addEventListener('click', (e) => {
		if (e.target === modal) closeExternalSearchModal();
	});
}

/**
 * Closes the external search modal and cancels any pending search request.
 */
export function closeExternalSearchModal() {
	clearTimeout(searchDebounceTimer);
	if (activeSearchController) {
		activeSearchController.abort();
		activeSearchController = null;
	}

	const modal = document.getElementById('externalSearchModal');
	if (modal) {
		modal.classList.add('hidden');
		modal.classList.remove('flex');
	}
}

/**
 * Handles debounced search input.
 * @param {string} query
 */
export function handleExternalSearchInput(query) {
	clearTimeout(searchDebounceTimer);

	const spinner = document.getElementById('externalSearchSpinner');
	const resultsContainer = document.getElementById('externalSearchResults');

	if (!query || query.trim().length < 2) {
		if (activeSearchController) {
			activeSearchController.abort();
			activeSearchController = null;
		}
		if (spinner) spinner.classList.add('hidden');
		if (resultsContainer) resultsContainer.innerHTML = renderEmptyState();
		if (resultsContainer) safeCreateIcons(resultsContainer);
		return;
	}

	if (spinner) spinner.classList.remove('hidden');

	searchDebounceTimer = setTimeout(async () => {
		await performSearch(query.trim());
	}, 300);
}

async function performSearch(query) {
	const spinner = document.getElementById('externalSearchSpinner');
	const resultsContainer = document.getElementById('externalSearchResults');
	if (!resultsContainer) return;

	if (activeSearchController) {
		activeSearchController.abort();
	}
	const controller = new AbortController();
	activeSearchController = controller;

	try {
		const response = await fetch(
			`/api/external/search?q=${encodeURIComponent(query)}&type=${encodeURIComponent(currentSearchType)}`,
			{ signal: controller.signal }
		);
		const data = await response.json();

		if (!response.ok) {
			if (data.source && SOURCE_CONFIG[data.source]?.keyUrl) {
				resultsContainer.innerHTML = renderApiKeyMissing(data.source, data.message);
			} else if (data.error === 'TMDB API key not configured') {
				resultsContainer.innerHTML = renderApiKeyMissing('tmdb', data.message);
			} else {
				resultsContainer.innerHTML = renderError(data.message || data.error || 'Search failed');
			}
			return;
		}

		currentResults = data.results || [];
		if (currentResults.length > 0 && currentResults[0].source) {
			currentSearchSource = currentResults[0].source;
			updateSearchSourceBadge();
		}

		if (currentResults.length === 0) {
			resultsContainer.innerHTML = renderNoResults(query) + renderSecondarySearchOptions(query);
		} else {
			renderSearchResults(currentResults);
		}
	} catch (error) {
		if (error.name === 'AbortError') return;
		console.error('External search failed:', error);
		resultsContainer.innerHTML = renderError('Failed to search. Please check your connection.');
	} finally {
		if (activeSearchController === controller) {
			activeSearchController = null;
			if (spinner) spinner.classList.add('hidden');
			safeCreateIcons(resultsContainer);
		}
	}
}

async function performSecondarySearch(source, detailsEl) {
	if (!detailsEl.open) return;

	const resultsContainer = document.getElementById(`secondary-results-${source}`);
	if (resultsContainer && resultsContainer.children.length > 0) return;

	const query = document.getElementById('externalSearchInput')?.value?.trim();
	if (!query) return;

	const spinner = document.getElementById(`secondary-spinner-${source}`);
	if (spinner) spinner.classList.remove('hidden');

	const expectedQuery = query;
	const expectedType = currentSearchType;

	try {
		const response = await fetch(
			`/api/external/search?q=${encodeURIComponent(query)}&type=${encodeURIComponent(currentSearchType)}&source=${encodeURIComponent(source)}`
		);
		const data = await response.json();

		if (
			document.getElementById('externalSearchInput')?.value?.trim() !== expectedQuery
			|| currentSearchType !== expectedType
		) {
			return;
		}

		if (!response.ok) {
			if (resultsContainer) {
				resultsContainer.innerHTML = `<div class="p-3 text-amber-400 text-xs text-center">${escapeHtml(data.message || data.error || 'Search failed')}</div>`;
			}
			return;
		}

		const newResults = data.results || [];
		if (newResults.length === 0) {
			if (resultsContainer) {
				resultsContainer.innerHTML = `<div class="p-3 text-zinc-500 text-xs text-center italic">No additional results found in ${escapeHtml(source.toUpperCase())}</div>`;
			}
		} else {
			currentResults = [...currentResults, ...newResults];
			if (resultsContainer) {
				resultsContainer.innerHTML = '';
				const listWrapper = document.createElement('div');
				listWrapper.className = 'space-y-2 pb-2';
				newResults.forEach((item) => listWrapper.appendChild(createResultItem(item)));
				resultsContainer.appendChild(listWrapper);
			}
		}
	} catch (error) {
		console.error(`Secondary search for ${source} failed:`, error);
		if (resultsContainer) {
			resultsContainer.innerHTML = '<div class="p-3 text-red-400 text-xs text-center">Connection error</div>';
		}
	} finally {
		if (spinner) spinner.classList.add('hidden');
		if (resultsContainer) safeCreateIcons(resultsContainer);
	}
};

function renderSecondarySearchOptions(query) {
	if (!query) return '';

	const regEntry = state.mediaTypeRegistry?.[currentSearchType];
	const candidates = Array.isArray(regEntry?.providers) ? regEntry.providers : [];
	const secondarySources = candidates
		.filter((id) => id !== currentSearchSource && SOURCE_CONFIG[id])
		.map((id) => ({ id, ...getSourceDisplayConfig(id) }));

	if (secondarySources.length === 0) return '';

	return `
		<div class="mt-6 pt-4 border-t border-zinc-800">
			<div class="space-y-3">
				${secondarySources.map((src) => `
					<details class="group/item bg-zinc-900/30 rounded-xl overflow-hidden border border-zinc-800/50"
						ontoggle="window.performSecondarySearch('${escapeAttr(src.id)}', this)">
						<summary class="list-none w-full flex items-center justify-between p-3 hover:bg-zinc-800 transition-colors cursor-pointer select-none">
							<div class="flex items-center gap-2 text-zinc-400 group-hover/item:text-zinc-300">
								<i data-lucide="${src.icon}" class="w-4 h-4"></i>
								<span class="text-xs font-medium">Search in ${escapeHtml(src.name)}</span>
							</div>
							<div class="flex items-center gap-2">
								<div id="secondary-spinner-${escapeAttr(src.id)}" class="hidden animate-spin">
									<i data-lucide="loader-2" class="w-3 h-3 text-indigo-500"></i>
								</div>
								<i data-lucide="chevron-down" class="w-4 h-4 text-zinc-600 group-hover/item:text-zinc-500 transition-transform group-open/item:rotate-180"></i>
							</div>
						</summary>
						<div id="secondary-results-${escapeAttr(src.id)}" class="px-2 empty:hidden border-t border-zinc-800/50"></div>
					</details>
				`).join('')}
			</div>
		</div>
	`;
}

function renderEmptyState() {
	return `
		<div class="flex flex-col items-center justify-center py-12 text-center">
			<div class="p-4 rounded-full bg-zinc-800 mb-4">
				<i data-lucide="globe" class="w-8 h-8 text-zinc-600"></i>
			</div>
			<p class="text-zinc-400 font-medium">Search for media</p>
			<p class="text-zinc-500 text-sm mt-1">Start typing to search external databases</p>
		</div>
	`;
}

function renderNoResults(query) {
	return `
		<div class="flex flex-col items-center justify-center py-12 text-center">
			<div class="p-4 rounded-full bg-zinc-800 mb-4">
				<i data-lucide="search-x" class="w-8 h-8 text-zinc-600"></i>
			</div>
			<p class="text-zinc-400 font-medium">No results found</p>
			<p class="text-zinc-500 text-sm mt-1">Try a different search term for "${escapeHtml(query)}"</p>
		</div>
	`;
}

function renderError(message) {
	return `
		<div class="flex flex-col items-center justify-center py-12 text-center">
			<div class="p-4 rounded-full bg-red-500/20 mb-4">
				<i data-lucide="alert-triangle" class="w-8 h-8 text-red-400"></i>
			</div>
			<p class="text-red-400 font-medium">Search Error</p>
			<p class="text-zinc-500 text-sm mt-1">${escapeHtml(message)}</p>
		</div>
	`;
}

function renderApiKeyMissing(source = 'tmdb', customMessage = '') {
	const cfg = SOURCE_CONFIG[source] || SOURCE_CONFIG.tmdb;
	const label = cfg.keyLabel || `${cfg.name} API Key`;
	const keyUrl = sanitizeUrl(cfg.keyUrl || 'https://www.themoviedb.org/settings/api', '#');
	const desc = customMessage || `To search ${cfg.name}, add your free ${label} in Settings.`;
	return `
		<div class="flex flex-col items-center justify-center py-12 text-center">
			<div class="p-4 rounded-full bg-amber-500/20 mb-4">
				<i data-lucide="key" class="w-8 h-8 text-amber-400"></i>
			</div>
			<p class="text-amber-400 font-medium">${escapeHtml(label)} Required</p>
			<p class="text-zinc-500 text-sm mt-2 max-w-xs">
				${escapeHtml(desc)}
			</p>
			<a href="${escapeAttr(keyUrl)}" target="_blank" rel="noopener noreferrer"
				class="mt-4 px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 rounded-lg text-sm font-medium transition-colors">
				Get API Key →
			</a>
			<p class="text-zinc-600 text-xs mt-3">Then add it in Settings → Other → External API Keys</p>
		</div>
	`;
}

function renderSearchResults(results) {
	const container = document.getElementById('externalSearchResults');
	if (!container) return;

	container.innerHTML = '';
	if (results.length === 0) {
		container.innerHTML = renderEmptyState();
		return;
	}

	const grouped = results.reduce((acc, item) => {
		const src = item.source || 'unknown';
		if (!acc[src]) acc[src] = [];
		acc[src].push(item);
		return acc;
	}, {});

	Object.keys(grouped).forEach((sourceKey) => {
		const items = grouped[sourceKey];
		const config = getSourceDisplayConfig(sourceKey) || { name: 'Unknown', icon: 'help-circle', color: 'text-zinc-500' };

		const groupEl = document.createElement('div');
		groupEl.className = 'mb-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/50';

		const safeSrcKey = escapeAttr(sourceKey);
		const contentId = `group-content-${safeSrcKey}`;
		const chevronId = `chevron-${safeSrcKey}`;

		const header = document.createElement('div');
		header.className = 'flex items-center justify-between p-3 bg-zinc-800/50 cursor-pointer hover:bg-zinc-800 transition-colors select-none';
		header.onclick = () => {
			const contentEl = document.getElementById(contentId);
			const chevron = document.getElementById(chevronId);
			if (!contentEl) return;
			const isHidden = contentEl.classList.toggle('hidden');
			chevron?.classList.toggle('-rotate-90', isHidden);
		};

		header.innerHTML = `
			<div class="flex items-center gap-2">
				<i data-lucide="${config.icon}" class="w-4 h-4 ${config.color}"></i>
				<span class="text-sm font-medium text-zinc-300">${escapeHtml(config.name)}</span>
				<span class="text-xs text-zinc-500 bg-zinc-800 px-2 py-0.5 rounded-full">${items.length}</span>
			</div>
			<i id="${chevronId}" data-lucide="chevron-down" class="w-4 h-4 text-zinc-500 transition-transform"></i>
		`;

		const content = document.createElement('div');
		content.id = contentId;
		content.className = 'divide-y divide-zinc-800/50';
		items.forEach((item) => content.appendChild(createResultItem(item)));

		groupEl.appendChild(header);
		groupEl.appendChild(content);
		container.appendChild(groupEl);
	});

	const secondaryHtml = renderSecondarySearchOptions(document.getElementById('externalSearchInput')?.value || '');
	if (secondaryHtml) {
		container.insertAdjacentHTML('beforeend', secondaryHtml);
	}
	safeCreateIcons(container);
}

function createResultItem(item) {
	const el = document.createElement('div');
	el.className = 'p-3 hover:bg-zinc-800/50 transition-colors cursor-pointer group flex gap-4';
	el.onclick = () => selectExternalResult(item.id, item.source, currentSearchType || document.getElementById('externalSearchType')?.textContent || '');

	const config = getSourceDisplayConfig(item.source) || SOURCE_CONFIG.anilist;
	const year = item.year ? `<span class="text-zinc-500">• ${escapeHtml(item.year)}</span>` : '';
	const itemsLabel = item.episodes ? `${item.episodes} eps` : (item.chapters ? `${item.chapters} ch` : '');
	const meta = itemsLabel ? `<span class="bg-zinc-800 text-zinc-400 px-1.5 py-0.5 rounded text-[10px]">${escapeHtml(itemsLabel)}</span>` : '';

	const safeCoverUrl = item.cover_url ? sanitizeUrl(item.cover_url, '') : '';
	const coverHtml = safeCoverUrl
		? `<img src="${escapeAttr(safeCoverUrl)}" referrerpolicy="no-referrer" alt="${escapeAttr(item.title || '')}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">`
		: '<div class="w-full h-full bg-zinc-800 flex items-center justify-center"><i data-lucide="image-off" class="w-6 h-6 text-zinc-600"></i></div>';

	el.innerHTML = `
		<div class="w-12 h-16 rounded-md overflow-hidden bg-zinc-800 shrink-0 border border-zinc-700/50">
			${coverHtml}
		</div>
		<div class="flex-1 min-w-0 flex flex-col justify-center">
			<h4 class="text-sm font-medium text-zinc-200 group-hover:text-white truncate transition-colors">${escapeHtml(item.title || '')}</h4>
			<div class="flex items-center gap-2 text-xs mt-1">
				<span class="${config.color} font-medium text-[10px]">${escapeHtml(config.name)}</span>
				${year}
				${meta}
			</div>
			${item.original_title ? `<p class="text-[10px] text-zinc-500 truncate mt-0.5">${escapeHtml(item.original_title)}</p>` : ''}
		</div>
		<div class="flex items-center pr-2 opacity-0 group-hover:opacity-100 transition-opacity -translate-x-2 group-hover:translate-x-0 duration-300">
			<i data-lucide="arrow-right" class="w-4 h-4 text-indigo-400"></i>
		</div>
	`;
	return el;
}

/**
 * Selects an external result, fetches full details, and prefills wizard fields.
 */
export async function selectExternalResult(id, source, type) {
	if (state.isSelecting) return;
	state.isSelecting = true;

	showToast('Fetching full details...', 'info');
	const spinner = document.getElementById('externalSearchSpinner');
	spinner?.classList.remove('hidden');

	try {
		const response = await fetch(
			`/api/external/details?id=${encodeURIComponent(id)}&type=${encodeURIComponent(type)}&source=${encodeURIComponent(source)}`
		);
		const data = await response.json();

		if (!response.ok) {
			showToast(data.message || data.error || 'Failed to fetch details', 'error');
			return;
		}

		const details = data.item;
		closeExternalSearchModal();
		await prefillWizardFromExternal(details);

		showToast(`Imported "${details.title}" from ${getSourceDisplayConfig(source, type)?.name || source}`, 'success');
	} catch (error) {
		console.error('Failed to fetch details:', error);
		showToast('Failed to fetch item details', 'error');
	} finally {
		state.isSelecting = false;
		spinner?.classList.add('hidden');
	}
}

async function prefillWizardFromExternal(data) {
	const titleInput = document.getElementById('title');
	if (titleInput && data.title) titleInput.value = data.title;

	const descInput = document.getElementById('description');
	if (descInput && data.description) {
		const parser = new DOMParser();
		const normalized = data.description.replace(/<br\s*\/?>/gi, '\n');
		const textContent = parser.parseFromString(normalized, 'text/html').body.textContent || '';
		descInput.value = textContent.trim();
	}

	const previewImg = document.getElementById('previewImg');
	const placeholder = document.getElementById('previewPlaceholder');
	if (previewImg) delete previewImg.dataset.externalUrl;

	if (data.cover_url && previewImg) {
		const safeCover = sanitizeUrl(data.cover_url, '');
		if (safeCover) {
			previewImg.setAttribute('referrerpolicy', 'no-referrer');
			previewImg.src = safeCover;
			previewImg.classList.remove('hidden');
			placeholder?.classList.add('hidden');
			previewImg.dataset.externalUrl = safeCover;

			if (state.isEditMode && window.processImageUrl) {
				window.processImageUrl(safeCover, `${data.title || 'cover'}.jpg`);
			}
		}
	}

	if (Array.isArray(data.authors) && data.authors.length > 0) {
		if (!state.currentAuthors) state.currentAuthors = [];
		data.authors.forEach((author) => {
			if (author && !state.currentAuthors.includes(author)) {
				state.currentAuthors.push(author);
			}
		});
		window.updateModalTags?.();
	}

	if (Array.isArray(data.studios) && data.studios.length > 0 && currentSearchType === 'Anime') {
		if (!state.currentAuthors) state.currentAuthors = [];
		data.studios.forEach((studio) => {
			if (studio && !state.currentAuthors.includes(studio)) {
				state.currentAuthors.push(studio);
			}
		});
		window.updateModalTags?.();
	}

	if (Array.isArray(data.alternate_titles) && data.alternate_titles.length > 0) {
		if (!state.currentAlternateTitles) state.currentAlternateTitles = [];
		data.alternate_titles.forEach((alt) => {
			if (alt && !state.currentAlternateTitles.includes(alt)) {
				state.currentAlternateTitles.push(alt);
			}
		});
		window.renderAltTitles?.();
	}

	// Collect tags + genres/categories fallback and persist new tags sequentially
	const incomingTags = [];
	if (Array.isArray(data.tags)) incomingTags.push(...data.tags);
	const genresOrCats = Array.isArray(data.genres) && data.genres.length > 0
		? data.genres
		: (Array.isArray(data.categories) ? data.categories : []);
	incomingTags.push(...genresOrCats.slice(0, 5));

	if (incomingTags.length > 0) {
		if (!state.currentTags) state.currentTags = [];
		for (const tag of incomingTags) {
			if (!tag) continue;
			if (!state.allTags[tag]) {
				const color = getRandomPastelHex();
				state.allTags[tag] = { name: tag, color, description: '' };
				try {
					await saveTag(tag, color);
				} catch (err) {
					console.error('Failed to auto-save tag:', tag, err);
				}
			}
			if (!state.currentTags.includes(tag)) {
				state.currentTags.push(tag);
			}
		}
		window.renderGenericTags?.();
	}

	const releaseDateInput = document.getElementById('releaseDate');
	if (releaseDateInput && data.release_date) releaseDateInput.value = data.release_date;

	const releasePrecisionInput = document.getElementById('releaseDatePrecision');
	if (releasePrecisionInput && data.release_date_precision) {
		releasePrecisionInput.value = data.release_date_precision;
	}

	const episodeInput = document.getElementById('episodeCount');
	if (episodeInput && data.episodes) episodeInput.value = data.episodes;

	const chapterInput = document.getElementById('chapterCount');
	if (chapterInput && data.chapters) chapterInput.value = data.chapters;

	const volumeInput = document.getElementById('volumeCount');
	if (volumeInput && data.volumes) volumeInput.value = data.volumes;

	const durationInput = document.getElementById('avgDurationMinutes');
	if (durationInput && data.avg_duration_minutes) durationInput.value = data.avg_duration_minutes;

	const pageInput = document.getElementById('pageCount');
	if (pageInput && data.page_count) {
		pageInput.value = data.page_count;
		pageInput.dispatchEvent(new Event('input', { bubbles: true }));
	}

	if (['Anime', 'Series', 'Podcast'].includes(currentSearchType)) {
		if (!state.currentChildren) state.currentChildren = [];

		if (Array.isArray(data.seasons) && data.seasons.length > 0) {
			data.seasons.forEach((s) => {
				const title = `Season ${s.number}`;
				let season = state.currentChildren.find((c) => c.title.toLowerCase() === title.toLowerCase());
				if (!season) {
					season = { id: crypto.randomUUID(), title, rating: 0 };
					state.currentChildren.push(season);
				}
				season.hasDetails = true;
				if (s.episodes !== undefined && s.episodes !== null) season.episodes = s.episodes;
				if (s.duration !== undefined && s.duration !== null) season.duration = s.duration;
				if (s.release_date) season.release_date = s.release_date;
			});
		} else if (data.episodes || data.avg_duration_minutes) {
			let season1 = state.currentChildren.find((c) => c.title.toLowerCase().startsWith('season 1'));
			if (!season1) {
				season1 = { id: crypto.randomUUID(), title: 'Season 1', rating: 0 };
				state.currentChildren.push(season1);
			}
			season1.hasDetails = true;
			if (data.episodes) season1.episodes = data.episodes;
			if (data.avg_duration_minutes) season1.duration = data.avg_duration_minutes;
		}

		window.renderChildren?.();
	}

	window.triggerDuplicateCheck?.();

	if (currentSearchType === 'Book' && data.page_count && !data.word_count) {
		const wordInput = document.getElementById('wordCount');
		if (wordInput) {
			wordInput.value = data.page_count * 250;
			const overrideCheck = document.getElementById('overrideTotals');
			if (overrideCheck && !overrideCheck.checked) {
				overrideCheck.checked = true;
				window.toggleTotalsOverride?.(true);
			}
		}
	}

	if (data.external_link) {
		if (!state.currentLinks) state.currentLinks = [];
		const srcKey = String(data.source || '').toLowerCase();
		const sourceName = getSourceDisplayConfig(srcKey)?.name || 'External';

		state.currentLinks.push({ label: sourceName, url: data.external_link });
		window.renderLinks?.();
	}
}

window.openExternalSearchModal = openExternalSearchModal;
window.closeExternalSearchModal = closeExternalSearchModal;
window.handleExternalSearchInput = handleExternalSearchInput;
window.selectExternalResult = selectExternalResult;
window.performSecondarySearch = performSecondarySearch;
