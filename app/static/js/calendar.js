/**
 * @fileoverview Calendar controller for UpNext.
 * Coordinates release calendar modal lifecycle, view switching, event CRUD,
 * and delegates rendering & state to calendar submodules.
 * @module calendar
 */

import { state, isFieldVisible, setState } from './state.js';
import { escapeHtml, escapeAttr, resolveCoverUrl, safeCreateIcons } from './dom_utils.js';
import { formatLocalIsoDate } from './format_utils.js';
import { ICON_MAP } from './constants.js';
import { showToast, showRichToast } from './toast.js';
import { showConfirmationModal } from './main_helpers.js';
import {
	calendarState,
	getTypeTheme,
	loadReleasesForMonth,
	loadUpcomingReleases
} from './calendar/calendar_state.js';
import {
	renderMonthGrid,
	renderMonthView,
	renderUpcomingView,
	renderDayDetailPanel,
	handleCarouselWheel,
	handleCarouselDotClick
} from './calendar/calendar_render.js';

let globalClickTimer = null;
let closeModalTimer = null;
let closeDayDetailTimer = null;

function refreshActiveCalendarView(keepDayDetail = false) {
	if (calendarState.currentView === 'upcoming') {
		return loadUpcomingReleases().then(renderUpcomingView);
	}
	return loadReleasesForMonth().then(() => {
		renderMonthView();
		if (keepDayDetail && calendarState.selectedDay) {
			renderDayDetailPanel(calendarState.selectedDay);
		}
	});
}

// =============================================================================
// MODAL CONTROLS
// =============================================================================

/**
 * Opens the release calendar.
 * @param {'month'|'upcoming'|null} [view=null] - View for this opening only; defaults to the last one used
 */
export function openCalendarModal(view = null) {
	const modal = document.getElementById('calendarModal');
	if (!modal) return;

	if (closeModalTimer) {
		clearTimeout(closeModalTimer);
		closeModalTimer = null;
	}
	if (globalClickTimer) {
		clearTimeout(globalClickTimer);
		globalClickTimer = null;
	}

	const today = new Date();
	calendarState.currentYear = today.getFullYear();
	calendarState.currentMonth = today.getMonth();
	calendarState.currentView = view || state.calendarView || calendarState.currentView || 'month';

	modal.classList.remove('hidden');
	requestAnimationFrame(() => {
		modal.classList.remove('opacity-0');
		modal.querySelector('#calendarModalContent')?.classList.remove('scale-95');
	});

	updateViewToggle();
	refreshActiveCalendarView().then(updateViewToggle);
	safeCreateIcons(modal);

	globalClickTimer = setTimeout(() => {
		globalClickTimer = null;
		document.addEventListener('click', handleGlobalClick);
	}, 100);
}

function handleGlobalClick(e) {
	const sidebar = document.getElementById('calendarDayDetail');
	if (!sidebar || sidebar.classList.contains('hidden')) return;
	if (sidebar.contains(e.target)) return;
	if (e.target.closest('.calendar-day-cell') || e.target.closest('.carousel-card')) return;
	const addModal = document.getElementById('addEventModal');
	if (addModal && !addModal.classList.contains('hidden')) return;
	const confirmModal = document.getElementById('confirmationModal');
	if (confirmModal && !confirmModal.classList.contains('hidden')) return;
	const detailModal = document.getElementById('detailModal');
	if (detailModal && !detailModal.classList.contains('hidden')) return;
	closeDayDetail();
}

export function closeCalendarModal() {
	if (globalClickTimer) {
		clearTimeout(globalClickTimer);
		globalClickTimer = null;
	}
	document.removeEventListener('click', handleGlobalClick);

	const modal = document.getElementById('calendarModal');
	if (!modal) return;

	modal.classList.add('opacity-0');
	modal.querySelector('#calendarModalContent')?.classList.add('scale-95');

	if (closeModalTimer) clearTimeout(closeModalTimer);
	closeModalTimer = setTimeout(() => {
		modal.classList.add('hidden');
		closeDayDetail();
		closeMonthYearPicker();
		closeModalTimer = null;
	}, 200);
}

// =============================================================================
// VIEW CONTROLS & NAVIGATION
// =============================================================================

