# Cart

`total(items, couponCode)` returns what the customer pays.

- No coupon code: the subtotal.
- A `percent` coupon takes that percentage off the subtotal.
- A `fixed` coupon subtracts its value. The total never goes below 0.
- An unknown coupon code throws `Error("unknown coupon")`.
- The result is rounded to 2 decimal places.
