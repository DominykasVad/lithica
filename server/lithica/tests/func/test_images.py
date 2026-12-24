import io
import subprocess
from unittest.mock import patch

import pytest
from PIL import Image as PILImage

from lithica import errors
from lithica.func import images


def _png_of_size(width: int, height: int) -> bytes:
    buf = io.BytesIO()
    PILImage.new("RGB", (width, height), (30, 80, 140)).save(buf, format="PNG")
    return buf.getvalue()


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
        ((1000, 1000), (600, 600)),
        ((1000, 6000), (200, 1200)),
        ((6000, 1000), (1200, 200)),
        ((400, 600), (400, 600)),
        ((300, 200), (300, 200)),
        ((400, 2400), (200, 1200)),
        ((300, 1000), (300, 1000)),
        ((1, 5000), (1, 1200)),
    ],
)
def test_scaled_size_non_enlarging_with_max_side(src, expected):
    assert (
        images._scaled_size(src[0], src[1], 600, 600, enlarge=False, max_side=1200)
        == expected
    )


@pytest.mark.parametrize(
    "src,expected",
    [
        ((1200, 800), (900, 600)),
        ((800, 1200), (600, 900)),
        ((1000, 1000), (600, 600)),
        ((400, 600), (400, 600)),
        ((400, 2400), (200, 1200)),
        ((2400, 400), (1200, 200)),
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
