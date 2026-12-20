/**
 * @fileoverview Chart.js rendering, external tooltips, and custom HTML legends for UpNext stats.
 * @module stats/stats_charts
 */

import { state } from '../state.js';
import {
	TYPE_COLOR_MAP, STATUS_COLOR_MAP, MEDIA_TYPES,
	ICON_MAP, STATUS_ICON_MAP, RATING_LABELS
} from '../constants.js';
import { escapeHtml, safeCreateIcons } from '../dom_utils.js';
import { formatLocalIsoDate } from '../format_utils.js';
import {
	formatMinutes,
	getItemConsumedMinutes,
	getItemTimelineDate,
	getTimeframeStartDate,
	getTimeframeEndDate,
	parseTimelineDate,
	toTimelineIsoDay
} from './stats_calc.js';

const FONT_STACK = "'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

let dataLabelsRegistered = false;
const chartInstances = {
	typeChartContainer: null,
	statusChartContainer: null,
	growthChartContainer: null,
	mediaGrowthChartContainer: null,
	ratingChartContainer: null,
	consumptionGrowthContainer: null,
	consumptionSpreadContainer: null,
	vintageChartContainer: null
};

const hiddenLegendLabels = {
	status: new Set(),
	rating: new Set()
};

function ensureDataLabelsRegistered() {
	if (!dataLabelsRegistered && typeof Chart !== 'undefined' && typeof ChartDataLabels !== 'undefined') {
		Chart.register(ChartDataLabels);
		dataLabelsRegistered = true;
	}
}

function defaultDatalabelsFormatter(value, ctx) {
	const arr = ctx.chart.data.datasets?.[0]?.data || [];
	const sum = arr.reduce((a, b) => a + b, 0);
	if (sum === 0) return '0%';
	return `${Math.round((value * 100) / sum)}%`;
}

function defaultDatalabelsDisplay(ctx) {
	const arr = ctx.chart.data.datasets?.[0]?.data || [];
	const sum = arr.reduce((a, b) => a + b, 0);
	if (sum === 0) return false;
	return (ctx.dataset.data[ctx.dataIndex] / sum) > 0;
}

/**
 * Builds Chart.js options without JSON-cloning so function callbacks stay intact.
 */
function buildChartOptions({
	showLegend = false,
	legendLabels = null,
	datalabelsDisplay = defaultDatalabelsDisplay,
	datalabelsFormatter = defaultDatalabelsFormatter,
	datalabelsFontSize = 12,
	scales = {},
	cutout = 0,
	tooltipCallbacks = undefined
} = {}) {
	return {
		responsive: true,
		maintainAspectRatio: false,
		interaction: { mode: 'index', intersect: false },
		cutout,
		scales,
		layout: { padding: 20 },
		borderWidth: 0,
		hoverOffset: 4,
		plugins: {
			legend: showLegend
				? {
					display: true,
					position: 'bottom',
					labels: legendLabels || {
						padding: 20,
						usePointStyle: true,
						pointStyle: 'circle',
						font: { family: FONT_STACK, size: 11, weight: 600 },
						color: () => (document.documentElement.classList.contains('dark') ? '#e4e4e7' : '#27272a')
					}
				}
				: { display: false },
			tooltip: {
				enabled: false,
				external: externalTooltipHandler,
				...(tooltipCallbacks ? { callbacks: tooltipCallbacks } : {})
			},
			datalabels: {
				color: '#ffffff',
				font: { weight: 'bold', size: datalabelsFontSize, family: FONT_STACK },
				formatter: datalabelsFormatter,
				display: datalabelsDisplay
			}
		}
	};
}

function getTypeColorHex(type) {
	const colors = {
		Anime: '#7c3aed', Manga: '#db2777', Book: '#2563eb', Movie: '#dc2626', Series: '#d97706'
	};
	return colors[type] || '#71717a';
}

function getStatusColorHex(status) {
	const colors = {
		Planning: '#52525b', Watching: '#0284c7', Reading: '#0284c7', 'Reading/Watching': '#0284c7',
		Completed: '#059669', Paused: '#ea580c', 'On Hold': '#ea580c', Dropped: '#dc2626',
		Anticipating: '#c026d3'
	};
	return colors[status] || '#71717a';
}

function getTooltipInfo(label) {
	if (ICON_MAP[label]) {
		const colorMatch = (TYPE_COLOR_MAP[label] || '').match(/text-([a-z]+)-[0-9]+/);
		const baseColor = colorMatch ? colorMatch[1] : 'zinc';
		const hexMap = {
			violet: '#a78bfa', pink: '#f472b6', blue: '#60a5fa', red: '#f87171',
			amber: '#fbbf24', sky: '#38bdf8', fuchsia: '#e879f9', emerald: '#34d399', zinc: '#a1a1aa'
		};
		return { icon: ICON_MAP[label], color: hexMap[baseColor] || '#a1a1aa' };
	}

	if (STATUS_ICON_MAP[label]) {
		const colorMatch = (STATUS_COLOR_MAP[label] || '').match(/text-([a-z]+)-[0-9]+/);
		const baseColor = colorMatch ? colorMatch[1] : 'zinc';
		const hexMap = {
			zinc: '#a1a1aa', sky: '#38bdf8', red: '#f87171',
			orange: '#fb923c', fuchsia: '#e879f9', emerald: '#34d399'
		};
		return { icon: STATUS_ICON_MAP[label], color: hexMap[baseColor] || '#a1a1aa' };
	}

	const ratingValue = Object.keys(RATING_LABELS).find((key) => RATING_LABELS[key] === label);
	if (ratingValue) {
		const hexMap = { 1: '#f87171', 2: '#fbbf24', 3: '#60a5fa', 4: '#34d399' };
		return { icon: 'star', color: hexMap[ratingValue], rating: Number(ratingValue) };
	}

	return { icon: 'info', color: '#a1a1aa' };
}

