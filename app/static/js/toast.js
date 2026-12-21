/**
 * @fileoverview Unified Toast Notification System for UpNext.
 * @module toast
 */

import { escapeAttr, escapeHtml, resolveCoverUrl, safeCreateIcons } from './dom_utils.js';

const ToastConfig = {
	containerId: 'toast-container',
	maxVisible: 3,
	defaultDuration: 5000,
	animationDuration: 300
};

let queue = [];
let activeToasts = [];

function getContainer() {
	let container = document.getElementById(ToastConfig.containerId);
	if (!container) {
		container = document.createElement('div');
		container.id = ToastConfig.containerId;
		container.setAttribute('aria-live', 'polite');
		container.setAttribute('aria-atomic', 'false');
		container.className = 'fixed bottom-6 right-6 z-[100] flex flex-col-reverse items-end gap-3 pointer-events-none';
		document.body.appendChild(container);
	}
	return container;
}

/**
 * Adds a toast notification to the display queue.
 * @param {Object} options
 */
export function enqueueToast(options) {
	if (document.body.classList.contains('quick-add-mode')) return;

	queue.push({
		id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
		...options,
		duration: options.duration ?? ToastConfig.defaultDuration
	});
	processQueue();
}

function processQueue() {
	activeToasts = activeToasts.filter((t) => document.getElementById(t.id));

	if (activeToasts.length < ToastConfig.maxVisible && queue.length > 0) {
		const nextToast = queue.shift();
		renderToast(nextToast);
	}

	updateDismissAllButton();
}

