import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JsonStore } from "../src/store.js";

test("concurrent updates are serialized without dropping increments",async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),"streamsphere-store-"));
  try{
    const store=new JsonStore(directory);
    await store.initialize({counter:0,items:[]});
    await Promise.all(Array.from({length:30},()=>store.update(state=>{state.counter+=1;state.items.push(state.counter);})));
    const state=await store.read();
    assert.equal(state.counter,30);
    assert.equal(new Set(state.items).size,30);
  }finally{await rm(directory,{recursive:true,force:true});}
});

test("store initializes once and does not overwrite saved data on restart",async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),"streamsphere-seed-"));
  try{
    const store=new JsonStore(directory);
    await store.initialize({value:"seed"});
    await store.update(state=>{state.value="updated";});
    await store.initialize({value:"new-seed"});
    assert.equal((await store.read()).value,"updated");
  }finally{await rm(directory,{recursive:true,force:true});}
});
