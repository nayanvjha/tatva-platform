import * as ImagePicker from 'expo-image-picker';
import type { PickedImage } from './upload';

/**
 * The AI room photo picker (TB2.4, D-TB-18): the system camera and photo library only. Nothing here
 * runs before the person has agreed to AI processing (AI-02 calls it only after consent), so no
 * operating-system permission prompt ever comes before the consent sheet.
 */

/** `ai.intake` (seed 014): 12,582,912 bytes and these types, checked on the phone first (D-TB-12). */
export const AI_INTAKE_MAX_BYTES = 12_582_912;
const AI_INTAKE_MIME = ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'];

/** Wrong file and too large are refused on the phone before anything is sent. */
export function deviceCheck(picked: PickedImage): 'wrong_file' | 'too_large' | null {
  const mime = picked.mimeType?.toLowerCase();
  if (mime && !AI_INTAKE_MIME.includes(mime)) return 'wrong_file';
  if (picked.fileSize != null && picked.fileSize > AI_INTAKE_MAX_BYTES) return 'too_large';
  return null;
}

export type CameraAccess = 'granted' | 'ask' | 'denied';

/** Whether the camera prompt is still to come ("ask": AI-02 shows its pre-prompt first). */
export async function cameraAccess(): Promise<CameraAccess> {
  const p = await ImagePicker.getCameraPermissionsAsync();
  if (p.granted) return 'granted';
  return p.canAskAgain ? 'ask' : 'denied';
}

/** Library access is denied only when the system says so and will not ask again. */
export async function photosDenied(): Promise<boolean> {
  const p = await ImagePicker.getMediaLibraryPermissionsAsync();
  return !p.granted && p.status === ImagePicker.PermissionStatus.DENIED && !p.canAskAgain;
}

const OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  quality: 1,
  exif: false,
  allowsEditing: false,
};

const toPicked = (a: ImagePicker.ImagePickerAsset): PickedImage => ({
  uri: a.uri,
  width: a.width,
  height: a.height,
  mimeType: a.mimeType ?? null,
  fileSize: a.fileSize ?? null,
});

/** One photo from the camera or the library; 'denied' when the system refuses, null on cancel. */
export async function pickRoomPhoto(
  source: 'camera' | 'library',
): Promise<PickedImage | 'denied' | null> {
  if (source === 'camera') {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return 'denied';
  } else if (await photosDenied()) {
    return 'denied';
  }
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(OPTIONS)
      : await ImagePicker.launchImageLibraryAsync(OPTIONS);
  const asset = result.canceled ? null : result.assets[0];
  return asset ? toPicked(asset) : null;
}