export function setCalendarView(view) {
	calendarState.currentView = view;
	setState('calendarView', view);
	updateViewToggle();
	refreshActiveCalendarView();
	closeDayDetail();
}

function setVisibleFlex(el, visible) {
	if (!el) return;
	el.style.display = '';
	el.classList.toggle('hidden', !visible);
	el.classList.toggle('flex', visible);
}

function updateViewToggle() {
	const monthBtn = document.getElementById('calViewMonth');
	const upcomingBtn = document.getElementById('calViewUpcoming');
	const monthNav = document.getElementById('monthNavNew');
	const todayBtn = document.getElementById('btnCalToday');
	const catchUpBtn = document.getElementById('btnCatchUp');
	const monthView = document.getElementById('calendarMonthView');
	const upcomingView = document.getElementById('calendarUpcomingView');

	const activeClass = ['bg-zinc-900', 'dark:bg-white', 'text-white', 'dark:text-black'];
	const inactiveClass = ['text-zinc-500', 'hover:text-zinc-900', 'dark:hover:text-white'];

	const isMonthHidden = !isFieldVisible('calendar_month');
	const isUpcomingHidden = !isFieldVisible('calendar_upcoming');

	if (isMonthHidden && isUpcomingHidden) {
		setVisibleFlex(monthBtn, false);
		setVisibleFlex(upcomingBtn, false);
		monthView?.classList.add('hidden');
		upcomingView?.classList.add('hidden');
		return;
	}

	if (isMonthHidden) {
		setVisibleFlex(monthBtn, false);
		if (calendarState.currentView === 'month') calendarState.currentView = 'upcoming';
	} else {
		setVisibleFlex(monthBtn, true);
	}

	if (isUpcomingHidden) {
		setVisibleFlex(upcomingBtn, false);
		if (calendarState.currentView === 'upcoming') calendarState.currentView = 'month';
	} else {
		setVisibleFlex(upcomingBtn, true);
	}

	if (calendarState.currentView === 'month') {
		monthBtn?.classList.remove(...inactiveClass);
		monthBtn?.classList.add(...activeClass);
		upcomingBtn?.classList.remove(...activeClass);
		upcomingBtn?.classList.add(...inactiveClass);

		setVisibleFlex(monthNav, true);
		setVisibleFlex(todayBtn, true);
		setVisibleFlex(catchUpBtn, false);

		monthView?.classList.remove('hidden');
		upcomingView?.classList.add('hidden');
	} else {
		upcomingBtn?.classList.remove(...inactiveClass);
		upcomingBtn?.classList.add(...activeClass);
		monthBtn?.classList.remove(...activeClass);
		monthBtn?.classList.add(...inactiveClass);

		setVisibleFlex(monthNav, false);
		setVisibleFlex(todayBtn, false);
		setVisibleFlex(catchUpBtn, true);

		monthView?.classList.add('hidden');
		upcomingView?.classList.remove('hidden');
	}
}

export function navigateMonth(delta) {
	calendarState.currentMonth += delta;
	if (calendarState.currentMonth > 11) {
		calendarState.currentMonth = 0;
		calendarState.currentYear++;
	} else if (calendarState.currentMonth < 0) {
		calendarState.currentMonth = 11;
		calendarState.currentYear--;
	}
	loadReleasesForMonth().then(renderMonthView);
}

export function goToToday() {
	const today = new Date();
	calendarState.currentYear = today.getFullYear();
	calendarState.currentMonth = today.getMonth();
	refreshActiveCalendarView();
}

export async function catchUpCal() {
	showConfirmationModal(
		'Catch Up on Releases?',
		'This will mark all overdue releases as read and remove them from your upcoming list.',
		async () => {
			try {
				const res = await fetch('/api/releases/catch-up', { method: 'POST' });
				if (res.ok) {
					showToast('All caught up!', 'success');
					if (calendarState.currentView === 'upcoming') {
						await loadUpcomingReleases().then(renderUpcomingView);
					}
				} else {
					showToast('Failed to update releases', 'error');
				}
			} catch (e) {
				console.error('Error catching up:', e);
				showToast('Error catching up', 'error');
			}
		},
		'info'
	);
}

// =============================================================================
// ADD / EDIT EVENT MODAL
// =============================================================================

