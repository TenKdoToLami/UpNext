/**
 * @fileoverview Statistics calculation engine for UpNext.
 * Computes distribution counts, timeframe filtering, pre-timeframe baselines,
 * progress parsing, and estimated consumption durations.
 * @module stats/stats_calc
 */

import { state } from '../state.js';
import { isMediaTypeEnabled } from '../constants.js';
import { formatLocalIsoDate, parseLocalDate } from '../format_utils.js';

/**
 * Parses a date or timestamp into a Date object without unintended UTC shifts on plain YYYY-MM-DD strings.
 * @param {string|null|undefined} raw
 * @returns {Date|null}
 */
export function parseTimelineDate(raw) {
	if (!raw || typeof raw !== 'string') return null;
	if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
		return parseLocalDate(raw.trim());
	}
	const d = new Date(raw);
	return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Returns YYYY-MM-DD local ISO key for a timeline date string.
 * @param {string|null|undefined} raw
 * @returns {string|null}
 */
export function toTimelineIsoDay(raw) {
	const d = parseTimelineDate(raw);
	return d ? formatLocalIsoDate(d) : null;
}

/**
 * Returns the prioritized timeline date string for an item.
 * Uses the last status/progress/repeat change, so plain metadata edits (which only bump
 * ``updatedAt``) do not make an old item look recent.
 * @param {Object} item
 * @returns {string|null}
 */
export function getItemTimelineDate(item) {
	if (item.completedAt && ['Completed', 'Anticipating'].includes(item.status)) {
		return item.completedAt;
	}
	return item.lastActivityAt || item.updatedAt || item.createdAt || null;
}

/**
 * Resolves the inclusive start Date for a given timeframe filter.
 * @param {string} timeframe
 * @param {string|null} [customStart]
 * @returns {Date|null}
 */
export function getTimeframeStartDate(timeframe, customStart = state.statsCustomStart) {
	if (!timeframe || timeframe === 'all') return null;
	const now = new Date();

	switch (timeframe) {
		case 'ytd':
			return new Date(now.getFullYear(), 0, 1);
		case '1y': {
			const d = new Date(now);
			d.setFullYear(now.getFullYear() - 1);
			d.setHours(0, 0, 0, 0);
			return d;
		}
		case '2y': {
			const d = new Date(now);
			d.setFullYear(now.getFullYear() - 2);
			d.setHours(0, 0, 0, 0);
			return d;
		}
		case '2ytd':
			return new Date(now.getFullYear() - 1, 0, 1);
		case '5y': {
			const d = new Date(now);
			d.setFullYear(now.getFullYear() - 5);
			d.setHours(0, 0, 0, 0);
			return d;
		}
		case '10y': {
			const d = new Date(now);
			d.setFullYear(now.getFullYear() - 10);
			d.setHours(0, 0, 0, 0);
			return d;
		}
		case 'custom':
			return customStart ? parseTimelineDate(customStart) : null;
		default:
			return null;
	}
}

/**
 * Resolves the inclusive end Date for custom timeframe filtering.
 * @param {string} timeframe
 * @param {string|null} [customEnd]
 * @returns {Date|null}
 */
export function getTimeframeEndDate(timeframe, customEnd = state.statsCustomEnd) {
	if (timeframe !== 'custom' || !customEnd) return null;
	const end = parseTimelineDate(customEnd);
	if (end) end.setHours(23, 59, 59, 999);
	return end;
}

/**
 * Determines whether an item falls inside the active timeframe.
 * @param {Object} item
 * @param {string} timeframe
 * @returns {boolean}
 */
export function isItemInTimeframe(item, timeframe) {
	if (!timeframe || timeframe === 'all') return true;
	const itemDate = parseTimelineDate(getItemTimelineDate(item));
	if (!itemDate) return false;

	const start = getTimeframeStartDate(timeframe);
	const end = getTimeframeEndDate(timeframe);

	if (start && itemDate < start) return false;
	if (end && itemDate > end) return false;
	return true;
}

/**
 * Parses progress strings like "Ep 12", "Ch. 5", or "15/24".
 * @param {string} str
 * @returns {number}
 */