function getOrCreateTooltip(chart) {
	let tooltipEl = chart.canvas.parentNode.querySelector('div.custom-chart-tooltip');
	if (!tooltipEl) {
		tooltipEl = document.createElement('div');
		tooltipEl.classList.add('custom-chart-tooltip');
		Object.assign(tooltipEl.style, {
			background: 'rgba(24, 24, 27, 0.95)',
			borderRadius: '12px',
			color: 'white',
			opacity: '1',
			pointerEvents: 'none',
			position: 'absolute',
			transform: 'translate(-50%, 0)',
			transition: 'all .1s ease',
			padding: '10px 14px',
			zIndex: '100',
			backdropFilter: 'blur(8px)',
			border: '1px solid rgba(255, 255, 255, 0.1)',
			boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.3)',
			minWidth: '140px',
			whiteSpace: 'nowrap',
			overflow: 'hidden'
		});

		const table = document.createElement('table');
		table.style.margin = '0px';
		table.style.width = '100%';
		tooltipEl.appendChild(table);
		chart.canvas.parentNode.appendChild(tooltipEl);
	}
	return tooltipEl;
}

function externalTooltipHandler(context) {
	const { chart, tooltip } = context;
	const tooltipEl = getOrCreateTooltip(chart);

	if (tooltip.opacity === 0) {
		tooltipEl.style.opacity = '0';
		return;
	}

	if (tooltip.body) {
		const titleLines = tooltip.title || [];
		const tableHead = document.createElement('thead');

		titleLines.forEach((title) => {
			const firstLabel = tooltip.dataPoints[0]?.label;
			if (title === firstLabel && tooltip.dataPoints.length === 1) return;

			const tr = document.createElement('tr');
			tr.style.borderWidth = '0';
			const th = document.createElement('th');
			Object.assign(th.style, {
				borderWidth: '0',
				textAlign: 'left',
				paddingBottom: '6px',
				fontSize: '12px',
				fontWeight: '700',
				color: 'rgba(255,255,255,0.6)',
				textTransform: 'uppercase'
			});
			th.innerText = title;
			tr.appendChild(th);
			tableHead.appendChild(tr);
		});

		const tableBody = document.createElement('tbody');
		const dataPoints = [...tooltip.dataPoints].reverse();

		dataPoints.forEach((dataPoint) => {
			const tr = document.createElement('tr');
			tr.style.backgroundColor = 'transparent';
			tr.style.borderWidth = '0';

			const td = document.createElement('td');
			Object.assign(td.style, {
				borderWidth: '0',
				display: 'flex',
				alignItems: 'center',
				gap: '8px',
				padding: '4px 0'
			});

			let label = dataPoint.dataset.label;
			if (!label || ['Items', 'Total Items', 'Counts', 'Time Spent'].includes(label)) {
				label = dataPoint.label;
			}

			const rawValue = dataPoint.parsed.y !== undefined
				? dataPoint.parsed.y
				: (dataPoint.parsed.r !== undefined ? dataPoint.parsed.r : dataPoint.parsed);
			let value = dataPoint.formattedValue;
			if (chart.canvas.id === 'consumptionGrowthChart' || chart.canvas.id === 'consumptionSpreadChart') {
				value = formatMinutes(rawValue);
			}

			const info = getTooltipInfo(label);
			const iconSpan = document.createElement('span');
			iconSpan.style.display = 'flex';
			iconSpan.style.alignItems = 'center';
			iconSpan.style.justifyContent = 'center';

			if (info.rating) {
				const starSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="${info.color}" stroke="${info.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
				iconSpan.innerHTML = `<div style="display: flex; gap: 1px;">${Array(info.rating).fill(starSvg).join('')}</div>`;
			} else {
				iconSpan.innerHTML = `<span style="display:inline-block;width:10px;height:10px;border-radius:9999px;background:${info.color};box-shadow:0 0 0 2px ${info.color}33;"></span>`;
			}

			const labelSpan = document.createElement('span');
			labelSpan.style.fontSize = '13px';
			labelSpan.style.fontWeight = '500';
			labelSpan.innerText = label;

			const valueSpan = document.createElement('span');
			Object.assign(valueSpan.style, {
				marginLeft: 'auto',
				fontSize: '13px',
				fontWeight: '700',
				color: info.color
			});
			valueSpan.innerText = value;

			td.appendChild(iconSpan);
			td.appendChild(labelSpan);
			td.appendChild(valueSpan);
			tr.appendChild(td);
			tableBody.appendChild(tr);
		});

		if (dataPoints.length > 1) {
			const totalMins = dataPoints.reduce(
				(sum, dp) => sum + (
					dp.parsed.y !== undefined
						? dp.parsed.y
						: (dp.parsed.r !== undefined ? dp.parsed.r : Number(dp.parsed) || 0)
				),
				0
			);
			const tr = document.createElement('tr');
			tr.style.borderTop = '1px solid rgba(255, 255, 255, 0.15)';
			tr.style.marginTop = '4px';

			const td = document.createElement('td');
			Object.assign(td.style, { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 0 2px 0' });

			const iconSpan = document.createElement('span');
			iconSpan.innerHTML = '<span style="font-size:12px;font-weight:700;color:#a1a1aa;">&Sigma;</span>';

			const labelSpan = document.createElement('span');
			Object.assign(labelSpan.style, { fontSize: '13px', fontWeight: '700', color: '#e4e4e7' });
			labelSpan.innerText = 'TOTAL';

			const valueSpan = document.createElement('span');
			Object.assign(valueSpan.style, { marginLeft: 'auto', fontSize: '13px', fontWeight: '800', color: '#ffffff' });
			valueSpan.innerText = (chart.canvas.id === 'consumptionGrowthChart' || chart.canvas.id === 'consumptionSpreadChart')
				? formatMinutes(totalMins)
				: String(totalMins);

			td.appendChild(iconSpan);
			td.appendChild(labelSpan);
			td.appendChild(valueSpan);
			tr.appendChild(td);
			tableBody.appendChild(tr);
		}

		const tableFoot = document.createElement('tfoot');
		(tooltip.footer || []).forEach((footer) => {
			const tr = document.createElement('tr');
			tr.style.borderWidth = '0';
			const td = document.createElement('td');
			Object.assign(td.style, {
				borderWidth: '0',
				paddingTop: '8px',
				marginTop: '4px',
				borderTop: '1px solid rgba(255,255,255,0.1)',
				fontSize: '12px',
				fontWeight: '700',
				color: 'rgba(255,255,255,0.8)'
			});
			td.innerText = footer;
			tr.appendChild(td);
			tableFoot.appendChild(tr);
		});

		const tableRoot = tooltipEl.querySelector('table');
		while (tableRoot.firstChild) tableRoot.firstChild.remove();
		tableRoot.appendChild(tableHead);
		tableRoot.appendChild(tableBody);
		tableRoot.appendChild(tableFoot);
	}

	const { offsetLeft: positionX, offsetTop: positionY } = chart.canvas;
	tooltipEl.style.opacity = '1';

	const chartWidth = chart.width;
	const tooltipWidth = tooltipEl.offsetWidth || 160;
	const x = tooltip.caretX;
	const offset = 30;

	if (x + offset + tooltipWidth > chartWidth) {
		tooltipEl.style.left = `${positionX + x - offset}px`;
		tooltipEl.style.transform = 'translate(-100%, -50%)';
	} else {
		tooltipEl.style.left = `${positionX + x + offset}px`;
		tooltipEl.style.transform = 'translate(0, -50%)';
	}
	tooltipEl.style.top = `${positionY + tooltip.caretY}px`;
}

function getScales(chartType) {
	const isDark = document.documentElement.classList.contains('dark');
	const gridColor = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)';
	const textColor = isDark ? '#a1a1aa' : '#71717a';

	if (chartType === 'bar') {
		return {
			x: { grid: { display: false }, ticks: { color: textColor, font: { size: 10, weight: 'bold' } } },
			y: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: textColor, font: { size: 10 } } }
		};
	}
	if (chartType === 'polarArea') {
		return {
			r: { grid: { color: gridColor }, angleLines: { color: gridColor }, ticks: { display: false } }
		};
	}
	return {};
}

