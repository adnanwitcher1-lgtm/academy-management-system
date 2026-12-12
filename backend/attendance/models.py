from django.db import models
from accounts.models import User
from academics.models import SchoolClass


class AttendanceRecord(models.Model):
    class Status(models.TextChoices):
        PRESENT = "present", "Present"
        ABSENT = "absent", "Absent"
        LEAVE = "leave", "Leave"

    student = models.ForeignKey(User, on_delete=models.CASCADE, limit_choices_to={"role": "student"}, related_name="attendance_records")
    school_class = models.ForeignKey(SchoolClass, on_delete=models.CASCADE, related_name="attendance_records")
    date = models.DateField()
    status = models.CharField(max_length=10, choices=Status.choices)
    marked_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="attendance_marked")

    class Meta:
        unique_together = ("student", "date")


from django.utils import timezone as _tz


class AttendanceEntry(models.Model):
    """One student's attendance for one day."""

    class Status(models.TextChoices):
        PRESENT = "present", "Present"
        ABSENT = "absent", "Absent"
        LATE = "late", "Late"
        LEAVE = "leave", "Leave"
        HOLIDAY = "holiday", "Holiday"

    student = models.ForeignKey(
        "accounts.User",
        on_delete=models.CASCADE,
        limit_choices_to={"role": "student"},
        related_name="attendance_day_entries",
    )
    school_class = models.ForeignKey(
        "academics.SchoolClass", on_delete=models.CASCADE, related_name="attendance_day_entries"
    )
    date = models.DateField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PRESENT)
    note = models.CharField(max_length=200, blank=True)
    marked_at = models.DateTimeField(default=_tz.now)
    check_out_at = models.DateTimeField(null=True, blank=True)
    left_early = models.BooleanField(default=False)
    marked_by = models.ForeignKey(
        "accounts.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="attendance_day_marked"
    )

    class Meta:
        ordering = ["-date", "student"]
        unique_together = ("student", "date")
        indexes = [models.Index(fields=["school_class", "date"])]

    def __str__(self):
        return f"{self.student} {self.date} {self.status}"




class TeacherAttendance(models.Model):
    """One teacher's attendance for one day, marked by the admin."""

    class Status(models.TextChoices):
        PRESENT = "present", "Present"
        ABSENT = "absent", "Absent"
        LATE = "late", "Late"
        LEAVE = "leave", "Leave"

    teacher = models.ForeignKey(
        "accounts.TeacherProfile", on_delete=models.CASCADE, related_name="attendance_entries"
    )
    date = models.DateField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PRESENT)
    note = models.CharField(max_length=200, blank=True)
    marked_at = models.DateTimeField(default=_tz.now)
    check_out_at = models.DateTimeField(null=True, blank=True)
    left_early = models.BooleanField(default=False)
    marked_by = models.ForeignKey(
        "accounts.User", on_delete=models.SET_NULL, null=True, blank=True,
        related_name="teacher_attendance_marked",
    )

    class Meta:
        ordering = ["-date", "id"]
        unique_together = ("teacher", "date")

    def __str__(self):
        return f"{self.teacher} {self.date} {self.status}"


class Holiday(models.Model):
    """A day the academy is closed. Every student is marked "holiday" for it automatically.
    Sundays are always closed (see attendance/holidays.py), so they need no row here."""

    date = models.DateField(unique=True)
    title = models.CharField(max_length=100)

    class Meta:
        ordering = ["date"]

    def __str__(self):
        return f"{self.date} {self.title}"


class AcademySettings(models.Model):
    """One row for the whole academy: opening / closing time and the attendance rules that follow from them."""

    start_time = models.TimeField(null=True, blank=True, help_text="Arriving after this (plus grace) counts as late.")
    end_time = models.TimeField(null=True, blank=True, help_text="Leaving before this counts as early leaving.")
    late_grace_minutes = models.PositiveSmallIntegerField(default=0)
    auto_absent = models.BooleanField(default=True, help_text="Mark students with no attendance as absent after closing time.")
    auto_absent_teachers = models.BooleanField(default=False)
    student_checkout = models.BooleanField(
        default=False, help_text="A student's second scan marks leaving (and early going). Off: students are only checked in."
    )
    auto_absent_since = models.DateField(default=_tz.localdate, help_text="Never back-fills days before this date.")
    last_auto_run = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name_plural = "Academy settings"

    @classmethod
    def get(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


class StaffAttendance(models.Model):
    """Daily attendance of a hand-made card holder (office staff and the like), taken by QR scan."""

    class Status(models.TextChoices):
        PRESENT = "present", "Present"
        LATE = "late", "Late"
        ABSENT = "absent", "Absent"

    card = models.ForeignKey("accounts.CustomCard", on_delete=models.CASCADE, related_name="attendance")
    date = models.DateField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PRESENT)
    note = models.CharField(max_length=200, blank=True)
    marked_at = models.DateTimeField(default=_tz.now)
    check_out_at = models.DateTimeField(null=True, blank=True)
    left_early = models.BooleanField(default=False)
    marked_by = models.ForeignKey(
        "accounts.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="staff_attendance_marked"
    )

    class Meta:
        unique_together = ("card", "date")
        ordering = ["-date"]
