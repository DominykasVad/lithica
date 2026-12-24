import json
import logging
import math
import re
import shlex
import subprocess
from collections.abc import Generator
from contextlib import contextmanager
from io import BytesIO

from PIL import Image as PILImage
from PIL import features
from pillow_heif import register_heif_opener

from lithica import errors
from lithica.func import content as content_module
from lithica.func import mime, png, util
from lithica.func.content import Content, ContentLike

logger = logging.getLogger(__name__)
# seconds one ffmpeg or ffprobe run may take before it is killed
FFMPEG_TIMEOUT = 600
register_heif_opener()
if not features.check("avif"):
    # AVIF support is built into Pillow for some distros
    # e.g. nixpkgs
    import pillow_avif  # noqa: F401


@contextmanager
def pillow_image(content: ContentLike) -> Generator[PILImage.Image]:
    """Open pixel content while retaining Pillow's existing decoding limits."""
    with png.for_decoding(content) as pixels:
        source = pixels.path if isinstance(pixels, Content) else BytesIO(pixels)
        with PILImage.open(source) as image:
            yield image


def convert_heif_to_png(content: ContentLike) -> bytes:
    with pillow_image(content) as img:
        img_byte_arr = BytesIO()
        img.save(img_byte_arr, format="PNG")
        return img_byte_arr.getvalue()


def _scaled_size(
    src_width: int,
    src_height: int,
    width: int,
    height: int,
    *,
    enlarge: bool = True,
    max_side: int | None = None,
) -> tuple[int, int]:
    width_greater = src_width > src_height
    short_side = src_height if width_greater else src_width
    long_side = src_width if width_greater else src_height
    short_target = height if width_greater else width

    if max_side is not None and max_side * short_side < short_target * long_side:
        if not enlarge and long_side <= max_side:
            return src_width, src_height
        new_long = max_side
        new_short = max(1, round(short_side * max_side / long_side))
    else:
        if not enlarge and short_side <= short_target:
            return src_width, src_height
        new_short = short_target
        new_long = max(1, round(long_side * short_target / short_side))

    return (new_long, new_short) if width_greater else (new_short, new_long)