function renderCustomHTMLLegend(containerId, labels, colors, icons, values, isRating = false, chartName = null) {
	const container = document.getElementById(containerId);
	if (!container) return;

	const ratingStarMap = { Bad: 1, Ok: 2, Good: 3, Masterpiece: 4 };

	container.innerHTML = labels.map((label, i) => {
		const color = colors[i];
		const value = values[i];
		if (value === 0) return '';

		let iconHtml = '';
		if (isRating) {
			const count = ratingStarMap[label] || 0;
			iconHtml = `<div class="flex gap-0.5">${Array(count).fill('<i data-lucide="star" class="w-3 h-3 fill-current"></i>').join('')}</div>`;
		} else {
			const icon = (icons && icons[i]) || 'circle';
			iconHtml = `<i data-lucide="${icon}" class="w-3.5 h-3.5"></i>`;
		}

		const clickHandler = chartName ? `onclick="window.toggleStatsLegend('${chartName}', ${i}, this)"` : '';
		let cursorClass = chartName ? 'cursor-pointer hover:opacity-80' : 'cursor-default';
		if (chartName && hiddenLegendLabels[chartName]?.has(label)) {
			cursorClass += ' opacity-40 line-through grayscale';
		}

		return `
			<div ${clickHandler} class="flex items-center gap-2 px-3 py-1.5 rounded-full bg-zinc-100/50 dark:bg-zinc-800/30 border border-zinc-200/50 dark:border-zinc-700/30 transition-all hover:scale-105 select-none ${cursorClass}" style="color: ${color}">
				${iconHtml}
				<span class="text-[10px] font-black uppercase tracking-wider">${escapeHtml(label)}</span>
				<span class="text-[10px] font-bold opacity-60 ml-0.5">${escapeHtml(value)}</span>
			</div>
		`;
	}).join('');

	safeCreateIcons(container);
}

