# Trace zoom in Review

Use the three camera controls to choose how much of a saved trace you see.

- **Auto** fits the trace as it plays. The camera zooms out smoothly as more
  of the trace appears. When you scrub to a different time, the view adjusts
  immediately to the portion of the trace visible at that time.
- **Aim** fits the segment from the start of the reference window to the
  detector event and pauses there. Press **Play** to switch back to **Auto**.
- **Full trace** shows all points the camera can project at a single scale.

Use the mouse wheel or pinch to zoom. Drag to pan. Select **Auto** to reset
the view. The target and trace always zoom together.

To switch off the experimental camera for the current review, open **View**
and select **Physical**, **Normalized**, or **Auto fit**.

## Why part of a trace may be missing

The camera skips points more than 80° from the reference direction and points
whose forward rays miss the target plane. These points do not affect the zoom
level. Review displays a warning, and the recorded angles remain available
under **Angles**. This display limit leaves the raw data, analysis, score,
and firmware unchanged.

## Verification

- `test/review-camera.test.js` checks zoom during playback, projection limits,
  proportions, panning, seeking, and resizing.
- `scripts/check-review-camera.mjs` reads the path to an exported recording
  from `SHOT_FILE`. It checks manual zoom and pan, **Auto**, playback, and the
  mobile layout. It also verifies that the recording stays unchanged. Use a
  local export and keep personal recordings out of the repository.
