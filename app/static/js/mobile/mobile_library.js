/**
 * @fileoverview Touch-first Library Grid, List, Grouping, Quick Progress (+1),
 * and Full-Screen Item Detail sheet for UpNext Mobile.
 * @module mobile/mobile_library
 */

import { state, saveUIState } from '../state.js';
import {
	MEDIA_TYPES,
	STATUS_TYPES,
	RATING_LABELS,
	ICON_MAP
} from '../constants.js';
import { filterAndSortItems, groupItems } from '../filter_engine.js';
import { escapeHtml, escapeAttr, sanitizeUrl } from '../dom_utils.js';
import { saveItem } from '../api_service.js';
import {
	openSheet,
	confirmAction,
	mobileToast,
	refreshIcons,
	resolveMobileCover
} from './mobile_nav_stack.js';

const SHORT_STATUS = {
	'Planning': 'Plan',
	'Reading/Watching': 'Active',
	'Completed': 'Done',
	'On Hold': 'Hold',
	'Anticipating': 'Soon',
	'Dropped': 'Drop'
};

export function getMobileDensity() {
	try {
		const raw = JSON.parse(localStorage.getItem('upnext_ui_state') || '{}');
		return raw.mobileDensity || 'grid2';
	} catch {
		return 'grid2';
	}
}

export function setMobileDensity(mode) {
	saveUIState('mobileDensity', mode);
	renderLibraryTab();
}

export async function stepItemProgress(itemId, delta = 1) {
	try {
		const resp = await fetch(`/api/items/${encodeURIComponent(itemId)}/progress`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ delta })
		});
		const data = await resp.json();
		if (!resp.ok || data.status !== 'success') {
			throw new Error(data.message || 'Progress update failed');
		}
		const idx = state.items.findIndex((i) => i.id === itemId);
		if (idx !== -1 && data.item) {
			state.items[idx] = data.item;
		}
		renderFilterStrips();
		renderLibraryTab();
		mobileToast(
			data.item.status === 'Completed'
				? `Completed "${data.item.title}"!`
				: `${data.item.title}: ${data.item.progress}`,
			'success'
		);
		return data.item;
	} catch (err) {
		mobileToast(err.message || 'Could not update progress', 'error');
		return null;
	}
}

export function renderFilterStrips() {
	const typeStrip = document.getElementById('mTypeStrip');
	const statusStrip = document.getElementById('mStatusStrip');
	if (!typeStrip || !statusStrip) return;

	const visibleItems = (state.items || []).filter((i) => state.isHidden || !i.isHidden);
	const activeTypes = state.filterTypes || ['All'];
	const activeStatuses = state.filterStatuses || ['All'];

	const typeCounts = { All: visibleItems.length };
	for (const t of MEDIA_TYPES) typeCounts[t] = 0;
	for (const it of visibleItems) {
		if (typeCounts[it.type] !== undefined) typeCounts[it.type]++;
	}

	typeStrip.innerHTML = ['All', ...MEDIA_TYPES].map((t) => {
		const active = activeTypes.includes(t);
		return `
			<button type="button" class="m-chip ${active ? 'is-active' : ''}" data-filter-type="${escapeAttr(t)}">
				<span>${escapeHtml(t)}</span>
				<span class="m-chip-count">${typeCounts[t] ?? 0}</span>
			</button>
		`;
	}).join('');

	const typeFiltered = activeTypes.includes('All')
		? visibleItems
		: visibleItems.filter((i) => activeTypes.includes(i.type));
	const statusCounts = { All: typeFiltered.length };
	for (const s of STATUS_TYPES) statusCounts[s] = 0;
	for (const it of typeFiltered) {
		if (statusCounts[it.status] !== undefined) statusCounts[it.status]++;
	}

	statusStrip.innerHTML = ['All', ...STATUS_TYPES].map((s) => {
		const active = activeStatuses.includes(s);
		const label = s === 'Reading/Watching' ? 'Reading / Watching' : s;
		return `
			<button type="button" class="m-chip ${active ? 'is-active' : ''}" data-filter-status="${escapeAttr(s)}">
				<span>${escapeHtml(label)}</span>
				<span class="m-chip-count">${statusCounts[s] ?? 0}</span>
			</button>
		`;
	}).join('');

	typeStrip.querySelectorAll('[data-filter-type]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const val = btn.dataset.filterType;
			state.filterTypes = val === 'All' ? ['All'] : (state.filterTypes.includes(val) ? ['All'] : [val]);
			renderFilterStrips();
			renderLibraryTab();
		});
	});

	statusStrip.querySelectorAll('[data-filter-status]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const val = btn.dataset.filterStatus;
			state.filterStatuses = val === 'All' ? ['All'] : (state.filterStatuses.includes(val) ? ['All'] : [val]);
			renderFilterStrips();
			renderLibraryTab();
		});
	});
}

