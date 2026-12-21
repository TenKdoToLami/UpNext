"""BoardGameGeek XML API v2 client for Board Games (requires Bearer token)."""

import logging
import threading
import xml.etree.ElementTree as ET
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit, safe_int

logger = logging.getLogger(__name__)

_RATE_LOCK = threading.Lock()
_last_bgg_request = [0.0]
_BGG_MIN_INTERVAL = 1.0


def _parse_safe_xml(xml_text: str) -> Optional[ET.Element]:
    """Parse BGG XML safely, rejecting DOCTYPE/ENTITY declarations."""
    if not xml_text:
        return None
    upper = xml_text[:2048].upper()
    if "<!DOCTYPE" in upper or "<!ENTITY" in upper:
        logger.warning("Rejected unsafe XML payload containing DOCTYPE/ENTITY")
        return None
    try:
        # DOCTYPE/ENTITY already rejected above and Python 3.11 Expat disables external entities.
        return ET.fromstring(xml_text)  # nosec B314
    except ET.ParseError as exc:
        logger.warning("Failed to parse BGG XML: %s", exc)
        return None


class BGGClient(BaseAPIClient):
    """BoardGameGeek XML API v2 client using bare domain + Bearer token."""

    BASE_URL = "https://boardgamegeek.com/xmlapi2"

    def __init__(self, api_key: Optional[str] = None) -> None:
        super().__init__()
        self.api_key = api_key

    def _rate_limit(self) -> None:
        pace_rate_limit(_RATE_LOCK, _last_bgg_request, _BGG_MIN_INTERVAL)

    def _auth_headers(self) -> Dict[str, str]:
        return {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search BoardGameGeek for board games."""
        if not self.api_key:
            logger.warning("BoardGameGeek API token not configured")
            return []

        self._rate_limit()
        xml_text = self.request_text(
            "GET",
            f"{self.BASE_URL}/search",
            params={"query": query, "type": "boardgame"},
            headers=self._auth_headers(),
        )
        root = _parse_safe_xml(xml_text or "")
        if root is None:
            return []

        results = []
        for item in root.findall("item")[:10]:
            item_id = item.attrib.get("id")
            if not item_id:
                continue
            name_el = item.find("name[@type='primary']") or item.find("name")
            year_el = item.find("yearpublished")
            results.append(
                {
                    "id": str(item_id),
                    "source": "bgg",
                    "title": (
                        name_el.attrib.get("value")
                        if name_el is not None
                        else "Unknown"
                    )
                    or "Unknown",
                    "cover_url": None,
                    "year": self.extract_year(
                        year_el.attrib.get("value") if year_el is not None else None
                    ),
                    "description_preview": "",
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full normalized board game details from BGG XML API v2."""
        if not self.api_key:
            logger.warning("BoardGameGeek API token not configured")
            return None

        safe_id = sanitize_external_id(str(external_id))
        if not safe_id.isdigit():
            return None

        self._rate_limit()
        xml_text = self.request_text(
            "GET",
            f"{self.BASE_URL}/thing",
            params={"id": safe_id, "stats": "1"},
            headers=self._auth_headers(),
        )
        root = _parse_safe_xml(xml_text or "")
        if root is None:
            return None
        item = root.find("item")
        if item is None:
            return None

        primary_el = item.find("name[@type='primary']") or item.find("name")
        title = (
            primary_el.attrib.get("value") if primary_el is not None else "Unknown"
        ) or "Unknown"

        alt_titles = []
        for alt_el in item.findall("name[@type='alternate']")[:5]:
            val = alt_el.attrib.get("value")
            if val and val != title and val not in alt_titles:
                alt_titles.append(val)

        year_el = item.find("yearpublished")
        year_val = year_el.attrib.get("value") if year_el is not None else None
        release_date, precision = self.normalize_date_with_precision(year_val)

        play_el = item.find("playingtime")
        play_mins = safe_int(
            play_el.attrib.get("value") if play_el is not None else None
        )

        img_el = item.find("image")
        thumb_el = item.find("thumbnail")
        cover_url = (
            img_el.text.strip() if img_el is not None and img_el.text else None
        ) or (thumb_el.text.strip() if thumb_el is not None and thumb_el.text else None)

        desc_el = item.find("description")
        desc = self.clean_html(desc_el.text if desc_el is not None else "")

        designers: List[str] = []
        publishers: List[str] = []
        tags: List[str] = []
        for link in item.findall("link"):
            ltype = link.attrib.get("type")
            lval = link.attrib.get("value")
            if not lval:
                continue
            if ltype == "boardgamedesigner" and lval not in designers:
                designers.append(lval)
            elif ltype == "boardgamepublisher" and lval not in publishers:
                publishers.append(lval)
            elif (
                ltype in ("boardgamecategory", "boardgamemechanic") and lval not in tags
            ):
                tags.append(lval)

        return {
            "id": safe_id,
            "source": "bgg",
            "title": title,
            "alternate_titles": alt_titles,
            "cover_url": cover_url,
            "description": desc,
            "release_date": release_date,
            "release_date_precision": precision,
            "avg_duration_minutes": play_mins if play_mins and play_mins > 0 else None,
            "authors": (designers or publishers)[:3],
            "tags": tags[:8],
            "external_link": f"https://boardgamegeek.com/boardgame/{safe_id}",
        }
