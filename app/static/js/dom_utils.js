/**
 * @fileoverview DOM, escaping, sanitization, icon, and autocomplete utilities.
 * @module dom_utils
 */

// ============================================================================
// ESCAPING & SANITIZATION
// ============================================================================

const HTML_ESCAPE_MAP = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};

/**
 * Escapes HTML special characters for safe interpolation into HTML or attributes.
 * @param {*} value
 * @returns {string}
 */
export function escapeHtml(value) {
	return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/**
 * Alias for HTML attribute escaping.
 * @param {*} value
 * @returns {string}
 */
export function escapeAttr(value) {
	return escapeHtml(value);
}

/**
 * Validates external URLs and strips unsafe schemes (e.g. ``javascript:``)
 * and protocol-relative URLs (``//evil.com``).
 * Allows only ``http:``, ``https:``, or single-slash local ``/`` paths.
 * @param {*} rawUrl
 * @param {string} fallback
 * @returns {string}
 */
export function sanitizeUrl(rawUrl, fallback = '#') {
	const raw = String(rawUrl ?? '').trim();
	if (!raw || /[\x00-\x1F\x7F]/.test(raw)) return fallback;
	if (raw.startsWith('/')) {
		if (raw.startsWith('//')) return fallback;
		return raw;
	}
	try {
		const parsed = new URL(raw, window.location.origin);
		if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
			return parsed.href;
		}
	} catch {
		// Invalid URL
	}
	return fallback;
}

/**
 * Resolves a stored ``coverUrl`` value (``<id>?v=<ts>``, ``/images/<id>?v=<ts>``,
 * or external ``http(s)://`` URL) into a valid image ``src`` URL without
 * percent-encoding the ``?v=`` cache-buster query string.
 * @param {*} coverUrl
 * @returns {string}
 */
export function resolveCoverUrl(coverUrl) {
	if (!coverUrl || typeof coverUrl !== 'string') return '';
	const trimmed = coverUrl.trim();
	if (!trimmed) return '';
	if (/^https?:\/\//i.test(trimmed)) {
		return sanitizeUrl(trimmed, '');
	}
	if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
		return '';
	}
	const stripped = trimmed.startsWith('/images/') ? trimmed.slice(8) : trimmed;
	const qIndex = stripped.indexOf('?');
	if (qIndex === -1) {
		return `/images/${encodeURIComponent(stripped)}`;
	}
	const idPart = stripped.slice(0, qIndex);
	const queryPart = stripped.slice(qIndex + 1);
	const params = new URLSearchParams(queryPart);
	const qs = params.toString();
	return qs ? `/images/${encodeURIComponent(idPart)}?${qs}` : `/images/${encodeURIComponent(idPart)}`;
}

const ALLOWED_RICH_HTML_TAGS = new Set([
	'P', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL',
	'CODE', 'PRE', 'UL', 'OL', 'LI',
	'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
	'BLOCKQUOTE', 'HR', 'A', 'SPAN', 'DIV',
	'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD'
]);

const ALLOWED_RICH_HTML_ATTRS = new Set([
	'href', 'title', 'target', 'rel', 'colspan', 'rowspan'
]);

/**
 * Sanitizes parsed rich HTML (e.g. remote GitHub release notes from ``marked.parse``)
 * using a strict tag & attribute allowlist (blocking ``<template>``, ``<math>``,
 * ``<svg>``, ``style``, ``formaction``, ``srcset``, and all ``on*`` handlers).
 * @param {string} dirtyHtml
 * @returns {string}
 */
