import { describe, expect, it } from 'vitest';
import {
  formatMinutes,
  getItemConsumedMinutes,
  getItemTimelineDate,
  parseProgressValue
} from '../../app/static/js/stats/stats_calc.js';

describe('stats_calc', () => {
  describe('getItemTimelineDate', () => {
    const dates = {
      createdAt: '2025-01-01T10:00:00',
      lastActivityAt: '2025-03-01T10:00:00',
      updatedAt: '2026-12-31T10:00:00'
    };

    it('ignores later metadata edits when the last activity is known', () => {
      expect(getItemTimelineDate({ ...dates, status: 'Dropped' })).toBe(dates.lastActivityAt);
    });

    it('prefers the completion date and falls back to updatedAt, then createdAt', () => {
      expect(getItemTimelineDate({ ...dates, status: 'Completed', completedAt: '2025-02-01' })).toBe('2025-02-01');
      expect(getItemTimelineDate({ ...dates, lastActivityAt: null, status: 'Planning' })).toBe(dates.updatedAt);
      expect(getItemTimelineDate({ createdAt: dates.createdAt })).toBe(dates.createdAt);
      expect(getItemTimelineDate({})).toBeNull();
    });
  });

  describe('parseProgressValue', () => {
    it('parses fractions, prefixed counts, and ignores years', () => {
      expect(parseProgressValue('12/24')).toBe(12);
      expect(parseProgressValue('Ep 15')).toBe(15);
      expect(parseProgressValue('Ch. 42')).toBe(42);
      expect(parseProgressValue('Vol 3 Ch 18')).toBe(18);
      expect(parseProgressValue('2024 Ep 5')).toBe(5);
      expect(parseProgressValue('Started 2024')).toBe(0);
      expect(parseProgressValue('')).toBe(0);
    });
  });

  describe('formatMinutes', () => {
    it('formats durations concisely with at most two units', () => {
      expect(formatMinutes(0)).toBe('0m');
      expect(formatMinutes(45)).toBe('45m');
      expect(formatMinutes(125)).toBe('2h 5m');
      expect(formatMinutes(1500)).toBe('1d 1h');
    });
  });

  describe('getItemConsumedMinutes', () => {
    it('computes episodic completed and in-progress durations with reread multiplier', () => {
      expect(
        getItemConsumedMinutes({
          type: 'Anime',
          status: 'Completed',
          episodeCount: 12,
          avgDurationMinutes: 24,
          rereadCount: 1
        })
      ).toBe(576);

      expect(
        getItemConsumedMinutes({
          type: 'Series',
          status: 'Reading/Watching',
          progress: 'Ep 5',
          episodeCount: 10,
          avgDurationMinutes: 40
        })
      ).toBe(200);
    });

    it('returns 0 in strict mode when required explicit metrics are missing', () => {
      expect(
        getItemConsumedMinutes(
          { type: 'Anime', status: 'Completed', episodeCount: 12 },
          true
        )
      ).toBe(0);
      expect(
        getItemConsumedMinutes(
          { type: 'Manga', status: 'Completed' },
          true
        )
      ).toBe(0);
      expect(
        getItemConsumedMinutes(
          { type: 'Manga', status: 'Completed', chapterCount: 20 },
          true
        )
      ).toBe(100);
    });

    it('uses explicit duration for Game, Visual Novel, and Board Game', () => {
      expect(
        getItemConsumedMinutes({
          type: 'Game',
          status: 'Completed',
          avgDurationMinutes: 600,
          rereadCount: 1
        })
      ).toBe(1200);
      expect(
        getItemConsumedMinutes(
          { type: 'Visual Novel', status: 'Completed' },
          true
        )
      ).toBe(0);
    });

    it('calculates Audiobook minutes from explicit duration and chapter progress', () => {
      expect(
        getItemConsumedMinutes({
          type: 'Audiobook',
          status: 'Completed',
          avgDurationMinutes: 600,
          rereadCount: 1
        })
      ).toBe(1200);
      expect(
        getItemConsumedMinutes({
          type: 'Audiobook',
          status: 'Reading/Watching',
          avgDurationMinutes: 600,
          chapterCount: 20,
          progress: 'Ch 5/20'
        })
      ).toBe(150);
      expect(
        getItemConsumedMinutes({
          type: 'Audiobook',
          status: 'Completed'
        })
      ).toBe(0);
    });

    it('ignores Planning, On Hold, and Dropped items', () => {
      for (const status of ['Planning', 'On Hold', 'Dropped']) {
        expect(
          getItemConsumedMinutes({
            type: 'Movie',
            status,
            avgDurationMinutes: 120
          })
        ).toBe(0);
      }
    });
  });
});
