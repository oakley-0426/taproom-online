import test from 'node:test';
import assert from 'node:assert/strict';
import {gestureActivated,gridHeight,gridLayout,gridSpan,reorderWidget,resizeWidget,widgetDropTarget,type GridWidget} from '../lib/widget-grid-controller';
const widgets:GridWidget[]=[{id:'a',width:'small',height:2},{id:'b',width:'medium',height:3},{id:'c',width:'full',height:2}];
test('widget reordering is immutable, identity preserving and stable around removal of the dragged source',()=>{
 const saved=JSON.stringify(widgets),before=reorderWidget(widgets,'a','b'),after=reorderWidget(widgets,'a','b',true);
 assert.deepEqual(before.map(row=>row.id),['a','b','c']);assert.deepEqual(after.map(row=>row.id),['b','a','c']);assert.equal(after[1],widgets[0]);assert.equal(JSON.stringify(widgets),saved);
 assert.deepEqual(reorderWidget(widgets,'c','a').map(row=>row.id),['c','a','b']);assert.deepEqual(reorderWidget(widgets,'missing','a'),widgets);
});
test('responsive spans never overflow desktop, tablet or narrow grids',()=>{
 for(const columns of [12,6,2])for(const width of ['small','medium','wide','full'] as const){assert(gridSpan(width,columns)<=columns);assert(gridSpan(width,columns)>0);}
 assert.deepEqual(['small','medium','wide','full'].map(width=>gridSpan(width as GridWidget['width'],6)),[2,3,5,6]);
 const rects=gridLayout(widgets,2,366,13,72);assert.equal(rects[0].width,366);assert.equal(rects[1].x,0);assert.equal(rects[1].y,170);assert(rects.every(rect=>rect.x+rect.width<=366));
});
test('ordered packing respects occupied tall cells, consistent dimensions and no overlaps',()=>{
 const source:GridWidget[]=[{id:'a',width:'small',height:6},{id:'b',width:'medium',height:2},{id:'c',width:'medium',height:2},{id:'d',width:'small',height:3},{id:'e',width:'full',height:2}];
 const rects=gridLayout(source,12,1200,16,80);assert.equal(rects.length,source.length);
 for(let i=0;i<rects.length;i++){const a=rects[i];assert(a.x>=0&&a.x+a.width<=1200+.001);for(let j=i+1;j<rects.length;j++){const b=rects[j];assert(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,`${a.id} overlaps ${b.id}`);}}
 assert.equal(rects[0].height,560);assert.equal(rects.at(-1)!.width,1200);
});
test('resize snaps to known widths and bounded row heights without mutating the item',()=>{
 const original={id:'a',width:'medium' as const,height:3};
 assert.deepEqual(resizeWidget(original,0,0,12,1200,16,80),original);
 assert.equal(resizeWidget(original,700,10000,12,1200,16,80).width,'full');assert.equal(resizeWidget(original,700,10000,12,1200,16,80).height,6);
 assert.equal(resizeWidget(original,-700,-10000,12,1200,16,80).width,'small');assert.equal(resizeWidget(original,-700,-10000,12,1200,16,80).height,2);
 assert.equal(resizeWidget(original,1000,0,2,366,13,72).width,'medium','mobile preserves the configured desktop width');assert.equal(original.height,3);assert.equal(gridHeight(NaN),3);
});
test('drag activation rejects small jitter and target geometry distinguishes before and after',()=>{
 assert.equal(gestureActivated(3,3,'mouse'),false);assert.equal(gestureActivated(7,0,'mouse'),true);assert.equal(gestureActivated(8,0,'touch'),false);assert.equal(gestureActivated(0,12,'touch'),true);
 const rects=gridLayout(widgets,2,366,13,72),target=rects[1];
 assert.deepEqual(widgetDropTarget(rects,{x:10,y:target.y+5},'a'),{id:'b',after:false});assert.deepEqual(widgetDropTarget(rects,{x:350,y:target.y+target.height-5},'a'),{id:'b',after:true});assert.equal(widgetDropTarget([rects[0]],{x:10,y:10},'a'),null);
});
