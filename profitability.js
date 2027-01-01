(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SmartCenterProfitability = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function calculate(input) {
    const { price, cost, shipping, feePercent, payment, packaging, other } = input || {};
    const values = [price, cost, shipping, feePercent, payment, packaging, other];
    if (values.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      throw new TypeError('Todos os valores devem ser números finitos e não negativos.');
    }
    if (price <= 0) throw new RangeError('O preço de venda deve ser maior que zero.');
    if (feePercent > 100) throw new RangeError('A taxa percentual não pode exceder 100%.');
    const marketplaceFee = price * feePercent / 100;
    const totalCosts = cost + shipping + payment + packaging + other + marketplaceFee;
    const profit = price - totalCosts;
    return {
      marketplaceFee,
      totalCosts,
      profit,
      marginPercent: profit / price * 100,
      roiPercent: totalCosts > 0 ? profit / totalCosts * 100 : null,
      breakEvenPrice: feePercent < 100
        ? (cost + shipping + payment + packaging + other) / (1 - feePercent / 100)
        : null
    };
  }
  return { calculate };
});
