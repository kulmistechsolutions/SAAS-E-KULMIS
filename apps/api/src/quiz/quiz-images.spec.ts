import sharp from "sharp";
import { ownQuizImageKey, quizImagePrefix, QuizImagesService } from "./quiz-images";

const A = "cmschoolaaaaaaaaaaaaaaaaa";
const B = "cmschoolbbbbbbbbbbbbbbbbb";
const FILE = "abcdefghijklmnopqrstuvwxyz012345.jpg";

describe("quiz question pictures", () => {
  it("keeps only a picture from the school's own folder", () => {
    expect(ownQuizImageKey(A, `${quizImagePrefix(A)}${FILE}`)).toBe(`quiz-images/${A}/${FILE}`);
    expect(ownQuizImageKey(A, `${quizImagePrefix(B)}${FILE}`)).toBeNull();
    expect(ownQuizImageKey(A, `quiz-images/${A}/../${B}/${FILE}`)).toBeNull();
    expect(ownQuizImageKey(A, `https://evil.example/x.jpg`)).toBeNull();
    expect(ownQuizImageKey(A, null)).toBeNull();
  });

  it("re-encodes an upload, shrinks it, and stores it under the school", async () => {
    const put = jest.fn().mockResolvedValue(undefined);
    const svc = new QuizImagesService(
      { putObject: put } as never,
      { get: () => undefined } as never,
    );
    const big = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: "#3366aa" },
    })
      .jpeg()
      .toBuffer();
    const { imageKey } = await svc.upload(A, big);
    expect(ownQuizImageKey(A, imageKey)).toBe(imageKey);
    const stored = put.mock.calls[0][2] as Buffer;
    const meta = await sharp(stored).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBe(1600);
  });

  it("refuses a file that is not a picture", async () => {
    const svc = new QuizImagesService({ putObject: jest.fn() } as never, { get: () => undefined } as never);
    await expect(svc.upload(A, Buffer.from("not an image"))).rejects.toThrow();
  });
});
