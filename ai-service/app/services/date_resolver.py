import calendar
import re
from datetime import date, datetime, timedelta

NOT_SPECIFIED = "Not specified"

WEEKDAYS = {
    "monday": 0,
    "tuesday": 1,
    "wednesday": 2,
    "thursday": 3,
    "friday": 4,
    "saturday": 5,
    "sunday": 6,
}

MONTHS = {
    "january": 1, "jan": 1,
    "february": 2, "feb": 2,
    "march": 3, "mar": 3,
    "april": 4, "apr": 4,
    "may": 5,
    "june": 6, "jun": 6,
    "july": 7, "jul": 7,
    "august": 8, "aug": 8,
    "september": 9, "sep": 9, "sept": 9,
    "october": 10, "oct": 10,
    "november": 11, "nov": 11,
    "december": 12, "dec": 12,
}

UNRESOLVED = {
    "", "not specified", "n/a", "na", "none", "unknown", "unspecified",
    "tbd", "tba", "soon", "later", "asap", "as soon as possible",
}


def _as_date(value):
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value)[:10]
    return datetime.strptime(text, "%Y-%m-%d").date()


def _with_year(month, day, meeting_date):
    try:
        resolved = date(meeting_date.year, month, day)
    except ValueError:
        return None
    if resolved < meeting_date:
        try:
            return date(meeting_date.year + 1, month, day)
        except ValueError:
            return None
    return resolved


def resolve_deadline(phrase, meeting_date):
    """Turn an explicit transcript phrase into a calendar date.

    Vague wording such as "soon" stays "Not specified". This function does not
    invent a date when the transcript does not contain a resolvable phrase.
    """
    if phrase is None:
        return NOT_SPECIFIED, None

    raw = str(phrase).strip()
    lowered = raw.lower().strip(" .")
    if lowered in UNRESOLVED:
        return NOT_SPECIFIED, None

    try:
        anchor = _as_date(meeting_date)
    except (TypeError, ValueError):
        return raw, None

    iso_match = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", lowered)
    if iso_match:
        try:
            resolved = date(int(iso_match.group(1)), int(iso_match.group(2)), int(iso_match.group(3)))
        except ValueError:
            return raw, None
        return resolved.isoformat(), resolved

    if lowered in {"today", "by today", "end of today"}:
        return anchor.isoformat(), anchor
    if lowered in {"tomorrow", "by tomorrow"}:
        resolved = anchor + timedelta(days=1)
        return resolved.isoformat(), resolved
    if lowered in {"next week", "in a week", "in one week", "by next week"}:
        resolved = anchor + timedelta(days=7)
        return resolved.isoformat(), resolved
    if lowered in {"end of the month", "end of month", "by the end of the month", "month end"}:
        last_day = calendar.monthrange(anchor.year, anchor.month)[1]
        resolved = date(anchor.year, anchor.month, last_day)
        return resolved.isoformat(), resolved

    relative_days = re.fullmatch(r"(?:in|within) (\d{1,2}) days?", lowered)
    if relative_days:
        resolved = anchor + timedelta(days=int(relative_days.group(1)))
        return resolved.isoformat(), resolved

    relative_weeks = re.fullmatch(r"(?:in|within) (\d{1,2}) weeks?", lowered)
    if relative_weeks:
        resolved = anchor + timedelta(weeks=int(relative_weeks.group(1)))
        return resolved.isoformat(), resolved

    weekday = re.fullmatch(
        r"(?:by |on |this |next )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)",
        lowered,
    )
    if weekday:
        target = WEEKDAYS[weekday.group(1)]
        delta = (target - anchor.weekday()) % 7
        if lowered.startswith("next ") and delta == 0:
            delta = 7
        resolved = anchor + timedelta(days=delta)
        return resolved.isoformat(), resolved

    named = re.fullmatch(r"(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?", lowered)
    if named and named.group(2) in MONTHS:
        month = MONTHS[named.group(2)]
        day = int(named.group(1))
        if named.group(3):
            try:
                resolved = date(int(named.group(3)), month, day)
            except ValueError:
                return raw, None
        else:
            resolved = _with_year(month, day, anchor)
        if resolved:
            return resolved.isoformat(), resolved

    month_first = re.fullmatch(r"([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?:,)?(?: (\d{4}))?", lowered)
    if month_first and month_first.group(1) in MONTHS:
        month = MONTHS[month_first.group(1)]
        day = int(month_first.group(2))
        if month_first.group(3):
            try:
                resolved = date(int(month_first.group(3)), month, day)
            except ValueError:
                return raw, None
        else:
            resolved = _with_year(month, day, anchor)
        if resolved:
            return resolved.isoformat(), resolved

    return raw, None


if __name__ == "__main__":
    anchor = date(2026, 12, 2)
    checks = {
        "Friday": "2026-12-04",
        "Monday": "2026-12-07",
        "tomorrow": "2026-12-03",
        "soon": None,
        "Not specified": None,
        "15 March": "2027-03-15",
        "3 December": "2026-12-03",
    }
    for phrase, expected in checks.items():
        label, resolved = resolve_deadline(phrase, anchor)
        actual = resolved.isoformat() if resolved else None
        print(phrase, "->", label, actual)
        if actual != expected:
            raise SystemExit(f"Expected {expected} for {phrase}")
    print("date resolver checks passed")
