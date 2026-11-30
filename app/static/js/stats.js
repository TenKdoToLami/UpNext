/**
 * @fileoverview Statistics modal controller for UpNext.
 * Coordinates filter UI, summary metrics, and delegates calculations & chart rendering.
 * @module stats
 */

import { state, setState } from './state.js';
import { TYPE_COLOR_MAP, MEDIA_TYPES, ICON_MAP } from './constants.js';
import { safeCreateIcons } from './dom_utils.js';
import { getEnabledTypes } from './filter_engine.js';
import { calculateStats, formatMinutes } from './stats/stats_calc.js';
import {
	renderDistributionCharts,
	renderGrowthChart,
	renderMediaGrowthChart,
	renderRatingChart,
	renderConsumptionGrowthChart,
	renderConsumptionSpreadChart,
	renderVintageChart,
	resizeChartInContainer,
	toggleStatsLegend
} from './stats/stats_charts.js';

let activeMediaTypes = [...MEDIA_TYPES];

function syncEnabledMediaTypes() {
	const enabled = getEnabledTypes(state);
	activeMediaTypes = activeMediaTypes.filter((t) => enabled.includes(t));
	if (activeMediaTypes.length === 0 && enabled.length > 0) {
		activeMediaTypes = [...enabled];
	}
	return enabled;
}

export function openStatsModal() {
	window.closeModal?.();
	window.closeExportModal?.();
	window.closeInfoModal?.();

	syncEnabledMediaTypes();

	const modal = document.getElementById('statsModal');
	if (!modal) return;
	modal.classList.remove('hidden');
	setTimeout(() => {
		modal.classList.remove('opacity-0');
		document.getElementById('statsModalContent')?.classList.remove('scale-95');
	}, 10);

	renderGlobalFilters();
	renderTimeframeFilters();
	updateActiveOptions();
	updateCharts();
}

export function closeStatsModal() {
	const modal = document.getElementById('statsModal');
	if (!modal) return;
	modal.classList.add('opacity-0');
	document.getElementById('statsModalContent')?.classList.add('scale-95');
	setTimeout(() => {
		modal.classList.add('hidden');
	}, 300);
}

function updateCharts() {
	const stats = calculateStats(activeMediaTypes);
	renderMetrics(stats);
	renderDistributionCharts(stats);
	renderGrowthChart(stats);
	renderMediaGrowthChart(stats, activeMediaTypes);
	renderRatingChart(stats);
	renderConsumptionGrowthChart(stats, activeMediaTypes);
	renderConsumptionSpreadChart(stats);
	renderVintageChart(stats, activeMediaTypes);
	updateStrictTrackingUI();
}

function renderGlobalFilters() {
	const container = document.getElementById('globalFilters');
	if (!container) return;

	const enabledTypes = getEnabledTypes(state);
	container.className = 'sticky top-0 z-30 bg-white dark:bg-[#121214] pt-3 pb-4 mb-0 px-8 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap gap-2 justify-center transition-all shadow-sm';

	container.innerHTML = enabledTypes.map((type) => {
		const isActive = activeMediaTypes.includes(type);
		const baseColorClass = TYPE_COLOR_MAP[type] || 'text-zinc-600 bg-zinc-100';
		const combinedClass = isActive
			? `${baseColorClass} opacity-100 ring-2 ring-offset-2 dark:ring-offset-zinc-900 shadow-sm`
			: 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 opacity-60 hover:opacity-100';
		const icon = ICON_MAP[type] || 'circle';

		return `
			<button onclick="window.toggleGlobalFilter('${type}')"
				class="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-xs font-heading font-black uppercase tracking-wider transition-all duration-200 border border-transparent ${combinedClass}">
				<i data-lucide="${icon}" class="w-4 h-4"></i>
				${type}
			</button>
		`;
	}).join('');

	safeCreateIcons(container);
}