function applyHiddenState(chartInstance, chartName) {
	if (!chartInstance?.data?.labels) return;
	const hiddenSet = hiddenLegendLabels[chartName];
	if (!hiddenSet) return;

	chartInstance.data.labels.forEach((label, index) => {
		if (hiddenSet.has(label)) {
			chartInstance.toggleDataVisibility(index);
		}
	});
	chartInstance.update();
}

export function toggleStatsLegend(chartName, index, element) {
	const instance = chartName === 'status'
		? chartInstances.statusChartContainer
		: (chartName === 'rating' ? chartInstances.ratingChartContainer : null);
	if (!instance) return;

	instance.toggleDataVisibility(index);
	instance.update();

	element.classList.toggle('opacity-40');
	element.classList.toggle('line-through');
	element.classList.toggle('grayscale');

	const label = instance.data.labels[index];
	const set = hiddenLegendLabels[chartName];
	if (label && set) {
		if (set.has(label)) set.delete(label);
		else set.add(label);
	}
}

export function resizeChartInContainer(containerId) {
	const instance = chartInstances[containerId];
	if (instance) {
		instance.resize();
		instance.update('none');
	}
}

function destroyChart(key) {
	if (chartInstances[key]) {
		chartInstances[key].destroy();
		chartInstances[key] = null;
	}
}

/**
 * Renders Type and Status distribution charts.
 */
export function renderDistributionCharts(stats) {
	ensureDataLabelsRegistered();
	const typeCtx = document.getElementById('typeChart');
	const statusCtx = document.getElementById('statusChart');
	if (!typeCtx || !statusCtx) return;

	const chartTypes = state.statsChartTypes || {};
	const typeChartType = chartTypes.typeChart || 'doughnut';
	const statusChartType = chartTypes.statusChart || 'doughnut';

	// Type Chart
	const typeLabels = Object.keys(stats.typeCounts).sort();
	const typeData = typeLabels.map((l) => stats.typeCounts[l]);
	const typeColors = typeLabels.map((l) => getTypeColorHex(l));

	destroyChart('typeChartContainer');
	chartInstances.typeChartContainer = new Chart(typeCtx, {
		type: typeChartType,
		data: {
			labels: typeLabels,
			datasets: [{ data: typeData, backgroundColor: typeColors, borderWidth: 0, borderRadius: 5, spacing: 2 }]
		},
		options: buildChartOptions({
			cutout: typeChartType === 'doughnut' ? '60%' : 0,
			scales: getScales(typeChartType),
			datalabelsDisplay: () => ['doughnut', 'pie', 'polarArea'].includes(typeChartType)
		})
	});

	// Status Chart (uses canonical 'On Hold')
	const statusOrder = ['Completed', 'Reading/Watching', 'Planning', 'On Hold', 'Dropped', 'Anticipating'];
	const rawStatusLabels = Object.keys(stats.statusCounts).sort((a, b) => {
		const idxA = statusOrder.indexOf(a);
		const idxB = statusOrder.indexOf(b);
		return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
	});
	const statusData = rawStatusLabels.map((l) => stats.statusCounts[l]);
	const statusColors = rawStatusLabels.map((l) => getStatusColorHex(l));
	const statusIcons = rawStatusLabels.map((l) => STATUS_ICON_MAP[l] || 'circle');

	destroyChart('statusChartContainer');
	chartInstances.statusChartContainer = new Chart(statusCtx, {
		type: statusChartType,
		data: {
			labels: rawStatusLabels,
			datasets: [{ data: statusData, backgroundColor: statusColors, borderWidth: 0, borderRadius: 5, spacing: 2 }]
		},
		options: buildChartOptions({
			cutout: statusChartType === 'doughnut' ? '60%' : 0,
			scales: getScales(statusChartType),
			datalabelsDisplay: () => ['doughnut', 'pie', 'polarArea'].includes(statusChartType)
		})
	});

	applyHiddenState(chartInstances.statusChartContainer, 'status');
	renderCustomHTMLLegend('statusLegend', rawStatusLabels, statusColors, statusIcons, statusData, false, 'status');
}

/**
 * Renders overall library cumulative growth using pre-timeframe baselines from stats.baseItems.
 */
