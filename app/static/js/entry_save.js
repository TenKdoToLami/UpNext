/**
 * @fileoverview Wizard / Edit Mode entry form collection and submission handler.
 * @module entry_save
 */

import { state } from './state.js';
import { loadItems, saveItem, saveTag } from './api_service.js';
import { safeCreateIcons, getRandomPastelHex } from './dom_utils.js';
import { closeModal } from './main_helpers.js';
import { showToast, showRichToast } from './toast.js';

const REVIEW_STEP = 8;

let isWizardSaving = false;

function getIntOrNull(id) {
	return parseInt(document.getElementById(id)?.value, 10) || null;
}

/**
 * Collects item fields from the wizard/edit DOM and commits any pending inline inputs.
 * @returns {Promise<Object>} Item payload ready for serialization
 */
async function collectEntryFormData() {
	const status = document.getElementById('status')?.value || 'Planning';
	const ratingEl = document.getElementById('rating');
	const rawRating = parseInt(ratingEl?.value, 10);
	// Choosing "Completed" presets a rating; drop it if the user saved before ever reaching that step
	const skippedReview = !state.isEditMode && state.maxReachedStep < REVIEW_STEP;
	const isUnrated = ratingEl?.dataset?.unrated === '1' || skippedReview;
	const releaseDate = document.getElementById('releaseDate')?.value || null;

	const data = {
		id: document.getElementById('itemId')?.value || '',
		type: document.getElementById('type')?.value || '',
		status,
		title: document.getElementById('title')?.value || 'Untitled',
		authors: [...state.currentAuthors],
		alternateTitles: [...state.currentAlternateTitles],
		universe: document.getElementById('universe')?.value || '',
		series: document.getElementById('series')?.value || '',
		seriesNumber: document.getElementById('seriesNumber')?.value || '',
		description: document.getElementById('description')?.value || '',
		notes: document.getElementById('notes')?.value || '',
		review: document.getElementById('review')?.value || '',
		progress: document.getElementById('progress')?.value || '',
		rating: status === 'Planning' || isUnrated
			? null
			: (Number.isNaN(rawRating) || rawRating < 1 ? null : rawRating),
		children: [...state.currentChildren],
		externalLinks: [...state.currentLinks],
		isHidden: Boolean(document.getElementById('isHidden')?.checked),
		abbreviations: [...state.currentAbbreviations],
		tags: [...state.currentTags],
		releaseDate,
		releaseDatePrecision: releaseDate
			? (document.getElementById('releaseDatePrecision')?.value || 'day')
			: '',
		episodeCount: getIntOrNull('episodeCount'),
		volumeCount: getIntOrNull('volumeCount'),
		chapterCount: getIntOrNull('chapterCount'),
		pageCount: getIntOrNull('pageCount'),
		wordCount: getIntOrNull('wordCount'),
		avgDurationMinutes: getIntOrNull('avgDurationMinutes'),
		rereadCount: parseInt(document.getElementById('rereadCount')?.value, 10) || 0,
		startedAt: document.getElementById('startedAt')?.value || null,
		completedAt: document.getElementById('completedAt')?.value || null
	};

	const pendingAuth = document.getElementById('authorInput')?.value?.trim();
	if (pendingAuth && !data.authors.includes(pendingAuth)) data.authors.push(pendingAuth);

	const pendingTag = document.getElementById('tagInput')?.value?.trim();
	if (pendingTag && !data.tags.includes(pendingTag)) {
		data.tags.push(pendingTag);
		if (!state.allTags?.[pendingTag]) {
			try {
				await saveTag(pendingTag, getRandomPastelHex(), '');
			} catch (tagErr) {
				console.warn('Failed to persist pending tag metadata:', tagErr);
			}
		}
	}

	const pendingAltTitle = document.getElementById('altTitleInput')?.value?.trim();
	if (pendingAltTitle && !data.alternateTitles.includes(pendingAltTitle)) {
		data.alternateTitles.push(pendingAltTitle);
	}

	const pendingAbbr = document.getElementById('abbrInput')?.value?.trim().toUpperCase();
	if (pendingAbbr && !data.abbreviations.includes(pendingAbbr)) {
		data.abbreviations.push(pendingAbbr);
	}

	return data;
}