export function renderLibraryTab(onEditItem) {
	const container = document.getElementById('mTabLibrary');
	if (!container) return;

	const editHandler = onEditItem || window.__upnextOpenMobileEditor;
	const searchQuery = document.getElementById('mSearchInput')?.value || '';
	const filtered = filterAndSortItems(state.items || [], state, searchQuery, true);
	const density = getMobileDensity();
	const groupBy = state.groupBy || 'none';

	const toolbarHtml = `
		<div class="m-toolbar-meta">
			<span>${filtered.length} ${filtered.length === 1 ? 'entry' : 'entries'}</span>
			<div style="display:flex;align-items:center;gap:6px;">
				<button type="button" id="mSortSheetBtn" class="m-chip" style="height:29px;padding:0 10px;">
					<i data-lucide="arrow-up-down" style="width:13px;height:13px;"></i>
					<span>${escapeHtml(groupBy !== 'none' ? `Group: ${groupBy}` : 'Sort & View')}</span>
				</button>
			</div>
		</div>
	`;

	if (filtered.length === 0) {
		container.innerHTML = toolbarHtml + `
			<div class="m-empty">
				<i data-lucide="inbox" style="width:36px;height:36px;opacity:0.45;"></i>
				<div style="font-weight:700;font-size:15px;">No matching entries</div>
				<div style="font-size:12.5px;">Tap the + button below to add from AniList, TVMaze, OpenLibrary, or manually.</div>
			</div>
		`;
		wireToolbar(container, editHandler);
		refreshIcons(container);
		return;
	}

	if (groupBy && groupBy !== 'none') {
		const prevGroupTypes = state.filterGroupTypes;
		state.filterGroupTypes = groupBy === 'all' ? ['All'] : [groupBy];
		const groups = groupItems(filtered, state, searchQuery);
		state.filterGroupTypes = prevGroupTypes;
		const groupsHtml = groups.map((g, gIdx) => `
			<div class="m-group-card">
				<button type="button" class="m-group-header" data-group-toggle="${gIdx}">
					<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(g.name)}</span>
					<span class="m-chip" style="height:24px;padding:0 9px;">${g.items.length}</span>
				</button>
				<div class="m-group-body m-hidden" data-group-body="${gIdx}">
					${renderItemsCollection(g.items, density)}
				</div>
			</div>
		`).join('');
		container.innerHTML = toolbarHtml + (groupsHtml || '<div class="m-empty">No groups match the current filters.</div>');
	} else {
		container.innerHTML = toolbarHtml + renderItemsCollection(filtered, density);
	}

	wireToolbar(container, editHandler);
	wireItemCards(container, editHandler);
	refreshIcons(container);
}

function renderItemsCollection(items, density) {
	if (density === 'list') {
		return `<div class="m-list">${items.map(renderListRow).join('')}</div>`;
	}
	const gridClass = density === 'grid3' ? 'm-grid-3' : 'm-grid-2';
	return `<div class="${gridClass}">${items.map((it) => renderPosterCard(it, density)).join('')}</div>`;
}

