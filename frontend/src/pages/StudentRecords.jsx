import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { ACADEMY_ADDRESS, ACADEMY_NAME, ADDRESS_STYLE } from "../lib/academy";
import { AppShell, Button, INPUT_CLS, Notice } from "../components/ui";

/* Printable list of every student: Sr No, Name, Father Name, Class, Roll no, Username, Password. */

const asList = (d) => (Array.isArray(d) ? d : d?.results ?? []);
const natural = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { numeric: true, sensitivity: "base" });
const titleCase = (s) => (s || "").toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());
const todayLabel = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

export default function StudentRecords() {
  const [rows, setRows] = useState([]);
  const [classes, setClasses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [search, setSearch] = useState("");
  const [showPasswords, setShowPasswords] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [roster, cls] = await Promise.all([api.listStudentManage(), api.listSchoolClasses()]);
      setRows(asList(roster).filter((r) => r.is_claimed));
      setClasses(asList(cls));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => !classFilter || String(r.school_class) === classFilter)
      .filter((r) => !q || [r.full_name, r.father_name, r.roll_no, r.username].some((v) => String(v || "").toLowerCase().includes(q)))
      .sort((a, b) => natural(a.class_label, b.class_label) || natural(a.roll_no, b.roll_no));
  }, [rows, classFilter, search]);

  const missing = shown.filter((r) => !r.login_password).length;
  const classLabel = classes.find((c) => String(c.id) === classFilter);
  const classText = classLabel ? classLabel.name + (classLabel.section ? " " + classLabel.section : "") : "All classes";

  async function createMissing() {
    const ids = shown.filter((r) => !r.login_password).map((r) => r.id);
    if (!ids.length) return;
    const ok = window.confirm(
      `${ids.length} student(s) have no password on file.\n\nNew passwords will be created for them and saved in this list. ` +
      "Those students must use the NEW password to log in from now on.\n\nContinue?"
    );
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      const res = await api.resetStudentPasswords({ ids, only_missing: true });
      setNotice(`New passwords created for ${res.count} student(s). Print the list and hand them out.`);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const head = ["Sr No", "Name", "Father Name", "Class", "Roll no", "Username", "Password"];
    const body = shown.map((r, i) => [i + 1, titleCase(r.full_name), titleCase(r.father_name), r.class_label, r.roll_no, r.username || "", r.login_password || ""]);
    const csv = [head, ...body].map((r) => r.map((v) => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(",")).join("\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "student-record-list.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell
      badge="Students"
      title="Student record list"
      subtitle="Name, father name, class, roll no, username and password of every student."
      action={<Link to="/hod/students" className="rounded-lg border border-keen-border bg-white px-4 py-2 text-sm font-semibold text-keen-charcoal hover:bg-slate-50">&larr; Back to students</Link>}
    >
      <style>{css}</style>
      <div className="space-y-4 print:hidden">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-bold text-keen-muted">
            Class
            <select className={INPUT_CLS + " mt-1 min-w-[10rem]"} value={classFilter} onChange={(e) => setClassFilter(e.target.value)}>
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name + (c.section ? " " + c.section : "")}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-keen-muted">
            Search
            <input className={INPUT_CLS + " mt-1 min-w-[14rem]"} placeholder="Name, roll no or username" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 pb-2.5 text-sm font-semibold text-keen-charcoal">
            <input type="checkbox" checked={showPasswords} onChange={(e) => setShowPasswords(e.target.checked)} /> Show passwords
          </label>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="secondary" onClick={exportCsv} disabled={!shown.length} className="px-4 py-2.5 text-sm font-semibold">Download CSV</Button>
            <Button onClick={() => window.print()} disabled={!shown.length} className="px-4 py-2.5 text-sm font-bold">Print list</Button>
          </div>
        </div>

        {missing > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span className="flex-1">
              <b>{missing}</b> student(s) in this list have no password on file (the password was set before this list existed, or the student chose their own).
              Their password column shows "-".
            </span>
            <Button variant="secondary" onClick={createMissing} disabled={busy} className="px-4 py-2 text-sm font-bold">
              {busy ? "Creating..." : "Create passwords for these students"}
            </Button>
          </div>
        )}
        <Notice>{error}</Notice>
        <Notice tone="success">{notice}</Notice>
      </div>

      <section className="sr-sheet mt-4 rounded-2xl border border-keen-border bg-white p-5 shadow-sm">
        <header className="sr-head">
          <img src="/keen-logo.png" alt="" />
          <div>
            <h1>{ACADEMY_NAME}</h1>
            <p style={ADDRESS_STYLE}>{ACADEMY_ADDRESS}</p>
            <p className="sr-title">Student record list - {classText}</p>
            <p className="sr-date">{shown.length} student(s) - {todayLabel()}</p>
          </div>
        </header>
        <table className="sr-table">
          <thead>
            <tr>
              <th>Sr No</th><th>Name</th><th>Father Name</th><th>Class</th><th>Roll no</th><th>Username</th><th>Password</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={7} className="sr-empty">Loading...</td></tr>}
            {!loading && shown.length === 0 && <tr><td colSpan={7} className="sr-empty">No students match.</td></tr>}
            {!loading && shown.map((r, i) => (
              <tr key={r.id}>
                <td>{i + 1}</td>
                <td><strong>{titleCase(r.full_name)}</strong></td>
                <td>{titleCase(r.father_name) || "-"}</td>
                <td>{r.class_label || "-"}</td>
                <td className="sr-mono">{r.roll_no}</td>
                <td className="sr-mono">{r.username || "-"}</td>
                <td className="sr-mono">{r.login_password ? (showPasswords ? r.login_password : "••••••••") : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </AppShell>
  );
}

const css = `
.sr-head { display: flex; align-items: center; gap: 14px; border-bottom: 2px solid #0A8F94; padding-bottom: 12px; margin-bottom: 14px; }
.sr-head img { height: 54px; width: auto; }
.sr-head h1 { margin: 0; font-size: 1.4rem; font-weight: 800; color: #0A8F94; }
.sr-head p { margin: 2px 0 0; }
.sr-title { font-weight: 800; color: #1c2530; font-size: .95rem; }
.sr-date { font-size: .75rem; color: #5d6b7a; }
.sr-table { width: 100%; border-collapse: collapse; font-size: .85rem; }
.sr-table th { background: #E3FAFB; text-align: left; font-size: .7rem; text-transform: uppercase; letter-spacing: .05em; color: #3b4a5a; }
.sr-table th, .sr-table td { border: 1px solid #d9e2ec; padding: 6px 8px; }
.sr-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.sr-empty { text-align: center; color: #5d6b7a; padding: 22px; }
@media print {
  @page { size: A4; margin: 12mm; }
  html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: #fff; }
  body * { visibility: hidden; }
  .sr-sheet, .sr-sheet * { visibility: visible; }
  .sr-sheet { position: absolute; left: 0; top: 0; width: 100%; border: 0; box-shadow: none; padding: 0; }
  .sr-table tr { page-break-inside: avoid; }
  .sr-table thead { display: table-header-group; }
}
`;
