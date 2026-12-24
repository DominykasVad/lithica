import io
import subprocess
import tempfile
from unittest.mock import patch

import pytest
from PIL import Image as PILImage
from PIL import ImageDraw

from lithica import errors
from lithica.func import images


def _png_of_size(width: int, height: int) -> bytes:
    buf = io.BytesIO()
    PILImage.new("RGB", (width, height), (30, 80, 140)).save(buf, format="PNG")
    return buf.getvalue()


def _jpeg_with_circle(width: int, height: int, orientation: int) -> bytes:
    im = PILImage.new("RGB", (width, height), (255, 255, 255))
    radius = min(width, height) // 4
    cx, cy = width // 2, height // 2
    ImageDraw.Draw(im).ellipse(
        (cx - radius, cy - radius, cx + radius, cy + radius), fill=(0, 0, 0)
    )
    exif = im.getexif()
    exif[0x0112] = orientation
    buf = io.BytesIO()
    im.save(buf, format="JPEG", exif=exif.tobytes())
    return buf.getvalue()


def _dark_circle_bbox(png_bytes: bytes) -> tuple[int, int]:
    lut = [255 if value < 128 else 0 for value in range(256)]
    with PILImage.open(io.BytesIO(png_bytes)) as im:
        bbox = im.convert("L").point(lut).getbbox()
    assert bbox is not None
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


def test_ffmpeg_is_run_without_a_shell(read_asset):
    real_popen = subprocess.Popen
    calls = []

    def recording_popen(cli, **kwargs):
        calls.append((cli, kwargs))
        return real_popen(cli, **kwargs)

    with patch("subprocess.Popen", side_effect=recording_popen):
        image = images.Image(read_asset("png.png"))
    assert image.width > 0 and image.height > 0
    assert calls
    for cli, kwargs in calls:
        assert isinstance(cli, list)
        assert all(isinstance(part, str) for part in cli)
        assert cli[0] in ("ffmpeg", "ffprobe")
        assert not kwargs.get("shell")
        assert kwargs["stdin"] == subprocess.DEVNULL


def test_ffmpeg_is_killed_on_timeout(read_asset):
    with patch("subprocess.Popen") as popen:
        proc = popen.return_value
        proc.communicate.side_effect = [
            subprocess.TimeoutExpired(cmd="ffprobe", timeout=1),
            (b"", b""),
        ]
        with pytest.raises(errors.ProcessingError, match="took too long"):
            images.Image(read_asset("png.png"))
    proc.kill.assert_called_once_with()
    assert proc.communicate.call_args_list[0].kwargs == {
        "timeout": images.FFMPEG_TIMEOUT
    }


def test_slow_ffmpeg_fails_the_request(read_asset, monkeypatch):
    # a real process that outlives the limit: "sleep" stands in for ffprobe
    monkeypatch.setattr(images, "FFMPEG_TIMEOUT", 0.2)
    real_popen = subprocess.Popen

    def sleeping_popen(cli, **kwargs):
        return real_popen(["sleep", "30"], **kwargs)

    with patch("subprocess.Popen", side_effect=sleeping_popen):
        with pytest.raises(errors.ProcessingError, match="took too long"):
            images.Image(read_asset("png.png"))


@pytest.mark.parametrize(
    "src,expected",
    [
        ((2000, 3000), (600, 900)),
        ((3840, 2160), (1067, 600)),
        ((1200, 800), (900, 600)),
        ((800, 1200), (600, 900)),
        ((1000, 1000), (600, 600)),
        ((1000, 6000), (200, 1200)),
        ((6000, 1000), (1200, 200)),
        ((400, 600), (400, 600)),
        ((300, 200), (300, 200)),
        ((400, 2400), (200, 1200)),
        ((2400, 400), (1200, 200)),
        ((300, 1000), (300, 1000)),
        ((1, 5000), (1, 1200)),
    ],
)
def test_resize_fill_non_enlarging_with_max_side(src, expected):
    image = images.Image(_png_of_size(*src))
    image.resize_fill(600, 600, enlarge=False, max_side=1200)
    assert (image.width, image.height) == expected


def test_resize_fill_enlarges_by_default():
    image = images.Image(_png_of_size(100, 150))
    image.resize_fill(300, 300)
    assert (image.width, image.height) == (300, 450)


@pytest.mark.parametrize("orientation", [6, 8])
def test_resize_fill_preserves_proportions_for_exif_rotated_jpeg(orientation):
    image = images.Image(_jpeg_with_circle(1200, 800, orientation))
    image.resize_fill(600, 600, enlarge=False, max_side=1200)
    assert (image.width, image.height) == (600, 900)
    assert isinstance(image.content, bytes)
    circle_w, circle_h = _dark_circle_bbox(image.content)
    assert abs(circle_w - circle_h) <= 2
    assert circle_w > 200


def test_resize_fill_caps_long_exif_rotated_jpeg():
    image = images.Image(_jpeg_with_circle(400, 2400, 6))
    image.resize_fill(600, 600, enlarge=False, max_side=1200)
    assert (image.width, image.height) == (1200, 200)


def test_resize_fill_avatar_preserves_proportions_for_exif_rotated_jpeg():
    image = images.Image(_jpeg_with_circle(1200, 800, 6))
    image.resize_fill(300, 300)
    assert (image.width, image.height) == (300, 450)


def test_resize_fill_preserves_proportions_for_rotated_mp4():
    im = PILImage.new("RGB", (1280, 720), (255, 255, 255))
    ImageDraw.Draw(im).ellipse((440, 160, 840, 560), fill=(0, 0, 0))
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    raw_mp4 = images.Image(buf.getvalue()).to_mp4()
    with (
        tempfile.NamedTemporaryFile(suffix=".mp4") as src_file,
        tempfile.NamedTemporaryFile(suffix=".mp4") as out_file,
    ):
        src_file.write(raw_mp4)
        src_file.flush()
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loglevel",
                "error",
                "-display_rotation",
                "90",
                "-i",
                src_file.name,
                "-c",
                "copy",
                out_file.name,
            ],
            check=True,
        )
        rotated_mp4 = out_file.read()

    image = images.Image(rotated_mp4)
    image.resize_fill(600, 600, enlarge=False, max_side=1200)
    assert (image.width, image.height) == (600, 1067)
    assert isinstance(image.content, bytes)
    circle_w, circle_h = _dark_circle_bbox(image.content)
    assert abs(circle_w - circle_h) <= 2
    assert circle_w > 250
