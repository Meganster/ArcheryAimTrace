/* SPDX-License-Identifier: Apache-2.0 */
#ifndef AIMTRACE_CALIBRATION_RECORD_H
#define AIMTRACE_CALIBRATION_RECORD_H
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <string.h>

/* One Settings value: level zero and gyro bias commit or fail together. */
struct of_cal_record {
	uint8_t version, profile, flags, reserved;
	int32_t value[5]; /* cant/pitch mdeg, gyro X/Y/Z mdps */
};
_Static_assert(sizeof(struct of_cal_record) == 24, "stable calibration record");

static inline bool of_cal_valid(const struct of_cal_record *r)
{
	if (r->version != 1 || r->profile > 2 || r->flags > 3 || r->reserved) return false;
	for (int i = 0; i < 5; i++) {
		int32_t limit = i < 2 ? 360000 : 5000;
		if (r->value[i] < -limit || r->value[i] > limit) return false;
		if (!(r->flags & (i < 2 ? 1 : 2)) && r->value[i]) return false;
	}
	return true;
}

static inline uint32_t of_cal_u32(const uint8_t *p)
{
	return (uint32_t)p[0] | (uint32_t)p[1] << 8 |
	       (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}

static inline void of_cal_put32(uint8_t *p, uint32_t value)
{
	for (int i = 0; i < 4; i++) p[i] = (uint8_t)(value >> (8 * i));
}

static inline bool of_cal_decode(const uint8_t *p, size_t len,
		struct of_cal_record *r, uint16_t *token)
{
	if (len != 28 || p[0] != 'C' || p[1] != 'A' || p[2] != 1 || p[5]) return false;
	*r = (struct of_cal_record){ .version = 1, .profile = p[3], .flags = p[4] };
	*token = (uint16_t)p[6] | (uint16_t)p[7] << 8;
	for (int i = 0; i < 5; i++) r->value[i] = (int32_t)of_cal_u32(p + 8 + 4 * i);
	return *token && of_cal_valid(r);
}

static inline void of_cal_report(uint8_t out[29], const struct of_cal_record *r,
		uint16_t token, uint8_t status)
{
	memset(out, 0, 29);
	out[0] = 'O'; out[1] = 'F'; out[2] = 1; out[3] = 10;
	out[4] = (uint8_t)token; out[5] = (uint8_t)(token >> 8);
	out[6] = status; out[7] = r->profile; out[8] = r->flags;
	for (int i = 0; i < 5; i++) of_cal_put32(out + 9 + 4 * i, (uint32_t)r->value[i]);
}
#endif
