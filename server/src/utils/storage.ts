import { randomUUID } from 'crypto';
import { mkdirSync } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { AppError, logUnexpectedError } from './errors';
import prisma from './prisma';

/**
 * Lưu file người dùng tải lên (hiện chỉ có ảnh banner sự kiện).
 *
 * Mọi chỗ khác chỉ gọi `saveImage()` và nhận lại URL. Khi chuyển sang S3/MinIO,
 * chỉ cần viết lại file này; controller, route và client giữ nguyên.
 *
 * URL trả về là ĐƯỜNG DẪN TƯƠNG ĐỐI `/uploads/<uuid>.<ext>`, không kèm host:
 * - dev: client tự ghép với origin của API (client và API khác cổng);
 * - production: nginx chuyển `/uploads/` sang server, cùng origin với client.
 * Lưu host vào database thì đổi domain là toàn bộ ảnh cũ hỏng.
 */

export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));

export const STORAGE_DRIVER = process.env.STORAGE_DRIVER === 'db' ? 'db' : 'disk';

export const UPLOAD_URL_PREFIX = '/uploads/';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Chỉ khớp đúng dạng tên file do server tự đặt, nên không thể trỏ ra ngoài thư mục upload. */
export const UPLOADED_IMAGE_PATH = /^\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

type ImageKind = { ext: 'jpg' | 'png' | 'webp'; mime: string };

/**
 * Nhận diện ảnh bằng magic bytes ở đầu file.
 *
 * KHÔNG tin `mimetype` hay đuôi file mà trình duyệt gửi lên: cả hai đều do client
 * tự khai. Một file HTML đổi tên thành .png vẫn có mimetype image/png nếu kẻ tấn
 * công muốn, và nếu được phục vụ lại như HTML thì thành XSS trên domain của mình.
 */
export const detectImageType = (buf: Buffer): ImageKind | null => {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
};

/** Tạo thư mục upload lúc khởi động để lỗi quyền ghi lộ ra ngay, không đợi lần upload đầu. */
export const ensureUploadDir = (): void => {
  if (STORAGE_DRIVER === 'disk') mkdirSync(UPLOAD_DIR, { recursive: true });
};

/**
 * Kiểm tra rồi lưu ảnh, trả về đường dẫn công khai.
 * Tên file là UUID do server sinh: không dùng tên gốc của người dùng
 * (tránh path traversal, ký tự lạ, trùng tên ghi đè ảnh người khác).
 */
export const saveImage = async (buf: Buffer): Promise<string> => {
  if (buf.length === 0) {
    throw new AppError('File ảnh rỗng!', 400);
  }
  if (buf.length > MAX_IMAGE_BYTES) {
    throw new AppError('Ảnh không được vượt quá 5MB!', 413);
  }

  const kind = detectImageType(buf);
  if (!kind) {
    throw new AppError('Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP!', 400);
  }

  // Giải mã rồi encode lại để loại phần dữ liệu polyglot và bỏ EXIF/GPS cùng metadata.
  // Giới hạn pixel chống ảnh khổng lồ/pixel bomb dù file nén nhỏ; chỉ lấy frame đầu.
  // Áp dụng hướng EXIF trước khi bỏ metadata, thu nhỏ ảnh để giảm dung lượng lưu trữ.
  let image: Buffer;
  try {
    image = await sharp(buf, { limitInputPixels: 40_000_000, failOn: 'error' })
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw new AppError('File ảnh bị hỏng hoặc quá lớn để xử lý!', 400);
  }

  const fileName = `${randomUUID()}.webp`;
  if (STORAGE_DRIVER === 'db') {
    // Database giữ ảnh qua các lần deploy trên ổ đĩa tạm của Render.
    await prisma.storedFile.create({
      data: { name: fileName, mime: 'image/webp', size: image.length, data: image },
    });
  } else {
    // flag 'wx': không bao giờ ghi đè file đã có.
    await writeFile(path.join(UPLOAD_DIR, fileName), image, { flag: 'wx' });
  }
  return `${UPLOAD_URL_PREFIX}${fileName}`;
};

