/**
 * @fileoverview Mobile Agenda Release Calendar and Library Statistics charts.
 * @module mobile/mobile_calendar_stats
 */

import { state } from '../state.js';
import { MEDIA_TYPES, STATUS_TYPES, RATING_LABELS } from '../constants.js';
import { escapeHtml, escapeAttr } from '../dom_utils.js';
import { isItemInTimeframe } from '../stats/stats_calc.js';
import { openSheet, mobileToast, refreshIcons } from './mobile_nav_stack.js';

let activeCharts = [];
let activeTimeframe = 'all';

function destroyCharts() {
	for (const ch of activeCharts) {
		try {
			ch.destroy();
		} catch {
			// Ignore
		}
	}
	activeCharts = [];
}

export async function refreshOverdueBadge() {
	const badge = document.getElementById('mOverdueBadge');
	if (!badge) return;
	try {
		const resp = await fetch('/api/releases/overdue?limit=1');
		if (!resp.ok) return;
		const data = await resp.json();
		const count = Number(data.count || 0);
		badge.textContent = count > 99 ? '99+' : String(count);
		badge.classList.toggle('m-hidden', count <= 0);
	} catch {
		// Ignore network error
	}
}

export async function renderCalendarTab() {
	const container = document.getElementById('mTabCalendar');
	if (!container) return;
	container.innerHTML = '<div class="m-empty">Loading schedule...</div>';

	const today = new Date();
	const fromIso = new Date(today.getTime() - 14 * 86400000).toISOString().slice(0, 10);
	const toIso = new Date(today.getTime() + 60 * 86400000).toISOString().slice(0, 10);
	const todayIso = today.toISOString().slice(0, 10);

	try {
		const [relResp, ovResp] = await Promise.all([
			fetch(`/api/releases?from=${fromIso}&to=${toIso}`),
			fetch('/api/releases/overdue?limit=25')
		]);
		const releases = relResp.ok ? await relResp.json() : [];
		const overdueData = ovResp.ok ? await ovResp.json() : { count: 0, items: [] };
		const overdueCount = Number(overdueData.count || 0);

		// Group releases by YYYY-MM-DD
		const byDate = new Map();
		for (const r of releases) {
			if (!r.date) continue;
			if (!byDate.has(r.date)) byDate.set(r.date, []);
			byDate.get(r.date).push(r);
		}
		const sortedDates = Array.from(byDate.keys()).sort();

		container.innerHTML = `
			<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
				<div style="font-size:18px;font-weight:800;">Release Schedule</div>
				<button type="button" id="mAddReleaseBtn" class="m-btn m-btn-primary" style="min-height:36px;">
					<i data-lucide="plus" style="width:15px;height:15px;"></i>
					<span>Add Event</span>
				</button>
			</div>

			${overdueCount > 0 ? `
				<div class="m-section" style="border-color:var(--m-warn);background:var(--m-warn-soft);">
					<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
						<div>
							<div style="font-weight:800;font-size:14px;">${overdueCount} Overdue ${overdueCount === 1 ? 'Release' : 'Releases'}</div>
							<div style="font-size:12px;color:var(--m-text-muted);">Mark past tracked airings as caught up</div>
						</div>
						<button type="button" id="mCatchUpBtn" class="m-btn m-btn-primary" style="min-height:36px;flex-shrink:0;">Catch Up</button>
					</div>
				</div>
			` : ''}

			${sortedDates.length === 0 ? `
				<div class="m-empty">
					<i data-lucide="calendar" style="width:34px;height:34px;opacity:0.45;"></i>
					<div style="font-weight:700;">No scheduled releases in this window</div>
					<div style="font-size:12.5px;">Tap "Add Event" to schedule single or weekly/monthly releases.</div>
				</div>
			` : sortedDates.map((d) => {
				const dayItems = byDate.get(d);
				const isToday = d === todayIso;
				const isPast = d < todayIso;
				return `
					<div class="m-section" style="${isToday ? 'border-color:var(--m-accent);' : ''}">
						<div class="m-section-title">
							<span style="${isToday ? 'color:var(--m-accent);' : ''}">${isToday ? `Today · ${d}` : d}</span>
							<span>${isPast ? 'Past' : `${dayItems.length} scheduled`}</span>
						</div>
						<div style="display:flex;flex-direction:column;gap:8px;">
							${dayItems.map((ev) => `
								<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:11px;background:var(--m-surface-2);">
									<div style="min-width:0;flex:1;">
										<div style="font-size:13.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
											${escapeHtml(ev.item?.title ? `${ev.item.title} — ${ev.content}` : ev.content)}
										</div>
										<div style="font-size:11.5px;color:var(--m-text-muted);">
											${escapeHtml([ev.time || 'All day', ev.isTracked ? 'Tracked' : 'Seen'].join(' · '))}
										</div>
									</div>
									<button type="button" class="m-icon-btn" style="width:32px;height:32px;color:var(--m-danger);" data-del-rel="${escapeAttr(ev.id)}" aria-label="Delete release">
										<i data-lucide="trash-2" style="width:14px;height:14px;"></i>
									</button>
								</div>
							`).join('')}
						</div>
					</div>
				`;
			}).join('')}
		`;

		container.querySelector('#mAddReleaseBtn')?.addEventListener('click', openAddReleaseSheet);
		container.querySelector('#mCatchUpBtn')?.addEventListener('click', async () => {
			const res = await fetch('/api/releases/catch-up', { method: 'POST' });
			if (res.ok) {
				mobileToast('Caught up on overdue releases!', 'success');
				await refreshOverdueBadge();
				await renderCalendarTab();
			}
		});
		container.querySelectorAll('[data-del-rel]').forEach((btn) => {
			btn.addEventListener('click', async () => {
				const res = await fetch(`/api/releases/${encodeURIComponent(btn.dataset.delRel)}`, { method: 'DELETE' });
				if (res.ok) {
					mobileToast('Release removed', 'success');
					await refreshOverdueBadge();
					await renderCalendarTab();
				}
			});
		});
		refreshIcons(container);
	} catch (err) {
		container.innerHTML = `<div class="m-empty">Failed to load calendar: ${escapeHtml(err.message)}</div>`;
	}
}

