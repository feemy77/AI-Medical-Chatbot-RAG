"""Pure timing rules for daily medicine reminder follow-ups.

The caller must supply the user's current local time and current status; this
module does not access patient records or send notifications.
"""
from datetime import datetime, time


def due_followup_slot(scheduled_time: str, status: str | None, now: datetime) -> int | None:
    """Return today's elapsed 30-minute slot, or None when no alert is due.

    Status applies only to the local calendar day represented by ``now``.
    The caller is responsible for loading the status for that date.
    """
    if status in ('taken', 'skipped'):
        return None
    if (len(scheduled_time) != 5 or scheduled_time[2] != ':'
            or not scheduled_time[:2].isdigit() or not scheduled_time[3:].isdigit()):
        return None
    try:
        hour, minute = int(scheduled_time[:2]), int(scheduled_time[3:])
        time(hour, minute)
    except ValueError:
        return None
    elapsed = now.hour * 60 + now.minute - (hour * 60 + minute)
    return elapsed // 30 if elapsed >= 0 else None


def next_delivery_key(reminder_id: str, scheduled_time: str, status: str | None,
                      now: datetime, last_delivery_key: str | None) -> str | None:
    """Return a per-day delivery key; claim it atomically before sending.

    ``status`` must be read for the user's local date, in the same transaction
    that records the returned key. A prior day's status or delivery key must
    never suppress a new day's dose.
    """
    if not reminder_id:
        return None
    slot = due_followup_slot(scheduled_time, status, now)
    if slot is None:
        return None
    key = f'{now.date().isoformat()}:{slot}'
    return None if key == last_delivery_key else key