function renderPosterCard(item, density) {
	const coverSrc = resolveMobileCover(item.coverUrl);
	const ratingText = item.rating ? (density === 'grid3' ? `★${item.rating}` : RATING_LABELS[item.rating] || `★${item.rating}`) : '';
	const showQuickPlus = item.status === 'Reading/Watching';
	const iconName = ICON_MAP[item.type] || 'film';
	return `
		<article class="m-card media-card media-${escapeAttr(item.type)}" data-item-id="${escapeAttr(item.id)}">
			<div class="m-card-poster">
				${coverSrc
					? `<img src="${escapeAttr(coverSrc)}" alt="${escapeAttr(item.title)}" loading="lazy">`
					: `<div class="m-card-placeholder"><i data-lucide="${escapeAttr(iconName)}" style="width:24px;height:24px;"></i><span>${escapeHtml(item.type)}</span></div>`
				}
				<span class="m-badge-top-left">${escapeHtml(SHORT_STATUS[item.status] || item.status || '')}</span>
				${ratingText ? `<span class="m-badge-top-right">${escapeHtml(ratingText)}</span>` : ''}
				${showQuickPlus ? `<button type="button" class="m-quick-plus" data-plus-id="${escapeAttr(item.id)}" aria-label="Increment progress">+1</button>` : ''}
			</div>
			<div class="m-card-body">
				<div class="m-card-title">${escapeHtml(item.title)}</div>
				<div class="m-card-sub">
					<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.progress || item.type || '')}</span>
					${item.isHidden ? '<i data-lucide="eye-off" style="width:12px;height:12px;flex-shrink:0;"></i>' : ''}
				</div>
			</div>
		</article>
	`;
}

function renderListRow(item) {
	const coverSrc = resolveMobileCover(item.coverUrl);
	const showQuickPlus = item.status === 'Reading/Watching';
	return `
		<article class="m-list-row" data-item-id="${escapeAttr(item.id)}">
			<div class="m-list-thumb">
				${coverSrc ? `<img src="${escapeAttr(coverSrc)}" alt="" loading="lazy">` : ''}
			</div>
			<div class="m-list-info">
				<div class="m-list-title">${escapeHtml(item.title)}</div>
				<div class="m-list-meta">
					<span>${escapeHtml(item.type)}</span>
					<span>•</span>
					<span>${escapeHtml(SHORT_STATUS[item.status] || item.status)}</span>
					${item.progress ? `<span>• ${escapeHtml(item.progress)}</span>` : ''}
					${item.rating ? `<span style="color:var(--m-warn);font-weight:700;">★ ${escapeHtml(RATING_LABELS[item.rating] || item.rating)}</span>` : ''}
				</div>
			</div>
			${showQuickPlus
				? `<button type="button" class="m-btn m-btn-primary" style="min-height:34px;padding:0 11px;font-size:12px;" data-plus-id="${escapeAttr(item.id)}">+1</button>`
				: `<i data-lucide="chevron-right" style="width:16px;height:16px;color:var(--m-text-faint);flex-shrink:0;"></i>`
			}
		</article>
	`;
}

function wireToolbar(container, editHandler) {
	container.querySelector('#mSortSheetBtn')?.addEventListener('click', () => openSortAndViewSheet(editHandler));
	container.querySelectorAll('[data-group-toggle]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const idx = btn.dataset.groupToggle;
			const body = container.querySelector(`[data-group-body="${idx}"]`);
			if (body) body.classList.toggle('m-hidden');
		});
	});
}

function wireItemCards(container, editHandler) {
	container.querySelectorAll('[data-plus-id]').forEach((btn) => {
		btn.addEventListener('click', (e) => {
			e.stopPropagation();
			stepItemProgress(btn.dataset.plusId, 1);
		});
	});
	container.querySelectorAll('[data-item-id]').forEach((card) => {
		card.addEventListener('click', () => {
			openItemDetailSheet(card.dataset.itemId, editHandler);
		});
	});
}

