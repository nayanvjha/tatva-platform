/**
 * The single ErrorCode catalogue for both realms (08 §1.9). Statuses are fixed per code.
 * Clients branch on `code`, never on `message`. Adding a code means adding it here and
 * recording it in CHANGELOG.md.
 */
export const ERROR_STATUS = {
  // Generic and platform
  VALIDATION_FAILED: 400,
  MALFORMED_JSON: 400,
  INVALID_CURSOR: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  UNAUTHENTICATED: 401,
  SESSION_EXPIRED: 401,
  FORBIDDEN: 403,
  CSRF_REJECTED: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  INVALID_STATE: 409,
  IDEMPOTENCY_IN_PROGRESS: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  IDEMPOTENCY_KEY_REUSED: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  MAINTENANCE: 503,
  // Account, auth and consent (app)
  OTP_INVALID: 401,
  OTP_EXPIRED: 401,
  OTP_LOCKED: 423,
  OTP_COOLDOWN: 429,
  STEP_UP_REQUIRED: 403,
  CONSENT_REQUIRED: 403,
  NOTICE_NOT_CURRENT: 409,
  CONSENT_INCOMPLETE: 422,
  ACCOUNT_SUSPENDED: 403,
  DELETION_PENDING: 403,
  ROLE_REQUIRED: 403,
  ROLE_NOT_HELD: 403,
  ROLE_ALREADY_HELD: 409,
  EMAIL_TOKEN_INVALID: 422,
  DELETION_ALREADY_PENDING: 409,
  EXPORT_IN_PROGRESS: 409,
  EXPORT_NOT_READY: 409,
  LOCKED_PREFERENCE: 422,
  // Professional, taxonomy, files, portfolio, verification (app)
  PROFESSIONAL_PROFILE_EXISTS: 409,
  COA_REQUIRED: 422,
  CATEGORY_INACTIVE: 422,
  CATEGORY_NOT_HELD: 422,
  CATEGORY_LIMIT: 422,
  SERVICE_NOT_IN_CATEGORY: 422,
  FILE_TOO_LARGE: 413,
  FILE_TYPE_NOT_ALLOWED: 400,
  FILE_PURPOSE_NOT_ALLOWED: 403,
  UPLOAD_MISSING: 409,
  FILE_NOT_READY: 422,
  FILE_IN_USE: 409,
  LIMIT_REACHED: 409,
  ORDER_MISMATCH: 409,
  PAIR_INVALID: 422,
  CANNOT_PUBLISH: 422,
  PROJECT_HELD: 409,
  PUBLISHING_SUSPENDED: 403,
  MISSING_DOCUMENTS: 422,
  VERIFICATION_OPEN: 409,
  NO_OPEN_CASE: 409,
  DOCUMENT_NOT_REPLACEABLE: 422,
  // Messaging, consultations, safety, network (app)
  BLOCKED: 403,
  PRO_NOT_ACCEPTING: 422,
  SELF_TARGET: 422,
  ENQUIRY_LIMIT: 429,
  CONVERSATION_CLOSED: 409,
  DECLINE_NOT_ALLOWED: 409,
  INVALID_SLOTS: 422,
  CONSULTATION_LIMIT: 429,
  NOT_REQUESTED: 409,
  EXPIRED: 409,
  CALL_LINK_INVALID: 422,
  BLOCK_EXISTS: 409,
  REPORT_EXISTS: 409,
  // Design Studio Phase 1 (28-DESIGN-STUDIO doc 09)
  STUDIO_DESIGN_NOT_FOUND: 404,
  // Studio curation (TC-2, TC2.4; D-TC-14)
  STUDIO_IDEA_NOT_ELIGIBLE: 422,
  STUDIO_DESIGN_EXISTS: 409,
  STUDIO_CATEGORY_NOT_FOUND: 404,
  STUDIO_CATEGORY_EXISTS: 409,
  STUDIO_CATEGORY_NOT_ACTIVE: 409,
  STUDIO_CATEGORY_IN_USE: 409,
  // Design studio slice (26-AI-DESIGN-PLATFORM doc 03)
  DESIGN_PROJECT_NOT_FOUND: 404,
  DESIGN_SHARE_NOT_FOUND: 404,
  DESIGN_LIMIT_REACHED: 422,
  // ARD 11: the approximate room could not be made; `details.reason` is an ApproximateSceneFailure.
  WORKSPACE_SCENE_INVALID: 422,
  DESIGN_ROOM_REQUIRED: 422,
  DESIGN_VERSION_CONFLICT: 409,
  // EC-011a (D-EC-11A01): only a version made with AI is exported with the mark.
  REDESIGN_EXPORT_NOT_AI: 409,
  // ARD 13 (D-ARD-20): an AI image not yet approved by moderation (or held) cannot be shared, sent
  // or exported; `details.state` is `checking` or `held`.
  AI_OUTPUT_UNDER_REVIEW: 409,
  // Home projects (BF-081 / DS-009): writes inside an archived project
  PROJECT_ARCHIVED: 409,
  // Scene v2 (TB-8): a v1 save over a scene that uses v2-only parts (D-TB-57), and an override of
  // a geometry or regulation rule (D-TB-61)
  DESIGN_SCENE_NEWER: 409,
  DESIGN_OVERRIDE_NOT_ALLOWED: 422,
  // EC-012 stage 1 = DS-037: a plan room that cannot be drawn as a room scene, and a second link
  ROOM_NOT_PROJECTABLE: 422,
  ROOM_ALREADY_LINKED: 409,
  // Design assistant (TB-9, D-TB-71, D-TB-79): layouts asked while brief conflicts are open (send
  // `anyway` to go ahead), and a session written by another request since it was read
  DESIGN_BRIEF_CONFLICT: 409,
  DESIGN_ASSISTANT_STALE: 409,
  // Boards (MB-3, prompt 04 section 8.3)
  BOARD_NOT_FOUND: 404,
  BOARD_LIMIT_REACHED: 422,
  BOARD_ITEM_LIMIT_REACHED: 422,
  BOARD_NOTE_LIMIT_REACHED: 422,
  BOARD_ITEM_EXISTS: 409,
  BOARD_ITEM_KIND_UNAVAILABLE: 422,
  BOARD_SHARE_KIND_UNAVAILABLE: 422,
  BOARD_SHARE_TARGET_INVALID: 422,
  BOARD_SHARE_NOT_FOUND: 404,
  BOARD_ITEM_SOURCE_UNAVAILABLE: 404,
  // A4 board canvas and export (Part 11, D-A4-04, D-A4-05)
  BOARD_CANVAS_CONFLICT: 409,
  BOARD_CANVAS_LIMIT_REACHED: 422,
  BOARD_CANVAS_INVALID: 422,
  BOARD_EXPORT_NOT_FOUND: 404,
  // Ideas (MB-4, prompt 05 section 8.3)
  IDEA_NOT_FOUND: 404,
  STYLE_LIMIT: 422,
  /** MB-7: more than 3 preferred styles or 3 preferred rooms. */
  PREFS_TOO_MANY: 422,
  STYLE_NOT_ACTIVE: 422,
  // MB-6 content operations
  STYLE_IN_USE: 409,
  RIGHTS_INCOMPLETE: 422,
  REMOVAL_REQUEST_EXISTS: 409,
  TAG_NOT_FOUND: 404,
  // MB-8 AI platform
  AI_LIMIT_REACHED: 429,
  AI_POLICY_BLOCKED: 422,
  AI_CONSENT_REQUIRED: 403,
  AI_PHOTO_UNCLEAR: 422,
  AI_PHOTO_REFUSED: 422,
  AI_DISABLED: 503,
  AI_RUN_IN_PROGRESS: 409,
  // TC-15 (D-EV-06): a library asset whose licence does not allow AI features, or any training use.
  AI_INPUT_NOT_ALLOWED: 422,
  AI_RUN_NOT_CANCELLABLE: 409,
  AI_RUN_NOT_FOUND: 404,
  // TB-3: editing a brief version that was sent (D-TB-25)
  AI_BRIEF_LOCKED: 409,
  // TB-11 professional tools (D-TB-99, D-TB-103 to D-TB-105)
  PRO_TOOLS_UNAVAILABLE: 422,
  PRO_DOCUMENT_NOT_FOUND: 404,
  PRO_DOCUMENT_LOCKED: 409,
  PRO_DOCUMENT_INCOMPLETE: 422,
  // Admin realm
  INVALID_CREDENTIALS: 401,
  STAFF_LOCKED: 423,
  CHALLENGE_EXPIRED: 401,
  TOTP_INVALID: 401,
  TOTP_ENROLMENT_REQUIRED: 403,
  INVITE_INVALID: 422,
  STAFF_ROLE_REQUIRED: 403,
  REASON_REQUIRED: 400,
  REASON_CODE_REQUIRED: 422,
  COA_CHECK_REQUIRED: 422,
  USE_BODY_SEARCH: 422,
  IN_USE: 409,
  LAST_SUPER_ADMIN: 409,
  SELF_ACTION_NOT_ALLOWED: 403,
  SETTING_INVALID: 422,
  IP_NOT_ALLOWED: 403,
  ALREADY_EXISTS: 409,
  DECISION_INCOMPLETE: 422,
  ACTION_NOT_APPLICABLE: 422,
  GRANT_REQUIRED: 403,
  // Design Studio community (community Phase 1, COMMUNITY_API_SPECIFICATION section 1). Hidden,
  // unpublished, blocked or not-owned items answer 404, never 403.
  COMMUNITY_DISABLED: 404,
  STUDIO_POST_NOT_FOUND: 404,
  STUDIO_COMMENT_NOT_FOUND: 404,
  MEMBER_PROFILE_NOT_FOUND: 404,
  HANDLE_TAKEN: 409,
  POST_NOT_EDITABLE: 409,
  POST_LIMIT_REACHED: 429,
  CREDIT_NOT_PENDING: 409,
  LIBRARY_ASSET_NOT_FOUND: 404,
  LICENCE_EXPIRED: 409,
  BLOCKED_TEXT: 422,
  // Member controls, Track C Part 6a (D-TC-96)
  INTERESTS_TOO_MANY: 422,
  INTERESTS_UNKNOWN: 422,
  // Content library, Track C Part 3 (TC3.2)
  LIBRARY_TRANSITION_REFUSED: 409,
  LIBRARY_SOURCE_NOT_FOUND: 404,
  LIBRARY_LICENCE_NOT_FOUND: 404,
  LIBRARY_CHANNEL_REFUSED: 422,
  LICENCE_IMMUTABLE: 409,
  // TC3.4: the import job J-36 refused (`details.reason`, `LibraryImportRefusal`).
  LIBRARY_IMPORT_REFUSED: 409,
  // Project record, Track A PR-1 (D-PR1-11): an action the project's state does not allow, and an accept or
  // decline of an estimate that is no longer the newest sent version with that total (409, not 412: no route
  // answers 412 and the house pattern for a stale write is 409).
  PROJECT_STATE: 409,
  ESTIMATE_STALE: 409,
  // PR1.2 (D-PR1-28): a send the draft cannot make yet (`details.reason`: `empty`, `unpriced` with
  // `details.line_nos`, or `change_reason`).
  ESTIMATE_INCOMPLETE: 422,
  // DS-063 drawing sheets (D-DS-254): the asked plan version is not stored, or a named level is not in it.
  PLAN_VERSION_NOT_FOUND: 409,
  PLAN_LEVEL_NOT_FOUND: 422,
  // DS-032 and DS-033 run by BF-092: a real catalogue import with any bad row (`details.rows`), a
  // finish slug already used, and a texture map refused by its licence (`details.reason`).
  CATALOGUE_IMPORT_INVALID: 422,
  FINISH_SLUG_TAKEN: 409,
  FINISH_MAP_LICENCE_REFUSED: 409,
  // Scenario 2 W0.06: a design asset publish or upload whose right does not allow display or is not
  // in force; a variant slot already holding a live upload; a 3D file the validator refused
  // (`details.reasons`, each with the measured value and the cap).
  RIGHTS_REQUIRED: 409,
  SLOT_TAKEN: 409,
  ASSET_REJECTED: 422,
  // BF-140 running DS-059 to DS-061: one answer for every shared-read failure (revoked, expired, deleted,
  // switched off, malformed), an invitation that already exists, an invitation to the owner's own
  // number, a sharing or comment limit, a comment edit after the window, a mention of someone not on
  // the plan, and a send into a conversation that cannot take it (`details.reason`).
  PLAN_SHARE_NOT_FOUND: 404,
  PLAN_MEMBER_EXISTS: 409,
  PLAN_INVITE_OWN_NUMBER: 422,
  PLAN_SHARE_LIMIT_REACHED: 429,
  PLAN_COMMENT_LIMIT_REACHED: 429,
  PLAN_COMMENT_EDIT_CLOSED: 409,
  PLAN_MENTION_NOT_ALLOWED: 422,
  PLAN_SEND_TARGET_INVALID: 422,
  // DS-058 run by BF-131: a rate card file with any bad row (`details.rows`); a card action its
  // state does not allow, or a publish by the staff member who entered it (`details.reason`
  // `state` or `same_staff`); no published card for the plan's city; a quote action its state does
  // not allow (`details.reason`); a quotation already linked to this plan.
  RATE_CARD_INVALID: 422,
  RATE_CARD_STATE: 409,
  PLAN_ESTIMATE_NO_CARD: 422,
  PLAN_QUOTE_STATE: 409,
  PLAN_QUOTE_LINKED: 409,
  // W0.02 (I16): accepting a quote made for a plan version that is no longer current
  // (`details.quote_version`, `details.current_version`); nothing is accepted.
  QUOTE_STALE: 409,
  // W1.02: a scorecard run decided with fewer than two raters (`details.raters`, `details.needed`).
  RATERS_MISSING: 409,
  // W1.02: a capability switched on while its latest scorecard says reject or do not use
  // (`details.capabilities`).
  SCORECARD_BLOCKED: 409,
  // W1.07: a save or restore that breaks a plan lock (`details.breaches`); no version is written.
  PLAN_LOCKED: 409,
  // W1.07: an editor stopping a lock someone else added.
  PLAN_LOCK_NOT_ALLOWED: 403,
  // W1.07: a lock with this id is already kept on the plan.
  PLAN_LOCK_EXISTS: 409,
  // W1.09: drawing issues. "For construction" before a professional review; a retry of an issue
  // that has not failed. A missing version answers the existing PLAN_VERSION_NOT_FOUND.
  ISSUE_PURPOSE_NOT_ALLOWED: 422,
  ISSUE_NOT_FAILED: 409,
  // W2.10: a combined A3 set with no part included; an issue that is not of the asked version.
  A3_SET_EMPTY: 422,
  ISSUE_NOT_FOR_VERSION: 422,
  // W3.01: exact product specification lines and colour codes.
  SPEC_CODE_UNSOURCED: 422,
  SPEC_EXACT_REQUIRED: 422,
  SPEC_SURFACE_MISMATCH: 422,
  SPEC_PRODUCT_RETIRED: 422,
  SPEC_PRODUCT_NOT_FOUND: 422,
  SPEC_SUBJECT_NOT_FOUND: 422,
  SPEC_LOCKED: 409,
  SPEC_STALE: 409,
  // W3.03: modular cabinets (a module kind not allowed on its tier, or a run on a missing level).
  MODULES_INVALID: 422,
  // W3.05: a wall panel region past its wall or the floor height, or two designs overlapping.
  PANELS_INVALID: 422,
  // AHS-P02.5: a part command refused for a part-spec rule; details `{ rule, param }`, never the
  // submitted value.
  PART_SPEC_INVALID: 422,
  // AHS-P02.4: a geometry preview could not be built (the run failed, timed out or passed a limit).
  GEOMETRY_FAILED: 422,
  // AHS-P02.6: a Tatva AI part proposal that expired, was already reviewed, or no longer builds to
  // the spec it showed (its spec hash differs on the current version).
  PART_PROPOSAL_EXPIRED: 409,
  // AHS-P02.8: approve refused because the built preview of the proposal failed a layer 2 part
  // check (overlap, floating part, size off the spec); details `{ finding_ids }`, ids only.
  PART_CHECKS_FAILED: 409,
  // W3.02: physical sample approval.
  FILE_NOT_ALLOWED: 422,
  SAMPLE_ALREADY_RECORDED: 409,
  SAMPLE_PHOTO_REQUIRED: 409,
  SAMPLE_STALE: 409,
  SAMPLE_NO_PROJECT: 409,
  SAMPLE_PENDING: 409,
  SAMPLE_DECIDED: 409,
  SPEC_SAMPLE_REQUIRED: 409,
  SPEC_HAS_SAMPLES: 409,
  // BF-141 running DS-054 and DS-055: a reviewer or visitor the policy does not allow, a second
  // open request, a move the current state does not allow (`details.status`), an expired request,
  // a request limit, a comment anchor that is not on the version, a stale visit version, a bad
  // measurement (`details.reason`), approval before "Site verified", after completion, or by the
  // same person twice.
  PLAN_REVIEW_NOT_ELIGIBLE: 422,
  PLAN_REVIEW_DUPLICATE: 409,
  PLAN_REVIEW_STATE: 409,
  PLAN_REVIEW_EXPIRED: 410,
  PLAN_REVIEW_LIMIT_REACHED: 429,
  PLAN_REVIEW_ANCHOR_INVALID: 422,
  PLAN_SITE_NOT_ELIGIBLE: 422,
  PLAN_SITE_DUPLICATE: 409,
  PLAN_SITE_STATE: 409,
  PLAN_SITE_EXPIRED: 410,
  PLAN_SITE_VERSION_STALE: 409,
  PLAN_SITE_MEASUREMENT_INVALID: 422,
  PLAN_APPROVAL_NOT_READY: 409,
  PLAN_APPROVAL_LOCKED: 409,
  PLAN_APPROVAL_SAME_PERSON: 409,
  // EC-004 catalogue supply (D-EC-05, D-EC-06): approval of a product whose source has no current
  // written permission on file; a correction made against an older version; a slug already used
  // by a brand, supplier or product; a GTIN or maker SKU already on another variant
  // (`details.field`); a merge the two products cannot make (`details.reason`).
  CATALOGUE_PERMISSION_MISSING: 409,
  CATALOGUE_VERSION_STALE: 409,
  CATALOGUE_SLUG_TAKEN: 409,
  CATALOGUE_DUPLICATE: 409,
  CATALOGUE_MERGE_REFUSED: 409,
  // EC-005 catalogue ingestion (D-EC-05): an import the source's permission does not allow
  // (`details.reason`: no_permission, source_not_active, tatva_own, no_fetch_use,
  // no_fetch_address, outside_fetch_address); a sheet that cannot be read (`details.reason`:
  // format, unreadable, empty, too_many_rows); a retry or cancel the import's state refuses.
  CATALOGUE_INGEST_NOT_PERMITTED: 409,
  CATALOGUE_INGEST_FILE: 422,
  CATALOGUE_INGEST_STATE: 409,
  // EC-017 (0.113.0, TATVA-DOCS/36 Prompt 017): the signed-in account is not a live member of a
  // supplier organisation; the phone number already belongs to a live membership; the enquiry is
  // closed; the product's supplier cannot take enquiries now (not active, or nobody to answer).
  SUPPLIER_NOT_MEMBER: 403,
  SUPPLIER_MEMBER_TAKEN: 409,
  SUPPLIER_ENQUIRY_CLOSED: 409,
  SUPPLIER_NOT_ENQUIRABLE: 409,
  // EC-018 (0.114.0, TATVA-DOCS/36 Prompt 018): a project has the most live redesign links it can
  // have (D-EC-1803); a redesign cannot go into that conversation (closed, blocked, not yours).
  REDESIGN_SHARE_LIMIT_REACHED: 429,
  REDESIGN_SEND_TARGET_INVALID: 422,
  // G-05 collections (0.139.0). `FEATURE_OFF`: a feature whose switch is off answers 404 (API_PLAN 1).
  FEATURE_OFF: 404,
  COLLECTION_NOT_FOUND: 404,
  COLLECTION_ITEM_NOT_FOUND: 404,
  // G-10: a project the caller cannot use (never 403), an asset whose id does not match its kind or
  // whose row the caller cannot read, and a project at `projects.max_members`.
  PROJECT_NOT_FOUND: 404,
  // W0.03: a job's home project is not owned by the job's homeowner.
  PROJECT_MISMATCH: 409,
  // W0.04: a live approval of that subject version by the same role exists; the version approved is
  // not the subject's current one.
  APPROVAL_CONFLICT: 409,
  APPROVAL_STALE: 409,
  ASSET_KIND_MISMATCH: 422,
  MEMBER_LIMIT_REACHED: 422,
  // G-11: a mask with nothing to change, one that covers everything, and one whose size cannot be
  // scaled to the base picture (a different shape).
  MASK_EMPTY: 422,
  MASK_FULL: 422,
  MASK_SIZE: 422,
  // G-13: an op batch that changes the same field of the same element another writer changed since
  // `base_version` (`details.conflicts`, `details.version`), and a document at `canvas.limits`.
  CANVAS_VERSION_CONFLICT: 409,
  CANVAS_LIMIT_REACHED: 422,
  // Scenario 2 W2.02: Make a brief needs a canvas in a project; an approved board brief is read only.
  CANVAS_NOT_IN_PROJECT: 409,
  BRIEF_APPROVED: 409,
  BRIEF_NOT_APPROVED: 409,
  // G-15: one export at a time per canvas; comments refused to a viewer; a revoked or expired link
  // (the same answer as an unknown one); a version number the canvas does not have.
  CANVAS_EXPORT_ACTIVE: 409,
  CANVAS_COMMENT_NOT_ALLOWED: 403,
  CANVAS_SHARE_REVOKED: 404,
  CANVAS_VERSION_NOT_FOUND: 404,
  // G-24: a run asked for with fewer available credits than its price (`details.price`,
  // `details.available`); a revoke larger than the balance.
  INSUFFICIENT_CREDITS: 409,
  // G-26: a failed job that is no longer in its queue's failed set (removed or already retried).
  JOB_NOT_RETRYABLE: 409,
  CREDITS_BELOW_ZERO: 422,
  TAXONOMY_NODE_NOT_FOUND: 404,
  // The write guard on `collection_items` (0071): no displayable licence, a source not published, a
  // member post, an AI concept without the "Made with AI" mark.
  LICENCE_NOT_DISPLAYABLE: 422,
  COLLECTION_ITEM_NOT_PUBLISHED: 422,
  COLLECTION_ITEM_NOT_ALLOWED: 422,
  COLLECTION_ITEM_AI_LABEL: 422,
  // A node still filed against items or collections cannot be removed (retire it instead).
  TAXONOMY_IN_USE: 409,
  // G-06 staff writes (0.140.0): the item is already in the collection; another staff member saved
  // first (`details.current`); a publish below the thin-page rule (`details.min_live_items`).
  COLLECTION_ITEM_EXISTS: 409,
  COLLECTION_STALE: 409,
  COLLECTION_THIN: 422,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export const ERROR_CODES = Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]];

