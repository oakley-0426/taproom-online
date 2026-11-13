import assert from 'node:assert/strict';import {initial,command} from '../lib/domain';
const s=initial('admin'),imageUrl='/api/beer-images/12345678-1234-1234-1234-123456789abc';
const changed=command(s,'beerImage',{beerId:'fixed-normal',imageUrl},{id:'staff',name:'店员'});assert.equal(changed.state.beers[0].imageUrl,imageUrl);assert.equal(s.beers[0].imageUrl,undefined);
assert.throws(()=>command(s,'beerImage',{beerId:'fixed-normal',imageUrl:'https://example.com/a.jpg'},{id:'staff',name:'店员'}),/图片地址/);
const receipt=command(s,'receive',{beerId:'fixed-normal',imageUrl,produced:'2026-09-01',expires:'2027-01-01',arrived:'2026-10-01',liters:20,count:1},{id:'staff',name:'店员'},'2026-10-04T12:00:00Z');assert.equal(receipt.state.beers[0].imageUrl,imageUrl);assert.equal(receipt.state.kegs.length,1);
console.log('PASS: staff image update, invalid URL rejection, receive with optional image.');
