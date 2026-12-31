import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { validateTarget, scan, inspect, duplicateMatch } from './productionPreflight';
import { CommissionPayment } from '../models/CommissionPayment';
import mongoose from 'mongoose';

test('exact production database, safe flags, no default DB',()=>{
  const uri='mongodb+srv://example.invalid/';
  for(const name of ['','test','dev','staging','sandbox','local','admin','app_preview'])
    assert.throws(()=>validateTarget(uri+name,name,{}));
  assert.throws(()=>validateTarget(uri+'different','app_prod',{}));
  assert.throws(()=>validateTarget(uri+'app_prod','app_prod',{apply:true}));
  validateTarget(uri+'app_prod?retryWrites=true','app_prod',{});
});
test('sparse and partial unique match filters',()=>{
  assert.deepEqual(duplicateMatch({email:1},{sparse:true}),{$or:[{email:{$exists:true}}]});
  assert.deepEqual(duplicateMatch({slot:1},{partialFilterExpression:{active:true}}),{active:true});
});
test('all 42 project models register and postingDue is a Date',()=>{
  assert.ok(Object.keys(mongoose.models).length>=42);
  assert.equal(CommissionPayment.schema.path('postingDue').instance,'Date');
});
for (const mode of ['readonly','pending','duplicate','permission','conflict','apply','verifyMissing']) {
  test(mode,async t=>{
    let writes=0;
    t.mock.method(CommissionPayment,'countDocuments',async (filter:any)=>{
      assert.deepEqual(filter,{postingDue:{$exists:true}});
      return mode==='pending'?1:0;
    });
    const key={slot:1};
    const model:any={
      modelName:'Demo',schema:{indexes:()=>[[key,{unique:true}]]},
      listIndexes:async()=>{
        if(mode==='permission')throw Error('permission');
        if(mode==='conflict'||(mode==='apply'&&writes))return [{key,name:'slot_1'}];
        throw Object.assign(Error('absent'),{codeName:'NamespaceNotFound'});
      },
      diffIndexes:async()=>({toCreate:mode==='apply'&&writes?[]:[[key,{unique:true}]],toDrop:[]}),
      collection:{
        aggregate:()=>({toArray:async()=>mode==='duplicate'?[{count:2}]:[]}),
        createIndex:async(k:any,o:any)=>{assert.deepEqual(k,key);assert.equal(o.name,'slot_1');writes++}
      }
    };
    if(mode==='permission')await assert.rejects(inspect([model],true),/permission/);
    else {
      const r=await inspect([model],mode!=='readonly');
      assert.equal(r.duplicateErrors.length,Number(mode==='duplicate'));
      assert.equal(r.conflicts.length,Number(mode==='conflict'));
      assert.equal(r.missingIndexes.length,Number(!['apply','conflict'].includes(mode)));
    }
    assert.equal(writes,Number(['apply','verifyMissing'].includes(mode)));
  });
}
test('Mongoose compares the ordinary and partial unique role indexes separately',async t=>{
  const models=Object.values(mongoose.models);
  for(const model of models){
    t.mock.method(model,'listIndexes',async()=>model.modelName==='User'?[{name:'role_1',key:{role:1}}]:[]);
    t.mock.method(model.collection,'aggregate',()=>({toArray:async()=>[]}));
  }
  const r=await scan(models,async()=>0);
  assert.deepEqual(r.conflicts,[]);
  assert.ok(r.plan.some(i=>i.indexName==='unique_super_admin_role'));
  assert.ok(!r.plan.some(i=>i.indexName==='role_1'&&i.model==='User'));
  assert.ok(r.plan.some(i=>i.indexName==='uniq_payout_request_idempotency'));
});
