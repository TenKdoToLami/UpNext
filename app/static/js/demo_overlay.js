/**
 * Browser-local demo overlay for UpNext public demo mode.
 * Intercepts API mutations in-browser and merges them with the read-only
 * server baseline so each visitor can test editing without touching the server.
 */
(function () {
	const STORAGE_KEY = 'upnext_demo_overlay_v1';
	const nativeFetch = window.fetch.bind(window);
	let cachedBaselineItems = null;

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
		} catch {
			// Ignore quota errors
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

	function readFileAsDataUrl(file) {
		return new Promise((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result || ''));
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

				const saved = {
					...prev,
					...formData,
					id,
					createdAt: prev.createdAt || nowIso,
					updatedAt: nowIso,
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
				: (target.type === 'Manga' || target.type === 'Game' || target.type === 'Visual Novel' || target.type === 'Board Game'
					? [target.chapterCount, target.volumeCount]
					: [target.pageCount, target.chapterCount]);
			const total = totalCandidates.find((v) => Number.isInteger(v) && v > 0) || null;
			const defPrefix = (target.type === 'Anime' || target.type === 'Series' || target.type === 'Podcast')
				? 'Ep '
				: (target.type === 'Manga' ? 'Ch ' : (target.type === 'Book' ? 'Pg ' : ''));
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
			const updated = { ...target, progress: nextProgress, updatedAt: new Date().toISOString() };
			if (total && total > 0 && nextNum >= total && updated.status === 'Reading/Watching') {
				updated.status = 'Completed';
				if (!updated.completedAt) {
					const now = new Date();
					updated.completedAt = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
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
			const resp = await nativeFetch(rawUrl, init);
			const baseTags = resp.ok ? await resp.json() : {};
			const overlay = loadOverlay();
			const deletedSet = new Set(overlay.tags.deleted || []);
			const result = {};
			if (Array.isArray(baseTags)) {
				for (const t of baseTags) {
					if (t && t.name && !deletedSet.has(t.name)) result[t.name] = t;
				}
			} else if (baseTags && typeof baseTags === 'object') {
				for (const [name, t] of Object.entries(baseTags)) {
					if (!deletedSet.has(name)) result[name] = t;
				}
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
			const overlay = loadOverlay();
			const existing = overlay.tags.upserted[oldName] || { color: '#e4e4e7', description: '' };
			const renamedTag = {
				name: newName,
				color: existing.color || '#e4e4e7',
				description: existing.description || '',
			};
			if (!overlay.tags.deleted.includes(oldName)) overlay.tags.deleted.push(oldName);
			delete overlay.tags.upserted[oldName];
			overlay.tags.deleted = (overlay.tags.deleted || []).filter((d) => d !== newName);
			overlay.tags.upserted[newName] = renamedTag;
			for (const [itemId, item] of Object.entries(overlay.items.upserted || {})) {
				if (Array.isArray(item.tags) && item.tags.includes(oldName)) {
					overlay.items.upserted[itemId] = {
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
			const overlay = loadOverlay();
			const prev = overlay.tags.upserted[name] || {};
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
			const overlay = loadOverlay();
			if (!overlay.tags.deleted.includes(name)) overlay.tags.deleted.push(name);
			delete overlay.tags.upserted[name];
			saveOverlay(overlay);
			return jsonResponse({ status: 'success' });
		}

		// 3. Releases / Calendar CRUD
		if (path === '/api/releases' && method === 'GET') {
			const resp = await nativeFetch(rawUrl, init);
			const baseRels = resp.ok ? await resp.json() : [];
			const overlay = loadOverlay();
			const deletedSet = new Set((overlay.releases.deleted || []).map(String));
			const merged = baseRels
				.filter((r) => !deletedSet.has(String(r.id)))
				.map((r) => ({ ...r, ...(overlay.releases.updated[String(r.id)] || {}) }));
			for (const added of overlay.releases.added || []) {
				if (!deletedSet.has(String(added.id))) merged.push(added);
			}
			return jsonResponse(merged);
		}

		if (path === '/api/releases/upcoming' && method === 'GET') {
			const resp = await nativeFetch(rawUrl, init);
			const baseRels = resp.ok ? await resp.json() : [];
			const overlay = loadOverlay();
			const deletedSet = new Set((overlay.releases.deleted || []).map(String));
			const merged = baseRels
				.filter((r) => !deletedSet.has(String(r.id)))
				.map((r) => ({ ...r, ...(overlay.releases.updated[String(r.id)] || {}) }))
				.filter((r) => r.isTracked !== false);
			for (const added of overlay.releases.added || []) {
				if (!deletedSet.has(String(added.id)) && added.isTracked !== false) merged.push(added);
			}
			return jsonResponse(merged);
		}

		if (path === '/api/releases/overdue' && method === 'GET') {
			const resp = await nativeFetch(rawUrl, init);
			const baseData = resp.ok ? await resp.json() : { count: 0, items: [] };
			const overlay = loadOverlay();
			const deletedSet = new Set((overlay.releases.deleted || []).map(String));
			const items = (baseData.items || [])
				.filter((r) => !deletedSet.has(String(r.id)))
				.map((r) => ({ ...r, ...(overlay.releases.updated[String(r.id)] || {}) }))
				.filter((r) => r.isTracked !== false);
			return jsonResponse({ count: items.length, items });
		}

		if (path === '/api/releases/catch-up' && method === 'POST') {
			const resp = await nativeFetch('/api/releases/overdue?limit=500');
			const data = resp.ok ? await resp.json() : { items: [] };
			const overlay = loadOverlay();
			let updated = 0;
			for (const r of data.items || []) {
				overlay.releases.updated[String(r.id)] = {
					...(overlay.releases.updated[String(r.id)] || {}),
					isTracked: false,
				};
				updated++;
			}
			saveOverlay(overlay);
			return jsonResponse({ status: 'success', updated });
		}

		if (path === '/api/releases' && method === 'POST') {
			const payload = init.body ? JSON.parse(String(init.body)) : {};
			const overlay = loadOverlay();
			const id = `demo-rel-${Date.now()}`;
			const rel = {
				id,
				date: payload.date,
				time: payload.time || null,
				content: payload.content || 'Release',
				isTracked: payload.isTracked !== false,
				itemId: payload.itemId || null,
				item: null,
			};
			overlay.releases.added.push(rel);
			saveOverlay(overlay);
			return jsonResponse({ status: 'success', release: rel });
		}

		if (path.startsWith('/api/releases/') && (method === 'PUT' || method === 'DELETE')) {
			const id = decodeURIComponent(path.slice('/api/releases/'.length));
			const overlay = loadOverlay();
			if (method === 'DELETE') {
				overlay.releases.deleted.push(id);
				overlay.releases.added = (overlay.releases.added || []).filter((r) => String(r.id) !== id);
			} else {
				const payload = init.body ? JSON.parse(String(init.body)) : {};
				overlay.releases.updated[id] = { ...(overlay.releases.updated[id] || {}), ...payload };
			}
			saveOverlay(overlay);
			return jsonResponse({ status: 'success' });
		}

		// 4. Config (local-only echo)
		if (path === '/api/config' && method === 'POST') {
			return jsonResponse({ status: 'success', demo: true });
		}

		return nativeFetch(input, init);
	};
})();
