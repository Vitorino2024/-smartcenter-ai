'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateProduct, validateSupplier } = require('../product-validation.js');

const common = { name:'Produto teste', price:'29.90', country:'Itália' };

test('aceita afiliado com URL HTTP ou HTTPS e mantém os dados separados', () => {
  const product = validateProduct({...common,type:'Afiliado',url:'https://example.com/ref'});
  assert.equal(product.url,'https://example.com/ref');
  assert.equal(product.sku,'');
  assert.equal(product.stock,0);
});
test('rejeita afiliado sem URL válida', () => {
  assert.throws(()=>validateProduct({...common,type:'Afiliado',url:'javascript:alert(1)'}),/link de afiliado válido/);
});
test('aceita loja própria com estoque inteiro e campos internos', () => {
  const product = validateProduct({...common,type:'Loja própria',sku:'SKU-01',cost:'8.50',stock:'12',supplier:'Fornecedor'});
  assert.equal(product.stock,12);
  assert.equal(product.cost,8.5);
  assert.equal(product.sku,'SKU-01');
});
test('aceita estoque zero, mas rejeita estoque fracionado ou negativo', () => {
  assert.equal(validateProduct({...common,type:'Loja própria',cost:'0',stock:'0'}).stock,0);
  assert.throws(()=>validateProduct({...common,type:'Loja própria',cost:'2',stock:'1.5'}),/estoque válidos/);
  assert.throws(()=>validateProduct({...common,type:'Loja própria',cost:'2',stock:'-1'}),/estoque válidos/);
});
test('rejeita custo inválido na loja própria', () => {
  assert.throws(()=>validateProduct({...common,type:'Loja própria',cost:'-2',stock:'1'}),/custo e estoque válidos/);
});
test('aceita dropshipping com HTTPS, prazo coerente e verificação declarada', () => {
  const product = validateProduct({...common,type:'Dropshipping',supplier:'Fornecedor X',cost:'10',supplierCountry:'Alemanha',supplierUrl:'https://supplier.example',shippingMin:'3',shippingMax:'8',supplierVerified:true});
  assert.equal(product.shippingMin,3);
  assert.equal(product.shippingMax,8);
  assert.equal(product.supplierVerified,true);
});
test('rejeita dropshipping sem confirmação, HTTPS ou prazo coerente', () => {
  const base={...common,type:'Dropshipping',supplier:'Fornecedor X',cost:'10',supplierCountry:'Alemanha',supplierUrl:'https://supplier.example',shippingMin:'3',shippingMax:'8',supplierVerified:true};
  assert.throws(()=>validateProduct({...base,supplierVerified:false}),/confirme que verificou/);
  assert.throws(()=>validateProduct({...base,supplierUrl:'http://supplier.example'}),/prazo válido/);
  assert.throws(()=>validateProduct({...base,shippingMin:'9',shippingMax:'8'}),/prazo válido/);
  assert.throws(()=>validateProduct({...base,cost:''}),/prazo válido/);
});
test('rejeita nome, preço e tipo comercial inválidos', () => {
  assert.throws(()=>validateProduct({...common,name:'',type:'Afiliado',url:'https://example.com'}));
  assert.throws(()=>validateProduct({...common,price:'-1',type:'Afiliado',url:'https://example.com'}));
  assert.throws(()=>validateProduct({...common,type:'Outro'}),/Modelo comercial inválido/);
});
test('aceita fornecedor com HTTPS, janela de entrega e avaliação de 0 a 5', () => {
  const supplier=validateSupplier({name:'Fornecedor X',category:'Eletrônicos',country:'Itália',website:'https://supplier.example',cost:'4.5',shippingMin:'2',shippingMax:'7',rating:'4.5',notes:'Fonte consultada',checked:true});
  assert.equal(supplier.rating,4.5);
  assert.equal(supplier.checked,true);
});
test('rejeita site HTTP, janela inválida e avaliação fora do intervalo', () => {
  const base={name:'Fornecedor X',category:'Eletrônicos',country:'Itália',website:'https://supplier.example',cost:'4.5',shippingMin:'2',shippingMax:'7',rating:'4.5'};
  assert.throws(()=>validateSupplier({...base,website:'http://supplier.example'}));
  assert.throws(()=>validateSupplier({...base,shippingMin:'8',shippingMax:'7'}));
  assert.throws(()=>validateSupplier({...base,rating:'5.1'}));
  assert.throws(()=>validateSupplier({...base,cost:''}));
});
test('interface carrega o módulo e usa as validações partilhadas', () => {
  const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  assert.match(html,/<script src="product-validation\.js"><\/script>/);
  assert.match(html,/SmartCenterProductValidation\.validateProduct/);
  assert.match(html,/SmartCenterProductValidation\.validateSupplier/);
});

