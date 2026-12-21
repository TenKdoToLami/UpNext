import { describe, expect, it } from 'vitest';
import {
  extractFilterPrefixes,
  filterAndSortItems,
  groupItems,
  stripFilterPrefixes
} from '../../app/static/js/filter_engine.js';

const baseState = (overrides = {}) => ({
  isHidden: false,
  filterHiddenOnly: false,
  filterTypes: ['All'],
  filterStatuses: ['All'],
  filterRatings: [],
  filterGroupTypes: ['All'],
  sortBy: 'title',
  sortOrder: 'asc',
  appSettings: {
    disabledTypes: [],
    enabledOptionalTypes: [],
    disabledStatuses: []
  },
  ...overrides
});

const sampleItems = [
  {
    id: '1',
    title: 'Dune',
    type: 'Book',
    status: 'Completed',
    rating: 4,
    authors: ['Frank Herbert'],
    series: 'Dune Chronicles',
    universe: 'Dune',
    tags: ['sci-fi', 'classic'],
    isHidden: false,
    updatedAt: '2026-01-10T10:00:00Z'
  },
  {
    id: '2',
    title: 'Hidden Novel',
    type: 'Book',
    status: 'Planning',
    rating: 0,
    authors: ['Secret Author'],
    series: '',
    universe: '',
    tags: ['private'],
    isHidden: true,
    updatedAt: '2026-01-15T10:00:00Z'
  },
  {
    id: '3',
    title: 'Hollow Knight',
    type: 'Game',
    status: 'Completed',
    rating: 4,
    authors: ['Team Cherry'],
    series: 'Hollow Knight',
    universe: 'Hallownest',
    tags: ['metroidvania'],
    isHidden: false,
    updatedAt: '2026-02-01T10:00:00Z'
  },
  {
    id: '4',
    title: 'Frieren',
    type: 'Anime',
    status: 'Dropped',
    rating: 2,
    authors: ['Madhouse'],
    series: 'Dune',
    universe: '',
    tags: ['fantasy'],
    isHidden: false,
    updatedAt: '2026-02-05T10:00:00Z'
  }
];

describe('filter_engine', () => {
  describe('prefix parsing helpers', () => {
    it('extracts and strips quoted and unquoted prefixes', () => {
      const query = 'author="Frank Herbert" collection=Dune tag=sci-fi spice';
      expect(extractFilterPrefixes(query)).toEqual([
        'author="Frank Herbert"',
        'collection=Dune',
        'tag=sci-fi'
      ]);
      expect(stripFilterPrefixes(query)).toBe('spice');
    });
  });

  describe('filterAndSortItems', () => {
    it('hides hidden items and default-disabled optional types', () => {
      const res = filterAndSortItems(sampleItems, baseState());
      expect(res.map((i) => i.id)).toEqual(['1', '4']);
    });

    it('includes optional types when enabledOptionalTypes lists them', () => {
      const st = baseState({
        appSettings: {
          disabledTypes: [],
          enabledOptionalTypes: ['Game'],
          disabledStatuses: []
        }
      });
      const res = filterAndSortItems(sampleItems, st);
      expect(res.map((i) => i.id)).toEqual(['1', '4', '3']);
    });

    it('supports filterHiddenOnly and disabledStatuses', () => {
      const hiddenOnly = filterAndSortItems(
        sampleItems,
        baseState({ isHidden: true, filterHiddenOnly: true })
      );
      expect(hiddenOnly.map((i) => i.id)).toEqual(['2']);

      const noDropped = filterAndSortItems(
        sampleItems,
        baseState({
          appSettings: { disabledTypes: [], enabledOptionalTypes: [], disabledStatuses: ['Dropped'] }
        })
      );
      expect(noDropped.map((i) => i.id)).toEqual(['1']);
    });

    it('supports prefix aliases (collection=, tags=) and free-text search', () => {
      expect(
        filterAndSortItems(sampleItems, baseState(), 'collection="Dune Chronicles" tags=classic').map((i) => i.id)
      ).toEqual(['1']);
      expect(
        filterAndSortItems(sampleItems, baseState(), 'author="Frank Herbert"').map((i) => i.id)
      ).toEqual(['1']);
      expect(
        filterAndSortItems(sampleItems, baseState(), 'frier').map((i) => i.id)
      ).toEqual(['4']);
    });
  });

  describe('groupItems', () => {
    it('keys groups by groupType:name so same-name Series and Universe do not collide', () => {
      const groups = groupItems(sampleItems, baseState());
      const duneGroups = groups.filter((g) => g.name.toLowerCase() === 'dune');
      expect(duneGroups).toHaveLength(2);
      expect(duneGroups.map((g) => g.type).sort()).toEqual(['Series', 'Universe']);
    });
  });
});
