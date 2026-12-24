import logging
import os
import re
from typing import Any

import yaml

from lithica import errors

logger = logging.getLogger(__name__)


def _merge(left: dict, right: dict) -> dict:
    for key in right:
        if key in left:
            if isinstance(left[key], dict) and isinstance(right[key], dict):
                _merge(left[key], right[key])
            elif left[key] != right[key]:
                left[key] = right[key]
        else:
            left[key] = right[key]
    return left


def _container_config() -> dict:
    if "TEST_ENVIRONMENT" not in os.environ:
        for key in ["POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_HOST"]:
            if key not in os.environ:
                raise errors.ConfigError(f'Environment variable "{key}" not set')
    return {
        "debug": True,
        "show_sql": int(os.getenv("LOG_SQL", 0)),
        "data_url": os.getenv("DATA_URL", "data/"),
        "data_dir": "/data/",
        "database": "postgresql://%(user)s:%(pass)s@%(host)s:%(port)d/%(db)s"
        % {
            "user": os.getenv("POSTGRES_USER"),
            "pass": os.getenv("POSTGRES_PASSWORD"),
            "host": os.getenv("POSTGRES_HOST"),
            "port": int(os.getenv("POSTGRES_PORT", 5432)),
            "db": os.getenv("POSTGRES_DB", os.getenv("POSTGRES_USER")),
        },
    }


def _environment_overrides() -> dict:
    """Settings an image or a compose file switches on through the environment."""
    overrides: dict = {}
    if os.getenv("API_DOCS"):
        overrides["api_docs"] = os.getenv("API_DOCS") not in ("0", "false", "no")
    file_link_secret = os.getenv("FILE_LINK_SECRET")
    if file_link_secret is not None:
        # set but empty is unset: compose files pass it on as it is in .env
        overrides["file_link_secret"] = file_link_secret or None
    modules = os.getenv("MODULES")
    if modules is not None:
        # Set means it decides, also when it is empty: that is how a compose
        # file switches off the modules a config file lists.
        overrides["modules"] = [
            name.strip() for name in modules.split(",") if name.strip()
        ]
    return overrides


def _file_config(filename: str) -> dict:
    with open(filename) as handle:
        return yaml.load(handle.read(), Loader=yaml.SafeLoader) or {}


def _running_inside_container() -> bool:
    env = os.environ.keys()
    return (
        os.path.exists("/.dockerenv")
        or "KUBERNETES_SERVICE_HOST" in env
        or "container" in env  # set by lxc/podman
    )


def default_secret() -> str:
    """Return the placeholder secret that ships in config.yaml.dist."""
    return _file_config("config.yaml.dist")["secret"]


def validate_secret() -> None:
    """
    Refuse a missing secret and the placeholder one. The secret salts the
    password hashes and signs the content URLs, and the placeholder is public.
    """
    secret = config.get("secret")
    if not isinstance(secret, str) or not secret.strip():
        raise errors.ConfigError(
            "'secret' is not set. Set it to a long random string in config.yaml."
        )
    if secret == default_secret():
        raise errors.ConfigError(
            "'secret' still has the default value from config.yaml.dist. "
            "Set it to a long random string in config.yaml."
        )


VISIBILITIES = ("open", "nsfw-login", "login")
# the characters a file link secret may have: it goes into the web server's
# configuration as it is, where anything else could change its meaning
FILE_LINK_SECRET_PATTERN = re.compile(r"[A-Za-z0-9_-]{32,}")


def validate_visibility() -> None:
    if config.get("visibility", "open") not in VISIBILITIES:
        raise errors.ConfigError(
            "'visibility' must be one of %s." % ", ".join(VISIBILITIES)
        )
    if not isinstance(config.get("share_links_nsfw", False), bool):
        raise errors.ConfigError("'share_links_nsfw' must be true or false.")
    nsfw_tag = config.get("nsfw_tag", "nsfw")
    if not isinstance(nsfw_tag, str) or not nsfw_tag.strip():
        raise errors.ConfigError("'nsfw_tag' must be the name of a tag.")
    if not isinstance(config.get("nsfw_hide_names", False), bool):
        raise errors.ConfigError("'nsfw_hide_names' must be true or false.")


def validate_file_link_secret() -> None:
    secret = config.get("file_link_secret")
    if secret is None:
        if config.get("visibility", "open") != "open":
            # what the API hides, its files still show: their addresses work
            # for anyone who has them
            logger.warning(
                "'visibility' is %r but 'file_link_secret' is not set: post "
                "files stay reachable by anyone with an address. Set it to "
                "sign the file links (see the README, Signed file links).",
                config["visibility"],
            )
        return
    if not isinstance(secret, str) or not FILE_LINK_SECRET_PATTERN.fullmatch(secret):
        raise errors.ConfigError(
            "'file_link_secret' must be at least 32 letters, digits, - or _ "
            "(for example the output of: openssl rand -hex 32), or unset."
        )


def validate_mail_domain() -> None:
    """
    Refuse to send mail without knowing our own address. Password reset
    mails carry a link to this site, and "domain" is the only trustworthy
    source for it.
    """
    if config["smtp"]["host"] and not config.get("domain"):
        raise errors.ConfigError(
            "'domain' is not set, but SMTP is configured. Set 'domain' to the "
            "public address of this site (for example https://booru.example.com); "
            "password reset mails link to it."
        )


