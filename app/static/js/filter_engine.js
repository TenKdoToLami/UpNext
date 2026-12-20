/**
 * @fileoverview Pure filtering, sorting, and grouping engine shared by grid and detail navigation.
 * @module filter_engine
 */

import { MEDIA_TYPES, STATUS_TYPES } from './constants.js';

/**
 * Returns enabled media types factoring in user settings.
 * @param {Object} appState
 * @returns {string[]}
 */
export function getEnabledTypes(appState) {
	const disabled = appState?.appSettings?.disabledTypes || [];
	return MEDIA_TYPES.filter((t) => !disabled.includes(t));
}

/**
 * Returns enabled statuses factoring in user settings.
 * @param {Object} appState
 * @returns {string[]}
 */
export function getEnabledStatuses(appState) {
	const disabled = appState?.appSettings?.disabledStatuses || [];
	return STATUS_TYPES.filter((s) => !disabled.includes(s));
}

export const FILTER_PREFIX_REGEX = /(series|collection|universe|author|tags?|type|status)=(?:"([^"]+)"|([^"\s]+))/gi;

/**
 * Returns the filter prefix tokens found inside ``rawQuery``.
 * @param {string} rawQuery
 * @returns {string[]}
 */
export function extractFilterPrefixes(rawQuery) {
	return String(rawQuery || '').match(FILTER_PREFIX_REGEX) || [];
}

/**
 * Removes filter prefix tokens from ``rawQuery``, leaving only free-text search terms.
 * @param {string} rawQuery
 * @returns {string}
 */
export function stripFilterPrefixes(rawQuery) {
	return String(rawQuery || '').replace(FILTER_PREFIX_REGEX, '').trim();
}

function parseSearchQuery(rawQuery) {
	const raw = String(rawQuery || '').trim();
	const prefixes = {
		series: [],
		universe: [],
		author: [],
		tag: [],
		type: [],
		status: []
	};

	let remainder = raw;
	remainder = remainder.replace(FILTER_PREFIX_REGEX, (_match, rawKey, quoted, unquoted) => {
		const rawLower = rawKey.toLowerCase();
		const key = rawLower === 'collection' ? 'series' : (rawLower === 'tags' ? 'tag' : rawLower);
		const value = (quoted || unquoted || '').trim().toLowerCase();
		if (value && prefixes[key]) {
			prefixes[key].push(value);
		}
		return '';
	});

	return {
		prefixes,
		freeText: remainder.trim().toLowerCase()
	};
}

/**
 * Filters and sorts library items consistently for both Grid/List and Detail navigation.
 * @param {Array<Object>} items
 * @param {Object} appState
 * @param {string} [searchQuery]
 * @param {boolean} [includeFreeText]
 * @returns {Array<Object>}
 */
export function filterAndSortItems(items, appState, searchQuery = '', includeFreeText = true) {
	const disabledTypes = appState?.appSettings?.disabledTypes || [];
	const disabledStatuses = appState?.appSettings?.disabledStatuses || [];
	const parsed = parseSearchQuery(searchQuery);

	const filtered = (items || []).filter((item) => {
		if (!appState.isHidden && item.isHidden) return false;
		if (appState.filterHiddenOnly && !item.isHidden) return false;

		if (disabledTypes.includes(item.type)) return false;
		if (disabledStatuses.includes(item.status)) return false;

		if (
			appState.filterTypes &&
			!appState.filterTypes.includes('All') &&
			!appState.filterTypes.includes(item.type)
		) {
			return false;
		}

		if (
			appState.filterStatuses &&
			!appState.filterStatuses.includes('All') &&
			!appState.filterStatuses.includes(item.status)
		) {
			return false;
		}

		if (appState.filterRatings && appState.filterRatings.length > 0) {
			if (!appState.filterRatings.includes(item.rating)) return false;
		}

		for (const val of parsed.prefixes.type) {
			if (!String(item.type || '').toLowerCase().includes(val)) return false;
		}
		for (const val of parsed.prefixes.status) {
			if (!String(item.status || '').toLowerCase().includes(val)) return false;
		}
		for (const val of parsed.prefixes.series) {
			if (!String(item.series || '').toLowerCase().includes(val)) return false;
		}
		for (const val of parsed.prefixes.universe) {
			if (!String(item.universe || '').toLowerCase().includes(val)) return false;
		}
		for (const val of parsed.prefixes.author) {
			const authors = item.authors || [];
			if (!authors.some((a) => String(a).toLowerCase().includes(val))) return false;
		}
		for (const val of parsed.prefixes.tag) {
			const tags = item.tags || [];
			if (!tags.some((t) => String(t).toLowerCase().includes(val))) return false;
		}

		if (includeFreeText && parsed.freeText) {
			const q = parsed.freeText;
			const matchTitle = String(item.title || '').toLowerCase().includes(q);
			const matchAlt = (item.alternateTitles || []).some((t) => String(t).toLowerCase().includes(q));
			const matchAbbr = (item.abbreviations || []).some((a) => String(a).toLowerCase().includes(q));
			const matchAuthor = (item.authors || []).some((a) => String(a).toLowerCase().includes(q));
			const matchSeries = String(item.series || '').toLowerCase().includes(q);
			const matchUniverse = String(item.universe || '').toLowerCase().includes(q);
			const matchTags = (item.tags || []).some((t) => String(t).toLowerCase().includes(q));
			if (!matchTitle && !matchAlt && !matchAbbr && !matchAuthor && !matchSeries && !matchUniverse && !matchTags) {
				return false;
			}
		}

		return true;
	});

	const sortField = appState.sortBy || 'updatedAt';
	const sortDir = appState.sortOrder === 'asc' ? 1 : -1;

	return filtered.sort((a, b) => {
		if (sortField === 'updatedAt') {
			const dateA = a.updatedAt || '';
			const dateB = b.updatedAt || '';
			if (dateA === dateB) return 0;
			return dateA < dateB ? -1 * sortDir : 1 * sortDir;
		}

		const valA = String(a[sortField] || '');
		const valB = String(b[sortField] || '');

		if (!valA && valB) return 1;
		if (valA && !valB) return -1;
		if (!valA && !valB) return String(a.title || '').localeCompare(String(b.title || ''));

		const cmp = valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' });
		if (cmp !== 0) return cmp * sortDir;

		if (sortField === 'series') {
			const numA = parseFloat(a.seriesNumber) || 0;
			const numB = parseFloat(b.seriesNumber) || 0;
			if (numA !== numB) return numA - numB;
		}

		return String(a.title || '').localeCompare(String(b.title || ''));
	});
}