export function sanitizeRichHtml(dirtyHtml) {
	if (!dirtyHtml) return '';
	const doc = new DOMParser().parseFromString(String(dirtyHtml), 'text/html');
	const walk = (root) => {
		const nodes = Array.from(root.childNodes);
		for (const node of nodes) {
			if (node.nodeType === Node.TEXT_NODE) continue;
			if (node.nodeType !== Node.ELEMENT_NODE) {
				node.remove();
				continue;
			}
			const el = node;
			if (!ALLOWED_RICH_HTML_TAGS.has(el.tagName)) {
				el.remove();
				continue;
			}
			for (const attr of Array.from(el.attributes)) {
				const name = attr.name.toLowerCase();
				if (!ALLOWED_RICH_HTML_ATTRS.has(name)) {
					el.removeAttribute(attr.name);
					continue;
				}
				if (name === 'href') {
					const safe = sanitizeUrl(attr.value, '');
					if (!safe) {
						el.removeAttribute(attr.name);
					} else {
						el.setAttribute('href', safe);
					}
				}
			}
			if (el.tagName === 'A') {
				if (el.getAttribute('href')) {
					el.setAttribute('target', '_blank');
					el.setAttribute('rel', 'noopener noreferrer');
				} else {
					el.removeAttribute('target');
					el.removeAttribute('rel');
				}
			}
			walk(el);
		}
	};
	walk(doc.body);
	return doc.body.innerHTML;
}

// ============================================================================
// ICON MANAGEMENT
// ============================================================================

/**
 * Safely initializes Lucide icons in the DOM.
 * @param {Element} [root]
 */
export function safeCreateIcons(root) {
	if (typeof window.lucide === 'undefined') return;
	try {
		if (root) {
			window.lucide.createIcons({ root });
		} else {
			window.lucide.createIcons();
		}
	} catch (e) {
		console.warn('Lucide createIcons failed:', e);
	}
}

// ============================================================================
// SAFE DOM ACCESSORS
// ============================================================================

export function safeVal(id, val) {
	const el = document.getElementById(id);
	if (el) el.value = val;
}

export function safeText(id, val) {
	const el = document.getElementById(id);
	if (el) el.innerText = val;
}

export function safeHtml(id, val) {
	const el = document.getElementById(id);
	if (el) el.innerHTML = val;
}

export function safeCheck(id, val) {
	const el = document.getElementById(id);
	if (el) el.checked = val;
}

// ============================================================================
// UI INTERACTIONS
// ============================================================================

/**
 * Toggles text expansion for "Read More" / "Show Less" functionality.
 * @param {string} id
 * @param {string} type
 */
export function toggleExpand(id, type) {
	const textEl = document.getElementById(`${type}-${id}`);
	const btnEl = document.getElementById(`btn-${type}-${id}`);
	if (!textEl || !btnEl) return;

	const isModal = ['modal-review', 'detail-desc', 'detail-notes', 'detail-review'].includes(type);
	const clampClass = isModal ? 'line-clamp-6' : 'line-clamp-3';
	const isCollapsed = textEl.classList.contains(clampClass);

	if (isCollapsed) {
		textEl.classList.remove(clampClass);
		if (isModal) {
			textEl.classList.add('max-h-96', 'overflow-y-auto', 'custom-scrollbar', 'pr-2');
		}
		btnEl.innerText = 'Show Less';
	} else {
		textEl.classList.add(clampClass);
		if (isModal) {
			textEl.classList.remove('max-h-96', 'overflow-y-auto', 'custom-scrollbar', 'pr-2');
			textEl.scrollTop = 0;
		}
		btnEl.innerText = 'Read More';
	}
}

// ============================================================================
// PERFORMANCE, COLORS & AUTOCOMPLETE
// ============================================================================

export function debounce(func, wait) {
	let timeout;
	return function executedFunction(...args) {
		clearTimeout(timeout);
		timeout = setTimeout(() => {
			func(...args);
		}, wait);
	};
}

export function checkOverflow(contentId, targetId, toggleClass = 'hidden') {
	const content = document.getElementById(contentId);
	const target = document.getElementById(targetId);
	if (!content || !target) return;

	if (content.scrollHeight > content.clientHeight + 4) {
		target.classList.remove(toggleClass);
	} else {
		target.classList.add(toggleClass);
	}
}

