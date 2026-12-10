"""Academy opening / closing times, and the automatic "absent" marking that follows from them."""

from datetime import datetime, timedelta

from django.conf import settings
from django.utils import timezone

from accounts.models import StudentProfile, TeacherProfile

from .holidays import holiday_title
from .models import AcademySettings, AttendanceEntry, TeacherAttendance

AUTO_NOTE = "Auto absent"
MAX_BACKFILL_DAYS = 60
RUN_EVERY = timedelta(minutes=10)


def _env_start():
    raw = getattr(settings, "ATTENDANCE_LATE_AFTER", "") or ""
    try:
        hh, mm = (int(x) for x in raw.split(":"))
        return datetime(2000, 1, 1, hh, mm).time()
    except (ValueError, AttributeError):
        return None


def rules(teacher=None):
    """(start, end, grace_minutes) for the academy, or for one teacher with his own shift times."""
    cfg = AcademySettings.get()
    start = cfg.start_time or _env_start()
    end = cfg.end_time
    if teacher is not None:
        start = teacher.shift_start or start
        end = teacher.shift_end or end
    return start, end, cfg.late_grace_minutes


def late_cutoff(start, grace):
    if not start:
        return None
    return (datetime(2000, 1, 1, start.hour, start.minute) + timedelta(minutes=grace)).time()


def minutes_between(later, earlier_time):
    """Whole minutes from a clock time `earlier_time` to the datetime `later` (same day)."""
    base = later.replace(hour=earlier_time.hour, minute=earlier_time.minute, second=0, microsecond=0)
    return int((later - base).total_seconds() // 60)


def run_auto_absent(force=False, now=None):
    """Give every active student (and optionally teacher) with no record on a finished working day an
    "absent" record. Returns how many rows were created. Safe to call often: it throttles itself."""
    try:
        cfg = AcademySettings.get()
        if not cfg.auto_absent or not cfg.end_time:
            return 0
        now = now or timezone.localtime(timezone.now())
        if not force and cfg.last_auto_run and now - cfg.last_auto_run < RUN_EVERY:
            return 0
        cfg.last_auto_run = now
        cfg.save(update_fields=["last_auto_run"])

        today = now.date()
        first = max(cfg.auto_absent_since, today - timedelta(days=MAX_BACKFILL_DAYS))
        created = 0
        day = first
        while day <= today:
            finished = day < today or now.time() >= cfg.end_time
            if finished and not holiday_title(day):
                created += _absent_students(day)
                if cfg.auto_absent_teachers:
                    created += _absent_teachers(day)
            day += timedelta(days=1)
        return created
    except Exception:  # never let this break the page that called it
        return 0


def _absent_students(day):
    have = set(AttendanceEntry.objects.filter(date=day).values_list("student_id", flat=True))
    profiles = StudentProfile.objects.select_related("roster_entry").filter(
        roster_entry__is_claimed=True,
        roster_entry__school_class__isnull=False,
        roster_entry__created_at__date__lte=day,
        user__is_active=True,
    )
    rows = [
        AttendanceEntry(
            student_id=p.user_id,
            school_class_id=p.roster_entry.school_class_id,
            date=day,
            status=AttendanceEntry.Status.ABSENT,
            note=AUTO_NOTE,
        )
        for p in profiles
        if p.user_id not in have
    ]
    if rows:
        AttendanceEntry.objects.bulk_create(rows, ignore_conflicts=True)
    return len(rows)


def _absent_teachers(day):
    have = set(TeacherAttendance.objects.filter(date=day).values_list("teacher_id", flat=True))
    rows = [
        TeacherAttendance(teacher=t, date=day, status=TeacherAttendance.Status.ABSENT, note=AUTO_NOTE)
        for t in TeacherProfile.objects.select_related("user").filter(user__is_active=True, user__date_joined__date__lte=day)
        if t.id not in have
    ]
    if rows:
        TeacherAttendance.objects.bulk_create(rows, ignore_conflicts=True)
    return len(rows)
