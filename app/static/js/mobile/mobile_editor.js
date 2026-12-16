/**
 * @fileoverview Single-screen touch Add/Edit sheet with integrated Online Discovery
 * across AniList, TVMaze, OpenLibrary, MangaDex, TMDB, Google Books, and Comic Vine.
 * @module mobile/mobile_editor
 */

import { state } from '../state.js';
import { MEDIA_TYPES, STATUS_TYPES, RATING_LABELS } from '../constants.js';
import { saveItem } from '../api_service.js';
import { escapeHtml, escapeAttr } from '../dom_utils.js';
import {
	openSheet,
	mobileToast,
	refreshIcons,
	resolveMobileCover
} from './mobile_nav_stack.js';
import { renderFilterStrips, renderLibraryTab } from './mobile_library.js';

const PROVIDERS_BY_TYPE = {
	Anime: [['anilist', 'AniList']],
	Manga: [['anilist', 'AniList'], ['mangadex', 'MangaDex'], ['comicvine', 'Comic Vine']],
	Book: [['openlibrary', 'OpenLibrary'], ['googlebooks', 'Google Books']],
	Series: [['tvmaze', 'TVMaze'], ['tmdb', 'TMDB']],
	Movie: [['tmdb', 'TMDB']]
};

export function openMobileEditor(existingItem = null) {
	const isEdit = Boolean(existingItem && existingItem.id);
	let selectedCoverFile = null;
	let remoteCoverUrl = '';
	let childrenList = Array.isArray(existingItem?.children) ? [...existingItem.children] : [];

	openSheet({
		id: 'mobile-editor-sheet',
		title: isEdit ? `Edit: ${existingItem.title}` : 'Add Media Entry',
		fullscreen: true,
		headerRightHtml: `
			<button type="button" id="mEditorSaveTop" class="m-btn m-btn-primary" style="min-height:34px;padding:0 13px;">
				Save
			</button>
		`,
		render: (body, close, backdrop) => {
			const initType = existingItem?.type || 'Anime';
			const initStatus = existingItem?.status || 'Planning';
			const initRating = existingItem?.rating || 0;
			const allTagNames = Object.keys(state.allTags || {});

			body.innerHTML = `
				${!isEdit ? `
				<div class="m-section" style="border-color:var(--m-accent);">
					<div class="m-section-title">
						<span>Search Online Metadata</span>
						<select id="mDiscSource" class="m-select" style="width:auto;padding:4px 8px;font-size:12px;height:30px;"></select>
					</div>
					<div style="display:flex;gap:8px;">
						<input type="search" id="mDiscQuery" class="m-input" placeholder="Search AniList, TVMaze, OpenLibrary...">
						<button type="button" id="mDiscBtn" class="m-btn m-btn-primary" style="flex-shrink:0;">Find</button>
					</div>
					<div id="mDiscResults" style="margin-top:8px;display:flex;flex-direction:column;gap:6px;"></div>
				</div>
				` : ''}

				<form id="mEditorForm">
					<div class="m-section">
						<div class="m-section-title">Core Details</div>
						<div class="m-field">
							<label for="mFieldTitle">Title *</label>
							<input id="mFieldTitle" class="m-input" required value="${escapeAttr(existingItem?.title || '')}" placeholder="Enter title">
						</div>

						<div class="m-field">
							<label>Media Type</label>
							<div id="mTypePills" class="m-chip-row">
								${MEDIA_TYPES.map((t) => `
									<button type="button" class="m-chip ${initType === t ? 'is-active' : ''}" data-ed-type="${escapeAttr(t)}">${escapeHtml(t)}</button>
								`).join('')}
							</div>
						</div>

						<div class="m-field">
							<label>Status</label>
							<div id="mStatusPills" class="m-chip-row">
								${STATUS_TYPES.map((s) => `
									<button type="button" class="m-chip ${initStatus === s ? 'is-active' : ''}" data-ed-status="${escapeAttr(s)}">${escapeHtml(s)}</button>
								`).join('')}
							</div>
						</div>

						<div class="m-field">
							<label>Rating</label>
							<div id="mRatingPills" class="m-chip-row">
								<button type="button" class="m-chip ${!initRating ? 'is-active' : ''}" data-ed-rating="0">Unrated</button>
								${[1, 2, 3, 4].map((r) => `
									<button type="button" class="m-chip ${initRating === r ? 'is-active' : ''}" data-ed-rating="${r}">★ ${escapeHtml(RATING_LABELS[r])}</button>
								`).join('')}
							</div>
						</div>

						<div class="m-row-2">
							<div class="m-field">
								<label for="mFieldProgress">Progress</label>
								<input id="mFieldProgress" class="m-input" value="${escapeAttr(existingItem?.progress || '')}" placeholder="e.g. Ep 6/12">
							</div>
							<div class="m-field">
								<label for="mFieldReleaseDate">Release Date</label>
								<input id="mFieldReleaseDate" type="date" class="m-input" value="${escapeAttr(existingItem?.releaseDate || '')}">
							</div>
						</div>

						<div class="m-field" style="margin-bottom:0;">
							<label for="mFieldAuthors">Author / Studio (comma-separated)</label>
							<input id="mFieldAuthors" class="m-input" value="${escapeAttr((existingItem?.authors || []).join(', '))}" placeholder="e.g. Madhouse, Kentaro Miura">
						</div>
					</div>

					<div class="m-section">
						<div class="m-section-title">Cover Artwork</div>
						<div style="display:flex;gap:12px;align-items:center;">
							<div id="mCoverPreview" style="width:72px;height:106px;border-radius:10px;overflow:hidden;background:var(--m-surface-2);border:1px solid var(--m-border);flex-shrink:0;">
								${existingItem?.coverUrl ? `<img src="${escapeAttr(resolveMobileCover(existingItem.coverUrl))}" alt="" style="width:100%;height:100%;object-fit:cover;">` : ''}
							</div>
							<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px;">
								<label class="m-btn" style="cursor:pointer;">
									<i data-lucide="upload" style="width:15px;height:15px;"></i>
									<span>Choose Image File</span>
									<input type="file" id="mFieldCoverFile" accept="image/*" class="m-hidden">
								</label>
								<input id="mFieldCoverUrl" class="m-input" placeholder="Or paste https:// cover URL" value="">
							</div>
						</div>
					</div>

					<div class="m-section">
						<div class="m-section-title">Grouping &amp; Technical Counts</div>
						<div class="m-row-2">
							<div class="m-field">
								<label for="mFieldSeries">Series</label>
								<input id="mFieldSeries" class="m-input" value="${escapeAttr(existingItem?.series || '')}" placeholder="Series name">
							</div>
							<div class="m-field">
								<label for="mFieldSeriesNum">Order #</label>
								<input id="mFieldSeriesNum" class="m-input" value="${escapeAttr(existingItem?.seriesNumber || '')}" placeholder="1">
							</div>
						</div>
						<div class="m-field">
							<label for="mFieldUniverse">Universe / Franchise</label>
							<input id="mFieldUniverse" class="m-input" value="${escapeAttr(existingItem?.universe || '')}" placeholder="e.g. Cosmere, MCU">
						</div>
						<div class="m-row-2">
							<div class="m-field">
								<label for="mFieldEpisodes">Episodes</label>
								<input id="mFieldEpisodes" type="number" min="0" class="m-input" value="${escapeAttr(existingItem?.episodeCount ?? '')}">
							</div>
							<div class="m-field">
								<label for="mFieldDuration">Avg Min / Ep</label>
								<input id="mFieldDuration" type="number" min="0" class="m-input" value="${escapeAttr(existingItem?.avgDurationMinutes ?? '')}">
							</div>
						</div>
						<div class="m-row-2">
							<div class="m-field" style="margin-bottom:0;">
								<label for="mFieldChapters">Chapters</label>
								<input id="mFieldChapters" type="number" min="0" class="m-input" value="${escapeAttr(existingItem?.chapterCount ?? '')}">
							</div>
							<div class="m-field" style="margin-bottom:0;">
								<label for="mFieldPages">Pages / Volumes</label>
								<input id="mFieldPages" type="number" min="0" class="m-input" value="${escapeAttr(existingItem?.pageCount ?? existingItem?.volumeCount ?? '')}">
							</div>
						</div>
					</div>

					<div class="m-section">
						<div class="m-section-title">Tags &amp; Synopsis</div>
						<div class="m-field">
							<label for="mFieldTags">Tags (comma-separated)</label>
							<input id="mFieldTags" class="m-input" value="${escapeAttr((existingItem?.tags || []).join(', '))}" placeholder="Sci-Fi, Fantasy, Action">
							${allTagNames.length ? `
								<div class="m-chip-row" style="margin-top:6px;">
									${allTagNames.map((tn) => `<button type="button" class="m-chip" style="height:26px;font-size:11px;" data-tag-pick="${escapeAttr(tn)}">+ ${escapeHtml(tn)}</button>`).join('')}
								</div>
							` : ''}
						</div>
						<div class="m-field">
							<label for="mFieldDesc">Synopsis</label>
							<textarea id="mFieldDesc" rows="4" class="m-textarea">${escapeHtml(existingItem?.description || '')}</textarea>
						</div>
						<div class="m-field">
							<label for="mFieldNotes">Personal Review / Notes</label>
							<textarea id="mFieldNotes" rows="2" class="m-textarea">${escapeHtml(existingItem?.notes || existingItem?.review || '')}</textarea>
						</div>
						<label style="display:flex;align-items:center;gap:10px;font-size:13px;font-weight:700;">
							<input type="checkbox" id="mFieldHidden" ${existingItem?.isHidden ? 'checked' : ''} style="width:18px;height:18px;">
							<span>Mark as Hidden (Privacy Mode vault)</span>
						</label>
					</div>

					<button type="submit" class="m-btn m-btn-primary m-btn-block" style="min-height:48px;font-size:15px;">
						${isEdit ? 'Save Changes' : 'Add to Library'}
					</button>
				</form>
			`;

			let activeType = initType;
			let activeStatus = initStatus;
			let activeRating = initRating;

			const syncProviderDropdown = () => {
				const sel = body.querySelector('#mDiscSource');
				if (!sel) return;
				const opts = PROVIDERS_BY_TYPE[activeType] || [['anilist', 'AniList']];
				sel.innerHTML = opts.map(([val, lbl]) => `<option value="${val}">${lbl}</option>`).join('');
			};
			syncProviderDropdown();

			body.querySelectorAll('[data-ed-type]').forEach((btn) => {
				btn.addEventListener('click', () => {
					activeType = btn.dataset.edType;
					body.querySelectorAll('[data-ed-type]').forEach((b) => b.classList.toggle('is-active', b === btn));
					syncProviderDropdown();
				});
			});
			body.querySelectorAll('[data-ed-status]').forEach((btn) => {
				btn.addEventListener('click', () => {
					activeStatus = btn.dataset.edStatus;
					body.querySelectorAll('[data-ed-status]').forEach((b) => b.classList.toggle('is-active', b === btn));
				});
			});
			body.querySelectorAll('[data-ed-rating]').forEach((btn) => {
				btn.addEventListener('click', () => {
					activeRating = Number(btn.dataset.edRating);
					body.querySelectorAll('[data-ed-rating]').forEach((b) => b.classList.toggle('is-active', b === btn));
				});
			});

			body.querySelectorAll('[data-tag-pick]').forEach((btn) => {
				btn.addEventListener('click', () => {
					const inp = body.querySelector('#mFieldTags');
					const cur = inp.value.split(',').map((s) => s.trim()).filter(Boolean);
					if (!cur.includes(btn.dataset.tagPick)) {
						cur.push(btn.dataset.tagPick);
						inp.value = cur.join(', ');
					}
				});
			});

			const previewBox = body.querySelector('#mCoverPreview');
			body.querySelector('#mFieldCoverFile')?.addEventListener('change', (e) => {
				const file = e.target.files?.[0];
				if (!file) return;
				selectedCoverFile = file;
				const reader = new FileReader();
				reader.onload = () => {
					previewBox.innerHTML = `<img src="${escapeAttr(String(reader.result || ''))}" alt="" style="width:100%;height:100%;object-fit:cover;">`;
				};
				reader.readAsDataURL(file);
			});

			body.querySelector('#mFieldCoverUrl')?.addEventListener('input', (e) => {
				remoteCoverUrl = e.target.value.trim();
				if (remoteCoverUrl.startsWith('http')) {
					previewBox.innerHTML = `<img src="${escapeAttr(remoteCoverUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;">`;
				}
			});

			// Online discovery search
			const runDiscovery = async () => {
				const q = body.querySelector('#mDiscQuery')?.value?.trim();
				const source = body.querySelector('#mDiscSource')?.value || '';
				const resultsEl = body.querySelector('#mDiscResults');
				if (!q || !resultsEl) return;
				resultsEl.innerHTML = '<div style="font-size:12px;color:var(--m-text-muted);">Searching...</div>';
				try {
					const resp = await fetch(`/api/external/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(activeType)}&source=${encodeURIComponent(source)}`);
					const data = await resp.json();
					if (!resp.ok) throw new Error(data.message || data.error || 'Search failed');
					const list = (data.results || []).slice(0, 6);
					if (!list.length) {
						resultsEl.innerHTML = '<div style="font-size:12px;color:var(--m-text-muted);">No results found.</div>';
						return;
					}
					resultsEl.innerHTML = list.map((r, idx) => `
						<button type="button" class="m-list-row" style="text-align:left;width:100%;" data-disc-idx="${idx}">
							<div class="m-list-thumb" style="width:38px;height:54px;">
								${r.coverUrl ? `<img src="${escapeAttr(r.coverUrl)}" alt="">` : ''}
							</div>
							<div class="m-list-info">
								<div class="m-list-title" style="font-size:13px;">${escapeHtml(r.title)}</div>
								<div class="m-list-meta">${escapeHtml([r.year || r.releaseDate || '', (r.authors || []).join(', ')].filter(Boolean).join(' · '))}</div>
							</div>
							<span style="font-size:11px;color:var(--m-accent);font-weight:700;">Fill</span>
						</button>
					`).join('');

					resultsEl.querySelectorAll('[data-disc-idx]').forEach((rowBtn) => {
						rowBtn.addEventListener('click', async () => {
							const picked = list[Number(rowBtn.dataset.discIdx)];
							let full = picked;
							if (picked.externalId && source) {
								try {
									const dResp = await fetch(`/api/external/details?id=${encodeURIComponent(picked.externalId)}&type=${encodeURIComponent(activeType)}&source=${encodeURIComponent(source)}`);
									const dJson = await dResp.json();
									if (dResp.ok && dJson.item) full = { ...picked, ...dJson.item };
								} catch {
									// Fall back to search snippet
								}
							}
							body.querySelector('#mFieldTitle').value = full.title || '';
							body.querySelector('#mFieldAuthors').value = (full.authors || []).join(', ');
							body.querySelector('#mFieldDesc').value = full.description || '';
							if (full.releaseDate) body.querySelector('#mFieldReleaseDate').value = String(full.releaseDate).slice(0, 10);
							if (full.episodeCount) body.querySelector('#mFieldEpisodes').value = full.episodeCount;
							if (full.chapterCount) body.querySelector('#mFieldChapters').value = full.chapterCount;
							if (full.pageCount || full.volumeCount) body.querySelector('#mFieldPages').value = full.pageCount || full.volumeCount;
							if (full.avgDurationMinutes) body.querySelector('#mFieldDuration').value = full.avgDurationMinutes;
							if (Array.isArray(full.tags) && full.tags.length) body.querySelector('#mFieldTags').value = full.tags.slice(0, 6).join(', ');
							if (Array.isArray(full.children) && full.children.length) childrenList = full.children;
							if (full.coverUrl) {
								remoteCoverUrl = full.coverUrl;
								body.querySelector('#mFieldCoverUrl').value = full.coverUrl;
								previewBox.innerHTML = `<img src="${escapeAttr(full.coverUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;">`;
							}
							resultsEl.innerHTML = '';
							mobileToast('Autofilled metadata!', 'success');
						});
					});
				} catch (err) {
					resultsEl.innerHTML = `<div style="font-size:12px;color:var(--m-danger);">${escapeHtml(err.message)}</div>`;
				}
			};

			body.querySelector('#mDiscBtn')?.addEventListener('click', runDiscovery);
			body.querySelector('#mDiscQuery')?.addEventListener('keydown', (e) => {
				if (e.key === 'Enter') {
					e.preventDefault();
					runDiscovery();
				}
			});

			const parseOptionalInt = (selector) => {
				const raw = body.querySelector(selector)?.value?.trim();
				if (!raw) return null;
				const n = parseInt(raw, 10);
				return Number.isFinite(n) && n >= 0 ? n : null;
			};

			const handleSubmit = async (e) => {
				if (e) e.preventDefault();
				const title = body.querySelector('#mFieldTitle')?.value?.trim();
				if (!title) {
					mobileToast('Title is required', 'error');
					return;
				}

				const payload = {
					...(existingItem || {}),
					title,
					type: activeType,
					status: activeStatus,
					rating: activeRating,
					progress: body.querySelector('#mFieldProgress')?.value?.trim() || '',
					releaseDate: body.querySelector('#mFieldReleaseDate')?.value || null,
					authors: body.querySelector('#mFieldAuthors')?.value.split(',').map((s) => s.trim()).filter(Boolean),
					series: body.querySelector('#mFieldSeries')?.value?.trim() || '',
					seriesNumber: body.querySelector('#mFieldSeriesNum')?.value?.trim() || '',
					universe: body.querySelector('#mFieldUniverse')?.value?.trim() || '',
					episodeCount: parseOptionalInt('#mFieldEpisodes'),
					avgDurationMinutes: parseOptionalInt('#mFieldDuration'),
					chapterCount: parseOptionalInt('#mFieldChapters'),
					pageCount: activeType === 'Book' ? parseOptionalInt('#mFieldPages') : (existingItem?.pageCount ?? null),
					volumeCount: activeType === 'Manga' ? parseOptionalInt('#mFieldPages') : (existingItem?.volumeCount ?? null),
					tags: body.querySelector('#mFieldTags')?.value.split(',').map((s) => s.trim()).filter(Boolean),
					description: body.querySelector('#mFieldDesc')?.value?.trim() || '',
					notes: body.querySelector('#mFieldNotes')?.value?.trim() || '',
					isHidden: Boolean(body.querySelector('#mFieldHidden')?.checked),
					children: childrenList
				};

				if (activeStatus === 'Completed' && !payload.completedAt) {
					payload.completedAt = new Date().toISOString().slice(0, 10);
				}

				const fd = new FormData();
				fd.append('data', JSON.stringify(payload));
				if (selectedCoverFile) {
					fd.append('image', selectedCoverFile);
				} else if (remoteCoverUrl) {
					fd.append('cover_url', remoteCoverUrl);
				}

				try {
					const res = await saveItem(fd);
					if (res && res.item) {
						const idx = state.items.findIndex((i) => i.id === res.item.id);
						if (idx !== -1) state.items[idx] = res.item;
						else state.items.unshift(res.item);
						close();
						renderFilterStrips();
						renderLibraryTab();
						mobileToast(isEdit ? 'Changes saved' : 'Added to library', 'success');
					}
				} catch (err) {
					mobileToast(err.message || 'Failed to save item', 'error');
				}
			};

			body.querySelector('#mEditorForm')?.addEventListener('submit', handleSubmit);
			backdrop.querySelector('#mEditorSaveTop')?.addEventListener('click', handleSubmit);
		}
	});
}

window.__upnextOpenMobileEditor = openMobileEditor;
