from datetime import date, timedelta

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.factories import make_admin, make_class, make_student

from .models import AttendanceEntry, Holiday

SUNDAY = date(2026, 10, 18)
WEDNESDAY = date(2026, 10, 21)
THURSDAY = date(2026, 10, 22)


class AttendanceTests(TestCase):
    def setUp(self):
        self.admin = make_admin()
        self.klass = make_class("10th")
        self.ali = make_student("R001", "Ali Raza", klass=self.klass)
        self.sana = make_student("R002", "Sana Bibi", klass=self.klass)
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def sheet(self, day):
        return self.api.get(f"/api/attendance/sheet/?school_class={self.klass.id}&date={day.isoformat()}")

    def mark(self, day, ali="present", sana="present"):
        return self.api.post(
            "/api/attendance/sheet/",
            {"school_class": self.klass.id, "date": day.isoformat(),
             "records": [{"student": self.ali.id, "status": ali}, {"student": self.sana.id, "status": sana}]},
            format="json",
        )

    def test_all_four_statuses_can_be_marked(self):
        for status in ("present", "late", "absent", "leave"):
            r = self.mark(WEDNESDAY, ali=status)
            self.assertEqual(r.status_code, 200, r.content)
            row = [s for s in r.data["students"] if s["student"] == self.ali.id][0]
            self.assertEqual(row["status"], status)

    def test_holiday_cannot_be_marked_by_hand(self):
        r = self.mark(WEDNESDAY, ali="holiday")
        self.assertEqual(r.status_code, 400)

    def test_sunday_is_a_holiday_automatically(self):
        data = self.sheet(SUNDAY).data
        self.assertTrue(data["is_holiday"])
        self.assertIn("Sunday", data["holiday_title"])
        self.assertTrue(all(s["status"] == "holiday" for s in data["students"]))
        self.assertEqual(self.mark(SUNDAY).status_code, 400)

    def test_adding_a_holiday_marks_every_student_and_removing_it_clears_them(self):
        r = self.api.post("/api/attendance/holidays/", {"date": WEDNESDAY.isoformat(), "title": "Eid"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.data["students_marked"], 2)
        self.assertEqual(AttendanceEntry.objects.filter(date=WEDNESDAY, status="holiday").count(), 2)
        self.assertTrue(self.sheet(WEDNESDAY).data["is_holiday"])
        self.assertEqual(self.mark(WEDNESDAY).status_code, 400)

        gone = self.api.delete(f"/api/attendance/holidays/{r.data['id']}/")
        self.assertEqual(gone.status_code, 204)
        self.assertEqual(AttendanceEntry.objects.filter(date=WEDNESDAY).count(), 0)
        self.assertFalse(self.sheet(WEDNESDAY).data["is_holiday"])

    def test_a_real_mark_is_never_overwritten_by_a_holiday(self):
        self.mark(WEDNESDAY, ali="absent")
        self.api.post("/api/attendance/holidays/", {"date": WEDNESDAY.isoformat(), "title": "Strike"}, format="json")
        self.assertEqual(AttendanceEntry.objects.get(student=self.ali, date=WEDNESDAY).status, "absent")

    def test_only_admin_adds_holidays(self):
        student = APIClient()
        student.force_authenticate(self.ali)
        r = student.post("/api/attendance/holidays/", {"date": WEDNESDAY.isoformat(), "title": "x"}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertFalse(Holiday.objects.exists())

    def test_holidays_do_not_count_against_the_percentage(self):
        self.mark(WEDNESDAY, ali="present")
        self.mark(THURSDAY, ali="absent")
        Holiday.objects.create(date=date(2026, 10, 20), title="Ashura")
        from .holidays import mark_holiday_for_students

        mark_holiday_for_students(date(2026, 10, 20))
        r = self.api.get(f"/api/attendance/student/{self.ali.id}/?from=2026-10-19&to=2026-10-22")
        s = r.data["summary"]
        self.assertEqual((s["present"], s["absent"], s["holiday"]), (1, 1, 1))
        self.assertEqual(s["percent"], 50)
        statuses = {x["date"]: x["status"] for x in r.data["records"]}
        self.assertEqual(statuses["2026-10-20"], "holiday")


class QrScanTests(TestCase):
    def setUp(self):
        from datetime import datetime
        from unittest import mock

        from django.test import override_settings
        from django.utils import timezone

        self.admin = make_admin()
        self.klass = make_class("10th")
        self.ali = make_student("R001", "Ali Raza", klass=self.klass)
        self.roster = self.ali.student_profile.roster_entry
        self.api = APIClient()
        self.api.force_authenticate(self.admin)
        self.tz = timezone.get_current_timezone()
        self.at = lambda h, m: timezone.make_aware(datetime(2026, 10, 21, h, m), self.tz)  # a Wednesday
        self._mock = mock
        self._override = override_settings

    def scan(self, code, when):
        with self._mock.patch("attendance.attendance_api._local_now", return_value=when):
            return self.api.post("/api/attendance/scan/", {"code": code}, format="json")

    def test_scan_marks_present_with_time_and_student_details(self):
        r = self.scan(self.roster.qr_token, self.at(15, 7))
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["status"], "present")
        self.assertEqual(r.data["time"], "3:07 PM")
        self.assertEqual(r.data["student"]["name"], "Ali Raza")
        self.assertEqual(r.data["student"]["class_label"], "10th")
        entry = AttendanceEntry.objects.get(student=self.ali, date=WEDNESDAY)
        self.assertEqual(entry.status, "present")

    def test_card_prefix_works_and_a_double_tap_keeps_first_time(self):
        self.scan("KEEN:" + self.roster.qr_token, self.at(15, 7))
        again = self.scan(self.roster.qr_token, self.at(15, 9))
        self.assertTrue(again.data["already"])
        self.assertEqual(again.data["action"], "already")
        self.assertEqual(again.data["time"], "3:07 PM")
        self.assertEqual(AttendanceEntry.objects.filter(student=self.ali).count(), 1)

    def test_late_only_when_a_cutoff_is_configured(self):
        self.assertEqual(self.scan(self.roster.qr_token, self.at(15, 40)).data["status"], "present")
        AttendanceEntry.objects.all().delete()
        with self._override(ATTENDANCE_LATE_AFTER="15:15"):
            r = self.scan(self.roster.qr_token, self.at(15, 40))
        self.assertEqual(r.data["status"], "late")
        self.assertEqual(r.data["minutes_late"], 25)

    def test_unknown_code_sunday_and_students_are_refused(self):
        self.assertEqual(self.scan("nonsense", self.at(15, 0)).status_code, 404)
        from datetime import datetime
        from django.utils import timezone

        sunday = timezone.make_aware(datetime(2026, 10, 18, 15, 0), self.tz)
        self.assertEqual(self.scan(self.roster.qr_token, sunday).status_code, 400)
        pupil = APIClient()
        pupil.force_authenticate(self.ali)
        self.assertEqual(pupil.post("/api/attendance/scan/", {"code": self.roster.qr_token}, format="json").status_code, 403)

    def test_todays_scans_list(self):
        self.scan(self.roster.qr_token, self.at(15, 7))
        with self._mock.patch("attendance.attendance_api._local_now", return_value=self.at(16, 0)):
            r = self.api.get("/api/attendance/scans/today/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["count"], 1)
        self.assertEqual(r.data["results"][0]["time"], "3:07 PM")


class TimingsTests(TestCase):
    """Opening/closing times set by the admin: late, early leaving, teacher cards, auto absent."""

    def setUp(self):
        from datetime import datetime
        from unittest import mock

        from django.utils import timezone

        from accounts.factories import make_teacher

        self.admin = make_admin()
        self.klass = make_class("10th")
        self.ali = make_student("R001", "Ali Raza", klass=self.klass)
        self.roster = self.ali.student_profile.roster_entry
        self.teacher = make_teacher()
        self.tp = self.teacher.teacher_profile
        # They "joined" long before the dates used below, so auto-absent applies to them.
        from accounts.models import StudentRoster, User

        old = timezone.make_aware(datetime(2026, 1, 1, 9, 0))
        StudentRoster.objects.update(created_at=old)
        User.objects.update(date_joined=old)
        self.api = APIClient()
        self.api.force_authenticate(self.admin)
        self.tz = timezone.get_current_timezone()
        self.at = lambda h, m, d=21: timezone.make_aware(datetime(2026, 10, d, h, m), self.tz)
        self._mock = mock

    def scan(self, code, when):
        with self._mock.patch("attendance.attendance_api._local_now", return_value=when):
            return self.api.post("/api/attendance/scan/", {"code": code}, format="json")

    def set_times(self, start="15:00", end="18:00", grace=0, **extra):
        # The real clock is far from the 2026-10 dates used here, so skip the automatic run on save.
        with self._mock.patch("attendance.attendance_api.run_auto_absent"):
            r = self.api.put("/api/attendance/settings/", {"start_time": start, "end_time": end, "late_grace_minutes": grace, **extra}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        return r

    def test_only_admin_changes_times_and_bad_values_are_refused(self):
        self.set_times()
        self.assertEqual(self.api.get("/api/attendance/settings/").data["start_time"], "15:00")
        staff = APIClient()
        staff.force_authenticate(self.teacher)
        self.assertEqual(staff.get("/api/attendance/settings/").status_code, 200)
        self.assertEqual(staff.put("/api/attendance/settings/", {"start_time": "09:00"}, format="json").status_code, 403)
        self.assertEqual(self.api.put("/api/attendance/settings/", {"start_time": "18:00", "end_time": "15:00"}, format="json").status_code, 400)
        self.assertEqual(self.api.put("/api/attendance/settings/", {"start_time": "soon"}, format="json").status_code, 400)

    def test_late_uses_admin_start_time_and_grace(self):
        self.set_times(start="15:00", grace=10)
        self.assertEqual(self.scan(self.roster.qr_token, self.at(15, 8)).data["status"], "present")
        AttendanceEntry.objects.all().delete()
        r = self.scan(self.roster.qr_token, self.at(15, 25))
        self.assertEqual(r.data["status"], "late")
        self.assertEqual(r.data["minutes_late"], 25)

    def test_student_leaving_scan_is_off_unless_ticked(self):
        self.set_times(start="15:00", end="18:00")
        self.scan(self.roster.qr_token, self.at(14, 55))
        r = self.scan(self.roster.qr_token, self.at(17, 0))
        self.assertEqual(r.data["action"], "already")  # no checkout recorded
        entry = AttendanceEntry.objects.get(student=self.ali, date=WEDNESDAY)
        self.assertIsNone(entry.check_out_at)
        self.assertFalse(entry.left_early)

    def test_second_scan_checks_out_and_flags_early_leaving(self):
        self.set_times(start="15:00", end="18:00", student_checkout=True)
        self.scan(self.roster.qr_token, self.at(14, 55))
        r = self.scan(self.roster.qr_token, self.at(17, 0))
        self.assertEqual(r.data["action"], "out")
        self.assertTrue(r.data["left_early"])
        self.assertEqual(r.data["minutes_early"], 60)
        self.assertEqual(r.data["check_out"], "5:00 PM")
        entry = AttendanceEntry.objects.get(student=self.ali, date=WEDNESDAY)
        self.assertTrue(entry.left_early)
        self.assertEqual(entry.status, "present")
        self.assertEqual(r.data["time"], "2:55 PM")
        # leaving on time later clears the flag
        later = self.scan(self.roster.qr_token, self.at(18, 5))
        self.assertEqual(later.data["action"], "out")
        self.assertFalse(later.data["left_early"])

    def scan_as(self, code, when, action=None):
        body = {"code": code}
        if action:
            body["action"] = action
        with self._mock.patch("attendance.attendance_api._local_now", return_value=when):
            return self.api.post("/api/attendance/scan/", body, format="json")

    def test_teacher_scan_only_identifies_until_an_action_is_chosen(self):
        from .models import TeacherAttendance

        self.set_times(start="15:00", end="18:00")
        r = self.scan_as(self.tp.qr_token, self.at(15, 5))
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual((r.data["kind"], r.data["action"]), ("teacher", "choose"))
        self.assertFalse(r.data["today"]["checked_in"])
        self.assertEqual(TeacherAttendance.objects.count(), 0)  # nothing recorded yet

    def test_teacher_check_in_then_check_out_with_own_shift(self):
        from datetime import time

        from .models import TeacherAttendance

        self.tp.shift_start = time(14, 0)
        self.tp.shift_end = time(17, 0)
        self.tp.save()
        self.set_times(start="15:00", end="18:00")
        r = self.scan_as(self.tp.qr_token, self.at(14, 30), "in")
        self.assertEqual((r.data["action"], r.data["status"]), ("in", "late"))  # shift began at 14:00
        self.assertEqual(r.data["student"]["name"], "Sir Numan")
        again = self.scan_as(self.tp.qr_token, self.at(14, 40), "in")
        self.assertEqual(again.data["action"], "already")
        peek = self.scan_as(self.tp.qr_token, self.at(15, 0))
        self.assertTrue(peek.data["today"]["checked_in"])
        out = self.scan_as(self.tp.qr_token, self.at(16, 0), "out")
        self.assertEqual(out.data["action"], "out")
        self.assertTrue(out.data["left_early"])  # own shift ends 17:00
        from django.utils import timezone

        self.assertEqual(timezone.localtime(TeacherAttendance.objects.get(teacher=self.tp).check_out_at).hour, 16)

    def test_check_out_without_check_in_is_refused(self):
        r = self.scan_as(self.tp.qr_token, self.at(16, 0), "out")
        self.assertEqual(r.status_code, 400)
        self.assertIn("not checked in", r.data["detail"])

    def test_other_card_holder_gets_staff_attendance(self):
        from accounts.models import CustomCard

        from .models import StaffAttendance

        self.set_times(start="15:00", end="18:00")
        card = CustomCard.objects.create(name="Mr Guest", designation="Accountant")
        peek = self.scan_as(card.qr_token, self.at(15, 20))
        self.assertEqual((peek.data["kind"], peek.data["action"]), ("custom", "choose"))
        self.assertEqual(StaffAttendance.objects.count(), 0)
        r = self.scan_as(card.qr_token, self.at(15, 20), "in")
        self.assertEqual((r.data["action"], r.data["status"], r.data["minutes_late"]), ("in", "late", 20))
        out = self.scan_as(card.qr_token, self.at(18, 10), "out")
        self.assertFalse(out.data["left_early"])
        self.assertEqual(StaffAttendance.objects.get(card=card).status, "late")

    def test_today_list_is_split_into_students_and_staff(self):
        from accounts.models import CustomCard

        self.set_times(start="15:00", end="18:00")
        card = CustomCard.objects.create(name="Mr Guest")
        self.scan_as(self.roster.qr_token, self.at(15, 0))
        self.scan_as(self.tp.qr_token, self.at(15, 1), "in")
        self.scan_as(card.qr_token, self.at(15, 2), "in")
        with self._mock.patch("attendance.attendance_api._local_now", return_value=self.at(16, 0)):
            students = self.api.get("/api/attendance/scans/today/")
            staff = self.api.get("/api/attendance/scans/today/?group=staff")
        self.assertEqual([r["kind"] for r in students.data["results"]], ["student"])
        self.assertEqual(sorted(r["kind"] for r in staff.data["results"]), ["custom", "teacher"])

    def test_auto_absent_marks_only_finished_working_days(self):
        from datetime import date as d

        from .timing import run_auto_absent

        self.set_times(start="15:00", end="18:00", auto_absent_since="2026-10-19")
        # Mon 19 and Tue 20 are over, Sun 18 is before 'since'; Wed 21 is not over at 16:00.
        run_auto_absent(force=True, now=self.at(16, 0))
        days = sorted(AttendanceEntry.objects.filter(student=self.ali).values_list("date", "status", "note"))
        self.assertEqual(days, [(d(2026, 10, 19), "absent", "Auto absent"), (d(2026, 10, 20), "absent", "Auto absent")])
        # after closing time today is included
        run_auto_absent(force=True, now=self.at(18, 30))
        self.assertTrue(AttendanceEntry.objects.filter(student=self.ali, date=WEDNESDAY, status="absent").exists())

    def test_auto_absent_keeps_real_marks_skips_holidays_and_can_be_overridden(self):
        from .timing import run_auto_absent

        Holiday.objects.create(date=date(2026, 10, 20), title="Test holiday")
        AttendanceEntry.objects.create(student=self.ali, school_class=self.klass, date=date(2026, 10, 19), status="present")
        self.set_times(start="15:00", end="18:00", auto_absent_since="2026-10-19")
        run_auto_absent(force=True, now=self.at(19, 0))
        rows = {e.date.isoformat(): e.status for e in AttendanceEntry.objects.filter(student=self.ali)}
        self.assertEqual(rows["2026-10-19"], "present")
        self.assertNotIn("2026-10-20", rows)  # holiday rows only appear when somebody opens that day
        self.assertEqual(rows["2026-10-21"], "absent")
        # a scan afterwards turns the auto-absent into present/late
        r = self.scan(self.roster.qr_token, self.at(19, 30))
        self.assertEqual(r.data["action"], "in")

    def test_auto_absent_does_nothing_without_a_closing_time_or_when_off(self):
        from .timing import run_auto_absent

        self.assertEqual(run_auto_absent(force=True, now=self.at(20, 0)), 0)
        self.set_times(start="15:00", end="18:00", auto_absent=False, auto_absent_since="2026-10-19")
        self.assertEqual(run_auto_absent(force=True, now=self.at(20, 0)), 0)

    def test_auto_absent_for_teachers_is_optional(self):
        from .models import TeacherAttendance
        from .timing import run_auto_absent

        self.set_times(start="15:00", end="18:00", auto_absent_since="2026-10-21")
        run_auto_absent(force=True, now=self.at(19, 0))
        self.assertEqual(TeacherAttendance.objects.count(), 0)
        self.set_times(start="15:00", end="18:00", auto_absent_since="2026-10-21", auto_absent_teachers=True)
        run_auto_absent(force=True, now=self.at(19, 0))
        self.assertEqual(TeacherAttendance.objects.filter(teacher=self.tp, status="absent").count(), 1)


class SheetSaveKeepsScanTimesTests(TimingsTests):
    """Saving a class or teacher sheet by hand must not wipe the arrival / leaving time a scan recorded."""

    def test_class_sheet_save_keeps_scan_time(self):
        self.set_times(start="15:00", end="18:00", student_checkout=True)
        self.scan(self.roster.qr_token, self.at(15, 7))
        self.scan(self.roster.qr_token, self.at(17, 0))
        before = AttendanceEntry.objects.get(student=self.ali, date=WEDNESDAY)
        r = self.api.post(
            "/api/attendance/sheet/",
            {"school_class": self.klass.id, "date": "2026-10-21", "records": [{"student": self.ali.id, "status": "present", "note": "QR scan"}]},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)
        after = AttendanceEntry.objects.get(student=self.ali, date=WEDNESDAY)
        self.assertEqual(after.marked_at, before.marked_at)
        self.assertEqual(after.check_out_at, before.check_out_at)
        self.assertTrue(after.left_early)
        # marking him absent by hand clears the times
        self.api.post("/api/attendance/sheet/", {"school_class": self.klass.id, "date": "2026-10-21", "records": [{"student": self.ali.id, "status": "absent", "note": ""}]}, format="json")
        gone = AttendanceEntry.objects.get(student=self.ali, date=WEDNESDAY)
        self.assertIsNone(gone.check_out_at)

    def test_teacher_sheet_shows_times_and_staff_and_keeps_them_on_save(self):
        from accounts.models import CustomCard

        self.set_times(start="15:00", end="18:00")
        card = CustomCard.objects.create(name="Mr Guest", designation="Accountant")
        self.scan_as(self.tp.qr_token, self.at(15, 10), "in")
        self.scan_as(self.tp.qr_token, self.at(17, 0), "out")
        self.scan_as(card.qr_token, self.at(15, 0), "in")
        sheet = self.api.get("/api/attendance/teachers/sheet/?date=2026-10-21")
        row = sheet.data["rows"][0]
        self.assertEqual((row["in_time"], row["out_time"], row["left_early"]), ("3:10 PM", "5:00 PM", True))
        self.assertEqual(sheet.data["staff"][0]["in_time"], "3:00 PM")
        self.api.post("/api/attendance/teachers/sheet/", {"date": "2026-10-21", "entries": [{"teacher": self.tp.id, "status": row["status"], "note": row["note"]}]}, format="json")
        again = self.api.get("/api/attendance/teachers/sheet/?date=2026-10-21").data["rows"][0]
        self.assertEqual((again["in_time"], again["out_time"]), ("3:10 PM", "5:00 PM"))
