import { describe, expect, it } from 'vitest';
import { parseAdLink } from './ad-link';

describe('#180 ad links', () => {
  it('reads the ad code', () => {
    expect(parseAdLink('ad_ig-dec-1')).toBe('ig-dec-1');
    expect(parseAdLink(`ad_${'a'.repeat(40)}`)).toBe('a'.repeat(40));
  });

  it('ignores anything else', () => {
    for (const p of ['', 'ad_', 'ad_x', 'ad_UPPER', 'p_slug', 'FRIEND_42', 'login_' + 'a'.repeat(32), `ad_${'a'.repeat(41)}`, 'ad_a b', 'ad_a_b']) {
      expect(parseAdLink(p)).toBeNull();
    }
  });
});