function renderToast(toastData) {
	const container = getContainer();
	const el = document.createElement('div');
	el.id = toastData.id;

	const baseClasses = 'pointer-events-auto relative overflow-hidden rounded-2xl shadow-xl backdrop-blur-xl border transform transition-all duration-300 translate-x-full opacity-0 flex flex-col w-[340px] group';
	const isRich = Boolean(toastData.coverUrl);
	const type = toastData.type || 'info';

	const typeStyles = {
		success: 'bg-emerald-50/95 dark:bg-zinc-900/95 border-emerald-500/30',
		error: 'bg-red-50/95 dark:bg-zinc-900/95 border-red-500/30',
		warning: 'bg-amber-50/95 dark:bg-zinc-900/95 border-amber-500/30',
		info: 'bg-white/95 dark:bg-zinc-900/95 border-zinc-200 dark:border-zinc-800'
	};

	el.className = `${baseClasses} ${typeStyles[type] || typeStyles.info}`;

	const radius = 9;
	const circumference = 2 * Math.PI * radius;

	const timerColor = {
		success: 'stroke-emerald-500',
		error: 'stroke-red-500',
		warning: 'stroke-amber-500',
		info: 'stroke-indigo-500'
	};

	const timerHtml = toastData.duration > 0 ? `
		<button type="button" class="absolute top-3 right-3 z-20 cursor-pointer hover:scale-110 transition-transform"
			data-dismiss-toast="${escapeAttr(toastData.id)}" title="Dismiss" aria-label="Dismiss notification">
			<svg class="w-6 h-6 -rotate-90 transform" viewBox="0 0 24 24">
				<circle cx="12" cy="12" r="${radius}" class="fill-transparent stroke-zinc-200 dark:stroke-zinc-800" stroke-width="2"></circle>
				<circle cx="12" cy="12" r="${radius}"
					class="fill-transparent ${timerColor[type] || timerColor.info} transition-[stroke-dashoffset] ease-linear"
					stroke-width="2"
					stroke-dasharray="${circumference}"
					stroke-dashoffset="0"
					style="transition-duration: ${toastData.duration}ms;"
					id="timer-${escapeAttr(toastData.id)}"></circle>
				<path d="M9 9l6 6M15 9l-6 6" class="stroke-zinc-400 dark:stroke-zinc-500 opacity-0 group-hover:opacity-100 transition-opacity" stroke-width="2" stroke-linecap="round"></path>
			</svg>
		</button>
	` : `
		<button type="button" data-dismiss-toast="${escapeAttr(toastData.id)}" aria-label="Dismiss notification"
			class="absolute top-3 right-3 z-20 text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors">
			<i data-lucide="x" class="w-5 h-5"></i>
		</button>
	`;

	let contentHtml = '';
	if (isRich) {
		const coverSrc = resolveCoverUrl(toastData.coverUrl);
		contentHtml = `
			<div class="flex p-3 gap-3 relative z-10">
				<div class="w-12 h-16 shrink-0 rounded-lg overflow-hidden bg-zinc-100 dark:bg-zinc-800 shadow-sm border border-zinc-200 dark:border-zinc-700">
					<img src="${escapeAttr(coverSrc)}" alt="" class="w-full h-full object-cover" loading="lazy">
				</div>
				<div class="flex-1 min-w-0 py-0.5 pr-6">
					<h4 class="text-sm font-bold text-zinc-900 dark:text-white truncate leading-tight mb-1">${escapeHtml(toastData.title || 'Notification')}</h4>
					<p class="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2 leading-relaxed">${escapeHtml(toastData.message)}</p>
				</div>
			</div>
		`;
	} else {
		const iconMap = {
			success: 'check-circle',
			error: 'alert-circle',
			warning: 'alert-triangle',
			info: 'info'
		};
		const iconColor = {
			success: 'text-emerald-500',
			error: 'text-red-500',
			warning: 'text-amber-500',
			info: 'text-zinc-500'
		};

		contentHtml = `
			<div class="flex items-center p-4 gap-3 pr-10 relative z-10">
				<div class="shrink-0 p-2 rounded-full bg-zinc-100 dark:bg-zinc-800 ${iconColor[type] || iconColor.info}">
					<i data-lucide="${iconMap[type] || 'info'}" class="w-5 h-5"></i>
				</div>
				<div class="flex-1">
					<p class="text-sm font-bold text-zinc-900 dark:text-white leading-tight">${escapeHtml(toastData.message)}</p>
				</div>
			</div>
		`;
	}

	let actionHtml = '';
	if (toastData.actionLabel && toastData.onAction) {
		actionHtml = `
			<div class="border-t border-zinc-100 dark:border-zinc-800/50 p-1 bg-zinc-50/50 dark:bg-zinc-900/50">
				<button type="button" id="action-${escapeAttr(toastData.id)}" class="w-full py-2 text-xs font-bold text-indigo-500 hover:text-indigo-600 dark:text-indigo-400 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 rounded-xl transition-colors flex items-center justify-center gap-2">
					${escapeHtml(toastData.actionLabel)}
					<i data-lucide="arrow-right" class="w-3 h-3"></i>
				</button>
			</div>
		`;
	}

	el.innerHTML = `${timerHtml}${contentHtml}${actionHtml}`;
	container.appendChild(el);

	const img = el.querySelector('img');
	if (img) {
		img.addEventListener('error', () => {
			img.style.display = 'none';
		});
	}

	const dismissBtn = el.querySelector('[data-dismiss-toast]');
	if (dismissBtn) {
		dismissBtn.addEventListener('click', () => dismissToastById(toastData.id));
	}

	if (toastData.actionLabel && toastData.onAction) {
		const btn = document.getElementById(`action-${toastData.id}`);
		if (btn) {
			btn.onclick = () => {
				toastData.onAction();
				dismissToastById(toastData.id);
			};
		}
	}

	safeCreateIcons(el);

	const toastObj = { id: toastData.id, el, duration: toastData.duration, timerId: null };
	activeToasts.push(toastObj);

	requestAnimationFrame(() => {
		el.classList.remove('translate-x-full', 'opacity-0');

		if (toastData.duration > 0) {
			const circle = document.getElementById(`timer-${toastData.id}`);
			let startTime = Date.now();
			let remaining = toastData.duration;

			if (circle) {
				circle.getBoundingClientRect();
				circle.style.strokeDashoffset = circumference;
			}
			toastObj.timerId = setTimeout(() => {
				dismissToastById(toastData.id);
			}, remaining);

			el.addEventListener('mouseenter', () => {
				const elapsed = Date.now() - startTime;
				remaining -= elapsed;
				if (toastObj.timerId) {
					clearTimeout(toastObj.timerId);
					toastObj.timerId = null;
				}
				if (circle) {
					const currentOffset = window.getComputedStyle(circle).strokeDashoffset;
					circle.style.transition = 'none';
					circle.style.strokeDashoffset = currentOffset;
				}
			});

			el.addEventListener('mouseleave', () => {
				if (!activeToasts.some((t) => t.id === toastData.id)) return;
				if (toastObj.timerId) {
					clearTimeout(toastObj.timerId);
					toastObj.timerId = null;
				}
				if (remaining <= 0) {
					dismissToastById(toastData.id);
					return;
				}
				startTime = Date.now();
				toastObj.timerId = setTimeout(() => {
					dismissToastById(toastData.id);
				}, remaining);

				if (circle) {
					circle.style.transition = `stroke-dashoffset ${remaining}ms linear`;
					circle.getBoundingClientRect();
					circle.style.strokeDashoffset = circumference;
				}
			});
		}
	});
}

