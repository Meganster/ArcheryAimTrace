import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
const source = readFileSync(new URL("../firmware/src/main.c", import.meta.url), "utf8");
test("production device clear joins writers, preserves identity, reports partial failure and migrates once", t => {
  const dir = mkdtempSync(join(tmpdir(), "aimtrace-memory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clear = source.slice(source.indexOf("static bool service_memory_clear(void)"), source.indexOf("static void print_float_signed"));
  const append = source.slice(source.indexOf("static void stored_shot_append("), source.indexOf("static bool stored_shot_remove("));
  const key = source.slice(source.indexOf("static void trace_slot_key("), source.indexOf("static void ram_trace_push("));
  const constants = ["OFFLINE_TRACE_SLOT_COUNT", "LEGACY_TRACE_SLOT_COUNT", "STORED_SHOT_CAPACITY", "TRACE_SCHEMA_VERSION"]
    .map(name => source.match(new RegExp(`#define ${name} [^\\n]+`))[0]).join("\n");
  const code = `
#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <errno.h>
${constants}
#define K_FOREVER 0
static int memory_clear_requested, memory_clear_busy, memory_clear_result, memory_notify_pending;
static int memory_trace_sync, memory_log_sync, memory_reconcile_sync, memory_upload_sync;
static int trace_persist_work, shot_log_persist_work, shot_log_reconcile_work, trace_upload_work;
static int memory_trace_ids[OFFLINE_TRACE_SLOT_COUNT], trace_persist_pending_mask;
static bool trace_freeze_pending, trace_upload_in_progress, trace_status_pending;
static bool stored_shot_upload_in_progress, stored_shot_upload_requested, trigger_shot_requested, ble_send_storage_status;
static int ram_trace_count, ram_trace_write_idx, trace_decimate_counter, stored_shot_upload_sent_ms, stored_shot_upload_attempts, stored_shot_evicted_count;
struct stored_shot { uint32_t shot_id; };
static struct stored_shot_log { uint16_t count; struct stored_shot shots[STORED_SHOT_CAPACITY]; } stored_shot_log;
static int shot_log_mutex;
static uint32_t trace_schema_version, shot_count=900, shot_id=900;
static int cancelled, deleted, marker_writes, fail_slot=-1, fail_log, disk_slots[LEGACY_TRACE_SLOT_COUNT], disk_log_count;
static int atomic_get(int *p) {return *p;}
static void atomic_set(int *p, int v) {*p=v;}
static int atomic_cas(int *p,int a,int b) {if(*p!=a)return 0;*p=b;return 1;}
static void k_mutex_lock(int *p,int x) {(void)p;(void)x;}
static void k_mutex_unlock(int *p) {(void)p;}
static void k_work_cancel_sync(int *p,int *s) {(void)p;(void)s;cancelled++;}
static void k_work_cancel_delayable_sync(int *p,int *s) {(void)p;(void)s;cancelled++;}
static int settings_delete(const char *key) {
  unsigned slot; assert(cancelled>=4); assert(sscanf(key,"openfloat/t%u",&slot)==1); assert(slot<LEGACY_TRACE_SLOT_COUNT);
  deleted++; if ((int)slot==fail_slot) return -EIO; disk_slots[slot]=0; return 0;
}
static int settings_save_one(const char *key,const void *data,size_t len) {
  (void)len;
  if(!strcmp(key,"openfloat/shotlog")) { if(fail_log)return -EIO; disk_log_count=((const struct stored_shot_log *)data)->count; }
  else { assert(!strcmp(key,"openfloat/tracever")); assert(*(const uint32_t*)data==TRACE_SCHEMA_VERSION); marker_writes++; }
  return 0;
}
${key}
${append}
${clear}
static void seed(void) {
  cancelled=deleted=0; stored_shot_log.count=disk_log_count=3;
  for(int i=0;i<LEGACY_TRACE_SLOT_COUNT;i++)disk_slots[i]=1;
  for(int i=0;i<OFFLINE_TRACE_SLOT_COUNT;i++)memory_trace_ids[i]=i+1;
  memory_clear_busy=memory_clear_requested=1; trace_freeze_pending=true; trace_persist_pending_mask=3; ram_trace_count=100;
}
int main(void) {
  assert(OFFLINE_TRACE_SLOT_COUNT==64 && STORED_SHOT_CAPACITY==64);
  stored_shot_log.count=0;
  for(unsigned i=1;i<=65;i++){struct stored_shot shot={i};stored_shot_append(&shot);}
  assert(stored_shot_log.count==64 && stored_shot_log.shots[0].shot_id==2 && stored_shot_log.shots[63].shot_id==65);
  char a[32],b[32]; trace_slot_key(a,sizeof(a),1);trace_slot_key(b,sizeof(b),65);assert(!strcmp(a,b));
  seed(); assert(service_memory_clear()); assert(deleted==80 && memory_clear_result==2);
  assert(stored_shot_log.count==0 && disk_log_count==0 && !trace_freeze_pending && !trace_persist_pending_mask);
  assert(shot_count==900 && shot_id==900); assert(!service_memory_clear());
  seed(); fail_slot=2; fail_log=1; assert(service_memory_clear());
  assert(memory_clear_result==3 && disk_slots[2]==1 && memory_trace_ids[2]==3 && stored_shot_log.count==3 && disk_log_count==3);
  seed(); trace_schema_version=3; assert(reset_legacy_trace_storage()==-EIO); assert(marker_writes==0 && trace_schema_version==3);
  fail_slot=-1;fail_log=0;seed();assert(reset_legacy_trace_storage()==0);assert(marker_writes==1 && trace_schema_version==TRACE_SCHEMA_VERSION);
  int previous=deleted; disk_slots[0]=1; assert(reset_legacy_trace_storage()==0);assert(deleted==previous && disk_slots[0]==1);
  return 0;
}`;
  writeFileSync(join(dir, "memory.c"), code);
  const build = spawnSync("cc", ["-std=c11", "-Wall", "-Wextra", "-Werror", join(dir, "memory.c"), "-o", join(dir, "memory")], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  const run = spawnSync(join(dir, "memory"), [], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
