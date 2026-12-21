import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MediaProbeError, parseProbe, parseSceneCuts, probeMedia, sceneCuts, sceneDetectArgs } from "./measure";
import { ENOENT, ffmpegSync, fakeSpawn, HAS_FFMPEG } from "./test-support";

const VIDEO_HEAD = "  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), ";
const VIDEO_TAIL = ", 45 kb/s, 25 fps, 25 tbr, 12800 tbn (default)";

// The `ffmpeg -i` banner of ffmpeg 8.0 for a 2 s 320x240 25 fps mp4 with mono AAC.
const BANNER = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '/tmp/sample.mp4':
  Metadata:
    major_brand     : isom
    encoder         : Lavf62.3.100
  Duration: 00:00:02.00, start: 0.000000, bitrate: 128 kb/s
${VIDEO_HEAD}320x240 [SAR 1:1 DAR 4:3]${VIDEO_TAIL}
    Metadata:
      handler_name    : VideoHandler
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 69 kb/s (default)
    Metadata:
      handler_name    : SoundHandler
At least one output file must be specified
`;

describe("parseProbe", () => {
  it("reads duration, size, frame rate and audio from a real banner", () => {
    expect(parseProbe(BANNER)).toEqual({ durationMs: 2000, width: 320, height: 240, fps: 25, hasAudio: true });
  });

  it("reports no audio when there is no audio stream", () => {
    const silent = BANNER.replace(/ {2}Stream #0:1.*\n {4}Metadata:\n {6}handler_name {4}: SoundHandler\n/u, "");
    expect(parseProbe(silent)).toMatchObject({ hasAudio: false });
  });

  it("converts hours, minutes and fractions of seconds", () => {
    const long = BANNER.replace("00:00:02.00", "01:02:03.45");
    expect(parseProbe(long)?.durationMs).toBe(3_723_450);
  });

  it("falls back to tbr when the stream has no fps", () => {
    const noFps = BANNER.replace("25 fps, ", "");
    expect(parseProbe(noFps)?.fps).toBe(25);
  });

  it("does not confuse the hex codec tag with the size", () => {
    expect(parseProbe(BANNER)).toMatchObject({ width: 320, height: 240 });
  });

  it("skips a cover picture and takes the next video stream", () => {
    const cover =
      "  Stream #0:2: Video: mjpeg (Baseline), yuvj420p(pc), 600x600 [SAR 1:1 DAR 1:1], 90k tbr (attached pic)\n";
    const withCover = BANNER.replace("  Stream #0:0", `${cover}  Stream #0:0`);
    expect(parseProbe(withCover)).toMatchObject({ width: 320, height: 240 });
  });

  it("returns null without a duration, without a video stream or for N/A", () => {
    expect(parseProbe("Input #0, mp3, from 'a.mp3':\n  Duration: 00:00:05.00\n  Stream #0:0: Audio: mp3\n")).toBeNull();
    expect(parseProbe(BANNER.replace("00:00:02.00", "N/A"))).toBeNull();
    expect(parseProbe("/tmp/x.mp4: No such file or directory")).toBeNull();
    expect(parseProbe(BANNER.replace("00:00:02.00", "00:00:00.00"))).toBeNull();
  });
});

describe("parseSceneCuts / sceneDetectArgs", () => {
  const SHOWINFO = [
    "[Parsed_showinfo_1 @ 0x600] n:   0 pts:  25600 pts_time:1.0     duration:  512 fmt:yuv420p",
    "[Parsed_showinfo_1 @ 0x600] n:   1 pts:  76800 pts_time:3.52    duration:  512 fmt:yuv420p",
    "[Parsed_scale_0 @ 0x601] pts_time:9.9 not a cut",
    "[Parsed_showinfo_1 @ 0x600] n:   2 pts: 128000 pts_time:5.0005  duration:  512 fmt:yuv420p",
  ].join("\n");

  it("turns showinfo marks into milliseconds and ignores other filters", () => {
    expect(parseSceneCuts(SHOWINFO)).toEqual([1000, 3520, 5001]);
  });

  it("finds nothing in an empty log", () => {
    expect(parseSceneCuts("")).toEqual([]);
  });

  it("builds the same ffmpeg arguments as Ads Management, one element per argument", () => {
    const args = sceneDetectArgs("/a b/c.mp4", 0.3);
    expect(args).toContain("select='gt(scene,0.3)',showinfo");
    expect(args).toContain("/a b/c.mp4");
    expect(args.slice(-3)).toEqual(["-f", "null", "-"]);
  });
});