export function openAddEventModal(release = null, dateStr = null) {
	const modal = document.getElementById('addEventModal');
	if (!modal) return;

	const deleteBtn = document.getElementById('btnDeleteEvent');
	const submitBtnLabel = document.getElementById('btnAddEventLabel');
	const modalTitle = document.getElementById('addEventModalTitle');
	const recurCheckbox = document.getElementById('addEventRecur');
	const recurWrapper = recurCheckbox?.parentElement?.parentElement;

	if (release) {
		calendarState.currentEditingId = release.id;
		calendarState.currentEditingTracked = release.isTracked !== false;
		if (modalTitle) modalTitle.textContent = 'Edit Release';
		if (submitBtnLabel) submitBtnLabel.textContent = 'Update';
		deleteBtn?.classList.remove('hidden');

		document.getElementById('addEventContent').value = release.content || '';
		document.getElementById('addEventDate').value = release.date.split('T')[0];
		document.getElementById('addEventTime').value = release.time || '';

		if (recurCheckbox) recurCheckbox.checked = false;
		recurWrapper?.classList.add('hidden');
		document.getElementById('recurrenceOptions')?.classList.add('hidden');

		if (release.item) {
			calendarState.selectedMediaItem = release.item;
			const searchEl = document.getElementById('addEventSearch');
			if (searchEl) {
				searchEl.value = '';
				searchEl.parentElement?.classList.add('hidden');
			}
			document.getElementById('addEventSuggestions')?.classList.add('hidden');

			const preview = document.getElementById('addEventSelectedItem');
			preview?.classList.remove('hidden');
			preview?.classList.add('flex');

			document.getElementById('selectedItemTitle').textContent = release.item.title || '';
			document.getElementById('selectedItemType').textContent = release.item.type || '';
			const coverImg = document.getElementById('selectedItemCover');
			if (coverImg) {
				const resolvedCover = resolveCoverUrl(release.item.coverUrl);
				coverImg.src = resolvedCover;
				if (resolvedCover) coverImg.loading = 'lazy';
			}
		} else {
			clearSelectedMediaItem();
		}
	} else {
		calendarState.currentEditingId = null;
		calendarState.currentEditingTracked = true;
		if (modalTitle) modalTitle.textContent = 'Add New Release';
		if (submitBtnLabel) submitBtnLabel.textContent = 'Create';
		deleteBtn?.classList.add('hidden');

		// Ensure recurrence option is visible again when opening Add mode after Edit mode
		recurWrapper?.classList.remove('hidden');

		document.getElementById('addEventSearch').value = '';
		document.getElementById('addEventContent').value = '';
		document.getElementById('addEventDate').value = dateStr || formatLocalIsoDate(new Date());
		document.getElementById('addEventTime').value = '';
		if (recurCheckbox) recurCheckbox.checked = false;
		document.getElementById('recurrenceFreq').value = 'weekly';
		document.getElementById('recurrenceCount').value = '12';
		document.getElementById('recurrenceUseCounter').checked = true;
		document.getElementById('recurrenceStartCount').value = '1';
		document.getElementById('recurrencePrefix').value = '';
		document.getElementById('startCountContainer')?.classList.remove('opacity-50');
		toggleRecurrence(false);

		document.getElementById('addEventSuggestions')?.classList.add('hidden');
		clearSelectedMediaItem();
	}

	modal.classList.remove('hidden');
}

export function prepareEditEvent(releaseId) {
	const release = calendarState.releases.find((r) => r.id == releaseId);
	if (release) openAddEventModal(release);
}

export function closeAddEventModal() {
	document.getElementById('addEventModal')?.classList.add('hidden');
}

