const { checkCoupon, couponDiscount } = require('../src/services/coupon');

const base = {
  is_active: true, not_started: false, expired: false,
  discount_type: 'percent', discount_value: 10, min_order_value: 300000, max_uses: 100, used_count: 0,
};

describe('checkCoupon', () => {
  test('valid coupon -> null', () => expect(checkCoupon(base, 300000)).toBeNull());
  test('no limit on uses (max_uses null) -> null', () => expect(checkCoupon({ ...base, max_uses: null, used_count: 999 }, 300000)).toBeNull());
  test('missing or inactive coupon', () => {
    expect(checkCoupon(undefined, 300000)).toBe('Coupon code is not valid');
    expect(checkCoupon({ ...base, is_active: false }, 300000)).toBe('Coupon code is not valid');
  });
  test('not started / expired / fully used', () => {
    expect(checkCoupon({ ...base, not_started: true }, 300000)).toBe('Coupon is not active yet');
    expect(checkCoupon({ ...base, expired: true }, 300000)).toBe('Coupon has expired');
    expect(checkCoupon({ ...base, max_uses: 3, used_count: 3 }, 300000)).toBe('Coupon has been fully used');
  });
  test('minimum order is checked against the subtotal', () => {
    expect(checkCoupon(base, 299999)).toMatch(/minimum order of 300,000/);
  });
});

describe('couponDiscount', () => {
  test('percent coupon, rounded to whole VND', () => {
    expect(couponDiscount(base, 285000)).toBe(28500);
    expect(couponDiscount({ ...base, discount_value: 15 }, 333333)).toBe(50000); // 49999.95 -> 50000
  });
  test('fixed coupon', () => {
    expect(couponDiscount({ ...base, discount_type: 'fixed', discount_value: 30000 }, 500000)).toBe(30000);
  });
  test('never more than what is left to pay', () => {
    expect(couponDiscount({ ...base, discount_type: 'fixed', discount_value: 30000 }, 20000)).toBe(20000);
    expect(couponDiscount({ ...base, discount_value: 100 }, 50000)).toBe(50000);
  });
  test('nothing left to pay -> 0', () => expect(couponDiscount(base, 0)).toBe(0));
});
