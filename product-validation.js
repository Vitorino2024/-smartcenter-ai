(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SmartCenterProductValidation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
  const amount = value => Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 100000000;
  function validateProduct(input) {
    const x = input || {};
    const name = typeof x.name === 'string' ? x.name.trim() : '';
    const price = Number(x.price);
    const type = x.type;
    if (!text(name, 180) || x.price === '' || !amount(price)) throw new TypeError('Informe nome e preço válido.');
    const result = { name, price, type, country: String(x.country || 'Global'), url: '', sku: '', cost: 0, stock: 0, supplier: '', supplierCountry: '', supplierUrl: '', shippingMin: 0, shippingMax: 0, returnPolicy: '', supplierVerified: false };
    if (type === 'Afiliado') {
      result.url = String(x.url || '').trim();
      if (!/^https?:\/\//i.test(result.url)) throw new TypeError('Informe um link de afiliado válido começando com http:// ou https://.');
    } else if (type === 'Loja própria') {
      result.url = String(x.url || '').trim();
      result.sku = String(x.sku || '').trim();
      result.cost = x.cost === '' || x.cost == null ? 0 : Number(x.cost);
      result.stock = x.stock === '' || x.stock == null ? 0 : Number(x.stock);
      result.supplier = String(x.supplier || '').trim();
      if (!amount(result.cost) || !Number.isInteger(result.stock) || result.stock < 0 || result.stock > 2147483647) throw new TypeError('Informe custo e estoque válidos. O estoque deve ser um número inteiro igual ou maior que zero.');
    } else if (type === 'Dropshipping') {
      result.supplier = String(x.supplier || '').trim();
      result.cost = Number(x.cost);
      result.supplierCountry = String(x.supplierCountry || '').trim();
      result.supplierUrl = String(x.supplierUrl || '').trim();
      result.shippingMin = Number(x.shippingMin);
      result.shippingMax = Number(x.shippingMax);
      result.returnPolicy = String(x.returnPolicy || '').trim();
      result.supplierVerified = x.supplierVerified === true;
      if (x.cost === '' || x.cost == null || !text(result.supplier,180) || !amount(result.cost) || !text(result.supplierCountry,80) || !/^https:\/\//i.test(result.supplierUrl) || !Number.isInteger(result.shippingMin) || !Number.isInteger(result.shippingMax) || result.shippingMin < 1 || result.shippingMax < result.shippingMin || result.shippingMax > 365) throw new TypeError('Para dropshipping, informe fornecedor, custo, país, URL HTTPS e prazo válido (máximo maior ou igual ao mínimo).');
      if (!result.supplierVerified) throw new TypeError('Antes de cadastrar, confirme que verificou fornecedor, produto, prazo e condições.');
    } else {
      throw new TypeError('Modelo comercial inválido.');
    }
    return result;
  }
  function validateSupplier(input) {
    const x = input || {};
    const result = { name: String(x.name || '').trim(), category: String(x.category || '').trim(), country: String(x.country || '').trim(), website: String(x.website || '').trim(), cost: Number(x.cost), shippingMin: Number(x.shippingMin), shippingMax: Number(x.shippingMax), rating: x.rating === '' || x.rating == null ? 0 : Number(x.rating), notes: String(x.notes || '').trim(), checked: x.checked === true };
    if (x.cost === '' || x.cost == null || !text(result.name,180) || !text(result.category,120) || !text(result.country,80) || !/^https:\/\//i.test(result.website) || !amount(result.cost) || !Number.isInteger(result.shippingMin) || !Number.isInteger(result.shippingMax) || result.shippingMin < 1 || result.shippingMax < result.shippingMin || result.shippingMax > 365 || !Number.isFinite(result.rating) || result.rating < 0 || result.rating > 5) throw new TypeError('Confira nome, categoria, país, site HTTPS, custo, prazo e avaliação (0 a 5).');
    return result;
  }
  return { validateProduct, validateSupplier };
});