export function parseProgressValue(str) {
	if (!str || typeof str !== 'string') return 0;

	const slashMatch = str.match(/(\d+)\s*\/\s*\d+/);
	if (slashMatch) return parseInt(slashMatch[1], 10);

	const prefixMatch = str.match(/(?:ep|episode|ch|chapter|v|vol|volume|p|page|part|#)\s*(\d+)/gi);
	if (prefixMatch) {
		const lastMatch = prefixMatch[prefixMatch.length - 1];
		const num = lastMatch.match(/\d+/);
		if (num) return parseInt(num[0], 10);
	}

	const allNums = str.match(/\d+/g);
	if (allNums) {
		if (allNums.length > 1) {
			const nonYear = allNums.find((n) => {
				const v = parseInt(n, 10);
				return v < 1900 || v > 2100;
			});
			if (nonYear) return parseInt(nonYear, 10);
		}
		const firstVal = parseInt(allNums[0], 10);
		if (firstVal >= 1900 && firstVal <= 2100 && str.toLowerCase().includes('started')) return 0;
		return firstVal;
	}

	return 0;
}

/**
 * Calculates estimated minutes spent on a single item.
 * @param {Object} item
 * @param {boolean} [strict=false]
 * @returns {number}
 */
export function getItemConsumedMinutes(item, strict = false) {
	if (!['Completed', 'Anticipating', 'Reading/Watching'].includes(item.status)) return 0;

	const type = item.type;
	const isCompleted = item.status === 'Completed';
	const rereads = parseInt(item.rereadCount || 0, 10) || 0;
	const multiplier = 1 + rereads;
	const progress = parseProgressValue(item.progress);

	const DEFAULT_ANIME_DUR = 24;
	const DEFAULT_MANGA_MINS_PER_CH = 5;
	const DEFAULT_MOVIE_DUR = 100;
	const DEFAULT_WORDS_PER_MIN = 250;

	if (['Anime', 'Series', 'Podcast'].includes(type)) {
		const totalEp = item.episodeCount || 12;
		let count = isCompleted ? totalEp : progress;
		if (item.episodeCount && count > item.episodeCount) count = item.episodeCount;

		const explicitDur = item.avgDurationMinutes;
		const hasExplicitData = explicitDur && explicitDur > 0;
		const hasCountData = isCompleted ? Boolean(item.episodeCount) : count > 0;
		if (strict && (!hasExplicitData || !hasCountData)) return 0;

		const dur = hasExplicitData ? explicitDur : (type === 'Podcast' ? 45 : DEFAULT_ANIME_DUR);
		return count * dur * multiplier;
	}

	if (['Game', 'Visual Novel', 'Board Game'].includes(type)) {
		const explicitDur = item.avgDurationMinutes;
		if (strict && !explicitDur) return 0;
		return explicitDur && explicitDur > 0 ? explicitDur * multiplier : 0;
	}

	if (type === 'Audiobook') {
		const explicitDur = item.avgDurationMinutes;
		if (!explicitDur || explicitDur <= 0) return 0;
		if (isCompleted || item.status === 'Anticipating') {
			return explicitDur * multiplier;
		}
		if (progress > 0 && item.chapterCount && item.chapterCount > 0) {
			const ratio = Math.min(1, progress / item.chapterCount);
			return explicitDur * ratio * multiplier;
		}
		return 0;
	}

	if (type === 'Manga') {
		const totalCh = item.chapterCount || 60;
		let count = isCompleted ? totalCh : progress;
		if (item.chapterCount && count > item.chapterCount) count = item.chapterCount;

		const hasCountData = isCompleted ? Boolean(item.chapterCount) : count > 0;
		if (strict && !hasCountData) return 0;
		return count * DEFAULT_MANGA_MINS_PER_CH * multiplier;
	}

	if (type === 'Book') {
		const MAX_BOOK_MINS = 20000;
		let mins = 0;
		const hasWordData = item.wordCount && item.wordCount > 100;

		if (strict && !hasWordData) return 0;

		if (isCompleted) {
			mins = hasWordData ? (item.wordCount / DEFAULT_WORDS_PER_MIN) : (100000 / DEFAULT_WORDS_PER_MIN);
		} else if (item.status === 'Anticipating' && hasWordData) {
			mins = item.wordCount / DEFAULT_WORDS_PER_MIN;
		} else if (progress > 0 && item.pageCount && item.pageCount > 0 && hasWordData) {
			const ratio = Math.min(1, progress / item.pageCount);
			mins = (item.wordCount * ratio) / DEFAULT_WORDS_PER_MIN;
		}

		return Math.min(mins, MAX_BOOK_MINS) * multiplier;
	}

	if (type === 'Movie') {
		if (!isCompleted && item.status !== 'Anticipating') return 0;
		const explicitDur = item.avgDurationMinutes;
		if (strict && !explicitDur) return 0;
		const dur = explicitDur || (isCompleted ? DEFAULT_MOVIE_DUR : 0);
		return dur * multiplier;
	}

	return 0;
}

/**
 * Formats minutes into concise human-readable text (e.g. "1d 12h").
 * @param {number} totalMins
 * @returns {string}
 */
export function formatMinutes(totalMins) {
	if (!totalMins || totalMins <= 0) return '0m';

	const minsInDay = 1440;
	const minsInHour = 60;
	const days = Math.floor(totalMins / minsInDay);
	const hours = Math.floor((totalMins % minsInDay) / minsInHour);
	const mins = Math.round(totalMins % minsInHour);

	const parts = [];
	if (days > 0) parts.push(`${days}d`);
	if (hours > 0) parts.push(`${hours}h`);
	if (mins > 0 || parts.length === 0) parts.push(`${mins}m`);
	return parts.slice(0, 2).join(' ');
}

/**
 * Calculates library statistics respecting type filters, visibility, disabled settings, and timeframe.
 * Returns both ``baseItems`` (pre-timeframe) and ``filteredItems`` (within timeframe).
 * @param {Array<string>} activeMediaTypes
 * @returns {Object}
 */
export function calculateStats(activeMediaTypes) {
	const disabledStatuses = state.appSettings?.disabledStatuses || [];

	const baseItems = (state.items || []).filter((item) => {
		if (!activeMediaTypes.includes(item.type)) return false;
		if (!isMediaTypeEnabled(item.type, state.appSettings)) return false;
		if (disabledStatuses.includes(item.status)) return false;
		if (state.filterHiddenOnly) {
			if (!item.isHidden) return false;
		} else if (!state.isHidden && item.isHidden) {
			return false;
		}
		return true;
	});

	const filteredItems = baseItems.filter((item) => isItemInTimeframe(item, state.activeTimeframe));

	const typeCounts = {};
	const statusCounts = {};
	const ratingCounts = { Bad: 0, Ok: 0, Good: 0, Masterpiece: 0 };
	const consumedByType = {};
	const consumedByTypeStrict = {};
	const consumedByStatus = {};

	let totalMinutes = 0;
	let totalMinutesStrict = 0;
	let completedItems = 0;
	let totalRatings = 0;
	let ratedCount = 0;

	filteredItems.forEach((item) => {
		typeCounts[item.type] = (typeCounts[item.type] || 0) + 1;
		statusCounts[item.status] = (statusCounts[item.status] || 0) + 1;
		if (item.status === 'Completed') completedItems++;

		if (item.rating && item.rating > 0) {
			const r = Number(item.rating);
			let bucket = 'Ok';
			if (r <= 1) bucket = 'Bad';
			else if (r === 2) bucket = 'Ok';
			else if (r === 3) bucket = 'Good';
			else bucket = 'Masterpiece';

			ratingCounts[bucket]++;
			totalRatings += r;
			ratedCount++;
		}

		const minsNormal = getItemConsumedMinutes(item, false);
		if (minsNormal > 0) {
			totalMinutes += minsNormal;
			consumedByType[item.type] = (consumedByType[item.type] || 0) + minsNormal;
			consumedByStatus[item.status] = (consumedByStatus[item.status] || 0) + minsNormal;
		}

		const minsStrict = getItemConsumedMinutes(item, true);
		if (minsStrict > 0) {
			totalMinutesStrict += minsStrict;
			consumedByTypeStrict[item.type] = (consumedByTypeStrict[item.type] || 0) + minsStrict;
		}
	});

	const avgRating = ratedCount > 0 ? (totalRatings / ratedCount).toFixed(1) : '0.0';

	return {
		baseItems,
		filteredItems,
		typeCounts,
		statusCounts,
		ratingCounts,
		totalItems: filteredItems.length,
		completedItems,
		avgRating,
		totalMinutes,
		consumedByType,
		consumedByStatus,
		totalMinutesStrict,
		consumedByTypeStrict
	};
}
