import { randomBytes } from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import sharp from "sharp";
import { UserRole, uploadQuizImageSchema } from "@ekulmis/shared";
import { StorageService } from "../storage/storage.service";
import { Roles } from "../auth/roles.decorator";
import { RequirePermission } from "../auth/require-permission.decorator";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { Public } from "../auth/public.decorator";
import { sendImage } from "../documents/print-image";

/**
 * Pictures on quiz questions: a diagram, a map, a figure to label.
 *
 * Stored under quiz-images/<schoolId>/<random>.<ext>. The random part is 24
 * bytes, so a picture can only be fetched by someone who was given the
 * question it belongs to — which is how students sitting a quiz by its code
 * (without a staff login) can see it, the same way they see the question
 * text. A question only keeps a key under its own school's folder, so one
 * school can never put another school's picture on its paper.
 */

const MAX_UPLOAD_BYTES = 3.5 * 1024 * 1024;
const MAX_PX = 1600;
const FILE_RE = /^[A-Za-z0-9_-]{32}\.(jpg|png)$/;

export function quizImagePrefix(schoolId: string): string {
  return `quiz-images/${schoolId}/`;
}

/** The key as stored, or null when it is not one of this school's pictures. */
export function ownQuizImageKey(
  schoolId: string,
  key: string | null | undefined,
): string | null {
  if (!key) return null;
  const prefix = quizImagePrefix(schoolId);
  if (!key.startsWith(prefix)) return null;
  return FILE_RE.test(key.slice(prefix.length)) ? key : null;
}

@Injectable()
export class QuizImagesService {
  private readonly bucket: string;

  constructor(
    private readonly storage: StorageService,
    config: ConfigService,
  ) {
    this.bucket =
      config.get<string>("SUPABASE_STORAGE_BUCKET") ??
      config.get<string>("MINIO_BUCKET") ??
      "ekulmis";
  }

  async upload(schoolId: string, raw: Buffer): Promise<{ imageKey: string }> {
    if (raw.length === 0) throw new BadRequestException("The picture is empty");
    if (raw.length > MAX_UPLOAD_BYTES) {
      throw new BadRequestException("The picture must be under 3.5 MB");
    }
    let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
    try {
      meta = await sharp(raw, { failOn: "error" }).metadata();
    } catch {
      throw new BadRequestException("That file is not a picture we can read");
    }
    if (!meta.width || !meta.height) {
      throw new BadRequestException("That file is not a picture we can read");
    }
    // Re-encoded, never stored as sent: what reaches a student's browser is
    // pixels this server wrote, with no metadata riding along.
    const img = sharp(raw).rotate().resize({
      width: MAX_PX,
      height: MAX_PX,
      fit: "inside",
      withoutEnlargement: true,
    });
    const png = Boolean(meta.hasAlpha);
    const out = png
      ? await img.png({ palette: true, quality: 90, compressionLevel: 9 }).toBuffer()
      : await img.jpeg({ quality: 85, mozjpeg: true }).toBuffer();
    const file = `${randomBytes(24).toString("base64url")}.${png ? "png" : "jpg"}`;
    const imageKey = quizImagePrefix(schoolId) + file;
    await this.storage.putObject(this.bucket, imageKey, out, png ? "image/png" : "image/jpeg");
    return { imageKey };
  }

  async read(schoolId: string, file: string): Promise<{ buffer: Buffer; mime: string }> {
    const key = ownQuizImageKey(schoolId, quizImagePrefix(schoolId) + file);
    if (!key) throw new NotFoundException("Picture not found");
    try {
      const buffer = await this.storage.getObject(this.bucket, key);
      return { buffer, mime: file.endsWith(".png") ? "image/png" : "image/jpeg" };
    } catch {
      throw new NotFoundException("Picture not found");
    }
  }
}

@Controller("quiz-images")
export class QuizImagesController {
  constructor(private readonly images: QuizImagesService) {}

  @Roles(UserRole.ADMINISTRATOR, UserRole.TEACHER, UserRole.EXAM_MANAGER)
  @RequirePermission("quiz.create")
  @Post()
  upload(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = uploadQuizImageSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.images.upload(me.schoolId, Buffer.from(parsed.data.file, "base64"));
  }

  /** The picture itself; see the note at the top on why this is public. */
  @Public()
  @Get(":schoolId/:file")
  async get(
    @Param("schoolId") schoolId: string,
    @Param("file") file: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!/^[a-z0-9]{10,40}$/i.test(schoolId)) throw new NotFoundException("Picture not found");
    const { buffer, mime } = await this.images.read(schoolId, file);
    sendImage(req, res, buffer, mime);
  }
}
