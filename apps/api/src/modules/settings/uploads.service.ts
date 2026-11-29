import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Inject, Injectable } from '@nestjs/common';
import { nodeSettings } from '@ros/db';
import { AUDIT_ACTIONS } from '@ros/shared/audit-actions';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_EDGE,
  type UploadDto,
} from '@ros/shared/schemas/settings';
import type { Sharp } from 'sharp';
import sharp from 'sharp';
import { v7 as uuidv7 } from 'uuid';

import { AppConfig } from '../../config/app-config.js';
import { DbContext } from '../../db/db-context.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthUser } from '../auth/auth-user.js';

/** The shape of the file part multer left in memory. Keeps Express types out. */
export interface UploadFile {
  buffer: Buffer;
  size: number;
  mimetype: string;
  originalname: string;
}

/**
 * A hard cap for the bytes multer holds in memory, well above the 2 MB the
 * upload accepts: it bounds what a stray request can hold while the handler
 * answers with `upload.too_large` in its own code, instead of a multer error
 * surfacing as a 500.
 */
const MULTER_HARD_CAP_BYTES = 8 * 1024 * 1024;

/** The ceiling of the hard cap, as the route's multer limits carry it. */
export const UPLOAD_MULTER_LIMITS = {
  files: 1,
  fileSize: MULTER_HARD_CAP_BYTES,
};

/**
 * The image formats an upload may arrive in. Whatever it arrives as, it is
 * stored as WebP: one format on disk, one type the screens serve.
 */
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);

/** The file name of a stored image: the uuid that named it, and the format. */
const STORED_NAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/i;

/**
 * The uploads of M1-5: a staff member sends an image for the catalog, the
 * server checks its size and its kind itself, scales it inside the bound the
 * screens expect, stores it as WebP under `DATA_DIR/uploads`, and writes the
 * audit line of the new asset in the same breath — a stored image with no
 * line, or a line with no image, is a story the archive must never tell.
 *
 * The size and the kind are checked here, not by trusting the request's
 * `Content-Type`: the bytes are decoded, and a body that no decoder accepts
 * is refused whatever it claims to be.
 */
@Injectable()
export class UploadsService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async create(user: AuthUser, file: UploadFile): Promise<UploadDto> {
    // The line of the write is scoped like every other settings line: the
    // floor users carry their branch, and the back office sits on the node's.
    const scope = await this.resolveScope(user);

    // The two checks the server owns. The hard cap already stopped anything
    // wilder than this at the door; here the limit is the rule itself.
    if (file.size > UPLOAD_MAX_BYTES) {
      throw new AppError(
        ERROR_CODES.uploadTooLarge,
        'The image is larger than 2 MB',
        {
          details: { bytes: file.size, limit: UPLOAD_MAX_BYTES },
        },
      );
    }

    let image: Sharp;
    try {
      image = sharp(file.buffer, { failOn: 'error' });
      const metadata = await image.metadata();
      if (
        metadata.format === undefined ||
        !ACCEPTED_FORMATS.has(metadata.format)
      ) {
        throw new AppError(
          ERROR_CODES.uploadInvalidImage,
          'The upload is not a supported image',
          {
            details: { accepted: [...ACCEPTED_FORMATS] },
          },
        );
      }
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError(
        ERROR_CODES.uploadInvalidImage,
        'The upload could not be decoded',
        {
          cause: error,
        },
      );
    }

    // The stored image: scaled inside the bound, encoded once, named by its
    // uuid. A phone photo comes back a catalog image, not a 2 MB payload.
    const stored = await image
      .rotate()
      .resize({
        width: UPLOAD_MAX_EDGE,
        height: UPLOAD_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });

    const fileName = `${uuidv7()}.webp`;
    const dir = join(this.config.dataDir, 'uploads');
    const path = join(dir, fileName);

    await mkdir(dir, { recursive: true });
    await writeFile(path, stored.data);

    try {
      await this.audit.log({
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        actorUserId: user.id,
        action: AUDIT_ACTIONS.settingsUploadCreated,
        entityType: 'upload',
        entityId: fileName,
        diff: {
          after: {
            bytes: stored.info.size,
            width: stored.info.width,
            height: stored.info.height,
            originalBytes: file.size,
          },
        },
      });
    } catch (error) {
      // The line failed to commit: the image must not outlive its story.
      await rm(path, { force: true });
      throw error;
    }

    return {
      fileName,
      url: `/api/v1/uploads/${fileName}`,
      bytes: stored.info.size,
      width: stored.info.width,
      height: stored.info.height,
    };
  }

  /** The bytes of a stored image, for the route that serves it back. */
  async read(fileName: string): Promise<Buffer> {
    // A malformed name is not a file that exists: it is answered the same as
    // a missing one, and it never reaches the disk as a path.
    if (!STORED_NAME_PATTERN.test(fileName)) {
      throw new AppError(
        ERROR_CODES.uploadNotFound,
        'The image does not exist here',
      );
    }
    try {
      return await readFile(join(this.config.dataDir, 'uploads', fileName));
    } catch {
      throw new AppError(
        ERROR_CODES.uploadNotFound,
        'The image does not exist here',
      );
    }
  }

  /** The branch every upload of this request belongs to. */
  private async resolveScope(
    user: AuthUser,
  ): Promise<{ tenantId: string; branchId: string }> {
    if (user.branchId !== null) {
      return { tenantId: user.tenantId, branchId: user.branchId };
    }
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);
    if (node?.tenantId !== user.tenantId || node.branchId === null) {
      throw new AppError(
        ERROR_CODES.setupRequired,
        'No branch exists to manage yet',
      );
    }
    return { tenantId: user.tenantId, branchId: node.branchId };
  }
}