function updateDismissAllButton() {
	const container = getContainer();
	let btn = document.getElementById('toast-dismiss-all');
	const count = activeToasts.length;

	if (count > 1) {
		if (!btn) {
			btn = document.createElement('button');
			btn.id = 'toast-dismiss-all';
			btn.type = 'button';
			btn.className = 'pointer-events-auto mb-2 px-4 py-2 text-xs font-bold text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-white bg-white/80 dark:bg-zinc-800/80 backdrop-blur rounded-full shadow-lg border border-zinc-200 dark:border-zinc-700 transition-all opacity-0 translate-y-4 hover:scale-105 active:scale-95';
			btn.innerText = 'Dismiss All';
			btn.onclick = dismissAllToasts;

			container.insertBefore(btn, container.firstChild);
			requestAnimationFrame(() => {
				btn.classList.remove('opacity-0', 'translate-y-4');
			});
		}
	} else if (btn) {
		btn.classList.add('opacity-0', 'translate-y-4');
		setTimeout(() => {
			if (activeToasts.length <= 1 && btn.parentElement) {
				btn.remove();
			}
		}, ToastConfig.animationDuration);
	}
}

export function dismissToastById(id) {
	const el = document.getElementById(id);
	const record = activeToasts.find((t) => t.id === id);
	if (record?.timerId) {
		clearTimeout(record.timerId);
		record.timerId = null;
	}
	activeToasts = activeToasts.filter((t) => t.id !== id);
	processQueue();

	if (!el) return;
	el.classList.add('translate-x-full', 'opacity-0');
	setTimeout(() => {
		if (el.parentElement) el.remove();
		updateDismissAllButton();
	}, ToastConfig.animationDuration);
}

export function showToast(message, type = 'info', duration = ToastConfig.defaultDuration, richOptions = {}) {
	enqueueToast({
		message,
		type,
		duration,
		...richOptions
	});
}

export function showActionToast(message, actionLabel, onAction) {
	enqueueToast({
		message,
		type: 'info',
		actionLabel,
		onAction,
		duration: 8000
	});
}

export function showRichToast(data) {
	enqueueToast(data);
}

export function dismissAllToasts() {
	queue = [];
	[...activeToasts].forEach((t) => dismissToastById(t.id));
}

window.showToast = showToast;
window.showActionToast = showActionToast;
window.showRichToast = showRichToast;
window.dismissAllToasts = dismissAllToasts;
window.dismissToastById = dismissToastById;
