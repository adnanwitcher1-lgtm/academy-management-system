from django.urls import path

from .attendance_api import (
    AcademySettingsView,
    AttendanceScansTodayView,
    AttendanceScanView,
    AttendanceClassesView,
    AttendanceSearchView,
    AttendanceSheetView,
    AttendanceTodayView,
    AttendanceTrendView,
    HolidayDetailView,
    HolidayListView,
    StudentAttendanceView,
    TeacherAttendanceHistoryView,
    TeacherAttendanceSheetView,
)

urlpatterns = [
    path("settings/", AcademySettingsView.as_view(), name="attendance-settings"),
    path("scan/", AttendanceScanView.as_view(), name="attendance-scan"),
    path("scans/today/", AttendanceScansTodayView.as_view(), name="attendance-scans-today"),
    path("classes/", AttendanceClassesView.as_view(), name="attendance-classes"),
    path("sheet/", AttendanceSheetView.as_view(), name="attendance-sheet"),
    path("search/", AttendanceSearchView.as_view(), name="attendance-search"),
    path("student/<int:user_id>/", StudentAttendanceView.as_view(), name="attendance-student"),
    path("summary/", AttendanceTodayView.as_view(), name="attendance-today"),
    path("trend/", AttendanceTrendView.as_view(), name="attendance-trend"),
    path("holidays/", HolidayListView.as_view(), name="attendance-holidays"),
    path("holidays/<int:pk>/", HolidayDetailView.as_view(), name="attendance-holiday-detail"),
    path("teachers/sheet/", TeacherAttendanceSheetView.as_view(), name="attendance-teacher-sheet"),
    path("teachers/history/", TeacherAttendanceHistoryView.as_view(), name="attendance-teacher-history"),
]