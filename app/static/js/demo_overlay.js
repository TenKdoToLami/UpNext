/**
 * Browser-local demo overlay for UpNext public demo mode.
 * Intercepts API mutations in-browser and merges them with the read-only
 * server baseline so each visitor can test editing without touching the server.
 */
(function () {
	const STORAGE_KEY = 'upnext_demo_overlay_v1';
	const nativeFetch = window.fetch.bind(window);
	let cachedBaselineItems = null;
	let cachedBaselineTags = null;

	function loadOverlay() {
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw);
				if (parsed && typeof parsed === 'object') {
					return {
						items: parsed.items || { upserted: {}, deleted: [] },
						tags: parsed.tags || { upserted: {}, deleted: [] },
						releases: parsed.releases || { added: [], updated: {}, deleted: [] },
						config: parsed.config || {},
					};
				}
			}
		} catch {
			// Ignore storage errors
		}
		return {
			items: { upserted: {}, deleted: [] },
			tags: { upserted: {}, deleted: [] },
			releases: { added: [], updated: {}, deleted: [] },
			config: {},
		};
	}

	function saveOverlay(overlay) {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(overlay));
			return true;
		} catch (err) {
			if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
				window.showToast?.(
					'Demo browser storage is full. Click "Reset Demo" in the banner to clear space.',
					'warning'
				);
			}
			return false;
		}
	}

	window.resetUpNextDemo = function () {
		try {
			localStorage.removeItem(STORAGE_KEY);
		} catch {
			// Ignore
		}
		window.location.reload();
	};

	function jsonResponse(data, status = 200) {
		return new Response(JSON.stringify(data), {
			status,
			headers: { 'Content-Type': 'application/json' },
		});
	}

	/**
	 * Downscales and compresses uploaded demo covers so localStorage stays well under quota.
	 */
	function readFileAsDataUrl(file) {
		return new Promise((resolve) => {
			const reader = new FileReader();
			reader.onload = () => {
				const rawDataUrl = String(reader.result || '');
				if (!rawDataUrl.startsWith('data:image/')) {
					resolve(rawDataUrl);
					return;
				}
				const img = new Image();
				img.onload = () => {
					try {
						const maxWidth = 320;
						const scale = img.width > maxWidth ? (maxWidth / img.width) : 1;
						const w = Math.max(1, Math.round(img.width * scale));
						const h = Math.max(1, Math.round(img.height * scale));
						const canvas = document.createElement('canvas');
						canvas.width = w;
						canvas.height = h;
						const ctx = canvas.getContext('2d');
						ctx.drawImage(img, 0, 0, w, h);
						const compressed = canvas.toDataURL('image/webp', 0.72);
						resolve(compressed && compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
					} catch {
						resolve(rawDataUrl);
					}
				};
				img.onerror = () => resolve(rawDataUrl);
				img.src = rawDataUrl;
			};
			reader.onerror = () => resolve('');
			reader.readAsDataURL(file);
		});
	}

	async function getMergedItems() {
		if (!cachedBaselineItems) {
			const resp = await nativeFetch('/api/items');
			cachedBaselineItems = resp.ok ? await resp.json() : [];
		}
		const overlay = loadOverlay();
		const deletedSet = new Set(overlay.items.deleted || []);
		const map = new Map();
		for (const item of cachedBaselineItems) {
			if (!deletedSet.has(item.id)) {
				map.set(item.id, item);
			}
		}
		for (const [id, item] of Object.entries(overlay.items.upserted || {})) {
			if (!deletedSet.has(id)) {
				map.set(id, item);
			}
		}
		const merged = Array.from(map.values());
		merged.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
		return merged;
	}

	async function getBaselineTags() {
		if (!cachedBaselineTags) {
			const resp = await nativeFetch('/api/tags');
			const raw = resp.ok ? await resp.json() : {};
			const map = {};
			if (Array.isArray(raw)) {
				for (const t of raw) {
					if (t && t.name) map[t.name] = t;
				}
			} else if (raw && typeof raw === 'object') {
				Object.assign(map, raw);
			}
			cachedBaselineTags = map;
		}
		return cachedBaselineTags;
	}

	function localTodayIso() {
		const d = new Date();
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}

	function localNowHHMM() {
		const d = new Date();
		return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	}

	function isOverdueRelease(rel, todayIso, nowHHMM) {
		const rDate = String(rel.date || '');
		if (!rDate) return false;
		if (rDate < todayIso) return true;
		if (rDate === todayIso) {
			return !rel.time || String(rel.time) <= nowHHMM;
		}
		return false;
	}

	function addDaysIso(isoDate, days) {
		const parts = String(isoDate).split('-').map(Number);
		if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
		const d = new Date(parts[0], parts[1] - 1, parts[2] + days);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}

	function addMonthsIso(isoDate, months) {
		const parts = String(isoDate).split('-').map(Number);
		if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
		const totalMonths = (parts[1] - 1) + months;
		const year = parts[0] + Math.floor(totalMonths / 12);
		const month = ((totalMonths % 12) + 12) % 12;
		const maxDay = new Date(year, month + 1, 0).getDate();
		const day = Math.min(parts[2], maxDay);
		return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
	}

	function sanitizeCsvCell(val) {
		const str = val === null || val === undefined ? '' : String(val);
		const needsPrefix = /^[=+\-@\t\r\n]/.test(str.trimStart());
		const safe = needsPrefix ? `'${str}` : str;
		return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
	}

	function filterItemsForDemoExport(items, params) {
		const typesRaw = params.get('filterTypes') || params.get('types');
		const statusesRaw = params.get('filterStatuses') || params.get('statuses');
		const ratingsRaw = params.get('filterRatings') || params.get('ratings');
		const excludeHidden = params.get('excludeHidden') === 'true';

		const typeSet = typesRaw && typesRaw !== 'All' ? new Set(typesRaw.split(',').filter(Boolean)) : null;
		const statusSet = statusesRaw && statusesRaw !== 'All' ? new Set(statusesRaw.split(',').filter(Boolean)) : null;
		const ratingSet = ratingsRaw ? new Set(ratingsRaw.split(',').map(Number).filter((n) => !Number.isNaN(n))) : null;

		return items.filter((item) => {
			if (excludeHidden && item.isHidden) return false;
			if (typeSet && !typeSet.has(item.type)) return false;
			if (statusSet && !statusSet.has(item.status)) return false;
			if (ratingSet && ratingSet.size > 0) {
				if (item.status !== 'Planning' && !ratingSet.has(Number(item.rating))) return false;
			}
			return true;
		});
	}

	window.fetch = async function (input, init = {}) {
		const rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
		let urlObj;
		try {
			urlObj = new URL(rawUrl, window.location.origin);
		} catch {
			return nativeFetch(input, init);
		}

		if (urlObj.origin !== window.location.origin || !urlObj.pathname.startsWith('/api/')) {
			return nativeFetch(input, init);
		}

		const path = urlObj.pathname;
		const method = String((init && init.method) || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();

		// 1. Items CRUD
		if (path === '/api/items' && method === 'GET') {
			return jsonResponse(await getMergedItems());
		}

		if (path === '/api/items/check' && method === 'GET') {
			const title = (urlObj.searchParams.get('title') || '').trim().toLowerCase();
			const mtype = (urlObj.searchParams.get('type') || '').trim();
			const excludeId = urlObj.searchParams.get('exclude_id');
			if (!title || !mtype) return jsonResponse({ exists: false, item: null });
			const items = await getMergedItems();
			const match = items.find((it) => {
				if (excludeId && it.id === excludeId) return false;
				if (it.type !== mtype) return false;
				if ((it.title || '').toLowerCase() === title) return true;
				return Array.isArray(it.alternateTitles) && it.alternateTitles.some((a) => String(a).toLowerCase() === title);
			});
			return jsonResponse(
				match
					? { exists: true, item: { id: match.id, title: match.title, type: match.type } }
					: { exists: false, item: null }
			);
		}

		if (path === '/api/items' && method === 'POST') {
			try {
				const body = init.body;
				let formData = {};
				let coverDataUrl = '';
				let coverUrl = '';
				if (body instanceof FormData) {
					const rawData = body.get('data');
					formData = rawData ? JSON.parse(String(rawData)) : {};
					const imgFile = body.get('image');
					if (imgFile && typeof imgFile === 'object' && imgFile.size > 0) {
						coverDataUrl = await readFileAsDataUrl(imgFile);
					}
					coverUrl = String(body.get('cover_url') || '').trim();
				} else if (typeof body === 'string') {
					formData = JSON.parse(body);
				}

				const overlay = loadOverlay();
				const nowIso = new Date().toISOString();
				const existingItems = await getMergedItems();
				const isUpdate = Boolean(formData.id);
				const id = formData.id || (crypto.randomUUID ? crypto.randomUUID() : `demo-${Date.now()}`);
				const prev = isUpdate ? existingItems.find((i) => i.id === id) || {} : {};

				const activityChanged = isUpdate
					? ['status', 'progress', 'rereadCount'].some((k) => k in formData && (formData[k] || '') !== (prev[k] || ''))
					: formData.status !== 'Planning' || Boolean(formData.progress) || formData.rereadCount > 0;

				const saved = {
					...prev,
					...formData,
					id,
					createdAt: prev.createdAt || nowIso,
					updatedAt: nowIso,
					lastActivityAt: activityChanged ? nowIso : (prev.lastActivityAt || null),
					coverUrl: coverDataUrl || coverUrl || prev.coverUrl || '',
				};
				overlay.items.deleted = (overlay.items.deleted || []).filter((d) => d !== id);
				overlay.items.upserted[id] = saved;
				saveOverlay(overlay);
				return jsonResponse({ status: 'success', item: saved });
			} catch (err) {
				return jsonResponse({ status: 'error', message: err.message || 'Invalid item data' }, 400);
			}
		}

		if (path.startsWith('/api/items/') && path.endsWith('/progress') && method === 'POST') {
			const id = decodeURIComponent(path.slice('/api/items/'.length, -'/progress'.length));
			const existingItems = await getMergedItems();
			const target = existingItems.find((i) => i.id === id);
			if (!target) return jsonResponse({ status: 'error', message: 'Item not found' }, 404);
			const payload = init.body ? JSON.parse(String(init.body)) : {};
			const delta = Number.isFinite(Number(payload.delta)) ? Number(payload.delta) : 1;
			const totalCandidates = target.type === 'Anime' || target.type === 'Series' || target.type === 'Podcast'
				? [target.episodeCount]
				: (target.type === 'Manga' || target.type === 'Game' || target.type === 'Visual Novel' || target.type === 'Board Game' || target.type === 'Audiobook'
					? [target.chapterCount, target.volumeCount]
					: [target.pageCount, target.chapterCount]);
			const total = totalCandidates.find((v) => Number.isInteger(v) && v > 0) || null;
			const defPrefix = (target.type === 'Anime' || target.type === 'Series' || target.type === 'Podcast')
				? 'Ep '
				: ((target.type === 'Manga' || target.type === 'Audiobook') ? 'Ch ' : (target.type === 'Book' ? 'Pg ' : ''));
			let nextProgress = '';
			let nextNum = 0;
			if (payload.progress !== undefined && payload.progress !== null) {
				nextProgress = String(payload.progress).trim();
				const m = nextProgress.match(/(\d+)/);
				nextNum = m ? Number(m[1]) : 0;
			} else {
				const raw = String(target.progress || '').trim();
				const slash = raw.match(/^([^\d]*?)(\d+)\s*\/\s*(\d+)(.*)$/);
				const single = raw.match(/^([^\d]*?)(\d+)(.*)$/);
				if (slash) {
					const denom = Number(slash[3]);
					nextNum = Math.max(0, Number(slash[2]) + delta);
					if (denom > 0) nextNum = Math.min(nextNum, denom);
					nextProgress = `${slash[1]}${nextNum}/${denom}${slash[4]}`.trim();
				} else if (single) {
					nextNum = Math.max(0, Number(single[2]) + delta);
					if (total && total > 0) {
						nextNum = Math.min(nextNum, total);
						if (!single[3].trim()) {
							nextProgress = `${single[1] || defPrefix}${nextNum}/${total}`.trim();
						} else {
							nextProgress = `${single[1]}${nextNum}${single[3]}`.trim();
						}
					} else {
						nextProgress = `${single[1]}${nextNum}${single[3]}`.trim();
					}
				} else {
					nextNum = Math.max(0, delta);
					nextProgress = total && total > 0 ? `${defPrefix}${Math.min(nextNum, total)}/${total}`.trim() : `${defPrefix}${nextNum}`.trim();
				}
			}
			const nowIso = new Date().toISOString();
			const updated = { ...target, progress: nextProgress, updatedAt: nowIso, lastActivityAt: nowIso };
			if (total && total > 0 && nextNum >= total && updated.status === 'Reading/Watching') {
				updated.status = 'Completed';
				if (!updated.completedAt) {
					updated.completedAt = localTodayIso();
				}
			}
			const overlay = loadOverlay();
			overlay.items.upserted[id] = updated;
			saveOverlay(overlay);
			return jsonResponse({ status: 'success', item: updated });
		}

		if (path.startsWith('/api/items/') && method === 'DELETE') {
			const id = decodeURIComponent(path.slice('/api/items/'.length));
			const overlay = loadOverlay();
			if (!overlay.items.deleted.includes(id)) overlay.items.deleted.push(id);
			delete overlay.items.upserted[id];
			saveOverlay(overlay);
			return jsonResponse({ status: 'success' });
		}

		// 2. Tags CRUD
		if (path === '/api/tags' && method === 'GET') {
			const baseTags = await getBaselineTags();
			const overlay = loadOverlay();
			const deletedSet = new Set(overlay.tags.deleted || []);
			const result = {};
			for (const [name, t] of Object.entries(baseTags)) {
				if (!deletedSet.has(name)) result[name] = t;
			}
			for (const [name, t] of Object.entries(overlay.tags.upserted || {})) {
				if (!deletedSet.has(name)) result[name] = t;
			}
			return jsonResponse(result);
		}

		if (path === '/api/tags/rename' && method === 'POST') {
			const payload = init.body ? JSON.parse(String(init.body)) : {};
			const oldName = String(payload.oldName || '').trim();
			const newName = String(payload.newName || '').trim();
			if (!oldName || !newName) {
				return jsonResponse({ error: 'Valid oldName and newName are required' }, 400);
			}
			const baseTags = await getBaselineTags();
			const mergedItems = await getMergedItems();
			const overlay = loadOverlay();
			const existing = overlay.tags.upserted[oldName] || baseTags[oldName] || { color: '#e4e4e7', description: '' };
			const renamedTag = {
				name: newName,
				color: existing.color || '#e4e4e7',
				description: existing.description || '',
			};
			if (!overlay.tags.deleted.includes(oldName)) overlay.tags.deleted.push(oldName);
			delete overlay.tags.upserted[oldName];
			overlay.tags.deleted = (overlay.tags.deleted || []).filter((d) => d !== newName);
			overlay.tags.upserted[newName] = renamedTag;
			for (const item of mergedItems) {
				if (Array.isArray(item.tags) && item.tags.includes(oldName)) {
					overlay.items.upserted[item.id] = {
						...item,
						tags: Array.from(new Set(item.tags.map((t) => (t === oldName ? newName : t)))),
					};
				}
			}
			saveOverlay(overlay);
			return jsonResponse(renamedTag);
		}

		if (path === '/api/tags' && method === 'POST') {
			const payload = init.body ? JSON.parse(String(init.body)) : {};
			const name = String(payload.name || '').trim();
			if (!name) return jsonResponse({ error: 'Tag name is required' }, 400);
			const baseTags = await getBaselineTags();
			const overlay = loadOverlay();
			const prev = overlay.tags.upserted[name] || baseTags[name] || {};
			const tagObj = {
				name,
				color: payload.color || prev.color || '#6366f1',
				description: payload.description !== undefined ? payload.description : (prev.description || ''),
			};
			overlay.tags.deleted = (overlay.tags.deleted || []).filter((d) => d !== name);
			overlay.tags.upserted[name] = tagObj;
			saveOverlay(overlay);
			return jsonResponse(tagObj);
		}

		if (path.startsWith('/api/tags/') && method === 'DELETE') {
			const name = decodeURIComponent(path.slice('/api/tags/'.length));
			const mergedItems = await getMergedItems();
			const overlay = loadOverlay();
			if (!overlay.tags.deleted.includes(name)) overlay.tags.deleted.push(name);
			delete overlay.tags.upserted[name];
			for (const item of mergedItems) {
				if (Array.isArray(item.tags) && item.tags.includes(name)) {
					overlay.items.upserted[item.id] = {
						...item,
						tags: item.tags.filter((t) => t !== name),
					};
				}
			}
			saveOverlay(overlay);
			return jsonResponse({ status: 'success' });
		}

		// 3. Releases / Calendar CRUD
		if (path === '/api/releases' && method === 'GET') {
			const resp = await nativeFetch(rawUrl, init);
			const baseRels = resp.ok ? await resp.json() : [];
			const overlay = loadOverlay();
			const deletedSet = new Set((overlay.releases.deleted || []).map(String));
			const fromParam = urlObj.searchParams.get('from');
			const toParam = urlObj.searchParams.get('to');
			const itemIdParam = urlObj.searchParams.get('item_id');

			const matchesQuery = (r) => {
				if (itemIdParam && String(r.itemId || '') !== itemIdParam) return false;
				if (fromParam && String(r.date || '') < fromParam) return false;
				if (toParam && String(r.date || '') > toParam) return false;
				return true;
			};

			const merged = baseRels
				.filter((r) => !deletedSet.has(String(r.id)))
				.map((r) => ({ ...r, ...(overlay.releases.updated[String(r.id)] || {}) }))
				.filter(matchesQuery);
			for (const added of overlay.releases.added || []) {
				if (!deletedSet.has(String(added.id)) && matchesQuery(added)) {
					const patched = { ...added, ...(overlay.releases.updated[String(added.id)] || {}) };
					if (matchesQuery(patched)) merged.push(patched);
				}
			}
			merged.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.time || '').localeCompare(String(b.time || '')));
			return jsonResponse(merged);
		}

		if (path === '/api/releases/upcoming' && method === 'GET') {
			const resp = await nativeFetch(rawUrl, init);
			const baseRels = resp.ok ? await resp.json() : [];
			const overlay = loadOverlay();
			const deletedSet = new Set((overlay.releases.deleted || []).map(String));
			const limit = Math.max(1, Math.min(500, parseInt(urlObj.searchParams.get('limit') || '50', 10) || 50));
			const offset = Math.max(0, parseInt(urlObj.searchParams.get('offset') || '0', 10) || 0);

			const merged = baseRels
				.filter((r) => !deletedSet.has(String(r.id)))
				.map((r) => ({ ...r, ...(overlay.releases.updated[String(r.id)] || {}) }))
				.filter((r) => r.isTracked !== false);
			if (offset === 0) {
				for (const added of overlay.releases.added || []) {
					if (deletedSet.has(String(added.id))) continue;
					const patched = { ...added, ...(overlay.releases.updated[String(added.id)] || {}) };
					if (patched.isTracked !== false) merged.push(patched);
				}
			}
			merged.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.time || '').localeCompare(String(b.time || '')));
			return jsonResponse(merged.slice(0, limit + (offset === 0 ? 50 : 0)));
		}

		if (path === '/api/releases/overdue' && method === 'GET') {
			// Always fetch the full baseline: count must be the real total, not capped by the caller's limit
			const resp = await nativeFetch('/api/releases/overdue?limit=500', init);
			const baseData = resp.ok ? await resp.json() : { count: 0, items: [] };
			const overlay = loadOverlay();
			const deletedSet = new Set((overlay.releases.deleted || []).map(String));
			const limit = Math.max(1, Math.min(500, parseInt(urlObj.searchParams.get('limit') || '5', 10) || 5));
			const todayIso = localTodayIso();
			const nowHHMM = localNowHHMM();

			const items = (baseData.items || [])
				.filter((r) => !deletedSet.has(String(r.id)))
				.map((r) => ({ ...r, ...(overlay.releases.updated[String(r.id)] || {}) }))
				.filter((r) => r.isTracked !== false && isOverdueRelease(r, todayIso, nowHHMM));
			for (const added of overlay.releases.added || []) {
				if (deletedSet.has(String(added.id))) continue;
				const patched = { ...added, ...(overlay.releases.updated[String(added.id)] || {}) };
				if (patched.isTracked !== false && isOverdueRelease(patched, todayIso, nowHHMM)) {
					items.push(patched);
				}
			}
			items.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.time || '').localeCompare(String(a.time || '')));
			return jsonResponse({ count: items.length, items: items.slice(0, limit) });
		}

		if (path === '/api/releases/catch-up' && method === 'POST') {
			const resp = await nativeFetch('/api/releases/overdue?limit=500');
			const data = resp.ok ? await resp.json() : { items: [] };
			const overlay = loadOverlay();
			const todayIso = localTodayIso();
			const nowHHMM = localNowHHMM();
			let updated = 0;
			for (const r of data.items || []) {
				overlay.releases.updated[String(r.id)] = {
					...(overlay.releases.updated[String(r.id)] || {}),
					isTracked: false,
				};
				updated++;
			}
			for (const added of overlay.releases.added || []) {
				const patched = { ...added, ...(overlay.releases.updated[String(added.id)] || {}) };
				if (patched.isTracked !== false && isOverdueRelease(patched, todayIso, nowHHMM)) {
					overlay.releases.updated[String(added.id)] = {
						...(overlay.releases.updated[String(added.id)] || {}),
						isTracked: false,
					};
					updated++;
				}
			}
			saveOverlay(overlay);
			return jsonResponse({ status: 'success', updated });
		}

		if (path === '/api/releases' && method === 'POST') {
			const payload = init.body ? JSON.parse(String(init.body)) : {};
			if (!payload.date) return jsonResponse({ error: 'Date is required' }, 400);
			const overlay = loadOverlay();
			const mergedItems = await getMergedItems();
			const foundItem = payload.itemId ? mergedItems.find((i) => i.id === payload.itemId) : null;
			const linkedItem = foundItem
				? {
					id: foundItem.id,
					title: foundItem.title,
					type: foundItem.type,
					status: foundItem.status,
					coverUrl: foundItem.coverUrl || '',
				}
				: null;

			const recurrence = payload.recurrence;
			if (recurrence && typeof recurrence === 'object') {
				const freq = String(recurrence.frequency || 'weekly').toLowerCase();
				const count = Math.max(1, Math.min(365, parseInt(recurrence.count, 10) || 1));
				const startCount = parseInt(recurrence.startCount, 10) || 1;
				const useCounter = Boolean(recurrence.useCounter);
				let prefix = String(recurrence.prefix || '').trim();
				if (!prefix && useCounter) {
					if (linkedItem && ['Anime', 'Series', 'Podcast'].includes(linkedItem.type)) prefix = 'Episode';
					else if (linkedItem && ['Manga', 'Book', 'Audiobook'].includes(linkedItem.type)) prefix = 'Chapter';
					else prefix = 'Part';
				}
				const contentBase = String(payload.content || '').trim();
				const ids = [];
				let currDate = String(payload.date);
				const baseTs = Date.now();
				for (let i = 0; i < count; i++) {
					const id = `demo-rel-${baseTs}-${i}`;
					const finalContent = useCounter && prefix
						? `${prefix} ${startCount + i} ${contentBase}`.trim()
						: (contentBase || 'New Release');
					overlay.releases.added.push({
						id,
						date: currDate,
						time: payload.time || null,
						content: finalContent,
						isTracked: payload.isTracked !== false,
						itemId: payload.itemId || null,
						item: linkedItem,
					});
					ids.push(id);
					if (freq === 'daily') currDate = addDaysIso(currDate, 1);
					else if (freq === 'monthly') currDate = addMonthsIso(String(payload.date), i + 1);
					else currDate = addDaysIso(currDate, 7);
				}
				saveOverlay(overlay);
				return jsonResponse({ status: 'success', count: ids.length, ids }, 201);
			}

			const id = `demo-rel-${Date.now()}`;
			const rel = {
				id,
				date: payload.date,
				time: payload.time || null,
				content: payload.content || 'New Release',
				isTracked: payload.isTracked !== false,
				itemId: payload.itemId || null,
				item: linkedItem,
			};
			overlay.releases.added.push(rel);
			saveOverlay(overlay);
			return jsonResponse({ status: 'success', id, release: rel }, 201);
		}

		if (path.startsWith('/api/releases/') && (method === 'PUT' || method === 'DELETE')) {
			const id = decodeURIComponent(path.slice('/api/releases/'.length));
			const overlay = loadOverlay();
			if (method === 'DELETE') {
				if (!overlay.releases.deleted.includes(id)) overlay.releases.deleted.push(id);
				overlay.releases.added = (overlay.releases.added || []).filter((r) => String(r.id) !== id);
			} else {
				const payload = init.body ? JSON.parse(String(init.body)) : {};
				overlay.releases.updated[id] = { ...(overlay.releases.updated[id] || {}), ...payload };
			}
			saveOverlay(overlay);
			return jsonResponse({ status: 'success' });
		}

		// 4. Config persistence (browser-local overlay merged with baseline)
		if (path === '/api/config' && method === 'GET') {
			const resp = await nativeFetch(rawUrl, init);
			const baseCfg = resp.ok ? await resp.json() : {};
			const overlay = loadOverlay();
			const localCfg = overlay.config || {};
			const mergedCfg = {
				...baseCfg,
				...localCfg,
				appSettings: {
					...(baseCfg.appSettings || {}),
					...(localCfg.appSettings || {}),
				},
				searchPriorities: {
					...(baseCfg.searchPriorities || {}),
					...(localCfg.searchPriorities || {}),
				},
			};
			return jsonResponse(mergedCfg);
		}

		if (path === '/api/config' && method === 'POST') {
			try {
				const payload = init.body ? JSON.parse(String(init.body)) : {};
				const overlay = loadOverlay();
				overlay.config = overlay.config || {};
				for (const [k, v] of Object.entries(payload)) {
					if (k === 'appSettings' && v && typeof v === 'object') {
						overlay.config.appSettings = { ...(overlay.config.appSettings || {}), ...v };
					} else if (k === 'searchPriorities' && v && typeof v === 'object') {
						overlay.config.searchPriorities = { ...(overlay.config.searchPriorities || {}), ...v };
					} else {
						overlay.config[k] = v;
					}
				}
				saveOverlay(overlay);
			} catch {
				// Ignore invalid payload
			}
			return jsonResponse({ status: 'success', demo: true });
		}

		// 5. Export interception (includes visitor demo edits for JSON & CSV)
		if (path === '/api/export' && method === 'GET') {
			const fmt = (urlObj.searchParams.get('format') || 'json_pure').toLowerCase();
			if (fmt === 'json_pure' || fmt === 'json_raw' || fmt === 'csv') {
				const mergedItems = await getMergedItems();
				const filtered = filterItemsForDemoExport(mergedItems, urlObj.searchParams);
				if (fmt === 'csv') {
					const cols = ['id', 'title', 'type', 'status', 'rating', 'authors', 'series', 'seriesNumber', 'universe', 'progress', 'releaseDate', 'tags', 'notes', 'review'];
					const lines = [cols.join(',')];
					for (const item of filtered) {
						lines.push(cols.map((c) => {
							const val = Array.isArray(item[c]) ? item[c].join('; ') : item[c];
							return sanitizeCsvCell(val);
						}).join(','));
					}
					return new Response(`\ufeff${lines.join('\r\n')}`, {
						status: 200,
						headers: {
							'Content-Type': 'text/csv; charset=utf-8',
							'Content-Disposition': 'attachment; filename="upnext_demo_export.csv"',
						},
					});
				}
				const jsonData = fmt === 'json_raw'
					? filtered
					: filtered.map(({ coverUrl: _coverUrl, ...rest }) => rest);
				return new Response(JSON.stringify(jsonData, null, 2), {
					status: 200,
					headers: {
						'Content-Type': 'application/json; charset=utf-8',
						'Content-Disposition': `attachment; filename="upnext_demo_${fmt}.json"`,
					},
				});
			}
		}

		return nativeFetch(input, init);
	};
})();
