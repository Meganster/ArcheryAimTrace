// Device calibration uses integers so a backup restores the exact stored values.
export function validateDeviceCalibration(input) {
  if (!input || !Number.isInteger(input.profile) || input.profile < 0 || input.profile > 2 ||
      !Number.isInteger(input.flags) || input.flags < 0 || input.flags > 3 ||
      !Array.isArray(input.values) || input.values.length !== 5) throw new Error("Invalid device calibration record.");
  const values = input.values.map((n, i) => {
    if (!Number.isInteger(n) || Math.abs(n) > (i < 2 ? 360000 : 5000) ||
        (!(input.flags & (i < 2 ? 1 : 2)) && n !== 0)) throw new Error("Invalid calibration values or units.");
    return n;
  });
  return { profile: input.profile, flags: input.flags, values };
}
export function parseDeviceCalibrationFrame(bytes, offset = 0) {
  if (bytes.length - offset < 29 || bytes[offset] !== 79 || bytes[offset + 1] !== 70 ||
      bytes[offset + 2] !== 1 || bytes[offset + 3] !== 10) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset + offset, 29);
  const token = v.getUint16(4, true), status = v.getUint8(6);
  if (!token || status > 5) return null;
  try {
    return { token, status, ...validateDeviceCalibration({ profile: v.getUint8(7), flags: v.getUint8(8),
      values: Array.from({ length: 5 }, (_, i) => v.getInt32(9 + i * 4, true)) }) };
  } catch { return null; }
}
export function encodeDeviceCalibration(input, token) {
  const record = validateDeviceCalibration(input);
  if (!Number.isInteger(token) || token < 1 || token > 65535) throw new Error("Invalid calibration request token.");
  const bytes = new Uint8Array(28), v = new DataView(bytes.buffer);
  bytes.set([67, 65, 1, record.profile, record.flags, 0]); v.setUint16(6, token, true);
  record.values.forEach((n, i) => v.setInt32(8 + i * 4, n, true));
  return bytes;
}
const FORMAT = "archeryaimtrace-device-calibration";
export function createDeviceCalibrationBackup(record) {
  return { format: FORMAT, version: 1, createdAt: new Date().toISOString(),
    units: "mdeg,mdeg,mdps,mdps,mdps", calibration: validateDeviceCalibration(record) };
}
export function readDeviceCalibrationBackup(file) {
  if (file?.format !== FORMAT || file.version !== 1 || file.units !== "mdeg,mdeg,mdps,mdps,mdps")
    throw new Error("Choose an ArcheryAimTrace device calibration backup (version 1).");
  return validateDeviceCalibration(file.calibration);
}