def validate() -> None:
    """
    Check whether config doesn't contain errors that might prove
    lethal at runtime.
    """
    from lithica.func.auth import RANK_MAP

    validate_secret()
    validate_visibility()
    validate_file_link_secret()

    for privilege, rank in config["privileges"].items():
        if rank not in RANK_MAP.values():
            raise errors.ConfigError(
                "Rank %r for privilege %r is missing" % (rank, privilege)
            )
    if config["default_rank"] not in RANK_MAP.values():
        raise errors.ConfigError(
            "Default rank %r is not on the list of known ranks"
            % (config["default_rank"])
        )

    for key in ["data_url", "data_dir"]:
        if not config[key]:
            raise errors.ConfigError("Service is not configured: %r is missing" % key)

    if not os.path.isabs(config["data_dir"]):
        raise errors.ConfigError("data_dir must be an absolute path")

    if not config["database"]:
        raise errors.ConfigError("Database is not configured")

    if config["webhooks"] and not isinstance(config["webhooks"], list):
        raise errors.ConfigError("Webhooks must be provided as a list of URLs")

    cors_origins = config["cors_origins"] or []
    if not isinstance(cors_origins, list) or not all(
        isinstance(origin, str) for origin in cors_origins
    ):
        raise errors.ConfigError("cors_origins must be a list of origins")
    for origin in cors_origins:
        if origin == "*":
            raise errors.ConfigError(
                "cors_origins does not accept '*'. List each allowed origin."
            )
        if not re.fullmatch(r"https?://[^/\s]+", origin):
            raise errors.ConfigError(
                "cors_origins entry %r is not an origin. Use the form "
                "'https://example.com', with no path or trailing slash." % origin
            )

    max_upload_size = config["max_upload_size"]
    if (
        isinstance(max_upload_size, bool)
        or not isinstance(max_upload_size, int)
        or max_upload_size <= 0
    ):
        raise errors.ConfigError("max_upload_size must be a positive number of bytes")
    max_base64_upload_size = config["max_base64_upload_size"]
    if (
        isinstance(max_base64_upload_size, bool)
        or not isinstance(max_base64_upload_size, int)
        or max_base64_upload_size <= 0
    ):
        raise errors.ConfigError(
            "max_base64_upload_size must be a positive number of bytes"
        )

    lifetime = config["password_reset_token_lifetime"]
    if isinstance(lifetime, bool) or not isinstance(lifetime, int) or lifetime <= 0:
        raise errors.ConfigError(
            "password_reset_token_lifetime must be a positive number of seconds"
        )

    interval = config["password_reset_mail_interval"]
    if isinstance(interval, bool) or not isinstance(interval, int) or interval < 0:
        raise errors.ConfigError(
            "password_reset_mail_interval must be a number of seconds, 0 or more"
        )

    thumbnails = config.get("thumbnails")
    if not isinstance(thumbnails, dict) or any(
        isinstance(thumbnails.get(name), bool)
        or not isinstance(thumbnails.get(name), int)
        or thumbnails[name] <= 0
        for name in (
            "avatar_width",
            "avatar_height",
            "post_width",
            "post_height",
            "post_max_side",
        )
    ):
        raise errors.ConfigError("thumbnails sizes must be positive integers")

    features = config.get("features")
    if not isinstance(features, dict) or any(
        type(features.get(name)) is not bool
        for name in ("pools", "favorites", "scores", "notes", "comments")
    ):
        raise errors.ConfigError(
            "features must contain boolean switches for all five features"
        )

    jobs = config.get("jobs")
    if (
        not isinstance(jobs, dict)
        or type(jobs.get("worker")) is not bool
        or type(jobs.get("poll_interval")) is not int
        or jobs["poll_interval"] < 1
        or type(jobs.get("keep_done_days")) is not int
        or jobs["keep_done_days"] < 0
    ):
        raise errors.ConfigError(
            "jobs requires boolean worker, positive poll_interval "
            "and nonnegative keep_done_days"
        )

    validate_mail_domain()

    if config["smtp"]["host"]:
        if not config["smtp"]["port"]:
            raise errors.ConfigError("SMTP host is set but port is not set")
        if not config["smtp"]["user"]:
            raise errors.ConfigError("SMTP host is set but username is not set")
        if not config["smtp"]["pass"]:
            raise errors.ConfigError("SMTP host is set but password is not set")
        if not config["smtp"]["from"]:
            raise errors.ConfigError(
                "From address must be set to use mail-based password reset"
            )


def _read_config() -> dict:
    ret = _file_config("config.yaml.dist")
    if os.path.isfile("config.yaml"):
        ret = _merge(ret, _file_config("config.yaml"))
    elif os.path.isdir("config.yaml"):
        logger.warning("'config.yaml' should be a file, not a directory, skipping")
    if _running_inside_container():
        ret = _merge(ret, _container_config())
    return _merge(ret, _environment_overrides())


# Any: the settings are whatever the YAML files hold
config: dict[str, Any] = _read_config()