export function hslToHex(h, s, l) {
	l /= 100;
	const a = (s * Math.min(l, 1 - l)) / 100;
	const f = (n) => {
		const k = (n + h / 30) % 12;
		const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
		return Math.round(255 * color).toString(16).padStart(2, '0');
	};
	return `#${f(0)}${f(8)}${f(4)}`;
}

export function getRandomPastelHex() {
	const hue = Math.floor(Math.random() * 360);
	return hslToHex(hue, 70, 85);
}

const activeAutocompletes = new Set();
let autocompleteClickListenerBound = false;

function ensureAutocompleteDismissListener() {
	if (autocompleteClickListenerBound) return;
	autocompleteClickListenerBound = true;
	document.addEventListener('click', (e) => {
		for (const entry of activeAutocompletes) {
			if (!entry.inputEl.isConnected || !entry.container.isConnected) {
				activeAutocompletes.delete(entry);
				continue;
			}
			if (!entry.container.contains(e.target)) {
				entry.dropdown.classList.add('hidden');
			}
		}
	});
}

/**
 * Initializes a custom autocomplete dropdown with delegated global click dismissal
 * so detached inputs never leak permanent ``document`` event listeners.
 * @param {HTMLElement} inputEl
 * @param {string} dropdownId
 * @param {Function} getItemsListFn
 * @param {Function} onSelectCallback
 */
export function initCustomAutocomplete(inputEl, dropdownId, getItemsListFn, onSelectCallback) {
	if (!inputEl || inputEl.dataset.autocompleteBound) return;
	inputEl.dataset.autocompleteBound = 'true';

	const container = inputEl.parentElement;
	if (!container) return;
	container.style.position = 'relative';

	let dropdown = document.getElementById(dropdownId);
	if (!dropdown || dropdown.parentElement !== container) {
		dropdown = document.createElement('div');
		dropdown.id = dropdownId;
		dropdown.className = 'absolute z-50 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl max-h-48 overflow-y-auto hidden w-full left-0 top-full mt-1 custom-scrollbar';
		container.appendChild(dropdown);
	}

	let selectedIndex = -1;
	let currentMatches = [];

	function updateDropdownPosition() {
		const rect = container.getBoundingClientRect();
		const spaceBelow = window.innerHeight - rect.bottom;
		const spaceAbove = rect.top;
		const dropdownHeight = 200;

		if (spaceBelow < dropdownHeight && spaceAbove > dropdownHeight) {
			dropdown.classList.remove('top-full', 'mt-1');
			dropdown.classList.add('bottom-full', 'mb-1');
		} else {
			dropdown.classList.remove('bottom-full', 'mb-1');
			dropdown.classList.add('top-full', 'mt-1');
		}
	}

	function handleInput(e) {
		const val = e.target.value.trim().toLowerCase();
		if (!val) {
			dropdown.classList.add('hidden');
			selectedIndex = -1;
			return;
		}

		const items = getItemsListFn() || [];
		currentMatches = items.filter((item) => String(item).toLowerCase().includes(val));

		if (currentMatches.length === 0) {
			dropdown.classList.add('hidden');
			selectedIndex = -1;
			return;
		}

		dropdown.innerHTML = '';
		selectedIndex = -1;

		currentMatches.forEach((match) => {
			const item = document.createElement('div');
			item.className = 'px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-sm text-zinc-700 dark:text-zinc-200 transition-colors font-medium autocomplete-item';
			item.innerText = match;
			item.onclick = (event) => {
				event.stopPropagation();
				onSelectCallback(match);
				dropdown.classList.add('hidden');
			};
			dropdown.appendChild(item);
		});

		dropdown.classList.remove('hidden');
		updateDropdownPosition();
	}

	function updateSelection() {
		const items = dropdown.querySelectorAll('.autocomplete-item');
		items.forEach((item, index) => {
			if (index === selectedIndex) {
				item.classList.add('bg-zinc-100', 'dark:bg-zinc-800', 'font-black');
				item.scrollIntoView({ block: 'nearest' });
			} else {
				item.classList.remove('bg-zinc-100', 'dark:bg-zinc-800', 'font-black');
			}
		});
	}

	inputEl.addEventListener('input', handleInput);
	inputEl.addEventListener('focus', handleInput);

	inputEl.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') {
			let handled = false;
			if (!dropdown.classList.contains('hidden')) {
				dropdown.classList.add('hidden');
				selectedIndex = -1;
				handled = true;
			}
			if (document.activeElement === inputEl) {
				inputEl.blur();
				handled = true;
			}
			if (handled) {
				e.preventDefault();
				e.stopPropagation();
				e.stopImmediatePropagation();
			}
			return;
		}

		if (dropdown.classList.contains('hidden')) return;

		const items = dropdown.querySelectorAll('.autocomplete-item');
		if (items.length === 0) return;

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			selectedIndex = (selectedIndex + 1) % items.length;
			updateSelection();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			selectedIndex = (selectedIndex - 1 + items.length) % items.length;
			updateSelection();
		} else if (e.key === 'Enter' && selectedIndex >= 0) {
			e.preventDefault();
			e.stopImmediatePropagation();
			items[selectedIndex].click();
		} else if (e.key === 'Tab') {
			dropdown.classList.add('hidden');
		}
	}, { capture: true });

	activeAutocompletes.add({ inputEl, container, dropdown });
	ensureAutocompleteDismissListener();
}

