export function commissionEstimate(price: number, rate: number): string {
  const priceInKopecks = Math.round(price * 100);
  const feeInKopecks = Math.round(priceInKopecks * Math.round(rate * 100) / 10000);
  const rubles = (kopecks: number) => (kopecks / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
  return `Комиссия ${rate}% · ${rubles(feeInKopecks)}. Вы получите ${rubles(priceInKopecks - feeInKopecks)}.`;
}
