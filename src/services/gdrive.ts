import { createServiceAccountJwt } from "../lib/jwt";
import type { AccessTokenRecord, DriveFile, DriveFolderRef, SecretBindings } from "../lib/types";
import { log } from "../lib/log";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const VIDEO_EXTENSIONS = /\.(mkv|mp4|m4v|avi|mov|webm|ts|m2ts)$/i;
// The cron ticks every 15 minutes. A 20-minute window prevents scheduler
// jitter from skipping the 15-minute boundary and refreshing only at expiry.
const TOKEN_REFRESH_WINDOW_MS = 20 * 60 * 1000;

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface DriveListResponse {
  nextPageToken?: string;
  files?: DriveApiFile[];
  error?: { message?: string };
}

interface DriveApiFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime: string;
}

interface FolderQueueItem {
  id: string;
  path: DriveFolderRef[];
}

export interface DriveRootScanFailure {
  folderId: string;
  error: string;
}

class DriveListError extends Error {
  constructor(message: string, readonly requestCount: number) {
    super(message);
  }
}

export function configuredDriveFolderIds(
  primaryFolderId: string,
  additionalFolderIds?: string,
): string[] {
  return [...new Set(
    [primaryFolderId, ...(additionalFolderIds ?? "").split(/[\s,;]+/)]
      .map((folderId) => folderId.trim())
      .filter(Boolean),
  )];
}

export async function exchangeServiceAccountToken(
  env: SecretBindings,
): Promise<AccessTokenRecord> {
  const assertion = await createServiceAccountJwt(
    env.GDRIVE_SA_CLIENT_EMAIL,
    env.GDRIVE_SA_PRIVATE_KEY,
  );
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = await response.json<TokenResponse>();
  if (!response.ok || !payload.access_token) {
    throw new Error(
      `Google OAuth failed (${response.status}): ${payload.error_description ?? payload.error ?? "unknown error"}`,
    );
  }

  const now = Date.now();
  const expiresIn = payload.expires_in ?? 3600;
  return {
    accessToken: payload.access_token,
    obtainedAt: now,
    expiresAt: now + expiresIn * 1000,
  };
}

export function tokenNeedsRefresh(
  token: AccessTokenRecord | null,
  now = Date.now(),
): boolean {
  return token === null || token.expiresAt - now <= TOKEN_REFRESH_WINDOW_MS;
}

export async function listDriveVideosRecursively(
  folderId: string,
  accessToken: string,
): Promise<{ files: DriveFile[]; requestCount: number }> {
  const folders: FolderQueueItem[] = [{ id: folderId, path: [] }];
  const files: DriveFile[] = [];
  let requestCount = 0;

  for (let folderIndex = 0; folderIndex < folders.length; folderIndex += 1) {
    const parent = folders[folderIndex];
    if (!parent) continue;
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `'${parent.id.replace(/'/g, "\\'")}' in parents and trashed = false`,
        fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime)",
        pageSize: "1000",
        spaces: "drive",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);

      const response = await fetch(`${DRIVE_API}/files?${params.toString()}`, {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      requestCount += 1;
      const payload = await response.json<DriveListResponse>();
      if (!response.ok) {
        throw new DriveListError(
          `Google Drive list failed (${response.status}): ${payload.error?.message ?? "unknown error"}`,
          requestCount,
        );
      }

      for (const file of payload.files ?? []) {
        if (file.mimeType === FOLDER_MIME) {
          folders.push({
            id: file.id,
            path: [...parent.path, { id: file.id, name: file.name }],
          });
        } else if (file.mimeType.startsWith("video/") || VIDEO_EXTENSIONS.test(file.name)) {
          files.push({ ...file, folderPath: parent.path });
        }
      }
      pageToken = payload.nextPageToken;
    } while (pageToken);
  }

  log("info", "gdrive_list_complete", {
    folders: folders.length,
    files: files.length,
    subrequests: requestCount,
  });
  return { files, requestCount };
}

export async function listDriveVideosFromRoots(
  folderIds: string[],
  accessToken: string,
): Promise<{
  files: DriveFile[];
  requestCount: number;
  failedRoots: DriveRootScanFailure[];
}> {
  const filesById = new Map<string, DriveFile>();
  const failedRoots: DriveRootScanFailure[] = [];
  let requestCount = 0;

  for (const folderId of folderIds) {
    try {
      const result = await listDriveVideosRecursively(folderId, accessToken);
      requestCount += result.requestCount;
      for (const file of result.files) filesById.set(file.id, file);
    } catch (error) {
      requestCount += error instanceof DriveListError ? error.requestCount : 1;
      const message = error instanceof Error ? error.message : String(error);
      failedRoots.push({ folderId, error: message });
      log("warn", "gdrive_root_scan_failed", { folderId, error: message });
    }
  }

  return { files: [...filesById.values()], requestCount, failedRoots };
}

export function driveMediaUrl(fileId: string): string {
  return `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`;
}
