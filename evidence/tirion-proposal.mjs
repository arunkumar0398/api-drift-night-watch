export function getOrder(id) {
  if (id !== '123') {
    return null;
  }
  return { id, totalAmount: 249.5, currency: 'INR' };
}