function openSortAndViewSheet(editHandler) {
	openSheet({
		id: 'sort-view-sheet',
		title: 'View, Sort & Grouping',
		render: (body, close) => {
			const density = getMobileDensity();
			const sortBy = state.sortBy || 'updatedAt';
			const sortOrder = state.sortOrder || 'desc';
			const groupBy = state.groupBy || 'none';
			const activeRating = (state.filterRatings && state.filterRatings[0]) || 0;

			body.innerHTML = `
				<div class="m-section">
					<div class="m-section-title">Layout Density</div>
					<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
						${[['grid2', '2 Columns'], ['grid3', '3 Columns'], ['list', 'Compact List']].map(([val, lbl]) => `
							<button type="button" class="m-btn ${density === val ? 'm-btn-primary' : ''}" data-density="${val}">${lbl}</button>
						`).join('')}
					</div>
				</div>

				<div class="m-section">
					<div class="m-section-title">Sort Order</div>
					<div class="m-row-2" style="margin-bottom:8px;">
						<select id="mSortFieldSelect" class="m-select">
							<option value="updatedAt" ${sortBy === 'updatedAt' ? 'selected' : ''}>Recently Updated</option>
							<option value="title" ${sortBy === 'title' ? 'selected' : ''}>Title (A–Z)</option>
							<option value="rating" ${sortBy === 'rating' ? 'selected' : ''}>Rating</option>
							<option value="releaseDate" ${sortBy === 'releaseDate' ? 'selected' : ''}>Release Date</option>
							<option value="series" ${sortBy === 'series' ? 'selected' : ''}>Series Order</option>
						</select>
						<select id="mSortDirSelect" class="m-select">
							<option value="desc" ${sortOrder === 'desc' ? 'selected' : ''}>Descending</option>
							<option value="asc" ${sortOrder === 'asc' ? 'selected' : ''}>Ascending</option>
						</select>
					</div>
				</div>

				<div class="m-section">
					<div class="m-section-title">Group By</div>
					<div class="m-chip-row">
						${[['none', 'None'], ['all', 'All Groups'], ['Series', 'Series'], ['Universe', 'Universe'], ['Author/Studio', 'Author'], ['Tag', 'Tag']].map(([val, lbl]) => `
							<button type="button" class="m-chip ${(groupBy || 'none') === val ? 'is-active' : ''}" data-group="${val}">${lbl}</button>
						`).join('')}
					</div>
				</div>

				<div class="m-section">
					<div class="m-section-title">Rating Filter</div>
					<div class="m-chip-row">
						<button type="button" class="m-chip ${!activeRating ? 'is-active' : ''}" data-rating="0">Any</button>
						${[4, 3, 2, 1].map((r) => `
							<button type="button" class="m-chip ${activeRating === r ? 'is-active' : ''}" data-rating="${r}">★ ${escapeHtml(RATING_LABELS[r])}</button>
						`).join('')}
					</div>
				</div>
			`;

			body.querySelectorAll('[data-density]').forEach((b) => {
				b.addEventListener('click', () => {
					setMobileDensity(b.dataset.density);
					close();
				});
			});
			body.querySelector('#mSortFieldSelect')?.addEventListener('change', (e) => {
				state.sortBy = e.target.value;
				saveUIState('sortBy', state.sortBy);
				renderLibraryTab(editHandler);
			});
			body.querySelector('#mSortDirSelect')?.addEventListener('change', (e) => {
				state.sortOrder = e.target.value;
				saveUIState('sortOrder', state.sortOrder);
				renderLibraryTab(editHandler);
			});
			body.querySelectorAll('[data-group]').forEach((b) => {
				b.addEventListener('click', () => {
					state.groupBy = b.dataset.group === 'none' ? null : b.dataset.group;
					renderLibraryTab(editHandler);
					close();
				});
			});
			body.querySelectorAll('[data-rating]').forEach((b) => {
				b.addEventListener('click', () => {
					const r = Number(b.dataset.rating);
					state.filterRatings = r ? [r] : [];
					renderLibraryTab(editHandler);
					close();
				});
			});
		}
	});
}

