import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type BranchSettingsDto,
  branchSettingsSchema,
  type BranchSettingsUpdateInput,
  branchSettingsUpdateSchema,
  type KdsScreenCreateInput,
  kdsScreenCreateSchema,
  type KdsScreenDto,
  type KdsScreenListDto,
  kdsScreenListSchema,
  kdsScreenSchema,
  type KdsScreenUpdateInput,
  kdsScreenUpdateSchema,
  type ListSettingsQuery,
  listSettingsQuerySchema,
  type PrinterCreateInput,
  printerCreateSchema,
  type PrinterDto,
  type PrinterListDto,
  printerListSchema,
  printerSchema,
  type PrinterUpdateInput,
  printerUpdateSchema,
  type TenderTypeCreateInput,
  tenderTypeCreateSchema,
  type TenderTypeDto,
  type TenderTypeListDto,
  tenderTypeListSchema,
  tenderTypeSchema,
  type TenderTypeUpdateInput,
  tenderTypeUpdateSchema,
  type UploadDto,
  uploadResponseSchema,
} from '@ros/shared/schemas/settings';
import multer from 'multer';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { SettingsService } from './settings.service.js';
import {
  UPLOAD_MULTER_LIMITS,
  type UploadFile,
  UploadsService,
} from './uploads.service.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseId(id: string): string {
  // A malformed id is not a row that exists: it is a request the client got
  // wrong, and the validation code says so before the database is asked.
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(ERROR_CODES.validationFailed, 'The id is not a UUID', {
      details: { id },
    });
  }
  return id;
}

/** The only parts of the HTTP response serving bytes needs. Keeps Express out. */
interface BinaryResponse {
  status(code: number): BinaryResponse;
  setHeader(name: string, value: string): BinaryResponse;
  send(bytes: Buffer): void;
}

/**
 * The branch settings routes of M1-5, per the route map (plan §5.7): the
 * branch's identity and invoice texts, the tender types, the printers and the
 * kitchen screens, and the uploads — all behind `branch.write`, the manager's
 * back office. Every handler parses its body with the shared schema, answers
 * through the response schema, and lets the service scope everything to the
 * caller's tenant and branch.
 */
@Controller()
export class SettingsController {
  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(UploadsService) private readonly uploads: UploadsService,
  ) {}

  // ------------------------------------------------------------------
  // The branch itself
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'branch.write')
  @Get('branches/current')
  async getBranch(@CurrentUser() user: AuthUser): Promise<BranchSettingsDto> {
    return branchSettingsSchema.parse(await this.settings.getBranch(user));
  }

  @Can(PermissionPolicy, 'branch.write')
  @Patch('branches/current')
  async updateBranch(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<BranchSettingsDto> {
    const input: BranchSettingsUpdateInput = parseBody(
      branchSettingsUpdateSchema,
      body,
    );
    return branchSettingsSchema.parse(
      await this.settings.updateBranch(user, input),
    );
  }

  // ------------------------------------------------------------------
  // Tender types
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'branch.write')
  @Get('tender-types')
  async listTenderTypes(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<TenderTypeListDto> {
    const parsed: ListSettingsQuery = parseListQuery(query);
    return tenderTypeListSchema.parse(
      await this.settings.listTenderTypes(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'branch.write')
  @Post('tender-types')
  async createTenderType(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<TenderTypeDto> {
    const input: TenderTypeCreateInput = parseBody(
      tenderTypeCreateSchema,
      body,
    );
    return tenderTypeSchema.parse(
      await this.settings.createTenderType(user, input),
    );
  }

  @Can(PermissionPolicy, 'branch.write')
  @Patch('tender-types/:id')
  async updateTenderType(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<TenderTypeDto> {
    const id = parseId(rawId);
    const input: TenderTypeUpdateInput = parseBody(
      tenderTypeUpdateSchema,
      body,
    );
    return tenderTypeSchema.parse(
      await this.settings.updateTenderType(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // Printers
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'branch.write')
  @Get('printers')
  async listPrinters(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<PrinterListDto> {
    const parsed: ListSettingsQuery = parseListQuery(query);
    return printerListSchema.parse(
      await this.settings.listPrinters(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'branch.write')
  @Post('printers')
  async createPrinter(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<PrinterDto> {
    const input: PrinterCreateInput = parseBody(printerCreateSchema, body);
    return printerSchema.parse(await this.settings.createPrinter(user, input));
  }

  @Can(PermissionPolicy, 'branch.write')
  @Patch('printers/:id')
  async updatePrinter(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<PrinterDto> {
    const id = parseId(rawId);
    const input: PrinterUpdateInput = parseBody(printerUpdateSchema, body);
    return printerSchema.parse(
      await this.settings.updatePrinter(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // Kitchen display screens
  // ------------------------------------------------------------------

  @Can(PermissionPolicy, 'branch.write')
  @Get('kds-devices')
  async listKdsScreens(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<KdsScreenListDto> {
    const parsed: ListSettingsQuery = parseListQuery(query);
    return kdsScreenListSchema.parse(
      await this.settings.listKdsScreens(user, parsed),
    );
  }

  @Can(PermissionPolicy, 'branch.write')
  @Post('kds-devices')
  async createKdsScreen(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<KdsScreenDto> {
    const input: KdsScreenCreateInput = parseBody(kdsScreenCreateSchema, body);
    return kdsScreenSchema.parse(
      await this.settings.createKdsScreen(user, input),
    );
  }

  @Can(PermissionPolicy, 'branch.write')
  @Patch('kds-devices/:id')
  async updateKdsScreen(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<KdsScreenDto> {
    const id = parseId(rawId);
    const input: KdsScreenUpdateInput = parseBody(kdsScreenUpdateSchema, body);
    return kdsScreenSchema.parse(
      await this.settings.updateKdsScreen(user, id, input),
    );
  }

  // ------------------------------------------------------------------
  // Uploads
  // ------------------------------------------------------------------

  /**
   * An image for the catalog: the server checks its size and its kind
   * themselves, stores it as WebP, and answers with the name and the URL the
   * screens will carry. The in-memory storage is deliberate: the bytes are
   * decoded and re-encoded before anything reaches the data directory.
   */
  @Can(PermissionPolicy, 'branch.write')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: UPLOAD_MULTER_LIMITS,
    }),
  )
  @Post('uploads')
  async upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadFile | undefined,
  ): Promise<UploadDto> {
    if (file === undefined) {
      throw new AppError(
        ERROR_CODES.validationFailed,
        'The file part is missing',
        {
          details: { file: 'The file part is missing' },
        },
      );
    }
    return uploadResponseSchema.parse(await this.uploads.create(user, file));
  }

  /**
   * The stored image, served back to every screen that holds its URL. The
   * route is not in the map of §5.7 — the map names the upload only — and it
   * rides the catalog's read key, because a stored image is a menu asset the
   * whole floor may see. The decision is recorded in plan §9.
   */
  @Can(PermissionPolicy, 'catalog.read')
  @Get('uploads/:fileName')
  async readUpload(
    @Param('fileName') fileName: string,
    @Res() res: BinaryResponse,
  ): Promise<void> {
    const bytes = await this.uploads.read(fileName);
    res.status(200).setHeader('content-type', 'image/webp').send(bytes);
  }
}

/** The list query, validated the same way a body is: refuse what is unknown. */
function parseListQuery(query: unknown): ListSettingsQuery {
  if (
    query === undefined ||
    query === null ||
    Object.keys(query as object).length === 0
  ) {
    return { includeArchived: false };
  }
  return parseBody(listSettingsQuerySchema, query);
}