export function renderGrowthChart(stats) {
	ensureDataLabelsRegistered();
	const ctx = document.getElementById('growthChart');
	if (!ctx) return;

	const growthChartType = state.statsChartTypes?.growthChart || 'line';
	destroyChart('growthChartContainer');

	const itemsWithDates = (stats.baseItems || [])
		.filter((i) => getItemTimelineDate(i))
		.sort((a, b) => (parseTimelineDate(getItemTimelineDate(a)) || 0) - (parseTimelineDate(getItemTimelineDate(b)) || 0));

	if (itemsWithDates.length === 0) return;

	const startDate = getTimeframeStartDate(state.activeTimeframe);
	const endDate = getTimeframeEndDate(state.activeTimeframe);

	let cumulative = 0;
	const labels = [];
	const data = [];

	let windowItems = itemsWithDates;
	if (startDate) {
		const startIso = formatLocalIsoDate(startDate);
		cumulative = itemsWithDates.filter((i) => {
			const d = parseTimelineDate(getItemTimelineDate(i));
			return d && d < startDate;
		}).length;

		windowItems = itemsWithDates.filter((i) => {
			const d = parseTimelineDate(getItemTimelineDate(i));
			if (!d || d < startDate) return false;
			if (endDate && d > endDate) return false;
			return true;
		});

		const firstIso = windowItems.length > 0 ? toTimelineIsoDay(getItemTimelineDate(windowItems[0])) : null;
		if (firstIso !== startIso) {
			labels.push(startIso);
			data.push(cumulative);
		}
	}

	const dayMap = new Map();
	windowItems.forEach((item) => {
		const dayKey = toTimelineIsoDay(getItemTimelineDate(item));
		if (dayKey) dayMap.set(dayKey, (dayMap.get(dayKey) || 0) + 1);
	});

	Array.from(dayMap.keys()).sort().forEach((date) => {
		cumulative += dayMap.get(date);
		labels.push(date);
		data.push(cumulative);
	});

	const isDark = document.documentElement.classList.contains('dark');
	const accentColor = isDark ? '#fbbf24' : '#f59e0b';
	const fillColor = isDark ? 'rgba(251, 191, 36, 0.1)' : 'rgba(245, 158, 11, 0.1)';

	chartInstances.growthChartContainer = new Chart(ctx, {
		type: growthChartType,
		data: {
			labels,
			datasets: [{
				label: 'Total Items',
				data,
				borderColor: accentColor,
				backgroundColor: fillColor,
				borderWidth: 2,
				fill: true,
				tension: 0.4,
				pointRadius: 0,
				pointHoverRadius: 4
			}]
		},
		options: buildChartOptions({
			datalabelsDisplay: false,
			scales: {
				x: {
					grid: { display: false },
					ticks: { color: isDark ? '#a1a1aa' : '#71717a', font: { size: 10 }, maxRotation: 45, autoSkip: true, maxTicksLimit: 10 }
				},
				y: {
					beginAtZero: true,
					grid: { color: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)', borderDash: [5, 5] },
					ticks: { color: isDark ? '#a1a1aa' : '#71717a', font: { family: FONT_STACK, size: 10 } }
				}
			}
		})
	});
}

/**
 * Renders cumulative growth broken down by media type with accurate pre-timeframe baselines.
 */
export function renderMediaGrowthChart(stats, activeMediaTypes) {
	ensureDataLabelsRegistered();
	const ctx = document.getElementById('mediaGrowthChart');
	if (!ctx) return;

	const mediaGrowthChartType = state.statsChartTypes?.mediaGrowthChart || 'line';
	const mediaGrowthMode = state.statsChartTypes?.mediaGrowthMode || 'stacked';
	destroyChart('mediaGrowthChartContainer');

	const allBaseItems = (stats.baseItems || [])
		.filter((i) => getItemTimelineDate(i))
		.sort((a, b) => (parseTimelineDate(getItemTimelineDate(a)) || 0) - (parseTimelineDate(getItemTimelineDate(b)) || 0));

	if (allBaseItems.length === 0) return;

	const startDate = getTimeframeStartDate(state.activeTimeframe);
	const endDate = getTimeframeEndDate(state.activeTimeframe);
	const startIso = startDate ? formatLocalIsoDate(startDate) : null;

	const windowItems = startDate
		? allBaseItems.filter((i) => {
			const d = parseTimelineDate(getItemTimelineDate(i));
			if (!d || d < startDate) return false;
			if (endDate && d > endDate) return false;
			return true;
		})
		: allBaseItems;

	const dates = new Set();
	windowItems.forEach((item) => {
		const dayKey = toTimelineIsoDay(getItemTimelineDate(item));
		if (dayKey) dates.add(dayKey);
	});
	if (startIso) dates.add(startIso);

	const sortedDates = Array.from(dates).sort();
	const typeData = {};
	MEDIA_TYPES.forEach((type) => {
		const baselineCount = startDate
			? allBaseItems.filter((i) => i.type === type && (parseTimelineDate(getItemTimelineDate(i)) || Infinity) < startDate).length
			: 0;
		typeData[type] = { counts: {}, cumulative: [], baselineCount };
	});

	windowItems.forEach((item) => {
		const dayKey = toTimelineIsoDay(getItemTimelineDate(item));
		if (dayKey && typeData[item.type]) {
			typeData[item.type].counts[dayKey] = (typeData[item.type].counts[dayKey] || 0) + 1;
		}
	});

	sortedDates.forEach((date) => {
		MEDIA_TYPES.forEach((type) => {
			const td = typeData[type];
			const dayCount = td.counts[date] || 0;
			if (td.cumulative.length === 0 && startIso && date === startIso) {
				td.cumulative.push(td.baselineCount + dayCount);
			} else {
				const prevTotal = td.cumulative.length > 0 ? td.cumulative[td.cumulative.length - 1] : td.baselineCount;
				td.cumulative.push(prevTotal + dayCount);
			}
		});
	});

	let displayDates = [...sortedDates];
	if (mediaGrowthMode === 'separate' && displayDates.length > 10) {
		const lastIdx = displayDates.length - 1;
		const keepIdx = (_, i) => i % 2 === 0 || i === lastIdx;
		displayDates = displayDates.filter(keepIdx);
		MEDIA_TYPES.forEach((type) => {
			typeData[type].cumulative = typeData[type].cumulative.filter(keepIdx);
		});
	}

	const isLine = mediaGrowthChartType === 'line';
	const datasets = MEDIA_TYPES.map((type) => {
		const color = getTypeColorHex(type);
		return {
			label: type,
			data: typeData[type].cumulative,
			borderColor: color,
			backgroundColor: isLine ? `${color}22` : color,
			borderWidth: isLine ? 2 : 0,
			fill: true,
			tension: 0.4,
			pointRadius: 0,
			pointHoverRadius: 4,
			stack: mediaGrowthMode === 'stacked' ? 'mediaStack' : undefined
		};
	}).filter((ds) => activeMediaTypes.includes(ds.label));

	const isDark = document.documentElement.classList.contains('dark');
	chartInstances.mediaGrowthChartContainer = new Chart(ctx, {
		type: mediaGrowthChartType,
		data: { labels: displayDates, datasets },
		options: buildChartOptions({
			datalabelsDisplay: false,
			scales: {
				x: {
					grid: { display: false },
					ticks: { color: isDark ? '#a1a1aa' : '#71717a', font: { size: 10 }, maxRotation: 45, autoSkip: true, maxTicksLimit: 10 }
				},
				y: {
					stacked: mediaGrowthMode === 'stacked',
					beginAtZero: true,
					grid: { color: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.1)', borderDash: [5, 5] },
					ticks: { color: isDark ? '#a1a1aa' : '#71717a', font: { family: FONT_STACK, size: 10 }, callback: (v) => Math.abs(v) }
				}
			}
		})
	});
}

