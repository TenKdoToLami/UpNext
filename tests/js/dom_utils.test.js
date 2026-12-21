import { describe, expect, it } from 'vitest';
import {
  escapeAttr,
  escapeHtml,
  resolveCoverUrl,
  sanitizeRichHtml,
  sanitizeUrl
} from '../../app/static/js/dom_utils.js';

describe('dom_utils', () => {
  describe('escapeHtml / escapeAttr', () => {
    it('escapes HTML special characters', () => {
      expect(escapeHtml('<script>"a" & \'b\'</script>')).toBe(
        '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;'
      );
      expect(escapeAttr('a"b\'c')).toBe('a&quot;b&#39;c');
    });

    it('handles null, undefined, and numbers cleanly', () => {
      expect(escapeHtml(null)).toBe('');
      expect(escapeHtml(undefined)).toBe('');
      expect(escapeHtml(42)).toBe('42');
    });
  });

  describe('sanitizeUrl', () => {
    it('allows http, https, and single-slash local paths', () => {
      expect(sanitizeUrl('https://example.com/path?a=1')).toBe('https://example.com/path?a=1');
      expect(sanitizeUrl('http://example.com')).toBe('http://example.com/');
      expect(sanitizeUrl('/images/123?v=4')).toBe('/images/123?v=4');
    });

    it('blocks unsafe schemes, protocol-relative URLs, and control characters', () => {
      expect(sanitizeUrl('javascript:alert(1)')).toBe('#');
      expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBe('#');
      expect(sanitizeUrl('//evil.com/x')).toBe('#');
      expect(sanitizeUrl('https://example.com/\nfoo')).toBe('#');
      expect(sanitizeUrl('https://example.com/\x00foo')).toBe('#');
      expect(sanitizeUrl('', '')).toBe('');
    });
  });

  describe('resolveCoverUrl', () => {
    it('preserves cache-buster query string on local image IDs', () => {
      expect(resolveCoverUrl('abc?v=123')).toBe('/images/abc?v=123');
      expect(resolveCoverUrl('/images/abc?v=123')).toBe('/images/abc?v=123');
      expect(resolveCoverUrl('item id')).toBe('/images/item%20id');
    });

    it('allows external http(s) URLs and rejects unsafe schemes', () => {
      expect(resolveCoverUrl('https://example.com/a.jpg')).toBe('https://example.com/a.jpg');
      expect(resolveCoverUrl('javascript:alert(1)')).toBe('');
      expect(resolveCoverUrl('')).toBe('');
      expect(resolveCoverUrl(null)).toBe('');
    });
  });

  describe('sanitizeRichHtml', () => {
    it('strips dangerous tags and attributes', () => {
      const dirty = `
        <p onclick="alert(1)" style="color:red">Hello</p>
        <script>alert('xss')</script>
        <svg onload="alert(1)"><circle /></svg>
        <math><mi>x</mi></math>
        <template><img src=x onerror=alert(1)></template>
        <a href="javascript:alert(1)" formaction="https://evil.test">bad</a>
      `;
      const clean = sanitizeRichHtml(dirty);
      expect(clean).toContain('<p>Hello</p>');
      expect(clean).not.toContain('<script');
      expect(clean).not.toContain('<svg');
      expect(clean).not.toContain('<math');
      expect(clean).not.toContain('<template');
      expect(clean).not.toContain('onclick');
      expect(clean).not.toContain('onerror');
      expect(clean).not.toContain('style=');
      expect(clean).not.toContain('formaction');
      expect(clean).not.toContain('javascript:');
    });

    it('preserves safe formatting and hardens external links', () => {
      const dirty = '<p><strong>Bold</strong> <code>x</code></p><ul><li>One</li></ul><a href="https://example.com">Docs</a>';
      const clean = sanitizeRichHtml(dirty);
      expect(clean).toContain('<strong>Bold</strong>');
      expect(clean).toContain('<code>x</code>');
      expect(clean).toContain('<ul><li>One</li></ul>');
      expect(clean).toContain('href="https://example.com/"');
      expect(clean).toContain('target="_blank"');
      expect(clean).toContain('rel="noopener noreferrer"');
    });
  });
});
