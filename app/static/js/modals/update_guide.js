/**
 * @fileoverview Update guide modal controller for UpNext.
 * Displays release notes via local Marked + sanitized HTML and guides updates.
 * @module modals/update_guide
 */

import { sanitizeRichHtml, sanitizeUrl, escapeHtml, safeCreateIcons } from '../dom_utils.js';
import { showToast } from '../toast.js';

let closeTimer = null;

/**
 * Opens the update guide modal and populates release notes & download URL.
 * @param {string} version
 * @param {string} url
 * @param {string|null} [releaseNotes]
 * @param {string|null} [currentVersion]
 */
export function openUpdateGuide(version, url, releaseNotes = null, currentVersion = null) {
	const modal = document.getElementById('updateGuideModal');
	const backdrop = document.getElementById('updateGuideBackdrop');
	const panel = document.getElementById('updateGuidePanel');
	const verEl = document.getElementById('updateGuideVersion');
	const curVerEl = document.getElementById('updateCurrentVersionDisplay');
	const btnDownload = document.getElementById('updateGuideDownloadBtn');
	const mdContainer = document.getElementById('markdownContent');

	if (!modal) return;
	if (closeTimer) {
		clearTimeout(closeTimer);
		closeTimer = null;
	}

	if (verEl && version) {
		verEl.textContent = version.startsWith('v') ? version : `v${version}`;
	}
	if (curVerEl && currentVersion) {
		curVerEl.textContent = currentVersion.startsWith('v') ? currentVersion : `v${currentVersion}`;
	}
	if (btnDownload) {
		btnDownload.href = sanitizeUrl(url || 'https://github.com/TenKdoToLami/UpNext/releases', 'https://github.com/TenKdoToLami/UpNext/releases');
	}

	const notes = releaseNotes || window.latestUpdateData?.releaseNotes;
	if (mdContainer) {
		if (notes) {
			if (window.marked?.parse) {
				mdContainer.innerHTML = sanitizeRichHtml(window.marked.parse(notes));
			} else {
				mdContainer.innerHTML = `<pre class="whitespace-pre-wrap font-sans text-sm">${escapeHtml(notes)}</pre>`;
			}
		} else {
			mdContainer.innerHTML = '<p class="text-zinc-500 italic">Release notes not available. Check GitHub for details.</p>';
		}
	}

	showUpdateStep(1);
	modal.classList.remove('hidden');

	requestAnimationFrame(() => {
		backdrop?.classList.remove('opacity-0');
		if (panel) {
			panel.classList.remove('opacity-0', 'scale-95');
			panel.classList.add('opacity-100', 'scale-100');
		}
	});

	safeCreateIcons(modal);
}

/**
 * Closes the update guide modal with fade animation.
 */
export function closeUpdateGuide() {
	const modal = document.getElementById('updateGuideModal');
	const backdrop = document.getElementById('updateGuideBackdrop');
	const panel = document.getElementById('updateGuidePanel');
	if (!modal) return;

	backdrop?.classList.add('opacity-0');
	if (panel) {
		panel.classList.remove('opacity-100', 'scale-100');
		panel.classList.add('opacity-0', 'scale-95');
	}

	if (closeTimer) clearTimeout(closeTimer);
	closeTimer = setTimeout(() => {
		modal.classList.add('hidden');
		closeTimer = null;
	}, 200);
}

/**
 * Switches between Step 1 (Release Notes) and Step 2 (Install Guide).
 * @param {number} stepNum
 */
export function showUpdateStep(stepNum) {
	const step1 = document.getElementById('stepReleaseNotes');
	const step2 = document.getElementById('stepInstallGuide');
	const btnBack = document.getElementById('btnBack');
	const spacer = document.getElementById('spacerLeft');
	const btnNext = document.getElementById('btnNext');
	const btnDone = document.getElementById('btnDone');

	if (stepNum === 1) {
		step1?.classList.remove('hidden');
		step2?.classList.add('hidden');
		btnBack?.classList.add('hidden');
		spacer?.classList.remove('hidden');
		btnNext?.classList.remove('hidden');
		btnDone?.classList.add('hidden');
		btnDone?.classList.remove('inline-flex');
	} else {
		step1?.classList.add('hidden');
		step2?.classList.remove('hidden');
		btnBack?.classList.remove('hidden');
		spacer?.classList.add('hidden');
		btnNext?.classList.add('hidden');
		btnDone?.classList.remove('hidden');
		btnDone?.classList.add('inline-flex');
	}
}

/**
 * Sends a shutdown signal to the backend so the user can replace binaries cleanly.
 */
export async function triggerAppShutdown() {
	try {
		showToast('Closing UpNext...', 'info');
		await fetch('/api/system/shutdown', { method: 'POST' });
		setTimeout(() => {
			window.close();
			document.body.innerHTML = '<div style="display:flex;height:100vh;justify-content:center;align-items:center;font-family:sans-serif;background:#18181b;color:white;"><h1>UpNext Closed. You may close this tab and finish updating.</h1></div>';
		}, 500);
	} catch (e) {
		showToast(`Failed to close automatically: ${e.message}`, 'error');
	}
}

window.openUpdateGuide = openUpdateGuide;
window.closeUpdateGuide = closeUpdateGuide;
window.showUpdateStep = showUpdateStep;
window.triggerAppShutdown = triggerAppShutdown;