const ALL_GROUP_TYPES = ['Author/Studio', 'Series', 'Universe', 'Tag'];

/**
 * Aggregates filtered items into Author/Series/Universe/Tag groups for Group View mode.
 * Collects up to 4 unique item cover URLs and item counts per group.
 * @param {Array<Object>} items
 * @param {Object} appState
 * @param {string} [searchQuery]
 * @returns {Array<Object>}
 */
export function groupItems(items, appState, searchQuery = '') {
	const parsed = parseSearchQuery(searchQuery);
	const matchedItems = filterAndSortItems(items, appState, searchQuery, false);

	const selectedGroupTypes =
		Array.isArray(appState.filterGroupTypes) &&
		appState.filterGroupTypes.length > 0 &&
		!appState.filterGroupTypes.includes('All')
			? appState.filterGroupTypes
			: ALL_GROUP_TYPES;

	const groupMap = new Map();
	const addGroupItem = (groupType, rawName, item) => {
		if (!selectedGroupTypes.includes(groupType)) return;
		const trimmedName = String(rawName || '').trim();
		if (!trimmedName) return;

		const normKey = trimmedName.toLowerCase();
		let entry = groupMap.get(normKey);
		if (!entry) {
			entry = {
				name: trimmedName,
				types: new Set(),
				itemIds: new Set(),
				items: [],
				covers: [],
				latestUpdatedAt: ''
			};
			groupMap.set(normKey, entry);
		}
		entry.types.add(groupType);
		if (!entry.itemIds.has(item.id)) {
			entry.itemIds.add(item.id);
			entry.items.push(item);
			if (item.coverUrl && entry.covers.length < 4 && !entry.covers.includes(item.coverUrl)) {
				entry.covers.push(item.coverUrl);
			}
			if ((item.updatedAt || '') > entry.latestUpdatedAt) {
				entry.latestUpdatedAt = item.updatedAt || '';
			}
		}
	};

	matchedItems.forEach((item) => {
		const authors = Array.isArray(item.authors) ? item.authors : (item.author ? [item.author] : []);
		authors.forEach((a) => addGroupItem('Author/Studio', a, item));
		addGroupItem('Series', item.series, item);
		addGroupItem('Universe', item.universe, item);
		(Array.isArray(item.tags) ? item.tags : []).forEach((t) => addGroupItem('Tag', t, item));
	});

	let groups = Array.from(groupMap.values()).map((entry) => ({
		name: entry.name,
		type: Array.from(entry.types).join(' \u2022 '),
		count: entry.items.length,
		covers: entry.covers,
		items: entry.items,
		latestUpdatedAt: entry.latestUpdatedAt
	}));

	if (parsed.freeText) {
		groups = groups.filter((g) => g.name.toLowerCase().includes(parsed.freeText));
	}

	const dir = appState.sortOrder === 'asc' ? 1 : -1;
	const sortBy = appState.sortBy || 'updatedAt';
	const avgRating = (group) => {
		const rated = group.items.map((i) => Number(i.rating) || 0).filter((r) => r > 0);
		return rated.length ? rated.reduce((s, r) => s + r, 0) / rated.length : 0;
	};

	groups.sort((a, b) => {
		if (sortBy === 'title' || sortBy === 'series' || sortBy === 'universe' || sortBy === 'author') {
			return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dir;
		}
		if (sortBy === 'rating') {
			const ratingDiff = (avgRating(a) - avgRating(b)) * dir;
			if (ratingDiff !== 0) return ratingDiff;
		} else if (sortBy === 'updatedAt') {
			if (a.latestUpdatedAt !== b.latestUpdatedAt) {
				return (a.latestUpdatedAt < b.latestUpdatedAt ? -1 : 1) * dir;
			}
		}
		if (a.count !== b.count) return (b.count - a.count);
		return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
	});

	return groups;
}