export function statusForCode(code: ErrorCode): number {
  return ERROR_STATUS[code];
}

/**
 * Default developer-facing messages. They never echo input or contain personal data
 * (08 §1.8). Screens show their own copy keyed by `code`.
 */
export const DEFAULT_ERROR_MESSAGE: Partial<Record<ErrorCode, string>> = {
  VALIDATION_FAILED: 'The request failed validation.',
  QUOTE_STALE: 'This quote is for an older version of the plan. Ask for a new quote.',
  RATERS_MISSING: 'Two staff raters must rate this run before it is decided.',
  SCORECARD_BLOCKED:
    'This capability cannot be switched on: its latest Tatva AI scorecard says reject or do not use.',
  PLAN_LOCKED: 'This change would undo something the plan keeps.',
  PLAN_VERSION_NOT_FOUND: 'That version of the plan does not exist.',
  ISSUE_PURPOSE_NOT_ALLOWED:
    'Drawings are issued for construction only after a professional has reviewed the plan.',
  ISSUE_NOT_FAILED: 'Only an issue whose drawing failed can be made again.',
  A3_SET_EMPTY: 'Choose at least one kind of sheet for the drawing set.',
  ISSUE_NOT_FOR_VERSION: 'That drawing issue is not of this plan version.',
  SPEC_CODE_UNSOURCED: 'A colour code needs its source (the maker shade card or a licensed table).',
  SPEC_EXACT_REQUIRED:
    'This line needs the exact product: choose a maker code or SKU, not only a finish.',
  SPEC_SURFACE_MISMATCH: 'That finish is not made for this surface.',
  SPEC_PRODUCT_RETIRED: 'That product has been retired. Choose another.',
  SPEC_PRODUCT_NOT_FOUND: 'That product is not in the catalogue.',
  SPEC_SUBJECT_NOT_FOUND: 'That surface or element is not in the current plan.',
  SPEC_LOCKED: 'This line is locked after an approved sample and cannot change.',
  SPEC_STALE: 'Someone changed this line since you opened it. Reload and try again.',
  MODULES_INVALID: 'These cabinets cannot be saved. Check the module types on each run.',
  PANELS_INVALID: 'These wall panels cannot be saved. Check each region against its wall.',
  PART_SPEC_INVALID: 'This change to the piece cannot be made. Check the measurement it names.',
  GEOMETRY_FAILED:
    'The 3D preview of this piece could not be made. Try again, or change the piece.',
  PART_PROPOSAL_EXPIRED:
    'This Tatva AI suggestion is out of date. Ask Tatva AI again for a fresh suggestion.',
  PART_CHECKS_FAILED:
    'The 3D preview of this Tatva AI suggestion failed its part checks. Ask Tatva AI again, or change the piece yourself.',
  FILE_NOT_ALLOWED: 'That photo cannot be used here. Take a new sample photo and try again.',
  SAMPLE_ALREADY_RECORDED:
    'This sample already has its photo. Request a new sample to record another.',
  SAMPLE_PHOTO_REQUIRED:
    'This sample has no photo yet. It can be approved once its photo is recorded.',
  SAMPLE_STALE:
    'The line changed after this sample was recorded. Ask for a new sample of the product now named.',
  SAMPLE_NO_PROJECT:
    'Samples are approved inside a home project. Add this plan to a project first.',
  SAMPLE_PENDING: 'A sample of this line is waiting for a decision.',
  SAMPLE_DECIDED: 'This sample has already been decided.',
  SPEC_SAMPLE_REQUIRED: 'A line locks only after the homeowner approves a physical sample of it.',
  SPEC_HAS_SAMPLES:
    'This line has sample records and cannot be removed. Change its product instead.',
  PLAN_LOCK_NOT_ALLOWED: 'Only the plan owner or the person who added this can stop keeping it.',
  WORKSPACE_SCENE_INVALID: 'The approximate room could not be made from this input.',
  AI_OUTPUT_UNDER_REVIEW: 'This image is being checked. You can share it once the check is done.',
  MALFORMED_JSON: 'The request body is not valid JSON.',
  UNAUTHENTICATED: 'Sign in to continue.',
  SESSION_EXPIRED: 'Your session has ended. Sign in again.',
  PROJECT_ARCHIVED: 'This project is archived. Restore it to make changes.',
  FORBIDDEN: 'This action is not allowed.',
  NOT_FOUND: 'Not found.',
  METHOD_NOT_ALLOWED: 'This method is not allowed on this route.',
  PAYLOAD_TOO_LARGE: 'The request body is too large.',
  UNSUPPORTED_MEDIA_TYPE: 'Send the body as application/json.',
  RATE_LIMITED: 'Too many requests. Try again shortly.',
  INTERNAL_ERROR:
    'We could not complete this request. Try again; quote the request id if it keeps failing.',
  SERVICE_UNAVAILABLE: 'A service Tatva depends on is unavailable. Try again shortly.',
  MAINTENANCE: 'Tatva is undergoing scheduled maintenance.',
  IDEMPOTENCY_KEY_REQUIRED: 'This request needs an Idempotency-Key header (UUID).',
  IDEMPOTENCY_IN_PROGRESS: 'A request with this Idempotency-Key is still running.',
  IDEMPOTENCY_KEY_REUSED: 'This Idempotency-Key was used with a different request body.',
};