test('Worker rejeita modelos comerciais desconhecidos em vez de convertê-los em afiliados', () => {
  const worker = fs.readFileSync(path.join(__dirname,'..','cloudflare','worker.js'),'utf8');
  assert.match(worker,/Unsupported product business model/);
  assert.match(worker,/!\["Afiliado", "Loja própria", "Dropshipping"\]\.includes\(productType\)/);
});
test('interface converte números importados antes de inseri-los no HTML', () => {
  const html = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  assert.match(html,/Number\(p\.shippingMin\|\|0\)/);
  assert.match(html,/Number\(s\.shippingMin\|\|0\)/);
  assert.match(html,/Number\(s\.rating\)/);
});

test('offline records are marked pending and retried before remote data is merged', () => {
  const html = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  assert.match(html,/async function syncPendingRecords\(\)/);
  assert.match(html,/await syncPendingRecords\(\);\s*const data=await api\('\/api\/data'\)/);
  assert.match(html,/localRecord\._syncPending=true/);
  assert.match(html,/item\._syncPending=false/);
  assert.match(html,/recordPayload\(table,item\)/);
  assert.match(html,/Registro[s]? novos pendentes foram sincronizados/);
});

test('new product, task, supplier and finance records carry an offline sync marker', () => {
  const html = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  assert.match(html,/status:'pending',_syncPending:true/);
  assert.match(html,/product\._syncPending=true/);
  assert.match(html,/supplier\._syncPending=true/);
  assert.match(html,/_syncPending:true\}\);save\(\)/);
});

test('offline synchronization is serialized and new records use the shared pending queue', () => {
  const html = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  assert.match(html,/let syncInFlight=null/);
  assert.match(html,/if\(syncInFlight\)return syncInFlight/);
  assert.match(html,/syncInFlight=\(async\(\)=>\{/);
  assert.match(html,/async function pushRecord\(table,data,localRecord\)[\s\S]*?await syncFromBackend\(\)/);
  assert.doesNotMatch(html,/async function pushRecord\(table,data,localRecord\)[\s\S]*?api\('\/api\/records'/);
});

test('offline sync persists a stable client key before retrying all queued record types', () => {
  const html = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  assert.match(html,/function createClientId\(\)/);
  assert.match(html,/globalThis\.crypto\?\.randomUUID/);
  assert.match(html,/globalThis\.crypto\?\.getRandomValues/);
  assert.match(html,/Gerador seguro de identificador indisponível/);
  assert.doesNotMatch(html,/Math\.random\(\)/);
  assert.match(html,/function ensureClientId\(item\)/);
  assert.match(html,/item\.client_id=createClientId\(\)/);
  assert.match(html,/localStorage\.setItem\(KEY,JSON\.stringify\(db\)\);\}return item\.client_id/);
  assert.match(html,/ensureClientId\(item\);\s*const result=await api/);
  for (const table of ['products','tasks','finance_entries','suppliers']) {
    assert.match(html,new RegExp("if\\(table==='"+table+"'\\)return \\{client_id:x\\.client_id"));
  }
});