export function renderRatingChart(stats) {
	ensureDataLabelsRegistered();
	const ctx = document.getElementById('ratingChart');
	if (!ctx) return;

	const ratingChartType = state.statsChartTypes?.ratingChart || 'doughnut';
	const rawLabels = ['Bad', 'Ok', 'Good', 'Masterpiece'];
	const data = rawLabels.map((l) => stats.ratingCounts[l]);

	destroyChart('ratingChartContainer');

	const isDark = document.documentElement.classList.contains('dark');
	const ratingColors = [
		isDark ? '#ef4444' : '#dc2626',
		isDark ? '#f59e0b' : '#d97706',
		isDark ? '#3b82f6' : '#2563eb',
		isDark ? '#10b981' : '#059669'
	];

	chartInstances.ratingChartContainer = new Chart(ctx, {
		type: ratingChartType,
		data: {
			labels: rawLabels,
			datasets: [{ label: 'Items', data, backgroundColor: ratingColors, borderRadius: 4, borderSkipped: false }]
		},
		options: buildChartOptions({
			cutout: ratingChartType === 'doughnut' ? '60%' : 0,
			scales: getScales(ratingChartType),
			datalabelsDisplay: (dCtx) => dCtx.dataset.data[dCtx.dataIndex] > 0
		})
	});

	applyHiddenState(chartInstances.ratingChartContainer, 'rating');
	renderCustomHTMLLegend('ratingLegend', rawLabels, ratingColors, [], data, true, 'rating');
}

