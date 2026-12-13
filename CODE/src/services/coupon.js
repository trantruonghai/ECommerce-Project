// Simple coupon rule (checkout).
//  - A coupon is valid when it is active, started, not expired, not used up,
//    and the product subtotal reaches its minimum order value.
//  - "percent" coupons take a percentage, "fixed" coupons take a fixed VND amount.
//  - The discount is applied AFTER the member discount and can never be larger than
//    what is left to pay for the products.
// Dates are compared by the database (NOW()), so the coupon row arrives with the
// booleans `not_started` and `expired` already calculated.

const money = (n) => `${Number(n).toLocaleString('en-US')} ₫`;

// Returns an error message, or null when the coupon can be used.
function checkCoupon(coupon, subtotal) {
  if (!coupon || !coupon.is_active) return 'Coupon code is not valid';
  if (coupon.not_started) return 'Coupon is not active yet';
  if (coupon.expired) return 'Coupon has expired';
  if (coupon.max_uses !== null && coupon.max_uses !== undefined && coupon.used_count >= coupon.max_uses) {
    return 'Coupon has been fully used';
  }
  if (subtotal < Number(coupon.min_order_value)) {
    return `Coupon requires a minimum order of ${money(coupon.min_order_value)}`;
  }
  return null;
}

// amountAfterMember = product subtotal minus the member discount (whole VND).
function couponDiscount(coupon, amountAfterMember) {
  const value = Number(coupon.discount_value);
  const raw = coupon.discount_type === 'percent' ? Math.round((amountAfterMember * value) / 100) : Math.round(value);
  return Math.max(0, Math.min(raw, amountAfterMember));
}

module.exports = { checkCoupon, couponDiscount };