export function searchMediaItems(query) {
	clearTimeout(calendarState.searchTimeout);
	const suggestions = document.getElementById('addEventSuggestions');
	if (!suggestions) return;

	if (!query || query.length < 2) {
		suggestions.classList.add('hidden');
		return;
	}

	calendarState.searchTimeout = setTimeout(() => {
		const lowerQuery = query.toLowerCase();
		const matches = (state.items || []).filter((item) => {
			const inTitle = (item.title || '').toLowerCase().includes(lowerQuery);
			const inAlt = (item.alternateTitles || []).some((a) => a.toLowerCase().includes(lowerQuery));
			const inAbbr = (item.abbreviations || []).some((a) => a.toLowerCase().includes(lowerQuery));
			return inTitle || inAlt || inAbbr;
		});

		const priorityStatuses = ['Planning', 'Anticipating', 'Reading/Watching'];
		matches.sort((a, b) => {
			const aPriority = priorityStatuses.includes(a.status);
			const bPriority = priorityStatuses.includes(b.status);
			if (aPriority && !bPriority) return -1;
			if (!aPriority && bPriority) return 1;
			return (a.title || '').localeCompare(b.title || '');
		});

		if (matches.length > 0) {
			suggestions.innerHTML = matches.slice(0, 10).map((item) => {
				const theme = getTypeTheme(item.type);
				const iconName = ICON_MAP[item.type] || 'box';
				const resolvedCover = resolveCoverUrl(item.coverUrl);
				const coverHtml = resolvedCover
					? `<img src="${escapeAttr(resolvedCover)}" alt="${escapeAttr(item.title || '')}"
						class="w-10 h-14 object-cover rounded shadow-sm bg-zinc-200 dark:bg-zinc-800 shrink-0" loading="lazy">`
					: `<div class="w-10 h-14 rounded shadow-sm ${theme.bg} text-white flex items-center justify-center shrink-0">
						<i data-lucide="${iconName}" class="w-4 h-4"></i>
					</div>`;

				return `
				<div onclick="selectMediaItem('${escapeAttr(item.id)}')"
					class="flex items-center gap-3 p-3 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors border-b border-zinc-100 dark:border-zinc-800/50 last:border-0">
					${coverHtml}
					<div class="flex-1 min-w-0">
						<h4 class="font-bold text-sm text-zinc-900 dark:text-white truncate">${escapeHtml(item.title || '')}</h4>
						<div class="flex items-center gap-2 text-xs mt-1">
							${item.status ? `
								<span class="${item.status === 'Planning' ? 'text-emerald-500' : 'text-zinc-500'} font-medium">
									${escapeHtml(item.status)}
								</span>
								<span class="text-zinc-300 dark:text-zinc-700">•</span>` : ''}
							<div class="flex items-center gap-1.5 ${theme.text} font-bold">
								<i data-lucide="${iconName}" class="w-3 h-3"></i>
								<span>${escapeHtml(item.type || '')}</span>
							</div>
						</div>
					</div>
				</div>`;
			}).join('');
			suggestions.classList.remove('hidden');
			safeCreateIcons(suggestions);
		} else {
			suggestions.classList.add('hidden');
		}
	}, 250);
}

export function selectMediaItem(itemId) {
	const item = (state.items || []).find((i) => i.id === itemId);
	if (!item) return;

	calendarState.selectedMediaItem = item;
	document.getElementById('addEventSearch')?.parentElement?.classList.add('hidden');
	document.getElementById('addEventSuggestions')?.classList.add('hidden');

	const preview = document.getElementById('addEventSelectedItem');
	preview?.classList.remove('hidden');
	preview?.classList.add('flex');

	document.getElementById('selectedItemTitle').textContent = item.title || '';
	document.getElementById('selectedItemType').textContent = item.type || '';
	const coverImg = document.getElementById('selectedItemCover');
	if (coverImg) {
		const resolvedCover = resolveCoverUrl(item.coverUrl);
		coverImg.src = resolvedCover;
		if (resolvedCover) coverImg.loading = 'lazy';
	}
}

export function clearSelectedMediaItem() {
	calendarState.selectedMediaItem = null;
	const search = document.getElementById('addEventSearch');
	if (search) {
		search.value = '';
		search.parentElement?.classList.remove('hidden');
	}
	const preview = document.getElementById('addEventSelectedItem');
	preview?.classList.add('hidden');
	preview?.classList.remove('flex');
}

export function toggleRecurrence(enabled) {
	const container = document.getElementById('recurrenceOptions');
	if (!container) return;

	container.classList.toggle('hidden', !enabled);
	container.querySelectorAll('input, select').forEach((input) => {
		input.disabled = !enabled;
	});
}

