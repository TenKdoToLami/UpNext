/**
 * @fileoverview Calendar state, static Tailwind color maps, and release data fetching.
 * @module calendar/calendar_state
 */

import { formatDisplayDate, formatLocalIsoDate } from '../format_utils.js';

export const calendarState = {
	currentYear: new Date().getFullYear(),
	currentMonth: new Date().getMonth(),
	currentView: 'month', // 'month' | 'upcoming'
	releases: [],
	pickerYear: new Date().getFullYear(),
	selectedDay: null,
	selectedMediaItem: null,
	searchTimeout: null,
	currentEditingId: null,
	currentEditingTracked: true,
	upcomingOffset: 0,
	upcomingHasMore: true,
	upcomingLoading: false
};

/**
 * Static Tailwind class bundles per media type so JIT scanning includes every class.
 */
export const TYPE_THEME_CLASSES = {
	Anime: {
		bg: 'bg-violet-500',
		border: 'border-violet-500',
		text: 'text-violet-500',
		badgeBox: 'bg-violet-50 dark:bg-violet-500/10 border-violet-200 dark:border-violet-500/20',
		badgeIcon: 'text-violet-500/70 dark:text-violet-400/70',
		badgeText: 'text-violet-700 dark:text-violet-300',
		cardFrame: 'from-violet-500/80 via-violet-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-violet-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-violet-500/50 [&.is-expanded]:border-transparent'
	},
	Manga: {
		bg: 'bg-pink-500',
		border: 'border-pink-500',
		text: 'text-pink-500',
		badgeBox: 'bg-pink-50 dark:bg-pink-500/10 border-pink-200 dark:border-pink-500/20',
		badgeIcon: 'text-pink-500/70 dark:text-pink-400/70',
		badgeText: 'text-pink-700 dark:text-pink-300',
		cardFrame: 'from-pink-500/80 via-pink-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-pink-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-pink-500/50 [&.is-expanded]:border-transparent'
	},
	Book: {
		bg: 'bg-blue-500',
		border: 'border-blue-500',
		text: 'text-blue-500',
		badgeBox: 'bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/20',
		badgeIcon: 'text-blue-500/70 dark:text-blue-400/70',
		badgeText: 'text-blue-700 dark:text-blue-300',
		cardFrame: 'from-blue-500/80 via-blue-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-blue-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-blue-500/50 [&.is-expanded]:border-transparent'
	},
	Movie: {
		bg: 'bg-red-500',
		border: 'border-red-500',
		text: 'text-red-500',
		badgeBox: 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/20',
		badgeIcon: 'text-red-500/70 dark:text-red-400/70',
		badgeText: 'text-red-700 dark:text-red-300',
		cardFrame: 'from-red-500/80 via-red-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-red-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-red-500/50 [&.is-expanded]:border-transparent'
	},
	Series: {
		bg: 'bg-amber-500',
		border: 'border-amber-500',
		text: 'text-amber-500',
		badgeBox: 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/20',
		badgeIcon: 'text-amber-500/70 dark:text-amber-400/70',
		badgeText: 'text-amber-700 dark:text-amber-300',
		cardFrame: 'from-amber-500/80 via-amber-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-amber-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-amber-500/50 [&.is-expanded]:border-transparent'
	},
	Game: {
		bg: 'bg-emerald-500',
		border: 'border-emerald-500',
		text: 'text-emerald-500',
		badgeBox: 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20',
		badgeIcon: 'text-emerald-500/70 dark:text-emerald-400/70',
		badgeText: 'text-emerald-700 dark:text-emerald-300',
		cardFrame: 'from-emerald-500/80 via-emerald-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-emerald-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-emerald-500/50 [&.is-expanded]:border-transparent'
	},
	'Visual Novel': {
		bg: 'bg-cyan-500',
		border: 'border-cyan-500',
		text: 'text-cyan-500',
		badgeBox: 'bg-cyan-50 dark:bg-cyan-500/10 border-cyan-200 dark:border-cyan-500/20',
		badgeIcon: 'text-cyan-500/70 dark:text-cyan-400/70',
		badgeText: 'text-cyan-700 dark:text-cyan-300',
		cardFrame: 'from-cyan-500/80 via-cyan-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-cyan-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-cyan-500/50 [&.is-expanded]:border-transparent'
	},
	'Board Game': {
		bg: 'bg-orange-500',
		border: 'border-orange-500',
		text: 'text-orange-500',
		badgeBox: 'bg-orange-50 dark:bg-orange-500/10 border-orange-200 dark:border-orange-500/20',
		badgeIcon: 'text-orange-500/70 dark:text-orange-400/70',
		badgeText: 'text-orange-700 dark:text-orange-300',
		cardFrame: 'from-orange-500/80 via-orange-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-orange-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-orange-500/50 [&.is-expanded]:border-transparent'
	},
	Podcast: {
		bg: 'bg-indigo-500',
		border: 'border-indigo-500',
		text: 'text-indigo-500',
		badgeBox: 'bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/20',
		badgeIcon: 'text-indigo-500/70 dark:text-indigo-400/70',
		badgeText: 'text-indigo-700 dark:text-indigo-300',
		cardFrame: 'from-indigo-500/80 via-indigo-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-indigo-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-indigo-500/50 [&.is-expanded]:border-transparent'
	},
	Audiobook: {
		bg: 'bg-teal-500',
		border: 'border-teal-500',
		text: 'text-teal-500',
		badgeBox: 'bg-teal-50 dark:bg-teal-500/10 border-teal-200 dark:border-teal-500/20',
		badgeIcon: 'text-teal-500/70 dark:text-teal-400/70',
		badgeText: 'text-teal-700 dark:text-teal-300',
		cardFrame: 'from-teal-500/80 via-teal-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-teal-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-teal-500/50 [&.is-expanded]:border-transparent'
	},
	Other: {
		bg: 'bg-emerald-500',
		border: 'border-emerald-500',
		text: 'text-emerald-500',
		badgeBox: 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20',
		badgeIcon: 'text-emerald-500/70 dark:text-emerald-400/70',
		badgeText: 'text-emerald-700 dark:text-emerald-300',
		cardFrame: 'from-emerald-500/80 via-emerald-500/20 to-transparent',
		expanded: '[&.is-expanded]:bg-gradient-to-br [&.is-expanded]:from-emerald-500/10 [&.is-expanded]:via-transparent [&.is-expanded]:to-transparent [&.is-expanded]:ring-2 [&.is-expanded]:ring-emerald-500/50 [&.is-expanded]:border-transparent'
	}
};

