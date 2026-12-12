import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, FormItem, INPUT_CLS, Modal, Notice } from "./ui";

/* Academy opening / closing time and the rules that follow from them. Only the admin can change them. */

const BLANK = { start_time: "", end_time: "", late_grace_minutes: 0, auto_absent: true, auto_absent_teachers: false, student_checkout: false, auto_absent_since: "" };

export default function AttendanceTimings({ open, onClose }) {
  const { role } = useAuth();
  const canEdit = role === "admin";
  const [form, setForm] = useState(BLANK);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError("");
    setSaved("");
    api.attendanceSettings().then((d) => setForm({ ...BLANK, ...d })).catch((e) => setError(e.message));
  }, [open]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  async function save() {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const d = await api.saveAttendanceSettings({ ...form, late_grace_minutes: Number(form.late_grace_minutes) || 0 });
      setForm({ ...BLANK, ...d });
      setSaved("Saved. The new timings apply from the next scan.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Attendance timings"
      subtitle="Used by the QR scanner for late arrival, early leaving and automatic absent."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="px-4 py-2.5 text-sm">Close</Button>
          {canEdit && <Button onClick={save} disabled={busy} className="px-5 py-2.5 text-sm font-bold">{busy ? "Saving..." : "Save"}</Button>}
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <FormItem label="Academy starts" hint="Arriving after this is late.">
            <input type="time" className={INPUT_CLS} value={form.start_time} onChange={set("start_time")} disabled={!canEdit} />
          </FormItem>
          <FormItem label="Academy off time" hint="Leaving before this is early going.">
            <input type="time" className={INPUT_CLS} value={form.end_time} onChange={set("end_time")} disabled={!canEdit} />
          </FormItem>
          <FormItem label="Grace (minutes)" hint="Not counted late within this time.">
            <input type="number" min="0" max="180" className={INPUT_CLS} value={form.late_grace_minutes} onChange={set("late_grace_minutes")} disabled={!canEdit} />
          </FormItem>
        </div>

        <div className="space-y-2 rounded-xl border border-keen-border bg-slate-50 p-3 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={form.student_checkout} onChange={set("student_checkout")} disabled={!canEdit} />
            <span>
              <b>Track student leaving (check-out).</b> When ticked, a student's second scan marks leaving and shows "early going"
              if it is before the off time. When not ticked, students are only checked in.
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={form.auto_absent} onChange={set("auto_absent")} disabled={!canEdit} />
            <span>
              <b>Mark absent automatically.</b> After the off time, every student with no attendance for the day becomes Absent
              (Sundays and holidays are skipped). A scan or a manual mark afterwards still changes it.
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={form.auto_absent_teachers} onChange={set("auto_absent_teachers")} disabled={!canEdit || !form.auto_absent} />
            <span><b>Do the same for teachers.</b></span>
          </label>
          <FormItem label="Automatic absent starts from" hint="Earlier days are never changed.">
            <input type="date" className={INPUT_CLS + " max-w-[12rem]"} value={form.auto_absent_since} onChange={set("auto_absent_since")} disabled={!canEdit} />
          </FormItem>
        </div>

        <p className="text-xs text-keen-muted">
          First scan of the day = arrival. If student check-out is ticked, a later scan (at least 5 minutes after) = leaving. Teachers and staff choose Check-in or Check-out on the scanner. A teacher's own shift times, if set, are used instead of these.
          Automatic absent needs the off time to be set.
        </p>
        {!canEdit && <p className="text-xs font-semibold text-amber-700">Only the admin can change these.</p>}
        <Notice>{error}</Notice>
        <Notice tone="success">{saved}</Notice>
      </div>
    </Modal>
  );
}
