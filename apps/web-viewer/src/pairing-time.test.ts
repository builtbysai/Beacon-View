import { expect, it } from 'vitest';
import { pairingTime } from './pairing-time';

it('uses the same ceiling countdown until the actual expiry across temporary setup flows', () => {
  expect(pairingTime(600000, 0)).toEqual({
    expired: false,
    remaining: '10:00',
  });
  expect(pairingTime(600000, 599999)).toEqual({
    expired: false,
    remaining: '0:01',
  });
  expect(pairingTime(600000, 600000)).toEqual({
    expired: true,
    remaining: '0:00',
  });
  expect(pairingTime(NaN, 0)).toEqual({ expired: true, remaining: '0:00' });
});
