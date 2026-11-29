/** A pickup request already paid online, or with nothing to pay, reads plain "Accept pickup"; only ones with money still due say unpaid. */
export function acceptPickupLabel(paid: boolean) {
  return paid ? "Accept pickup" : "Accept unpaid pickup";
}