class Image:
    """
    A picture or a video, looked at and converted with ffmpeg. The content
    may be a file (see lithica.func.content); it is handed to ffmpeg by
    name and never read into memory here.
    """

    def __init__(self, content: ContentLike) -> None:
        self.content: ContentLike = content
        self._reload_info()

    @property
    def width(self) -> int:
        return self.info["streams"][0]["width"]

    @property
    def height(self) -> int:
        return self.info["streams"][0]["height"]

    @property
    def frames(self) -> int:
        return self.info["streams"][0]["nb_read_frames"]

    def resize_fill(
        self,
        width: int,
        height: int,
        *,
        enlarge: bool = True,
        max_side: int | None = None,
    ) -> None:
        target_width, target_height = _scaled_size(
            self.width,
            self.height,
            width,
            height,
            enlarge=enlarge,
            max_side=max_side,
        )
        filter_args = (
            ["-filter:v", f"scale='{target_width}:{target_height}'"]
            if (target_width, target_height) != (self.width, self.height)
            else []
        )

        cli = [
            "-i",
            "{path}",
            "-f",
            "image2",
            *filter_args,
            "-map",
            "0:v:0",
            "-vframes",
            "1",
            "-vcodec",
            "png",
            "-",
        ]
        if (
            "duration" in self.info["format"]
            and self.info["format"]["format_name"] != "swf"
        ):
            duration = float(self.info["format"]["duration"])
            if duration > 3:
                cli = [
                    "-ss",
                    "%d" % math.floor(duration * 0.3),
                ] + cli
        content = self._execute(cli, ignore_error_if_data=True)
        if not content:
            raise errors.ProcessingError("Error while resizing image.")
        self.content = content
        self._reload_info()

    def to_png(self) -> bytes:
        return self._execute(
            [
                "-i",
                "{path}",
                "-f",
                "image2",
                "-map",
                "0:v:0",
                "-vframes",
                "1",
                "-vcodec",
                "png",
                "-",
            ]
        )

    def to_jpeg(self) -> bytes:
        return self._execute(
            [
                "-f",
                "lavfi",
                "-i",
                "color=white:s=%dx%d" % (self.width, self.height),
                "-i",
                "{path}",
                "-f",
                "image2",
                "-filter_complex",
                "[0:v][1:v]overlay[v]",
                "-map",
                "[v]",
                "-vframes",
                "1",
                "-vcodec",
                "mjpeg",
                "-",
            ]
        )

    def to_webm(self) -> bytes:
        with util.create_temp_file_path(suffix=".log") as phase_log_path:
            # Pass 1
            self._execute(
                [
                    "-i",
                    "{path}",
                    "-pass",
                    "1",
                    "-passlogfile",
                    phase_log_path,
                    "-vcodec",
                    "libvpx-vp9",
                    "-crf",
                    "4",
                    "-b:v",
                    "2500K",
                    "-acodec",
                    "libvorbis",
                    "-f",
                    "webm",
                    "-y",
                    "/dev/null",
                ]
            )

            # Pass 2
            return self._execute(
                [
                    "-i",
                    "{path}",
                    "-pass",
                    "2",
                    "-passlogfile",
                    phase_log_path,
                    "-vcodec",
                    "libvpx-vp9",
                    "-crf",
                    "4",
                    "-b:v",
                    "2500K",
                    "-acodec",
                    "libvorbis",
                    "-f",
                    "webm",
                    "-",
                ]
            )

    def to_mp4(self) -> bytes:
        with util.create_temp_file_path(suffix=".dat") as mp4_temp_path:
            width = self.width
            height = self.height
            altered_dimensions = False

            if self.width % 2 != 0:
                width = self.width - 1
                altered_dimensions = True

            if self.height % 2 != 0:
                height = self.height - 1
                altered_dimensions = True

            args = [
                "-i",
                "{path}",
                "-vcodec",
                "libx264",
                "-preset",
                "slow",
                "-crf",
                "22",
                "-b:v",
                "200K",
                "-profile:v",
                "main",
                "-pix_fmt",
                "yuv420p",
                "-acodec",
                "aac",
                "-f",
                "mp4",
            ]

            if altered_dimensions:
                args += ["-filter:v", "scale='%d:%d'" % (width, height)]

            self._execute(args + ["-y", mp4_temp_path])

            with open(mp4_temp_path, "rb") as mp4_temp:
                return mp4_temp.read()

    def check_for_sound(self) -> bool:
        audioinfo = json.loads(
            self._execute(
                [
                    "-i",
                    "{path}",
                    "-of",
                    "json",
                    "-select_streams",
                    "a",
                    "-show_streams",
                ],
                program="ffprobe",
            ).decode("utf-8")
        )
        assert "streams" in audioinfo
        if len(audioinfo["streams"]) < 1:
            return False

        log = self._execute(
            [
                "-hide_banner",
                "-progress",
                "-",
                "-i",
                "{path}",
                "-af",
                "volumedetect",
                "-max_muxing_queue_size",
                "99999",
                "-vn",
                "-sn",
                "-f",
                "null",
                "-y",
                "/dev/null",
            ],
            get_logs=True,
        ).decode("utf-8", errors="replace")
        log_match = re.search(r".*volumedetect.*mean_volume: (.*) dB", log)
        if not log_match or not log_match.groups():
            raise errors.ProcessingError(
                "A problem occured when trying to check for audio"
            )
        meanvol = float(log_match.groups()[0])

        # -91.0 dB is the minimum for 16-bit audio, assume sound if > -80.0 dB
        return meanvol > -80.0

    def _execute(
        self,
        cli: list[str],
        program: str = "ffmpeg",
        ignore_error_if_data: bool = False,
        get_logs: bool = False,
    ) -> bytes:
        mime_type = mime.get_mime_type(self.content)
        if mime.is_heif(mime_type):
            # FFmpeg does not support HEIF.
            # https://trac.ffmpeg.org/ticket/6521
            self.content = convert_heif_to_png(self.content)
        extension = mime.get_extension(mime_type)
        assert extension
        with (
            png.for_decoding(self.content) as pixels,
            content_module.as_file(pixels, suffix="." + extension) as path,
        ):
            cli = [program, "-loglevel", "32" if get_logs else "24"] + cli
            cli = [part.format(path=path) for part in cli]
            proc = subprocess.Popen(
                cli,
                stdout=subprocess.PIPE,
                stdin=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
            try:
                out, err = proc.communicate(timeout=FFMPEG_TIMEOUT)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.communicate()
                logger.warning(
                    "Killed %s after %d seconds (cli=%r)",
                    program,
                    FFMPEG_TIMEOUT,
                    " ".join(shlex.quote(arg) for arg in cli),
                )
                raise errors.ProcessingError(
                    "Error while processing image.\nProcessing took too long."
                ) from None
            if proc.returncode != 0:
                logger.warning(
                    "Failed to execute ffmpeg command (cli=%r, err=%r)",
                    " ".join(shlex.quote(arg) for arg in cli),
                    err,
                )
                if (len(out) > 0 and not ignore_error_if_data) or len(out) == 0:
                    raise errors.ProcessingError(
                        "Error while processing image.\n" + err.decode("utf-8")
                    )
            return err if get_logs else out

    def _reload_info(self) -> None:
        self.info = json.loads(
            self._execute(
                [
                    "-i",
                    "{path}",
                    "-of",
                    "json",
                    "-select_streams",
                    "v",
                    "-show_format",
                    "-show_streams",
                ],
                program="ffprobe",
            ).decode("utf-8")
        )
        assert "format" in self.info
        assert "streams" in self.info
        if len(self.info["streams"]) < 1:
            logger.warning("The video contains no video streams.")
            raise errors.ProcessingError("The video contains no video streams.")