function updateActiveOptions() {
	document.querySelectorAll('[data-chart-option]').forEach((btn) => {
		const option = btn.getAttribute('data-chart-option');
		const value = btn.getAttribute('data-chart-value');
		let isActive = state.statsChartTypes && state.statsChartTypes[option] === value;

		if (state.statsChartTypes && state.statsChartTypes[option] === undefined) {
			if (['mediaGrowthMode', 'consumptionGrowthMode', 'vintageMode'].includes(option) && value === 'stacked') {
				isActive = true;
			}
		}

		if (isActive) {
			btn.classList.add('bg-white', 'dark:bg-zinc-700', 'text-zinc-900', 'dark:text-white', 'shadow-sm', 'border', 'border-zinc-200', 'dark:border-zinc-600');
			btn.classList.remove('text-zinc-500', 'dark:text-zinc-400');
		} else {
			btn.classList.remove('bg-white', 'dark:bg-zinc-700', 'text-zinc-900', 'dark:text-white', 'shadow-sm', 'border', 'border-zinc-200', 'dark:border-zinc-600');
			btn.classList.add('text-zinc-500', 'dark:text-zinc-400');
		}
	});
}

function renderTimeframeFilters() {
	const container = document.getElementById('timeframeFilters');
	if (!container) return;

	container.className = 'sticky top-[68px] z-30 bg-white dark:bg-[#121214] pb-4 mb-4 px-8 flex flex-wrap gap-2 justify-center transition-all border-b border-zinc-200 dark:border-zinc-800';

	const timeframes = [
		{ id: 'all', label: 'All Time', icon: 'infinity' },
		{ id: 'ytd', label: 'YTD', icon: 'calendar-days' },
		{ id: '1y', label: '1 Year', icon: 'calendar' },
		{ id: '2y', label: '2 Years', icon: 'calendar' },
		{ id: '2ytd', label: '2YTD', icon: 'calendar' },
		{ id: '5y', label: '5 Years', icon: 'history' },
		{ id: '10y', label: '10 Years', icon: 'history' },
		{ id: 'custom', label: 'Custom', icon: 'settings-2' }
	];

	let html = timeframes.map((tf) => {
		const isActive = state.activeTimeframe === tf.id;
		const activeClass = isActive
			? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-zinc-900 shadow-md ring-2 ring-zinc-800 dark:ring-zinc-200 ring-offset-2 dark:ring-offset-zinc-900'
			: 'bg-zinc-100 dark:bg-zinc-800/50 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-700';

		return `
			<button onclick="window.setStatsTimeframe('${tf.id}')"
				class="px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all duration-200 flex items-center gap-2 ${activeClass}">
				<i data-lucide="${tf.icon}" class="w-3.5 h-3.5"></i>
				${tf.label}
			</button>
		`;
	}).join('');

	if (state.activeTimeframe === 'custom') {
		const startVal = state.statsCustomStart || '';
		const endVal = state.statsCustomEnd || '';
		html += `
			<div class="flex items-center gap-2 ml-4 px-4 py-1.5 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl border border-zinc-200 dark:border-zinc-700 transition-all">
				<span class="text-[10px] font-bold text-zinc-400 uppercase">Range:</span>
				<input type="date" value="${startVal}" onchange="window.updateStatsCustomDate('start', this.value)"
					class="bg-transparent text-[10px] font-bold text-zinc-600 dark:text-zinc-300 outline-none focus:text-indigo-500 transition-colors">
				<span class="text-zinc-400">to</span>
				<input type="date" value="${endVal}" onchange="window.updateStatsCustomDate('end', this.value)"
					class="bg-transparent text-[10px] font-bold text-zinc-600 dark:text-zinc-300 outline-none focus:text-indigo-500 transition-colors">
			</div>
		`;
	}

	container.innerHTML = html;
	safeCreateIcons(container);
}

