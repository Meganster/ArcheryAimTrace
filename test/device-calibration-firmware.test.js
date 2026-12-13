import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
const source = readFileSync(new URL("../firmware/src/main.c", import.meta.url), "utf8");
test("production calibration migrates old values, commits atomically, rejects wrong profile and retains values on failure", t => {
  const dir = mkdtempSync(join(tmpdir(), "aimtrace-calibration-"));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const helpers=source.slice(source.indexOf("static int commit_calibration("),source.indexOf("#define BT_UUID_BAS_VAL"));
  const notify=source.slice(source.indexOf("static void notify_calibration_backup(void)"),source.indexOf("static void notify_memory_status(void)"));
  const code=`
#include <assert.h>
#include <stdio.h>
#include <errno.h>
#include "calibration_record.h"
#include "gyro_bias.h"
#define OF_MOUNT_LEGACY_X90 0
static int test_profile=2;
#define OPENFLOAT_MOUNT test_profile
#define K_FOREVER 0
#define ARG_UNUSED(x) (void)(x)
#define printk printf
struct k_work { int x; };
static struct k_work offsets_persist_work,gyro_bias_persist_work;
static int calibration_mutex,calibration_zero_sync,calibration_bias_sync;
static struct of_cal_record calibration_saved={.version=1,.profile=2},calibration_input,calibration_reply,calibration_last_restore,disk;
static uint8_t legacy_zero_fields;
static bool calibration_record_loaded,stored_orientation_zero_valid,stored_gyro_bias_valid;
static int32_t stored_orientation_zero[3],stored_gyro_bias[4];
static uint16_t calibration_token,calibration_reply_token,calibration_last_token;
static uint8_t calibration_reply_status,calibration_last_status;
static int calibration_request,calibration_notify,calibration_busy,gyro_cal_status,gyro_cal_notify_pending,gyro_cal_requests,memory_clear_busy;
static bool zero_requested,trace_freeze_pending;
static float cant_offset_deg,pitch_offset_deg;
static struct of_gyro_bias gyro_bias;
static int writes,fail_save,flushes,gaps;
static int atomic_get(int *p){return *p;}
static int atomic_set(int *p,int v){int old=*p;*p=v;return old;}
static void k_mutex_lock(int *p,int x){(void)p;(void)x;}
static void k_mutex_unlock(int *p){(void)p;}
static void k_work_flush(struct k_work *w,int *s){(void)w;(void)s;flushes++;}
static int32_t scale_float(float v,float scale){return (int32_t)roundf(v*scale);}
static int settings_save_one(const char *name,const void *data,size_t len){
 assert(!strcmp(name,"openfloat/cal_v1") && len==24);writes++;if(fail_save)return -EIO;memcpy(&disk,data,len);return 0;
}
static void trace_stream_gap(void){gaps++;}
static bool current_conn=true,ble_notify_enabled=true;
static struct {int attrs[3];} openfloat_svc;
static int notify_failure;
static int bt_gatt_notify(void *conn,int *attr,const void *data,size_t len){
 (void)conn;(void)attr;assert(len==29 && ((const uint8_t *)data)[3]==10);return notify_failure;
}
${helpers}
${notify}
static bool restore(unsigned token,struct of_cal_record value){calibration_input=value;calibration_token=token;calibration_request=2;return service_calibration_backup();}
int main(void){
 // Wire units shared with the JS fixture, including signed values.
 uint8_t wire[28]={0x43,0x41,1,2,3,0,0x41,1,0x1c,0x32,2,0,0x6c,0xee,0xff,0xff,0x2e,0xfb,0xff,0xff,0x37,2,0,0,0xf8,0xff,0xff,0xff};
 struct of_cal_record value;uint16_t token;assert(of_cal_decode(wire,28,&value,&token));
 assert(token==321 && value.value[0]==143900 && value.value[2]==-1234);
 uint8_t report[29];of_cal_report(report,&value,token,1);assert(report[3]==10 && report[6]==1 && (int32_t)of_cal_u32(report+17)==-1234);
 wire[4]=0;assert(!of_cal_decode(wire,28,&value,&token));wire[4]=3;assert(of_cal_decode(wire,28,&value,&token));
 // Legacy boot is read-only and retains both calibrated groups.
 stored_orientation_zero_valid=stored_gyro_bias_valid=true;
 stored_orientation_zero[0]=stored_gyro_bias[0]=2;
 stored_orientation_zero[1]=12300;stored_orientation_zero[2]=-4500;stored_gyro_bias[1]=-1000;
 init_calibration_record();assert(calibration_saved.flags==3 && calibration_saved.value[0]==12300 && calibration_saved.value[2]==-1000 && writes==0);
 calibration_request=1;calibration_token=7;assert(!service_calibration_backup());assert(calibration_reply_status==0 && calibration_reply.value[0]==12300 && writes==0);
 assert(restore(321,value));assert(calibration_reply_status==1 && writes==1 && flushes==4 && gaps==1);
 assert(!memcmp(&disk,&value,sizeof(value)) && fabsf(cant_offset_deg-143.9f)<0.001f && gyro_bias.valid);
 assert(fabsf(gyro_bias.bias[0]*57295.779513f+1234)<0.01f);
 assert(!restore(321,value));assert(calibration_reply_status==1 && writes==1 && gaps==1);
 struct of_cal_record changed=value;changed.value[0]=100;
 assert(!restore(321,changed));assert(calibration_reply_status==4 && writes==1);
 fail_save=1;assert(!restore(322,changed));assert(calibration_reply_status==2 && writes==2 && !memcmp(&calibration_saved,&value,24) && cant_offset_deg>143);
 fail_save=0;changed.profile=1;assert(!restore(323,changed));assert(calibration_reply_status==3 && writes==2);
 changed.profile=2;gyro_bias.status=1;assert(!restore(324,changed));assert(calibration_reply_status==5 && writes==2);gyro_bias.status=2;
 trace_freeze_pending=true;assert(!restore(325,changed));assert(calibration_reply_status==5);trace_freeze_pending=false;
 assert(restore(326,changed));assert(calibration_reply_status==1 && disk.value[0]==100);
 // Normal calibration writes preserve the other calibrated group.
 stored_gyro_bias[1]=42;gyro_bias_persist_work_handler(NULL);assert(disk.value[0]==100 && disk.value[2]==42 && gyro_cal_status==2);
 cant_offset_deg=25.5f;pitch_offset_deg=-1.25f;offsets_persist_work_handler(NULL);assert(disk.value[0]==25500 && disk.value[1]==-1250 && disk.value[2]==42);
 // Reboot: canonical record wins over stale legacy keys, including clearing flags.
 calibration_record_loaded=true;calibration_saved=disk;stored_orientation_zero[1]=999;stored_gyro_bias[1]=999;
 init_calibration_record();assert(stored_orientation_zero[1]==25500 && stored_gyro_bias[1]==42);
 struct of_cal_record empty={.version=1,.profile=2};assert(restore(327,empty));assert(!gyro_bias.valid && cant_offset_deg==0);
 calibration_saved=disk;init_calibration_record();assert(!stored_orientation_zero_valid && !stored_gyro_bias_valid);
 // A notification error retries; disconnect releases the lock without claiming delivery.
 calibration_notify=calibration_busy=1;notify_failure=-EIO;notify_calibration_backup();assert(calibration_busy && calibration_notify);
 current_conn=false;notify_calibration_backup();assert(!calibration_busy && !calibration_notify);
 current_conn=true;notify_failure=0;calibration_notify=calibration_busy=1;notify_calibration_backup();assert(!calibration_busy && !calibration_notify);
 // Profile 0 legacy split offsets migrate; canonical clearing overrides them.
 test_profile=0;calibration_saved=(struct of_cal_record){.version=1,.profile=0};
 calibration_record_loaded=false;stored_orientation_zero_valid=stored_gyro_bias_valid=false;
 legacy_zero_fields=3;cant_offset_deg=12.5f;pitch_offset_deg=-2.25f;init_calibration_record();
 assert(calibration_saved.flags==1 && calibration_saved.value[0]==12500 && calibration_saved.value[1]==-2250);
 calibration_saved=(struct of_cal_record){.version=1,.profile=0};calibration_record_loaded=true;
 cant_offset_deg=88;pitch_offset_deg=99;init_calibration_record();assert(cant_offset_deg==0 && pitch_offset_deg==0);
 return 0;
}`;
  writeFileSync(join(dir,'calibration.c'),code);
  const build=spawnSync('cc',['-std=c11','-Wall','-Wextra','-Werror','-I',fileURLToPath(new URL('../firmware/src',import.meta.url)),join(dir,'calibration.c'),'-lm','-o',join(dir,'calibration')],{encoding:'utf8'});
  assert.equal(build.status,0,build.stderr);
  const run=spawnSync(join(dir,'calibration'),[],{encoding:'utf8'});assert.equal(run.status,0,run.stderr);
});
