export function getOrder(id) {
  if (id !== '123') return null;
  return { id, total_amount: '249.50', currency: 'INR' };
}
