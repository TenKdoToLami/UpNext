/**
 * @fileoverview Cover image batch optimization modal and SSE progress stream handler.
 * @module settings/image_optimizer
 */

import { state } from '../state.js';
import { showToast } from '../toast.js';

function updateOptimizationProgress(percent, message) {
	const bar = document.getElementById('optProgressBar');
	const text = document.getElementById('optStatusText');
	const pctText = document.getElementById('optProgressPercent');

	if (bar) bar.style.width = `${percent}%`;
	if (text) text.innerText = message;
	if (pctText) pctText.innerText = `${Math.round(percent)}%`;
}

function syncOptFormatUI(format) {
	const qualityContainer = document.getElementById('optQualityContainer');
	if (qualityContainer) {
		qualityContainer.classList.toggle('hidden', format === 'image/png');
	}
}

/**
 * Opens the image optimization modal and resets its state.
 */
export function openOptimizationModal() {
	const modal = document.getElementById('optimizationModal');
	if (!modal) return;

	document.getElementById('optConfigSection')?.classList.remove('hidden');
	document.getElementById('optConfirmSection')?.classList.add('hidden');
	document.getElementById('optProgressSection')?.classList.add('hidden');
	document.getElementById('optResultSection')?.classList.add('hidden');

	document.getElementById('optRunBtn')?.classList.remove('hidden');
	document.getElementById('optConfirmBtn')?.classList.add('hidden');

	const closeBtn = document.getElementById('optCloseBtn');
	if (closeBtn) {
		closeBtn.innerText = 'Cancel';
		closeBtn.disabled = false;
		closeBtn.classList.remove('opacity-50', 'cursor-not-allowed');
	}

	updateOptimizationProgress(0, 'Ready');

	modal.classList.remove('hidden');
	void modal.offsetWidth;
	modal.classList.remove('opacity-0');
	document.getElementById('optimizationModalContent')?.classList.remove('scale-95');

	const currentWidth = state.appSettings?.imageSettings?.width || 800;
	const currentFormat = state.appSettings?.imageSettings?.format || 'image/webp';
	const currentQuality = state.appSettings?.imageSettings?.quality
		? Math.round(state.appSettings.imageSettings.quality * 100)
		: 85;

	const widthSelect = document.getElementById('optWidth');
	if (widthSelect) widthSelect.value = String(currentWidth);

	const formatSelect = document.getElementById('optFormat');
	if (formatSelect) {
		formatSelect.value = currentFormat;
		formatSelect.onchange = () => syncOptFormatUI(formatSelect.value);
		syncOptFormatUI(currentFormat);
	}

	const qualityInput = document.getElementById('optQuality');
	const qualityVal = document.getElementById('optQualityVal');
	if (qualityInput) qualityInput.value = String(currentQuality);
	if (qualityVal) qualityVal.innerText = `${currentQuality}%`;
}

/**
 * Shows the confirmation step with selected settings.
 */
export function confirmOptimization() {
	const width = document.getElementById('optWidth')?.value || '800';
	const format = document.getElementById('optFormat')?.value || 'image/webp';
	const quality = document.getElementById('optQuality')?.value || '85';

	const confirmW = document.getElementById('confirmWidth');
	const confirmF = document.getElementById('confirmFormat');
	const confirmQ = document.getElementById('confirmQuality');
	if (confirmW) confirmW.innerText = `${width}px`;
	if (confirmF) confirmF.innerText = (format.split('/')[1] || format).toUpperCase();
	if (confirmQ) confirmQ.innerText = format === 'image/png' ? 'Lossless' : `${quality}%`;

	document.getElementById('optConfigSection')?.classList.add('hidden');
	document.getElementById('optConfirmSection')?.classList.remove('hidden');
	document.getElementById('optRunBtn')?.classList.add('hidden');
	document.getElementById('optConfirmBtn')?.classList.remove('hidden');
}

/**
 * Closes the optimization modal with animation.
 */
export function closeOptimizationModal() {
	const modal = document.getElementById('optimizationModal');
	if (!modal) return;
	modal.classList.add('opacity-0');
	document.getElementById('optimizationModalContent')?.classList.add('scale-95');
	setTimeout(() => modal.classList.add('hidden'), 200);
}

