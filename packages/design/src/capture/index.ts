/**
 * SI-003 plan capture: the deterministic core of plan upload and confirm-geometry. Scale maths
 * (pixels to millimetres from a user reference) and the confirm-geometry gate (nothing is scored
 * until the user confirms). The upload (presigned S3), the wall-detection pass and the confirm UI
 * are wired on top of this in the app and API.
 */
export * from './scale';
export * from './confirm';