export async function submitNewEvent() {
	const content = document.getElementById('addEventContent')?.value || '';
	const date = document.getElementById('addEventDate')?.value || '';
	const time = document.getElementById('addEventTime')?.value || '';

	const isRecurring = document.getElementById('addEventRecur')?.checked;
	const recurrenceFreq = document.getElementById('recurrenceFreq')?.value || 'weekly';
	const recurrenceCount = document.getElementById('recurrenceCount')?.value || '12';
	const useCounter = document.getElementById('recurrenceUseCounter')?.checked;
	const startCount = document.getElementById('recurrenceStartCount')?.value || '1';
	const prefix = document.getElementById('recurrencePrefix')?.value || '';

	if (!date) {
		showToast('Date is required', 'error');
		return;
	}

	const isEdit = !!calendarState.currentEditingId;
	const payload = {
		date,
		time: time || null,
		content,
		itemId: calendarState.selectedMediaItem?.id || null,
		isTracked: isEdit ? calendarState.currentEditingTracked : true,
		recurrence: isRecurring ? {
			frequency: recurrenceFreq,
			count: parseInt(recurrenceCount, 10) || 1,
			useCounter,
			startCount: parseInt(startCount, 10) || 1,
			prefix: prefix.trim()
		} : null
	};

	const url = isEdit ? `/api/releases/${encodeURIComponent(calendarState.currentEditingId)}` : '/api/releases';
	const method = isEdit ? 'PUT' : 'POST';

	try {
		const response = await fetch(url, {
			method,
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});

		if (response.ok) {
			const item = calendarState.selectedMediaItem;
			const message = isEdit ? 'Event updated successfully.' : 'New event created.';
			if (item?.coverUrl) {
				showRichToast({
					title: isEdit ? `Updated Event: ${item.title}` : `New Event: ${item.title}`,
					message,
					coverUrl: item.coverUrl,
					type: 'success'
				});
			} else {
				showToast(isEdit ? 'Event updated' : 'Event created', 'success');
			}

			closeAddEventModal();
			await refreshActiveCalendarView(true);
		} else {
			showToast('Failed to save event', 'error');
		}
	} catch (error) {
		console.error('Error saving event:', error);
		showToast('Error saving event', 'error');
	}
}

export async function deleteEvent() {
	if (!calendarState.currentEditingId) return;

	showConfirmationModal(
		'Delete Event?',
		'Are you sure you want to delete this release event? This action cannot be undone.',
		async () => {
			try {
				const response = await fetch(`/api/releases/${encodeURIComponent(calendarState.currentEditingId)}`, {
					method: 'DELETE'
				});

				if (response.ok) {
					const item = calendarState.selectedMediaItem;
					if (item?.coverUrl) {
						showRichToast({
							title: 'Deleted Event',
							message: `Removed '${item.title}' from calendar.`,
							coverUrl: item.coverUrl,
							type: 'info'
						});
					} else {
						showToast('Event deleted', 'success');
					}

					closeAddEventModal();
					await refreshActiveCalendarView(true);
				} else {
					showToast('Failed to delete event', 'error');
				}
			} catch (error) {
				console.error('Error deleting event:', error);
				showToast('Error deleting event', 'error');
			}
		},
		'warning'
	);
}

// =============================================================================
// MONTH / YEAR PICKER & DAY DETAIL
// =============================================================================

export function openMonthYearPicker() {
	const picker = document.getElementById('monthYearPicker');
	if (!picker) return;

	calendarState.pickerYear = calendarState.currentYear;
	picker.classList.remove('hidden');
	picker.classList.add('flex');
	renderMonthGrid();
	safeCreateIcons(picker);
}

export function closeMonthYearPicker() {
	const picker = document.getElementById('monthYearPicker');
	if (!picker) return;
	picker.classList.add('hidden');
	picker.classList.remove('flex');
}

export function changePickerYear(delta) {
	calendarState.pickerYear += delta;
	const label = document.getElementById('pickerYearLabel');
	if (label) label.textContent = calendarState.pickerYear;
	renderMonthGrid();
}

export function selectMonth(month) {
	calendarState.currentYear = calendarState.pickerYear;
	calendarState.currentMonth = month;
	closeMonthYearPicker();
	loadReleasesForMonth().then(renderMonthView);
}

export function showDayDetail(dateStr) {
	if (closeDayDetailTimer) {
		clearTimeout(closeDayDetailTimer);
		closeDayDetailTimer = null;
	}
	renderDayDetailPanel(dateStr);
}