function openAddReleaseSheet() {
	openSheet({
		id: 'add-release-sheet',
		title: 'Schedule Release',
		render: (body, close) => {
			const todayIso = new Date().toISOString().slice(0, 10);
			const items = [...(state.items || [])].sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
			body.innerHTML = `
				<form id="mRelForm">
					<div class="m-field">
						<label for="mRelItem">Linked Library Entry (optional)</label>
						<select id="mRelItem" class="m-select">
							<option value="">Standalone Event</option>
							${items.map((it) => `<option value="${escapeAttr(it.id)}">${escapeHtml(it.title)} (${escapeHtml(it.type)})</option>`).join('')}
						</select>
					</div>
					<div class="m-field">
						<label for="mRelContent">Label / Note</label>
						<input id="mRelContent" class="m-input" placeholder="e.g. New Episode, Volume 14" required>
					</div>
					<div class="m-row-2">
						<div class="m-field">
							<label for="mRelDate">Start Date *</label>
							<input id="mRelDate" type="date" class="m-input" value="${todayIso}" required>
						</div>
						<div class="m-field">
							<label for="mRelTime">Time (optional)</label>
							<input id="mRelTime" type="time" class="m-input">
						</div>
					</div>
					<div class="m-row-2">
						<div class="m-field">
							<label for="mRelFreq">Repeat</label>
							<select id="mRelFreq" class="m-select">
								<option value="none">Single Event</option>
								<option value="weekly">Weekly</option>
								<option value="daily">Daily</option>
								<option value="monthly">Monthly</option>
							</select>
						</div>
						<div class="m-field">
							<label for="mRelCount">Occurrences</label>
							<input id="mRelCount" type="number" min="1" max="52" value="1" class="m-input">
						</div>
					</div>
					<button type="submit" class="m-btn m-btn-primary m-btn-block">Save Schedule</button>
				</form>
			`;
			body.querySelector('#mRelForm')?.addEventListener('submit', async (e) => {
				e.preventDefault();
				const freq = body.querySelector('#mRelFreq').value;
				const count = Math.max(1, parseInt(body.querySelector('#mRelCount').value, 10) || 1);
				const payload = {
					itemId: body.querySelector('#mRelItem').value || null,
					content: body.querySelector('#mRelContent').value.trim(),
					date: body.querySelector('#mRelDate').value,
					time: body.querySelector('#mRelTime').value || null,
					isTracked: true
				};
				if (freq !== 'none' && count > 1) {
					payload.recurrence = { frequency: freq, count, useCounter: true, startCount: 1 };
				}
				const resp = await fetch('/api/releases', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(payload)
				});
				if (resp.ok) {
					close();
					mobileToast('Scheduled!', 'success');
					await refreshOverdueBadge();
					await renderCalendarTab();
				} else {
					mobileToast('Could not save release', 'error');
				}
			});
		}
	});
}