/**
 * Executes image optimization and streams Server-Sent Events with proper chunk buffering.
 */
export async function runOptimization() {
	const width = document.getElementById('optWidth')?.value || 800;
	const format = document.getElementById('optFormat')?.value || 'image/webp';
	const quality = document.getElementById('optQuality')?.value || 85;

	document.getElementById('optConfigSection')?.classList.add('hidden');
	document.getElementById('optConfirmSection')?.classList.add('hidden');
	document.getElementById('optProgressSection')?.classList.remove('hidden');
	document.getElementById('optRunBtn')?.classList.add('hidden');
	document.getElementById('optConfirmBtn')?.classList.add('hidden');

	const closeBtn = document.getElementById('optCloseBtn');
	if (closeBtn) {
		closeBtn.innerText = 'Close';
		closeBtn.disabled = true;
		closeBtn.classList.add('opacity-50', 'cursor-not-allowed');
	}

	let streamFinished = false;
	const handleSsePayload = (data) => {
		if (data.error) {
			streamFinished = true;
			showToast(data.error, 'error');
			closeOptimizationModal();
			return 'stop';
		}

		if (data.done) {
			streamFinished = true;
			document.getElementById('optProgressSection')?.classList.add('hidden');
			document.getElementById('optResultSection')?.classList.remove('hidden');

			const countEl = document.getElementById('optResultCount');
			const spaceEl = document.getElementById('optResultSpace');
			if (countEl) countEl.innerText = String(data.stats?.processed ?? 0);
			if (spaceEl) spaceEl.innerText = `${data.stats?.savedMB ?? 0} MB`;

			if (closeBtn) {
				closeBtn.disabled = false;
				closeBtn.classList.remove('opacity-50', 'cursor-not-allowed');
			}
			showToast('Optimization Complete!', 'success');
			return 'stop';
		}

		if (data.total > 0) {
			updateOptimizationProgress((data.progress / data.total) * 100, data.message || 'Processing...');
		} else {
			updateOptimizationProgress(0, data.message || 'Initializing...');
		}
		return 'continue';
	};

	try {
		const response = await fetch('/api/admin/optimize-images', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ width, format, quality })
		});

		if (!response.ok) {
			let errMsg = `Server error (${response.status})`;
			try {
				const errJson = await response.json();
				if (errJson.message) errMsg = errJson.message;
			} catch (_) { /* ignore non-JSON body */ }
			throw new Error(errMsg);
		}

		if (!response.body) {
			throw new Error('Response body is not streamable.');
		}

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';

		while (true) {
			const { done, value } = await reader.read();
			if (done) break;

			buffer += decoder.decode(value, { stream: true });
			const events = buffer.split(/\r?\n\r?\n/);
			buffer = events.pop() || '';

			for (const eventText of events) {
				for (const line of eventText.split(/\r?\n/)) {
					if (!line.startsWith('data: ')) continue;
					try {
						const payload = JSON.parse(line.slice(6));
						if (handleSsePayload(payload) === 'stop') return;
					} catch (e) {
						console.warn('Failed to parse SSE event:', e);
					}
				}
			}
		}

		// Flush remaining decoder bytes
		buffer += decoder.decode();
		for (const line of buffer.split(/\r?\n/)) {
			if (!line.startsWith('data: ')) continue;
			try {
				const payload = JSON.parse(line.slice(6));
				if (handleSsePayload(payload) === 'stop') return;
			} catch (e) {
				console.warn('Failed to parse trailing SSE event:', e);
			}
		}

		if (!streamFinished) {
			if (closeBtn) {
				closeBtn.disabled = false;
				closeBtn.classList.remove('opacity-50', 'cursor-not-allowed');
			}
			showToast('Optimization stream closed unexpectedly before completion.', 'error');
		}
	} catch (e) {
		console.error('Optimization failed', e);
		if (closeBtn) {
			closeBtn.disabled = false;
			closeBtn.classList.remove('opacity-50', 'cursor-not-allowed');
		}
		showToast(`Optimization failed: ${e.message}`, 'error');
		closeOptimizationModal();
	}
}

window.openOptimizationModal = openOptimizationModal;
window.closeOptimizationModal = closeOptimizationModal;
window.confirmOptimization = confirmOptimization;
window.runOptimization = runOptimization;
