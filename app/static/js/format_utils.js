/**
 * @fileoverview Shared formatting and local-date utilities.
 * @module format_utils
 */

import { escapeHtml } from './dom_utils.js';

/**
 * Formats a duration in minutes into a concise ``Xh Ym`` string.
 * @param {number} minutes
 * @returns {string}
 */
export function formatDuration(minutes) {
	if (!minutes || minutes <= 0) return '';
	const h = Math.floor(minutes / 60);
	const m = Math.round(minutes % 60);
	if (h > 0 && m > 0) return `${h}h ${m}m`;
	if (h > 0) return `${h}h`;
	return `${m}m`;
}

/**
 * Parses a ``YYYY-MM-DD`` date string in local time to prevent UTC day-shift bugs.
 * @param {string} isoDateStr
 * @returns {Date|null}
 */
export function parseLocalDate(isoDateStr) {
	if (!isoDateStr || typeof isoDateStr !== 'string') return null;
	const datePart = isoDateStr.split('T')[0];
	const parts = datePart.split('-').map((n) => Number.parseInt(n, 10));
	if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
	const [year, month, day] = parts;
	return new Date(year, month - 1, day);
}

/**
 * Formats a Date object as ``YYYY-MM-DD`` in local time.
 * @param {Date} [dateObj]
 * @returns {string}
 */
export function formatLocalIsoDate(dateObj = new Date()) {
	const y = dateObj.getFullYear();
	const m = String(dateObj.getMonth() + 1).padStart(2, '0');
	const d = String(dateObj.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

/**
 * Formats an ISO date string or Date object into a localized string without UTC shift.
 * Respects optional ``precision`` (``"year"``, ``"month"``, ``"day"``) so partial dates
 * do not display synthetic Jan 1 / 1st-of-month days.
 * @param {string|Date} dateOrStr
 * @param {Intl.DateTimeFormatOptions} [options]
 * @param {string} [precision]
 * @returns {string}
 */
export function formatDisplayDate(dateOrStr, options, precision = '') {
	if (!dateOrStr) return '';
	const parsed = typeof dateOrStr === 'string' ? parseLocalDate(dateOrStr) : dateOrStr;
	if (parsed && !Number.isNaN(parsed.getTime())) {
		if (precision === 'year') {
			return String(parsed.getFullYear());
		}
		if (precision === 'month') {
			return parsed.toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
		}
		return parsed.toLocaleDateString(options ? 'en-US' : undefined, options);
	}
	return escapeHtml(String(dateOrStr));
}

/**
 * Renders the technical stats badges bar for list cards and the detail modal.
 * @param {Object} item
 * @param {Function} isFieldVisibleFn
 * @returns {string}
 */
export function renderTechStatsBar(item, isFieldVisibleFn) {
	if (typeof isFieldVisibleFn === 'function' && !isFieldVisibleFn('technical_stats')) {
		return '';
	}

	const badges = [];
	const badgeCls =
		'px-2.5 py-1 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-bold text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5';

	if (item.episodeCount) {
		badges.push(`<span class="${badgeCls}"><i data-lucide="tv" class="w-3.5 h-3.5 text-indigo-400"></i> ${escapeHtml(item.episodeCount)} eps</span>`);
	}
	if (item.volumeCount) {
		const labelMap = {
			Anime: 'seasons',
			Series: 'seasons',
			Podcast: 'seasons',
			Audiobook: 'parts',
			Game: 'DLCs',
			'Visual Novel': 'routes',
			'Board Game': 'expansions'
		};
		const label = labelMap[item.type] || 'vols';
		badges.push(`<span class="${badgeCls}"><i data-lucide="layers" class="w-3.5 h-3.5 text-cyan-400"></i> ${escapeHtml(item.volumeCount)} ${label}</span>`);
	}
	if (item.chapterCount) {
		badges.push(`<span class="${badgeCls}"><i data-lucide="book-open" class="w-3.5 h-3.5 text-pink-400"></i> ${escapeHtml(item.chapterCount)} ch</span>`);
	}
	if (item.pageCount) {
		badges.push(`<span class="${badgeCls}"><i data-lucide="file-text" class="w-3.5 h-3.5 text-blue-400"></i> ${escapeHtml(Number(item.pageCount).toLocaleString())} pages</span>`);
	}
	if (item.wordCount) {
		badges.push(`<span class="${badgeCls}"><i data-lucide="type" class="w-3.5 h-3.5 text-blue-400"></i> ${escapeHtml(Number(item.wordCount).toLocaleString())} words</span>`);
	}
	if (item.avgDurationMinutes) {
		const isEpisodic = ['Anime', 'Series', 'Podcast'].includes(item.type);
		const totalMins = isEpisodic && item.episodeCount
			? item.episodeCount * item.avgDurationMinutes
			: item.avgDurationMinutes;
		const durStr = isEpisodic && item.episodeCount
			? `${item.avgDurationMinutes}m/ep (${formatDuration(totalMins)})`
			: formatDuration(totalMins);
		badges.push(`<span class="${badgeCls}"><i data-lucide="clock" class="w-3.5 h-3.5 text-amber-400"></i> ${escapeHtml(durStr)}</span>`);
	}

	if (badges.length === 0) return '';
	return `<div class="flex flex-wrap gap-2 mt-2 mb-1">${badges.join('')}</div>`;
}