/** Chặn tên lạ trước khi truy vấn để chỉ phục vụ ảnh do server đặt tên. */
export const readStoredImage = async (name: string): Promise<{ mime: string; data: Buffer } | null> => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$/.test(name)) return null;
  return prisma.storedFile.findUnique({
    where: { name },
    select: { mime: true, data: true },
  });
};

/** Tên bản thu nhỏ trong database. Dấu @ không lọt qua readStoredImage nên không gọi thẳng được. */
const resizedName = (name: string, width: string) => `${name}@${width}`;

/** Bề rộng được phép xin qua `?w=` (khớp IMAGE_WIDTHS ở client/src/utils/media.ts). */
const IMAGE_WIDTHS = ['480', '1200'];
const MAX_CACHED_IMAGES = 60;
const resizedImages = new Map<string, Promise<Buffer | null>>();

/**
 * Ảnh thu nhỏ cho thẻ sự kiện và điện thoại. Chỉ nhận vài bề rộng cố định và giữ kết
 * quả trong RAM, để không ai bắt server encode ảnh liên tục. Với STORAGE_DRIVER=db, kết
 * quả còn được lưu cạnh ảnh gốc: CPU của Render free mất 1-2 giây cho một ảnh, làm lại
 * sau mỗi lần deploy thì người xem đầu tiên phải chờ. Trả null khi tên, bề rộng
 * không hợp lệ hoặc không có ảnh: nơi gọi phục vụ ảnh gốc như bình thường.
 */
export const readResizedImage = (name: string, width: unknown): Promise<Buffer | null> => {
  if (typeof width !== 'string' || !IMAGE_WIDTHS.includes(width)
    || !UPLOADED_IMAGE_PATH.test(UPLOAD_URL_PREFIX + name)) return Promise.resolve(null);
  const key = `${width}/${name}`;
  let image = resizedImages.get(key);
  // Xoá rồi thêm lại để mục vừa dùng nằm cuối; khi đầy thì bỏ mục lâu không dùng nhất.
  resizedImages.delete(key);
  image ??= (async () => {
    if (STORAGE_DRIVER === 'db') {
      const stored = await prisma.storedFile.findUnique({ where: { name: resizedName(name, width) }, select: { data: true } });
      if (stored) return stored.data;
    }
    const original = STORAGE_DRIVER === 'db'
      ? (await readStoredImage(name))?.data
      : await readFile(path.join(UPLOAD_DIR, name)).catch(() => null);
    if (!original) return null;
    const resized = await sharp(original, { limitInputPixels: 40_000_000 })
      .resize({ width: Number(width), withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
    if (STORAGE_DRIVER === 'db') {
      // Không chờ và không làm hỏng lượt xem; hai lượt cùng tạo thì lượt sau được bỏ qua.
      prisma.storedFile.createMany({
        data: [{ name: resizedName(name, width), mime: 'image/webp', size: resized.length, data: resized }],
        skipDuplicates: true,
      }).catch((error) => logUnexpectedError('storeResizedImage', error));
    }
    return resized;
  })();
  resizedImages.set(key, image);
  if (resizedImages.size > MAX_CACHED_IMAGES) resizedImages.delete(resizedImages.keys().next().value!);
  const forget = () => { if (resizedImages.get(key) === image) resizedImages.delete(key); };
  image.then((data) => { if (!data) forget(); }, forget);
  return image;
};

/** Làm sẵn mọi cỡ ngay sau khi tải ảnh lên, lần lượt từng cỡ để không chiếm hết CPU. Không ném lỗi. */
export const prepareResizedImages = async (url: string): Promise<void> => {
  try {
    for (const width of IMAGE_WIDTHS) await readResizedImage(path.basename(url), width);
  } catch (error) {
    logUnexpectedError('prepareResizedImages', error);
  }
};