function renderMetrics(stats) {
	const container = document.getElementById('keyMetrics');
	if (!container) return;

	const completedPlusAnticipating = stats.completedItems + (stats.statusCounts.Anticipating || 0);
	const metrics = [
		{ label: 'Total Items', value: stats.totalItems, icon: 'layers', color: 'text-indigo-500' },
		{ label: 'Time Spent', value: formatMinutes(stats.totalMinutes), icon: 'clock', color: 'text-amber-500' },
		{ label: 'Completed + Anticipating', value: completedPlusAnticipating, icon: 'check-circle', color: 'text-emerald-500' },
		{ label: 'Avg Rating', value: stats.avgRating, icon: 'star', color: 'text-amber-500' }
	];

	container.innerHTML = metrics.map((m) => `
		<div class="bg-white dark:bg-[#18181b] p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 flex items-center justify-between shadow-sm">
			<div>
				<p class="text-[10px] text-zinc-500 dark:text-zinc-400 uppercase font-bold tracking-wider">${m.label}</p>
				<p class="text-xl font-black text-zinc-800 dark:text-white mt-1 leading-none">${m.value}</p>
			</div>
			<div class="w-9 h-9 rounded-xl bg-zinc-50 dark:bg-zinc-800 flex items-center justify-center ${m.color}">
				<i data-lucide="${m.icon}" class="w-4.5 h-4.5"></i>
			</div>
		</div>
	`).join('');

	safeCreateIcons(container);
}

function updateStrictTrackingUI() {
	const syncToggle = (swId, knobId, active) => {
		const sw = document.getElementById(swId);
		const knob = document.getElementById(knobId);
		if (!sw || !knob) return;
		sw.classList.toggle('bg-indigo-500', Boolean(active));
		sw.classList.toggle('bg-zinc-200', !active);
		sw.classList.toggle('dark:bg-zinc-800', !active);
		knob.classList.toggle('translate-x-4', Boolean(active));
	};

	syncToggle('momentumStrictSwitch', 'momentumStrictKnob', state.statsStrictTrackingMomentum);
	syncToggle('spreadStrictSwitch', 'spreadStrictKnob', state.statsStrictTrackingSpread);
}

// =============================================================================
// WINDOW BINDINGS
// =============================================================================

window.openStatsModal = openStatsModal;
window.closeStatsModal = closeStatsModal;
window.toggleStatsLegend = toggleStatsLegend;

window.setChartType = (chartName, type) => {
	setState('statsChartTypes', { ...state.statsChartTypes, [chartName]: type });
	updateCharts();
	updateActiveOptions();
};

window.setMediaGrowthMode = (mode) => {
	setState('statsChartTypes', { ...state.statsChartTypes, mediaGrowthMode: mode });
	updateCharts();
	updateActiveOptions();
};

window.setConsumptionGrowthMode = (mode) => {
	setState('statsChartTypes', { ...state.statsChartTypes, consumptionGrowthMode: mode });
	updateCharts();
	updateActiveOptions();
};

window.setVintageMode = (mode) => {
	setState('statsChartTypes', { ...state.statsChartTypes, vintageMode: mode });
	updateCharts();
	updateActiveOptions();
};

window.setStatsTimeframe = (timeframe) => {
	setState('activeTimeframe', timeframe);
	renderTimeframeFilters();
	updateCharts();
	updateActiveOptions();
};

window.updateStatsCustomDate = (type, value) => {
	setState(type === 'start' ? 'statsCustomStart' : 'statsCustomEnd', value);
	updateCharts();
};

window.toggleGlobalFilter = (type) => {
	const idx = activeMediaTypes.indexOf(type);
	if (idx === -1) activeMediaTypes.push(type);
	else activeMediaTypes.splice(idx, 1);
	renderGlobalFilters();
	updateCharts();
};

window.toggleChart = (containerId) => {
	const container = document.getElementById(containerId);
	const chevron = document.getElementById(`chevron-${containerId}`);
	if (!container) return;

	if (container.classList.contains('hidden')) {
		container.classList.remove('hidden');
		chevron?.classList.remove('rotate-180');
		setTimeout(() => resizeChartInContainer(containerId), 50);
		safeCreateIcons(container);
	} else {
		container.classList.add('hidden');
		chevron?.classList.add('rotate-180');
	}
};

window.toggleStrictTracking = (type) => {
	if (type === 'Momentum') {
		setState('statsStrictTrackingMomentum', !state.statsStrictTrackingMomentum);
	} else if (type === 'Spread') {
		setState('statsStrictTrackingSpread', !state.statsStrictTrackingSpread);
	}
	updateCharts();
};
