import { describe, expect, it } from 'vitest';
import {
  formatDisplayDate,
  formatDuration,
  formatLocalIsoDate,
  formatMissedReleases,
  parseLocalDate,
  renderTechStatsBar
} from '../../app/static/js/format_utils.js';

describe('format_utils', () => {
  describe('formatMissedReleases', () => {
    it('handles singular and plural counts', () => {
      expect(formatMissedReleases(1)).toBe('You have 1 missed release.');
      expect(formatMissedReleases(12)).toBe('You have 12 missed releases.');
    });
  });

  describe('formatDuration', () => {
    it('formats minutes into concise hours and minutes', () => {
      expect(formatDuration(0)).toBe('');
      expect(formatDuration(-10)).toBe('');
      expect(formatDuration(45)).toBe('45m');
      expect(formatDuration(120)).toBe('2h');
      expect(formatDuration(135)).toBe('2h 15m');
    });
  });

  describe('parseLocalDate / formatLocalIsoDate', () => {
    it('round-trips YYYY-MM-DD in local time without UTC shift', () => {
      const parsed = parseLocalDate('2026-03-15');
      expect(parsed).not.toBeNull();
      expect(parsed.getFullYear()).toBe(2026);
      expect(parsed.getMonth()).toBe(2);
      expect(parsed.getDate()).toBe(15);
      expect(formatLocalIsoDate(parsed)).toBe('2026-03-15');
    });

    it('returns null for invalid or empty inputs', () => {
      expect(parseLocalDate('')).toBeNull();
      expect(parseLocalDate('not-a-date')).toBeNull();
      expect(parseLocalDate('2026-03')).toBeNull();
    });
  });

  describe('formatDisplayDate', () => {
    it('respects year, month, and day precision', () => {
      expect(formatDisplayDate('2026-03-15', undefined, 'year')).toBe('2026');
      expect(formatDisplayDate('2026-03-15', undefined, 'month')).toBe('Mar 2026');
      const full = formatDisplayDate('2026-03-15', { year: 'numeric', month: 'short', day: 'numeric' }, 'day');
      expect(full).toContain('2026');
      expect(full).toContain('Mar');
      expect(full).toContain('15');
    });
  });

  describe('renderTechStatsBar', () => {
    it('multiplies episodes by avgDurationMinutes for episodic media types', () => {
      const animeHtml = renderTechStatsBar({
        type: 'Anime',
        episodeCount: 12,
        avgDurationMinutes: 24
      });
      expect(animeHtml).toContain('12 eps');
      expect(animeHtml).toContain('24m/ep (4h 48m)');

      const podcastHtml = renderTechStatsBar({
        type: 'Podcast',
        episodeCount: 4,
        avgDurationMinutes: 30
      });
      expect(podcastHtml).toContain('30m/ep (2h)');
    });

    it('uses avgDurationMinutes directly for playtime and movie types', () => {
      for (const type of ['Movie', 'Game', 'Visual Novel', 'Board Game']) {
        const html = renderTechStatsBar({ type, avgDurationMinutes: 120 });
        expect(html).toContain('2h');
        expect(html).not.toContain('/ep');
      }
    });

    it('renders Audiobook parts, chapters, and total duration without /ep', () => {
      const html = renderTechStatsBar({
        type: 'Audiobook',
        volumeCount: 2,
        chapterCount: 24,
        avgDurationMinutes: 750
      });
      expect(html).toContain('2 parts');
      expect(html).toContain('24 ch');
      expect(html).toContain('12h 30m');
      expect(html).not.toContain('/ep');
    });

    it('respects isFieldVisibleFn', () => {
      const html = renderTechStatsBar(
        { type: 'Movie', avgDurationMinutes: 95 },
        (field) => field !== 'technical_stats'
      );
      expect(html).toBe('');
    });
  });
});
