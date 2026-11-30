/**
 * @fileoverview Info/Guides modal controls for UpNext.
 * @module modals/info_modal
 */

import { safeCreateIcons } from '../dom_utils.js';

/**
 * Opens the info/guides modal with fade animation.
 */
export function openInfoModal() {
	const modal = document.getElementById('infoModal');
	if (!modal) return;
	modal.classList.remove('hidden');
	setTimeout(() => modal.classList.remove('opacity-0'), 10);
	safeCreateIcons(modal);
}

/**
 * Closes the info/guides modal with fade animation.
 */
export function closeInfoModal() {
	const modal = document.getElementById('infoModal');
	if (!modal) return;
	modal.classList.add('opacity-0');
	setTimeout(() => modal.classList.add('hidden'), 200);
}

/**
 * Switches between 'general' and 'shortcuts' tabs in the Info modal.
 * @param {'general'|'shortcuts'} tab
 */
export function switchInfoTab(tab) {
	document.querySelectorAll('#infoModal [id^="infoTab-"]').forEach((el) => el.classList.add('hidden'));
	document.getElementById(`infoTab-${tab}`)?.classList.remove('hidden');

	document.querySelectorAll('#infoModal [id^="tabBtn-"]').forEach((btn) => {
		btn.classList.remove('border-indigo-500', 'text-indigo-500');
		btn.classList.add('border-transparent', 'text-zinc-500', 'dark:text-zinc-400');
	});

	const activeBtn = document.getElementById(`tabBtn-${tab}`);
	if (activeBtn) {
		activeBtn.classList.remove('border-transparent', 'text-zinc-500', 'dark:text-zinc-400');
		activeBtn.classList.add('border-indigo-500', 'text-indigo-500');
	}
}

window.openInfoModal = openInfoModal;
window.closeInfoModal = closeInfoModal;
window.switchInfoTab = switchInfoTab;
