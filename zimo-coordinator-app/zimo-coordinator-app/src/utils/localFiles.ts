import * as FileSystem from 'expo-file-system';

const FOLDERS = /\/((?:field-photos|harvest-photos)\/[^/]+)$/;

/**
 * Where a photo saved by this app is now.
 *
 * iOS moves the app's folder when the app is updated, so a full path saved
 * last week points nowhere and the photo could never be sent. Only the part
 * inside the app's folder stays true.
 */
export function savedPhotoUri(uri: string): string {
  const inside = FOLDERS.exec(uri)?.[1];
  return inside && FileSystem.documentDirectory ? `${FileSystem.documentDirectory}${inside}` : uri;
}

export async function fileExists(uri: string): Promise<boolean> {
  return (await FileSystem.getInfoAsync(uri)).exists;
}