describe("probeMedia / sceneCuts with a fake ffmpeg", () => {
  it("throws NO_FFMPEG when ffmpeg is missing", async () => {
    const { spawn } = fakeSpawn({ error: ENOENT });
    await expect(probeMedia("/x.mp4", { spawn })).rejects.toMatchObject({ failure: "NO_FFMPEG" });
    await expect(sceneCuts("/x.mp4", 0.3, { spawn })).rejects.toMatchObject({ failure: "NO_FFMPEG" });
  });

  it("throws TIMEOUT when ffmpeg hangs past the limit", async () => {
    const { spawn, killed } = fakeSpawn({ hang: true });
    await expect(probeMedia("/x.mp4", { spawn, timeoutMs: 20 })).rejects.toMatchObject({ failure: "TIMEOUT" });
    expect(killed()).toBe(true);
  });

  it("throws UNREADABLE for a banner without a video stream", async () => {
    const { spawn } = fakeSpawn({ stderr: "x.mp4: Invalid data found when processing input\n", code: 1 });
    const failure = probeMedia("/x.mp4", { spawn });
    await expect(failure).rejects.toBeInstanceOf(MediaProbeError);
    await expect(failure).rejects.toMatchObject({ failure: "UNREADABLE" });
  });

  it("probes through the injected spawn and reads the banner", async () => {
    const { spawn, calls } = fakeSpawn({ stderr: BANNER, code: 1 });
    await expect(probeMedia("/x.mp4", { spawn })).resolves.toMatchObject({ width: 320, fps: 25 });
    expect(calls[0]?.args).toEqual(["-hide_banner", "-nostdin", "-i", "/x.mp4"]);
  });

  it("throws UNREADABLE when the scene pass exits with an error", async () => {
    const { spawn } = fakeSpawn({ stderr: "boom", code: 1 });
    await expect(sceneCuts("/x.mp4", 0.3, { spawn })).rejects.toMatchObject({ failure: "UNREADABLE" });
  });
});

(HAS_FFMPEG ? describe : describe.skip)("with the real ffmpeg", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "vf-measure-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("probes a generated video", async () => {
    const file = join(dir, "sample.mp4");
    ffmpegSync([
      ...["-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=25"],
      ...["-f", "lavfi", "-i", "sine=duration=2"],
      ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file],
    ]);
    await expect(probeMedia(file)).resolves.toEqual({
      durationMs: expect.any(Number) as number,
      width: 320,
      height: 240,
      fps: 25,
      hasAudio: true,
    });
    const probe = await probeMedia(file);
    expect(probe.durationMs).toBeGreaterThanOrEqual(1900);
    expect(probe.durationMs).toBeLessThanOrEqual(2100);
  });

  it("finds the one cut between a black and a white second", async () => {
    const file = join(dir, "cut.mp4");
    ffmpegSync([
      ...["-f", "lavfi", "-i", "color=c=black:s=160x120:r=25:d=1"],
      ...["-f", "lavfi", "-i", "color=c=white:s=160x120:r=25:d=1"],
      ...["-filter_complex", "concat=n=2:v=1:a=0", "-c:v", "libx264", "-pix_fmt", "yuv420p", file],
    ]);
    const cuts = await sceneCuts(file);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]).toBeGreaterThanOrEqual(900);
    expect(cuts[0]).toBeLessThanOrEqual(1100);
  });

  it("fails with UNREADABLE for a file that is not a video", async () => {
    await expect(probeMedia(join(dir, "missing.mp4"))).rejects.toMatchObject({ failure: "UNREADABLE" });
  });
});