// ============================================================================
// ACCESSIBILITY: DELEGATED MODAL FOCUS TRAP
// ============================================================================

const FOCUSABLE_SELECTOR = [
	'a[href]',
	'button:not([disabled])',
	'input:not([disabled]):not([type="hidden"])',
	'select:not([disabled])',
	'textarea:not([disabled])',
	'[tabindex]:not([tabindex="-1"])'
].join(', ');

let _focusTrapBound = false;

function isElementVisibleForFocus(el) {
	if (!el || el.classList.contains('hidden')) return false;
	const style = getComputedStyle(el);
	if (style.display === 'none' || style.visibility === 'hidden') return false;
	return el.getClientRects().length > 0;
}

/**
 * Installs a single delegated Tab focus trap across all open modal dialogs
 * (``[role="dialog"][aria-modal="true"]``) so keyboard focus stays inside the
 * topmost active modal (works with ``position: fixed`` dialogs).
 */
export function initGlobalModalFocusTrap() {
	if (_focusTrapBound || typeof document === 'undefined') return;
	_focusTrapBound = true;

	document.addEventListener('keydown', (e) => {
		if (e.key !== 'Tab') return;
		const dialogs = Array.from(
			document.querySelectorAll('[role="dialog"][aria-modal="true"]')
		).filter(isElementVisibleForFocus);
		if (dialogs.length === 0) return;

		// Pick the dialog with highest computed z-index (tie-break: last in DOM)
		let topDialog = dialogs[0];
		let topZ = parseInt(getComputedStyle(topDialog).zIndex, 10) || 0;
		for (let i = 1; i < dialogs.length; i++) {
			const z = parseInt(getComputedStyle(dialogs[i]).zIndex, 10) || 0;
			if (z >= topZ) {
				topZ = z;
				topDialog = dialogs[i];
			}
		}

		const focusables = Array.from(topDialog.querySelectorAll(FOCUSABLE_SELECTOR))
			.filter((el) => !el.closest('.hidden') && isElementVisibleForFocus(el));
		if (focusables.length === 0) return;

		const first = focusables[0];
		const last = focusables[focusables.length - 1];
		const active = document.activeElement;

		if (!topDialog.contains(active)) {
			e.preventDefault();
			(e.shiftKey ? last : first).focus();
			return;
		}
		if (e.shiftKey && active === first) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && active === last) {
			e.preventDefault();
			first.focus();
		}
	});
}

if (typeof document !== 'undefined') {
	initGlobalModalFocusTrap();
}