export function renderConsumptionGrowthChart(stats, activeMediaTypes) {
	ensureDataLabelsRegistered();
	const ctx = document.getElementById('consumptionGrowthChart');
	if (!ctx) return;

	const chartType = state.statsChartTypes?.consumptionGrowthChart || 'line';
	const consumptionGrowthMode = state.statsChartTypes?.consumptionGrowthMode || 'stacked';
	destroyChart('consumptionGrowthContainer');

	const allBaseItems = (stats.baseItems || [])
		.filter((i) => getItemTimelineDate(i))
		.sort((a, b) => (parseTimelineDate(getItemTimelineDate(a)) || 0) - (parseTimelineDate(getItemTimelineDate(b)) || 0));

	if (allBaseItems.length === 0) return;

	const startDate = getTimeframeStartDate(state.activeTimeframe);
	const endDate = getTimeframeEndDate(state.activeTimeframe);
	const startIsoStr = startDate ? formatLocalIsoDate(startDate) : null;

	const windowItems = startDate
		? allBaseItems.filter((i) => {
			const d = parseTimelineDate(getItemTimelineDate(i));
			if (!d || d < startDate) return false;
			if (endDate && d > endDate) return false;
			return true;
		})
		: allBaseItems;

	const dates = new Set();
	windowItems.forEach((item) => {
		const dayKey = toTimelineIsoDay(getItemTimelineDate(item));
		if (dayKey) dates.add(dayKey);
	});
	if (startIsoStr) dates.add(startIsoStr);

	const sortedDates = Array.from(dates).sort();
	const typeData = {};
	MEDIA_TYPES.forEach((type) => {
		const baselineMins = startDate
			? allBaseItems
				.filter((i) => i.type === type && (parseTimelineDate(getItemTimelineDate(i)) || Infinity) < startDate)
				.reduce((sum, i) => sum + getItemConsumedMinutes(i, state.statsStrictTrackingMomentum), 0)
			: 0;
		typeData[type] = { counts: {}, cumulative: [], baselineMins };
	});

	windowItems.forEach((item) => {
		const dayKey = toTimelineIsoDay(getItemTimelineDate(item));
		const mins = getItemConsumedMinutes(item, state.statsStrictTrackingMomentum);
		if (dayKey && typeData[item.type] && mins > 0) {
			typeData[item.type].counts[dayKey] = (typeData[item.type].counts[dayKey] || 0) + mins;
		}
	});

	sortedDates.forEach((date) => {
		MEDIA_TYPES.forEach((type) => {
			const td = typeData[type];
			const dayMins = td.counts[date] || 0;
			if (td.cumulative.length === 0 && startIsoStr && date === startIsoStr) {
				td.cumulative.push(td.baselineMins + dayMins);
			} else {
				const prevTotal = td.cumulative.length > 0 ? td.cumulative[td.cumulative.length - 1] : td.baselineMins;
				td.cumulative.push(prevTotal + dayMins);
			}
		});
	});

	let displayDates = [...sortedDates];
	if (consumptionGrowthMode === 'separate' && displayDates.length > 10) {
		const lastIdx = displayDates.length - 1;
		const keepIdx = (_, i) => i % 2 === 0 || i === lastIdx;
		displayDates = displayDates.filter(keepIdx);
		MEDIA_TYPES.forEach((type) => {
			typeData[type].cumulative = typeData[type].cumulative.filter(keepIdx);
		});
	}

	const isDark = document.documentElement.classList.contains('dark');
	const isLine = chartType === 'line';
	const datasets = MEDIA_TYPES.map((type) => {
		const color = getTypeColorHex(type);
		return {
			label: type,
			data: typeData[type].cumulative,
			borderColor: color,
			backgroundColor: isLine ? `${color}22` : color,
			fill: true,
			tension: 0.4,
			pointRadius: 0,
			borderWidth: isLine ? 2 : 0,
			stack: consumptionGrowthMode === 'stacked' ? 'consumptionStack' : undefined
		};
	}).filter((ds) => activeMediaTypes.includes(ds.label));

	chartInstances.consumptionGrowthContainer = new Chart(ctx, {
		type: chartType,
		data: { labels: displayDates, datasets },
		options: buildChartOptions({
			datalabelsDisplay: false,
			scales: {
				x: {
					grid: { display: false },
					ticks: { color: isDark ? '#71717a' : '#a1a1aa', font: { size: 10 }, maxRotation: 45, autoSkip: true, maxTicksLimit: 10 }
				},
				y: {
					beginAtZero: true,
					stacked: consumptionGrowthMode === 'stacked',
					grid: { color: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' },
					ticks: { color: isDark ? '#71717a' : '#a1a1aa', font: { size: 10 }, callback: (v) => formatMinutes(v) }
				}
			}
		})
	});
}

export function renderConsumptionSpreadChart(stats) {
	ensureDataLabelsRegistered();
	const ctx = document.getElementById('consumptionSpreadChart');
	if (!ctx) return;

	const chartType = state.statsChartTypes?.consumptionSpreadChart || 'doughnut';
	const existingChart = typeof Chart !== 'undefined' ? Chart.getChart(ctx) : null;
	if (existingChart) existingChart.destroy();
	chartInstances.consumptionSpreadContainer = null;

	const consumedData = state.statsStrictTrackingSpread ? stats.consumedByTypeStrict : stats.consumedByType;
	const labels = Object.keys(consumedData).sort();
	const data = labels.map((l) => consumedData[l]);
	const isDark = document.documentElement.classList.contains('dark');
	const colors = labels.map((l) => {
		const base = TYPE_COLOR_MAP[l] || '';
		if (base.includes('violet')) return isDark ? '#8b5cf6' : '#7c3aed';
		if (base.includes('pink')) return isDark ? '#ec4899' : '#db2777';
		if (base.includes('blue')) return isDark ? '#3b82f6' : '#2563eb';
		if (base.includes('red')) return isDark ? '#ef4444' : '#dc2626';
		if (base.includes('amber')) return isDark ? '#f59e0b' : '#d97706';
		return '#71717a';
	});

	chartInstances.consumptionSpreadContainer = new Chart(ctx, {
		type: chartType,
		data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 0 }] },
		options: buildChartOptions({
			cutout: chartType === 'doughnut' ? '70%' : 0,
			scales: getScales(chartType),
			datalabelsDisplay: () => ['doughnut', 'pie', 'polarArea'].includes(chartType),
			tooltipCallbacks: { label: (tCtx) => `${tCtx.label}: ${formatMinutes(tCtx.parsed)}` }
		})
	});

	const legendContainer = document.getElementById('consumptionSpreadLegend');
	if (legendContainer) legendContainer.innerHTML = '';
}

function extractReleaseYear(releaseDate) {
	if (!releaseDate || typeof releaseDate !== 'string') return null;
	const yearMatch = releaseDate.trim().match(/^(\d{4})/);
	if (yearMatch) {
		const y = parseInt(yearMatch[1], 10);
		return Number.isNaN(y) ? null : y;
	}
	const parsed = parseTimelineDate(releaseDate);
	if (!parsed || Number.isNaN(parsed.getTime())) return null;
	return parsed.getFullYear();
}