export function getTypeTheme(type) {
	return TYPE_THEME_CLASSES[type] || TYPE_THEME_CLASSES.Other;
}

export function formatDateString(year, month, day) {
	return formatLocalIsoDate(new Date(year, month, day));
}

export function formatCalendarDisplayDate(dateOrStr) {
	return formatDisplayDate(dateOrStr, {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		year: 'numeric'
	});
}

export function getReleasesForDate(dateStr) {
	return calendarState.releases
		.filter((r) => r.date === dateStr)
		.sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));
}

let _monthFetchController = null;
let _upcomingFetchController = null;

/**
 * Loads releases visible around the currently selected month.
 * @returns {Promise<Array>}
 */
export async function loadReleasesForMonth() {
	if (_monthFetchController) _monthFetchController.abort();
	const controller = new AbortController();
	_monthFetchController = controller;

	const year = calendarState.currentYear;
	const month = calendarState.currentMonth;

	const firstDay = new Date(year, month, 1);
	const lastDay = new Date(year, month + 1, 0);

	const from = new Date(firstDay);
	from.setDate(from.getDate() - 7);
	const to = new Date(lastDay);
	to.setDate(to.getDate() + 7);

	const fromStr = formatLocalIsoDate(from);
	const toStr = formatLocalIsoDate(to);

	const timeoutId = setTimeout(() => controller.abort(), 5000);

	try {
		const response = await fetch(`/api/releases?from=${fromStr}&to=${toStr}&t=${Date.now()}`, {
			signal: controller.signal
		});
		if (_monthFetchController !== controller) return calendarState.releases;
		if (response.ok) {
			calendarState.releases = await response.json();
		} else {
			console.error('Failed to load month releases:', response.status);
			calendarState.releases = [];
		}
	} catch (error) {
		if (error.name === 'AbortError' && _monthFetchController !== controller) {
			return calendarState.releases;
		}
		console.error(error.name === 'AbortError' ? 'Calendar fetch timed out' : 'Failed to load releases:', error);
		calendarState.releases = [];
	} finally {
		clearTimeout(timeoutId);
		if (_monthFetchController === controller) _monthFetchController = null;
	}

	return calendarState.releases;
}