async function createLinkedCalendarRelease(itemId) {
	const addToCalendar = document.getElementById('addToCalendar');
	const calDateRaw = document.getElementById('calDate')?.value;
	if (!addToCalendar?.checked || !itemId || !calDateRaw) return false;

	const calPayload = {
		date: calDateRaw,
		content: document.getElementById('calContent')?.value || '',
		itemId,
		isTracked: true
	};

	if (document.getElementById('calRecurring')?.checked) {
		calPayload.recurrence = {
			frequency: document.getElementById('calFreq')?.value || 'weekly',
			count: parseInt(document.getElementById('calCount')?.value, 10) || 12,
			useCounter: Boolean(document.getElementById('calUseCounter')?.checked),
			startCount: parseInt(document.getElementById('calStartCount')?.value, 10) || 1,
			prefix: document.getElementById('calPrefix')?.value || ''
		};
	}

	try {
		const calRes = await fetch('/api/releases', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(calPayload)
		});
		if (!calRes.ok) showToast('Item saved, but failed to create calendar events.', 'warning');
		return calRes.ok;
	} catch (calErr) {
		console.error('Failed to create calendar events:', calErr);
		showToast('Item saved, but failed to create calendar events.', 'warning');
		return false;
	}
}

async function finishQuickAdd() {
	const overlay = document.createElement('div');
	overlay.className = 'fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm animate-enter';
	overlay.innerHTML = `
		<div class="bg-white dark:bg-zinc-900 rounded-3xl p-8 flex flex-col items-center gap-4 shadow-2xl transform scale-110 border border-zinc-200 dark:border-zinc-800">
			<div class="w-16 h-16 rounded-full bg-emerald-500/10 flex items-center justify-center">
				<i data-lucide="check" class="w-8 h-8 text-emerald-500"></i>
			</div>
			<h3 class="text-xl font-bold text-zinc-800 dark:text-white">Saved</h3>
		</div>
	`;
	document.body.appendChild(overlay);
	safeCreateIcons(overlay);

	await new Promise((r) => setTimeout(r, 800));
	if (window.pywebview?.api) {
		await window.pywebview.api.notify_update();
		await window.pywebview.api.close_quick_add();
	}
	window.close();
}

export async function saveEntry() {
	if (isWizardSaving) return;
	const saveButtons = ['submitBtn', 'saveNowBtn'].map((id) => document.getElementById(id)).filter(Boolean);

	try {
		isWizardSaving = true;
		saveButtons.forEach((btn) => {
			btn.disabled = true;
			btn.classList.add('opacity-50', 'cursor-not-allowed');
			btn.innerHTML = '<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Saving';
			safeCreateIcons(btn);
		});

		const editorArea = document.getElementById('imageEditorArea');
		if (editorArea && !editorArea.classList.contains('hidden') && window.imageEditor?.saveCropPromise) {
			try {
				await window.imageEditor.saveCropPromise();
			} catch (err) {
				console.warn('Failed to auto-save crop:', err);
			}
		}

		const data = await collectEntryFormData();
		const formData = new FormData();
		formData.append('data', JSON.stringify(data));

		const file = document.getElementById('coverImage')?.files?.[0];
		if (file) {
			formData.append('image', file);
		} else {
			const externalUrl = document.getElementById('previewImg')?.dataset?.externalUrl;
			if (externalUrl) formData.append('cover_url', externalUrl);
		}

		const savedItem = await saveItem(formData);
		const calendarCreated = await createLinkedCalendarRelease(savedItem.item?.id);

		if (document.body.classList.contains('quick-add-mode')) {
			await finishQuickAdd();
			return;
		}

		const wasEditMode = state.isEditMode;
		state.isDirty = false;
		closeModal();
		await loadItems();

		const actionMsg = wasEditMode
			? 'Item updated successfully.'
			: (calendarCreated ? 'Added to library & calendar.' : 'Added to library.');

		showRichToast({
			title: wasEditMode ? `Updated '${savedItem.item.title}'` : `Added '${savedItem.item.title}'`,
			message: actionMsg,
			coverUrl: savedItem.item.coverUrl,
			type: 'success'
		});
	} catch (e) {
		console.error('Error saving entry:', e);
		showToast(`Failed to save entry: ${e.message}`, 'error');
	} finally {
		isWizardSaving = false;
		saveButtons.forEach((btn) => {
			btn.disabled = false;
			btn.classList.remove('opacity-50', 'cursor-not-allowed');
			if (btn.id === 'saveNowBtn') btn.textContent = 'Save now';
			else btn.textContent = state.isEditMode ? 'Save Changes' : 'Finish';
		});
	}
}

window.saveEntry = saveEntry;