export function renderVintageChart(stats, activeMediaTypes) {
	ensureDataLabelsRegistered();
	const ctx = document.getElementById('vintageChart');
	if (!ctx) return;

	const chartType = state.statsChartTypes?.vintageChart || 'bar';
	const vintageMode = state.statsChartTypes?.vintageMode || 'stacked';
	destroyChart('vintageChartContainer');

	const isDark = document.documentElement.classList.contains('dark');
	const isBar = chartType === 'bar';
	const isLine = chartType === 'line';
	const isDoughnut = chartType === 'doughnut';
	const isPie = chartType === 'pie';
	const isPolarArea = chartType === 'polarArea';

	const modeToggle = document.getElementById('vintageModeToggle');
	if (modeToggle) {
		modeToggle.classList.toggle('hidden', isDoughnut || isPie || isPolarArea);
	}

	const validYears = stats.filteredItems
		.map((i) => extractReleaseYear(i.releaseDate))
		.filter((y) => y !== null);

	const currentYear = new Date().getFullYear();
	const maxObservedYear = validYears.length > 0 ? Math.max(...validYears) : currentYear;
	const upperBoundYear = Math.max(currentYear, maxObservedYear);

	const labels = [];
	let bucketSize = 5;
	if (isLine) bucketSize = 1;
	else if (isBar && vintageMode === 'separate') bucketSize = 10;

	if (bucketSize === 1) {
		const minYear = validYears.length > 0 ? Math.min(...validYears) : 2000;
		for (let y = minYear; y <= upperBoundYear; y++) {
			labels.push(y);
		}
	} else {
		labels.push('< 1990');
		for (let y = 1990; y <= upperBoundYear; y += bucketSize) {
			const endYear = Math.min(y + bucketSize - 1, upperBoundYear);
			labels.push(bucketSize === 10 ? `${y}s` : `${y}-${endYear}`);
		}
	}

	const typeData = {};
	MEDIA_TYPES.forEach((type) => { typeData[type] = Array(labels.length).fill(0); });

	stats.filteredItems.forEach((item) => {
		const year = extractReleaseYear(item.releaseDate);
		if (year === null) return;

		const idx = bucketSize === 1
			? labels.indexOf(year)
			: (year < 1990 ? 0 : 1 + Math.floor((year - 1990) / bucketSize));

		if (typeData[item.type] && idx >= 0 && idx < labels.length) {
			typeData[item.type][idx]++;
		}
	});

	const isMultiDataset = isBar || isLine;
	let datasets = [];

	if (isMultiDataset) {
		datasets = MEDIA_TYPES.map((type) => {
			const color = getTypeColorHex(type);
			return {
				label: type,
				data: typeData[type],
				backgroundColor: isLine ? `${color}22` : color,
				borderColor: color,
				borderWidth: isLine ? 2 : 0,
				borderRadius: isBar ? 4 : 0,
				fill: isLine,
				tension: 0.4,
				pointRadius: 0,
				stack: vintageMode === 'stacked' ? 'vintageStack' : undefined
			};
		}).filter((ds) => activeMediaTypes.includes(ds.label));
	} else {
		const totals = Array(labels.length).fill(0);
		MEDIA_TYPES.forEach((type) => {
			if (activeMediaTypes.includes(type)) {
				typeData[type].forEach((v, i) => { totals[i] += v; });
			}
		});
		datasets = [{
			label: 'Items',
			data: totals,
			backgroundColor: ['#7c3aed', '#db2777', '#2563eb', '#dc2626', '#d97706', '#059669', '#d946ef', '#10b981', '#f59e0b', '#6366f1', '#a855f7'],
			borderWidth: 1,
			borderColor: isDark ? '#18181b' : '#ffffff'
		}];
	}

	chartInstances.vintageChartContainer = new Chart(ctx, {
		type: isPolarArea ? 'polarArea' : (isPie || isDoughnut ? 'doughnut' : (isLine ? 'line' : 'bar')),
		data: { labels, datasets },
		options: buildChartOptions({
			cutout: isDoughnut ? '75%' : 0,
			showLegend: !isMultiDataset,
			legendLabels: {
				color: isDark ? '#a1a1aa' : '#71717a',
				usePointStyle: true,
				pointStyle: 'circle',
				padding: 15,
				font: { size: 11 }
			},
			datalabelsDisplay: !isMultiDataset,
			datalabelsFontSize: 10,
			scales: isMultiDataset
				? {
					x: { grid: { display: false }, ticks: { color: isDark ? '#a1a1aa' : '#71717a', font: { size: 10 }, maxTicksLimit: isLine ? 15 : undefined } },
					y: {
						stacked: vintageMode === 'stacked',
						beginAtZero: true,
						grid: { color: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)', borderDash: [5, 5] },
						ticks: { color: isDark ? '#a1a1aa' : '#71717a', font: { size: 10 } }
					}
				}
				: (isPolarArea
					? { r: { ticks: { backdropColor: 'transparent', color: isDark ? '#a1a1aa' : '#71717a' }, grid: { color: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)' } } }
					: undefined)
		})
	});
}