const UPCOMING_PAGE_SIZE = 50;

/**
 * Loads upcoming releases starting from today (and tracked overdue releases).
 * @returns {Promise<Array>}
 */
export async function loadUpcomingReleases() {
	if (_upcomingFetchController) _upcomingFetchController.abort();
	const controller = new AbortController();
	_upcomingFetchController = controller;
	calendarState.upcomingOffset = 0;
	calendarState.upcomingHasMore = true;
	calendarState.upcomingLoading = true;

	try {
		const response = await fetch(`/api/releases/upcoming?limit=${UPCOMING_PAGE_SIZE}&offset=0&t=${Date.now()}`, {
			signal: controller.signal
		});
		if (_upcomingFetchController !== controller) return calendarState.releases;
		const rows = response.ok ? await response.json() : [];
		calendarState.releases = Array.isArray(rows) ? rows : [];
		// Backend returns overdue items plus up to UPCOMING_PAGE_SIZE future items
		calendarState.upcomingOffset = UPCOMING_PAGE_SIZE;
		calendarState.upcomingHasMore = calendarState.releases.length >= UPCOMING_PAGE_SIZE;
	} catch (error) {
		if (error.name === 'AbortError') return calendarState.releases;
		console.error('Failed to load upcoming releases:', error);
		calendarState.releases = [];
		calendarState.upcomingHasMore = false;
	} finally {
		if (_upcomingFetchController === controller) {
			_upcomingFetchController = null;
			calendarState.upcomingLoading = false;
		}
	}

	return calendarState.releases;
}

/**
 * Fetches the next page of future upcoming releases for infinite horizontal scroll.
 * @returns {Promise<boolean>} True if new releases were appended.
 */
export async function loadMoreUpcomingReleases() {
	if (!calendarState.upcomingHasMore || calendarState.upcomingLoading) return false;
	calendarState.upcomingLoading = true;
	const offset = calendarState.upcomingOffset;

	try {
		const response = await fetch(`/api/releases/upcoming?limit=${UPCOMING_PAGE_SIZE}&offset=${offset}&t=${Date.now()}`);
		if (!response.ok) {
			calendarState.upcomingHasMore = false;
			return false;
		}
		const more = await response.json();
		if (!Array.isArray(more) || more.length === 0) {
			calendarState.upcomingHasMore = false;
			return false;
		}
		const existingIds = new Set(calendarState.releases.map((r) => String(r.id)));
		const fresh = more.filter((r) => !existingIds.has(String(r.id)));
		calendarState.releases = [...calendarState.releases, ...fresh];
		calendarState.upcomingOffset += more.length;
		calendarState.upcomingHasMore = more.length >= UPCOMING_PAGE_SIZE;
		return fresh.length > 0;
	} catch (error) {
		console.error('Failed to load more upcoming releases:', error);
		return false;
	} finally {
		calendarState.upcomingLoading = false;
	}
}
