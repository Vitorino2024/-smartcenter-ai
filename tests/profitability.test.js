'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculate } = require('../profitability.js');

test('calcula lucro, margem, ROI e ponto de equilíbrio', () => {
  const result = calculate({price:100,cost:40,shipping:5,feePercent:10,payment:2,packaging:3,other:0});
  assert.equal(result.marketplaceFee,10);
  assert.equal(result.totalCosts,60);
  assert.equal(result.profit,40);
  assert.equal(result.marginPercent,40);
  assert.equal(result.roiPercent,40/60*100);
  assert.equal(result.breakEvenPrice,50/0.9);
});
test('retorna ROI nulo quando não há custos', () => {
  const result = calculate({price:25,cost:0,shipping:0,feePercent:0,payment:0,packaging:0,other:0});
  assert.equal(result.roiPercent,null);
  assert.equal(result.profit,25);
});
test('aceita prejuízo e apresenta margem negativa', () => {
  const result = calculate({price:10,cost:12,shipping:0,feePercent:0,payment:0,packaging:0,other:0});
  assert.equal(result.profit,-2);
  assert.equal(result.marginPercent,-20);
});
test('calcula ponto de equilíbrio nulo para taxa de 100%', () => {
  const result = calculate({price:10,cost:1,shipping:0,feePercent:100,payment:0,packaging:0,other:0});
  assert.equal(result.breakEvenPrice,null);
});
test('rejeita preço zero', () => {
  assert.throws(() => calculate({price:0,cost:0,shipping:0,feePercent:0,payment:0,packaging:0,other:0}), /maior que zero/);
});
test('rejeita taxa percentual acima de 100%', () => {
  assert.throws(() => calculate({price:10,cost:0,shipping:0,feePercent:101,payment:0,packaging:0,other:0}), /não pode exceder/);
});
test('rejeita valores negativos, ausentes e não finitos', () => {
  for (const bad of [-1, undefined, Infinity, NaN]) {
    assert.throws(() => calculate({price:10,cost:bad,shipping:0,feePercent:0,payment:0,packaging:0,other:0}));
  }
});
