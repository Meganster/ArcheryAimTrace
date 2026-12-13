# BLE Control Commands

The firmware exposes a BLE **control characteristic**
(`8f3f3b10-0f5a-4f4c-9a2d-000000000003`) that accepts ASCII commands. The web
app sends these for you from the Dashboard and Settings, but you can also send
them directly from a BLE tool such as `tools/archeryaimtrace_ble_client.py` for
bring-up and debugging.

---

## Stream control

- `start` — Enable live notifications (also triggers a count-sync frame).
- `stop` — Disable live notifications.
- `streamrate:<n>` — Set the BLE live stream divider: `1`, `2`, `5`, `10`, or
  `20` (about 1110, 555, 222, 111, or 55 Hz).

## Calibration

- `zero` — Capture the current roll and pitch and save them as permanent level
  offsets in RRAM. Yaw is still display-only in the browser and is not persisted
  by firmware.

## Shot detection

- `thresh:<g>` — Release detection threshold in g, clamped to `2.0`–`30.0`.
- `shottrigger` — Generate a synthetic shot event for bench testing the
  detection, stored-shot upload, trace freeze, and ack path.
- `shotreset` — Reset the persisted lifetime shot count and 32-bit shot ID to 0;
  also clears the stored-shot backlog.
- `shotset:<n>` — Set the persisted shot count and 32-bit shot ID to `n` (e.g.
  correct a miscount).
- `shotack:<n>` — Confirm shot ID `n` was saved by the browser; frees its stored
  slot. The ID is the 32-bit device shot ID from the stored-shot frame.
- `shotdump` — Request upload of any stored-shot backlog plus a storage-status
  frame.
- `tracereq:<n>` — Request chunked upload of the stored trace for 32-bit shot ID
  `n`; if the trace slot is missing, firmware returns a trace-status frame so
  the browser can ack the metadata without waiting for chunks.

## Power management

- `wakesens:<g>` — Wake-up accelerometer threshold, clamped to `0.5`–`8.0` g.
- `sleeptime:<s>` — Deep sleep timeout in seconds, clamped to `5`–`600`.
  Fresh firmware defaults to 300 s.
- `sleepsens:<g>` — Idle movement threshold to stay awake, `0.05`–`0.50` g.
- `autosleep:<0|1>` — Enable or disable inactivity-triggered deep sleep.

## Trace buffer

- `bufrate:<hz>` — Trace buffer rate: `0`, `52`, `104`, or `208` Hz.
- `bufnvs:<0|1>` — Toggle RRAM persistence for buffered traces.
- `followms:<ms>` — Post-release trace freeze delay, clamped to `0`–`3000` ms.

---

> Settings sent from the app are cached locally and persisted on the device when
> the firmware supports the command. If an older device still has a short
> persisted sleep timeout, send `sleeptime:300` once to migrate it.


## Device memory (64-shot firmware)

- `memstat`: request a type-9 memory report (29 bytes, protocol 1).
- `memclear:<token>`: clear event records and traces, preserving lifetime count,
  calibration and all browser records. Token is an integer from 1 to 65535.
  A repeat of the last token returns its result without deleting new records.
  Other controls are ignored while deletion is busy; `memstat` remains accepted.

Report offsets: schema u8 at 4 (1); result u8 at 5 (0 ready, 1 busy, 2 cleared,
3 failed); retained trace count u16 at 6; capacity u16 at 8; pending imports u16
at 10; latest retained trace ID u32 at 12 (0 if empty); operation token u16 at 16;
persistent recording enabled u8 at 18; capture enabled u8 at 19. Multibyte values
are little-endian. Remaining bytes are reserved. Success must be confirmed by a
matching token and empty trace/event counts, not by a successful BLE write alone.
A failed clear can be partial. Query again before retrying with a new token.


## Device calibration backup (web build 168)

`calget:<token>` requests a fresh stored calibration snapshot; token is a nonzero
uint16. Restore is a 28-byte binary write to the same control characteristic:

| Offset | Type | Value |
| --- | --- | --- |
| 0 | 2 bytes | ASCII `CA` |
| 2 | u8 | Schema 1 |
| 3 | u8 | Firmware mount: 0 legacy, 1 inverted, 2 left USB-to-string |
| 4 | u8 | Flags: bit 0 level zero valid; bit 1 gyro bias valid |
| 5 | u8 | Reserved, must be 0 |
| 6 | u16 | Request token, nonzero |
| 8, 12 | i32 | Cant and pitch zero, milli-degrees, ±360000 |
| 16, 20, 24 | i32 | Mounted gyro XYZ bias, milli-degrees/second, ±5000 |

All multibyte values are little-endian. A group's values must be zero when its
valid flag is clear. Invalid packets fail validation before any write. A restore
must match the compiled mounting profile. A repeated last restore token with the
same values returns its previous result without rewriting; changed values with
the same token are rejected. Tokens are request correlation, not authentication.

Replies use the live characteristic: protocol 1, type 10, 29 bytes. Token u16 at
4, status u8 at 6, profile u8 at 7, flags u8 at 8, five i32 values at 9/13/17/21/25.
Statuses: 0 snapshot, 1 restore committed, 2 storage write failed, 3 profile mismatch,
4 invalid/conflicting request, 5 busy. Values describe the current committed
snapshot, including on failure. Read has no flash-write side effect. Restore
writes all fields to one Settings value before applying them. Ordinary zero/bias
writes are flushed before reading or restoring. Active gyro measurement, queued
zero/gyro measurement, post-shot capture and memory deletion can return busy.

The frontend accepts only the matching token and connection, and verifies the
returned values on restore. A lost response is an unknown outcome: reconnect and
export again to check. During a request other control writes are ignored, except
start/stop needed for connection recovery. Interrupted replies release the lock
when disconnected. Use the same physical sensor and mounting; the backup has no
serial number, browser calibration, magnetometer calibration or aiming center.
