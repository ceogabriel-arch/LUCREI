import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { resolvePublicAssetPath } from './static-path';

const ROOT = path.resolve('/srv/app/public');

describe('resolvePublicAssetPath', () => {
  it('resolves a normal bundle path inside public/', () => {
    expect(resolvePublicAssetPath(ROOT, '/_expo/static/js/web/index-abc.js')).toBe(
      path.join(ROOT, '_expo', 'static', 'js', 'web', 'index-abc.js')
    );
  });

  it('rejects encoded ../ that would escape public/', () => {
    expect(resolvePublicAssetPath(ROOT, '/_expo/static/%2e%2e/%2e%2e/%2e%2e/dist/index.js')).toBeNull();
    expect(resolvePublicAssetPath(ROOT, '/_expo/static/..%2f..%2f..%2fsecret.js')).toBeNull();
  });

  it('rejects literal ../ that would escape public/', () => {
    expect(resolvePublicAssetPath(ROOT, '/_expo/static/../../../etc/x.js')).toBeNull();
  });

  it('allows ../ that stays inside public/', () => {
    expect(resolvePublicAssetPath(ROOT, '/_expo/static/js/../css/a.css')).toBe(
      path.join(ROOT, '_expo', 'static', 'css', 'a.css')
    );
  });

  it('rejects malformed percent-encoding and null bytes', () => {
    expect(resolvePublicAssetPath(ROOT, '/_expo/static/%E0%A4%A.js')).toBeNull();
    expect(resolvePublicAssetPath(ROOT, '/_expo/static/a%00.js')).toBeNull();
  });
});
