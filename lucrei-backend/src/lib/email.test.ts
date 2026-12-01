import { describe, expect, it } from 'vitest';

import { escapeHtml } from './email';

describe('escapeHtml', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml('<a href="x">Loja & Cia\'s</a>')).toBe('&lt;a href=&quot;x&quot;&gt;Loja &amp; Cia&#39;s&lt;/a&gt;');
  });

  it('keeps plain names unchanged', () => {
    expect(escapeHtml('Minha Loja Oficial')).toBe('Minha Loja Oficial');
  });
});
