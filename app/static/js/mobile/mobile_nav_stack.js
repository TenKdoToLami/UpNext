/**
 * @fileoverview Navigation stack, touch bottom sheets, confirmation modal,
 * toast notifications, and Android hardware Back gesture bridge for UpNext Mobile.
 * @module mobile/mobile_nav_stack
 */

import { escapeHtml, resolveCoverUrl } from '../dom_utils.js';

const overlayStack = [];
let activeTabCallback = null;
let currentTabGetter = null;

export function registerTabHandlers(getTab, setTab) {
	currentTabGetter = getTab;
	activeTabCallback = setTab;
}

export function refreshIcons(root = document) {
	if (window.lucide && typeof window.lucide.createIcons === 'function') {
		try {
			window.lucide.createIcons({ root });
		} catch {
			window.lucide.createIcons();
		}
	}
}

export function resolveMobileCover(coverUrl) {
	const raw = String(coverUrl || '').trim();
	if (!raw) return '';
	if (raw.startsWith('data:image/')) return raw;
	return resolveCoverUrl(raw);
}

export function mobileToast(message, type = 'info') {
	const stack = document.getElementById('mToastStack');
	if (!stack) return;
	const el = document.createElement('div');
	el.className = 'm-toast';
	const color = type === 'error'
		? 'var(--m-danger)'
		: (type === 'success' ? 'var(--m-success)' : 'var(--m-accent)');
	el.innerHTML = `
		<span style="width:8px;height:8px;border-radius:50%;background:${color};flex-shrink:0;"></span>
		<span>${escapeHtml(message)}</span>
	`;
	stack.appendChild(el);
	setTimeout(() => {
		el.style.opacity = '0';
		el.style.transition = 'opacity 0.2s ease';
		setTimeout(() => el.remove(), 220);
	}, 2600);
}

/**
 * Opens a bottom sheet or full-screen touch overlay and pushes it onto the back stack.
 * @param {Object} opts
 * @param {string} opts.id
 * @param {string} opts.title
 * @param {boolean} [opts.fullscreen]
 * @param {string} [opts.headerRightHtml]
 * @param {(bodyEl: HTMLElement, close: () => void) => void} opts.render
 * @returns {() => void} close callback
 */
export function openSheet({ id, title, fullscreen = false, headerRightHtml = '', render }) {
	closeSheetById(id);
	const root = document.getElementById('mOverlayRoot');
	if (!root) return () => {};

	const backdrop = document.createElement('div');
	backdrop.className = 'm-sheet-backdrop';
	backdrop.dataset.sheetId = id;

	const zIndex = 60 + overlayStack.length * 2;
	backdrop.style.zIndex = String(zIndex);

	backdrop.innerHTML = `
		<div class="m-sheet ${fullscreen ? 'is-fullscreen' : ''}" role="dialog" aria-modal="true">
			<div class="m-sheet-header">
				<button type="button" class="m-icon-btn m-sheet-close" aria-label="Back">
					<i data-lucide="${fullscreen ? 'arrow-left' : 'x'}" style="width:18px;height:18px;"></i>
				</button>
				<div class="m-sheet-title">${escapeHtml(title || '')}</div>
				<div class="m-sheet-right" style="min-width:38px;display:flex;justify-content:flex-end;gap:6px;">
					${headerRightHtml}
				</div>
			</div>
			<div class="m-sheet-body"></div>
		</div>
	`;

	const close = () => closeSheetById(id);
	backdrop.addEventListener('click', (e) => {
		if (e.target === backdrop) close();
	});
	backdrop.querySelector('.m-sheet-close')?.addEventListener('click', close);

	root.appendChild(backdrop);
	document.body.style.overflow = 'hidden';

	const entry = { id, backdrop };
	overlayStack.push(entry);

	try {
		window.history.pushState({ upnextSheet: id }, '');
	} catch {
		// Ignore history restrictions
	}

	const bodyEl = backdrop.querySelector('.m-sheet-body');
	if (bodyEl && typeof render === 'function') {
		render(bodyEl, close, backdrop);
	}
	refreshIcons(backdrop);
	return close;
}

export function closeSheetById(id) {
	const idx = overlayStack.findIndex((s) => s.id === id);
	if (idx === -1) return false;
	const [removed] = overlayStack.splice(idx, 1);
	removed.backdrop.remove();
	if (overlayStack.length === 0) {
		document.body.style.overflow = '';
	}
	return true;
}

export function popTopSheet() {
	if (overlayStack.length === 0) return false;
	const top = overlayStack.pop();
	top.backdrop.remove();
	if (overlayStack.length === 0) {
		document.body.style.overflow = '';
	}
	return true;
}

export function confirmAction({ title, message, confirmLabel = 'Confirm', danger = true, onConfirm }) {
	openSheet({
		id: 'confirm-sheet',
		title,
		fullscreen: false,
		render: (body, close) => {
			body.innerHTML = `
				<p class="selectable" style="margin:0 0 16px;font-size:14px;line-height:1.5;color:var(--m-text-muted);">
					${escapeHtml(message)}
				</p>
				<div class="m-row-2">
					<button type="button" id="mConfirmCancel" class="m-btn">Cancel</button>
					<button type="button" id="mConfirmOk" class="m-btn ${danger ? 'm-btn-danger' : 'm-btn-primary'}">
						${escapeHtml(confirmLabel)}
					</button>
				</div>
			`;
			body.querySelector('#mConfirmCancel')?.addEventListener('click', close);
			body.querySelector('#mConfirmOk')?.addEventListener('click', async () => {
				close();
				await onConfirm?.();
			});
		}
	});
}

window.addEventListener('popstate', () => {
	if (overlayStack.length > 0) {
		popTopSheet();
	}
});

/**
 * Invoked by Android MainActivity OnBackPressedCallback before closing the app.
 * Returns true when an open sheet, search drawer, or secondary tab handled the back action.
 */
window.upnextHandleBack = function () {
	if (overlayStack.length > 0) {
		return popTopSheet();
	}
	const searchWrap = document.getElementById('mSearchWrap');
	const searchInput = document.getElementById('mSearchInput');
	if (searchWrap && !searchWrap.classList.contains('m-hidden')) {
		if (searchInput && searchInput.value) {
			searchInput.value = '';
			searchInput.dispatchEvent(new Event('input'));
		}
		searchWrap.classList.add('m-hidden');
		return true;
	}
	if (currentTabGetter && currentTabGetter() !== 'library' && activeTabCallback) {
		activeTabCallback('library');
		return true;
	}
	return false;
};
