"""Which of a card's tags the site already has, before the card is uploaded."""

from collections.abc import Sequence
from dataclasses import dataclass, field

from lithica import model
from lithica.func import tags, visibility
from lithica.modules.cards import card as card_format


@dataclass
class Result:
    """A tag as the site would write it, and what the site knows of it."""

    name: str
    tag: model.Tag | None
    fixed: bool
    sources: list[str] = field(default_factory=list[str])


def look_up(sources: Sequence[str]) -> list[Result]:
    """
    One result per different tag, in the order first asked. Texts that make
    no tag name the site accepts are left out, as they are at an upload.
    """
    names: dict[str, str] = {}
    for source in sources:
        # an upload makes its tags from the card as stored
        name = card_format.tag_name(card_format.storable_text(source))
        if tags.is_valid_name(name):
            names[source] = name
    existing = tags.find_tags(names.values())
    results: dict[int | str, Result] = {}
    for source, name in names.items():
        tag = existing.get(name)
        key = name if tag is None else tag.tag_id
        if key not in results:
            results[key] = Result(name, tag, visibility.is_hiding_tag(name, tag))
        results[key].sources.append(source)
    return list(results.values())