export function openItemDetailSheet(itemId, onEditItem) {
	const item = (state.items || []).find((i) => i.id === itemId);
	if (!item) return;

	openSheet({
		id: 'item-detail-sheet',
		title: item.title,
		fullscreen: true,
		headerRightHtml: `
			<button type="button" class="m-icon-btn" id="mDetailEditBtn" aria-label="Edit">
				<i data-lucide="pencil" style="width:16px;height:16px;"></i>
			</button>
			<button type="button" class="m-icon-btn" id="mDetailDeleteBtn" aria-label="Delete" style="color:var(--m-danger);">
				<i data-lucide="trash-2" style="width:16px;height:16px;"></i>
			</button>
		`,
		render: (body, close, backdrop) => {
			const renderContent = (cur) => {
				const coverSrc = resolveMobileCover(cur.coverUrl);
				const descHtml = cur.description
					? (window.marked ? window.marked.parse(String(cur.description)) : `<p>${escapeHtml(cur.description)}</p>`)
					: '<p style="color:var(--m-text-faint);">No synopsis added.</p>';

				const techBits = [
					cur.episodeCount ? `${cur.episodeCount} eps` : null,
					cur.chapterCount ? `${cur.chapterCount} ch` : null,
					cur.volumeCount ? `${cur.volumeCount} vols` : null,
					cur.pageCount ? `${cur.pageCount} pages` : null,
					cur.avgDurationMinutes ? `${cur.avgDurationMinutes} min` : null,
					cur.releaseDate ? `Released ${cur.releaseDate}` : null
				].filter(Boolean);

				body.innerHTML = `
					<div style="display:flex;gap:14px;margin-bottom:14px;align-items:flex-start;">
						<div style="width:112px;aspect-ratio:2/3;border-radius:14px;overflow:hidden;background:var(--m-surface-2);border:1px solid var(--m-border);flex-shrink:0;">
							${coverSrc ? `<img src="${escapeAttr(coverSrc)}" alt="" style="width:100%;height:100%;object-fit:cover;">` : ''}
						</div>
						<div style="flex:1;min-width:0;">
							<div class="selectable" style="font-size:18px;font-weight:800;line-height:1.25;margin-bottom:6px;">${escapeHtml(cur.title)}</div>
							<div style="font-size:12.5px;color:var(--m-text-muted);margin-bottom:6px;">
								${escapeHtml([cur.type, ...(cur.authors || [])].filter(Boolean).join(' • '))}
							</div>
							${cur.series || cur.universe ? `
								<div style="font-size:12px;color:var(--m-accent);font-weight:700;margin-bottom:6px;">
									${escapeHtml([cur.universe, cur.series ? `${cur.series}${cur.seriesNumber ? ' #' + cur.seriesNumber : ''}` : ''].filter(Boolean).join(' · '))}
								</div>
							` : ''}
							${techBits.length ? `<div style="font-size:11.5px;color:var(--m-text-faint);">${escapeHtml(techBits.join(' · '))}</div>` : ''}
						</div>
					</div>

					<div class="m-section">
						<div class="m-section-title">Progress &amp; Status</div>
						<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
							<button type="button" id="mStepMinus" class="m-btn" style="min-width:48px;">-1</button>
							<div style="text-align:center;flex:1;">
								<div style="font-size:15px;font-weight:800;">${escapeHtml(cur.progress || 'No progress set')}</div>
								<div style="font-size:11px;color:var(--m-text-muted);">${escapeHtml(cur.status)}</div>
							</div>
							<button type="button" id="mStepPlus" class="m-btn m-btn-primary" style="min-width:56px;">+1</button>
						</div>
						<div class="m-chip-row" style="margin-bottom:8px;">
							${STATUS_TYPES.map((st) => `
								<button type="button" class="m-chip ${cur.status === st ? 'is-active' : ''}" data-quick-status="${escapeAttr(st)}">${escapeHtml(st)}</button>
							`).join('')}
						</div>
						<div class="m-chip-row">
							<button type="button" class="m-chip ${!cur.rating ? 'is-active' : ''}" data-quick-rating="0">Unrated</button>
							${[1, 2, 3, 4].map((r) => `
								<button type="button" class="m-chip ${cur.rating === r ? 'is-active' : ''}" data-quick-rating="${r}">★ ${escapeHtml(RATING_LABELS[r])}</button>
							`).join('')}
						</div>
					</div>

					${(cur.tags && cur.tags.length) ? `
						<div class="m-section">
							<div class="m-section-title">Tags</div>
							<div style="display:flex;flex-wrap:wrap;gap:6px;">
								${cur.tags.map((t) => `<span class="m-chip" style="height:28px;">${escapeHtml(t)}</span>`).join('')}
							</div>
						</div>
					` : ''}

					<div class="m-section">
						<div class="m-section-title">Synopsis</div>
						<div class="selectable" style="font-size:13.5px;line-height:1.6;color:var(--m-text);">${descHtml}</div>
					</div>

					${(cur.children && cur.children.length) ? `
						<div class="m-section">
							<div class="m-section-title">Seasons / Volumes (${cur.children.length})</div>
							<div style="display:flex;flex-direction:column;gap:6px;">
								${cur.children.map((ch) => `
									<div style="display:flex;justify-content:space-between;font-size:13px;padding:7px 10px;border-radius:10px;background:var(--m-surface-2);">
										<span style="font-weight:600;">${escapeHtml(ch.title || ch.name || 'Part')}</span>
										<span style="color:var(--m-text-muted);">${escapeHtml([ch.count ? `${ch.count} ${ch.unit || ''}` : '', ch.status || ''].filter(Boolean).join(' · '))}</span>
									</div>
								`).join('')}
							</div>
						</div>
					` : ''}

					${(cur.review || cur.notes) ? `
						<div class="m-section">
							<div class="m-section-title">Review &amp; Notes</div>
							${cur.review ? `<p class="selectable" style="font-size:13.5px;line-height:1.55;margin:0 0 8px;">${escapeHtml(cur.review)}</p>` : ''}
							${cur.notes ? `<p class="selectable" style="font-size:12.5px;color:var(--m-text-muted);margin:0;">${escapeHtml(cur.notes)}</p>` : ''}
						</div>
					` : ''}

					${(cur.externalLinks && cur.externalLinks.length) ? `
						<div class="m-section">
							<div class="m-section-title">External Links</div>
							<div style="display:flex;flex-wrap:wrap;gap:8px;">
								${cur.externalLinks.map((lnk) => `
									<a href="${escapeAttr(sanitizeUrl(lnk.url))}" target="_blank" rel="noopener noreferrer" class="m-btn" style="text-decoration:none;min-height:36px;">
										<i data-lucide="external-link" style="width:14px;height:14px;"></i>
										<span>${escapeHtml(lnk.name || 'Open')}</span>
									</a>
								`).join('')}
							</div>
						</div>
					` : ''}
				`;

				body.querySelector('#mStepPlus')?.addEventListener('click', async () => {
					const next = await stepItemProgress(cur.id, 1);
					if (next) renderContent(next);
				});
				body.querySelector('#mStepMinus')?.addEventListener('click', async () => {
					const next = await stepItemProgress(cur.id, -1);
					if (next) renderContent(next);
				});
				body.querySelectorAll('[data-quick-status]').forEach((b) => {
					b.addEventListener('click', async () => {
						const updated = await quickPatchItem(cur, { status: b.dataset.quickStatus });
						if (updated) renderContent(updated);
					});
				});
				body.querySelectorAll('[data-quick-rating]').forEach((b) => {
					b.addEventListener('click', async () => {
						const updated = await quickPatchItem(cur, { rating: Number(b.dataset.quickRating) });
						if (updated) renderContent(updated);
					});
				});
				refreshIcons(body);
			};

			renderContent(item);

			backdrop.querySelector('#mDetailEditBtn')?.addEventListener('click', () => {
				const latest = (state.items || []).find((i) => i.id === item.id) || item;
				close();
				(onEditItem || window.__upnextOpenMobileEditor)?.(latest);
			});

			backdrop.querySelector('#mDetailDeleteBtn')?.addEventListener('click', () => {
				confirmAction({
					title: 'Delete Entry?',
					message: `Delete "${item.title}" permanently from this library?`,
					confirmLabel: 'Delete',
					danger: true,
					onConfirm: async () => {
						const res = await fetch(`/api/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
						if (res.ok) {
							state.items = (state.items || []).filter((i) => i.id !== item.id);
							close();
							renderFilterStrips();
							renderLibraryTab(onEditItem);
							mobileToast('Entry deleted', 'success');
						} else {
							mobileToast('Failed to delete entry', 'error');
						}
					}
				});
			});
		}
	});
}

async function quickPatchItem(item, patch) {
	try {
		const fd = new FormData();
		const merged = { ...item, ...patch };
		if (merged.status === 'Completed' && !merged.completedAt) {
			merged.completedAt = new Date().toISOString().slice(0, 10);
		}
		fd.append('data', JSON.stringify(merged));
		const res = await saveItem(fd);
		if (res && res.item) {
			const idx = state.items.findIndex((i) => i.id === item.id);
			if (idx !== -1) state.items[idx] = res.item;
			renderFilterStrips();
			renderLibraryTab();
			return res.item;
		}
	} catch (err) {
		mobileToast(err.message || 'Save failed', 'error');
	}
	return null;
}
