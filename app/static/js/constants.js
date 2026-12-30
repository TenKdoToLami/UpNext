/**
* @fileoverview Application constants and configuration.
* Contains all static data like media types, status types, color maps, and export configurations.
* @module constants
*/

// ============================================================================
// MEDIA & STATUS TYPES
// ============================================================================

/** Core media types enabled by default */
export const CORE_MEDIA_TYPES = ['Anime', 'Manga', 'Book', 'Movie', 'Series'];

/** Optional media types disabled by default (opt-in via Settings) */
export const OPTIONAL_MEDIA_TYPES = ['Game', 'Visual Novel', 'Board Game', 'Podcast', 'Audiobook'];

/** Available media types */
export const MEDIA_TYPES = [...CORE_MEDIA_TYPES, ...OPTIONAL_MEDIA_TYPES];

/** Convert a media type name into a safe CSS / DOM slug (e.g. "Visual Novel" -> "visual-novel"). */
export function getTypeSlug(mediaType) {
	return String(mediaType || '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
}

/**
 * Determine whether a media type is enabled under ``appSettings``.
 * Optional types stay off by default even for existing configs with ``disabledTypes: []``.
 * @param {string} mediaType
 * @param {Object} [appSettings]
 * @returns {boolean}
 */
export function isMediaTypeEnabled(mediaType, appSettings) {
	if (!mediaType) return false;
	if (OPTIONAL_MEDIA_TYPES.includes(mediaType)) {
		const enabledOptional = appSettings?.enabledOptionalTypes || [];
		return enabledOptional.includes(mediaType);
	}
	const disabled = appSettings?.disabledTypes || [];
	return !disabled.includes(mediaType);
}

/** Available status types */
export const STATUS_TYPES = [
	'Planning',
	'Reading/Watching',
	'Dropped',
	'On Hold',
	'Anticipating',
	'Completed'
];

/** Default fallback media type metadata (hydrated from /api/config at runtime). */
export const MEDIA_TYPE_REGISTRY = {
	Anime: {
		color: '#8b5cf6',
		defaultProvider: 'anilist',
		providers: ['anilist', 'tmdb', 'tvmaze'],
		unitPrefix: 'Ep ',
		childLabel: 'Seasons',
		statusLabels: { 'Reading/Watching': 'Watching' },
		rereadLabel: 'Rewatched',
		optional: false
	},
	Manga: {
		color: '#ec4899',
		defaultProvider: 'mangadex',
		providers: ['mangadex', 'anilist', 'comicvine'],
		unitPrefix: 'Ch ',
		childLabel: 'Volumes',
		statusLabels: { 'Reading/Watching': 'Reading' },
		rereadLabel: 'Reread',
		optional: false
	},
	Book: {
		color: '#3b82f6',
		defaultProvider: 'openlibrary',
		providers: ['openlibrary', 'googlebooks', 'comicvine'],
		unitPrefix: 'Pg ',
		childLabel: 'Volumes',
		statusLabels: { 'Reading/Watching': 'Reading' },
		rereadLabel: 'Reread',
		optional: false
	},
	Movie: {
		color: '#ef4444',
		defaultProvider: 'tmdb',
		providers: ['tmdb', 'anilist'],
		unitPrefix: '',
		childLabel: 'Parts',
		statusLabels: { 'Reading/Watching': 'Watching' },
		rereadLabel: 'Rewatched',
		optional: false
	},
	Series: {
		color: '#f59e0b',
		defaultProvider: 'tmdb',
		providers: ['tmdb', 'tvmaze', 'anilist'],
		unitPrefix: 'Ep ',
		childLabel: 'Seasons',
		statusLabels: { 'Reading/Watching': 'Watching' },
		rereadLabel: 'Rewatched',
		optional: false
	},
	Game: {
		color: '#10b981',
		defaultProvider: 'steam',
		providers: ['steam', 'rawg'],
		unitPrefix: '',
		childLabel: 'DLCs & Expansions',
		statusLabels: { 'Reading/Watching': 'Playing' },
		rereadLabel: 'Replayed',
		optional: true
	},
	'Visual Novel': {
		color: '#06b6d4',
		defaultProvider: 'vndb',
		providers: ['vndb'],
		unitPrefix: '',
		childLabel: 'Routes',
		statusLabels: { 'Reading/Watching': 'Reading' },
		rereadLabel: 'Reread',
		optional: true
	},
	'Board Game': {
		color: '#f97316',
		defaultProvider: 'bgg',
		providers: ['bgg'],
		unitPrefix: '',
		childLabel: 'Expansions',
		statusLabels: { 'Reading/Watching': 'Playing' },
		rereadLabel: 'Played',
		optional: true
	},
	Podcast: {
		color: '#6366f1',
		defaultProvider: 'itunes',
		providers: ['itunes'],
		unitPrefix: 'Ep ',
		childLabel: 'Seasons',
		statusLabels: { 'Reading/Watching': 'Listening' },
		rereadLabel: 'Relistened',
		optional: true
	},
	Audiobook: {
		color: '#14b8a6',
		defaultProvider: 'itunes',
		providers: ['itunes', 'openlibrary', 'googlebooks'],
		unitPrefix: 'Ch ',
		childLabel: 'Parts',
		statusLabels: { 'Reading/Watching': 'Listening' },
		rereadLabel: 'Relistened',
		optional: true
	}
};

/** Return the localized/per-type display label for an internal status key. */
export function getStatusLabel(status, mediaType, registry = MEDIA_TYPE_REGISTRY) {
	if (!status) return '';
	const entry = registry?.[mediaType] || MEDIA_TYPE_REGISTRY[mediaType];
	return entry?.statusLabels?.[status] || status;
}

/** Return the per-type label for repeat consumption counts (e.g. Reread / Rewatched). */
export function getRereadLabel(mediaType, registry = MEDIA_TYPE_REGISTRY) {
	const entry = registry?.[mediaType] || MEDIA_TYPE_REGISTRY[mediaType];
	return entry?.rereadLabel || 'Revisited';
}

/** Return the per-type label for child breakdown items (e.g. Volumes / Seasons). */
export function getChildLabel(mediaType, registry = MEDIA_TYPE_REGISTRY) {
	const entry = registry?.[mediaType] || MEDIA_TYPE_REGISTRY[mediaType];
	return entry?.childLabel || 'Parts';
}

// ============================================================================
// DATE & TIME
// ============================================================================

export const MONTH_NAMES = [
	'January', 'February', 'March', 'April', 'May', 'June',
	'July', 'August', 'September', 'October', 'November', 'December'
];

export const MONTH_NAMES_SHORT = [
	'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
	'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

// ============================================================================
// RATING CONFIGURATION
// ============================================================================

/** Rating labels by value (1-4 scale) */
export const RATING_LABELS = {
	1: 'Bad',
	2: 'Ok',
	3: 'Good',
	4: 'Masterpiece'
};

/** Rating text colors */
export const TEXT_COLORS = {
	1: 'text-red-600 dark:text-red-500',
	2: 'text-amber-600 dark:text-amber-400',
	3: 'text-blue-600 dark:text-blue-400',
	4: 'text-emerald-600 dark:text-emerald-400'
};

/** Star icon fill colors for ratings */
export const STAR_FILLS = {
	1: 'fill-red-600 dark:fill-red-500 text-red-600 dark:text-red-500',
	2: 'fill-amber-600 dark:fill-amber-500 text-amber-600 dark:text-amber-500',
	3: 'fill-blue-500 dark:fill-blue-400 text-blue-500 dark:text-blue-400',
	4: 'fill-emerald-500 dark:fill-emerald-400 text-emerald-500 dark:text-emerald-400'
};

// ============================================================================
// ICON MAPPINGS
// ============================================================================

/** Lucide icon names for each media type */
export const ICON_MAP = {
	'Book': 'book',
	'Anime': 'tv',
	'Manga': 'file-text',
	'Movie': 'film',
	'Series': 'tv-2',
	'Game': 'gamepad-2',
	'Visual Novel': 'book-open',
	'Board Game': 'dices',
	'Podcast': 'mic',
	'Audiobook': 'headphones'
};

/** Lucide icon names for each status type */
export const STATUS_ICON_MAP = {
	'Planning': 'calendar',
	'Reading/Watching': 'play-circle',
	'Dropped': 'x-circle',
	'On Hold': 'pause-circle',
	'Anticipating': 'clock',
	'Completed': 'check-circle'
};

// ============================================================================
// COLOR MAPPINGS
// ============================================================================

/** Color classes for status badges */
export const STATUS_COLOR_MAP = {
	'Planning': 'text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-600 bg-zinc-100 dark:bg-zinc-800/80',
	'Reading/Watching': 'text-sky-600 dark:text-sky-400 border-sky-300 dark:border-sky-500/30 bg-sky-100 dark:bg-sky-500/10',
	'Dropped': 'text-red-600 dark:text-red-400 border-red-300 dark:border-red-500/30 bg-red-100 dark:bg-red-500/10',
	'On Hold': 'text-orange-600 dark:text-orange-400 border-orange-300 dark:border-orange-500/30 bg-orange-100 dark:bg-orange-500/10',
	'Anticipating': 'text-fuchsia-600 dark:text-fuchsia-400 border-fuchsia-300 dark:border-fuchsia-500/30 bg-fuchsia-100 dark:bg-fuchsia-500/10',
	'Completed': 'text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/30 bg-emerald-100 dark:bg-emerald-500/10'
};

/** Color classes for media type cards */
export const TYPE_COLOR_MAP = {
	'Anime': 'text-violet-600 dark:text-violet-400 border-violet-300 dark:border-violet-500/30 bg-violet-100 dark:bg-violet-500/10 hover:bg-violet-200 dark:hover:bg-violet-500/20 ring-violet-500',
	'Manga': 'text-pink-600 dark:text-pink-400 border-pink-300 dark:border-pink-500/30 bg-pink-100 dark:bg-pink-500/10 hover:bg-pink-200 dark:hover:bg-pink-500/20 ring-pink-500',
	'Book': 'text-blue-600 dark:text-blue-400 border-blue-300 dark:border-blue-500/30 bg-blue-100 dark:bg-blue-500/10 hover:bg-blue-200 dark:hover:bg-blue-500/20 ring-blue-500',
	'Movie': 'text-red-600 dark:text-red-400 border-red-300 dark:border-red-500/30 bg-red-100 dark:bg-red-500/10 hover:bg-red-200 dark:hover:bg-red-500/20 ring-red-500',
	'Series': 'text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-500/30 bg-amber-100 dark:bg-amber-500/10 hover:bg-amber-200 dark:hover:bg-amber-500/20 ring-amber-500',
	'Game': 'text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/30 bg-emerald-100 dark:bg-emerald-500/10 hover:bg-emerald-200 dark:hover:bg-emerald-500/20 ring-emerald-500',
	'Visual Novel': 'text-cyan-600 dark:text-cyan-400 border-cyan-300 dark:border-cyan-500/30 bg-cyan-100 dark:bg-cyan-500/10 hover:bg-cyan-200 dark:hover:bg-cyan-500/20 ring-cyan-500',
	'Board Game': 'text-orange-600 dark:text-orange-400 border-orange-300 dark:border-orange-500/30 bg-orange-100 dark:bg-orange-500/10 hover:bg-orange-200 dark:hover:bg-orange-500/20 ring-orange-500',
	'Podcast': 'text-indigo-600 dark:text-indigo-400 border-indigo-300 dark:border-indigo-500/30 bg-indigo-100 dark:bg-indigo-500/10 hover:bg-indigo-200 dark:hover:bg-indigo-500/20 ring-indigo-500',
	'Audiobook': 'text-teal-600 dark:text-teal-400 border-teal-300 dark:border-teal-500/30 bg-teal-100 dark:bg-teal-500/10 hover:bg-teal-200 dark:hover:bg-teal-500/20 ring-teal-500'
};

/** Canonical hex colors shared by charts and tooltips */
export const TYPE_HEX_COLORS = {
	Anime: '#7c3aed',
	Manga: '#db2777',
	Book: '#2563eb',
	Movie: '#dc2626',
	Series: '#d97706',
	Game: '#059669',
	'Visual Novel': '#0891b2',
	'Board Game': '#ea580c',
	Podcast: '#4f46e5',
	Audiobook: '#0d9488'
};

export const STATUS_HEX_COLORS = {
	Planning: '#52525b',
	Watching: '#0284c7',
	Reading: '#0284c7',
	'Reading/Watching': '#0284c7',
	Completed: '#059669',
	Paused: '#ea580c',
	'On Hold': '#ea580c',
	Dropped: '#dc2626',
	Anticipating: '#c026d3'
};

export const RATING_HEX_COLORS = {
	1: '#f87171',
	2: '#fbbf24',
	3: '#60a5fa',
	4: '#34d399'
};

/** Extract a solid ``bg-*`` utility class from a color map entry. */
export function getBaseBgClass(colorMap, key, fallback = 'bg-indigo-500') {
	const firstToken = colorMap?.[key]?.split(' ')[0] || '';
	return firstToken ? firstToken.replace('text-', 'bg-') : fallback;
}

// ============================================================================
// WIZARD CONFIGURATION
// ============================================================================

/** Suggested external links by media type */
export const LINK_SUGGESTIONS = {
	'Anime': ['My Anime List', 'Anilist', 'CSFD', 'Fandom'],
	'Manga': ['Mangadex', 'Anilist', 'Manga Updates', 'Fandom'],
	'Book': ['Goodreads', 'Amazon', 'OpenLibrary', 'Author', 'Fandom'],
	'Movie': ['IMDB', 'Rotten Tomatoes', 'CSFD', 'Fandom'],
	'Series': ['IMDB', 'Rotten Tomatoes', 'CSFD', 'Fandom'],
	'Game': ['Steam', 'IGDB', 'HowLongToBeat', 'Wikipedia', 'Fandom'],
	'Visual Novel': ['VNDB', 'Steam', 'Wikipedia', 'Fandom'],
	'Board Game': ['BoardGameGeek', 'Publisher', 'Wikipedia'],
	'Podcast': ['Spotify', 'Apple Podcasts', 'Pocket Casts', 'Official Site'],
	'Audiobook': ['Audible', 'Libro.fm', 'Storytel', 'Apple Books', 'Goodreads']
};

// ============================================================================
// SORT CONFIGURATION
// ============================================================================

/** Available sort field options */
export const SORT_OPTIONS = [
	{ id: 'title', label: 'Title' },
	{ id: 'universe', label: 'Universe' },
	{ id: 'series', label: 'Series' },
	{ id: 'updatedAt', label: 'Date' }
];

// ============================================================================
// EXPORT CONFIGURATION
// ============================================================================

/** All available export fields with their configurations */
export const ALL_EXPORT_FIELDS = [
	{ id: 'coverUrl', label: 'Cover Image', default: false, backendField: 'coverUrl' },
	{ id: 'title', label: 'Title', default: true, backendField: 'title', mandatory: true },
	{ id: 'type', label: 'Media Type', default: true, backendField: 'type' },
	{ id: 'status', label: 'Status', default: true, backendField: 'status' },
	{ id: 'rating', label: 'Rating / Review', default: true, backendField: 'rating' },
	{ id: 'review', label: 'Review Text', default: false, backendField: 'review' },
	{ id: 'notes', label: 'Personal Notes', default: false, backendField: 'notes' },
	{ id: 'progress', label: 'Progress', default: false, backendField: 'progress' },
	{ id: 'description', label: 'Description (Synopsis)', default: false, backendField: 'description' },
	{ id: 'authors', label: 'Authors/Studios', default: true, backendField: 'authors' },
	{ id: 'alternateTitles', label: 'Alt. Titles', default: false, backendField: 'alternateTitles' },
	{ id: 'children', label: 'Seasons/Volumes', default: false, backendField: 'children' },
	{ id: 'series', label: 'Series / Collection', default: false, backendField: 'series' },
	{ id: 'seriesNumber', label: 'Series Number', default: false, backendField: 'seriesNumber' },
	{ id: 'universe', label: 'Universe', default: false, backendField: 'universe' },
	{ id: 'releaseDate', label: 'Release Date', default: false, backendField: 'releaseDate' },
	{ id: 'releaseDatePrecision', label: 'Date Precision', default: false, backendField: 'releaseDatePrecision' },
	{ id: 'tags', label: 'Tags', default: false, backendField: 'tags' },
	{ id: 'abbreviations', label: 'Abbreviations', default: false, backendField: 'abbreviations' },
	{ id: 'episodeCount', label: 'Episode Count', default: false, backendField: 'episodeCount' },
	{ id: 'chapterCount', label: 'Chapter Count', default: false, backendField: 'chapterCount' },
	{ id: 'volumeCount', label: 'Volume Count', default: false, backendField: 'volumeCount' },
	{ id: 'pageCount', label: 'Page Count', default: false, backendField: 'pageCount' },
	{ id: 'wordCount', label: 'Word Count', default: false, backendField: 'wordCount' },
	{ id: 'avgDurationMinutes', label: 'Avg Duration', default: false, backendField: 'avgDurationMinutes' },
	{ id: 'extraMetadata', label: 'Extra Metadata', default: false, backendField: 'extraMetadata' },
	{ id: 'startedAt', label: 'Started Date', default: false, backendField: 'startedAt' },
	{ id: 'completedAt', label: 'Completed Date', default: false, backendField: 'completedAt' },
	{ id: 'lastActivityAt', label: 'Last Activity', default: false, backendField: 'lastActivityAt' },
	{ id: 'rereadCount', label: 'Reread Count', default: false, backendField: 'rereadCount' },
	{ id: 'externalLinks', label: 'External Links', default: false, backendField: 'externalLinks' },
	{ id: 'isHidden', label: '"Hidden" Tag', default: false, backendField: 'isHidden', color: 'text-red-600 dark:text-red-400' }
];

/** Export format configurations */
export const EXPORT_CONFIG = {
	// Clipboard Export
	'clipboard': {
		label: 'Clipboard Text',
		category: 'clipboard',
		mandatory: ['title'],
		defaultOn: ['title', 'authors'],
		excluded: [
			'coverUrl', 'notes', 'progress', 'description', 'alternateTitles',
			'children', 'releaseDate', 'tags', 'abbreviations',
			'episodeCount', 'chapterCount', 'volumeCount', 'pageCount', 'wordCount',
			'avgDurationMinutes', 'completedAt', 'rereadCount'
		],
		icon: 'clipboard-copy'
	},
	// Visual Export Formats
	'html_accordion': {
		label: 'Simple List',
		category: 'visual',
		mandatory: ['title'],
		defaultOn: [
			'title', 'type', 'status', 'rating', 'coverUrl', 'progress',
			'authors', 'description', 'children',
			'episodeCount', 'chapterCount', 'volumeCount', 'pageCount'
		],
		excluded: ['isHidden'],
		icon: 'list-collapse'
	},
	'html_list': {
		label: 'Detailed List',
		category: 'visual',
		mandatory: ['title', 'coverUrl'],
		defaultOn: [
			'title', 'coverUrl', 'type', 'status', 'rating', 'authors',
			'description', 'tags', 'children',
			'episodeCount', 'chapterCount', 'volumeCount', 'pageCount'
		],
		excluded: ['isHidden'],
		icon: 'layout-list'
	},
	'html_card': {
		label: 'Card Grid',
		category: 'visual',
		mandatory: ['coverUrl', 'title', 'type', 'status'],
		defaultOn: ['coverUrl', 'title', 'type', 'status', 'rating'],
		excluded: [
			// Card view is compact - most fields don't fit
			'description', 'notes', 'review', 'alternateTitles', 'externalLinks',
			'children', 'abbreviations', 'episodeCount', 'chapterCount',
			'volumeCount', 'pageCount', 'wordCount', 'avgDurationMinutes',
			'rereadCount', 'completedAt', 'releaseDate', 'tags', 'isHidden'
		],
		icon: 'layout-grid'
	},
	// Raw Data Formats
	'json_raw': {
		label: 'JSON',
		category: 'raw',
		mandatory: [],
		defaultOn: [],
		excluded: [],
		icon: 'file-json'
	},
	'csv': {
		label: 'CSV',
		category: 'raw',
		mandatory: [],
		defaultOn: [],
		excluded: ['children', 'externalLinks'],
		icon: 'file-spreadsheet'
	},
	'xml': {
		label: 'XML',
		category: 'raw',
		mandatory: [],
		defaultOn: [],
		excluded: [],
		icon: 'file-code'
	},
	'db': {
		label: 'SQLite',
		category: 'raw',
		mandatory: [],
		defaultOn: [],
		excluded: [],
		icon: 'database'
	}
};

// ============================================================================
// SETTINGS CONFIGURATION
// ============================================================================

export const DEFAULT_HIDDEN_FIELDS = [
	'tags',
	'reread_count',
	'completed_at',
	'release_date'
];

/**
 * Feature groups configuration for settings modal.
 * Defines structure, icons, fields, and locked status.
 */
export const FEATURE_GROUPS = [
	{
		id: 'core_assets',
		label: 'What You\'re Tracking',
		desc: 'The basics: what is this thing? These fields identify each entry in your library.',
		icon: 'fingerprint',
		color: 'fuchsia',
		fields: [
			{ id: 'title', label: 'Title', desc: 'The name of the anime, book, movie, etc.', locked: true, affects: ['Wizard', 'Edit', 'Details', 'Cards'] },
			{ id: 'cover_image', label: 'Cover Image', desc: 'The poster/cover art that shows in your library', locked: true, affects: ['Wizard', 'Edit', 'Details', 'Cards'] },
			{ id: 'description', label: 'Description', desc: 'A summary or synopsis of the content', affects: ['Wizard', 'Edit', 'Details'] }
		]
	},
	{
		id: 'categorization',
		label: 'Organization',
		desc: 'How do you want to organize and find things? Tags help you filter and search.',
		icon: 'tag',
		color: 'cyan',
		fields: [
			{ id: 'tags', label: 'Tags', desc: 'Add labels like "Action", "Favorite", "Summer 2024" to group entries', affects: ['Wizard', 'Edit', 'Details', 'Filter'] },
			{ id: 'authors', label: 'Authors/Studios', desc: 'Track who made it (author, studio, director)', affects: ['Wizard', 'Edit', 'Details', 'Cards'] },
			{ id: 'universe', label: 'Universe', desc: 'Group entries in the same fictional world (MCU, Cosmere, etc.)', affects: ['Wizard', 'Edit', 'Details'] }
		]
	},
	{
		id: 'tracking',
		label: 'Your Progress',
		desc: 'Keep track of where you are. Never lose your place again!',
		icon: 'activity',
		color: 'blue',
		fields: [
			{ id: 'progress', label: 'Current Progress', desc: 'Which episode/chapter are you on?', affects: ['Wizard', 'Edit', 'Details', 'Cards'] },
			{ id: 'started_at', label: 'Start Date', desc: 'When did you start this?', affects: ['Wizard', 'Edit', 'Details'] },
			{ id: 'reread_count', label: 'Reread Count', desc: 'How many times have you re-watched/re-read this?', affects: ['Wizard', 'Edit', 'Details'] },
			{ id: 'completed_at', label: 'Completion Date', desc: 'When did you finish it?', affects: ['Wizard', 'Edit', 'Details'] }
		]
	},
	{
		id: 'reviews',
		label: 'Your Opinions',
		desc: 'Rate it, review it, remember what you thought. Your personal judgments.',
		icon: 'star',
		color: 'amber',
		fields: [
			{ id: 'rating', label: 'Rating', desc: 'Give it a star rating (1-4 stars)', affects: ['Wizard', 'Edit', 'Details', 'Cards'] },
			{ id: 'review', label: 'Review', desc: 'Write down your thoughts and opinions', affects: ['Wizard', 'Edit', 'Details'] },
			{ id: 'verdict', label: 'Verdict Badge', desc: 'Show a label like "Masterpiece" on library cards', affects: ['Cards'] }
		]
	},
	{
		id: 'series_info',
		label: 'Seasons & Volumes',
		desc: 'Break down longer content. Track individual seasons of a show or volumes of a book series.',
		icon: 'layers',
		color: 'teal',
		fields: [
			{ id: 'series', label: 'Series Info', desc: 'Is this part of a larger series? (Book 1 of 5, etc.)', affects: ['Wizard', 'Edit', 'Details', 'Cards'] },
			{ id: 'series_number', label: 'Breakdown', desc: 'Add individual seasons/volumes with their own ratings', affects: ['Wizard', 'Edit', 'Details'] }
		]
	},
	{
		id: 'metadata',
		label: 'Extra Details',
		desc: 'Optional extra information. Nice to have but not essential.',
		icon: 'list',
		color: 'emerald',
		fields: [
			{ id: 'alternate_titles', label: 'Alternate Titles', desc: 'Other names (Japanese title, English title, etc.)', affects: ['Wizard', 'Edit', 'Details'] },
			{ id: 'abbreviations', label: 'Abbreviations', desc: 'Short codes for quick search (AOT, FMAB)', affects: ['Wizard', 'Edit', 'Search'] },
			{ id: 'release_date', label: 'Release Date', desc: 'When was this first released?', affects: ['Wizard', 'Edit', 'Details'] },
			{ id: 'technical_stats', label: 'Technical Stats', desc: 'Episode counts, page counts, durations', affects: ['Wizard', 'Edit', 'Details'] },
			{ id: 'external_links', label: 'External Links', desc: 'Links to MAL, IMDB, Amazon, etc.', affects: ['Wizard', 'Edit', 'Details'] }
		]
	},
	{
		id: 'personal',
		label: 'Personal Notes',
		desc: 'Your private space. Only you see these.',
		icon: 'file-text',
		color: 'zinc',
		fields: [
			{ id: 'notes', label: 'Notes', desc: 'Jot down anything you want to remember', affects: ['Wizard', 'Edit', 'Details'] }
		]
	},
	{
		id: 'calendar',
		label: 'Release Calendar',
		desc: 'Track upcoming releases, recurring schedules, and overdue alerts.',
		icon: 'calendar',
		color: 'violet',
		fields: [
			{ id: 'calendar_upcoming', label: 'Upcoming Releases', desc: 'See what\'s coming out soon', affects: ['Details'] },
			{ id: 'calendar_month', label: 'Calendar View', desc: 'Visual monthly calendar of releases', affects: ['Calendar'] },
			{ id: 'calendar_notifications', label: 'Notifications', desc: 'Get alerts for new releases', affects: ['System'] }
		]
	},
	{
		id: 'stats',
		label: 'Statistics',
		desc: 'See analytics about your library. How much have you watched/read?',
		icon: 'pie-chart',
		color: 'indigo',
		fields: []
	}
];