export function renderStatsTab() {
	const container = document.getElementById('mTabStats');
	if (!container) return;
	destroyCharts();

	const visible = (state.items || []).filter((i) => (state.isHidden || !i.isHidden) && isItemInTimeframe(i, activeTimeframe));
	const completedCount = visible.filter((i) => i.status === 'Completed').length;
	const activeCount = visible.filter((i) => i.status === 'Reading/Watching').length;
	const rated = visible.filter((i) => i.rating > 0);
	const avgRating = rated.length
		? (rated.reduce((acc, i) => acc + Number(i.rating || 0), 0) / rated.length).toFixed(2)
		: '—';

	let totalMinutes = 0;
	for (const it of visible) {
		if (it.status === 'Completed' || it.status === 'Reading/Watching') {
			if (it.type === 'Movie') {
				totalMinutes += Number(it.avgDurationMinutes || 120);
			} else if (it.type === 'Anime' || it.type === 'Series') {
				const eps = Number(it.episodeCount || 12);
				const dur = Number(it.avgDurationMinutes || (it.type === 'Anime' ? 24 : 45));
				totalMinutes += it.status === 'Completed' ? eps * dur : Math.round(eps * 0.5 * dur);
			} else if (it.type === 'Book') {
				totalMinutes += Math.round(Number(it.pageCount || 320) * 1.5);
			} else if (it.type === 'Manga') {
				totalMinutes += Math.round(Number(it.chapterCount || 50) * 7);
			}
		}
	}
	const estHours = Math.round(totalMinutes / 60);

	container.innerHTML = `
		<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
			<div style="font-size:18px;font-weight:800;">Library Insights</div>
			<div class="m-chip-row">
				${[['all', 'All'], ['ytd', 'YTD'], ['1y', '1Y'], ['2y', '2Y']].map(([tf, lbl]) => `
					<button type="button" class="m-chip ${activeTimeframe === tf ? 'is-active' : ''}" style="height:28px;padding:0 10px;" data-tf="${tf}">${lbl}</button>
				`).join('')}
			</div>
		</div>

		<div class="m-kpi-grid">
			<div class="m-kpi">
				<div class="m-kpi-label">Total Tracked</div>
				<div class="m-kpi-val">${visible.length}</div>
			</div>
			<div class="m-kpi">
				<div class="m-kpi-label">Completed</div>
				<div class="m-kpi-val" style="color:var(--m-success);">${completedCount}</div>
			</div>
			<div class="m-kpi">
				<div class="m-kpi-label">Est. Time Spent</div>
				<div class="m-kpi-val" style="color:var(--m-accent);">${estHours}h</div>
			</div>
			<div class="m-kpi">
				<div class="m-kpi-label">Avg Rating (1–4)</div>
				<div class="m-kpi-val" style="color:var(--m-warn);">${avgRating} (${activeCount} active)</div>
			</div>
		</div>

		<div class="m-section">
			<div class="m-section-title">By Media Type</div>
			<div style="height:210px;position:relative;"><canvas id="mChartTypes"></canvas></div>
		</div>

		<div class="m-section">
			<div class="m-section-title">By Status</div>
			<div style="height:210px;position:relative;"><canvas id="mChartStatus"></canvas></div>
		</div>

		<div class="m-section">
			<div class="m-section-title">Rating Breakdown</div>
			<div style="height:180px;position:relative;"><canvas id="mChartRatings"></canvas></div>
		</div>
	`;

	container.querySelectorAll('[data-tf]').forEach((b) => {
		b.addEventListener('click', () => {
			activeTimeframe = b.dataset.tf;
			renderStatsTab();
		});
	});

	if (!window.Chart) return;
	const textColor = document.documentElement.classList.contains('dark') ? '#a1a1aa' : '#475569';

	const typeCounts = MEDIA_TYPES.map((t) => visible.filter((i) => i.type === t).length);
	const ctxType = container.querySelector('#mChartTypes');
	if (ctxType) {
		activeCharts.push(new window.Chart(ctxType, {
			type: 'doughnut',
			data: {
				labels: MEDIA_TYPES,
				datasets: [{
					data: typeCounts,
					backgroundColor: ['#8b5cf6', '#ec4899', '#3b82f6', '#ef4444', '#f59e0b'],
					borderWidth: 0
				}]
			},
			options: {
				responsive: true,
				maintainAspectRatio: false,
				plugins: { legend: { position: 'right', labels: { color: textColor, boxWidth: 12 } } }
			}
		}));
	}

	const statusCounts = STATUS_TYPES.map((s) => visible.filter((i) => i.status === s).length);
	const ctxStatus = container.querySelector('#mChartStatus');
	if (ctxStatus) {
		activeCharts.push(new window.Chart(ctxStatus, {
			type: 'bar',
			data: {
				labels: STATUS_TYPES.map((s) => (s === 'Reading/Watching' ? 'Active' : s)),
				datasets: [{
					data: statusCounts,
					backgroundColor: ['#64748b', '#0ea5e9', '#ef4444', '#f97316', '#a855f7', '#10b981'],
					borderRadius: 6
				}]
			},
			options: {
				responsive: true,
				maintainAspectRatio: false,
				plugins: { legend: { display: false } },
				scales: {
					x: { ticks: { color: textColor, font: { size: 10 } }, grid: { display: false } },
					y: { ticks: { color: textColor, precision: 0 } }
				}
			}
		}));
	}

	const ratingKeys = [1, 2, 3, 4];
	const ratingCounts = ratingKeys.map((r) => visible.filter((i) => i.rating === r).length);
	const ctxRating = container.querySelector('#mChartRatings');
	if (ctxRating) {
		activeCharts.push(new window.Chart(ctxRating, {
			type: 'bar',
			data: {
				labels: ratingKeys.map((r) => RATING_LABELS[r]),
				datasets: [{
					data: ratingCounts,
					backgroundColor: ['#ef4444', '#f59e0b', '#3b82f6', '#10b981'],
					borderRadius: 6
				}]
			},
			options: {
				responsive: true,
				maintainAspectRatio: false,
				plugins: { legend: { display: false } },
				scales: {
					x: { ticks: { color: textColor }, grid: { display: false } },
					y: { ticks: { color: textColor, precision: 0 } }
				}
			}
		}));
	}
}
