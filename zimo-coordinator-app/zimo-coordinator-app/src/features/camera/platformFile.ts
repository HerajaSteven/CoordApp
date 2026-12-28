import { useEffect, useState } from 'react';
import type { ImageSourcePropType } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Network from 'expo-network';
import { api, API_BASE_URL, tokenStorage } from '@/services/api/client';
import type { UploadedPhoto } from '@/types';

/*
  This app used to post photos to Cloudinary with a signature. Evidence
  moved to the platform's own storage, and the app was never updated: it
  kept posting the old signed form, with no sign-in, to an address that
  needs one. Every evidence photo failed with "Upload Failed", and no farm
  could get past the evidence step.

  The app's sign-in is with the field service, not the platform, so the
  photo goes to the field service. It stores the photo on the platform in
  this coordinator's name and answers with the file's id, which is what
  every confirm call takes.
*/
export async function uploadCapturedFile(file: {
  localUri: string;
  filename: string;
  mimeType: string;
  clientId?: string;
}): Promise<string> {
  const form = new FormData();
  form.append('file', { uri: file.localUri, type: file.mimeType, name: file.filename } as unknown as Blob);

  const { data } = await api.post<{ data: { fileId: string } }>('/uploads/file', form, {
    headers: {
      'Content-Type': 'multipart/form-data',
      ...(file.clientId ? { 'Idempotency-Key': file.clientId } : {}),
    },
    /* A photo on a field connection takes longer than a JSON call. */
    timeout: 120000,
  });

  return data.data.fileId;
}

/** The address a stored file is shown from. Absolute, because some records keep it as a link. */
export function storedFileUrl(fileId: string, appId?: string): string {
  return `${API_BASE_URL}/uploads/file/${encodeURIComponent(fileId)}${appId ? `?appId=${encodeURIComponent(appId)}` : ''}`;
}

const photoCopy = (fileId: string) =>
  FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}stored-${fileId.replace(/[^\w-]/g, '_')}` : null;

const saving = new Map<string, Promise<string | null>>();

/** Keeps a copy of a stored photo on the phone. Null if it could not be read. */
function keepPhoto(fileId: string, appId?: string): Promise<string | null> {
  const running = saving.get(fileId);
  if (running) return running;

  const work = (async () => {
    const copy = photoCopy(fileId);
    if (!copy) return null;
    try {
      if ((await FileSystem.getInfoAsync(copy)).exists) return copy;
      const token = await tokenStorage.getAccess();
      if (!token) return null;
      /* Under another name until whole: a photo cut off halfway must not look saved. */
      const result = await FileSystem.downloadAsync(storedFileUrl(fileId, appId), `${copy}.part`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (result.status !== 200) {
        await FileSystem.deleteAsync(`${copy}.part`, { idempotent: true });
        return null;
      }
      await FileSystem.moveAsync({ from: `${copy}.part`, to: copy });
      return copy;
    } catch {
      return null;
    }
  })().finally(() => saving.delete(fileId));
  saving.set(fileId, work);
  return work;
}

const MOST_PHOTOS_AT_A_TIME = 300;

/**
 * Keeps the photos already taken on these farms. Only on wifi: they are the
 * one large part of a farm, and a coordinator pays for their own data.
 */
export async function cacheStoredPhotos(photos: readonly UploadedPhoto[]): Promise<void> {
  const wanted = new Map(photos.flatMap((photo) => (photo.fileId ? [[photo.fileId, photo.appId] as const] : [])));
  for (const [fileId, appId] of [...wanted].slice(0, MOST_PHOTOS_AT_A_TIME)) {
    try {
      if ((await Network.getNetworkStateAsync()).type !== Network.NetworkStateType.WIFI) return;
    } catch {
      return;
    }
    await keepPhoto(fileId, appId);
  }
}

/*
  A stored photo, ready for <Image>: the copy on this phone if there is one,
  so it shows with no signal, and otherwise from the server, keeping a copy.
  The address needs this coordinator's sign-in, sent as a header; a plain
  link is refused.
*/
export function useStoredFileSource(fileId: string | null | undefined, appId?: string): ImageSourcePropType | null {
  const [source, setSource] = useState<ImageSourcePropType | null>(null);

  useEffect(() => {
    let alive = true;
    setSource(null);
    if (!fileId) return undefined;

    void (async () => {
      const copy = await keepPhoto(fileId, appId);
      if (copy) return { uri: copy };
      const token = await tokenStorage.getAccess();
      return token ? { uri: storedFileUrl(fileId, appId), headers: { Authorization: `Bearer ${token}` } } : null;
    })().then((found) => {
      if (alive) setSource(found);
    });
    return () => {
      alive = false;
    };
  }, [fileId, appId]);

  return source;
}