export function closeDayDetail() {
	const panel = document.getElementById('calendarDayDetail');
	if (!panel) return;

	if (closeDayDetailTimer) clearTimeout(closeDayDetailTimer);
	panel.classList.add('translate-x-full');
	closeDayDetailTimer = setTimeout(() => {
		panel.classList.add('hidden');
		closeDayDetailTimer = null;
	}, 300);

	calendarState.selectedDay = null;
}

export function handleReleaseClick(el, _releaseId, itemId) {
	if (el.classList.contains('is-expanded')) {
		if (itemId && window.openDetail) window.openDetail(itemId);
	} else {
		document.querySelectorAll('.release-item.is-expanded').forEach((item) => {
			if (item !== el) {
				item.classList.remove('is-expanded');
				item.querySelector('.title-el')?.classList.add('line-clamp-2');
				item.querySelector('.desc-el')?.classList.add('line-clamp-2');
			}
		});

		el.classList.add('is-expanded');
		el.querySelector('.title-el')?.classList.remove('line-clamp-2');
		el.querySelector('.desc-el')?.classList.remove('line-clamp-2');
	}
}

export async function deleteRelease(id) {
	showConfirmationModal(
		'Remove Event?',
		'Are you sure you want to remove this event from the calendar?',
		async () => {
			try {
				const rel = calendarState.releases?.find((r) => r.id == id);
				const foundItem = rel?.item || null;

				const res = await fetch(`/api/releases/${encodeURIComponent(id)}`, { method: 'DELETE' });
				if (res.ok) {
					await refreshActiveCalendarView(true);
					if (foundItem?.coverUrl) {
						showRichToast({
							title: 'Event Removed',
							message: `Removed '${foundItem.title}' from calendar.`,
							coverUrl: foundItem.coverUrl,
							type: 'info'
						});
					} else {
						showToast('Event removed from calendar', 'info');
					}
				} else {
					showToast('Failed to remove release', 'error');
				}
			} catch (e) {
				console.error('Error deleting release:', e);
				showToast('Error deleting release', 'error');
			}
		},
		'warning'
	);
}

export async function toggleReleaseSeen(id, currentIsTracked) {
	try {
		const rel = calendarState.releases?.find((r) => r.id == id);
		const foundItem = rel?.item || null;

		const res = await fetch(`/api/releases/${encodeURIComponent(id)}`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ isTracked: !currentIsTracked })
		});

		if (res.ok) {
			await refreshActiveCalendarView(true);

			const action = currentIsTracked ? 'Marked as Seen' : 'Marked as Unseen';
			const toastType = currentIsTracked ? 'success' : 'info';
			if (foundItem?.coverUrl) {
				showRichToast({
					title: action,
					message: foundItem.title || '',
					coverUrl: foundItem.coverUrl,
					type: toastType
				});
			} else {
				showToast(`${action}: ${foundItem ? foundItem.title : 'Event'}`, toastType);
			}
		}
	} catch (e) {
		console.error('Error updating release:', e);
	}
}

// =============================================================================
// WINDOW BINDINGS
// =============================================================================

window.openCalendarModal = openCalendarModal;
window.closeCalendarModal = closeCalendarModal;
window.setCalendarView = setCalendarView;
window.navigateMonth = navigateMonth;
window.goToToday = goToToday;
window.selectMonth = selectMonth;
window.showDayDetail = showDayDetail;
window.closeDayDetail = closeDayDetail;
window.openAddEventModal = openAddEventModal;
window.closeAddEventModal = closeAddEventModal;
window.searchMediaItems = searchMediaItems;
window.selectMediaItem = selectMediaItem;
window.clearSelectedMediaItem = clearSelectedMediaItem;
window.submitNewEvent = submitNewEvent;
window.deleteEvent = deleteEvent;
window.toggleRecurrence = toggleRecurrence;
window.openMonthYearPicker = openMonthYearPicker;
window.closeMonthYearPicker = closeMonthYearPicker;
window.changePickerYear = changePickerYear;
window.handleCarouselWheel = handleCarouselWheel;
window.handleCarouselDotClick = handleCarouselDotClick;
window.deleteRelease = deleteRelease;
window.toggleReleaseSeen = toggleReleaseSeen;
window.handleReleaseClick = handleReleaseClick;
window.catchUpCal = catchUpCal;
window.prepareEditEvent = prepareEditEvent;
