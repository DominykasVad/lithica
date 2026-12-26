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


def _mp4_with_circle(width: int, height: int, rotation: int | None) -> bytes:
    im = PILImage.new("RGB", (width, height), (255, 255, 255))
    radius = min(width, height) * 5 // 18
    cx, cy = width // 2, height // 2
    ImageDraw.Draw(im).ellipse(
        (cx - radius, cy - radius, cx + radius, cy + radius), fill=(0, 0, 0)
    )
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    raw_mp4 = images.Image(buf.getvalue()).to_mp4()
    if rotation is None:
        return raw_mp4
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
                str(rotation),
                "-i",
                src_file.name,
                "-c",
                "copy",
                out_file.name,
            ],
            check=True,
        )
        return out_file.read()


def test_resize_fill_preserves_proportions_for_rotated_mp4():
    image = images.Image(_mp4_with_circle(1280, 720, 90))
    image.resize_fill(600, 600, enlarge=False, max_side=1200)
    assert (image.width, image.height) == (600, 1067)
    assert isinstance(image.content, bytes)
    circle_w, circle_h = _dark_circle_bbox(image.content)
    assert abs(circle_w - circle_h) <= 2
    assert circle_w > 250


def _round_circle(png_bytes: bytes) -> None:
    circle_w, circle_h = _dark_circle_bbox(png_bytes)
    assert abs(circle_w - circle_h) <= 2
    assert circle_w > 100


@pytest.mark.parametrize(
    "orientation,expected",
    [
        (1, (800, 400)),
        (3, (800, 400)),
        (5, (400, 800)),
        (6, (400, 800)),
        (7, (400, 800)),
        (8, (400, 800)),
    ],
)
def test_size_of_exif_oriented_jpeg_is_as_shown(orientation, expected):
    image = images.Image(_jpeg_with_circle(800, 400, orientation))
    assert (image.width, image.height) == expected
    with PILImage.open(io.BytesIO(image.to_png())) as drawn:
        assert drawn.size == expected


@pytest.mark.parametrize(
    "rotation,expected", [(None, (1280, 720)), (90, (720, 1280)), (-90, (720, 1280))]
)
def test_size_of_rotated_mp4_is_as_shown(rotation, expected):
    image = images.Image(_mp4_with_circle(1280, 720, rotation))
    assert (image.width, image.height) == expected
    with PILImage.open(io.BytesIO(image.to_png())) as drawn:
        assert drawn.size == expected


def test_unreadable_rotation_keeps_the_stored_size():
    real_execute = images.Image._execute

    def failing_frame_probe(self, cli, *args, **kwargs):
        if "-show_frames" in cli:
            raise errors.ProcessingError("no frame")
        return real_execute(self, cli, *args, **kwargs)

    with patch.object(images.Image, "_execute", failing_frame_probe):
        image = images.Image(_jpeg_with_circle(800, 400, 6))
    assert (image.width, image.height) == (800, 400)


def test_to_jpeg_of_exif_rotated_jpeg():
    jpeg = images.Image(_jpeg_with_circle(800, 400, 6)).to_jpeg()
    with PILImage.open(io.BytesIO(jpeg)) as drawn:
        assert drawn.size == (400, 800)
    _round_circle(jpeg)


def test_to_mp4_of_rotated_mp4():
    mp4 = images.Image(_mp4_with_circle(1280, 720, 90)).to_mp4()
    image = images.Image(mp4)
    assert (image.width, image.height) == (720, 1280)
    _round_circle(image.to_png())


def test_to_mp4_of_odd_sized_exif_rotated_jpeg():
    mp4 = images.Image(_jpeg_with_circle(801, 401, 6)).to_mp4()
    image = images.Image(mp4)
    assert (image.width, image.height) == (400, 800)
    _round_circle(image.to_png())


def test_size_of_rotated_heif_is_as_shown():
    im = PILImage.new("RGB", (800, 400), (255, 255, 255))
    ImageDraw.Draw(im).ellipse((300, 100, 500, 300), fill=(0, 0, 0))
    exif = im.getexif()
    exif[0x0112] = 6
    buf = io.BytesIO()
    im.save(buf, format="HEIF", exif=exif.tobytes())
    image = images.Image(buf.getvalue())
    assert (image.width, image.height) == (400, 800)
    _round_circle(image.to_png())
