/** Queue and job names shared by the API (producer) and the worker (consumer). */
export const MEDIA_QUEUE = 'media';
/** J-12 (08 §2.7): sniff, re-encode and strip metadata, derivatives, moderation. */
export const PROCESS_FILE_JOB = 'j12-process-file';
export interface ProcessFileData {
  fileId: string;
}
